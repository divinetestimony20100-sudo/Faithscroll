-- Harden Phase A functions and address Supabase linter findings.
-- Preserve authenticated access to owner RPCs because they are explicit API dependencies;
-- each function independently checks Owner role + aal2 (see migration 0003).

-- Health is only called by the API Edge Function using its service-role client.
revoke all on function public.api_health() from public, anon, authenticated;
grant execute on function public.api_health() to service_role;

-- Owner operations must never be callable by anonymous users; authenticated access is required
-- for the app-facing RPCs and remains guarded by auth.uid(), owner role, and AAL2 checks.
revoke all on function public.owner_bootstrap_claim(text, text) from public, anon;
grant execute on function public.owner_bootstrap_claim(text, text) to authenticated;
revoke all on function public.owner_record_launch_control(text, text, text, date, text, text, text, text[], text, text, text, boolean, boolean, text) from public, anon;
grant execute on function public.owner_record_launch_control(text, text, text, date, text, text, text, text[], text, text, text, boolean, boolean, text) to authenticated;

-- Trigger/helper search paths are fixed and schema-qualified.
alter function private.block_mutation() set search_path = pg_catalog, public;
alter function private.touch_updated_at() set search_path = pg_catalog, public;

-- Wrap auth.uid()/policy helpers in scalar subqueries so PostgreSQL evaluates them once per statement.
drop policy if exists profiles_select_self on public.profiles;
create policy profiles_select_self on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_staff()));
drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
drop policy if exists staff_roles_select on public.staff_role_assignments;
create policy staff_roles_select on public.staff_role_assignments for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_staff()));
drop policy if exists audit_select_staff on public.audit_logs;
create policy audit_select_staff on public.audit_logs for select to authenticated
  using ((select private.has_staff_role((select auth.uid()), array['owner','admin']::public.staff_role[])));
drop policy if exists launch_control_select_staff on public.launch_control;
create policy launch_control_select_staff on public.launch_control for select to authenticated using ((select private.is_staff()));
drop policy if exists legal_reviews_select_staff on public.legal_review_records;
create policy legal_reviews_select_staff on public.legal_review_records for select to authenticated using ((select private.has_staff_role((select auth.uid()), array['owner','admin']::public.staff_role[])));
drop policy if exists processor_contracts_select_staff on public.processor_contracts;
create policy processor_contracts_select_staff on public.processor_contracts for select to authenticated using ((select private.has_staff_role((select auth.uid()), array['owner','admin']::public.staff_role[])));
drop policy if exists processing_register_select_staff on public.processing_register;
create policy processing_register_select_staff on public.processing_register for select to authenticated using ((select private.has_staff_role((select auth.uid()), array['owner','admin']::public.staff_role[])));
drop policy if exists dpia_select_staff on public.dpia_records;
create policy dpia_select_staff on public.dpia_records for select to authenticated using ((select private.has_staff_role((select auth.uid()), array['owner','admin']::public.staff_role[])));
drop policy if exists retention_select_staff on public.retention_policies;
create policy retention_select_staff on public.retention_policies for select to authenticated using ((select private.is_staff()));
drop policy if exists geo_select_staff on public.geographic_scope_rules;
create policy geo_select_staff on public.geographic_scope_rules for select to authenticated using ((select private.is_staff()));
drop policy if exists consent_select_self on public.consent_records;
create policy consent_select_self on public.consent_records for select to authenticated using (user_id = (select auth.uid()));

create index if not exists consent_records_user_id_idx on public.consent_records(user_id);
create index if not exists staging_invite_uses_invite_id_idx on public.staging_invite_uses(invite_id);
