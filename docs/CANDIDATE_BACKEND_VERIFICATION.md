# FaithScroll reconciliation candidate — backend verification report

**Date:** 2026-12-28  
**Candidate:** `/home/ubuntu/faithscroll_reconciliation_candidate`  
**Branch:** `reconciliation/2026-12-28`  
**Status:** provisional; not canonical, not deployed, and not production-ready

## Executive result

Local web/client checks and the Expo TypeScript check pass. The Supabase Edge entrypoint and its local modules pass Deno’s normal check. A full `--all` check also passes when run in a candidate-local Deno configuration with `skipLibCheck: true`; without that option, Deno still reports declaration-file conflicts between Deno web globals and Node declarations. The latter incompatibility is suppressed—not repaired—by `skipLibCheck`, and is therefore still a limitation of strict dependency declaration checking.

All five candidate migration files match their source-manifest SHA-256 values and are listed in the local intended order. **None was executed against a database in this verification.** No PostgreSQL/Supabase-compatible disposable environment could be established from the tools available in the candidate sandbox. Consequently, database behavior, migration validity, RLS, Auth, RPCs, Storage, signed URLs, and deployed state are not verified.

The local client/handler contract is only partly consistent: web and Expo both target the local registration route, but the native request does not provide the accepted browser Origin contract and has no established email-confirmation redirect path. The Owner dashboard targets local Owner routes with an API-side AAL2 gate, but the API is not deployed or exercised against a real Owner session. Content/feed client wiring is web-only; there is no corresponding native content/feed client in this candidate.

## Verified in this candidate

### Local checks

| Check | Result | Boundary / notes |
| --- | --- | --- |
| `pnpm check` | **PASS** | Candidate TypeScript check. |
| `pnpm test` | **PASS** — 11 files, 150 tests, 0 failed | Unit tests use local code and synthetic/mocked dependencies; this is not backend integration evidence. One expected auth outage warning was printed by a test. No skipped tests were reported. |
| `pnpm build` | **PASS** | Largest emitted JS chunk: `index-CN7yALG-.js`, 495.27 kB (155.89 kB gzip). The existing classic-script warning for `/api/platform/config.js` remains. No oversized-chunk warning was emitted in this run. |
| Expo TypeScript: `pnpm --dir mobile_app exec tsc --noEmit --project tsconfig.json` | **PASS** | Type-check only; no APK, device run, native Auth round trip, or provider test. |
| Deno normal check | **PASS** | Deno 2.9.10 (`aarch64-unknown-linux-gnu`), checking a candidate-local copy of the Edge entrypoint and its two local modules. A peer-dependency warning was emitted for `@builder.io/vite-plugin-jsx-loc` resolving Vite 8.4.6 against its declared Vite 4/5 peer range. |
| Deno `--all` with isolated config and `skipLibCheck: true` | **PASS with limitation** | Checks the Edge source/dependency graph while skipping declaration-file checking. Exact command and limitation below. |
| Migration manifest checksum comparison | **PASS** | All five candidate migration copies match `reconciliation/source_manifest.json`; exact hashes below. This establishes file-byte identity only, not SQL validity or application. |

No source/API or migration correction was made during this verification. The Deno configuration and copied check sources are under candidate `.cache/`; the Deno release binary/cache are candidate-local under `.tools/` and `.cache/`.

### Deno check details

The candidate-local Deno binary reports version 2.9.10. The normal check passed for a temporary copy of `backend/supabase/functions/api/index.ts`, `content_api.ts`, and `content_policy.ts`.

The isolated full check that passed was:

```sh
DENO_DIR=.cache/deno .tools/deno-release/deno check \
  --all --no-lock --node-modules-dir=none \
  --config .cache/edge-isolated/deno.json \
  .cache/edge-isolated/index.ts
```

