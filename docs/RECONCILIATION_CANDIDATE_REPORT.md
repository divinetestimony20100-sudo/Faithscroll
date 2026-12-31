# Candidate source reconciliation report

**Status:** provisional review candidate only; not canonical and not deployable.
**Candidate:** `/home/ubuntu/faithscroll_reconciliation_candidate`, branch `reconciliation/2026-12-28`, based on active Phase B commit `7cfa82971c035aa8dfa209580cfcf141b82b0bd5`.

This candidate preserves the active Phase B working source as its top-level application/API baseline, keeps byte-for-byte Phase A and Phase B snapshots under `reconciliation/inputs/`, and assembles migrations 0001–0005 in local order. The original source directories remain unchanged. The candidate’s API and migration choices are explicit review choices, not final authority. Neither local source nor this candidate establishes deployed Supabase state.

## Copy and review process

The candidate worktree was created with `git worktree add -b reconciliation/2026-12-28` from the active Phase B HEAD. The Phase B working tree was copied into its root so modified and untracked work was included. Full source snapshots were copied to `reconciliation/inputs/phase-a/` and `reconciliation/inputs/phase-b/`. Git internals, `.env*`, dependency directories, build output, caches and logs were excluded from the snapshots. No code was merged into either original tree.

The candidate migration directory contains exact copies of 0001–0004 from the Phase A backup and 0005 from the Phase B worktree. `reconciliation/source_manifest.json` records source Git commit IDs, working API hashes and candidate migration checksums. `backend/supabase/migrations/ORDER_AND_STATUS.md` records dependency order and the unverified status of 0004. No migration SQL was applied or edited.

The API candidate uses Phase B `index.ts`, `content_api.ts` and `content_policy.ts` as its provisional implementation set. This choice is documented because the Phase B entrypoint retains the inspected Phase A health, config, registration, `/v1/me`, Owner claim and launch-control endpoints. It adds the content dispatch and guarded Owner audit route. The unmodified Phase A entrypoint remains in the input snapshot for line-level review.

## Candidate migration sequence

| Order | Candidate file | Copied from | SHA-256 | Status |
|---|---|---|---|---|
| 0001 | `0001_foundation_identity_audit.sql` | Phase A backup | `f3404a06e2797fe3cac90f34b0740132168de0ea3a4a6c5395e51f7ae561f73f` | Local source; historical application claims not rechecked |
| 0002 | `0002_governance_legal_hold.sql` | Phase A backup | `57a096037eb931bde5166f558e2c041d93330279bcdf516417c849ea5c253f4f` | Local source; historical application claims not rechecked |
| 0003 | `0003_api_rpcs_storage.sql` | Phase A backup | `abc898fe8fb74e23d89cacb394adc74758bd23b0e9ea1438292ddcc4b9c38d09` | Local source; historical application claims not rechecked |
| 0004 | `0004_security_linter_fixes.sql` | Phase A backup working tree | `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c` | Untracked in backup; provenance and application status unverified; unchanged |
| 0005 | `0005_content_feed_media.sql` | Active Phase B working tree | `04e0083780c768b2b70ee16357f20d9e07ca4c10d665b0168356e29772b4d7eb` | Explicitly unapplied and database-untested; unchanged |

The local order follows migration numbering and declared dependencies. Migration 0005 relies on Phase A `public.profiles` and `private.touch_updated_at()`. It also expects the private `media` bucket created by 0003. 0005 records post/media tables and service-role access; it does not create the bucket or object policies. This is a source chain, not a remote migration ledger.

## Authentication and registration reconciliation

The Phase B handler is the provisional candidate because it retains the Phase A route set and tightens registration and Owner authorization. It checks a request Origin against the configured allow-list and uses `publicAuth.auth.signUp()` with an `/auth/confirmed` redirect. It rejects an already-confirmed result and returns `next: "confirm_email_before_sign_in"`. Phase A instead calls admin `createUser({ email_confirm: true })`, performs no matching explicit registration Origin check, and returns `sign_in` or `sign_in_and_enrol_mfa` based on account kind. That Phase A behavior skips email confirmation and is not carried into the candidate.

