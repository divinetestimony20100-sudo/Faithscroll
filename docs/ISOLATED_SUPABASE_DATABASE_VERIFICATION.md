# FaithScroll isolated Supabase database verification

**Date:** 2026-12-30 UTC  
**Scope:** Candidate-only local migration replay and synthetic security, Creator Studio, and Stories/Highlights checks  
**Candidate:** `/home/ubuntu/faithscroll_reconciliation_candidate`  
**Status:** The historical 0001–0005 baseline recorded 33 passes, 1 failure, and 2 observations; candidate-only remediation 0006 resolved its two primary findings locally. The latest local replay applied migrations 0001–0009, and the Stories/Highlights suite passed 71/71 local Auth/PostgreSQL/Storage/Edge assertions. Creator Studio’s real Chromium suite passed 20/20 with the initial-loading delay check. The candidate remains provisional; shared/deployed behavior is unverified.

## Baseline results before migration 0006

A genuine isolated Supabase-compatible database environment was available and used. Supabase CLI 3.8.0 was installed under the candidate’s `.tools/`; its experimental native runtime provided PostgreSQL and Supabase services without Docker or Podman. No project was linked. The stack was named `candidate-db-verification`, its API, PostgreSQL, and Mailpit listeners were verified on loopback addresses only, and all CLI cache/state stayed under the candidate. The test database ran PostgreSQL 17.12.

A clean local `supabase db reset --no-seed` completed successfully and applied candidate migrations 0001, 0002, 0003, 0004, and 0005 in order. The local migration ledger contained versions `0001` through `0005`. This is genuine execution of the migration sequence against an isolated local Supabase stack. It establishes neither the sequence nor any migration’s application on the Paris/shared project.

The synthetic test runner recorded **33 passed checks, 1 failed check, and 2 security observations**. The failed check is substantive: an Owner+AAL2 call to `owner_record_launch_control` returns HTTP 400 because PostgreSQL cannot resolve a `COALESCE` between `text` and the `authorisation_state` enum in migration 0003. The legal hold remained `hold`; no migration was edited to conceal or work around the failure. A second security finding is that a directly authenticated AAL1 Owner can read `audit_logs` through the SQL RLS policy, which checks Owner/Admin role but not AAL2. The local `media` bucket is private and has zero `storage.objects` policies; direct authenticated upload/read was denied, while service-role upload and short-lived signed-URL retrieval succeeded.

The named stack was stopped after testing; Postgres, API, and Mailpit listeners were verified gone. The mode-600 local connection file was deleted. Candidate-local logs and synthetic test results remain under `.cache/verification/` for audit. The stopped scratch stack data is retained locally; it is not a shared service.

## Environment and isolation

Before setup, the host had no Supabase CLI, Docker/Podman, or host PostgreSQL client/server/init tools. The host was Ubuntu 24.04.5 ARM64 with glibc 2.39 and `tar`, meeting Supabase’s documented experimental native-runtime prerequisites. The free CLI was installed only under the candidate. Its native runtime downloaded and ran the stack as local processes; the CLI’s telemetry/update checks were disabled, and `SUPABASE_HOME` was redirected to candidate-local state.

The scratch project lives at `.cache/supabase-isolated-test/`; its project configuration, migration copies, stack cache, logs, and test artifacts are candidate-local. It had no linked-project reference. The database URL and API URL were checked to be `127.0.0.1` before test execution. The local Auth confirmation setting was disabled, and TOTP enrollment/verification was enabled only in the scratch `config.jsonc` to exercise AAL2; neither setting was applied to shared Supabase or the original source trees.

Synthetic identities used generic `@example.invalid` email addresses and non-religious test labels. Auth requests went only to the local loopback API. Application profiles and test governance rows were seeded directly into the disposable local database. No real mailbox, real person, shared project, Sentry endpoint, paid service, or external data processor was used.

## Migration replay and integrity

The final clean reset log records each migration applying in order and ends with `Finished supabase db reset`. The local ledger query returned exactly:

