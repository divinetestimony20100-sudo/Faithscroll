-- Candidate-only V5 unified search foundation. This migration is for the disposable local
-- Supabase stack only; do not apply it to shared or hosted Supabase without separate review.
-- Search requests and search terms are never stored by this schema. The search feature flag
-- remains disabled by default. Every result is authorized against current profile, relationship,
-- public-audience, moderation, author, and media-readiness state at query time.

update public.feature_flags
  set description = 'Privacy-aware unified search; query history is not stored'
  where key = 'search';

alter table public.content_posts
  add column topics text[] not null default '{}',
  add constraint content_posts_topics_max check (cardinality(topics) <= 10),
  add constraint content_posts_topics_no_null check (array_position(topics, null::text) is null);

create table public.content_post_search_tags (
  post_id uuid not null references public.content_posts(id) on delete cascade,
  kind text not null check (kind in ('hashtag', 'topic')),
  value text not null check (char_length(value) between 2 and 40),
  created_at timestamptz not null default now(),
  primary key (post_id, kind, value)
);

create index profiles_search_username_prefix_idx
  on public.profiles (lower(username::text) text_pattern_ops);
create index profiles_search_display_name_idx
  on public.profiles using gin (to_tsvector('simple', coalesce(display_name, '')));
create index content_posts_search_text_idx
  on public.content_posts using gin (to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(caption, '')));
create index content_post_search_tags_lookup_idx
  on public.content_post_search_tags (kind, value, post_id);

alter table public.content_post_search_tags enable row level security;
revoke all on table public.content_post_search_tags from public, anon, authenticated, service_role;
grant select on table public.content_post_search_tags to service_role;

create or replace function private.refresh_content_post_search_tags()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private, pg_temp
as $$
declare
  v_match text[];
  v_topic text;
begin
  delete from public.content_post_search_tags where post_id = new.id;

  -- Store derived labels only for currently searchable synthetic public content. Search still
  -- repeats all authorization predicates on each call; cached tags are never visibility grants.
  if new.status <> 'published' or new.moderation_status <> 'approved'
     or new.audience <> 'public' or new.is_official
     or new.format not in ('video', 'audio')
     or not exists (
       select 1 from public.profiles author
       where author.id = new.author_id and author.account_kind = 'test'
         and author.status = 'active' and author.deleted_at is null
     )
     or not exists (
       select 1 from public.post_media_assets asset
       where asset.post_id = new.id and asset.owner_id = new.author_id
         and asset.status = 'ready' and asset.role = 'primary'
         and asset.media_kind::text = new.format::text
     ) then
    return new;
  end if;

  -- Hashtags are derived from the current title and caption. They are not exposed unless
  -- the associated post is independently visible to the requesting viewer at query time.
  for v_match in
    select regexp_matches(coalesce(new.title, '') || ' ' || coalesce(new.caption, ''), '#([[:alnum:]_]{2,40})', 'g')
  loop
    insert into public.content_post_search_tags(post_id, kind, value)
      values (new.id, 'hashtag', lower(v_match[1]))
      on conflict (post_id, kind, value) do nothing;
  end loop;

  -- Topic labels are explicit post metadata validated and NFKC-normalized by the API.
  -- The narrow database length/control checks avoid locale-dependent Unicode class behavior.
  foreach v_topic in array coalesce(new.topics, '{}'::text[])
  loop
    if char_length(v_topic) between 2 and 40 and v_topic !~ '[[:cntrl:]]' then
      insert into public.content_post_search_tags(post_id, kind, value)
        values (new.id, 'topic', v_topic)
        on conflict (post_id, kind, value) do nothing;
    end if;
  end loop;
  return new;
end;
$$;

create trigger content_posts_refresh_search_tags
  after insert or update of title, caption, topics, status, moderation_status, audience, is_official
  on public.content_posts
  for each row execute function private.refresh_content_post_search_tags();
revoke all on function private.refresh_content_post_search_tags() from public, anon, authenticated;