The difference is material. Web registration sends a browser request to the shared API. The Expo client calls the same route without supplying an Origin header and has no verified native confirmation redirect contract. It therefore remains blocked under the strict Phase B Origin gate. Do not add a spoofed Origin or call Auth `signUp()` directly from Expo. A reviewed server/native contract is still required.

The active handler combines an environment allow-list with a hard-coded Preview origin. Remove or explicitly configure that Preview entry before any deployment. The `identities.length === 0` duplicate-registration branch occurs before the cleanup `try` block. Its behavior should be verified against the actual Auth configuration, including whether its returned user identifier represents a newly created account. No live Auth behavior was tested.

Password login, profile retrieval, password recovery/reset and Google sign-in are client-side Supabase Auth/PostgREST SDK calls. The Edge API also exposes `/v1/me`, but the current inspected clients do not call it for profile display; web and Expo read `profiles` under RLS. Provider credentials, email delivery, redirects, confirmation settings, role claims and RLS are not verified here.

## API routes and current client compatibility

| Client operation | Local candidate contract | Finding |
|---|---|---|
| Web and Expo registration | `POST /v1/auth/register` | Route exists. Expo Origin/confirmation incompatibility remains. |
| Web and Expo login, recovery/reset, Google OAuth, profile | Supabase Auth and `profiles` PostgREST SDK | Local client calls exist; remote providers and RLS behavior remain unverified. |
| Home feed and continuation | `GET /v1/feeds/home`, optional cursor | Implemented for public, approved, published test-account posts. No following/friends feed route exists. |
| Creator content list | `GET /v1/content/mine` | Implemented for the authenticated active test profile. |
| Draft creation and upload | `POST /v1/content/posts`, `POST /v1/content/posts/:id/uploads`, direct signed-URL upload, then `POST /v1/content/assets/:id/complete` | Paths align with the current web composer. Actual Storage authorization and delivery remain untested. |
| Submit and publish | `POST /v1/content/posts/:id/submit` and `/publish` | Paths align with the current composer. Submission waits for moderation; publish checks approved state. |
| Owner dashboard | `GET /v1/owner/launch-control`, `GET /v1/owner/audit` | Both local routes exist. Audit requires API Owner+AAL2, but its local direct-read RLS policy lacks an AAL2 condition. Dashboard has no current caller for Owner content review routes. |
| Other media read | `GET /v1/content/assets/:id/url` | Handler exists; no matching current web/mobile caller was found in the inspected client tree. |
| Owner official content | Owner content draft/list/submit/review/publish routes | Implemented locally with Owner+AAL2 checks; dashboard integration and live enforcement are unverified. |

Current handler dispatch also supports `POST /v1/owner/content/posts`, `GET /v1/owner/content`, `POST /v1/owner/content/posts/:id/submit`, `/review` and `/publish`. It has no implemented edit/update route for existing posts, playlist API, creator analytics API, search/discovery API, following/friends API, comments, messaging or notifications. The current `friends` audience is rejected with `relationship_privacy_not_active`; do not expose it as usable until the privacy/relationship migration is tested and active. The application is not a full social/content platform.

## Owner authorization and security review

The Phase B candidate authenticates bearer tokens through Supabase Auth and adds an Owner gate requiring the validated subject, `aal2`, an active `owner_staff` profile and an unrevoked `owner` role. The launch-control routes and Owner content handlers apply that gate; the audit API reads records through the service-role client only after the gate. Phase A launch-control relied on a user-scoped client and database enforcement. This is a defense-in-depth improvement in the local API, not proof that JWT assurance or database policies work in deployment.

The audit SELECT RLS policy in the Phase A SQL does not itself enforce AAL2. Direct PostgREST reads therefore remain a separate policy conflict. Do not treat an API gate as protection for direct client database access. Content handlers use service-role operations, which bypass RLS; every route’s identity, ownership, account status, audience and moderation checks must remain correct. These paths were covered only by the candidate’s isolated tests.

## Storage contract and remaining media risks

