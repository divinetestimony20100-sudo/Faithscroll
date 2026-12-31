# FaithScroll backend integration readiness assessment

**Assessment date:** 2026-12-28 22:36 UTC  
**Scope:** local repository and project-record inspection only. No shared Supabase, deployed endpoint, secret, environment value, or external service was accessed. No code, migration, policy, deployment, telemetry, or paid service was changed.

## Executive assessment

The repository contains frontend call sites and local implementations for Supabase Auth, profile reads/updates, a server-mediated registration endpoint, Owner dashboard reads, feed and creator-content operations, and private media upload/read flows. The local Phase B milestone explicitly identifies the active Edge API as an undeployed working copy. Consequently, local route implementations do **not** prove that those routes are deployed or connected to real Supabase. The live API version, schema, migration ledger, RLS, Auth settings, Storage configuration and behavior remain unverified.

Historical Phase A documentation reports migrations 0001–0003 as applied when previously inspected; this assessment did not recheck the remote ledger. Migration 0004’s provenance/application status remains unverified despite older local statements claiming it was applied. Migration 0005 is explicitly local-only, unapplied and database-untested. Do not infer a live schema or API from these files.

The legal hold and staging/test-data-only restrictions remain active. No real-person or religious-profile data may be processed; no public launch or publication is authorized by this assessment.

## Frontend dependencies

The web client configures Supabase JS in `client/src/lib/supabase.ts` from the project URL and publishable key, with persisted/refreshable sessions, URL detection and PKCE. Auth SDK dependencies used in `client/src/pages/Home.tsx`, `ContentFeed.tsx` and `OwnerDashboard.tsx` include `getSession`, `onAuthStateChange`, `signInWithPassword`, `signInWithOAuth` (Google), `resetPasswordForEmail`, `updateUser` (password/email), and `signOut`. These calls have no FaithScroll-local Auth handler: they depend on Supabase Auth, provider/email configuration, redirect allow-lists, valid sessions and mail delivery. The current milestone records that Google provider/redirect setup and email round trips were not verified.

Web Home and ContentFeed query `profiles` directly under the current user’s JWT. Home also updates its own `display_name`; ContentFeed requires an active `test` account before loading content. These are PostgREST/RLS requests, not calls to the local API. Expo (`mobile_app/App.tsx`) uses the same Supabase Auth service, SecureStore-backed session persistence, PKCE callback handling, recovery/password update, Google OAuth, sign-out and a direct own-profile SELECT. Expo registration uses the shared registration endpoint, not direct client `signUp`.

### Frontend-to-API map

Requests to the FaithScroll Edge API use base `${SUPABASE_URL}/functions/v1/api`; the client sends the publishable `apikey` and, for authenticated calls, a bearer access token. The following entries describe local code only.

