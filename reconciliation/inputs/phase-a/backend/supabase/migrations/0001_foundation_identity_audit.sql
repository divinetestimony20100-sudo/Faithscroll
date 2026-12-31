-- FaithScroll Phase A migration 0001: schemas, enums, identity, audit
-- All business rules are enforced server-side. RLS is enabled on every table with deny-by-default.

create extension if not exists pgcrypto with schema extensions;
create extension if not exists citext with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- Account kinds. 'test' = labelled staging account, 'owner_staff' = platform staff, 'member' = real end user.
create type public.app_account_kind as enum ('test', 'owner_staff', 'member');
create type public.account_status as enum ('active', 'suspended', 'pending_deletion', 'deleted');
create type public.staff_role as enum ('owner', 'admin', 'moderator');
create type public.legal_status as enum ('hold', 'approved_with_conditions', 'approved');
create type public.authorisation_state as enum ('blocked', 'pending', 'authorised');
create type public.review_outcome as enum ('approved', 'approved_with_conditions', 'rejected');

-- NOTE (Law 2024/017 s.5/48): profiles deliberately contain NO religion, denomination,
-- language or region/origin fields. UI language is stored on the device only.
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username extensions.citext not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null check (char_length(display_name) between 1 and 60),
  bio text check (char_length(bio) <= 500),
  avatar_path text,
  account_kind public.app_account_kind not null,
  status public.account_status not null default 'active',
  is_18_plus_declared boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.staff_role_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.staff_role not null,
  granted_by uuid,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  reason text
);
create unique index staff_role_active_unique on public.staff_role_assignments(user_id, role) where revoked_at is null;

-- Append-only audit log. No UPDATE/DELETE grants for any client role.
create table public.audit_logs (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  actor_kind text not null default 'system',
  action text not null,
  target text,
  details jsonb not null default '{}'::jsonb,
  request_id text
);

create or replace function private.block_mutation() returns trigger
language plpgsql as $$
begin
  raise exception 'append_only_table' using errcode = '42501';
end;
$$;

create trigger audit_logs_append_only
  before update or delete on public.audit_logs
  for each row execute function private.block_mutation();

create or replace function private.audit(p_action text, p_target text, p_details jsonb, p_actor uuid default null, p_actor_kind text default 'user', p_request_id text default null)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_logs(actor_id, actor_kind, action, target, details, request_id)
  values (p_actor, p_actor_kind, p_action, p_target, coalesce(p_details, '{}'::jsonb), p_request_id);
$$;

create or replace function private.has_staff_role(p_user uuid, p_roles public.staff_role[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.staff_role_assignments r
    where r.user_id = p_user and r.role = any(p_roles) and r.revoked_at is null
  );
$$;

create or replace function private.is_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select private.has_staff_role(auth.uid(), array['owner','admin','moderator']::public.staff_role[]);
$$;

create or replace function private.is_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select private.has_staff_role(auth.uid(), array['owner']::public.staff_role[]);
$$;

create or replace function private.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at = now(); return new; end; $$;

create trigger profiles_touch before update on public.profiles
  for each row execute function private.touch_updated_at();

alter table public.profiles enable row level security;
alter table public.staff_role_assignments enable row level security;
alter table public.audit_logs enable row level security;

-- Clients read their own profile; staff read all. Column-level UPDATE for self-service fields only.
create policy profiles_select_self on public.profiles for select to authenticated
  using (id = auth.uid() or private.is_staff());
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
revoke update on public.profiles from anon, authenticated;
grant update (display_name, bio, avatar_path) on public.profiles to authenticated;

create policy staff_roles_select on public.staff_role_assignments for select to authenticated
  using (user_id = auth.uid() or private.is_staff());
create policy audit_select_staff on public.audit_logs for select to authenticated
  using (private.has_staff_role(auth.uid(), array['owner','admin']::public.staff_role[]));

revoke all on public.profiles, public.staff_role_assignments, public.audit_logs from anon;
revoke insert, update, delete on public.audit_logs from authenticated, anon;
grant select on public.profiles, public.staff_role_assignments, public.audit_logs to authenticated;
revoke execute on function private.audit(text, text, jsonb, uuid, text, text) from public, anon, authenticated;
