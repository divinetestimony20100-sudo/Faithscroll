-- Candidate-only Stories workflow completion. Do not apply outside the disposable local stack.
-- Failed upload attempts are retained for audit; each slide may have a new retry asset.
alter table public.story_assets drop constraint story_assets_slide_id_key;
create index story_assets_slide_created_idx on public.story_assets(slide_id, created_at desc);
alter table public.story_slides add column background varchar(64);
alter table public.story_slides add constraint story_slides_background_color_check
  check (background is null or background ~ '^#[0-9A-Fa-f]{6}$');

-- Reordering is one authenticated Edge-to-service RPC transaction. Deferred unique checks
-- allow swaps without temporary invalid order values or partially committed item positions.
alter table public.story_highlight_items drop constraint story_highlight_items_highlight_id_display_order_key;
alter table public.story_highlight_items add constraint story_highlight_items_highlight_id_display_order_key
  unique(highlight_id, display_order) deferrable initially deferred;
alter table public.story_highlights drop constraint story_highlights_owner_id_display_order_key;
alter table public.story_highlights add constraint story_highlights_owner_id_display_order_key
  unique(owner_id, display_order) deferrable initially deferred;

create or replace function private.svc_reorder_story_highlight_items(
  p_highlight_id uuid, p_owner_id uuid, p_story_ids uuid[]
) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, private
as $$
declare n integer;
begin
  if p_story_ids is null or cardinality(p_story_ids) > 100 then return false; end if;
  if not exists (select 1 from public.story_highlights h where h.id=p_highlight_id and h.owner_id=p_owner_id for update) then return false; end if;
  select count(*) into n from public.story_highlight_items i where i.highlight_id=p_highlight_id and i.owner_id=p_owner_id;
  if n <> cardinality(p_story_ids) then return false; end if;
  if cardinality(p_story_ids) <> (select count(distinct u.story_id) from unnest(p_story_ids) as u(story_id)) then return false; end if;
  if exists (select 1 from unnest(p_story_ids) as u(story_id) where not exists (
    select 1 from public.story_highlight_items i where i.highlight_id=p_highlight_id and i.owner_id=p_owner_id and i.story_id=u.story_id
  )) then return false; end if;
  update public.story_highlight_items i set display_order=(x.ordinality-1)::integer
    from unnest(p_story_ids) with ordinality as x(story_id, ordinality)
    where i.highlight_id=p_highlight_id and i.owner_id=p_owner_id and i.story_id=x.story_id;
  return true;
end $$;

create or replace function private.svc_reorder_story_highlights(
  p_owner_id uuid, p_highlight_ids uuid[]
) returns boolean
language plpgsql security definer set search_path = pg_catalog, public, private
as $$
declare n integer;
begin
  if p_highlight_ids is null or cardinality(p_highlight_ids) > 100 then return false; end if;
  perform 1 from public.profiles p where p.id=p_owner_id for update;
  if not found then return false; end if;
  select count(*) into n from public.story_highlights h where h.owner_id=p_owner_id;
  if n <> cardinality(p_highlight_ids) then return false; end if;
  if cardinality(p_highlight_ids) <> (select count(distinct u.highlight_id) from unnest(p_highlight_ids) as u(highlight_id)) then return false; end if;
  if exists (select 1 from unnest(p_highlight_ids) as u(highlight_id) where not exists (
    select 1 from public.story_highlights h where h.owner_id=p_owner_id and h.id=u.highlight_id
  )) then return false; end if;
  update public.story_highlights h set display_order=(x.ordinality-1)::integer
    from unnest(p_highlight_ids) with ordinality as x(highlight_id, ordinality)
    where h.owner_id=p_owner_id and h.id=x.highlight_id;
  return true;
end $$;

revoke all on function private.svc_reorder_story_highlight_items(uuid,uuid,uuid[]) from public, anon, authenticated;
revoke all on function private.svc_reorder_story_highlights(uuid,uuid[]) from public, anon, authenticated;
grant execute on function private.svc_reorder_story_highlight_items(uuid,uuid,uuid[]) to service_role;
grant execute on function private.svc_reorder_story_highlights(uuid,uuid[]) to service_role;

-- PostgREST exposes only public/graphql_public here; private is deliberately not exposed.
-- These narrow SECURITY DEFINER wrappers are callable only by the server service_role.
-- They delegate all owner/count/member validation to the private implementation above.
create or replace function public.svc_reorder_story_highlight_items(
  p_highlight_id uuid, p_owner_id uuid, p_story_ids uuid[]
) returns boolean
language sql security definer set search_path = pg_catalog, public, private
as $$ select private.svc_reorder_story_highlight_items(p_highlight_id, p_owner_id, p_story_ids) $$;

create or replace function public.svc_reorder_story_highlights(
  p_owner_id uuid, p_highlight_ids uuid[]
) returns boolean
language sql security definer set search_path = pg_catalog, public, private
as $$ select private.svc_reorder_story_highlights(p_owner_id, p_highlight_ids) $$;

revoke all on function public.svc_reorder_story_highlight_items(uuid,uuid,uuid[]) from public, anon, authenticated;
revoke all on function public.svc_reorder_story_highlights(uuid,uuid[]) from public, anon, authenticated;
grant execute on function public.svc_reorder_story_highlight_items(uuid,uuid,uuid[]) to service_role;
grant execute on function public.svc_reorder_story_highlights(uuid,uuid[]) to service_role;
