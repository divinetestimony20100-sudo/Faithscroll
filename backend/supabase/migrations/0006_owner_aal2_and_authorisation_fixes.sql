-- FaithScroll reconciliation security remediation 0006.
-- Preserve 0001-0005 byte-for-byte; this migration fixes their identified runtime/policy gaps.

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
    cameroon_processing = coalesce(p_cameroon_processing::public.authorisation_state, cameroon_processing),
    transfer_authorisation = coalesce(p_transfer_authorisation::public.authorisation_state, transfer_authorisation),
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

revoke all on function public.owner_record_launch_control(text, text, text, date, text, text, text, text[], text, text, text, boolean, boolean, text) from public, anon;
grant execute on function public.owner_record_launch_control(text, text, text, date, text, text, text, text[], text, text, text, boolean, boolean, text) to authenticated;

drop policy if exists audit_select_staff on public.audit_logs;
create policy audit_select_staff on public.audit_logs for select to authenticated
  using (
    (select auth.jwt() ->> 'aal') = 'aal2'
    and (select private.has_staff_role((select auth.uid()), array['owner','admin']::public.staff_role[]))
  );
