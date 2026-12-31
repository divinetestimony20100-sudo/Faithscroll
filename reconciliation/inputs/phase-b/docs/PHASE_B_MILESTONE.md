# FaithScroll Phase B milestone — 2026-12-28

## Executive status

Phase B remains in staging under the Phase A legal hold. This checkpoint advances the shared web and Expo authentication foundations and verifies database security findings. It is **not** an end-to-end completion of registration, authentication, profiles, media or the platform's Phase B exit gate. No public launch, production API deployment, Google provider change, Supabase redirect change, APK build, real-person data processing or paid-service activation occurred in this checkpoint.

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
