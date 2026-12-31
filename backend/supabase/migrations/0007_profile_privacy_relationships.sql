-- FaithScroll Phase B migration 0007: profile visibility and user relationships.
-- Candidate-only proposal. It must pass isolated security tests and legal review before any shared use.
-- All social graph tables are server-owned; browser/mobile roles receive no direct grants.

create type public.follow_request_state as enum ('pending', 'accepted', 'rejected', 'canceled');

create table public.account_settings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  is_private boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  followed_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followed_id),
  check (follower_id <> followed_id)
);

create table public.follow_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  target_id uuid not null references public.profiles(id) on delete cascade,
  state public.follow_request_state not null default 'pending',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (requester_id <> target_id)
);
create unique index follow_requests_one_pending_idx
  on public.follow_requests(requester_id, target_id) where state = 'pending';
create index follows_followed_created_idx on public.follows(followed_id, created_at desc, follower_id);
create index follows_follower_created_idx on public.follows(follower_id, created_at desc, followed_id);
create index follow_requests_target_state_idx on public.follow_requests(target_id, state, created_at desc);
create index follow_requests_requester_state_idx on public.follow_requests(requester_id, state, created_at desc);

create table public.user_blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index user_blocks_blocked_idx on public.user_blocks(blocked_id, blocker_id);

create table public.user_mutes (
  muter_id uuid not null references public.profiles(id) on delete cascade,
  muted_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (muter_id, muted_id),
  check (muter_id <> muted_id)
);
create index user_mutes_muted_idx on public.user_mutes(muted_id, muter_id);

create trigger account_settings_touch before update on public.account_settings
  for each row execute function private.touch_updated_at();
create trigger follow_requests_touch before update on public.follow_requests
  for each row execute function private.touch_updated_at();

alter table public.account_settings enable row level security;
alter table public.follows enable row level security;
alter table public.follow_requests enable row level security;
alter table public.user_blocks enable row level security;
alter table public.user_mutes enable row level security;
revoke all on public.account_settings, public.follows, public.follow_requests, public.user_blocks, public.user_mutes from public, anon, authenticated;
grant select, insert, update, delete on public.account_settings, public.follows, public.follow_requests, public.user_blocks, public.user_mutes to service_role;

create or replace function private.relationship_blocks(p_viewer uuid, p_target uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.user_blocks b
    where (b.blocker_id = p_viewer and b.blocked_id = p_target)
       or (b.blocker_id = p_target and b.blocked_id = p_viewer)
  );
$$;

create or replace function private.can_view_profile(p_viewer uuid, p_target uuid)
returns boolean language sql stable security definer
set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.profiles p
    where p_viewer is not null and p.id = p_target and p.status = 'active' and p.deleted_at is null
      and not private.relationship_blocks(p_viewer, p_target)
      and (
        p_viewer = p_target
        or coalesce((select s.is_private from public.account_settings s where s.user_id = p_target), false) = false
        or exists (select 1 from public.follows f where f.follower_id = p_viewer and f.followed_id = p_target)
      )
  );
$$;

create or replace function public.svc_can_view_feed_author(p_viewer_id uuid, p_author_id uuid)
returns boolean language sql stable security definer
set search_path = public, private, pg_temp as $$
  select private.can_view_profile(p_viewer_id, p_author_id)
    and not exists (
      select 1 from public.user_mutes m
      where m.muter_id = p_viewer_id and m.muted_id = p_author_id
    );
$$;

-- Return only an allow-listed public card; internal ids, email, bio, roles and moderation data are omitted.
create or replace function public.svc_get_profile_card(p_viewer_id uuid, p_username text)
returns jsonb language sql stable security definer
set search_path = public, extensions, private, pg_temp as $$
  select jsonb_build_object('username', p.username, 'display_name', p.display_name,
      'is_private', coalesce(s.is_private, false))
  from public.profiles p
  left join public.account_settings s on s.user_id = p.id
  where lower(p.username::text) = lower(trim(p_username))
    and private.can_view_profile(p_viewer_id, p.id)
  limit 1;
$$;

create or replace function public.svc_get_account_privacy(p_user_id uuid)
returns jsonb language sql stable security definer
set search_path = public, pg_temp as $$
  select jsonb_build_object('is_private', coalesce(s.is_private, false))
  from public.profiles p left join public.account_settings s on s.user_id = p.id
  where p.id = p_user_id and p.status = 'active' and p.deleted_at is null;
$$;

create or replace function public.svc_set_account_privacy(p_user_id uuid, p_is_private boolean)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare v_result jsonb;
begin
  if p_is_private is null then raise exception 'invalid_privacy_setting' using errcode = '22023'; end if;
  if not exists (select 1 from public.profiles p where p.id=p_user_id and p.status='active' and p.deleted_at is null) then
    raise exception 'active_profile_required' using errcode = '42501';
  end if;
  insert into public.account_settings(user_id, is_private) values (p_user_id, p_is_private)
  on conflict (user_id) do update set is_private = excluded.is_private;
  select jsonb_build_object('is_private', is_private) into v_result
    from public.account_settings where user_id = p_user_id;
  return v_result;
end;
$$;

