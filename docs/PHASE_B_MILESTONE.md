# FaithScroll Phase B milestone — 2026-12-28

## Executive status

Phase B remains incomplete and candidate-only under the active legal hold. The latest 2026-12-30 checkpoint passed 20/20 real-browser Creator Studio checks and 71/71 Stories/Highlights assertions against disposable local Supabase-compatible services. These results do not establish shared or deployed behavior. The candidate remains provisional; no production-readiness claim is made. No public launch, shared Supabase change, deployment, telemetry, paid-service activation or real-user data processing occurred.

## Implemented

- Preserved the existing Phase A repository at `/home/ubuntu/faithscroll_phaseA_repo_backup`; the active managed project remains `/home/ubuntu/faithscroll`.
- The React web app uses `@supabase/supabase-js` against the shared Paris Supabase project and provides staging-only password sign-in, Edge-API invite registration, recovery/reset entry points, Google OAuth invocation, RLS-governed profile read/display and display-name update, plus session/logout handling. These are implemented client flows, not all proven integrations.
- The Expo app now has a real native authentication client, not the generated starter screen: password sign-in/logout, server-mediated invite registration request, password-recovery/reset handling, system-browser Google OAuth callback handling, SecureStore persistence, startup/auth-state/resume handling, a session-protected account screen and RLS-governed profile retrieval. Its scheme/package identity is configured for staging. Native auth flows are not yet proven end-to-end.
- Historical Phase B records state that migration `0004_security_linter_fixes.sql` was applied and that subsequent Supabase findings were read. This migration-history reconciliation did not query Supabase, so its application and the exact deployed file contents remain unverified.
- Disabled managed staging-site analytics injection. Read-back confirmed `analytics.enabled=false`; managed project remains `publishing.auto_publish=false`. This does not claim that all platform/CDN telemetry is disabled.
- Added this progress record and recorded native integration dependencies in `requirements.md` and `architecture.md`.

## Verification performed

- Web: `pnpm check` passed; `pnpm test` passed (7 files, 123 tests); `pnpm build` passed. Build retains the existing Vite warning for `/api/platform/config.js` and a large JavaScript chunk warning.
- Expo: strict TypeScript check passed; Expo Doctor passed 20/20 checks. No APK was built and no device was tested, by instruction.
- Managed web project: inspected its current project configuration; runtime is Preview on port 3000 and auto-publication is off. Site analytics setting was read back as disabled.
- Edge API: unauthenticated CORS OPTIONS probe using `Origin: faithscroll://auth` returned 204 but omitted `Access-Control-Allow-Origin`; this is consistent with the native scheme not being in the current allow-list. This probe did not submit account data or consume an invite.
- The earlier Phase B record says a Supabase `get_issues` read after migration 0004 returned these findings; this task did not repeat that remote read:
  - Leaked-password protection remains disabled (owner/dashboard setting required).
  - Two authenticated SECURITY DEFINER Owner RPC warnings remain intentional because Owner routes use a user-scoped JWT and preserve MFA/Owner enforcement.
  - Four RLS-enabled, service-only tables have no policies; default-deny is intentional.
  - Two indexes are marked unused while the staging tables are sparse/empty. Do not remove without workload evidence.
- Read-only schema inspection confirms the minimal `profiles` fields include username, display name, bio, avatar path, account kind and status; there are no religion/denomination, language or region fields. Do not populate free text before legal review.

## Outstanding integration dependencies

1. **Native registration Origin:** the existing Edge API rejects registration if `Origin` is missing or not explicitly allow-listed. It currently has the Preview web origin, not the native URI. Expo calls that same API and displays a fail-closed explanation for `origin_not_allowed`. Do not spoof a browser Origin or call Auth `signUp()` directly: either would bypass the current contract/security boundary.
2. **Native email confirmation:** server registration constructs `emailRedirectTo` from the accepted Origin and the existing deployed endpoint has no separately approved native confirmation redirect contract. The native app can consume a compatible callback, but there is no verified server-to-app delivery path. No redirect or server change has been made.
3. **Google OAuth and recovery/reset links:** client callback handling exists, but provider credentials and Supabase redirect allow-list (including `faithscroll://auth/callback`) are unverified and were not changed. No staging mailbox/account was designated, so no email round trip was attempted.
4. **Supabase leaked-password protection:** owner must enable in Auth settings and confirm configuration; not changed here.
5. **Current API working copy:** `/home/ubuntu/faithscroll/backend/supabase/functions/api/index.ts` is un-deployed. Its version and server-side registration behavior must be statically validated and separately approved before any deployment. It is not being represented as tested.
6. **GitHub/Sentry/Cloudflare:** connected repository creation permission remains unresolved. The owner selected Sentry organisation `faithscroll-fc`; four staging projects were created on 2026-12-28. Local web, Expo and Node SDK wiring is partial and disabled in normal app environments. One separately approved staging server test event was received; the web attempt was not received, as detailed in the Sentry checkpoint below. The Deno Edge SDK remains unconfigured pending runtime compatibility verification. Cloudflare has no Workers and R2 remains disabled. Stream/R2 have not been enabled.
7. **Owner Management:** only shared-backend/server permission planning exists; no separate Owner Android app or secure Owner web dashboard has been delivered. The two Owner RPCs retain server-side guards; avoid exposing Owner operations in the member client.
8. **Core product:** feeds, follows, privacy audiences, search, multimedia publishing/playback, stories, comments and related journeys are not implemented as end-to-end backend-backed user features. Do not present the editorial staging/auth page as the public platform.

## Owner actions needed before end-to-end auth testing

- Designate an authorized **synthetic staging mailbox/account** and a valid staging invite. No secrets, passwords or invite codes should be sent in chat.
- Decide/approve how native registration origin and confirmation redirects are to be supported. This is a server/API contract change; do not relax origin/invite/legal-hold controls. Then authorize a separate reviewed change and deployment if appropriate.
- Configure Google OAuth and the required redirect allow-list only after approval; no provider credentials or redirect settings have been changed.
- Enable Supabase leaked-password protection in the dashboard and confirm it is active.
- Decide separately whether to enable local Sentry DSN environment variables and approve a synthetic test event. Do not configure production telemetry or deploy during legal hold.

## Legal, privacy and spending guardrails

- Supabase project `yznnkqeceujobzvzasqa` remains Paris (`eu-west-3`), with legal hold active. Public registration and real-person/religious-profile processing remain prohibited pending qualified Cameroonian legal review and any required authorisations.
- Use synthetic staging accounts/data only. Minimise/redact AI data; AI, personalization, messaging, Stream and R2 remain disabled pending separate legal/privacy assessment.
- Keep service-role secrets server-side; clients contain only the Supabase publishable key.
- No public deployment, paid activation, Google/Supabase settings change, Edge Function deployment, Android APK, or device testing was performed.

## Owner Management implementation checkpoint — 2026-12-28

### Implemented in the working copy

- Added the `/owner` React route and published it in `client/public/manus-routes.json`.
- Added a private Owner console with two server-backed sections: Legal & Operations and Audit Log. The console reads launch-control, legal-review, processor-register and DPIA records, and displays up to 50 recent audit records. It has no controls to clear or change legal hold.
- Added an Owner authorization helper to the un-deployed Supabase Edge API working copy. It first validates the bearer token with Supabase Auth, then checks the JWT subject and expiry, requires `aal2`, and queries service-role-protected profile and role records for an active `owner_staff` profile and an unrevoked `owner` role.
- Guarded the existing `/v1/owner/launch-control` route with that helper. Added the guarded `GET /v1/owner/audit` route. Audit rows are queried through the server-side service-role client only after the Owner and AAL2 checks; no service-role key is sent to the browser.
- The console shows a sign-in prompt when no session exists and displays access denial, service failure and loading states. Client-side routing does not grant access.

### Verification performed

- `pnpm check` passed.
- `pnpm test` passed: 7 test files and 123 tests. The existing suite does not include Owner API authorization tests.
- `pnpm build` passed. Existing warnings remain for the non-module `/api/platform/config.js` script and a minified JavaScript chunk larger than 500 kB.
- Preview HTTP smoke checks returned 200 for `/owner`, `/`, `/auth/confirmed`, `/auth/reset-password` and `/manus-routes.json`. The route manifest includes `/owner`.
- `git diff --check` passed. No database migration, live policy change, deployment or publication occurred.

### Not verified or still blocked

- The API change is an un-deployed working copy. The Preview route response only proves the SPA serves the path; it does not prove Owner sign-in, AAL2 enforcement, data access or audit rendering against the shared backend.
- No staging Owner account or AAL2 session was available. Unauthorized and authenticated server responses were not exercised against this new API route.
- Deno/Supabase Edge type-checking was not run. The editor reports unavailable `Deno` and `jsr:` module types because this environment's web TypeScript checker does not include the Edge runtime; this is not an Edge validation result.
- The existing `audit_logs` table RLS policy still permits Owner/Admin reads without AAL2. This checkpoint did not change live policies. Direct PostgREST access therefore remains a separate security issue for migration review, even though the new API route adds an AAL2 gate and uses the service-role client after that gate.
- The current `launch-control` API GET also applies the server Owner+AAL2 guard, then reads governance rows with the user-scoped client. Those reads have not been tested against an Owner staging account.
- The dashboard is a read-only foundation, not the complete Owner system in the master specification. User, creator, content, moderation, announcement, banner, analytics and platform-operation modules are not implemented here.

### Current project state and next stage

The project remains staging-only with test data. The legal hold remains active. The privacy/relationship schema is still proposed only and must not be assumed active. Profile/account presentation remains partial; media authorization and the content/feed APIs are not yet implemented. Continue next with backend-backed profile and account presentation that uses the existing verified RLS boundary, then implement content/feed reads and media foundations only where they do not require the untested privacy migration. Keep all new API routes un-deployed until separately authorized and validated.

## Sentry onboarding checkpoint — 2026-12-28