Migration 0003 declares `media` as a private bucket with a 50 MiB limit and permitted MIME types. The inspected SQL has no `storage.objects` policy statements. The Phase B API creates a signed upload URL, stores an expected path and descriptor, and checks ownership when completing the upload. The browser uploads directly to the returned signed URL. The API then reads object metadata and validates media before changing the asset state. Signed read URLs are issued only after a handler-side access check.

Complete-file integrity is checked for images. Video and audio completion still checks only an initial signature prefix and sets those assets to `processing`; duration and rendition processing are unavailable. The feed only returns published, approved public posts and media marked ready. Real Storage object permissions, upload URL behavior, signed-read expiry and object metadata have not been exercised. Keep media publishing behind this verification gate.

## Verification results

The candidate dependency install used `pnpm install --frozen-lockfile`; the lockfile was up to date and packages were reused from the local store. `pnpm check` passed. `pnpm test` passed with 11 test files and 150 tests, with no failures. `pnpm build` passed and generated separate Home, ContentFeed and Owner chunks. The existing warning remains for `/api/platform/config.js`, which is loaded as a classic script without `type="module"`. The largest emitted JavaScript chunk was 491.68 kB. The Expo app passed `pnpm exec tsc --noEmit -p mobile_app/tsconfig.json`.

The Edge check was attempted but could not run because `deno` is not installed in this sandbox (`command not found`). No substitute type-check is claimed. There is no `psql`, PostgreSQL server, Docker/Podman or Supabase CLI available. Migration 0001–0005 was not applied or database-tested. No shared Supabase, Sentry or deployment endpoint was accessed.

These are local candidate checks. They do not verify deployed APIs, Auth, RLS, Storage, Owner+AAL2, migration behavior or live client integration.

## Conflicts and blockers before any canonical decision

1. **Migration 0004:** exact local bytes were copied unchanged, but the file is untracked in the Phase A backup. Provenance and application status remain unresolved.
2. **Registration:** Phase A auto-confirms; Phase B requires Origin and email confirmation. The Phase B behavior is provisionally retained. Native registration remains blocked until a reviewed Origin and confirmation redirect contract exists.
3. **Origin configuration:** active source contains a hard-coded Preview origin. Effective production/staging configuration is unknown.
4. **Direct audit reads:** API audit access requires Owner+AAL2, but the SQL audit read policy does not itself impose AAL2.
5. **Privileged content operations:** service-role checks require isolated authorization/state tests against the complete schema and RLS model.
6. **Storage:** the local bucket is private, but object policies, signed URL behavior and deployed bucket configuration are unknown.
7. **Media completion:** video/audio duration and rendition processing is incomplete; those assets remain processing and cannot safely be published.
8. **Product/API coverage:** following/friends, private-account rules, editing, playlists, analytics, search, comments, messaging and notifications are not implemented as server-backed flows. The privacy/relationship migration remains a prerequisite.
9. **Runtime:** no Deno configuration, lockfile or deployment manifest is present, and this environment has no Deno executable.
10. **Remote state:** deployed API version/bytes, migration ledger, schema, policies, RPCs, Auth settings, Storage state and legal-hold state were not queried.

## Next review gates

Keep this branch provisional. First resolve migration 0004 provenance and registration/native redirect decisions. Then obtain a disposable Supabase-compatible database and Deno tooling to check the complete chain and Edge source locally. Add targeted tests for direct audit RLS, Owner+AAL2, Storage upload/read denial, signed URL expiry, video/audio processing and route/client contract coverage. Only after those checks should the source comparison be reviewed for canonical designation. Any shared staging operation or deployment requires separate authorization.

The legal hold and staging-only synthetic-data restrictions remain active. No migration, policy, deployment, telemetry, real-user data or paid service was changed or used in this step.

## Local source paths

- Phase A snapshot: `reconciliation/inputs/phase-a/`
- Phase B snapshot: `reconciliation/inputs/phase-b/`
- Candidate API: `backend/supabase/functions/api/`
- Candidate ordered migration chain: `backend/supabase/migrations/`
- Copy and hash manifest: `reconciliation/source_manifest.json`
- Migration order note: `backend/supabase/migrations/ORDER_AND_STATUS.md`