-- All actions are atomic. p_actor_id is supplied only by the service-role Edge API after token validation.
create or replace function public.svc_relationship_action(p_actor_id uuid, p_target_id uuid, p_action text)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_private boolean;
  v_request_id uuid;
  v_outcome text;
begin
  if p_actor_id is null or p_target_id is null or p_actor_id = p_target_id then
    raise exception 'invalid_relationship_target' using errcode = '22023';
  end if;
  if p_action is null or p_action not in ('follow','unfollow','accept','reject','block','unblock','mute','unmute') then
    raise exception 'invalid_relationship_action' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id=p_actor_id and p.status='active' and p.deleted_at is null)
     or not exists (select 1 from public.profiles p where p.id=p_target_id and p.status='active' and p.deleted_at is null) then
    raise exception 'active_profile_required' using errcode = '42501';
  end if;

  if p_action = 'follow' then
    if private.relationship_blocks(p_actor_id, p_target_id) then raise exception 'relationship_blocked' using errcode = '42501'; end if;
    select coalesce(s.is_private, false) into v_private from public.profiles p
      left join public.account_settings s on s.user_id=p.id where p.id=p_target_id;
    if v_private then
      insert into public.follow_requests(requester_id,target_id,state) values (p_actor_id,p_target_id,'pending')
      on conflict (requester_id,target_id) where state='pending' do nothing;
      return jsonb_build_object('state','requested');
    end if;
    insert into public.follows(follower_id,followed_id) values (p_actor_id,p_target_id) on conflict do nothing;
    return jsonb_build_object('state','following');
  elsif p_action = 'unfollow' then
    delete from public.follows where follower_id=p_actor_id and followed_id=p_target_id;
    update public.follow_requests set state='canceled' where requester_id=p_actor_id and target_id=p_target_id and state='pending';
    return jsonb_build_object('state','not_following');
  elsif p_action in ('accept','reject') then
    if private.relationship_blocks(p_actor_id,p_target_id) then raise exception 'relationship_blocked' using errcode = '42501'; end if;
    select id into v_request_id from public.follow_requests
      where requester_id=p_target_id and target_id=p_actor_id and state='pending' for update;
    if v_request_id is null then raise exception 'follow_request_not_found' using errcode = 'P0002'; end if;
    if p_action='accept' then
      insert into public.follows(follower_id,followed_id) values (p_target_id,p_actor_id) on conflict do nothing;
      v_outcome := 'following';
    else
      v_outcome := 'rejected';
    end if;
    update public.follow_requests set state=case when p_action='accept' then 'accepted'::public.follow_request_state else 'rejected'::public.follow_request_state end
      where id=v_request_id;
    return jsonb_build_object('state',v_outcome);
  elsif p_action = 'block' then
    insert into public.user_blocks(blocker_id,blocked_id) values (p_actor_id,p_target_id) on conflict do nothing;
    delete from public.follows where (follower_id=p_actor_id and followed_id=p_target_id) or (follower_id=p_target_id and followed_id=p_actor_id);
    update public.follow_requests set state='canceled'
      where state='pending' and ((requester_id=p_actor_id and target_id=p_target_id) or (requester_id=p_target_id and target_id=p_actor_id));
    return jsonb_build_object('state','blocked');
  elsif p_action = 'unblock' then
    delete from public.user_blocks where blocker_id=p_actor_id and blocked_id=p_target_id;
    return jsonb_build_object('state','unblocked');
  elsif p_action = 'mute' then
    insert into public.user_mutes(muter_id,muted_id) values (p_actor_id,p_target_id) on conflict do nothing;
    return jsonb_build_object('state','muted');
  else
    delete from public.user_mutes where muter_id=p_actor_id and muted_id=p_target_id;
    return jsonb_build_object('state','unmuted');
  end if;
end;
$$;

-- Only service_role may invoke these server-owned data APIs; Edge handlers must derive actor ids from a verified session.
revoke all on function private.relationship_blocks(uuid,uuid) from public, anon, authenticated;
revoke all on function private.can_view_profile(uuid,uuid) from public, anon, authenticated;
revoke all on function public.svc_get_profile_card(uuid,text) from public, anon, authenticated;
revoke all on function public.svc_can_view_feed_author(uuid,uuid) from public, anon, authenticated;
revoke all on function public.svc_get_account_privacy(uuid) from public, anon, authenticated;
revoke all on function public.svc_set_account_privacy(uuid,boolean) from public, anon, authenticated;
revoke all on function public.svc_relationship_action(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.svc_get_profile_card(uuid,text) to service_role;
grant execute on function public.svc_can_view_feed_author(uuid,uuid) to service_role;
grant execute on function public.svc_get_account_privacy(uuid) to service_role;
grant execute on function public.svc_set_account_privacy(uuid,boolean) to service_role;
grant execute on function public.svc_relationship_action(uuid,uuid,text) to service_role;

comment on table public.account_settings is 'Private per-account privacy controls. Server-owned until API and RLS tests pass.';
comment on table public.follows is 'Accepted directed follow relationships only.';
comment on table public.follow_requests is 'Private-account follow request lifecycle; accepted requests create a directed follows row.';
comment on table public.user_blocks is 'Bidirectional privacy barrier; block removes follows in both directions.';
comment on table public.user_mutes is 'One-way content suppression preference; it never grants access.';