That local config sets `nodeModulesDir` to `none`, `types` to an empty list, and `skipLibCheck` to `true`. A full `--all` check without `skipLibCheck` still fails on TypeScript declaration conflicts: `TS2430` for `ReadableWritablePair` and `MessageEventInit`, plus `TS2430`/`TS2403` conflicts for performance declarations when the isolated config resolves Node 26.6.12 declarations. `--no-npm` is not a viable solution because the JSR Supabase client graph imports npm specifiers. Thus Edge application-source checking is available, but strict compatibility of all Deno/Node dependency declarations remains unresolved. No Edge function was started or deployed.

### Migration inventory and local byte verification

The candidate order note lists this local chain:

| Order | Candidate file | SHA-256 | Status supported by current local evidence |
| --- | --- | --- | --- |
| 0001 | `backend/supabase/migrations/0001_foundation_identity_audit.sql` | `f3404a06e2797fe3cac90f34b0740132168de0ea3a4a6c5395e51f7ae561f73f` | Hash matches manifest. Phase A source migration; historical records say applied, but no remote ledger was queried. |
| 0002 | `backend/supabase/migrations/0002_governance_legal_hold.sql` | `57a096037eb931bde5166f558e2c041d93330279bcdf516417c849ea5c253f4f` | Hash matches manifest. Phase A source migration; historical records say applied, but no remote ledger was queried. |
| 0003 | `backend/supabase/migrations/0003_api_rpcs_storage.sql` | `abc898fe8fb74e23d89cacb394adc74758bd23b0e9ea1438292ddcc4b9c38d09` | Hash matches manifest. Phase A source migration; historical records say applied, but no remote ledger was queried. |
| 0004 | `backend/supabase/migrations/0004_security_linter_fixes.sql` | `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c` | Hash matches manifest. Recovered Phase A working-tree file; provenance and application status **unverified**. Preserved unchanged. |
| 0005 | `backend/supabase/migrations/0005_content_feed_media.sql` | `04e0083780c768b2b70ee16357f20d9e07ca4c10d665b0168356e29772b4d7eb` | Hash matches manifest. Active Phase B working-tree file; explicitly **unapplied and database-untested**. Preserved unchanged. |

The local ordering is based on numbered source files and their declared dependencies: 0001 provides the `profiles` foundation and `private.touch_updated_at()`; 0002 builds on that foundation; 0003 adds API RPC/Storage declarations; 0004 is the recovered security-fix file; 0005 adds content/feed/media schema and depends on earlier profile/helper objects. This ordering is not a verified deployment ledger.

No SQL was run. No PostgreSQL server/client, `initdb`, `pg_ctl`, Docker, Podman, Supabase CLI, or local Supabase project configuration is available in the candidate environment. A plain/emulated database would not provide the required Supabase `auth`, Storage, roles, JWT helpers, and policies and was not substituted. A genuine isolated Supabase-compatible migration run therefore remains blocked. No migration bytes were changed or applied.

## Client and backend contract review

These findings compare candidate source files and call sites only; they do not establish that any route is deployed or working against Supabase.

