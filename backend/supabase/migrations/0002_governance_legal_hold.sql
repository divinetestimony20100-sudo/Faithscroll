-- FaithScroll Phase A migration 0002: governance, legal hold, feature flags, invites

-- Singleton launch control. Defaults = legal hold. Real-user processing is blocked until an Owner
-- (MFA step-up) records a qualified legal review.
create table public.launch_control (
  id int primary key check (id = 1),
  legal_status public.legal_status not null default 'hold',
  cameroon_processing public.authorisation_state not null default 'blocked',
  transfer_authorisation public.authorisation_state not null default 'pending',
  dpia_completed boolean not null default false,
  processing_register_completed boolean not null default false,
  legal_review jsonb,
  authorised_by uuid,
  authorised_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.launch_control(id) values (1);

create table public.legal_review_records (
  id uuid primary key default gen_random_uuid(),
  reviewer_name text not null,
  firm text not null,
  review_date date not null,
  scope text not null,
  outcome public.review_outcome not null,
  conditions text,
  document_refs text[] not null default '{}',
  recorded_by uuid not null,
  recorded_at timestamptz not null default now()
);

create table public.processor_contracts (
  id uuid primary key default gen_random_uuid(),
  processor text not null,
  service text not null,
  dpa_ref text,
  dpa_signed boolean not null default false,
  data_location text,
  status text not null default 'not_started' check (status in ('not_started','requested','signed','not_applicable')),
  notes text,
  updated_at timestamptz not null default now()
);

create table public.processing_register (
  id uuid primary key default gen_random_uuid(),
  activity text not null,
  purpose text not null,
  data_categories text not null,
  sensitive boolean not null default false,
  legal_basis text,
  data_subjects text,
  recipients text,
  retention text,
  safeguards text,
  authorisation_ref text,
  updated_at timestamptz not null default now()
);

create table public.dpia_records (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  status text not null default 'not_started' check (status in ('not_started','in_progress','completed')),
  risks jsonb not null default '[]'::jsonb,
  mitigations text,
  evidence_ref text,
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.retention_policies (
  key text primary key,
  description text not null,
  retain_days int not null check (retain_days > 0),
  enforcement text not null default 'pending_legal_confirmation',
  updated_at timestamptz not null default now()
);
insert into public.retention_policies(key, description, retain_days, enforcement) values
  ('stories', 'Stories and slides after expiry', 1, 'job:stories'),
  ('abandoned_uploads', 'Unconfirmed uploads/media', 7, 'job:uploads'),
  ('deleted_media', 'Soft-deleted media objects before purge', 30, 'job:media_purge'),
  ('analytics_aggregates', 'Aggregate analytics buckets', 730, 'job:aggregates'),
  ('moderation_evidence', 'Moderation evidence (pending legal advice)', 730, 'pending_legal_confirmation'),
  ('security_logs', 'Security/audit logs', 365, 'pending_legal_confirmation'),
  ('rate_limits', 'Rate-limit counters', 2, 'job:rate_limits');

create table public.geographic_scope_rules (
  scope text primary key check (scope in ('cameroon_residents')),
  mode public.authorisation_state not null default 'blocked',
  authorisation_ref text,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.geographic_scope_rules(scope, mode) values ('cameroon_residents', 'blocked');

create table public.feature_flags (
  key text primary key,
  enabled boolean not null default false,
  description text not null,
  phase text not null,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
insert into public.feature_flags(key, enabled, description, phase) values
  ('maintenance_mode', false, 'Platform-wide maintenance mode', 'A'),
  ('search', false, 'Search (aggregate-only query storage)', 'B'),
  ('comments', false, 'Comments and reactions', 'B'),
  ('stories', false, 'Stories and highlights', 'C'),
  ('creator_applications', false, 'Creator applications and Studio', 'C'),
  ('messaging', false, 'Direct messaging', 'D'),
  ('playlists', false, 'Playlists', 'D'),
  ('analytics', false, 'Real analytics pipeline', 'C'),
  ('personalised_feed', false, 'Personalised Home ranking (profiling; off until legally cleared)', 'D'),
  ('ai_assistant', false, 'Gemini assistant (off until legally cleared)', 'D'),
  ('cloudflare_stream', false, 'Cloudflare Stream video (disabled until assessed)', 'later'),
  ('r2_storage', false, 'Cloudflare R2 EU-jurisdiction media storage', 'later'),
  ('export_delete', false, 'Self-service export and deletion', 'D');

create table public.platform_settings (
  key text primary key,
  value jsonb not null,
  is_public boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
insert into public.platform_settings(key, value, is_public) values
  ('platform.name', '"FaithScroll"', true),
  ('platform.min_age', '18', true),
  ('media.video_provider', '"original"', false),
  ('privacy.policy_version', '"draft-0"', true);

create table public.consent_records (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  policy_key text not null,
  policy_version text not null,
  granted boolean not null,
  at timestamptz not null default now(),
  ip_hash text
);

create table public.staging_invites (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,
  kind text not null default 'test' check (kind in ('test','owner')),
  label text,
  max_uses int not null default 1 check (max_uses > 0),
  uses int not null default 0,
  expires_at timestamptz not null default now() + interval '30 days',
  created_by uuid,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create table public.staging_invite_uses (
  id bigint generated always as identity primary key,
  invite_id uuid not null references public.staging_invites(id) on delete cascade,
  user_id uuid not null,
  at timestamptz not null default now()
);

create table public.rate_limits (
  bucket text not null,
  key_hash text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (bucket, key_hash, window_start)
);

create table public.owner_bootstrap_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid,
  created_at timestamptz not null default now()
);

-- Enforce the legal hold at the database level for profile creation.
create or replace function private.enforce_launch_hold() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  lc public.launch_control;
  invite_ok boolean;
begin
  select * into lc from public.launch_control where id = 1;
  if tg_op = 'INSERT' then
    if new.account_kind = 'member' then
      if lc.legal_status = 'hold' then
        raise exception 'legal_hold' using errcode = 'P0001',
          hint = 'Production processing of real users is blocked until the legal review is recorded.';
      end if;
    elsif new.account_kind = 'test' then
      select exists (
        select 1 from public.staging_invite_uses u
        join public.staging_invites i on i.id = u.invite_id
        where u.user_id = new.id and i.kind = 'test' and u.at > now() - interval '15 minutes'
      ) into invite_ok;
      if not invite_ok then
        raise exception 'test_account_requires_invite' using errcode = 'P0001';
      end if;
    end if;
    if not new.is_18_plus_declared then
      raise exception 'age_declaration_required' using errcode = 'P0001';
    end if;
  else
    -- account_kind may only move test -> member after legal clearance; never downgrade staff.
    if new.account_kind is distinct from old.account_kind then
      if old.account_kind in ('owner_staff','member') then
        raise exception 'account_kind_immutable' using errcode = 'P0001';
      end if;
      if new.account_kind = 'member' and lc.legal_status = 'hold' then
        raise exception 'legal_hold' using errcode = 'P0001';
      end if;
    end if;
  end if;
  return new;
end;
$$;

create trigger profiles_launch_hold
  before insert or update on public.profiles
  for each row execute function private.enforce_launch_hold();

-- Leaving the legal hold requires a recorded legal review by the same actor.
create or replace function private.enforce_legal_approval() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.legal_status <> 'hold' and old.legal_status = 'hold' then
    if new.legal_review is null or not exists (
      select 1 from public.legal_review_records r
      where r.recorded_by = auth.uid()
        and r.outcome::text = new.legal_status::text
        and r.recorded_at > now() - interval '5 minutes'
    ) then
      raise exception 'legal_review_required' using errcode = 'P0001';
    end if;
  end if;
  if new.cameroon_processing = 'authorised' and coalesce((new.legal_review->>'cameroon_authorisation_ref'), '') = '' then
    raise exception 'cameroon_authorisation_ref_required' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger launch_control_approval
  before update on public.launch_control
  for each row execute function private.enforce_legal_approval();

create trigger launch_control_touch before update on public.launch_control
  for each row execute function private.touch_updated_at();

alter table public.launch_control enable row level security;
alter table public.legal_review_records enable row level security;
alter table public.processor_contracts enable row level security;
alter table public.processing_register enable row level security;
alter table public.dpia_records enable row level security;
alter table public.retention_policies enable row level security;
alter table public.geographic_scope_rules enable row level security;
alter table public.feature_flags enable row level security;
alter table public.platform_settings enable row level security;
alter table public.consent_records enable row level security;
alter table public.staging_invites enable row level security;
alter table public.staging_invite_uses enable row level security;
alter table public.rate_limits enable row level security;
alter table public.owner_bootstrap_tokens enable row level security;

create policy launch_control_select_staff on public.launch_control for select to authenticated using (private.is_staff());
create policy legal_reviews_select_staff on public.legal_review_records for select to authenticated using (private.has_staff_role(auth.uid(), array['owner','admin']::public.staff_role[]));
create policy processor_contracts_select_staff on public.processor_contracts for select to authenticated using (private.has_staff_role(auth.uid(), array['owner','admin']::public.staff_role[]));
create policy processing_register_select_staff on public.processing_register for select to authenticated using (private.has_staff_role(auth.uid(), array['owner','admin']::public.staff_role[]));
create policy dpia_select_staff on public.dpia_records for select to authenticated using (private.has_staff_role(auth.uid(), array['owner','admin']::public.staff_role[]));
create policy retention_select_staff on public.retention_policies for select to authenticated using (private.is_staff());
create policy geo_select_staff on public.geographic_scope_rules for select to authenticated using (private.is_staff());
create policy flags_select_all on public.feature_flags for select to anon, authenticated using (true);
create policy settings_select_public on public.platform_settings for select to anon, authenticated using (is_public);
create policy consent_select_self on public.consent_records for select to authenticated using (user_id = auth.uid());

revoke insert, update, delete on public.launch_control, public.legal_review_records, public.processor_contracts,
  public.processing_register, public.dpia_records, public.retention_policies, public.geographic_scope_rules,
  public.feature_flags, public.platform_settings, public.consent_records, public.staging_invites,
  public.staging_invite_uses, public.rate_limits, public.owner_bootstrap_tokens from anon, authenticated;
grant select on public.launch_control, public.legal_review_records, public.processor_contracts, public.processing_register,
  public.dpia_records, public.retention_policies, public.geographic_scope_rules, public.feature_flags,
  public.platform_settings, public.consent_records to authenticated;
grant select on public.feature_flags, public.platform_settings to anon;

revoke execute on function private.enforce_launch_hold() from public, anon, authenticated;
revoke execute on function private.enforce_legal_approval() from public, anon, authenticated;