| Order | Migration | SHA-256 | Local replay |
| --- | --- | --- | --- |
| 0001 | `0001_foundation_identity_audit.sql` | `f3404a06e2797fe3cac90f34b0740132168de0ea3a4a6c5395e51f7ae561f73f` | Passed |
| 0002 | `0002_governance_legal_hold.sql` | `57a096037eb931bde5166f558e2c041d93330279bcdf516417c849ea5c253f4f` | Passed |
| 0003 | `0003_api_rpcs_storage.sql` | `abc898fe8fb74e23d89cacb394adc74758bd23b0e9ea1438292ddcc4b9c38d09` | Passed; later runtime RPC failure noted below |
| 0004 | `0004_security_linter_fixes.sql` | `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c` | Passed locally; origin and remote application remain unverified |
| 0005 | `0005_content_feed_media.sql` | `04e0083780c768b2b70ee16357f20d9e07ca4c10d665b0168356e29772b4d7eb` | Passed locally; remote application remains unknown |

All five candidate files matched `reconciliation/source_manifest.json` after the test run. The candidate’s 0004 file and preserved Phase A snapshot copy both retain SHA-256 `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c`. The snapshot path is `reconciliation/inputs/phase-a/backend/supabase/migrations/0004_security_linter_fixes.sql`; the candidate path is `backend/supabase/migrations/0004_security_linter_fixes.sql`.

The available candidate-local records describe 0004 as recovered from a Phase A working tree. It is untracked and absent from the available Git path history; no original author/commit or historical application evidence was established. Its provenance and application to any shared Supabase project therefore remain **unverified**. Successful application to this disposable local database proves only that this copy executed in the local 0001–0005 chain.

## Synthetic security test results

The full sanitized runner output is preserved at `.cache/verification/security-test-results.txt`. Results below describe only the current candidate migrations running in the disposable local stack.

| Area | Result | What actually ran |
| --- | --- | --- |
| Local Auth | **Pass** | Three synthetic users completed local Auth signup and password sign-in; ordinary sessions carried AAL1. Email confirmation was disabled in scratch configuration. |
| Legal hold and invite trigger | **Pass** | An invited synthetic test profile was accepted; a test profile without a recent invite was rejected; a `member` profile was rejected while legal status was `hold`. A direct attempt to change legal status to `approved` without a recorded review was rejected, and status remained `hold`. |
| Profile RLS and grants | **Pass** | A user could select and update their own profile’s allowed display-name field; cross-user selection returned no rows and cross-user update changed no rows. Client mutation of `account_kind` was forbidden. Anon profile enumeration was denied. |
| Content-table boundary | **Pass** | An authenticated user was denied direct access to `content_posts`, which is intended to be service-role controlled. This did not test all content tables or the Edge API’s authorization path. |
| RPC grants | **Pass** | Anon execution of `api_health` was denied and `service_role` execution returned the legal status `hold`. Authenticated execution of `svc_consume_rate_limit` was denied and service-role execution succeeded. |
| MFA and Owner bootstrap | **Pass** | A real local TOTP enrollment/challenge/verification produced an AAL2 session. The AAL1 Owner bootstrap attempt was rejected without consuming its token; the same synthetic bootstrap token succeeded with AAL2. Non-Owner and Owner+AAL1 launch-control RPC requests were denied. |
| Owner launch-control AAL2 path | **Fail** | The Owner+AAL2 call reached SQL but returned HTTP 400: `COALESCE types text and authorisation_state cannot be matched`. The relevant function in migration 0003 uses text RPC arguments with enum columns in `COALESCE` expressions. The call did not change legal status; it remained `hold`. This failure was not patched. |
| Audit-log RLS | **Security finding** | Direct `audit_logs` selection by the synthetic Owner’s AAL1 session succeeded. The policy in 0004 checks Owner/Admin role but does not require AAL2. A non-Owner received no rows; an authenticated Owner could not mutate the append-only row. The AAL1 read is a confirmed local policy behavior and should be resolved through a reviewed migration before Owner security is accepted. |
| Private Storage | **Observed and exercised** | The `media` bucket exists with `public=false`; `storage.objects` has zero policies. Direct authenticated upload and download were denied. Service-role upload succeeded; service-role signed-URL creation succeeded; the short-lived signed URL retrieved the synthetic object without a bearer token. This tests the Storage service boundary, not whether an Edge/API signing route correctly authorizes each requester. |

These are 33 successful assertions, one failed assertion, and two recorded observations (the AAL1 audit read and zero `storage.objects` policies). The absence of Storage object policies is currently fail-closed for direct client access; signed-URL issuance must therefore remain behind correctly authorized server code.

## What remains unverified