| Surface | Local client contract | Local handler / security contract | Result / gap |
| --- | --- | --- | --- |
| Web registration | `client/src/pages/Home.tsx` posts to `POST /v1/auth/register`; browser requests carry the web Origin. | Candidate `backend/supabase/functions/api/index.ts` has an Origin allow-list and registration/invite/legal-hold checks. | Local contract is aligned for the web path. Registration, email delivery, confirmation, invite consumption, and legal-hold behavior were not exercised against Auth or a database. |
| Expo registration | `mobile_app/App.tsx` posts to the same `/v1/auth/register` endpoint with JSON and the publishable API key; the native request does not set the browser Origin header. | The local handler requires an accepted HTTP Origin; email confirmation URL construction is tied to the accepted Origin. | **Mismatch/blocker:** no approved native Origin exception/contract or separately established app confirmation redirect. Do not spoof Origin or bypass the API with direct `signUp()`. |
| Password/OAuth/session/profile | Web and Expo source both use the configured Supabase client for password sign-in, Google OAuth, session, and profile-related flows; Expo uses SecureStore persistence. | These depend on actual Supabase Auth/provider/redirect configuration and deployed profile schema, grants, and RLS. | Source presence/type-check is not successful authentication evidence. No staging account, email round trip, OAuth callback, or profile read was tested. |
| Web content/feed | `ContentFeed.tsx` calls local home-feed, creator-content, draft, upload-intent/completion, submit/publish, and signed-media routes. | Candidate `content_api.ts` contains matching local handlers and server-side checks; `content_policy.ts` contains local validation/visibility logic. | Static/local/mock tests only. No route was contacted on a deployed Edge Function, and no feed query, media upload, validation through Storage, or signed URL was tested with Supabase. |
| Android content/feed | No matching native content/feed API client or Owner console is present in the inspected Expo call sites. | Local handlers exist in the candidate API. | **Not implemented in Android**; web support does not imply mobile support. |
| Owner web dashboard | `OwnerDashboard.tsx` requests `GET /v1/owner/launch-control` and `GET /v1/owner/audit`. | Local API includes Owner/AAL2 checks before privileged reads. | The API is a local, undeployed working copy. No real JWT, AAL2, Owner role, or dashboard data response was tested. The reviewed SQL’s direct `audit_logs` Owner/Admin SELECT policy has no AAL2 condition; this is a separate unresolved access-control concern. |

The candidate API identifies itself as `2026-12-28.e`, while the preserved Phase A API is `2026-12-28.a`. The candidate API is assembled local source, not evidence of the deployed route version or byte-for-byte deployed artifact. The Owner API and the Android contract therefore remain unverified integration dependencies.

## Unresolved backend/security/storage issues

1. **Database/migration execution:** no isolated Supabase-compatible environment, SQL execution, migration rollback/re-run test, catalog inspection, or RLS negative/positive test. Migration 0004’s provenance and application remain unknown; migration 0005 is unapplied and untested.
2. **Deployed-state identity:** current remote migration ledger, schema, grants, RLS, RPC definitions, Edge API version/bytes, function secrets/configuration, Auth settings, and Storage configuration were not inspected. Historical project reports do not prove current remote state.
3. **Authentication:** no registration/login/recovery/email-confirmation/Google OAuth/session/profile round-trip was exercised against a staging project. Expo registration has the Origin/confirmation redirect contract gap described above. Staging Owner+AAL2 access has not been tested.
4. **RLS and permissions:** policy behavior for profiles, content tables, audit records, and service-only data is not database-tested. Handler mocks do not prove database policy enforcement. The direct `audit_logs` read policy’s lack of an AAL2 condition requires a reviewed policy decision.
5. **Storage:** migration SQL declares a private `media` bucket, but the inspected SQL contains no `storage.objects` policy. API handlers rely on privileged service-role operations and server-side authorization before issuing signed URLs. Private bucket configuration, object-level access, CORS, upload limits, signed URL scope/expiry, revocation, and actual upload/download behavior are unverified.
6. **Media lifecycle:** local tests do not establish real object integrity, transcoding, duration/rendition constraints, video/audio processing, or cleanup/rollback behavior. These require an isolated Storage-compatible runtime or approved staging tests after schema and policy review.
7. **Feed/content:** no database-backed ordering, cursor continuity, privacy audience enforcement, moderation transition, or actual post lifecycle was tested. Local mocks/handler tests are not production-readiness evidence.
8. **Native contract:** registration Origin and confirmation redirects remain unresolved; the native content/feed/Owner product contract is absent.
9. **Strict Deno declarations:** `skipLibCheck` enables a passing Edge source check but does not resolve the incompatible declarations. A fully strict all-declarations check remains failing.

## Recommended next sequence