- CLI access was authenticated to the owner-selected `faithscroll-fc` organization (EU organization as confirmed by the owner). Four projects were created in its sole team: `faithscroll-web` (`javascript-react`), `faithscroll-mobile` (`react-native`), `faithscroll-server` (`node-express`) and `faithscroll-edge` (`deno`). Their DSNs were returned by Sentry but are not configured in app environments.
- Installed `@sentry/react` 11.29.0, `@sentry/node` 11.29.0 and `@sentry/react-native` 8.41.0. Local initializers default to disabled without DSN environment variables, disable identity/request/body/header/query/DB collection where supported, remove breadcrumbs and redact error messages. Tracing, replay and logs are intentionally off during legal hold.
- Web/server `pnpm check` and production build passed. Expo strict TypeScript check passed and an Android JS bundle export succeeded; no APK or device test was performed. The full root suite had 128/129 tests pass; the remaining failure is the content-policy test expecting `file_signature_invalid` while the current helper returns `media_type_not_allowed`. Excluding that file, 123/123 tests passed.
- Deno project has no SDK wiring: Sentry documents its Deno SDK as beta and requiring Deno 2.8.3+, while the Supabase docs available here do not state the hosted runtime version; no local Supabase CLI/Deno runtime was available to verify compatibility. No Supabase runtime/configuration change was made.
- Before the separate owner approval, no test event had been sent and no DSN environment variable was configured. The subsequent one-event server result and unsuccessful web receipt are recorded in the post-approval update below; mobile device verification remains deferred under the no-APK/no-device instruction.
- References reviewed: [Sentry React](https://docs.sentry.io/platforms/javascript/guides/react/), [Sentry Expo](https://docs.sentry.io/platforms/react-native/guides/expo.md), [Sentry Express](https://docs.sentry.io/platforms/javascript/guides/express/), [Sentry Deno](https://docs.sentry.io/platforms/javascript/guides/deno/), [Supabase Edge Functions](https://supabase.com/docs/guides/functions).

### Post-approval synthetic verification update — 2026-12-28 20:12 UTC

- After the owner's separate approval, one synthetic server error was sent to `faithscroll-server` and received as one issue (`Error: Error`, environment `staging`). The exception type/value were normalized to `Error`; inspection confirmed the event retained 10 stack frames. User/request contexts and breadcrumbs were removed by the initializer. The original approval prompt did not call out stack frames; no further telemetry will be sent until the exact payload is reviewed and separately approved if needed.
- The web SDK trigger ran once in the staging browser, but its Sentry ingest requests had browser timing `responseStatus=0`; no issue appeared in `faithscroll-web`. No retry or alternate transport was used. Therefore web end-to-end event receipt remains unverified; mobile and Edge received no events.
- Temporary query and server-route triggers were removed. The DSNs existed only in the temporary process environment; that process was stopped. The pre-existing port-3000 preview process was verified to have no Sentry test variables. The local TypeScript check and `git diff --check` passed after trigger removal.
- No APK, deployment, production setting, live database change, public launch, or legal-hold change occurred. No production DSNs were configured.

### Owner-authorized minimal-envelope verification — 2026-12-28 20:20 UTC

Exactly one manually constructed envelope was submitted to each authorized EU project, with no SDK capture call and no retry. Both submissions returned HTTP 200. Read-only lookups by event ID confirmed the events in their intended projects, with `environment=staging`, platform `javascript`/`node`, message `Application error`, exception type/value `Error`, and zero stack frames. The returned records had no request field or breadcrumbs; username, email and user ID were not populated.

Important privacy finding: although the submitted envelopes contained no user or request fields, Sentry's stored event readback included an inferred `user.ip_address` and `user.geo` on the web event, and an inferred `user.geo` on the server event. Therefore it is not accurate to say the stored records contain no personal/location metadata; this was added at or after ingestion from connection metadata, not included in our event JSON. No more telemetry was sent. No code, deployment, production settings, live user data, or mobile/Edge project was touched; DSNs were process-only. Any deletion/redaction or additional Sentry setting change requires separate owner direction.


## Sentry privacy configuration completion — 2026-12-28 21:14 UTC

- Applied the owner-authorized organization flags in `faithscroll-fc`: `dataScrubber=true`, `dataScrubberDefaults=true`, and `scrubIPAddresses=true`. A fresh organization GET returned all three values and exactly the approved Remove/Anything rules for `$user.geo.**` and `$user.ip_address`.
- Read-only project GETs for `faithscroll-web`, `faithscroll-mobile`, `faithscroll-server`, and `faithscroll-edge` returned `dataScrubber=true` and `dataScrubberDefaults=true`. The raw project API `scrubIPAddresses` field returned `false` for each project.
- The Security & Privacy UI for all four projects showed IP prevention enabled and locked under the organization policy. Record this as an effective organization override, not as a project API field verified `true`. No project-only Advanced Data Scrubbing rules were added.
- No post-change telemetry was sent, so stored-event behavior after the new rules is not verified. The two existing synthetic test records remain untouched. SDKs remain disabled in normal operation; no code, deployment, public launch, or production configuration was changed.
- Legal hold, staging-only and synthetic-data requirements, EU residency safeguards, and no-paid-spend restrictions remain active. See [SENTRY_READINESS_REPORT.md](SENTRY_READINESS_REPORT.md) for the final status and remaining privacy/EU limitations.

## Content/feed verification checkpoint — 2026-12-28 21:27 UTC

### Implemented in the working copy

- Image upload completion now fetches the complete object, enforces the recorded expected size and 50 MiB limit, and validates the complete image container before setting an image asset to `ready`. PNG chunk boundaries and CRCs, JPEG markers and terminal EOI, GIF block lengths and trailer, and WebP RIFF/chunk lengths are checked along with image dimensions. Non-image video/audio uploads still use a signature prefix and remain `processing`; duration/rendition processing is not implemented.
- The carousel composer now blocks submission unless it has 2–10 images, matching server media-set rules. A one-image selection shows a validation message.
- Added isolated handler tests for unauthenticated and non-test account denial, Owner+AAL2 denial before Owner queue reads, publication blocked before moderation approval, and full-PNG completion versus truncated upload rejection. Added a client carousel count test and replaced the previous truncated PNG fixture with a complete CRC-valid synthetic PNG.

### Verification performed

- `pnpm check` passed after the changes.
- `pnpm test` passed: 10 test files, 135 tests passed, 0 failed, 0 skipped.
- `pnpm build` passed. Existing warnings remain for the non-module `/api/platform/config.js` script and a minified JavaScript chunk larger than 500 kB.
- Tests used synthetic in-memory files and mocked Supabase/storage dependencies. They did not write to shared Supabase, apply migrations, send telemetry, or deploy.

### Not verified or still blocked

- No Edge Function/Deno type-check or live staging integration test was run. Migration `0005_content_feed_media.sql` remains unapplied and untested; the content API remains an un-deployed working copy.
- The isolated image tests exercise valid and truncated PNGs. Successful complete-file fixtures for JPEG, GIF, and WebP were not added. Container checks do not raster-decode pixels. Video/audio remain non-publishable while duration/rendition validation is absent.
- This checkpoint verifies policy/handler behavior with isolated dependencies, not Supabase RLS, storage permissions, signed URL delivery, Owner+AAL2 against a real account, feed pagination against a database, or browser upload/playback.
- Phase B content/feed is therefore still partial and this verification stage is not the feature-completion or deployment gate. Preserve the legal hold and continue with isolated format tests and approved isolated-database/RLS verification when such an environment is available.


## Focused verification checkpoint — 2026-12-28 21:38 UTC

### Implemented and tested locally

- Added complete 2×2 JPEG, GIF and WebP fixture files. Their sizes are 633, 45 and 66 bytes. `file` recognized the formats, and Pillow `verify()` passed for each fixture.
- Image policy tests cover valid, malformed and truncated JPEG/GIF/WebP containers. Upload-completion tests accepted each complete fixture and rejected its final-byte-truncated counterpart. The existing CRC-valid synthetic PNG completion test remains in place.
- Added isolated API tests proving cross-owner upload completion returns `404 media_not_found` before storage inspection or state mutation; a signed-media-URL request for another test account’s unpublished post returns `403 media_access_denied` without calling the signing dependency; and a malformed feed cursor returns `400 invalid_cursor` before query execution. The Owner queue test also confirms the injected Owner+AAL2 gate runs before the queue read.
- Deno type-check findings were corrected in the Edge working copy. Feed author joins now handle either an object or an array. Storage object size and MIME type use the SDK’s typed `size` and `contentType` fields, with `metadata.mimetype` as a fallback; missing or mismatching metadata fails closed.

### Verification results

- `pnpm exec vitest run server/content_policy.test.ts server/content_api.test.ts`: 2 files passed, 16 tests passed, 0 failed.
- `pnpm check`: passed.
- `pnpm test`: 10 files passed, 140 tests passed, 0 failed. No tests were reported as skipped.
- `pnpm build`: passed. Existing warnings remain: `/api/platform/config.js` is a script without `type="module"`, and the minified JavaScript bundle is larger than 500 kB.
- Deno `2.9.10` `deno check --no-lock --node-modules-dir=auto api/index.ts` passed when the Edge entrypoint and its two local modules were copied to a temporary directory. The repository-root `deno check --all` attempt could not resolve `npm:@supabase/realtime-js@2.10.2` from the project workspace. A temporary-copy `deno check --all` then reached six declaration conflicts between Deno web globals and `@types/node@26.6.12`. Full `--all` dependency checking therefore remains unresolved; the entrypoint and local imports pass the normal Deno check.
- Deno added a workspace field to the root package manifest during the first check attempt and generated a root `deno.lock`. The transient field and lockfile were removed. Existing dependency changes were preserved, `package.json` parses as JSON, and no Deno-generated root artifacts remain.
- `git diff --check` passed after the code changes. No live Supabase, Storage, Sentry or deployment operation occurred.

### Migration 0005 assessment

- Migration `0005_content_feed_media.sql` remains unapplied and database-untested. No `psql`, `pg_isready`, `initdb`, `postgres`, Docker or Podman executable is available. The available isolated test runners use TiDB, so they were not used for PostgreSQL SQL.
| Order | Supabase migration | Verified local provenance | Historical/application record |
| --- | --- | --- | --- |
| 0001 | `0001_foundation_identity_audit.sql` | Tracked in Phase A commit `b0aea84`. Creates `public.profiles` and `private.touch_updated_at()`. | Phase A report says applied based on the Supabase migration history it inspected then; not rechecked here. |
| 0002 | `0002_governance_legal_hold.sql` | Tracked in `b0aea84`. Adds governance and legal-hold objects; its launch-control trigger calls `private.touch_updated_at()`. | Same Phase A report says applied; not rechecked here. |
| 0003 | `0003_api_rpcs_storage.sql` | Tracked in `b0aea84`. Adds API RPCs and private Storage buckets; depends on Supabase Auth, Storage and roles. | Same Phase A report says applied; not rechecked here. |
| 0004 | `0004_security_linter_fixes.sql` | One physical copy at `/home/ubuntu/faithscroll_phaseA_repo_backup/backend/supabase/migrations/0004_security_linter_fixes.sql`; untracked and absent from commit history. File provenance/origin is unverified. SHA-256: `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c`. | Application status is **unverified**. `requirements.md` and earlier Phase B milestone text say applied; no remote ledger or deployed-byte match was checked. |
| 0005 | `0005_content_feed_media.sql` | One physical copy in the active Phase B worktree; untracked. SHA-256: `04e0083780c768b2b70ee16357f20d9e07ca4c10d665b0168356e29772b4d7eb`. | File header explicitly says not applied or database-tested. |

- The local 0004 copy’s contents were inspected: it revokes public/anonymous access to `api_health` and grants it to `service_role`; retains authenticated access to the two Owner RPCs; hardens two helper search paths; replaces existing RLS expressions with scalar-subquery forms; and adds indexes on `consent_records.user_id` and `staging_invite_uses.invite_id`. Its filename, header and references place it after 0001–0003 in the apparent source sequence; that does not establish its origin or remote application. No second 0004 or other numbered Supabase migration file was found locally.
- The active repository’s tracked `drizzle/0000_initial_users.sql` is a MySQL/Drizzle `users` table, not part of the Supabase sequence. The preserved Phase A Git history contains one commit with 0001–0003 only. The active Phase B Git history contains only its starter commit; 0005 is untracked. The Phase A backup’s API `index.ts` has a pre-existing one-line deletion, and 0004 is untracked; neither was changed in this reconciliation.
- Migration 0001’s exact profile prerequisite is in the Phase A backup at `backend/supabase/migrations/0001_foundation_identity_audit.sql`: `profiles.id` is a primary key referencing `auth.users(id)`; the table has username, display name, bio, avatar path, account kind/status, age declaration and timestamps. That file defines `private.touch_updated_at()` as a trigger function that sets `NEW.updated_at = now()`. Migration 0004 changes its search path to `pg_catalog, public`.
- The Phase A report records 0001–0003 as applied. Later Phase B project records claim 0004 was applied and describe findings read after it; those are historical claims only. Migration 0004’s local provenance and application status remain **unverified**. No database migration ledger was accessed, so the exact remote applied sequence and whether deployed 0004 bytes match this local copy remain unresolved. The local file was preserved unchanged; it was not reconstructed or applied.
- No local Supabase `config.toml`, seed/bootstrap schema or database test setup exists. The sandbox has no Supabase CLI, Docker/Podman runtime or PostgreSQL executable. Plain PostgreSQL cannot provide the authentic `auth.users`, `auth.uid()`, `auth.jwt()`, Supabase roles or `storage.buckets` needed by this sequence. No substitute objects were invented. A valid isolated test requires a local Supabase stack and a reconciled, canonical 0001–0005 source sequence. The separate `(post_id, display_order)` index in 0005 duplicates the columns of its unique constraint and remains a static review item; it was not changed.

### Local content/feed client progress — 2026-12-28 21:47 UTC

- **Completed locally:** the Home feed client now preserves already loaded posts, drafts, availability state and the continuation cursor when a cursor-page request fails. The visible error remains, and the same cursor can be retried. An initial feed-load failure still clears feed state and fails closed. The implementation uses the existing authenticated API contract and adds no database assumption.
- **Checks run after this change:** `pnpm check` passed; `pnpm test` passed (10 files, 140 tests, 0 failures; no skipped tests reported); `pnpm build` passed. Existing warnings remain for `/api/platform/config.js` lacking `type="module"` and the 765.03 kB minified JavaScript bundle exceeding the 500 kB warning threshold. A targeted trailing-whitespace check passed for `ContentFeed.tsx`.
- **Migration 0004 preservation:** checksum re-read as `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c` at `/home/ubuntu/faithscroll_phaseA_repo_backup/backend/supabase/migrations/0004_security_linter_fixes.sql`. The file remains untracked in the preserved backup and was not edited or applied. Its provenance and application status remain unverified.
- **Still outstanding:** the test suite does not directly exercise the feed component’s cursor-retry rendering, and no browser failure/retry test or database-backed pagination test was run. The Edge API is still an un-deployed working copy; RLS, private Storage permissions, signed-URL delivery, media upload/playback, feed ordering and cursor continuity against Supabase remain unverified. Migration 0005 remains unapplied and database-untested.
- **Integration gate:** do not apply any database changes until a suitable isolated Supabase-compatible verification environment is available and the required sequence is reconciled. No shared Supabase access/change, deployment, Sentry telemetry, paid service, or legal-hold change occurred; staging-only and test-data restrictions remain active.

### Feed pagination retry verification update — 2026-12-28 21:51 UTC

- Extracted cursor continuation behavior into a client helper used by `ContentFeed`. It retains existing posts and the exact cursor on request failure, removes duplicate post IDs when a page succeeds, and always clears loading after success or failure. Successful retry clears the prior error and advances to the returned cursor.
- Added three isolated Vitest cases with mocked page responses: existing posts/cursor/error/loading after failure; retry with the same cursor and append without duplicates; and loading/error recovery on a successful retry. No shared database or API was called by these tests.
- **Full verification after the change:** `pnpm check` passed; `pnpm test` passed (11 files, 143 tests, 0 failures, no skipped tests reported); `pnpm build` passed. Existing warnings remain: `/api/platform/config.js` is not a module script and the minified client bundle is 765.47 kB, above Vite’s 500 kB warning threshold.
- The tests exercise the pagination helper and mocked API responses, not React DOM rendering or a real Edge/API/database request. Browser interaction, Supabase feed ordering/cursor continuity, RLS, storage permissions, signed URLs and media upload/playback remain unverified. Continue only with local content/feed work that does not require unverified database changes.
- Migration 0004 remains unchanged at its recorded path and SHA-256; its provenance and application status are unverified. Migration 0005 remains unapplied and untested. The legal hold, staging-only restrictions, and no-deployment/no-shared-database/no-paid-service constraints remain active.

### Feed route loading and bundle investigation — 2026-12-28 21:56 UTC

- Split the existing Home, feed and private Owner dashboard routes into lazy-loaded modules under a shared accessible `Suspense` fallback. Route paths and their existing authentication/authorization gates are unchanged; no provider, server, schema or infrastructure was added.
- The production build now emits a 491.68 kB largest `index` chunk, a 219.99 kB shared Supabase chunk, a 27.35 kB feed page chunk, a 17.25 kB Home page chunk and an 11.27 kB Owner page chunk. No JavaScript chunk exceeds Vite’s 500 kB warning threshold, so the previous large-chunk warning is resolved. The existing `/api/platform/config.js` non-module-script warning remains. These are uncompressed asset sizes; route splitting does not mean the combined initial transfer is under 500 kB.
- **Verification at the 21:56 checkpoint:** `pnpm check` passed; `pnpm test` passed (11 files, 143 tests, 0 failures, no skipped tests reported); `pnpm build` passed. Build output confirmed separate route assets. Browser navigation/rendering had not yet been run at that checkpoint; it is verified in the subsequent local browser check below.
- This is a local loading/performance improvement, not completion of feed/media integration. Feed/database ordering, RLS, private Storage and signed-URL behavior, Owner+AAL2, and actual upload/playback still require isolated or authorized staging verification. Migration 0004 is unchanged; migration 0005 remains unapplied. Legal hold, staging-only, no deployment, no shared Supabase changes, no Sentry telemetry and no paid services remain in force.

### Focused isolated browser verification — 2026-12-28 22:08 UTC

#### Test boundary

- Served the production client build from a fresh local Chromium profile at `http://127.0.0.1:4173`; the synthetic Supabase/API/media mock listened only at `http://127.0.0.1:4174`. The build-time `VITE_SUPABASE_URL` pointed to that loopback mock and used only `sb_publishable_synthetic_browser_only`. Shared Supabase and Sentry hosts were blocked in the browser, and the captured browser trace recorded **zero requests outside localhost**.
- Authentication, profile, feed, content-create, upload-intent, storage PUT and Owner responses were all synthetic mock responses; the account used `browser-test@example.invalid` and synthetic profile/posts plus the local 2×2 JPEG fixture. This verifies browser/client behavior against mocks only. It is **not evidence of real Supabase, Edge Function, Storage or production integration**.
- Two preliminary harness attempts stopped before the authenticated browser flows: the first local static-server root route returned `403` because of a harness fallback bug; the next run reached Home/feed but proceeded before the asynchronously rendered sign-in fields were available. Both harness-only issues were corrected. They did not reach shared services and are not counted in the final assertions; the final browser run passed 30/30.

#### Browser results

- **30/30 browser assertions passed.** Home sign-in and the unauthenticated feed guard rendered; the Home, ContentFeed and OwnerDashboard lazy chunks loaded; mocked sign-in/profile retrieval showed the active synthetic test account; the feed displayed two explicitly labeled synthetic posts.
- Pagination retained the two loaded posts and visible error after the mocked continuation request returned `503`. The retry sent the same `cursor-synthetic-page-2` cursor, received `200`, appended one new post, suppressed an overlapping duplicate ID, cleared the error and removed the exhausted Load more control.
- The composer rejected a single selected image for carousel format and kept submission disabled. A valid JPEG was accepted for a single-image draft. The mock post/create and upload-intent calls returned `201`, then the local mock storage PUT returned the intentional `500`; the composer displayed “The private media upload was rejected.” and returned to a non-busy state.
- With a synthetic non-Owner test session, the Owner dashboard received the mocked `403` for `/v1/owner/launch-control`, displayed the server-denial message and exposed no administrative records. This tests the client response to a denial, not actual backend role/AAL2 enforcement.
- Browser console capture contained exactly three expected network-failure messages corresponding to the deliberate `503`, `500` and `403` mocks. There were **zero uncaught JavaScript exceptions** and no failed lazy-chunk requests. Recorded HTTP errors were: `503 GET /functions/v1/api/v1/feeds/home?cursor=cursor-synthetic-page-2`; `500 PUT /mock-storage/upload`; and `403 GET /functions/v1/api/v1/owner/launch-control`. These are intentional test responses, not unexpected service failures.

#### Fix and validation

- Browser testing exposed that `submitDraft` set an upload error before refreshing content, while `loadContent` cleared errors at refresh start. Updated the catch path to refresh first and then restore the original failure message. The isolated upload-failure browser check passed after this fix.
- After the source change, `pnpm check` passed (`tsc --noEmit`); `pnpm test` passed (**11 files, 143 tests, 0 failed, 0 skipped**); and `pnpm build` passed. Build output retained the existing warning that `/api/platform/config.js` is a classic script without `type="module"`; no large-chunk warning was emitted. Largest client chunk: `index-DgE_a3Bf.js`, 491.68 kB; shared Supabase chunk: 219.96 kB; ContentFeed: 27.36 kB; Home: 17.25 kB; OwnerDashboard: 11.27 kB.

#### Not verified; integration and migration gates remain

- The mocked password login did not authenticate against Supabase Auth. No actual profile RLS, deployed Edge API, signed upload URL, Storage permissions/delivery, media validation/processing, database-backed feed ordering/cursor continuity, or browser CORS configuration was exercised. The Owner `403` was mocked; Owner+AAL2 enforcement and an authorized staging Owner session remain unverified. Do not treat mocked API responses as proof of real backend integration.
- Migration 0004 remains unchanged at `/home/ubuntu/faithscroll_phaseA_repo_backup/backend/supabase/migrations/0004_security_linter_fixes.sql`, SHA-256 `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c`; provenance and application status remain unverified. Migration 0005 remains unchanged at `/home/ubuntu/faithscroll/backend/supabase/migrations/0005_content_feed_media.sql`, SHA-256 `04e0083780c768b2b70ee16357f20d9e07ca4c10d665b0168356e29772b4d7eb`; it was not applied or database-tested in this task. No shared migration ledger was queried.
- No shared Supabase access/change, deployment, Sentry telemetry, paid service, public launch, real-person data processing or legal-hold change occurred. Phase B verification remains incomplete; legal hold and staging-only synthetic-data restrictions remain active.

### Checks that still need an isolated database or deployed staging

- The new authorization cases use mocked Supabase dependencies. They do not establish PostgreSQL RLS behavior, actual private Storage bucket policies, signed-URL issuance or delivery, or database-backed feed ordering and pagination.
- The Owner test verifies that the injected gate blocks a queue read. It does not exercise a real Supabase JWT’s `aal2` claim, Owner role lookup or an authorized staging Owner session.
- The invalid cursor is tested locally. Database-backed next-page results, ordering and cursor continuity remain untested.
- Container structure is checked, but the server validator does not decode compressed pixels. Pillow verifies the fixture files only; decoder-level behavior in the application is not established.
- Phase B verification remains incomplete. The content API is still an un-deployed working copy, migration 0005 remains unapplied, and the legal hold and staging-only restrictions remain active.

### Feed refresh resilience checkpoint — 2026-12-28 22:17 UTC

- **Implemented locally:** the Home feed's explicit Refresh action now retains the last successful posts, drafts, API-availability state, and continuation cursor when the refresh request fails, while showing the failure message. A successful refresh replaces the snapshot and clears an earlier error. The existing initial-load path remains fail-closed and unchanged.
- **Isolated tests:** added mock-only coverage for refresh failure preserving posts/drafts/cursor and successful refresh replacing the snapshot and clearing the error. The test does not call Supabase or the Edge API.
- **Verification:** `pnpm check` passed; `pnpm test` passed (**11 test files, 145 tests, 0 failures; no skipped tests reported**); `pnpm build` passed. The existing warning remains for `/api/platform/config.js` without `type="module"`. Largest emitted client chunk remains `index-B0ZX1uyK.js` at **491.68 kB**; no Vite oversized-chunk warning was emitted.
- **Boundary:** this verifies local client state behavior and synthetic mocked outcomes only. No browser run or real API, Supabase, database, RLS, Storage, signed-URL, Owner+AAL2 or deployed backend behavior was exercised. Mocked responses are not evidence of real backend integration.
- **Unchanged safeguards/blockers:** migration 0004 was not modified; migration 0005 remains unchanged, unapplied and database-untested. No shared Supabase access/change, deployment, telemetry, paid service, real-user processing, or legal-hold change occurred. Staging-only synthetic-data restrictions remain active; Phase B is not complete or production-ready.

### Creator content management checkpoint — 2026-12-28 22:20 UTC

#### Implemented locally

- Extended the existing owner-scoped “Your content” list with readable content lifecycle labels: draft, uploading, media processing, awaiting moderation, approved/ready to publish, published, rejected, failed, and removed. The UI continues to receive records only through the existing authenticated `/v1/content/mine` API route.
- Added a retry/submit action only for public records in `draft`, `uploading`, `processing`, or non-rejected `failed` state. Added a publish action only for public records in `pending_review` with moderation status `approved`. After a successful action, the client refreshes the list; refresh errors use the existing failure-preserving refresh helper. Per-item busy, success, and error feedback is shown.
- Hardened the local Edge API submission handler: it verifies the authenticated author before asset reads, accepts only the explicit resubmittable statuses, and rejects moderation-rejected posts. Existing Owner/moderation checks and publish API checks remain server-side; no UI state grants permission.
- Added isolated tests for cross-owner resubmission denial before media reads, invalid/rejected state transition denial without mutation, and creator action eligibility/status labels. Tests use in-memory mocked dependencies only.

#### Verification performed

- Targeted: `pnpm check` passed; `pnpm exec vitest run server/content_api.test.ts` passed (**1 file, 12 tests, 0 failed**).
- Full: `pnpm check` passed; `pnpm test` passed (**11 files, 148 tests, 0 failed; no skipped tests reported**); `pnpm build` passed.
- Build warning remains: `/api/platform/config.js` is a classic script without `type="module"`. Largest client chunk is `index-DYm1eQrf.js`, **491.68 kB**; no oversized-chunk warning was emitted.
- `deno check` could not be run for the edited Edge Function because `deno` is not installed in this environment. The web TypeScript checker does not resolve `jsr:` imports; that is not Edge Function type-check evidence.

#### Not implemented or not verified

- Editing saved title/caption/alt text or changing/replacing existing media is **not implemented**: the current API has no verified update operation, and adding one would require separate API contract review and tests against the intended schema/state rules. The UI explicitly identifies this limitation instead of showing nonfunctional edit controls.
- Retry and publish UI behavior has not been exercised in a browser in this checkpoint. The API remains an un-deployed working copy; tests do not prove real server execution, Supabase ownership, RLS, database status transitions, moderation, Storage, signed media URLs, or successful publication. Do not treat mocked API responses as proof of real backend integration.
- Migration 0004 remains unchanged; its provenance and application status remain unverified. Migration 0005 remains unchanged, unapplied, and database-untested. No shared Supabase access/change, deployment, Sentry telemetry, paid service, or legal-hold change occurred. Synthetic staging-only restrictions remain active; Phase B is not complete or production-ready.


### Creator studio lifecycle and organization checkpoint — 2026-12-28 22:24 UTC

#### Implemented locally

- Added a lifecycle-status filter to the existing authenticated “Your content” list. It filters the already-returned creator records client-side (`all`, `draft`, `uploading`, `processing`, `pending_review`, `published`, `failed`, `removed`) and shows a clear no-match state. It adds no endpoint, schema, or permission assumptions and does not alter owner scoping.
- Added a **loaded record summary**, derived only from the current `/v1/content/mine` response: returned record count and lifecycle group counts (published, in progress, awaiting review, needs attention). The UI explicitly states that the API returns at most 25 most-recently-updated records and that the counts are not lifetime totals or engagement analytics. It exposes no views, reach, likes, comments, shares, or other fabricated metrics.
- Added a plain explanation that playlists are unavailable because the current verified interface has neither playlist schema nor authenticated playlist API route. No sample playlists or inactive decorative controls were added.
- Added isolated unit tests for all-record and status-specific filtering, an empty status result, and snapshot summary values for synthetic records and an empty response.

#### Verification performed

- `pnpm check`: passed (`tsc --noEmit`).
- `pnpm test`: passed — **11 test files, 150 tests passed, 0 failed; no skipped tests reported**. `server/content_api.test.ts` contains 14 tests, including the two new creator-studio helper tests.
- `pnpm build`: passed. Existing warning remains: `/api/platform/config.js` is a classic script without `type="module"`. Largest emitted client chunk is `index-Byygd8Tf.js`, **491.68 kB**; no oversized-chunk warning was emitted. The ContentFeed lazy chunk is 32.69 kB.
- `git diff --check`: passed.
- Migration SHA-256 values remain 0004 `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c` and 0005 `04e0083780c768b2b70ee16357f20d9e07ca4c10d665b0168356e29772b4d7eb`; neither migration was edited or applied.

#### Limitations and gates

- These tests exercise pure client helpers with synthetic records. The Edge API remains an un-deployed working copy, and migration 0005 remains unapplied and database-untested. The summary therefore describes only whatever the current authenticated API returns; the actual API/Supabase path, Owner/RLS enforcement and returned record completeness remain unverified. The list cap means older records can be absent from the current snapshot; no total-count or pagination claim is made.
- No playlist schema, ownership/visibility rules, create/list/update API, or isolated database test exists in the verified architecture. Playlist implementation is deferred until a schema/API design is reviewed and tested in an appropriate isolated Supabase-compatible environment. No database-dependent playlist code or migration was introduced.
- No genuine analytics event source, aggregation endpoint, or verified metric contract exists. The new lifecycle snapshot is not engagement analytics; genuine view/reach/engagement reporting remains unavailable until a real event/aggregation design passes privacy and isolated security review.
- No browser run or shared-backend integration was performed for this change. Deno checking, Supabase RLS, private Storage, signed URLs and deployed state transitions remain unverified. No shared Supabase access/change, deployment, Sentry telemetry, paid service, public launch or real-person data processing occurred. Legal hold and synthetic staging-only restrictions remain active. Phase B is not complete or production-ready.


### Backend integration readiness assessment — 2026-12-28 22:37 UTC

#### Scope and evidence boundary

- Completed a read-only inventory of the web and Expo frontend call sites, local API dispatch/handlers, migration SQL and current local milestone/architecture records. Detailed call-by-call inventory and a safe verification sequence are in [BACKEND_INTEGRATION_READINESS.md](BACKEND_INTEGRATION_READINESS.md).
- No shared Supabase or deployed endpoint was accessed. No secrets were inspected; no code, migrations, database policies, deployment, Sentry telemetry or paid service were changed. This is a repository/documentation assessment, not a runtime integration test.

#### Findings

- The web and Expo clients are configured in source to use Supabase Auth. Web Auth SDK use includes session restore/listeners, password login, Google OAuth, recovery/reset, user email/password updates and sign-out. Both web and Expo read the current user’s `profiles` row directly under the user session; web Home also updates `display_name`. These operations depend on Auth configuration, provider/email redirects and deployed profile schema/grants/RLS. Their configuration or source presence does not prove a successful live round trip.
- Web/Expo registration calls `POST /v1/auth/register`; the local handler requires an allow-listed HTTP Origin, invite/legal-hold and rate-limit checks, Auth signup, and service-side profile/consent/invite/audit writes. Expo’s native Origin and confirmation redirect are documented blockers. `GET /v1/me` exists locally but no frontend caller was found.
- ContentFeed calls `GET /v1/feeds/home`, `GET /v1/content/mine`, and continuation `GET /v1/feeds/home?cursor=…`; it also calls local draft creation, upload-intent, completion, submit/retry, publish and signed-media-URL routes, then uploads bytes directly to a signed Storage URL. OwnerDashboard calls only `GET /v1/owner/launch-control` and `GET /v1/owner/audit`. Additional local Owner claim, launch-control POST, official-content, queue, moderation and publication routes have no current dashboard caller. Full methods, request/response expectations, local handler paths and dependencies are itemized in the linked report.
- Local API source is split between the active Phase B working copy (`2026-12-28.e`) and preserved Phase A source (`2026-12-28.a`); they differ materially. The active Phase B API is untracked in the current worktree. Project records state the Phase B API is an undeployed working copy and no deployment occurred. **No current deployed route, API version, or byte-for-byte deployed source match is confirmed.** Historical Phase A deployment notes concern an older API version only.
- Local schema dependencies include `profiles`, `staff_role_assignments`, governance/registration tables and RPCs from backup migrations 0001–0003, and `content_posts`/`post_media_assets` from migration 0005. The local SQL describes profile self-RLS/column grants and service-role-only content tables; handler authorization and visibility checks are therefore critical. Storage additionally depends on the private `media` bucket, object permissions, CORS and signed-URL behavior. The current remote ledger/schema/policies/RPCs/bucket configuration were not queried.
- Migration status remains carefully qualified: 0001–0003 are historically reported as applied but not rechecked; 0004 provenance/application status is unverified despite conflicting older notes; 0005 is explicitly unapplied and database-untested. The working copies were not edited or applied.
- No playlist schema/API, saved-content edit/update route, or analytics event/aggregation contract was found in the inspected frontend, handler dispatcher or migrations. The existing record summary is bounded to the API’s maximum 25 returned records and is not engagement analytics. Any untracked/external implementation remains unknown and must not be assumed.

#### Integration dependencies and unresolved questions

- Auth readiness depends on actual project Auth settings, allowed redirects, Google provider credentials, email delivery/templates, and successful test-account round trips. Direct profile operations require the intended deployed schema, grants and self-row RLS.
- API readiness depends on identifying the canonical reviewed artifact and deployed version, function environment/secret configuration, CORS/Origin configuration, expected Auth/RPC prerequisites, and service-role safeguards. Owner routes require real JWT validation, active Owner role and `aal2`; no authorized staging Owner session has been tested. Local SQL also has a separate direct `audit_logs` Owner/Admin SELECT policy without an AAL2 condition, which needs security review.
- Media/feed readiness depends on the real private bucket and Storage object rules, CORS, signed upload/read permissions and expiry, PostgREST relationship availability, and real database ordering/cursor continuity. None is proven by source or mocked tests.
- Unknowns include which API/schema is currently deployed, the live migration ledger, actual profile/RLS state, Auth/provider/mail configuration, Storage policies/CORS, and whether any untracked/external creator API exists. This assessment intentionally did not connect to resolve them.

#### Safe ordered next steps

1. Keep the legal hold and staging/test-only boundary. Reconcile the active/backup source, API version and migration history offline first; do not modify migrations.
2. Resolve contract/security prerequisites, including native Origin/confirmation redirects, Auth provider/email configuration, the direct audit AAL2 access concern, and any separately proposed creator feature contracts.
3. Only with separate authorization, prepare a dedicated staging test plan and compare actual schema/ledger, RLS/grants/RPCs, Edge artifact/configuration, Auth settings and Storage policies with reviewed local sources. Do not apply a migration under this assessment.
4. Using synthetic staging identities, test Auth and own-profile positive/negative RLS behavior; registration hold/invite/rate-limit paths; API bearer authentication; Owner non-owner/AAL1 denials and AAL2 success; governance/audit; content ownership/state/visibility; private upload/read access and signed URL expiry; and feed pagination end-to-end.
5. Deployment would require separate explicit authorization after evidence review, with a versioned artifact and rollback plan. Legal hold remains until separately cleared; no telemetry or paid-service action is authorized here.

No code tests were run because this assessment changed documentation only. `git diff --check` passed. Migration checksums remain 0004 `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c` and 0005 `04e0083780c768b2b70ee16357f20d9e07ca4c10d665b0168356e29772b4d7eb`; both files remain unchanged. No feature work occurred. Phase B remains incomplete and not production-ready.


### Phase A / Phase B source-reconciliation checkpoint — 2026-12-28 22:46 UTC

- **Scope and boundary:** completed a local-only comparison of the active Phase B worktree and preserved Phase A backup, including API/auth, content handlers, schema/migrations, RLS/RPC/Storage dependencies, Edge runtime files and client contracts. No shared Supabase or external service was accessed; no source code, migration, policy or deployment was changed. Neither local source is evidence of the deployed Supabase state.
- **Verified API correction:** active Phase B `index.ts` is version `2026-12-28.e`; it imports/dispatches the content API and **does include** `GET /v1/owner/audit`. It requires a configured allowed Origin for registration, uses `publicAuth.auth.signUp()` and requires email confirmation, returning `next: "confirm_email_before_sign_in"`. The Phase A backup API is version `2026-12-28.a`; it has no corresponding content handler or explicit registration Origin gate, uses `admin.auth.admin.createUser({ email_confirm: true })`, and returns `sign_in_and_enrol_mfa` for Owner staff or `sign_in` otherwise. These are local source facts, not deployed behavior. Active Owner routes add JWT assurance/active-profile/role checks; actual AAL2 and database enforcement remain unverified.
- **Schema and dependency finding:** Phase A backup contains Supabase migrations 0001–0004; active Phase B contains 0005 only. Active content handlers depend on prior `profiles`, `private.touch_updated_at()`, Phase A RPC/security objects and the private `media` Storage bucket. 0005 creates content/media metadata tables and service-role access but does not create the Storage bucket/object policy. The Drizzle/MySQL schema is separate and is not the Supabase migration chain. Migration 0004 remains untracked with provenance/application status unverified; 0005 remains unchanged, unapplied and database-untested. Recorded checksums are in the detailed report.
- **Provenance/preservation:** Phase A Git HEAD is `b0aea849778415d16c4bd6d61bd192daa48b027f`; its current API worktree differs by one removed blank line and 0004 is untracked. Active Phase B HEAD is `7cfa82971c035aa8dfa209580cfcf141b82b0bd5`; substantial backend/client work remains untracked. Both existing trees and their Git baselines are preserved. Neither is a clean, self-contained deployable source.
- **Client and risk assessment:** active web/Expo code calls the local Phase B auth/content routes and Owner dashboard calls launch-control and audit; local matching routes do not prove deployment or end-to-end integration. Registration confirmation/Origin semantics differ from Phase A and native Origin/confirmation redirect remains blocked. Active content routes use privileged server operations, making handler authorization essential; the local audit SELECT policy does not itself impose AAL2. Active API also contains a hard-coded Preview origin requiring review before any deployment. Actual Auth settings, migration ledger, RLS, Storage, function configuration and remote API version are unresolved.
- **Recommended source authority:** preserve both originals and their current worktrees unchanged. Build a third, explicitly designated reconciliation branch/worktree as the future canonical integration candidate; assemble one reviewed ordered Supabase migration chain and keep Edge entrypoint/content modules and web/Expo contract documentation/tests together. Do not treat that candidate as deployed truth. The detailed comparison and a safe ordered reconciliation sequence are in [SOURCE_RECONCILIATION.md](SOURCE_RECONCILIATION.md).
- **Next safe sequence:** freeze/record both trees and hashes; resolve API/auth/client contract decisions and 0004 provenance; reconcile copies in the separate candidate; perform local static/contract checks; then require a suitable isolated Supabase-compatible environment for full migration/RLS/RPC/Storage/Auth/Owner+AAL2 tests. Any shared staging change or deployment requires separate authorization. No migrations or policies were touched.
- **Unresolved:** current deployed API bytes/configuration, remote migration ledger/schema/policies/RPCs, 0004 remote match/application, Auth confirmation/OAuth/redirect/AAL2 settings, media bucket/object policy/CORS/signed-URL behavior and Edge runtime/deployment configuration remain unknown. Historical reports are not current remote verification.
- **Safeguards:** legal hold and staging-only/synthetic-data restrictions remain active. No deploy, shared Supabase change, telemetry, paid service or real-user processing occurred. Phase B is not complete or production-ready.


### Candidate backend-verification checkpoint — 2026-12-28 22:59 UTC

- **Detailed report:** [CANDIDATE_BACKEND_VERIFICATION.md](CANDIDATE_BACKEND_VERIFICATION.md) records verified local results, unresolved migration/Auth/RLS/Storage/API conflicts, and an ordered recommendation. The candidate remains provisional and is not canonical or production-ready.
- **Local checks rerun:** `pnpm check` passed; `pnpm test` passed (**11 files, 150 tests, 0 failures; no skipped tests reported**); `pnpm build` passed; Expo TypeScript (`pnpm --dir mobile_app exec tsc --noEmit --project tsconfig.json`) passed. Existing `/api/platform/config.js` classic-script warning remains. Largest JS chunk was 495.27 kB (155.89 kB gzip); no oversized-chunk warning was emitted.
- **Deno:** candidate-local Deno 2.9.10 normal Edge check passed. Deno `check --all` passed only with the isolated candidate config setting `skipLibCheck: true`. Without that option the full check still reports Deno web-global versus Node declaration conflicts (TS2430/TS2403); the declaration mismatch is suppressed, not fixed. `--no-npm` cannot check this JSR Supabase dependency graph because it requests npm specifiers. No Edge function ran or deployed.
- **Migrations:** all candidate migration 0001–0005 SHA-256 values matched `reconciliation/source_manifest.json` (the exact hashes are in the linked report). No SQL was applied or executed. Docker/Podman, PostgreSQL server/init tools and Supabase CLI/local project configuration were unavailable, so a genuine isolated Supabase-compatible migration run could not be established. 0004 remains unchanged with provenance/application status unverified; 0005 remains unchanged, unapplied and database-untested.
- **Contract findings:** web registration matches the local API’s HTTP Origin contract; Expo calls the same endpoint but lacks the accepted native Origin and email-confirmation redirect contract. Web-only content/feed handlers have no native content client. Owner web calls launch-control/audit routes with a local server-side AAL2 gate, but no real Owner session was tested; the direct audit SELECT RLS policy’s lack of AAL2 remains a security review item. All routes and client behaviors are local source findings, not deployed-state evidence.
- **Boundary:** no source/migration correction was made; no shared Supabase or original source tree was accessed or changed, no deployment/policy change/telemetry/paid service occurred, and no real-user data was processed. Legal hold and synthetic staging-only restrictions remain active. Database, authentication and Storage functionality are **not verified**; Phase B remains incomplete.


### Isolated Supabase database verification checkpoint — 2026-12-28 23:14 UTC

- **Environment:** A candidate-local Supabase CLI 3.8.0 experimental native stack ran PostgreSQL 17.12 without Docker/Podman or shared-project linking. API, Postgres and Mailpit were verified on loopback. TOTP was enabled only in the scratch project configuration. The stack was stopped after testing, its local credential file deleted, and service listeners confirmed stopped.
- **Migrations:** A clean local `db reset --no-seed` genuinely executed 0001–0005 in dependency order; all five appear in the disposable stack’s migration ledger. All candidate migration hashes still match `reconciliation/source_manifest.json`. Migration 0004 also matches its preserved Phase A snapshot hash `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c`. This proves local execution only; 0004 provenance and any shared-project application remain unverified.
- **Security checks:** The isolated synthetic suite recorded **33 passed, 1 failed, 2 observations**. Passed checks include local Auth signup/password sign-in; AAL1 and TOTP-derived AAL2; self-versus-cross-user profile RLS and protected-column enforcement; legal-hold/invite trigger denials; anonymous/service-role RPC grants; Owner bootstrap denial at AAL1 and success at AAL2; private bucket flag; denial of direct authenticated object access; and service-role upload/signed URL retrieval.
- **Findings:** Owner+AAL2 `owner_record_launch_control` fails with HTTP 400, `COALESCE types text and authorisation_state cannot be matched`, due to a SQL type mismatch in migration 0003. The direct attempt to change legal status without a recorded review was denied; the legal status remained `hold`. A synthetic AAL1 Owner could directly read audit rows because the SQL RLS policy checks role but not AAL2. `storage.objects` has zero policies; direct client access was denied, but authorization at the server route that issues signed URLs remains untested. No migration was edited to work around these results.
- **Not tested:** FaithScroll’s registration Edge/API workflow, email confirmation/recovery, Google OAuth, real mailbox delivery, shared/Paris Supabase state, remote migration ledger, deployed Edge handlers, signing-route authorization, feed/database behavior, or all content-table policies. Local Auth confirmation was disabled, and these signup tests do not prove the business registration contract.
- **Detailed evidence:** See [ISOLATED_SUPABASE_DATABASE_VERIFICATION.md](ISOLATED_SUPABASE_DATABASE_VERIFICATION.md). Clean-reset, sanitized test, and stack-stop logs are preserved under `.cache/verification/`. The earlier candidate backend report’s statement that no SQL/database test had run is superseded by this checkpoint; no shared Supabase was accessed or changed.
- **Safeguards/readiness:** Original trees and migrations remain unchanged; 0005 has only been applied to the disposable local stack. No deployment, Sentry telemetry, paid service, public launch or real-user data processing occurred. Legal hold and staging-only synthetic-data restrictions remain active. Phase B is incomplete and not production-ready. Review the two Owner findings before accepting administrative security or authorizing any shared change.


### Candidate security remediation checkpoint — 2026-12-28 23:27 UTC

- **Candidate migration:** added `0006_owner_aal2_and_authorisation_fixes.sql`. It preserves the existing Owner RPC signature while casting nullable authorisation arguments to `public.authorisation_state` before `COALESCE`, and requires AAL2 in the direct audit-log SELECT policy. Its SHA-256 is `112082dc6e1b4c8dc7706cfdf1738653a6a315f8588afb285fd1fe795bde13fc` (3,953 bytes). The manifest and ordering note now include it. Migrations 0001–0005 were not edited; 0004 provenance/application status remains unverified.
- **Clean local replay:** candidate-only Supabase CLI 3.8.0 native stack clean-reset and applied 0001–0006 in order. The local migration ledger contains all six versions. Candidate 0001–0005 hashes still match the prior manifest and scratch copies. No shared/Paris database was accessed or changed.
- **Synthetic database suite:** before remediation, the baseline was **33 passed, 1 failed, 2 observations**. After replaying 0001–0006, it was **38 passed, 0 failed, 1 observation**. Owner+AAL2 launch-control calls succeeded both with valid enum values and with nullable enum arguments omitted; AAL1 direct audit reads returned no rows while AAL2 Owner reads succeeded. The remaining observation is `storage.objects` having zero policies; direct authenticated upload/download remain denied.
- **Legal hold:** incomplete AAL2 approval was denied with `legal_review_details_required`; direct approval without a review was denied with `legal_review_required`. Final local state stayed `hold | blocked | pending | false | false`. The legal hold remains in force.
- **Signed-URL regressions:** added eight isolated handler tests in `server/content_api_signed_url.test.ts`. They cover cross-owner and non-test upload denials, Owner+AAL2 denial for official uploads, metadata-before-sign order, private/unready read denial, eligible public-media signing, and Home feed filtering of pending, private, and inactive-author rows before signing. Result: **8/8 passed**. Supabase and Storage are mocked in these handler tests.
- **Full local checks:** `pnpm check` passed; `pnpm test` passed (**12 files, 158 tests, 0 failures, 0 skipped**); `pnpm build` passed. The existing `/api/platform/config.js` classic-script warning remains. Largest client bundle: 495.27 kB; no oversized-chunk warning appeared.
- **Teardown/evidence:** only the named candidate native stack was run. It was stopped, its temporary mode-600 connection file was removed, and the candidate endpoints had no remaining listeners. Synthetic local evidence and reset/test logs are stored under `.cache/verification/`. The detailed before/after report is [ISOLATED_SUPABASE_DATABASE_VERIFICATION.md](ISOLATED_SUPABASE_DATABASE_VERIFICATION.md).
- **Unverified / blocked:** 0006 has not been applied to a shared project or deployed. 0004 provenance and shared application remain unknown. Signed-URL handler tests do not prove deployed Edge authorization or actual URL delivery/expiry. `storage.objects` remains deny-by-default with no policies. No shared Auth/RLS/Storage state, public behavior, production readiness, or real-user handling was tested. Candidate remains provisional; Phase B is incomplete and not production-ready.
- **Safeguards:** no shared Supabase access/change, deployment, Sentry event, paid service, public launch, or real-user data processing occurred. Legal hold and synthetic staging-only restrictions remain active.


### Master Build Specification V5.0 feature assessment — 2026-12-29

- **Assessment deliverable:** [PHASE_B_FEATURE_ASSESSMENT_V5.md](PHASE_B_FEATURE_ASSESSMENT_V5.md) compares all 16 requested areas against the authoritative Master Build Specification V5.0, with one required classification, specific candidate evidence, and outstanding dependencies for each. The candidate remains provisional; Phase B is incomplete and not production-ready.
- **Classification totals:** 12 areas are **Partially implemented** (authentication/account management; profiles/privacy/relationships; multimedia publishing; Home/Following/Friends feeds; playlists/creator studio; comments/interactions; creator applications/approval; Owner dashboard/management; moderation/reporting; Android; security/privacy/legal readiness; deployment/operations). **Stories/highlights** and **analytics** are **Not implemented**. **Messaging/notifications** and the **Gemini assistant** are **Blocked**. No area is Complete and verified or Implemented but not fully verified as a complete V5.0 feature.
- **Assessment basis:** the 16 areas were independently reviewed against specification pages 3–27 and candidate source/reports. Full area-level evidence and dependencies are in the assessment. Local source, synthetic tests, candidate-local database tests, and browser tests against loopback mocks are distinguished from deployed/shared-backend verification. The Edge API remains an undeployed working copy; candidate migration results do not establish shared schema state. In particular, Home only exists as a local public/test-content path; Following/Friends and private audiences remain withheld pending relationship-privacy verification.
- **Key boundaries:** no shared Supabase or deployed endpoint was accessed; no migrations or source were changed; no deployment, Sentry telemetry, paid service, public onboarding, or real-user data processing occurred. The legal hold and staging-only synthetic-data restriction remain active. Migration 0004 provenance/application status remains unverified; migration 0005/0006 are not verified on shared Supabase; signed-URL expiry/revocation and native registration/confirmation contracts remain outstanding.
- **Recommended order:** (1) maintain hold and reconcile source/migration/API authority; (2) complete isolated shared-backend security, RLS, Owner+AAL2, Auth and Storage verification; (3) implement and verify profiles/relationship privacy before private/Friends surfaces; (4) finish and verify media processing and Home feed, then add Following/Friends; (5) implement search, interactions and creator eligibility with server-authoritative rules; (6) expand Owner management and build the separate Owner Android app; (7) add Stories, playlists, notifications and messaging only with reviewed schemas and safety/retention controls; (8) add Gemini only after legal/privacy clearance, then complete analytics and launch hardening; (9) run the full V5.0 synthetic staging acceptance matrix and seek separate deployment/hold decisions.
- **Verification:** documentation-only update. No code tests, build, migration replay, or runtime check was run for this assessment. The evidence cited is drawn from the dated candidate records, including the latest 2026-12-29 acceptance/security review; it does not constitute new backend testing. No changes were made to migrations 0004 or 0005. Phase B remains incomplete, provisional, staging-only, and under legal hold.

### Authentication/profile/privacy/relationship checkpoint — 2026-12-29 04:50 UTC

#### Implemented in the provisional candidate

- Preserved the existing web and Expo authentication/account foundations. The web account surface still supports basic own-profile display-name editing and Auth email/password changes. No privacy or relationship UI was exposed: the local Edge API is not deployed/confirmed on the Preview endpoint, so presenting controls that cannot reliably reach this implementation would be misleading.
- Candidate migration `0007_profile_privacy_relationships.sql` implements account privacy settings, follows, private follow requests, blocks, mutes, deny-by-default relationship table access, profile-card visibility rules and a database feed-author predicate. Candidate `profile_api.ts` implements authenticated privacy read/update, safe profile cards, request/following lists and follow/unfollow/accept/reject/block/unblock/mute/unmute actions; `index.ts` dispatches these routes.
- Home feed author eligibility now invokes the database predicate before returning candidate posts or generating signed media URLs, and filtered-page cursor advancement is preserved. This is limited to Home author visibility; it does not implement Following/Friends or extend privacy enforcement to search, comments, messaging, notifications or shared media links.
- Added loopback synthetic integration checks for private pending requester exclusion from Home, accepted follower eligibility, blocked-author exclusion and muted-author exclusion. Added mocked handler regressions proving relationship-ineligible and RPC-error cases cannot reach signed-media URL creation.

#### Verification performed

- Candidate-local Supabase CLI experimental stack clean-reset successfully replayed migrations 0001–0007 in order after the prior own-profile predicate correction. The loopback integration suite then passed **32 checks, 0 failures**, including direct table/RPC authorization denials, allow-listed profile cards, privacy changes, pending/approved/rejected requests, blocks/mutes, self-follow/extra-field rejection, Home feed visibility, and unchanged legal-hold state.
- Updated Edge sources passed bundled Deno `deno check` for `index.ts`, `profile_api.ts` and `content_api.ts`. The integration script passed Python syntax compilation.
- Final root checks after updating the stale unit-test RPC fixture: `pnpm check` passed; `pnpm test` passed (**12 files, 166 tests, 0 failed, 0 skipped**); `pnpm build` passed. The build still warns that `/api/platform/config.js` is a classic script without `type="module"`; emitted `index` chunk was 495.27 kB (below the 500 kB warning threshold), with no oversized-chunk warning.
- An initial full-suite run before correcting that fixture had 163 passed and one failed because the mock lacked `admin.rpc`; the test now supplies the visibility RPC, and dedicated false/error cases pass in the final suite. This was a test-fixture mismatch, not a database integration failure.

#### Limitations and safeguards

- The 32-check suite exercised real candidate-local Auth/PostgREST/Edge API/database behavior using synthetic `.invalid` identities against loopback services. It is not mocked evidence. It does **not** establish shared Supabase state, deployed Edge code, real-user processing, public readiness or legal compliance. No shared endpoint was accessed.
- No web/Expo settings or relationship controls, Following/Friends feed, cross-surface privacy implementation, account deletion, or bio/profile expansion was added. Profile-card visibility and Home author visibility are the only relationship-sensitive product reads verified end-to-end locally. Actual Storage URL delivery/expiry/revocation, media privacy after relationship changes, and remaining surfaces are still unverified.
- Migration 0007 is candidate-only. Migration 0004 remains unchanged with provenance/application status unverified; 0005/0006 were not changed by this stage. No shared migration was applied, no deployment, Sentry telemetry, paid service or real-user data processing occurred. The legal hold and synthetic staging-only restrictions remain active; the candidate remains provisional and Phase B is incomplete.


### Candidate web/Expo privacy and relationship controls — 2026-12-29 05:07 UTC

#### Implemented in the provisional candidate

- Added candidate web and Expo controls for own private-account setting, exact-handle profile lookup, incoming request accept/reject, following/unfollow, outgoing request cancellation, and blocked/muted list management with block/unblock and mute/unmute actions. Both clients use the authenticated Edge API, derive actor identity server-side, avoid optimistic relationship success, and provide loading, retry, error, empty and server-confirmed success states. The action controls remain disabled unless the privacy record and initial relationship lists load successfully. Web pending-request cancellation uses `unfollow`; lookup edits/clears discard stale cards.
- Added an Expo-local typed client (`mobile_app/src/lib/profileRelationships.ts`) aligned to the web routes; added client request-contract regression cases for headers, paths, body shape, URL encoding and denial handling. The web client also avoids using stale relationship state after list-load errors.
- Expanded candidate-loopback integration coverage for unauthenticated denial, caller-scoped lists, non-target approval denial, profile and Home visibility, and signed-media access under private/pending/accepted/block/mute states. Signed media is checked before URL generation through `svc_can_view_feed_author`, except the existing Owner+AAL2 official-owner preview. URLs expire after 300 seconds but remain bearer links usable until expiry; immediate revocation/recipient binding is not implemented.
- Exact route, payload, response and authorization rules are documented in [PROFILE_PRIVACY_RELATIONSHIPS_API_CONTRACT.md](PROFILE_PRIVACY_RELATIONSHIPS_API_CONTRACT.md). The updated feature-by-feature evidence and classifications are in [PHASE_B_FEATURE_ASSESSMENT_V5.md](PHASE_B_FEATURE_ASSESSMENT_V5.md).

#### Verification performed and outcomes

- Candidate-local Supabase-compatible stack clean-replayed migrations 0001–0007. The final synthetic loopback Edge/API suite passed **56/56**. It covered unauthenticated list denial; caller-scoped inbound/outbound/following/blocked/muted lists; non-target request approval denial; private profile/Home exclusion while pending; accepted-follower visibility; block/mute exclusions; and signed-media denial for pending, blocked and muted viewers versus eligibility for an accepted follower. Local replay does not establish migration 0004 provenance or any shared/deployed migration state.
- The first expanded loopback run was **55 passed, 1 failed**: the rejection assertion used account A's handle instead of actual pending requester C. The fixture was corrected, the stack was clean-reset, and the final run passed 56/56. This was a test-fixture error, not an application or authorization failure.
- Root `pnpm check` passed. Root `pnpm test` passed: **13 files, 174 tests, 0 failures**. Root `pnpm build` passed; existing classic-script warning remains for `/api/platform/config.js`, and the largest client chunk is **495.27 kB** (below Vite's 500 kB warning threshold).
- Expo strict TypeScript check passed; Android JavaScript bundle export to `/tmp` passed. This was **not** an APK/AAB build and no device test occurred. Expo Doctor was unavailable/not installed and was skipped. Deno Edge `check` passed. Python integration-test syntax compilation and `git diff --check` passed.
- No browser UI interaction test was run for these controls. The 56/56 result is actual candidate-local loopback database/API execution with synthetic test accounts; the 174-test root suite includes isolated client-contract tests. Neither result proves Preview/shared Supabase or deployed integration.

#### Remaining blockers, teardown, and safeguards

- The controls are implemented only in this provisional candidate. Edge routes and migration 0007 are not deployed or confirmed on Preview/shared Supabase. No shared Supabase was accessed, no migration/policy was applied there, and no deployment occurred. Web/Expo route interactions against actual rendered screens and Android device behavior remain untested.
- No Following/Friends feed, privacy-aware search/comments/messages/notifications, profile media collection, account deletion, or immediate signed-link revocation is implemented or verified. Shared/deployed signed URL delivery and expiry behavior remain unverified; issued URLs are bearer tokens for up to 300 seconds. Expo native registration Origin/confirmation redirect dependencies remain open.
- The candidate stack and ephemeral credentials/export were stopped/removed after the tests; loopback ports 23560 and 20212 were checked closed. Temporary smoke response, credential, Android bundle export and generated Python `__pycache__` artifacts were removed. No Sentry telemetry, paid service or real-user data was used. Legal hold and staging-only synthetic-data restriction remain active. Phase B remains incomplete; the candidate is not canonical, production-ready or legally cleared.


### Candidate-local Following/Friends feed verification — 2026-12-29 05:20 UTC

#### Implemented and verified in the provisional candidate

- Added Following and Friends feed dispatch to the candidate Edge API and matching web/Expo feed selection, mode-specific endpoint/cursor construction, refresh, pagination, loading/error/empty states, duplicate-safe page append, and headings. Following includes public posts from accepted outgoing follows and friends-audience posts only from mutual accepted follows. Friends includes public and friends-audience posts only from mutual accepted follows. Pending-only, `only_me`, blocked, muted, inactive/non-test, unpublished, and unapproved content is excluded under the candidate server-side rules.
- Relationship IDs are paged in 1,000-row ranges; feed post queries are chunked at 100 author IDs. Author visibility is checked with `svc_can_view_feed_author` before post return or signed-media URL creation. Candidate URL lifetime remains the existing 300 seconds; URLs are bearer links and immediate revocation/recipient binding is not implemented. Expo opens video/audio links with the system handler; in-app video/audio playback is unavailable.
- The candidate-local disposable Supabase stack completed a clean `db reset --no-seed` and reported migrations **0001–0007 applied in dependency order**. The loopback API/database were guarded to localhost and only synthetic `.invalid` accounts/data were used.
- `backend/supabase/tests/profile_relationships_local.py`: **69 passed, 0 failed**. Coverage includes authenticated/unauthenticated boundaries, caller-scoped relationships, private/pending/accepted account states, one-way versus mutual feed eligibility, `public`/`friends`/`only_me` audiences, blocked/muted filtering, eligible and denied signed-media authorization, cursor validation, and unchanged legal-hold state. One initial test invocation failed before starting the suite because of shell quoting in the credential wrapper; the corrected in-memory wrapper ran the full suite successfully. No credentials were printed or persisted.

#### Full local verification

- `pnpm check`: passed.
- `pnpm test`: passed — **14 files, 182 tests, 0 failures; no skipped tests reported**.
- `pnpm build`: passed. The existing Vite warning remains for `<script src="/api/platform/config.js">` lacking `type="module"`. Largest emitted client chunk: **495.27 kB**; no oversized-chunk warning was emitted.
- Expo TypeScript: `pnpm --dir mobile_app exec tsc --noEmit` passed.
- Deno Edge type check: Deno 2.9.10, `.tools/deno-release/deno check --lock=deno.lock --frozen backend/supabase/functions/api/index.ts` passed.
- Python syntax compilation for the loopback suite passed; `git diff --check` passed. Final check is repeated after this documentation update.
- The named disposable stack was stopped. Loopback checks confirmed `127.0.0.1:23303` (API) and `127.0.0.1:22967` (database) were closed.

#### Evidence boundary and remaining limitations

- This is real candidate-local Supabase-compatible database/Auth/PostgREST/Edge API execution with synthetic identities, not mocked feed responses. It is **not** shared/deployed verification: no shared Supabase endpoint or migration ledger was accessed, no Edge Function was deployed, and no real account/data was used. A clean local replay proves only that this candidate migration sequence runs on the disposable local stack.
- Migration 0004 was replayed locally but its provenance and shared application remain **unverified**. Its candidate file checksum remains `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c`. Migration 0005 (and 0006/0007) was applied **only to the disposable local stack**; its shared status is not established. No migration file was edited by this checkpoint.
- No rendered browser interaction test covered the new Following/Friends selectors, and no Android device test was run. The previously recorded 30/30 browser run used mocked Home-feed responses and does not cover these new modes. Database-backed multi-page ordering/cursor continuity across varying page boundaries, actual signed URL delivery/expiry/revocation, deployed CORS/API behavior, and shared Storage rules remain unverified.
- No shared Supabase access/change, deployment, policy change, telemetry, paid service, public launch, or real-user data processing occurred. Both original source trees remain preserved. The candidate remains provisional and non-canonical; Phase B is incomplete and not production-ready. Legal hold and staging-only synthetic-data restrictions remain active.


### Multimedia publishing implementation and local end-to-end verification — 2026-12-29 08:06 UTC

#### Implemented in the provisional candidate

- Web `client/src/pages/ContentFeed.tsx` provides draft create/edit metadata, captions, image descriptions, video/image/carousel/audio selection, carousel reordering, per-request upload progress, browser abort plus server cancel request, retry of matching failed assets, submission-for-moderation and creator lifecycle labels. It continues to use the existing Edge API and does not publish directly.
- Review during this stage aligned the web composer with server media constraints: `canSubmit` counts only ready media with the required role; ready single-file media cannot be “replaced” through an API without a replacement/delete operation; carousel additions respect the ten-image server maximum; and distinct matching failed assets are each retried at most once in a submission. The UI explicitly states that replacing ready single-file media is unsupported.
- `mobile_app/src/components/MobileFeedPanel.tsx` has Expo video player controls, Expo audio play/pause/status and artwork fallback, plus swipeable image/carousel presentation. **No native Expo publishing composer, draft editor or upload/cancel/retry workflow was implemented** in this stage. Native playback is not native publishing parity.
- `backend/supabase/functions/api/media_validation.ts` remains fail-closed for invalid/truncated container signatures; the actual test verified the asset persisted as `failed`, then retried with a fresh upload attempt.

#### Actual candidate-local Auth/API/Storage verification

- Ran `.cache/verification/multimedia_storage_test.py` against the disposable candidate-local Supabase-compatible Auth/Postgres/Storage stack and Edge API bound to loopback. The test created synthetic Auth accounts with `.invalid` email addresses and uploaded fixture bytes using **actual signed private Storage PUT URLs**, not mocked uploads.
- Final result: **34/34 checks passed**. Actual Storage uploads and API completion validated a JPEG single image, a two-image JPEG/WebP carousel, short (1.75 s) and long (90 s) H.264 MP4s, and MP3 audio. Each completed successfully to `ready`; submissions entered `pending_review`, not publication. Creator self-publish attempts were rejected (409), and cross-account draft editing returned 404.
- The test uploaded a truncated MP4 to private Storage and observed completion rejected with HTTP 422, code `file_signature_invalid`; a direct read of the local database verified the asset state was `failed`, not `ready`. A fresh signed retry with valid MP4 bytes then completed; submission remained moderation-gated. The cancellation path marked an outstanding image asset `failed` and removed its Storage object (`object_removed=true`). Pending moderation records were absent from the authorized Home feed.
- Earlier attempts: one test bootstrap failed before uploads because a synthetic username exceeded the existing schema constraint; the fixture helper was shortened without altering schema. A subsequent 33/34 run correctly observed fail-closed rejection but expected the wrong error code and did not query persisted state. The assertion now expects the signature validator’s exact code and checks persisted `failed`; final run is 34/34.

#### Final source checks after UI correction

- `pnpm check`: passed.
- `pnpm test`: passed — **15 files, 185 tests, 0 failures; no skips reported**.
- `pnpm build`: passed. Existing Vite warning remains: `/api/platform/config.js` is a classic script without `type="module"`. Largest emitted client chunk is **491.68 kB**; no oversized-chunk warning was emitted.
- Expo strict TypeScript: `pnpm exec tsc --noEmit --project tsconfig.json` in `mobile_app/` passed. This does not build or exercise an APK/device.
- Deno Edge check: `./.tools/deno-release/deno check --lock=deno.lock --frozen backend/supabase/functions/api/index.ts` passed.
- Python syntax check for the real-upload verification script passed using `/tmp` bytecode cache. `git diff --check` passed after the implementation edits.

#### Limitations and safeguards

- The local upload test proves actual signed Storage PUT plus local API validation/state transitions in this disposable candidate environment only. It does not test signed read-URL issuance/delivery, expiry/revocation, browser-rendered upload with a real Storage server, Expo file selection/upload, transcoding/renditions, >50 MiB payloads, deployment, Preview or shared Supabase. Browser upload-state checks from earlier work used mocks and are not evidence of real Storage integration.
- Implemented input limit is 50 MiB. Short and 90-second MP4 fixtures passed duration/container validation; this does not establish transcoding, rendition generation, adaptive streaming, or delivery performance. Audio was actual MP3 upload validation; playback is source-level web/Expo implementation, not a device-level playback test.
- Caption/draft editor screens compile, but the real-upload script did not execute rendered web UI interactions, every PATCH/edit/retry combination, or every media error/cancellation race. Expo publishing/drafts/progress/cancel/retry remain outstanding. Ready-media deletion/replacement and an end-to-end post-review Owner approval transition also remain outstanding.
- Teardown completed: the Edge API service was stopped; the ordinary `supabase stop` command could not operate because Docker/Podman is absent, so the exact disposable native-stack host was terminated and its process exit verified. No listener remained on the candidate API port 31084, DB port 32543 or Edge port 8000. The exact stack's local data directory and `.cache/verification/multimedia-local.env` were removed; no other stack directory was deleted. Local Auth/test data was synthetic and disposable. No shared Supabase was accessed/changed, no deployment or Sentry telemetry occurred, no paid service was activated, no real-user data was processed, and the legal hold remains active. Candidate remains provisional; Phase B is incomplete and not production-ready.

### Native Android multimedia publishing — 2026-12-29 08:39 UTC

#### Implemented in the provisional candidate

- Added `mobile_app/src/lib/contentPublishing.ts`, an authenticated client for the existing candidate Edge API. Requests carry the configured publishable key and the active Supabase session bearer; it exposes creator draft list/create/update, signed upload intent, exact-asset retry, upload completion/cancellation and submit-for-review. It does not implement a parallel auth path, direct publish API or client-side authorization override.
- Added `mobile_app/src/components/MobileCreatorStudio.tsx` and mounted it in `mobile_app/App.tsx` for active staging test accounts. Expo ImagePicker selects image/video; DocumentPicker selects audio. Supported UI workflows include one image, 2–10 image carousel, video and audio; captions, image alt text and required audio title; editing existing server drafts where the API permits; restoring draft metadata and locally saved media-source references; upload progress, cancel, retry and lifecycle/moderation display. Picked bytes are copied to app document storage; a bounded SecureStore index maps drafts/assets to local copies for recovery. User-visible failure handling preserves the draft and local file copy.
- The flow uses Expo FileSystem `UploadTask` with `UploadType.BINARY_CONTENT` for PUT to the server-issued private Storage URL, reports byte-based transfer progress, calls the server completion/cancel routes, and submits only to moderation. Current update contract permits only `public` audience; the client states this limitation instead of offering unsupported privacy controls. Existing ownership, validation and moderation decisions remain server-side.

#### Verification actually performed

- Candidate-local actual synthetic integration evidence: `.cache/verification/native-publishing-real-upload-results.txt` records **34/34 checks passed** against the disposable loopback Auth/Postgres/Storage and candidate Edge API. The verifier—not the Expo app—uploaded synthetic JPEG, JPEG/WebP carousel, short and 90-second H.264 MP4, and MP3 bytes by actual signed private Storage PUT. It checked server completion, moderation-only submission, creator self-publish denial, cross-account draft edit denial, truncated MP4 rejection persisted as `failed`, fresh retry, cancellation/object removal and pending-feed exclusion. The 90-second sample establishes validation acceptance only; it does not demonstrate transcoding or playback delivery.
- Added `server/mobile_content_publishing.test.ts`. Latest focused run `pnpm exec vitest run server/mobile_content_publishing.test.ts`: **1 file, 7 tests passed**, including API auth headers/contracts, draft mutations, exact-asset retry, cancellation endpoint/state response, moderation/legal-hold behavior, injectable progress/cancel task semantics and carousel 2–10 validation.
- Latest full local reruns after implementation: `pnpm check` passed; `pnpm test` passed (**16 files, 192 tests; 0 failures, no skipped tests reported**); `pnpm build` passed; Expo `pnpm --dir mobile_app exec tsc --noEmit` passed; Deno Edge `./.tools/deno-release/deno check --lock=deno.lock --frozen backend/supabase/functions/api/index.ts` passed. Build retains the existing warning that `/api/platform/config.js` is a classic script without `type="module"`; largest client chunk was **489.32 kB**. The full Vitest run emitted expected diagnostics from tests that exercise unavailable OAuth/team-role service responses; there were no failing tests.
- Temporary `.cache/verification/native-publishing-local.env`, `native-publishing-status.json`, `native-publishing-supabase-start.log` and the named edge PID marker were removed without printing their contents. The disposable stack and Edge service were already stopped; a follow-up check found no listener on any of the 11 checked candidate-local Supabase/Edge ports (54320–54329, 8000). Migration replay evidence is local only.

#### Exact limitations and safeguards

- No Android SDK, `adb`, emulator or device was available. There was **no APK/AAB build/install**, and native media picker permissions, UI interactions, app-sandbox copy behavior, Expo `UploadTask` real progress/cancel/retry/recovery and audio/video runtime playback were **not executed**. TypeScript success is not device verification. In particular, the 34/34 actual-upload suite is not evidence that the native Expo uploader ran; it used a separate synthetic verifier for its binary PUTs.
- No shared/Paris Supabase or deployed API was accessed. The Edge API and database schema remain candidate-local; no shared Storage behavior is established. Read-signed URL delivery/expiry/revocation, actual transcoding/renditions, playback delivery, ready-media replacement/deletion and post-review Owner publication remain unverified. No real-user data, telemetry, paid service, deployment or shared policy/migration change occurred. The candidate stays provisional/non-canonical; legal hold and staging-only synthetic-data restrictions remain active. Phase B is incomplete and the platform is not production-ready.
- The revised area-level evidence and limitations are recorded in [PHASE_B_FEATURE_ASSESSMENT_V5.md](PHASE_B_FEATURE_ASSESSMENT_V5.md). Final `git diff --check`, file-existence, final-newline and trailing-whitespace checks all passed for the candidate documentation; no original source tree was edited.


### Stories and Highlights implementation checkpoint — 2026-12-29 08:59 UTC

#### Implemented in the provisional candidate

- Added candidate-only migration `0008_stories_highlights.sql` with six tables: `stories`, `story_slides`, `story_assets`, `story_highlights`, `story_highlight_items`, and `story_review_audit`. All six have RLS enabled; the default `stories_enabled` flag is false. Its SHA-256 is `09d189b6260c6309bbc7ff474261ed21e150f52f4761064e0a610bb06126020a`. Migration 0008 was clean-replayed after 0001–0007 in the disposable local Supabase-compatible environment. Read-only inspection verified the six tables/RLS states, Stories flag off and legal status `hold` at replay.
- Added `backend/supabase/functions/api/stories_api.ts` to the candidate Edge router, web and Expo client libraries/components, and the guarded client mounts for synthetic active test accounts. The clients check the public server feature flag and fail closed when disabled. API visibility checks include synthetic active profile, moderation state, audience, expiration and `svc_can_view_feed_author` before media signing. Sticker field compatibility was aligned for `emoji` and bounded coordinates; the API accepts the client slide `type` as well as `kind`.
- Replaced the ineffective privacy test (which did not invoke the handler) with **7 explicit mock-based handler tests** for unauthenticated/feature-off denial, privacy/block denial before signing, followers audience, an eligible signed-media response, expiration, invalid stickers and legal-hold denial. These remain mock tests, not database evidence.

#### Real synthetic local integration evidence

- Against the disposable loopback Auth/Postgres/Edge API only, created three synthetic `.invalid` accounts and a private synthetic author with a followers-only text Story. Executed five actual API/database cases: unrelated private-profile denial; no-follow denial; accepted-follower allow; block overriding an accepted follow; and expiration omission. **5/5 passed.** The test used no shared project and no real-user data.
- The required synthetic environment was shut down after the run. Temporary `stories.env`, `stories-start.log`, and `stories-edge-local.log` were deleted without printing their contents. Port checks confirmed no listener remained on local API, Postgres or Edge ports 23270, 28195 and 8000. The migration's default flag remains false on clean replay; it was enabled transiently only inside the disposable test stack.

#### Full checks after implementation

- `pnpm check`: passed.
- `pnpm test`: passed — **17 test files, 200 tests, 0 failed**. Tests intentionally log expected OAuth/team-role error scenarios; these were not test failures.
- `pnpm build`: passed; the existing classic-script warning for `/api/platform/config.js` remains. Largest emitted client chunk: **489.32 kB**; no oversized-chunk warning.
- Expo strict TypeScript: `pnpm exec tsc --noEmit --project tsconfig.json` in `mobile_app/` passed.
- Deno Edge check: `./.tools/deno-release/deno check --lock=deno.lock --frozen backend/supabase/functions/api/index.ts` passed.

#### Remaining work and safeguards

- Stories/Highlights is **partially implemented**, not complete. Missing/unresolved contracts include slide PATCH/DELETE, asset retry/cancel, Owner list/submit, complete Story/Highlight reads and media signing, username-based public Highlight retrieval, Highlight item removal, and alignment of Highlight response shapes. Client slide limit (20) does not match the API/schema cap (10); some UI filters use `published` while the API uses `active`.
- No Story image/video/audio asset upload, media-integrity/moderation lifecycle, browser interaction, Expo device/runtime test, Expo video/audio playback, Highlight end-to-end test, or signed-media expiration at the 24-hour Story boundary was exercised. The official Owner announcement route remains hard-blocked by legal hold; no legal-hold bypass was attempted. Mock handler tests and TypeScript/build checks do not prove these capabilities.
- No shared Supabase was accessed or changed; no deployment, telemetry, paid service, real-user processing or original-tree changes occurred. Migration 0004 remains unchanged with provenance/application status unverified; candidate migration 0008 does not establish shared schema state. Legal hold and staging-only synthetic-data restrictions remain active. Candidate remains provisional, Phase B incomplete, and not production-ready.


### Stories and Highlights continuation checkpoint — 2026-12-29 09:17 UTC

#### Implemented in the provisional candidate

- Added candidate-only `backend/supabase/migrations/0009_stories_workflow_completion.sql` (SHA-256 `741e2fe7c13a9cfb4cb443dd6e66896d1d3362b267f7df23da0db47fc22915ed`). It removes the one-asset-per-slide restriction to retain upload attempts, makes Highlight order uniqueness deferrable for atomic reorder, adds two service-role-only reorder RPCs, and adds a hex-color constrained Story slide background field. Migration 0009 has not been executed against PostgreSQL.
- Reworked the local Stories Edge API source with owner slide PATCH/DELETE, retained upload-attempt rows, retry/cancel/full-byte completion validation, secured Highlight listing and media signing, item removal and item/collection reorder RPC calls, and Owner listing/submission/review routes. Owner routes continue to require the existing server-side AAL2 gate. Official draft create/submit/approval still call the launch-authorization predicate; with current legal hold they fail closed. No hold or feature flag was changed.
- Expanded web `StoriesExperience.tsx`: draft slide edit/delete, creation/submission disabled while legal hold is active, public Highlight browsing with authorized story media display, Highlight creation/add/remove/item and collection reorder, plus an Owner queue/draft submission panel whose announcement actions are disabled under hold. Expo uses the 10-slide cap and actual Story states including `active`, includes video/audio playback through Expo media components, and has Owner controls disabled by hold. Added a web Highlight collection reorder client method and narrowed review decisions to `approved | rejected`.
- Added mocked server regressions; `server/stories_api.test.ts` now contains 15 cases covering ownership, malformed backgrounds, cancellation authorization, Owner+AAL2 and the official approval legal-hold gate. These are explicitly mock tests, not integration proof.

#### Verification actually performed

- Root `pnpm check`: passed (`tsc --noEmit`).
- Root `pnpm test`: passed — **17 test files, 207 tests, 0 failures**; no skipped tests were reported. Expected auth/team-role test diagnostics appeared; they did not fail tests.
- Root `pnpm build`: passed. Existing warning remains that `/api/platform/config.js` is a classic script without `type="module"`; largest emitted client JS chunk was **489.32 kB**. Build does not demonstrate backend operation.
- Expo: `cd mobile_app && pnpm exec tsc --noEmit` passed.
- Edge: pinned candidate Deno check `./.tools/deno-release/deno check --lock=deno.lock --frozen backend/supabase/functions/api/index.ts` passed. The unqualified `deno` command is not on PATH; the pinned candidate binary is available and passed.
- `git diff --check` passed. The final current check confirmed no listener on the candidate Supabase/API ports checked.

#### Actual integration evidence and blockers

- **No current Stories/Highlights integration was performed.** `docker`, `podman`, `postgres`, `initdb`, `pg_ctl`, `psql`, and `pg_isready` are unavailable. The candidate-bundled Supabase CLI 3.8.0 exists at `./.tools/supabase-cli/supabase` (not on `PATH`); its `start --help` confirms it starts containers. The earlier fresh scratch-stack attempt failed with `docker: command not found`. No active local Supabase-compatible stack exists. Candidate dependencies contain no embedded PostgreSQL substitute. Installing only PostgreSQL would still omit real Supabase Auth and Storage and would not satisfy this task's integration requirements, so no incomplete substitute was used.
- **Migration result:** migrations 0001–0009 were **not replayed or applied during this stage**. SHA-256 values below were computed for the candidate files and their copied scratch-directory counterparts; all nine pairs matched. Matching files is not proof of SQL execution. No migration version was added to a local database ledger.

| Migration | Candidate SHA-256 | Scratch copy SHA-256 | File copies match | Replay result this stage |
|---|---|---|---|---|
| 0001 `0001_foundation_identity_audit.sql` | `f3404a06e2797fe3cac90f34b0740132168de0ea3a4a6c5395e51f7ae561f73f` | `f3404a06e2797fe3cac90f34b0740132168de0ea3a4a6c5395e51f7ae561f73f` | Yes | Not run |
| 0002 `0002_governance_legal_hold.sql` | `57a096037eb931bde5166f558e2c041d93330279bcdf516417c849ea5c253f4f` | `57a096037eb931bde5166f558e2c041d93330279bcdf516417c849ea5c253f4f` | Yes | Not run |
| 0003 `0003_api_rpcs_storage.sql` | `abc898fe8fb74e23d89cacb394adc74758bd23b0e9ea1438292ddcc4b9c38d09` | `abc898fe8fb74e23d89cacb394adc74758bd23b0e9ea1438292ddcc4b9c38d09` | Yes | Not run |
| 0004 `0004_security_linter_fixes.sql` | `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c` | `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c` | Yes | Not run; provenance/application status remains unverified |
| 0005 `0005_content_feed_media.sql` | `04e0083780c768b2b70ee16357f20d9e07ca4c10d665b0168356e29772b4d7eb` | `04e0083780c768b2b70ee16357f20d9e07ca4c10d665b0168356e29772b4d7eb` | Yes | Not run this stage; previously replayed only in a disposable stack |
| 0006 `0006_owner_aal2_and_authorisation_fixes.sql` | `112082dc6e1b4c8dc7706cfdf1738653a6a315f8588afb285fd1fe795bde13fc` | `112082dc6e1b4c8dc7706cfdf1738653a6a315f8588afb285fd1fe795bde13fc` | Yes | Not run this stage; previously replayed only in a disposable stack |
| 0007 `0007_profile_privacy_relationships.sql` | `d17a5b9749937aa9b309605ecd61710d5c9d2398bf80778e6339e847565d35a8` | `d17a5b9749937aa9b309605ecd61710d5c9d2398bf80778e6339e847565d35a8` | Yes | Not run this stage; previously replayed only in a disposable stack |
| 0008 `0008_stories_highlights.sql` | `09d189b6260c6309bbc7ff474261ed21e150f52f4761064e0a610bb06126020a` | `09d189b6260c6309bbc7ff474261ed21e150f52f4761064e0a610bb06126020a` | Yes | Not run this stage; prior Story evidence used this migration with earlier API |
| 0009 `0009_stories_workflow_completion.sql` | `741e2fe7c13a9cfb4cb443dd6e66896d1d3362b267f7df23da0db47fc22915ed` | `741e2fe7c13a9cfb4cb443dd6e66896d1d3362b267f7df23da0db47fc22915ed` | Yes | Not run; first database replay remains blocked |
- The previously recorded **5/5** real synthetic audience/private-profile/block/expiry checks ran against the earlier migration 0008/API implementation. They do not validate current migration 0009, the rewritten API, retained assets, real Story upload/retry/cancel, moderation, Highlight routes/RPCs, public Highlight media signing, or the latest clients. The prior 34/34 synthetic media upload test concerns regular multimedia posts, not Stories.
- Therefore no claim is made that 0009 replays, Story media passes current storage validation, moderation works end to end, Highlight operations work against a database, or current audience/block/expiry behavior remains integrated. Browser UI behavior, Expo device playback, signed URL expiry/revocation, and full media moderation lifecycle also remain unverified.

#### Safeguards and status

- Work remained exclusively in `/home/ubuntu/faithscroll_reconciliation_candidate`; both original source trees remain preserved. No shared Supabase access or change, deployment, Sentry telemetry, paid service or real-user data processing occurred. No migrations were applied to shared infrastructure.
- Legal hold remains active and official announcements remain disabled. No setting was changed to enable Stories. Candidate remains provisional/non-canonical, Phase B incomplete, and not production-ready.
- Updated [PHASE_B_FEATURE_ASSESSMENT_V5.md](PHASE_B_FEATURE_ASSESSMENT_V5.md) reflects the new source implementation and clearly separates current mocked/source verification from the older local integration evidence and current unverified database/Storage work.
- After the environment investigation and verification rerun, root `pnpm check`, `pnpm test` (**17 files / 207 tests**), `pnpm build`, Expo TypeScript, candidate-pinned Deno Edge check, and `git diff --check` all passed again. Build warning and candidate listener check are unchanged: existing classic-script warning remains; no checked candidate Supabase/API listeners were present.


### Stories/Highlights verification continuation — 2026-12-29 09:25 UTC

#### Isolated database availability and migration outcome

- Rechecked candidate-local runtime availability without using a shared project: Docker, Podman, PostgreSQL server/client tools (`postgres`, `initdb`, `pg_ctl`, `psql`, `pg_isready`) are unavailable. The bundled Supabase CLI is version **3.8.0** at `./.tools/supabase-cli/supabase`, but `start --help` documents a container-based start and the prior scratch start failed with `docker: command not found`. The scratch configuration and migration copies under `.cache/verification/stories-scratch/supabase/` are files only; they are not a running service. No complete Auth/Postgres/Storage-compatible engine was available.
- Consequently, **migrations 0001–0009 were not run** in this continuation; no database migration result was produced. Candidate and scratch-copy SHA-256 values match for all nine files, with exact hashes in the preceding migration table. These comparisons prove byte equality only, not SQL validity or execution. Migration 0009 remains unexecuted; the current Story API, media/moderation transitions, Highlights, Owner queue, privacy/block/expiry paths and database-backed playback contracts remain unverified. No PostgreSQL/Auth/Storage mock was substituted.

#### Device-free Expo playback contract regression

- Added `storyPlaybackSource` in `mobile_app/src/lib/stories.ts` and wired `MobileStoriesExperience.tsx` rendering to it. The renderer now accepts media only when the server-provided asset is `ready` and has a signed URL; it maps image/video/audio types without attempting playback of text, missing, or non-ready assets.
- Added `server/mobile_stories_playback_contract.test.ts`: four Vitest cases cover signed ready image/video/audio URI preservation and fail-closed handling of text, pending media, missing URL and absent asset. This is pure client-contract evidence only; it does not instantiate `expo-video`/`expo-audio`, fetch a URL, decode media, or verify native rendering, controls, playback, expiry, or device behavior.

#### Checks rerun after the change

- Root `pnpm check`: passed (exit 0).
- Root `pnpm test`: passed — **18 files, 211 tests, 0 failures**; Vitest reported no skipped tests.
- Root `pnpm build`: passed (exit 0). Existing warning remains: `/api/platform/config.js` is a classic script without `type="module"`. Largest client JavaScript chunk: **489.32 kB**.
- Expo TypeScript (`cd mobile_app && pnpm exec tsc --noEmit`): passed (exit 0).
- Candidate-pinned Deno Edge check (`./.tools/deno-release/deno check --lock=deno.lock --frozen backend/supabase/functions/api/index.ts`): passed (exit 0).
- `git diff --check`: passed (exit 0). No code was added to run database migration or integration tests because the required service is unavailable.

#### Current status and safeguards

- Stories and Highlights remain **partially implemented, not complete**. Current migration 0009 and rewritten database/API behavior were not tested; current Story create/upload/retry/cancel, moderation approval/rejection, slide operations, expiry, audience/private/follower/block enforcement, Highlight create/list/order/remove/media signing, and Owner queue operations remain unverified end to end. Expo playback code compiles and its URI contract is unit-tested, but native playback is not tested. Earlier 5/5 Story privacy integration checks and regular-post upload tests apply only to older code/other feature paths and are not reused as current Stories evidence.
- Work remained exclusively in `/home/ubuntu/faithscroll_reconciliation_candidate`. No shared Supabase access/change, deployment, telemetry, paid service, real-user data or original-tree modification occurred. Legal hold remains active; official announcements remain disabled; candidate remains provisional, non-canonical and not production-ready.


### Creator Studio V5 assessment and safe recovery checkpoint — 2026-12-29 09:50 UTC

#### Implemented in the provisional candidate

- Preserved the existing Studio rather than rebuilding it. Web retains authenticated listing of up to 25 recently updated owner records, lifecycle filtering, truthful loaded-record summaries, create/edit metadata, video/image/carousel/audio media workflows, progress/cancel/retry, moderation submission and publish-only-after-approved controls. Native Creator Studio and authenticated publishing client remain in place with local metadata/media-source recovery code; no native code was changed in this checkpoint.
- Corrected moderation grouping in `client/src/lib/creatorStudio.ts`: “pending review” excludes approved/rejected decisions; “approved” and “rejected” filters are explicit; generic “failed” excludes moderation-rejected items. The loaded-record summary now separates awaiting review from approved-to-publish and still reports only the records returned by the current API. Added synthetic regression assertions in `server/content_api.test.ts`.
- Added best-effort, signed-in-account-scoped Web editor metadata recovery using tab `sessionStorage` (`client/src/lib/creatorDraftRecovery.ts` and `ContentFeed.tsx`). It stores only format, title, caption, alt text, and optional server draft ID using an explicit field allowlist. It does not store File objects, media bytes, tokens, email or profile fields. Recovery of an existing draft is accepted only when that same ID is in the authenticated current editable list; files that were not already server-attached must be reselected. User can explicitly restore or discard; starting another composer is disabled rather than silently replacing a recovery snapshot.
- Added five helper tests covering signed-in-account key isolation, allowlisted serialization, size/schema rejection and corrupt-data cleanup, empty/explicit clear, and blocked storage/invalid user ID behavior. A first test run exposed two genuine helper defects (extra input fields being serialized and malformed JSON not being removed); both were corrected, and the final focused helper run passed 5/5.
- Updated `PHASE_B_FEATURE_ASSESSMENT_V5.md` with the V5 creator requirements and evidence for content/drafts, creator profile/settings, playlists, analytics, loading/error/status controls, implementation limits, and verification boundaries.

#### Verification actually performed

- Focused Creator Studio tests: `pnpm exec vitest run server/content_api.test.ts server/creator_draft_recovery.test.ts` passed — **2 files, 27 tests, 0 failed**. An earlier run had one incorrect expected fixture count (26 passed/1 failed); the assertion was corrected and the focused final run passed. The earlier recovery test location was outside the configured Vitest glob and discovered no tests; it was moved under `server/` before the successful focused run.
- Final `pnpm check`: passed (`tsc --noEmit`).
- Final `pnpm test`: passed — **19 test files, 216 tests, 0 failures**. Vitest reported no skipped tests. Existing expected authentication/OAuth failure diagnostics were emitted by negative-path tests; they did not fail the suite.
- Final `pnpm build`: passed. Existing warning remains that `/api/platform/config.js` is a classic script without `type="module"`. Largest client chunk is `index-qXAPbAg8.js`, **489.32 kB**; ContentFeed chunk is **41.64 kB**; no oversized-chunk warning. Server bundle output: 44.9 kB.
- Expo strict TypeScript (`cd mobile_app && pnpm exec tsc --noEmit`): passed. Candidate-pinned Edge check (`./.tools/deno-release/deno check --lock=deno.lock --frozen backend/supabase/functions/api/index.ts`): passed. `git diff --check` and changed-file conflict-marker check: passed.

#### Not implemented or not verified

- There is no `DELETE /v1/content/posts/:id` route/action. Safe deletion requires a reviewed owner/status guard and defined database plus private Storage cleanup/rollback semantics; it was not added without a disposable Auth/Postgres/Storage runtime to test it. Creator list pagination is also absent beyond the existing 25-record response, so older records may not appear or be available for linked-draft recovery.
- The new recovery helper is unit-tested and the client compiles, but no browser DOM/interaction test was run for its restore/discard UI. Recovery is metadata-only and best-effort; this does not replace server-saved drafts or restore unuploaded media bytes.
- Creator profile settings remain partial: the existing account surface provides basic display-name and Auth email/password settings, but Creator Studio has no verified banner, creator photo, unique-username edit, bio-link labels/reordering, or per-post private/friends audience settings contract. Do not expose unsupported controls.
- No playlist schema or API exists in the current verified interface, and no isolated database service was available in this stage. No playlist behavior or migration was fabricated. Genuine analytics event/aggregation data is also absent; counts remain a bounded operational snapshot, not engagement analytics.
- Existing post metadata PATCH and moderation/publish paths are source-present and have local regression coverage, but this stage did not exercise the new recovery UI, Android device UX, deployed Edge route, shared Supabase, RLS, private Storage cleanup, real-world pagination, or Owner+AAL2 session. Earlier 34/34 candidate-local actual signed private-storage regular-post upload checks in the 2026-12-29 08:06 checkpoint remain local evidence for that earlier test path, not shared/deployed or native client evidence. Stories and Highlights remain incomplete and integration-unverified; no new Story claims are made.

#### Safeguards and next dependency

- Work remained inside `/home/ubuntu/faithscroll_reconciliation_candidate`. Both preserved original source trees were left untouched. Migrations 0004 and 0005 were not modified or applied in this checkpoint. No shared Supabase access/change, deployment, Sentry telemetry, paid service, public launch or real-user processing occurred. Legal hold remains active; official announcements remain disabled; candidate remains provisional/non-canonical and Phase B is not complete or production-ready.
- **Best next task:** establish/restore a disposable, zero-cost Supabase-compatible Auth/Postgres/Storage environment scoped only to this candidate, then verify list pagination and an owner/status-guarded draft deletion with private-object cleanup against synthetic accounts before exposing deletion or claiming Studio integration complete.


### Creator Studio pagination, guarded removal, and private Storage verification — 2026-12-30 08:03 UTC

#### Implemented and verified

- Preserved the existing Creator Studio architecture. Candidate Edge API supports keyset pagination for the authenticated creator list, guarded draft deletion, lifecycle/status checks, exact-state compare-and-set, and private-object cleanup. An uploading draft can be tombstoned only when owned, nonofficial and backed by asset metadata; cleanup is deferred while a signed-upload intent remains unexpired. Upload-intent issuance claims the uploading state and rechecks it before returning a signed URL.
- Ran the real candidate API against a disposable local Supabase-compatible stack (native Supabase CLI 3.8.0; stack ID `073c8f27002a7a2b2b7f73cd314d0b580646b8e15ec1496c7c60d9ba8dcb714e`; root `/home/ubuntu/faithscroll_reconciliation_candidate/.cache/supabase-isolated-test`). The scratch function copy was byte-identical to `backend/supabase/functions/api/content_api.ts`. Auth, REST, Storage, Functions, PostgreSQL and other endpoints were loopback-only; the stack was not linked to a hosted project.
- A clean local reset applied migrations 0001–0009 in order; the reset log ends with `Finished supabase db reset`. Read-only local migration listing returned matching versions 0001–0009 in the local files and database ledger. Candidate and scratch migration files matched byte-for-byte. This proves only execution in the disposable local database; migration 0004 provenance and all shared-project migration status remain unverified.
- The synthetic integration runner passed **20/20 checks**. It created two local synthetic Auth sessions and invite-gated test profiles; inserted 26 draft rows with a normalized timestamp tie; verified 25+1 keyset pages, cursor continuation, stable ID tie-break and uniqueness; confirmed cross-account list isolation, unauthenticated `401`, malformed cursor `400`, cross-account delete `404`, official-content delete `409`, and pending-review delete `409`.
- A live local signed-upload intent was deleted during upload. The API returned `202` and `cleanup=waiting_for_upload_expiry`; the upload-pending asset retained its future expiry and no object was created. The expiry was not rewritten and no record for an unexpired signed upload was deleted.
- A separate synthetic expired-upload metadata row with no live upload token was paired with a valid 68-byte one-pixel PNG (`image/png`) uploaded to the real local private Storage bucket. The object existed before deletion; another authenticated account’s direct read was denied (`400`); guarded owner deletion returned `200`, cleanup completed, the object was no longer retrievable, and metadata was marked `removed`. This verifies the local Edge-to-Storage cleanup path, not client-side uploads or deployed Storage behavior.
- Local legal health before and after returned `legal_status=hold` and Cameroon processing `blocked`; the local `media` bucket reported `public=false`.

#### Checks after the code changes

- `pnpm check`: passed, exit 0.
- `pnpm test`: passed — **20 files, 230 tests, 0 failures**; no skipped tests were reported.
- `pnpm build`: passed, exit 0. Existing warning remains for `/api/platform/config.js` being a classic script without `type="module"`; largest emitted client JavaScript chunk is **489.32 kB**.
- `pnpm --dir mobile_app exec tsc --noEmit`: passed, exit 0.
- Candidate-pinned Deno check, `.tools/deno-release/deno check backend/supabase/functions/api/content_api.ts`: passed, exit 0.
- `git diff --check`: passed, exit 0 before documentation updates; it was rerun after these documentation edits.

#### Teardown, limits, and disposition

- Only the intended disposable stack was stopped, using its full stack ID and scratch-project root. Stop returned exit 0; post-stop status reported zero endpoints; listeners were absent on `127.0.0.1` ports 20958, 23481, 20577, 27846, 20369, 29043, 27628, 26435, 31007 and 26329. The CLI stop preserves local stack data. The previously identified candidate-root duplicate stack (`86d1a69d9561b59f9ff74a60c2da43e2f8f648b4516ffeda9312830eaf6088ac`) was already stopped and had no endpoints; it was not otherwise changed.
- Synthetic upload-intent metadata and original expiry values were left intact. No signed token was printed or added to documentation. The candidate-local mode-600 environment file and private integration logs remain candidate-local; no credentials are reproduced here.
- These results do **not** verify a browser-rendered real-backend Creator Studio flow, Expo/native UI or upload runtime, shared/hosted Supabase, deployed Edge code, Owner+AAL2 session, media replacement, playlists, creator analytics, or profile settings. The whole Creator Studio feature remains **partially implemented**. Stories/Highlights remain incomplete; although migrations 0001–0009 replay locally, no Story-specific workflow was exercised in this stage.
- Migrations 0004 and 0005 were not edited. They were executed only as part of the disposable local migration chain; no shared migration was applied or queried. Legal hold remains active, official announcements disabled, all records synthetic/local, candidate provisional and non-canonical. No deployment, telemetry, paid service or real-user processing occurred.
- **Best next task at that earlier checkpoint:** run a focused browser interaction test of the Creator Studio list/delete UI against the disposable local API using synthetic accounts, then pursue the separately gated Story-specific database/API suite. Do not treat the current API/Storage integration as shared or production readiness.


### Creator Studio real-browser verification and Stories-suite readiness — 2026-12-30 08:24–08:28 UTC

#### Environment and scope

- Reused only the separate disposable native local stack `creator-studio-browser-20261230` (project ID `creator-studio-browser-test-20261230`; API loopback `127.0.0.1:25075`; PostgreSQL loopback `127.0.0.1:27579`). It was clean-reset with migrations 0001–0009 in order; the local ledger records all nine. The actual UI requests traversed the Vite same-origin proxy to local Auth, REST/PostgREST, Storage and the candidate Edge API. Browser API mocks: **0**. Synthetic `@example.invalid` accounts and records only.
- No shared Supabase or deployed endpoint was accessed. No live signed-upload intent was created. A single unpublished synthetic `is_official` post was used only as the deletion guard; no announcement or Story was created. No application source code was changed in this browser task; the adjusted harness and JSON results are under `.cache/verification/`.

#### Browser results

- **19/20 checks passed.** Real Chromium sign-in, profile/route access, API-backed Creator Studio listing, first page (25 rows), malformed cursor HTTP **400** with loaded rows retained, retry using the preserved cursor, unique appended rows, pagination loading state, and recovery after success all passed against the actual local API.
- Confirmation cancel kept the row and sent no DELETE. Accepted draft removal returned actual Edge HTTP **200**, displayed the removal notice, retained the expected soft-tombstone state (`removed`, “Removed · not visible”, cleanup-retry action), and removed the real private Storage object; post and asset metadata read back as `removed`. Removal is not hard erasure. Cross-account list isolation and delete denial passed (HTTP **404**); direct cross-account private-object access returned **400**. Pending-review and unpublished synthetic official-content deletion were rejected with HTTP **409** each.
- The sole failure: while the real initial `GET /content/mine` response was deliberately delayed, no visible initial Creator Studio loading status appeared. The pagination loading indicator did appear and the continuation button was disabled during that request. This is a UI limitation, not an API/mock substitution.
- Browser diagnostics: **0** external requests, **0** failed network requests, **0** uncaught page exceptions; three console error entries corresponded to the exercised HTTP **400/409** responses. Exact sanitized browser records are in `.cache/verification/creator-studio-real-browser-results.json`. Local legal status stayed `hold`, Cameroon processing stayed `blocked`, and the `media` bucket remained private.

#### Full local checks

- `pnpm check`: passed, exit 0.
- `pnpm test`: passed, **20 files / 230 tests**, 0 failures; no skipped tests reported.
- `pnpm build`: passed, exit 0; existing warning remains that `/api/platform/config.js` is a classic script without `type="module"`; largest emitted client chunk **489.32 kB**.
- `pnpm --dir mobile_app exec tsc --noEmit`: passed, exit 0.
- Candidate-pinned Deno check `./.tools/deno-release/deno check --lock=deno.lock --frozen backend/supabase/functions/api/index.ts`: passed, exit 0.
- `git diff --check`: passed after all report edits (exit 0).

#### Teardown and disposition

- Stopped only `creator-studio-browser-20261230`; stop command exit **0**. Post-stop checks found ports **25075** and **27579** not listening and no matching stack processes. The earlier stack and its signed-upload-intent metadata/expiry were not accessed or altered.
- **Stories/Highlights suite readiness:** ready to begin a separate synthetic integration suite because the disposable local Supabase-compatible runtime, Auth/Storage/API browser path, clean migration replay and teardown have been demonstrated. Readiness is infrastructure-only. No Story-specific upload, moderation, audience, expiry, Highlight or Owner workflow was tested here; Stories/Highlights remain incomplete and integration-unverified. Recreate the isolated stack, verify migration replay, and run those tests independently. Keep official announcements disabled and the legal hold active.
- Creator Studio remains **partially implemented**, with a specific missing initial-list loading indicator. Candidate remains provisional/non-canonical. No production-readiness claim; no deployment, shared-system changes, telemetry, paid service or real-user processing occurred.


### Creator Studio loading and Stories/Highlights integration — 2026-12-30 09:28–09:32 UTC

#### Implemented and verified

- Creator Studio now displays its initial loading indicator while the first content request is in flight. The existing Load more indicator and error, retry, empty, and success states remain. The real Chromium suite used the local API with a deliberately delayed initial response and passed **20/20 browser checks**. Browser API mocks: **0**; external requests: **0**.
- The browser suite exercised listing and pagination, malformed-cursor failure and retry, confirmation cancel, successful draft removal, private-object cleanup, cross-account denial, and official/pending-review deletion guards. No legal-control field changed; legal status remained `hold`.
- The latest browser artifact records one canceled `GET /functions/v1/api/v1/config` with `net::ERR_ABORTED`; another config GET completed with HTTP 200. The artifact does not identify why the canceled request occurred. Three console errors were the deliberate HTTP 400/409 negative-test responses. Uncaught page errors: **0**.
- Candidate migration `0009_stories_workflow_completion.sql` now adds `public` `SECURITY DEFINER` wrappers for both private Highlight reorder routines. The wrappers delegate validation to the existing private functions and grant `EXECUTE` only to `service_role`. Local privilege checks returned `anon=false`, `authenticated=false`, `service_role=true` for both. A cross-account reorder returned 404 and left the persisted order unchanged. Current migration 0009 SHA-256: `0c0fcd5f224b62aa25fe476949198e6cc39abb925ab6af3bc4900cf1fb8219cf`. This supersedes the earlier pre-fix 0009 hash recorded in prior checkpoints.
- The expanded real local Stories suite `.cache/verification/stories_real_local_expanded.py` passed **71/71 assertions** after a clean replay of migrations 0001–0009. Its exact output is `.cache/verification/stories-real-expanded-results-3.txt`; the reset log is `.cache/verification/stories-real-integration-db-reset-3.log`. It used actual local Supabase Auth, signed AAL2 TOTP, PostgreSQL, private Storage and the candidate Edge API; all identities and bytes were synthetic. The suite verified Story/multi-slide creation, slide edit/delete, signed PNG upload, full-byte validation/completion, cancellation with Storage object removal, retry with a new asset, moderation approval/rejection and audit, public/private/follower/friends audiences, accepted-follower access, block precedence, expiry, Highlight create/list/add/remove/edit/order, actual signed media retrieval, direct Storage denial, cross-account denial, and Owner queue permissions.
- Owner queue results reported `legal_status=hold` and `publication_allowed=false`. Official Story creation and approval were denied; no official Story was published and no legal-control value changed. The Stories flag was enabled only in this disposable test database; a clean migration replay still seeds it disabled.

#### Migration replay and exact checksums

A clean reset of only `creator-studio-browser-20261230` applied all nine candidate migrations in dependency order. The test confirmed a nine-entry local migration ledger and byte-identical scratch copies.

| Migration | SHA-256 | Local replay |
|---|---|---|
| 0001 `0001_foundation_identity_audit.sql` | `f3404a06e2797fe3cac90f34b0740132168de0ea3a4a6c5395e51f7ae561f73f` | Passed |
| 0002 `0002_governance_legal_hold.sql` | `57a096037eb931bde5166f558e2c041d93330279bcdf516417c849ea5c253f4f` | Passed |
| 0003 `0003_api_rpcs_storage.sql` | `abc898fe8fb74e23d89cacb394adc74758bd23b0e9ea1438292ddcc4b9c38d09` | Passed |
| 0004 `0004_security_linter_fixes.sql` | `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c` | Passed locally; provenance and shared application remain unverified |
| 0005 `0005_content_feed_media.sql` | `04e0083780c768b2b70ee16357f20d9e07ca4c10d665b0168356e29772b4d7eb` | Passed locally; shared application remains unknown |
| 0006 `0006_owner_aal2_and_authorisation_fixes.sql` | `112082dc6e1b4c8dc7706cfdf1738653a6a315f8588afb285fd1fe795bde13fc` | Passed |
| 0007 `0007_profile_privacy_relationships.sql` | `d17a5b9749937aa9b309605ecd61710d5c9d2398bf80778e6339e847565d35a8` | Passed |
| 0008 `0008_stories_highlights.sql` | `09d189b6260c6309bbc7ff474261ed21e150f52f4761064e0a610bb06126020a` | Passed |
| 0009 `0009_stories_workflow_completion.sql` | `0c0fcd5f224b62aa25fe476949198e6cc39abb925ab6af3bc4900cf1fb8219cf` | Passed |

#### Final local checks

- `pnpm check`: passed.
- `pnpm test`: passed, **20 files / 230 tests**; no skipped tests were reported.
- `pnpm build`: passed. The existing `/api/platform/config.js` classic-script warning remains; largest emitted client chunk: **489.32 kB**.
- `pnpm --dir mobile_app exec tsc --noEmit`: passed.
- Candidate-pinned Deno 2.9.10: `./.tools/deno-release/deno check --cached-only backend/supabase/functions/api/index.ts` passed without installing dependencies.
- `git diff --check`: passed after the report edits (exit 0).

#### Teardown and remaining blockers

- Only stack `creator-studio-browser-20261230` was stopped; the stop command returned exit 0. CLI status reported all ten services unavailable and zero active endpoints. Ports 25075 (API) and 27579 (PostgreSQL) had no listeners. The earlier stopped stack and its unexpired upload-intent metadata were not accessed or changed. Credential-bearing CLI status output was discarded; only a sanitized endpoint-free teardown summary is retained under `.cache/verification/`.
- Stories/Highlights remains **partially implemented**. This suite used text slides and actual PNG media; real video/audio Story upload and playback, rendered Stories browser interaction, and Android playback were not exercised. Expired feed Stories were hidden; an expired Story retained in a Highlight remained accessible through authorized Highlight signing. Signed-URL expiry/revocation semantics and all shared/deployed behavior remain unverified.
- Creator Studio and Stories/Highlights are verified only against the disposable local stack. The candidate remains provisional. Legal hold stays active, official announcements remain disabled, and no production-readiness claim is made. No shared Supabase access, deployment, telemetry, paid service or real-user data processing occurred.


### Playlists — candidate implementation and isolated browser/API verification — 2026-12-31

#### Implemented and reviewed

- Candidate migration `0010_playlists.sql` adds `playlists`, `playlist_access` and ordered `playlist_items`; RLS is enabled and direct `anon`/`authenticated` access is revoked. Service-role RPCs serialize create and ordered-item changes and enforce owner, item-count and playlist-count limits. Missing source posts retain an unavailable slot rather than leaking content.
- The Edge API now implements create/list/detail/update/soft-delete, eligible video and cover selection, append/remove/reorder and playback responses. It rechecks active synthetic profile, playlist visibility, current profile/relationship/block/mute state, source-post audience/status/moderation and ready media before returning item details or short-lived signed media.
- Web and Expo playlist experiences are mounted for active test profiles. Chromium verified the web create/edit/delete, gallery/video-poster cover choice, adding/removing/reordering, and signed video playback through `ended`. Expo code typechecks, but native device playback/runtime has not been exercised.
- The independent read-only review identified two concrete issues before completion: Edge CORS omitted `PUT`, and Edge item rows were typed too broadly for the position sanitizer. The CORS allowlist and verifier preflight coverage were corrected; playlist details now use the shared `PlaylistItem` type. The post-fix Edge type-check and integration verifier passed.

#### Verification and safeguards

- The isolated Chromium/API verifier passed **all 13 reported checks**. It covered loopback-only `PUT` preflight, direct-client denial for all three playlist tables, API response shape, signed MP4 completion playback, private media and TTL, item-level privacy/position sanitization, mutual-friend access, live revocation after relationship/profile privacy changes, removed-source treatment, cross-account mutation denial and delete/list refresh behavior.
- Browser diagnostics: **0 non-loopback requests**; **4** debug-collector requests were blocked. Cleanup audited zero remaining synthetic Auth users, profiles, invites, playlists, posts or staging media objects. The `playlists` flag was restored to disabled; `legal_status=hold` and `publication_allowed=false` remained unchanged.
- Current checks passed: `pnpm test` (**22 files / 249 tests**), root `pnpm check`, Expo `tsc --noEmit`, production `pnpm build` (existing `/api/platform/config.js` classic-script warning; largest client chunk **491.68 kB**), Supabase config validation, verifier `node --check`, frozen cached-only Deno 2.9.10 Edge check with the API `deno.json`/`deno.lock`, and `git diff --check` after all edits.
- No shared Supabase, hosted endpoint, real-user data, deployment, telemetry or paid service was used. The candidate remains provisional and legal hold remains active.

#### Remaining limits and next V5 priority

- Playlist deletion is reversible soft deletion. No playlist-specific retention or purge schedule is defined; no period has been invented and no automatic hard purge is implemented. Native Expo runtime, shared/deployed behavior and signed-URL revocation before bearer-link expiry remain unverified.
- After this playlist stage is committed and pushed, continue with privacy-aware unified search under recommended priority 5 and V5 §8.2. Search must cover users, videos, audio/sounds, hashtags and topics with permission-aware results/previews, useful filters and empty states, and must not expose individual search histories. This is candidate development only; legal hold and the publication block remain unchanged.


### Privacy-aware unified search — implementation and isolated verification — 2027-01-01

#### Delivered in the provisional candidate

- Added candidate-only migration `0011_unified_search.sql` for search topics, derived hashtag/topic tags, bounded text indexes and a service-role-only `svc_search_v1` RPC. Derived tags are retained only for active synthetic accounts’ public, approved, published, non-official video/audio with ready primary-media metadata; edits refresh tags and removed/non-searchable content loses its tags. Direct client access to the search-tag table is revoked. Query history is not stored, and the `search` flag defaults off.
- Added authenticated `POST /v1/search` with a streaming 4 KiB request cap, NFKC/lowercase normalization, 2–80 character query bounds, exact type validation, a 30-per-minute authenticated-account rate limit whose key is hashed before storage, active synthetic-profile and feature-flag gates, no URL query parameters, and strict result-field allowlisting. The endpoint returns no media URLs or preview fields.
- Added the web search route and interface, Android search client/interface, and Creator Studio topic entry/persistence/update/recovery for web and Expo. Older web recovery snapshots without topics migrate to an empty list. Friends-audience results remain excluded until the existing read/signing APIs can apply matching friends-content visibility consistently; this is a safe sequencing boundary, not removal of the planned feature.
- Following independent review of viewer isolation, both clients now clear viewer-scoped query/results/errors on account changes, abort pending requests where supported, and ignore responses/errors from older viewer epochs. The Expo client forwards an optional `AbortSignal`; cancellation-safe and allowlisting tests were added.

#### Verification performed

- The isolated native Supabase stack reported migrations **0001–0011** applied. The rollback-safe synthetic SQL verifier returned `DO`. It asserted service-role-only grants/RPC access, absent search-history storage, default-off flag and legal hold, invite-backed test profiles, private-profile/unfollow/live-privacy revocation, block/mute suppression, public-versus-friends audience, moderation/official/inactive-profile and media-readiness gates, response-field minimization, exact-username ranking, tag/topic edit refresh, removed-post tag cleanup, fixture cleanup and flag restoration.
- The Chromium verifier ran inside the loopback-only namespace with no default route. It performed actual local Auth sign-in and real local Edge/PostgreSQL search requests. **10 PASS checks** covered the search route, a simulated 503 followed by a real successful retry, video/user/hashtag/topic results, exact username, clear control, response allowlist, no media previews, no query in the URL or browser storage, and an in-place account switch while the prior viewer's response was deliberately delayed. The old query/results stayed cleared and the stale response did not return. No non-loopback request was attempted. Cleanup removed both synthetic accounts, invites, the post and derived tags; `search=false` and `legal_status=hold` were verified.
- The full Vitest suite passed **24 files / 274 tests**. Root `pnpm check`, Expo `tsc --noEmit`, web production build, Supabase config validation, browser-verifier syntax check and `git diff --check` passed. The build retained the existing `/api/platform/config.js` classic-script warning; the largest client chunk was 491.91 kB. Deno was not on `PATH` in this resumed environment, so an Edge Deno type-check was not rerun for this stage; an earlier dated checkpoint records a separate cached Deno check.

#### Safeguards and remaining limits

No shared Supabase project, real-user information, external browser, deployment, telemetry, paid service or public publication was used. Legal hold and the provisional-candidate status remain active. The SQL test used synthetic ready-media metadata; the search browser test did not upload or play media. Native Android runtime and audio result integration were not tested. Friends-audience search, representative-scale query plans, shared/deployed behavior and V5-wide completion remain open. Tag substring and username-prefix index use has not been validated at scale. Viewer-epoch client guards now suppress the tested stale response after account change, but cannot retract data already delivered to an arbitrary client; broader signed URLs remain bearer links until expiry and stale Storage objects can outlive metadata. These are documented limits, not production-readiness claims.

#### Next V5 priority

After this stage is committed and pushed, continue with **comments and interactions** (V5 comments/reactions scope): inspect the existing comment flag and account/privacy/moderation contracts, then build the missing data model, server-authoritative routes, web and Android interactions, moderation/report/block behavior, and privacy-aware tests in the same disposable environment. Preserve legal hold and the rule against unnecessary feature abandonment; do not deploy or process real-user content.


### Comments and interactions implementation checkpoint — 2027-01-02

#### Implemented in the provisional candidate

- Added `backend/supabase/migrations/0012_comments_interactions.sql` with service-role-only comments, post reactions, and append-only comment audit events. The migration leaves the global `comments` feature flag false and does not change `launch_control.legal_status`.
- Added `backend/supabase/functions/api/comments_api.ts` and wired it through the candidate Edge router. User routes require an authenticated active synthetic test account, user-scoped rate limits, a currently visible published/approved synthetic post, and current profile/block/mute visibility. Friends-audience posts require mutual accepted follows. Comments also require both the global feature flag and the post's current `comments_enabled` value.
- The API supports text comments up to 500 characters, direct replies to approved top-level comments, idempotency keys with conflicting-payload rejection, pending-review status, own-comment tombstones, one like or amen reaction per account/post, one creator pin per post, and Owner+AAL2 review queue/approve/reject/remove routes. Pin and moderation audit rows contain actor, target, action, request ID and server timestamp; they omit comment text.
- Added web and Expo feed controls for like/amen, paginated comments, direct replies, truthful pending-review feedback, own-comment deletion, and creator pin/unpin. Both client implementations guard responses by post and current viewer session. Expo generates a UUID-shaped fallback idempotency key when native `crypto.randomUUID()` is unavailable.
- Added a rollback-safe SQL verifier at `backend/supabase/tests/comments_interactions.integration.sql`. It checks RLS, direct client denial, service-role grants, table constraints, the one-pin index, the reaction primary key, flag restoration, and unchanged legal hold.

#### Verification performed

- Focused API tests: `pnpm exec vitest run server/comments_api.test.ts` passed — **1 file, 12 tests, 0 failures**.
- Full suite: `pnpm test` passed — **25 files, 286 tests, 0 failures**.
- Root `pnpm check` passed. Expo `pnpm --dir mobile_app exec tsc --noEmit` passed.
- Production `pnpm build` passed. Existing `/api/platform/config.js` classic-script warning remains; largest client chunk was **491.91 kB**. Prettier checks for both new interaction components and `git diff --check` passed.
- The bundled Supabase CLI reports Docker unavailable. Docker, Podman, `psql`, and a pinned Deno binary are unavailable in this environment. Therefore migration 0012, the SQL verifier, and the Edge runtime type check were not run. No rendered browser or Android-device test was run.

#### Remaining V5 work and safeguards

- This is a partial implementation. Comment reports, appeals, blocked-word/spam/offensive filters, richer moderation notices, creator-first conversation ranking, verified-comment elevation, GIF/sticker replies, and creator video replies remain unimplemented. The Owner review API has no Owner dashboard UI. Creator pin and moderation audit writes are sequential, not proven atomic under database failure or concurrency.
- No shared Supabase project was accessed or changed. No deployment, telemetry, paid service, public launch, or real-user data processing occurred. Legal hold remains active, the candidate remains provisional, and no legal approval or production readiness is claimed.