The tests did **not** exercise the FaithScroll registration Edge/API contract, invite consumption through that handler, email verification/confirmation, password recovery/reset, Google OAuth, redirect allow-lists, or real email delivery. Local email confirmation was deliberately disabled and no test email was sent. Direct Auth API signup plus database seeding is not equivalent to testing the registration business flow.

No shared/Paris Supabase API, project settings, remote migration ledger, schema, RLS, Storage, Auth, Edge Function, or project data was queried. No migration was applied outside the local scratch database. The test suite did not establish deployed API behavior, feed pagination against content rows, social/privacy relationship policies, every table grant, signed-URL authorization at the Edge API, object expiry/revocation, upload completion, media processing, or production readiness. AAL2 launch-control functionality remains blocked by the SQL runtime failure; direct audit access is a separate policy concern.

The 0004 recovery/application history remains unresolved, and this local replay does not resolve whether 0004’s bytes were ever deployed. Migration 0005 is now verified as executable in this disposable environment, but remains unapplied to any shared project. Neither local source tree is thereby designated canonical.

## Teardown, source preservation, and next steps

The named native stack was stopped; the recorded Postgres/API/Mailpit ports no longer had listeners. The temporary local connection file `.cache/verification/supabase-local.env` was removed after testing. All identities and content used by the suite were synthetic and local.

The baseline’s two security findings now pass in the candidate-only 0001–0006 replay. Keep 0006 provisional and do not apply it to shared Supabase without separate review and authorization. Keep 0004’s provenance and shared application status qualified. Maintain the legal hold, staging-only synthetic-data boundary, no-deployment restriction, and no-paid-spend requirement.

## Supabase documentation consulted