-- Existing candidate content is indexed only if it already meets the same public, approved,
-- synthetic, non-official video/audio and ready-primary-media gates as fresh content.
insert into public.content_post_search_tags(post_id, kind, value)
select p.id, 'hashtag', lower(matches.parts[1])
from public.content_posts p
join public.profiles author on author.id = p.author_id
cross join lateral regexp_matches(coalesce(p.title, '') || ' ' || coalesce(p.caption, ''), '#([[:alnum:]_]{2,40})', 'g') as matches(parts)
where p.format in ('video', 'audio') and p.status = 'published' and p.audience = 'public'
  and p.moderation_status = 'approved' and not p.is_official
  and author.account_kind = 'test' and author.status = 'active' and author.deleted_at is null
  and exists (
    select 1 from public.post_media_assets asset
    where asset.post_id = p.id and asset.owner_id = p.author_id and asset.status = 'ready'
      and asset.role = 'primary' and asset.media_kind::text = p.format::text
  )
on conflict (post_id, kind, value) do nothing;

insert into public.content_post_search_tags(post_id, kind, value)
select p.id, 'topic', topic.value
from public.content_posts p
join public.profiles author on author.id = p.author_id
cross join lateral unnest(coalesce(p.topics, '{}'::text[])) as topic(value)
where p.format in ('video', 'audio') and p.status = 'published' and p.audience = 'public'
  and p.moderation_status = 'approved' and not p.is_official
  and author.account_kind = 'test' and author.status = 'active' and author.deleted_at is null
  and char_length(topic.value) between 2 and 40 and topic.value !~ '[[:cntrl:]]'
  and exists (
    select 1 from public.post_media_assets asset
    where asset.post_id = p.id and asset.owner_id = p.author_id and asset.status = 'ready'
      and asset.role = 'primary' and asset.media_kind::text = p.format::text
  )
on conflict (post_id, kind, value) do nothing;

create or replace function public.svc_search_v1(
  p_viewer_id uuid,
  p_query text,
  p_type text,
  p_limit integer default 10
) returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private, pg_temp
as $$
declare
  v_query text;
  v_tag_query text;
  v_limit integer;
  v_results jsonb;