| Consumer | Request/dependency and method | Local implementation / security and data dependencies |
|---|---|---|
| Web and Expo registration | `POST /v1/auth/register` (JSON: email, password, username, display name, invite/age/terms fields and policy version) | `index.ts` calls `register()`. Local code validates allowed Origin and input, rate-limits, checks legal hold/invite, uses Auth `signUp`, then writes profile/consent/invite-use/audit records using server credentials. Depends on `launch_control`, `svc_consume_rate_limit`, `svc_consume_invite`, registration-support tables and Auth email confirmation. Web Origin is allow-listed in the documented contract; native Origin is a known blocker. Confirmation redirect is built from the accepted HTTP Origin, not the native callback scheme. |
| No caller found in inspected `client/src` | `GET /v1/me` | Local handler authenticates the bearer token and reads profile/roles with a user-scoped client. Local route exists; no current web or Expo caller was found. |
| ContentFeed profile gate | Direct `profiles` SELECT via Supabase JS | No custom handler. Depends on current-user profile SELECT grant/RLS and expected profile fields. |
| Home profile display/edit | Direct `profiles` SELECT and `UPDATE display_name` via Supabase JS | No custom handler. Requires authenticated own-row access and column grants/RLS. |
| ContentFeed initial load/refresh | `GET /v1/feeds/home` and `GET /v1/content/mine` in parallel | Local handlers return the feed and up to 25 creator-owned non-official records. Require a valid bearer token and active synthetic test profile. Feed applies public/published/approved and active test-author conditions and returns signed URLs for ready media. |
| Feed continuation | `GET /v1/feeds/home?cursor=<encoded cursor>` | Local handler decodes a timestamp/UUID cursor and applies descending `(published_at,id)` keyset pagination; returns `{posts,next_cursor}`. Client retains/retries cursor on local failure. Database ordering, relationship joins, continuity and concurrency behavior have not been tested against Supabase. |
| Creator draft creation | `POST /v1/content/posts` | Local handler creates an idempotent draft after profile and content-policy checks; writes `content_posts` through the service-role client. |
| Media upload intent | `POST /v1/content/posts/{postId}/uploads` | Local handler checks ownership/account kind, creates a media-asset record and requests a signed upload URL for the private `media` bucket. |
| Binary upload | Browser `PUT` to returned signed URL | Direct Storage request from the client; local UI sets MIME type and `x-upsert:false`. Depends on actual bucket configuration, signed URL and Storage CORS/permissions, all unverified remotely. |
| Upload completion | `POST /v1/content/assets/{assetId}/complete` | Local handler verifies asset ownership, object metadata/size/type/signature, then updates asset state. Image validation is local; video/audio remain processing while duration/rendition validation is unavailable. |
| Creator submission | `POST /v1/content/posts/{postId}/submit` | Local handler checks author, active test account, audience, state and media readiness; moves to pending review or processing. |
| Creator publication | `POST /v1/content/posts/{postId}/publish` | Local handler permits only the owner’s public post after moderation approval. This is code intent, not proof of deployed behavior. |
| Media display | `GET /v1/content/assets/{assetId}/url`; feed responses also contain signed URLs | Local handler checks visibility/ownership/readiness before signing. Depends on private-bucket service-role read capability and URL expiry/behavior. |
| Owner dashboard reads | `GET /v1/owner/launch-control`; `GET /v1/owner/audit` | These are the only Owner API calls in the current `OwnerDashboard`. Local handlers check bearer token, `aal2`, active `owner_staff` profile and unrevoked owner role before reads. Launch-control reads governance records; audit reads recent audit entries. Actual server and RLS behavior is unverified. |
| Other local Owner routes; no caller found in current OwnerDashboard | `POST /v1/owner/claim`; `POST /v1/owner/launch-control`; `POST /v1/owner/content/posts`; `GET /v1/owner/content`; `POST /v1/owner/content/posts/{id}/submit`; `POST /v1/owner/content/posts/{id}/review`; `POST /v1/owner/content/posts/{id}/publish` | These exist in local route dispatch. Claim delegates checks to `owner_bootstrap_claim` RPC; other privileged handlers use Owner+AAL2 and service-role operations, with governance/audit dependencies. The current dashboard does not call them. |
| Config/health route dispatch | Local `GET /v1/config`, `/` and `/v1/health` | Local code reads public configuration or calls health logic. No frontend caller was identified in this inventory; route presence does not establish deployment. |

No separate Owner Android client or creator mobile API consumer was found in the inspected Expo source; the separate Owner Android deliverable remains outstanding.

## Local handler and deployment status

Local dispatch is in `backend/supabase/functions/api/index.ts`, with content routes delegated to `backend/supabase/functions/api/content_api.ts`. The active local handler labels itself `2026-12-28.e`; the preserved Phase A handler labels itself `2026-12-28.a` and differs materially. The Phase B source is untracked in the active worktree. Project records repeatedly call the active Edge API an undeployed working copy and record no deployment operation. Thus **no current deployed route or byte-for-byte match is verified**. Earlier Phase A deployment records concern an older version and cannot establish current Phase B route availability.

The Owner UI is read-only and its browser checks used synthetic responses. A mocked 403 proves only that the UI displays a denial response, not that the deployed server enforces role/AAL2. Current automated tests include isolated injected-dependency authorization/state checks; they do not establish live Supabase/Auth/RLS/Storage integration.

## Database, relationship and migration dependencies

The local source chain is split across repositories:

| Migration | Local source and contents | Application status evidenced locally |
|---|---|---|
| 0001 | Phase A backup: profiles, staff roles, audit logs, profile/role RLS and grants. `profiles.id` references `auth.users(id)`; username is unique `citext`; profile includes display name, bio, avatar path, account kind/status, age declaration and timestamps. | Historical Phase A report says applied at the time it read the migration history; not rechecked in this assessment. |
| 0002 | Phase A backup: launch-control/legal review, processor, processing register, DPIA, feature flags/settings, consent, staging invite/rate-limit and Owner bootstrap data; RLS/policies and legal-hold defaults. | Historical Phase A report says applied; current remote state not checked. |
| 0003 | Phase A backup: service RPCs for rate limit/invite, Owner bootstrap and launch control, health, plus private `media`, `avatars`, `branding` bucket declarations. | Historical Phase A report says applied; current RPCs/buckets/policies not checked. The migration itself does not establish deployed Storage object policies. |
| 0004 | Only recovered copy is in the Phase A backup. Contains security-linter/policy/helper changes and indexes. | Provenance and application are **unverified**. Older records claim application, but the current milestone explicitly says there is no remote ledger read or deployed-byte match. |
| 0005 | Active-worktree proposal: `content_posts` and `post_media_assets`, profile/post ownership FKs, idempotency/media fields and feed index. RLS enabled, client grants/policies absent, service_role granted. | Header and milestone say **not applied and not database-tested**. It creates no bucket or Storage object policy. |

