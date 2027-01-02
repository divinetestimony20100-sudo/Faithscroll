-- Synthetic-only integration assertions for migration 0011.
-- Run only against the disposable, no-egress local Supabase stack with:
-- ./scripts/local-supabase.sh run ./node_modules/.bin/supabase --workdir backend db query --file supabase/tests/unified_search.integration.sql
-- This is one DO statement: an assertion failure rolls back all fixture writes. On success,
-- fixtures are explicitly deleted and the search flag is restored to its prior value.
DO $$
declare
  v_viewer uuid := gen_random_uuid();
  v_author uuid := gen_random_uuid();
  v_alt_viewer uuid := gen_random_uuid();
  v_member uuid := gen_random_uuid();
  v_post uuid := gen_random_uuid();
  v_friends_post uuid := gen_random_uuid();
  v_pending_post uuid := gen_random_uuid();
  v_unready_post uuid := gen_random_uuid();
  v_official_post uuid := gen_random_uuid();
  v_member_post uuid := gen_random_uuid();
  v_invite_id uuid;
  v_old_search_flag boolean;
  v_result jsonb;
  v_item jsonb;
begin
  select enabled into v_old_search_flag from public.feature_flags where key = 'search';
  if not found or v_old_search_flag then
    raise exception 'search_integration_requires_default_off_flag';
  end if;
  if (select legal_status from public.launch_control where id = 1) <> 'hold' then
    raise exception 'legal_hold_not_active';
  end if;

  if has_table_privilege('anon', 'public.content_post_search_tags', 'SELECT')
     or has_table_privilege('authenticated', 'public.content_post_search_tags', 'SELECT')
     or has_table_privilege('service_role', 'public.content_post_search_tags', 'INSERT')
     or has_table_privilege('service_role', 'public.content_post_search_tags', 'UPDATE')
     or has_table_privilege('service_role', 'public.content_post_search_tags', 'DELETE') then
    raise exception 'search_tag_table_privilege_mismatch';
  end if;
  if not has_table_privilege('service_role', 'public.content_post_search_tags', 'SELECT')
     or has_function_privilege('anon', 'public.svc_search_v1(uuid,text,text,integer)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.svc_search_v1(uuid,text,text,integer)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.svc_search_v1(uuid,text,text,integer)', 'EXECUTE') then
    raise exception 'search_rpc_privilege_mismatch';
  end if;
  if to_regclass('public.search_history') is not null then
    raise exception 'search_history_storage_must_not_exist';
  end if;

  update public.feature_flags set enabled = true where key = 'search';
  insert into auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    (v_viewer, 'authenticated', 'authenticated', v_viewer::text || '@example.invalid', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_author, 'authenticated', 'authenticated', v_author::text || '@example.invalid', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_alt_viewer, 'authenticated', 'authenticated', v_alt_viewer::text || '@example.invalid', now(), '{}'::jsonb, '{}'::jsonb, now(), now()),
    (v_member, 'authenticated', 'authenticated', v_member::text || '@example.invalid', now(), '{}'::jsonb, '{}'::jsonb, now(), now());

  insert into public.staging_invites (code_hash, kind, label, max_uses, uses, expires_at)
  values (encode(extensions.digest('synthetic-search-fixture-' || gen_random_uuid()::text, 'sha256'), 'hex'),
          'test', 'synthetic unified-search integration', 4, 4, now() + interval '1 hour')
  returning id into v_invite_id;
  insert into public.staging_invite_uses (invite_id, user_id)
  values (v_invite_id, v_viewer), (v_invite_id, v_author), (v_invite_id, v_alt_viewer), (v_invite_id, v_member);

  insert into public.profiles (id, username, display_name, account_kind, status, is_18_plus_declared)
  values
    (v_viewer, 'faith_search', 'Synthetic Viewer', 'test', 'active', true),
    (v_author, 'private_search', 'Synthetic Private Author', 'test', 'active', true),
    (v_alt_viewer, 'faith_search_alt', 'Synthetic Alternate', 'test', 'active', true);
  begin
    insert into public.profiles (id, username, display_name, account_kind, status, is_18_plus_declared)
    values (v_member, 'member_probe', 'Synthetic Legal Hold Probe', 'member', 'active', true);
    raise exception 'member_fixture_unexpectedly_created';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'legal_hold' then raise; end if;
  end;
  insert into public.profiles (id, username, display_name, account_kind, status, is_18_plus_declared)
  values (v_member, 'suspended_test', 'Synthetic Suspended Test', 'test', 'suspended', true);
  insert into public.account_settings(user_id, is_private) values (v_author, true);

  insert into public.content_posts (id, author_id, format, title, caption, topics, audience, status, moderation_status, is_official, idempotency_key, published_at)
  values
    (v_post, v_author, 'video', 'alphaunique title', 'Synthetic caption #InitialTag', array['Kindness'], 'public', 'draft', 'pending', false, gen_random_uuid(), null),
    (v_friends_post, v_author, 'video', 'friendsunique title', 'Synthetic friends-only test', array['friends topic'], 'friends', 'draft', 'pending', false, gen_random_uuid(), null),
    (v_pending_post, v_author, 'video', 'moderationunique title', 'Synthetic moderation test', array['pending topic'], 'public', 'pending_review', 'pending', false, gen_random_uuid(), null),
    (v_unready_post, v_author, 'video', 'readinessunique title', 'Synthetic readiness test', array['unready topic'], 'public', 'published', 'approved', false, gen_random_uuid(), now()),
    (v_official_post, v_author, 'video', 'officialunique title', 'Synthetic official test', array['official topic'], 'public', 'published', 'approved', true, gen_random_uuid(), now()),
    (v_member_post, v_member, 'video', 'suspendedunique title', 'Synthetic suspended-profile test', array['suspended topic'], 'public', 'published', 'approved', false, gen_random_uuid(), now());

  insert into public.post_media_assets (id, post_id, owner_id, media_kind, role, display_order, storage_path, expected_mime_type, expected_size_bytes, actual_mime_type, actual_size_bytes, signature_verified, status, upload_expires_at)
  values
    (gen_random_uuid(), v_post, v_author, 'video', 'primary', 0, 'staging/' || v_author || '/' || v_post || '/search-main.mp4', 'video/mp4', 1024, 'video/mp4', 1024, true, 'ready', now() + interval '1 hour'),
    (gen_random_uuid(), v_friends_post, v_author, 'video', 'primary', 0, 'staging/' || v_author || '/' || v_friends_post || '/search-friends.mp4', 'video/mp4', 1024, 'video/mp4', 1024, true, 'ready', now() + interval '1 hour'),
    (gen_random_uuid(), v_pending_post, v_author, 'video', 'primary', 0, 'staging/' || v_author || '/' || v_pending_post || '/search-pending.mp4', 'video/mp4', 1024, 'video/mp4', 1024, true, 'ready', now() + interval '1 hour'),
    (gen_random_uuid(), v_unready_post, v_author, 'video', 'primary', 0, 'staging/' || v_author || '/' || v_unready_post || '/search-unready.mp4', 'video/mp4', 1024, null, null, false, 'upload_pending', now() + interval '1 hour'),
    (gen_random_uuid(), v_official_post, v_author, 'video', 'primary', 0, 'staging/' || v_author || '/' || v_official_post || '/search-official.mp4', 'video/mp4', 1024, 'video/mp4', 1024, true, 'ready', now() + interval '1 hour'),
    (gen_random_uuid(), v_member_post, v_member, 'video', 'primary', 0, 'staging/' || v_member || '/' || v_member_post || '/search-suspended.mp4', 'video/mp4', 1024, 'video/mp4', 1024, true, 'ready', now() + interval '1 hour');

  update public.content_posts set status = 'published', moderation_status = 'approved', published_at = now() where id = v_post;
  update public.content_posts set status = 'published', moderation_status = 'approved', published_at = now() where id = v_friends_post;

  v_result := public.svc_search_v1(v_viewer, 'alphaunique', 'videos', 10);
  if jsonb_array_length(v_result->'results') <> 0 then raise exception 'private_profile_visible_without_follow'; end if;

  insert into public.follows(follower_id, followed_id) values (v_viewer, v_author);
  v_result := public.svc_search_v1(v_viewer, 'alphaunique', 'videos', 10);
  if jsonb_array_length(v_result->'results') <> 1 then raise exception 'followed_private_profile_content_missing'; end if;
  v_item := v_result->'results'->0;
  if v_item ?| array['media_url', 'preview_url', 'storage_path', 'email', 'bio', 'avatar_path'] then
    raise exception 'restricted_search_field_returned';
  end if;

  update public.account_settings set is_private = false where user_id = v_author;
  delete from public.follows where follower_id = v_viewer and followed_id = v_author;
  v_result := public.svc_search_v1(v_viewer, 'alphaunique', 'videos', 10);
  if jsonb_array_length(v_result->'results') <> 1 then raise exception 'public_profile_follow_removal_visibility_failed'; end if;
  update public.account_settings set is_private = true where user_id = v_author;
  v_result := public.svc_search_v1(v_viewer, 'alphaunique', 'videos', 10);
  if jsonb_array_length(v_result->'results') <> 0 then raise exception 'private_profile_change_revocation_failed'; end if;
  insert into public.follows(follower_id, followed_id) values (v_viewer, v_author);

  insert into public.user_blocks(blocker_id, blocked_id) values (v_viewer, v_author);
  v_result := public.svc_search_v1(v_viewer, 'alphaunique', 'videos', 10);
  if jsonb_array_length(v_result->'results') <> 0 then raise exception 'blocked_author_search_leak'; end if;
  delete from public.user_blocks where blocker_id = v_viewer and blocked_id = v_author;

  insert into public.user_mutes(muter_id, muted_id) values (v_viewer, v_author);
  v_result := public.svc_search_v1(v_viewer, 'alphaunique', 'videos', 10);
  if jsonb_array_length(v_result->'results') <> 0 then raise exception 'muted_author_search_leak'; end if;
  delete from public.user_mutes where muter_id = v_viewer and muted_id = v_author;

  insert into public.follows(follower_id, followed_id) values (v_author, v_viewer);
  v_result := public.svc_search_v1(v_viewer, 'friendsunique', 'videos', 10);
  if jsonb_array_length(v_result->'results') <> 0 then raise exception 'friends_audience_search_leak'; end if;

  v_result := public.svc_search_v1(v_viewer, 'moderationunique', 'videos', 10);
  if jsonb_array_length(v_result->'results') <> 0 then raise exception 'pending_moderation_search_leak'; end if;
  v_result := public.svc_search_v1(v_viewer, 'readinessunique', 'videos', 10);
  if jsonb_array_length(v_result->'results') <> 0 then raise exception 'unready_media_search_leak'; end if;
  v_result := public.svc_search_v1(v_viewer, 'officialunique', 'videos', 10);
  if jsonb_array_length(v_result->'results') <> 0 then raise exception 'official_content_search_leak'; end if;
  v_result := public.svc_search_v1(v_viewer, 'suspendedunique', 'videos', 10);
  if jsonb_array_length(v_result->'results') <> 0 then raise exception 'inactive_author_search_leak'; end if;

  update public.post_media_assets set status = 'ready', signature_verified = true, actual_mime_type = 'video/mp4', actual_size_bytes = 1024 where post_id = v_unready_post;
  v_result := public.svc_search_v1(v_viewer, 'readinessunique', 'videos', 10);
  if jsonb_array_length(v_result->'results') <> 1 then raise exception 'ready_media_not_searchable'; end if;

  v_result := public.svc_search_v1(v_viewer, 'faith_search', 'users', 10);
  if jsonb_array_length(v_result->'results') < 2 or v_result->'results'->0->>'username' <> 'faith_search' then
    raise exception 'exact_username_priority_failed';
  end if;

  update public.content_posts set title = 'editedunique title', caption = 'Edited synthetic caption #newtag', topics = array['fresh topic'] where id = v_post;
  v_result := public.svc_search_v1(v_viewer, 'alphaunique', 'videos', 10);
  if jsonb_array_length(v_result->'results') <> 0 then raise exception 'edited_text_search_stale'; end if;
  v_result := public.svc_search_v1(v_viewer, 'initialtag', 'hashtags', 10);
  if jsonb_array_length(v_result->'results') <> 0 then raise exception 'edited_hashtag_search_stale'; end if;
  v_result := public.svc_search_v1(v_viewer, 'fresh topic', 'topics', 10);
  if jsonb_array_length(v_result->'results') <> 1 then raise exception 'edited_topic_search_missing'; end if;
  v_result := public.svc_search_v1(v_viewer, 'newtag', 'hashtags', 10);
  if jsonb_array_length(v_result->'results') <> 1 then raise exception 'edited_hashtag_search_missing'; end if;

  update public.content_posts set status = 'removed' where id = v_post;
  if exists (select 1 from public.content_post_search_tags where post_id = v_post) then
    raise exception 'removed_post_search_tags_not_cleaned';
  end if;
  v_result := public.svc_search_v1(v_viewer, 'fresh topic', 'topics', 10);
  if jsonb_array_length(v_result->'results') <> 0 then raise exception 'removed_post_topic_search_leak'; end if;

  delete from public.staging_invites where id = v_invite_id;
  delete from auth.users where id in (v_viewer, v_author, v_alt_viewer, v_member);
  update public.feature_flags set enabled = v_old_search_flag where key = 'search';
  if (select enabled from public.feature_flags where key = 'search') <> v_old_search_flag then
    raise exception 'search_flag_not_restored';
  end if;
  if exists (select 1 from auth.users where id in (v_viewer, v_author, v_alt_viewer, v_member)) then
    raise exception 'synthetic_auth_cleanup_failed';
  end if;
  if exists (select 1 from public.audit_logs where action like 'search.%') then
    raise exception 'search_audit_query_logging_found';
  end if;
end;
$$;