begin
  -- The authenticated Edge API performs NFKC normalization, lower-casing and trimming
  -- before calling this service-role-only function; terms are not logged or persisted.
  v_query := btrim(coalesce(p_query, ''));
  v_tag_query := regexp_replace(v_query, '^#+', '');
  v_limit := least(greatest(coalesce(p_limit, 10), 1), 20);

  if p_viewer_id is null or not exists (
    select 1 from public.profiles viewer
    where viewer.id = p_viewer_id and viewer.account_kind = 'test'
      and viewer.status = 'active' and viewer.deleted_at is null
  ) then
    raise exception 'search_caller_not_eligible' using errcode = '42501';
  end if;
  if char_length(v_query) < 2 or char_length(v_query) > 80
     or v_query ~ '[[:cntrl:]]'
     or p_type is null or p_type not in ('all', 'users', 'videos', 'audio', 'hashtags', 'topics') then
    raise exception 'search_request_invalid' using errcode = '22023';
  end if;

  with eligible_posts as not materialized (
    select p.id, p.author_id, p.format, p.title, p.caption, p.published_at,
      author.username::text as username, author.display_name
    from public.content_posts p
    join public.profiles author on author.id = p.author_id
    where p.format in ('video', 'audio')
      and p.status = 'published'
      and p.moderation_status = 'approved'
      and p.is_official = false
      and p.audience = 'public'
      and author.account_kind = 'test'
      and author.status = 'active'
      and author.deleted_at is null
      and public.svc_can_view_feed_author(p_viewer_id, p.author_id)
      and exists (
        select 1 from public.post_media_assets asset
        where asset.post_id = p.id and asset.owner_id = p.author_id
          and asset.status = 'ready' and asset.role = 'primary'
          and asset.media_kind::text = p.format::text
      )
  ),
  user_results as (
    select 1 as category_order,
      case when lower(p.username::text) = v_query then 0 else 1 end as match_order,
      null::timestamptz as time_order,
      lower(p.username::text) as sort_key,
      jsonb_build_object('kind', 'user', 'username', p.username::text, 'display_name', p.display_name) as item
    from public.profiles p
    where p_type in ('all', 'users')
      and p.account_kind = 'test' and p.status = 'active' and p.deleted_at is null
      and private.can_view_profile(p_viewer_id, p.id)
      and (
        left(lower(p.username::text), char_length(v_query)) = v_query
        or to_tsvector('simple', coalesce(p.display_name, '')) @@ plainto_tsquery('simple', v_query)
      )
    order by (lower(p.username::text) = v_query) desc, lower(p.username::text)
    limit v_limit
  ),
  video_results as (
    select 2 as category_order, 0 as match_order, p.published_at as time_order, p.id::text as sort_key,
      jsonb_build_object('kind', 'video', 'post_id', p.id, 'title', p.title,
        'caption_excerpt', left(p.caption, 240),
        'author', jsonb_build_object('username', p.username, 'display_name', p.display_name)) as item
    from eligible_posts p
    where p_type in ('all', 'videos') and p.format = 'video'
      and (
        to_tsvector('simple', coalesce(p.title, '') || ' ' || coalesce(p.caption, '')) @@ plainto_tsquery('simple', v_query)
        or exists (select 1 from public.content_post_search_tags tag
          where tag.post_id = p.id and char_length(v_tag_query) >= 2 and strpos(tag.value, v_tag_query) > 0)
      )
    order by p.published_at desc, p.id desc
    limit v_limit
  ),
  audio_results as (
    select 3 as category_order, 0 as match_order, p.published_at as time_order, p.id::text as sort_key,
      jsonb_build_object('kind', 'audio', 'post_id', p.id, 'title', p.title,
        'caption_excerpt', left(p.caption, 240),
        'author', jsonb_build_object('username', p.username, 'display_name', p.display_name)) as item
    from eligible_posts p
    where p_type in ('all', 'audio') and p.format = 'audio'
      and (
        to_tsvector('simple', coalesce(p.title, '') || ' ' || coalesce(p.caption, '')) @@ plainto_tsquery('simple', v_query)
        or exists (select 1 from public.content_post_search_tags tag
          where tag.post_id = p.id and char_length(v_tag_query) >= 2 and strpos(tag.value, v_tag_query) > 0)
      )
    order by p.published_at desc, p.id desc
    limit v_limit
  ),
  hashtag_results as (
    select distinct 4 as category_order, 0 as match_order, null::timestamptz as time_order,
      tag.value as sort_key, jsonb_build_object('kind', 'hashtag', 'value', tag.value) as item
    from eligible_posts p
    join public.content_post_search_tags tag on tag.post_id = p.id and tag.kind = 'hashtag'
    where p_type in ('all', 'hashtags') and char_length(v_tag_query) >= 2 and strpos(tag.value, v_tag_query) > 0
    order by tag.value
    limit v_limit
  ),
  topic_results as (
    select distinct 5 as category_order, 0 as match_order, null::timestamptz as time_order,
      tag.value as sort_key, jsonb_build_object('kind', 'topic', 'value', tag.value) as item
    from eligible_posts p
    join public.content_post_search_tags tag on tag.post_id = p.id and tag.kind = 'topic'
    where p_type in ('all', 'topics') and char_length(v_tag_query) >= 2 and strpos(tag.value, v_tag_query) > 0
    order by tag.value
    limit v_limit
  )
  select coalesce(jsonb_agg(results.item order by results.category_order, results.match_order,
    results.time_order desc nulls last, results.sort_key), '[]'::jsonb)
    into v_results
    from (
      select * from user_results
      union all select * from video_results
      union all select * from audio_results
      union all select * from hashtag_results
      union all select * from topic_results
    ) results;

  return jsonb_build_object('results', coalesce(v_results, '[]'::jsonb));
end;
$$;

revoke all on function public.svc_search_v1(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.svc_search_v1(uuid, text, text, integer) to service_role;

comment on table public.content_post_search_tags is 'Service-role SELECT only derived tags for currently searchable content; every result still requires live visibility checks.';
comment on column public.content_posts.topics is 'Creator-supplied normalized topic labels; never query history. Search results are limited to currently visible public video/audio posts.';
comment on function public.svc_search_v1(uuid, text, text, integer) is 'Service-role-only authenticated search over currently visible synthetic public profiles and published video/audio. Does not persist query terms or expose media URLs.';