- [Local development](https://supabase.com/docs/guides/local-development)
- [Docker and native runtimes](https://supabase.com/docs/guides/local-development/docker-and-native-runtimes)
- [Database migrations](https://supabase.com/docs/guides/local-development/database-migrations)
- [CLI configuration](https://supabase.com/docs/guides/local-development/cli/config)
- [Running multiple local projects](https://supabase.com/docs/guides/local-development/running-multiple-local-projects)

## Security remediation verification update — 2026-12-28 23:27 UTC

### Before and after

| Checkpoint | Migrations replayed | Synthetic database suite | Main result |
| --- | --- | --- | --- |
| Baseline | 0001–0005 | 33 passed, 1 failed, 2 observations | Owner+AAL2 launch-control RPC failed with a `text`/`authorisation_state` `COALESCE` mismatch. AAL1 Owner direct audit-log reads succeeded. `storage.objects` had zero policies. |
| Remediation | 0001–0006 | 38 passed, 0 failed, 1 observation | The RPC and audit findings were not reproduced. The zero-policy Storage observation remains; direct authenticated object access is denied. |

A clean candidate-local `db reset --no-seed` applied all six migrations in order. The local ledger contains versions `0001` through `0006`. Candidate migrations 0001–0005 still match their prior SHA-256 values and their scratch copies. Migration 0006 is `0006_owner_aal2_and_authorisation_fixes.sql`, SHA-256 `112082dc6e1b4c8dc7706cfdf1738653a6a315f8588afb285fd1fe795bde13fc`, 3,953 bytes. The source manifest now includes this candidate-only migration. The original migrations 0001–0005 were not edited.

### Database security results

- A verified local TOTP session reached AAL2. Non-Owner and Owner+AAL1 launch-control calls were denied. The Owner+AAL2 RPC succeeded with valid `blocked` and `pending` authorisation-state arguments. It also succeeded when those optional enum arguments were omitted. Both calls left `legal_status` at `hold`.
- An AAL1 Owner’s direct `audit_logs` query returned no rows. An AAL2 Owner could read the synthetic audit probe. A non-Owner received no rows, and authenticated audit-row mutation remained denied.
- An AAL2 request to approve without the required legal-review fields was denied with `legal_review_details_required`. A direct database update to `legal_status='approved'` without a recorded review was denied with `legal_review_required`. The final local launch-control values remained `hold | blocked | pending | false | false` for legal status, Cameroon processing, transfer authorisation, DPIA, and processing-register completion.
- The private `media` bucket remained `public=false`. Direct authenticated Storage upload and download were denied. `storage.objects` still has zero policies, recorded as the sole observation. Service-role upload and signed retrieval of a synthetic object continued to work.

### Signed-URL application regressions

Added `server/content_api_signed_url.test.ts` with eight isolated tests. They verify that cross-owner upload, non-test account upload, and an official-content upload without Owner+AAL2 do not reach the signed-upload URL creator. An authorized test-account upload inserts asset metadata before signing. Read signing is denied for private content and unready assets, allowed for public approved ready content, and the Home feed filters pending, private, and inactive-author rows before signing. **All 8 tests passed.** These are handler tests with mocked Supabase and Storage dependencies; they do not exercise the deployed Edge Function or actual signed-URL delivery.

The full repository checks after the regression additions were: `pnpm check` passed; `pnpm test` passed with **12 files and 158 tests, 0 failures, 0 skipped**; `pnpm build` passed. The existing Vite warning remains for `/api/platform/config.js` without `type="module"`. The largest client bundle was 495.27 kB; no oversized-chunk warning appeared.

### Isolation, remaining concerns, and status

The candidate-only native Supabase stack was stopped after verification. Its temporary mode-600 connection file was removed, and its API, database, Studio, and auxiliary endpoints had no remaining listeners. All identities and content used by the suite were synthetic and local.

Migration 0006 remains a provisional candidate migration. It has not been applied to shared/Paris Supabase, deployed, or reviewed as a canonical migration. Migration 0004’s provenance and any shared-project application remain unverified. No shared database state or deployed handler was inspected.

The zero-policy Storage configuration is fail-closed for direct browser access. A signed URL is a bearer credential until expiry, so the authorization-before-signing checks must remain correct. The new handler tests verify control flow only; real function deployment, authenticated RLS/Storage behavior at the Edge boundary, signed URL scope and expiry, and browser upload/read integration remain unverified. The local Storage service test proves service-role signing and private-object retrieval, not per-request application authorization.

The legal hold remains active. No shared Supabase access or change, deployment, public launch, Sentry telemetry, paid service, or real-user data processing occurred. The candidate remains provisional; Phase B is not complete or production-ready.

## Creator Studio pagination and guarded Storage cleanup — 2026-12-30

### Disposable environment and migration replay

The candidate-bundled Supabase CLI 3.8.0 native runtime was used from the candidate scratch project only; the project had no hosted link. The exact stack was `073c8f27002a7a2b2b7f73cd314d0b580646b8e15ec1496c7c60d9ba8dcb714e`, with project root `/home/ubuntu/faithscroll_reconciliation_candidate/.cache/supabase-isolated-test`. Database/API/Auth/REST/Storage/Functions/Studio/Mail and auxiliary endpoints were loopback-only. Local Auth, REST, Storage and Functions were exercised; no shared Supabase project, production credential or real-user data was used.

`.cache/verification/creator-studio-db-reset.log` records a clean local reset that applied migrations 0001–0009 in order and ended with `Finished supabase db reset`. A read-only `supabase migration list` then returned each version 0001–0009 in both the local migration files and local database ledger. Candidate migration files matched their scratch copies byte-for-byte. This is local SQL replay evidence only; it says nothing about any shared migration ledger or deployed schema.

| Version | Candidate migration | SHA-256 | Local reset |
|---|---|---|---|
| 0001 | `0001_foundation_identity_audit.sql` | `f3404a06e2797fe3cac90f34b0740132168de0ea3a4a6c5395e51f7ae561f73f` | Passed |
| 0002 | `0002_governance_legal_hold.sql` | `57a096037eb931bde5166f558e2c041d93330279bcdf516417c849ea5c253f4f` | Passed |
| 0003 | `0003_api_rpcs_storage.sql` | `abc898fe8fb74e23d89cacb394adc74758bd23b0e9ea1438292ddcc4b9c38d09` | Passed |
| 0004 | `0004_security_linter_fixes.sql` | `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c` | Passed locally; provenance and shared application remain unverified |
| 0005 | `0005_content_feed_media.sql` | `04e0083780c768b2b70ee16357f20d9e07ca4c10d665b0168356e29772b4d7eb` | Passed locally; shared application remains unknown |
| 0006 | `0006_owner_aal2_and_authorisation_fixes.sql` | `112082dc6e1b4c8dc7706cfdf1738653a6a315f8588afb285fd1fe795bde13fc` | Passed |
| 0007 | `0007_profile_privacy_relationships.sql` | `d17a5b9749937aa9b309605ecd61710d5c9d2398bf80778e6339e847565d35a8` | Passed |
| 0008 | `0008_stories_highlights.sql` | `09d189b6260c6309bbc7ff474261ed21e150f52f4761064e0a610bb06126020a` | Passed |
| 0009 | `0009_stories_workflow_completion.sql` | `0c0fcd5f224b62aa25fe476949198e6cc39abb925ab6af3bc4900cf1fb8219cf` | Passed |

### Real local Creator Studio integration

The isolated runner `.cache/verification/creator_studio_live_integration.py` passed **20/20 checks** against the loopback API, local Auth, PostgreSQL and real private Storage. It created two synthetic local Auth sessions and invite-gated test profiles (generic `@example.invalid` identities; no email was sent). The local Edge Function copy was byte-identical to candidate `backend/supabase/functions/api/content_api.ts`.

The runner seeded 26 drafts and normalized an `updated_at` tie. Real API keyset pagination returned 25 records then 1, with cursor continuation, unique IDs and stable ID tie-break ordering. Cross-account listing returned no rows; unauthenticated listing returned `401`; malformed cursor returned `400`; cross-account deletion returned `404`; official-content and pending-review deletion each returned `409`.

For an owned uploading draft with an unexpired local signed-upload intent, deletion returned `202` with `cleanup=waiting_for_upload_expiry`. The metadata still showed the original future expiry; the expiry was not changed and the record was not deleted. No object was created through that active intent. Separate synthetic expired-upload metadata was inserted without issuing a signed token. A valid 68-byte one-pixel PNG (`image/png`) was uploaded to the private local `media` bucket. Another authenticated account’s direct read was denied (`400`). The authorized draft deletion returned `200`, Storage cleanup completed, the object was no longer retrievable, and the asset metadata read back as `removed`.

Local health before and after the run returned `legal_status=hold` and Cameroon processing `blocked`. The local media bucket reported `public=false`. This is genuine disposable local API/Auth/Storage integration; it is not a browser-rendered UI test, native client test, hosted integration or production verification. The real object-cleanup case used the local service role to seed the object and the candidate Edge API path to delete it; it does not establish client-side signed-upload delivery or all Storage/RLS policies.

### Full candidate checks after code changes

- `pnpm check`: passed (exit 0).
- `pnpm test`: **20 files, 230 tests passed, 0 failed**; no skipped tests reported.
- `pnpm build`: passed (exit 0). The existing `/api/platform/config.js` classic-script warning remains; largest emitted client JavaScript chunk is 489.32 kB.
- `pnpm --dir mobile_app exec tsc --noEmit`: passed (exit 0).
- `.tools/deno-release/deno check backend/supabase/functions/api/content_api.ts`: passed (exit 0).
- `git diff --check`: passed after code changes and rerun after the documentation edits.

### Exact teardown and retained data

Only the intended stack above was stopped. `.cache/verification/creator-studio-stack-stop.log` records `Stack 073c8f27002a7a2b2b7f73cd314d0b580646b8e15ec1496c7c60d9ba8dcb714e stopped.` and exit code 0. A subsequent status read matched the same stack ID and reported zero endpoints. `ss` found no listeners on its recorded loopback ports: PostgreSQL `20958`; analytics `23481`; pgmeta `20577`; API/REST/Auth/Storage/Functions `27846`; realtime RPC `20369`; Functions inspector `29043`; Studio `27628`; Mailpit HTTP `26435`, SMTP `31007`, and POP3 `26329`. The CLI stop preserves stack data. The previously identified accidental candidate-root duplicate, stack ID `86d1a69d9561b59f9ff74a60c2da43e2f8f648b4516ffeda9312830eaf6088ac`, was already stopped and its status contained no endpoints; it was not otherwise modified.

The mode-600 local environment file and private logs/results remain under the candidate. No signed token or secret is reproduced here. Synthetic upload-intent rows and their original expiry values remain in preserved local stack data; none was manually expired or deleted. Migrations 0004 and 0005 were not edited. They were applied only in this disposable local reset; no shared migration was applied or queried. Legal hold and official-announcement restrictions remain active; candidate remains provisional, non-canonical and not production-ready.

### Remaining limitations

Creator Studio remains partially implemented. At this report's earlier API-only checkpoint, no browser interaction had yet been tested; see the subsequent browser checkpoint below. Shared/deployed Edge, Auth, database and Storage state remains unverified. Expo/Android native picker or upload runtime, authorized Owner+AAL2 session, media replacement, playlist, genuine analytics and full creator-settings flow remain untested. Stories/Highlights API and Storage workflows remain untested despite local migration replay. Migration 0004 provenance remains unresolved. Qualified Cameroonian legal clearance remains a mandatory gate before any real-person or religious-profile processing or public launch.


### Subsequent real-browser Creator Studio checkpoint — 2026-12-30

#### Disposable environment

The actual Chromium UI test used a separate local stack named `creator-studio-browser-20261230`, project ID `creator-studio-browser-test-20261230`, with API on loopback `127.0.0.1:25075` and PostgreSQL on `127.0.0.1:27579`. The stack was clean-reset and migrations 0001–0009 were replayed in dependency order; the candidate/scratch migration copies matched, and the local migration ledger shows all nine applied. Auth, REST/PostgREST, Edge Functions and Storage were real local services. Browser API mocks: **0**. Synthetic accounts used `@example.invalid`; no email was sent. No shared project or deployed endpoint was accessed.

#### Browser interaction results

The result artifact `.cache/verification/creator-studio-real-browser-results.json` records **19/20 checks passed**. The actual browser authenticated through local Supabase Auth, loaded its RLS-protected profile, and reached Creator Studio. It loaded the real first page of 25 records. An invalid cursor produced actual HTTP **400**; the existing rows remained visible. Retry used the preserved cursor, appended unique real database rows, and cleared the error. The pagination loading state rendered while the real response was delayed.

Deletion confirmation cancel preserved the row and sent no DELETE. Acceptance triggered the actual Edge DELETE and returned HTTP **200**; the UI showed its success notice and correctly retained the row as a soft tombstone with “Removed · not visible” and the cleanup retry action. A seeded real private Storage object became inaccessible after cleanup (object-info GET HTTP **400**); its asset and post metadata read `removed`. A second Auth account saw no first-account drafts and its delete attempt returned **404**. Direct cross-account private-object GET returned **400**. Pending-review and unpublished synthetic `is_official` content deletion attempts each returned **409**. This test made no signed-upload intent and created no announcement or Story; the unpublished official-marked row was a synthetic denial-test guard only.

The single failed check was the absence of a visible status during the initial Creator Studio list request while the actual local Edge response was deliberately delayed. Thus initial-list loading feedback is not verified/present in that state; pagination loading is present. Browser diagnostics recorded 0 external requests, 0 failed network requests and 0 uncaught page errors. Three console errors were the expected HTTP **400**, **409** and **409** responses from deliberate negative tests. Local health remained `legal_status=hold` and Cameroon processing `blocked`; the media bucket remained private.

#### Checks and teardown

- `pnpm check`: passed, exit 0.
- `pnpm test`: passed, **20 files / 230 tests**, 0 failures; no skipped tests reported.
- `pnpm build`: passed, exit 0. Existing `/api/platform/config.js` classic-script warning remains; largest emitted client bundle is **489.32 kB**.
- `pnpm --dir mobile_app exec tsc --noEmit`: passed, exit 0.
- Candidate-pinned Deno `./.tools/deno-release/deno check --lock=deno.lock --frozen backend/supabase/functions/api/index.ts`: passed, exit 0.
- `git diff --check`: passed after all report edits (exit 0).
- Only `creator-studio-browser-20261230` was stopped. Stop returned exit **0**; loopback ports 25075 and 27579 were not listening afterward and no matching stack processes remained. The earlier stopped stack and its valid upload-intent metadata/expiry were not touched.

#### Stories/Highlights readiness and limits

The local stack, clean 0001–0009 replay, actual API/Auth/Storage route, browser proxy path, and teardown have now been exercised. This is sufficient to **begin** the separate Stories/Highlights synthetic integration suite after recreating its disposable stack. It does not verify any Story/Highlight API, media, moderation, audience, expiry, Owner or client workflow; the feature remains incomplete and integration-unverified. Keep `stories_enabled` off, official announcements disabled, and the legal hold active. Candidate remains provisional; no production-readiness claim is made.


### Final Stories/Highlights and Creator Studio verification update — 2026-12-30 09:28–09:32 UTC

#### Creator Studio initial-loading browser follow-up

The Creator Studio browser suite now passes **20/20 checks** against the actual local Supabase-compatible API with browser API mocks disabled. Chromium delayed the initial list response and observed the new initial loading state. Existing pagination loading, failure, retry, empty, and success behaviors remained in the suite. It also covered API-backed listing, cursor failure/retry, removal confirmation, private-object cleanup, cross-account denial, official/pending-review deletion guards, and unchanged legal hold.

The sanitized result artifact records zero external requests and zero uncaught page errors. Three console errors correspond to deliberate HTTP 400/409 negative tests. It also records one canceled `GET /functions/v1/api/v1/config` with `net::ERR_ABORTED`; another config GET completed with HTTP 200. The cancellation cause is not classified. Browser evidence remains local-only.

#### Final migration replay and checksum

Only the disposable stack `creator-studio-browser-20261230` was clean-reset. The reset applied migrations 0001–0009 in dependency order, recorded exactly nine versions in the local migration ledger, and reported completion. Candidate and scratch migration files matched byte-for-byte. The current SHA-256 values are in the migration table above; migration 0009 now hashes to `0c0fcd5f224b62aa25fe476949198e6cc39abb925ab6af3bc4900cf1fb8219cf`. The older 0009 hash in earlier dated checkpoints belongs to the pre-wrapper version and is superseded.

#### Real local Stories/Highlights integration results

`.cache/verification/stories_real_local_expanded.py` passed **71/71 assertions** using real local Auth, PostgreSQL, private Storage and the candidate Edge API. All accounts and media were synthetic. The suite exercised:

- Synthetic account creation and TOTP enrollment/challenge/verification, producing a signed AAL2 Owner session through local Auth.
- Story and multi-slide creation; text slide edit/delete; signed private upload of a valid synthetic PNG; complete-byte validation; cancellation with actual Storage-object removal; retry with a fresh asset; and successful completion.
- Moderation submission, Owner approval to active/approved, Owner rejection and audit record.
- Public, private, followers and friends audience checks; accepted-follower visibility; mutual-follow requirement; block precedence; and expiry filtering.
- Highlight creation, listing, item addition/removal, title edit, persisted item/collection ordering and cross-account denial. The actual private PNG bytes were returned through an authorized signed read; direct Storage access and unauthorized signing were denied.
- Both exposed reorder RPCs denied `EXECUTE` to `anon` and `authenticated`, allowed it to `service_role`, and persisted valid ordering. A cross-account item reorder returned 404 and left the order unchanged.
- Owner queue reads and legal gates. The queue reported `legal_status=hold` and `publication_allowed=false`; official Story creation and approval were denied. No official Story was published, and legal-control values remained `hold|blocked|pending|false|false`.

The Stories feature flag was enabled only in this disposable test database. Clean replay still seeds it disabled. Real Story video/audio upload and playback were not exercised. An expired Story was hidden from feeds; when retained in a Highlight it remained available through authorized Highlight signing.

#### Final local source checks

- `pnpm check`: passed.
- `pnpm test`: **20 files, 230 tests passed**; no skipped tests were reported.
- `pnpm build`: passed. The existing `/api/platform/config.js` classic-script warning remains; largest emitted client chunk was **489.32 kB**.
- `pnpm --dir mobile_app exec tsc --noEmit`: passed.
- Candidate-pinned Deno 2.9.10 check, `./.tools/deno-release/deno check --cached-only backend/supabase/functions/api/index.ts`: passed without installing dependencies.
- `git diff --check`: passed after the report edits (exit 0).

#### Teardown, boundaries and blockers

The stop command for `creator-studio-browser-20261230` returned exit 0. CLI status reported all ten services unavailable and zero active endpoints. Loopback ports 25075 and 27579 had no listeners. Credential-bearing status output was discarded; only a sanitized teardown summary remains. The earlier stopped stack and its unexpired upload-intent metadata were not touched.

These tests prove only the candidate’s disposable local behavior. They do not prove shared/Paris Supabase schema or migration state, deployed Edge behavior, legal compliance, or production readiness. Stories browser interactions, actual video/audio Story upload, Expo playback, signed-URL expiry/revocation, and shared/deployed behavior remain unverified. Migration 0004 provenance and remote application status remain unverified. Keep the candidate provisional, legal hold active, official announcements disabled, and all testing synthetic. No shared Supabase access/change, deployment, telemetry, paid service or real-user data processing occurred.