1. Keep this reconciliation candidate provisional; preserve both original source trees and their baselines. Do not designate this candidate canonical or treat it as deployed truth.
2. Resolve the source/migration decision record, especially migration 0004’s provenance and the exact intended 0001–0005 sequence. Keep 0004 and 0005 bytes unchanged unless a separately reviewed correction is authorized.
3. Obtain or establish a genuinely isolated Supabase-compatible environment with PostgreSQL, Supabase Auth/Storage schemas, roles, JWT helpers, and local Edge Functions. First prove the environment is isolated, disposable, and cannot point to shared Supabase.
4. In that environment, apply only the reviewed candidate chain in order; record per-migration success, catalog/policy assertions, clean replay behavior where supported, and failures. Add positive and negative tests for Auth/profile RLS, content ownership/audience/moderation, service-role boundaries, Owner non-owner/AAL1 denial and AAL2 success, Storage object access, and signed URL behavior.
5. Separately resolve the native Origin and confirmation redirect contract without weakening invite, legal-hold, or server authorization controls; add shared contract tests for web and Expo.
6. Resolve the direct `audit_logs` AAL2 policy concern in reviewed SQL before accepting Owner security. Test both direct PostgREST access and the Owner API.
7. Re-run strict Deno declaration checking by selecting compatible dependency declarations or an explicitly approved pinned Edge dependency set. Until then, retain the `skipLibCheck` caveat.
8. Only after offline reconciliation and isolated tests pass should a separate authorization be sought for any staging read/write test or deployment. Real-user onboarding/public launch remains prohibited pending qualified Cameroonian legal review and required approvals.

## Guardrails and readiness

No shared Supabase was contacted; no migration or policy was applied; no deployment, telemetry, paid service, public launch, or real-person data processing occurred. The legal hold and staging-only/synthetic-data restriction remain active. Migration 0004 was preserved unchanged and 0005 remains unchanged and unapplied.

**Readiness assessment:** suitable for continued local review and isolated-test setup; **not ready** for database verification, authenticated integration sign-off, canonical designation, deployment, or production. The exact gate is a disposable Supabase-compatible environment plus resolved migration provenance/order, native registration contract, and Owner/RLS/Storage security tests.

## References

- [Deno installation guide](https://docs.deno.com/runtime/getting_started/installation/) — installation/runtime guidance reviewed for the candidate-local ARM64 binary.
- [Deno v2.9.10 release](https://github.com/denoland/deno/releases/tag/v2.9.10) — release source corresponding to the locally reported binary version.
- Candidate-specific reconciliation evidence: [`RECONCILIATION_CANDIDATE_REPORT.md`](RECONCILIATION_CANDIDATE_REPORT.md), [`BACKEND_INTEGRATION_READINESS.md`](BACKEND_INTEGRATION_READINESS.md), [`SOURCE_RECONCILIATION.md`](SOURCE_RECONCILIATION.md), [`source_manifest.json`](../reconciliation/source_manifest.json), and [`ORDER_AND_STATUS.md`](../backend/supabase/migrations/ORDER_AND_STATUS.md).


## Superseding isolated database verification update — 2026-12-28 23:14 UTC

The earlier statements in this report that no database execution had occurred and an isolated Supabase-compatible environment was unavailable describe the earlier checkpoint only. They are superseded by [ISOLATED_SUPABASE_DATABASE_VERIFICATION.md](ISOLATED_SUPABASE_DATABASE_VERIFICATION.md): a candidate-local native Supabase stack subsequently applied migrations 0001–0005 and ran synthetic Auth/RLS/RPC/Owner-AAL2/Storage checks. The final security suite recorded 33 passes, one Owner launch-control RPC failure caused by a text/enum `COALESCE` type mismatch, and an AAL1 Owner audit-log RLS finding. The local stack was stopped and its connection file removed. No shared Supabase state was queried or changed; 0004 provenance/application to any remote project remains unverified, and Phase B remains incomplete.