Local Phase B content queries assume `profiles`, `content_posts`, `post_media_assets`, PostgREST relationships, and Storage bucket `media`; Owner/content operations also depend on `staff_role_assignments`, `audit_logs`, governance tables and RPCs. The local service-role path must enforce user, account-kind, ownership, status, audience, moderation, media and legal gates because content tables have no client grants in 0005. This code does not prove those controls execute in a deployment.

Security dependencies include valid Supabase Auth sessions and bearer verification; direct profile operations protected by RLS/grants; private Storage bucket/object configuration, signed upload/read authorization and CORS; Owner role lookup plus `aal2` for privileged routes; and Owner/governance RPCs. A known review issue remains: the local audit RLS SELECT policy permits Owner/Admin access without an AAL2 claim check, so the API guard alone does not cover direct PostgREST access. Friends/private audience exposure must remain withheld until the separate relationship/privacy design is tested and approved.

## Missing creator contracts

No playlist table/schema, authenticated playlist routes, saved-content edit/update endpoint, or analytics/engagement event and aggregation contract was found in the inspected local source. Existing creator lifecycle counts are derived from a maximum 25-record response and are not lifetime totals or engagement metrics. Any external or untracked implementation is unknown; none should be assumed.

## Confirmed facts versus assumptions and open questions

**Confirmed from local source/documentation:** frontend call sites and local route implementations listed above; local migration definitions; explicit 0005 unapplied/untested declaration; milestone descriptions of the API as undeployed; mismatch between active and preserved handler versions; no local playlist/edit/analytics contracts.

**Not established:** live API routes/version, deployed artifact match, remote migration ledger/schema/policies/RPCs, Auth provider/email settings, current keys, bucket existence/policies/CORS, real signed URL behavior, profile RLS, Owner+AAL2, content transitions, or database feed ordering/cursor continuity. These require a separately authorized staging verification; this assessment did not access that environment.

**Do not assume:** local code is deployed; historical migration statements remain current; a successful build or mock test proves service integration; bucket privacy alone enforces correct object access; `aal2` API gates protect direct SQL paths; or creator playlists/edit/analytics exist elsewhere.

## Safe integration and verification sequence

1. Maintain the legal hold and test-only data restriction; do not touch shared services or process real-person data.
2. Offline, reconcile the active worktree and Phase A backup, untracked API source, API version, migration chain and 0004 provenance. Do not edit/apply the migrations during this assessment.
3. Review prerequisite contracts before activation: native registration Origin and confirmation redirect; Auth provider/email/redirect configuration; audit direct-access/AAL2 issue; and any proposed creator edit, playlist or analytics contract. Keep Friends/private feeds unavailable pending privacy security verification.
4. Only with separate authorization, define a dedicated staging verification plan for exact schema/ledger, API artifact/version, Edge secrets, origins, Auth settings, buckets, CORS and Storage permissions. No credentials or values are inferred here.
5. Read-only compare staging schema, RLS/grants, RPC signatures and Storage state against reviewed artifacts. Any migration application requires a distinct approved change after isolated verification.
6. Using synthetic staging accounts/mailbox, exercise password login, registration gates, email confirmation, recovery/reset, email change, Google, session persistence, logout and positive/negative own-profile RLS cases. Test native redirects separately; keep registration blocked until the native contract is reviewed.
7. Test API bearer authentication, invite/legal-hold/rate-limit branches, `/v1/me`, Owner non-owner/AAL1 denial and AAL2 Owner success, governance/audit access, and content ownership/visibility/state transitions. Test direct PostgREST audit access independently.
8. End-to-end verify upload/read URL expiry and denial, private bucket access, CORS, metadata/signature/size checks, unsupported media states, moderation, feed joins and cursor continuity. Confirm no private/unapproved records leak.
9. Only after documented acceptance and separate explicit deployment authorization, deploy a reviewed/versioned artifact and perform smoke and rollback checks. The legal hold remains active until formally cleared separately.
10. No telemetry is authorized by this assessment; any later proposal requires separate privacy/security review and explicit approval.
