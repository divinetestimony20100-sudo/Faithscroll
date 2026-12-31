-- Candidate-only Stories/Highlights schema. Server APIs use service_role after JWT verification.
create type public.story_audience as enum ('public','followers','friends');
create type public.story_status as enum ('draft','uploading','pending_review','active','rejected','expired','removed');
create type public.story_moderation_status as enum ('pending','approved','rejected');
create type public.story_slide_kind as enum ('text','image','video','audio');
create type public.story_asset_status as enum ('upload_pending','ready','failed','canceled');

create table public.stories (
 id uuid primary key default gen_random_uuid(), author_id uuid not null references public.profiles(id),
 idempotency_key uuid not null, audience public.story_audience not null,
 status public.story_status not null default 'draft', moderation_status public.story_moderation_status not null default 'pending',
 is_official boolean not null default false, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 submitted_at timestamptz, published_at timestamptz, expires_at timestamptz,
 unique(author_id,idempotency_key), unique(id,author_id), check ((status='active')=(published_at is not null and expires_at is not null)),
 check (not is_official or audience='public')
);
create index stories_feed_idx on public.stories(status,moderation_status,expires_at desc,created_at desc);
create index stories_author_idx on public.stories(author_id,created_at desc);

create table public.story_slides (
 id uuid primary key default gen_random_uuid(), story_id uuid not null references public.stories(id) on delete cascade,
 slide_order smallint not null check(slide_order between 0 and 9), kind public.story_slide_kind not null,
 text_content text, stickers jsonb not null default '[]'::jsonb, scripture_reference varchar(120), created_at timestamptz not null default now(),
 unique(story_id,slide_order), unique(id,story_id), check(jsonb_typeof(stickers)='array'), check(text_content is null or length(text_content)<=5000)
);
create index story_slides_story_idx on public.story_slides(story_id,slide_order);

create table public.story_assets (
 id uuid primary key default gen_random_uuid(), story_id uuid not null, slide_id uuid not null,
 owner_id uuid not null references public.profiles(id), media_kind public.story_slide_kind not null check(media_kind in ('image','video','audio')),
 storage_path text not null unique, expected_mime_type text not null, expected_size_bytes bigint not null check(expected_size_bytes between 1 and 52428800),
 actual_mime_type text, actual_size_bytes bigint, signature_verified boolean not null default false,
 status public.story_asset_status not null default 'upload_pending', upload_expires_at timestamptz not null,
 created_at timestamptz not null default now(),
 constraint story_asset_slide_fk foreign key(slide_id,story_id) references public.story_slides(id,story_id) on delete cascade,
 constraint story_asset_owner_fk foreign key(story_id,owner_id) references public.stories(id,author_id) on delete cascade,
 unique(slide_id)
);

create table public.story_highlights (
 id uuid primary key default gen_random_uuid(), owner_id uuid not null references public.profiles(id) on delete cascade,
 title varchar(80) not null, display_order integer not null default 0 check(display_order>=0),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique(owner_id,display_order), unique(id,owner_id)
);
create table public.story_highlight_items (
 highlight_id uuid not null references public.story_highlights(id) on delete cascade,
 story_id uuid not null references public.stories(id) on delete cascade,
 owner_id uuid not null references public.profiles(id) on delete cascade, display_order integer not null check(display_order>=0),
 created_at timestamptz not null default now(), primary key(highlight_id,story_id), unique(highlight_id,display_order),
 foreign key(highlight_id,owner_id) references public.story_highlights(id,owner_id),
 foreign key(story_id,owner_id) references public.stories(id,author_id)
);
create table public.story_review_audit (
 id uuid primary key default gen_random_uuid(), story_id uuid not null references public.stories(id),
 reviewer_id uuid not null references public.profiles(id), creator_id uuid not null references public.profiles(id),
 decision public.story_moderation_status not null check(decision in ('approved','rejected')),
 created_at timestamptz not null default now(), request_id text not null, check(reviewer_id<>creator_id)
);

-- Feature off by default; migration 0002 already seeds this flag. Include all required
-- columns in case a compatible isolated schema does not contain the seed row.
insert into public.feature_flags(key,enabled,description,phase)
values ('stories',false,'Stories and highlights','C')
on conflict(key) do update set enabled=false;

do $$ declare t text; begin
 foreach t in array array['stories','story_slides','story_assets','story_highlights','story_highlight_items','story_review_audit'] loop
   execute format('alter table public.%I enable row level security',t);
   execute format('revoke all on public.%I from public, anon, authenticated',t);
   execute format('grant select,insert,update,delete on public.%I to service_role',t);
 end loop;
end $$;
revoke all on public.stories, public.story_slides, public.story_assets, public.story_highlights, public.story_highlight_items, public.story_review_audit from public,anon,authenticated;
comment on table public.stories is 'Stories expire at expires_at regardless of asynchronous cleanup; legally retained rows are not automatically deleted.';
comment on table public.story_assets is 'Private media records require complete-byte signature validation before ready.';
