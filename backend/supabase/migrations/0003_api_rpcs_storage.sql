-- FaithScroll Phase A migration 0003: API RPCs, owner bootstrap, storage buckets

create or replace function public.api_health()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'service', 'faithscroll-api',
    'time', now(),
    'region', 'eu-west-3',
    'legal_status', (select legal_status from public.launch_control where id = 1),
    'cameroon_processing', (select cameroon_processing from public.launch_control where id = 1)
  );
$$;
grant execute on function public.api_health() to anon, authenticated;

create or replace function public.svc_consume_rate_limit(p_bucket text, p_key_hash text, p_limit int, p_window_seconds int)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_count int;
begin
  insert into public.rate_limits(bucket, key_hash, window_start, count)
  values (p_bucket, p_key_hash, v_window, 1)
  on conflict (bucket, key_hash, window_start) do update set count = public.rate_limits.count + 1
  returning count into v_count;
  return v_count <= p_limit;
end;
$$;

-- Atomically consume one use of a staging/owner invite. Returns the invite id or null.
create or replace function public.svc_consume_invite(p_code_hash text, p_kind text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  update public.staging_invites
     set uses = uses + 1
   where code_hash = p_code_hash and kind = p_kind and revoked_at is null
     and expires_at > now() and uses < max_uses
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.svc_consume_rate_limit(text, text, int, int) from public, anon, authenticated;
revoke execute on function public.svc_consume_invite(text, text) from public, anon, authenticated;
grant execute on function public.svc_consume_rate_limit(text, text, int, int) to service_role;
grant execute on function public.svc_consume_invite(text, text) to service_role;

-- One-time owner bootstrap: requires a valid token AND an MFA (aal2) session.
create or replace function public.owner_bootstrap_claim(p_token text, p_request_id text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_hash text := encode(extensions.digest(p_token, 'sha256'), 'hex');
  v_token public.owner_bootstrap_tokens;
  v_kind public.app_account_kind;
begin
  if v_uid is null then raise exception 'auth_required' using errcode = '42501'; end if;
  if coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2' then
    raise exception 'mfa_required' using errcode = '42501';
  end if;
  select account_kind into v_kind from public.profiles where id = v_uid;
  if v_kind is distinct from 'owner_staff' then
    raise exception 'owner_account_required' using errcode = '42501';
  end if;
  select * into v_token from public.owner_bootstrap_tokens
   where token_hash = v_hash and used_at is null and expires_at > now() for update;
  if not found then raise exception 'bootstrap_token_invalid' using errcode = '42501'; end if;

  insert into public.staff_role_assignments(user_id, role, granted_by, reason)
  values (v_uid, 'owner', v_uid, 'one-time owner bootstrap token')
  on conflict do nothing;

  update public.owner_bootstrap_tokens set used_at = now(), used_by = v_uid where id = v_token.id;
  perform private.audit('owner.bootstrap.claim', 'user:' || v_uid::text, jsonb_build_object('token_id', v_token.id), v_uid, 'user', p_request_id);
  return jsonb_build_object('ok', true, 'role', 'owner');
end;
$$;

-- Owner-only, MFA step-up: record a legal review and change launch control.
create or replace function public.owner_record_launch_control(
  p_legal_status text,
  p_reviewer_name text default null,
  p_firm text default null,
  p_review_date date default null,
  p_scope text default null,
  p_outcome text default null,
  p_conditions text default null,
  p_document_refs text[] default '{}',
  p_cameroon_processing text default null,
  p_cameroon_ref text default null,
  p_transfer_authorisation text default null,
  p_dpia_completed boolean default null,
  p_processing_register_completed boolean default null,
  p_request_id text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if not private.is_owner() then raise exception 'owner_required' using errcode = '42501'; end if;
  if coalesce(auth.jwt() ->> 'aal', 'aal1') <> 'aal2' then
    raise exception 'mfa_required' using errcode = '42501';
  end if;
  if p_legal_status not in ('hold','approved_with_conditions','approved') then
    raise exception 'invalid_legal_status';
  end if;

  if p_legal_status <> 'hold' then
    if coalesce(p_reviewer_name,'') = '' or coalesce(p_firm,'') = '' or p_review_date is null or coalesce(p_scope,'') = '' then
      raise exception 'legal_review_details_required';
    end if;
    if p_outcome is null or p_outcome <> p_legal_status then
      raise exception 'outcome_must_match_status';
    end if;
    insert into public.legal_review_records(reviewer_name, firm, review_date, scope, outcome, conditions, document_refs, recorded_by)
    values (p_reviewer_name, p_firm, p_review_date, p_scope, p_outcome::public.review_outcome, p_conditions, coalesce(p_document_refs, '{}'), v_uid);
  end if;

  update public.launch_control set
    legal_status = p_legal_status::public.legal_status,
    legal_review = case when p_legal_status = 'hold' then legal_review else jsonb_build_object(
      'reviewer_name', p_reviewer_name, 'firm', p_firm, 'review_date', p_review_date, 'scope', p_scope,
      'outcome', p_outcome, 'conditions', p_conditions, 'document_refs', coalesce(p_document_refs, '{}'),
      'cameroon_authorisation_ref', p_cameroon_ref) end,
    cameroon_processing = coalesce(p_cameroon_processing, cameroon_processing)::public.authorisation_state,
    transfer_authorisation = coalesce(p_transfer_authorisation, transfer_authorisation)::public.authorisation_state,
    dpia_completed = coalesce(p_dpia_completed, dpia_completed),
    processing_register_completed = coalesce(p_processing_register_completed, processing_register_completed),
    authorised_by = case when p_legal_status = 'hold' then null else v_uid end,
    authorised_at = case when p_legal_status = 'hold' then null else now() end,
    updated_by = v_uid
  where id = 1;

  perform private.audit('launch_control.update', 'launch_control:1', jsonb_build_object(
    'legal_status', p_legal_status, 'cameroon_processing', p_cameroon_processing, 'transfer_authorisation', p_transfer_authorisation,
    'reviewer', p_reviewer_name, 'firm', p_firm), v_uid, 'user', p_request_id);

  return (select to_jsonb(lc) from public.launch_control lc where id = 1);
end;
$$;

grant execute on function public.owner_bootstrap_claim(text, text) to authenticated;
grant execute on function public.owner_record_launch_control(text, text, text, date, text, text, text, text[], text, text, text, boolean, boolean, text) to authenticated;

-- Private storage buckets (all access via short-lived signed URLs issued by the API after permission checks).
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types) values
  ('media', 'media', false, 52428800, array['video/mp4','video/quicktime','video/webm','audio/mpeg','audio/mp4','audio/aac','audio/wav','image/jpeg','image/png','image/webp','image/gif']),
  ('avatars', 'avatars', false, 5242880, array['image/jpeg','image/png','image/webp']),
  ('branding', 'branding', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
