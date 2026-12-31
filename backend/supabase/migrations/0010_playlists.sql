-- Candidate-only V5 playlist schema. Local isolated validation only; do not apply to shared Supabase.
-- Privacy is stored separately as the playlist_access logical entity so every read must
-- consult current access policy; authorization and item visibility remain Edge API decisions.

create table public.playlists (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 80),
  description text not null default '' check (char_length(description) <= 1000),
  cover_asset_id uuid references public.post_media_assets(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index playlists_owner_updated_idx on public.playlists(owner_id, updated_at desc, id)
  where deleted_at is null;

create table public.playlist_access (
  playlist_id uuid primary key references public.playlists(id) on delete cascade,
  privacy public.content_audience not null default 'only_me',
  updated_at timestamptz not null default now()
);

create table public.playlist_items (
  id uuid primary key default gen_random_uuid(),
  playlist_id uuid not null references public.playlists(id) on delete cascade,
  -- Preserve the user's ordered slot when a source post is physically removed.
  post_id uuid references public.content_posts(id) on delete set null,
  position smallint not null check (position between 0 and 99),
  added_at timestamptz not null default now(),
  constraint playlist_items_order_unique unique (playlist_id, position) deferrable initially deferred
);
create unique index playlist_items_post_unique_idx on public.playlist_items(playlist_id, post_id)
  where post_id is not null;
create index playlist_items_post_idx on public.playlist_items(post_id) where post_id is not null;

create trigger playlists_touch before update on public.playlists
  for each row execute function private.touch_updated_at();

create or replace function private.playlist_insert_access_row()
returns trigger language plpgsql security definer
set search_path = pg_catalog, public, private
as $$
begin
  insert into public.playlist_access(playlist_id, privacy) values (new.id, 'only_me');
  return new;
end;
$$;
create trigger playlists_create_access after insert on public.playlists
  for each row execute function private.playlist_insert_access_row();

alter table public.playlists enable row level security;
alter table public.playlist_access enable row level security;
alter table public.playlist_items enable row level security;
revoke all on public.playlists, public.playlist_access, public.playlist_items from public, anon, authenticated;
grant select, insert, update, delete on public.playlists, public.playlist_access, public.playlist_items to service_role;
revoke all on function private.playlist_insert_access_row() from public, anon, authenticated;

-- Serialize playlist creation against the owner's profile row so the per-owner cap is atomic.
create or replace function public.svc_create_playlist(
  p_owner_id uuid, p_title text, p_description text, p_privacy public.content_audience
) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, private
as $$
declare v_id uuid; v_count integer;
begin
  if p_owner_id is null or p_title is null or char_length(btrim(p_title)) not between 1 and 80
     or p_description is null or char_length(p_description) > 1000 or p_privacy is null then
    raise exception 'playlist_invalid' using errcode = '22023';
  end if;
  perform 1 from public.profiles p
    where p.id=p_owner_id and p.account_kind='test' and p.status='active' and p.deleted_at is null
    for update;
  if not found then return null; end if;
  select count(*) into v_count from public.playlists p where p.owner_id=p_owner_id and p.deleted_at is null;
  if v_count >= 50 then raise exception 'playlist_limit' using errcode = '23514'; end if;
  insert into public.playlists(owner_id,title,description)
    values (p_owner_id,btrim(p_title),p_description) returning id into v_id;
  update public.playlist_access set privacy=p_privacy where playlist_id=v_id;
  return v_id;
end;
$$;

create or replace function public.svc_update_playlist(
  p_playlist_id uuid, p_owner_id uuid,
  p_has_title boolean, p_title text,
  p_has_description boolean, p_description text,
  p_has_privacy boolean, p_privacy public.content_audience,
  p_has_cover boolean, p_cover_asset_id uuid
) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, private
as $$
declare v_rows integer;
begin
  if p_playlist_id is null or p_owner_id is null then return false; end if;
  perform 1 from public.playlists p where p.id=p_playlist_id and p.owner_id=p_owner_id and p.deleted_at is null for update;
  if not found then return false; end if;
  if p_has_title and (p_title is null or char_length(btrim(p_title)) not between 1 and 80) then
    raise exception 'playlist_title_invalid' using errcode = '22023';
  end if;
  if p_has_description and (p_description is null or char_length(p_description) > 1000) then
    raise exception 'playlist_description_invalid' using errcode = '22023';
  end if;
  if p_has_privacy and p_privacy is null then raise exception 'playlist_privacy_invalid' using errcode = '22023'; end if;
  update public.playlists set
    title=case when p_has_title then btrim(p_title) else title end,
    description=case when p_has_description then p_description else description end,
    cover_asset_id=case when p_has_cover then p_cover_asset_id else cover_asset_id end
    where id=p_playlist_id and owner_id=p_owner_id and deleted_at is null;
  if p_has_privacy then
    update public.playlist_access set privacy=p_privacy where playlist_id=p_playlist_id;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then return false; end if;
  end if;
  return true;
end;
$$;

-- Lock the parent row to serialize append/remove/reorder and keep zero-based positions contiguous.
create or replace function public.svc_append_playlist_item(
  p_playlist_id uuid, p_owner_id uuid, p_post_id uuid
) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, private
as $$
declare v_position integer; v_id uuid;
begin
  if p_playlist_id is null or p_owner_id is null or p_post_id is null then return null; end if;
  perform 1 from public.playlists p where p.id=p_playlist_id and p.owner_id=p_owner_id and p.deleted_at is null for update;
  if not found then return null; end if;
  select count(*) into v_position from public.playlist_items i where i.playlist_id=p_playlist_id;
  if v_position >= 100 then raise exception 'playlist_item_limit' using errcode = '23514'; end if;
  if exists (select 1 from public.playlist_items i where i.playlist_id=p_playlist_id and i.post_id=p_post_id) then
    raise exception 'playlist_item_duplicate' using errcode = '23505';
  end if;
  insert into public.playlist_items(playlist_id,post_id,position)
    values (p_playlist_id,p_post_id,v_position) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.svc_remove_playlist_item(
  p_playlist_id uuid, p_owner_id uuid, p_item_id uuid
) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, private
as $$
declare v_removed uuid;
begin
  if p_playlist_id is null or p_owner_id is null or p_item_id is null then return false; end if;
  perform 1 from public.playlists p where p.id=p_playlist_id and p.owner_id=p_owner_id and p.deleted_at is null for update;
  if not found then return false; end if;
  delete from public.playlist_items i where i.playlist_id=p_playlist_id and i.id=p_item_id returning i.id into v_removed;
  if v_removed is null then return false; end if;
  with numbered as (
    select i.id, (row_number() over (order by i.position, i.id)-1)::smallint as new_position
    from public.playlist_items i where i.playlist_id=p_playlist_id
  )
  update public.playlist_items i set position=n.new_position from numbered n where i.id=n.id;
  return true;
end;
$$;

create or replace function public.svc_reorder_playlist_items(
  p_playlist_id uuid, p_owner_id uuid, p_item_ids uuid[]
) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, private
as $$
declare v_count integer;
begin
  if p_playlist_id is null or p_owner_id is null or p_item_ids is null or cardinality(p_item_ids) > 100 then return false; end if;
  perform 1 from public.playlists p where p.id=p_playlist_id and p.owner_id=p_owner_id and p.deleted_at is null for update;
  if not found then return false; end if;
  select count(*) into v_count from public.playlist_items i where i.playlist_id=p_playlist_id;
  if v_count <> cardinality(p_item_ids) then return false; end if;
  if cardinality(p_item_ids) <> (select count(distinct u.item_id) from unnest(p_item_ids) as u(item_id)) then return false; end if;
  if exists (select 1 from unnest(p_item_ids) as u(item_id) where not exists (
    select 1 from public.playlist_items i where i.playlist_id=p_playlist_id and i.id=u.item_id
  )) then return false; end if;
  update public.playlist_items i set position=(x.ordinality-1)::smallint
    from unnest(p_item_ids) with ordinality as x(item_id,ordinality)
    where i.playlist_id=p_playlist_id and i.id=x.item_id;
  return true;
end;
$$;

revoke all on function public.svc_create_playlist(uuid,text,text,public.content_audience) from public, anon, authenticated;
revoke all on function public.svc_update_playlist(uuid,uuid,boolean,text,boolean,text,boolean,public.content_audience,boolean,uuid) from public, anon, authenticated;
revoke all on function public.svc_append_playlist_item(uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.svc_remove_playlist_item(uuid,uuid,uuid) from public, anon, authenticated;
revoke all on function public.svc_reorder_playlist_items(uuid,uuid,uuid[]) from public, anon, authenticated;
grant execute on function public.svc_create_playlist(uuid,text,text,public.content_audience) to service_role;
grant execute on function public.svc_update_playlist(uuid,uuid,boolean,text,boolean,text,boolean,public.content_audience,boolean,uuid) to service_role;
grant execute on function public.svc_append_playlist_item(uuid,uuid,uuid) to service_role;
grant execute on function public.svc_remove_playlist_item(uuid,uuid,uuid) to service_role;
grant execute on function public.svc_reorder_playlist_items(uuid,uuid,uuid[]) to service_role;

comment on table public.playlists is 'Server-owned test-account playlists. deleted_at provides a reversible soft delete.';
comment on table public.playlist_access is 'Current playlist audience policy; evaluated against live profile and relationship state on every API read.';
comment on table public.playlist_items is 'Ordered playlist video references; deleted source posts leave a removable unavailable slot.';
