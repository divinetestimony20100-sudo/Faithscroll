-- Run only against the disposable local Supabase database after migrations 0001-0012.
-- No fixtures or user rows are inserted. The flag update is restored in all paths.
begin;
do $$
declare
  v_original_comments boolean;
  v_legal_status text;
  v_rel text;
begin
  select enabled into v_original_comments from public.feature_flags where key='comments' for update;
  if v_original_comments is distinct from false then
    raise exception 'comments flag must be seeded false before local verifier';
  end if;
  select legal_status into v_legal_status from public.launch_control where id=1;
  if v_legal_status <> 'hold' then raise exception 'legal_status must remain hold'; end if;

  update public.feature_flags set enabled=true where key='comments';
  if not (select enabled from public.feature_flags where key='comments') then
    raise exception 'temporary comments flag enable failed';
  end if;

  foreach v_rel in array array['post_comments','post_reactions','comment_audit_events'] loop
    if not coalesce((select c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname='public' and c.relname=v_rel),false) then
      raise exception 'RLS missing on %', v_rel;
    end if;
    if has_table_privilege('anon','public.'||v_rel,'SELECT')
       or has_table_privilege('authenticated','public.'||v_rel,'SELECT') then
      raise exception 'client SELECT grant present on %', v_rel;
    end if;
  end loop;

  if (select enabled from public.feature_flags where key='comments') is distinct from true then
    raise exception 'temporary enable did not take effect';
  end if;
  if (select count(*) from pg_constraint c join pg_class t on t.oid=c.conrelid
       join pg_namespace n on n.oid=t.relnamespace
       where n.nspname='public' and t.relname='post_comments' and c.contype='c') < 3 then
    raise exception 'comment validation constraints missing';
  end if;
  if not exists (select 1 from pg_indexes where schemaname='public' and indexname='post_comments_one_pin_per_post_idx') then
    raise exception 'one-pin-per-post constraint missing';
  end if;
  if not exists (select 1 from pg_indexes where schemaname='public' and indexname='post_reactions_pkey') then
    raise exception 'one-reaction-per-user/post constraint missing';
  end if;
  if not has_table_privilege('service_role','public.post_comments','INSERT')
     or not has_table_privilege('service_role','public.post_reactions','INSERT')
     or not has_table_privilege('service_role','public.comment_audit_events','INSERT') then
    raise exception 'service_role grants missing';
  end if;

  update public.feature_flags set enabled=v_original_comments where key='comments';
  if (select enabled from public.feature_flags where key='comments') is distinct from v_original_comments then
    raise exception 'comments flag restoration failed';
  end if;
  if (select legal_status from public.launch_control where id=1) <> 'hold' then
    raise exception 'legal hold changed';
  end if;
exception when others then
  -- PL/pgSQL exception blocks roll back their subtransaction. Reinstate the captured value
  -- explicitly before propagating the failure; outer transaction remains rollback-safe too.
  update public.feature_flags set enabled=coalesce(v_original_comments,false) where key='comments';
  raise;
end $$;
rollback;
