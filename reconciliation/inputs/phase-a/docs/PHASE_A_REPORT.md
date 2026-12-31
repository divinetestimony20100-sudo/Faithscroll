# FaithScroll Phase A — Backend Foundation Report (28 Dec 2026)

## What exists now (verified)

| Item | Status | Evidence |
| --- | --- | --- |
| Supabase project `faithscroll-prod` (eu-west-3 Paris, org Tenessine, Free plan, Postgres 17) | Created | project ref `yznnkqeceujobzvzasqa`, status ACTIVE_HEALTHY |
| Migrations 0001–0003 (identity, audit, governance, legal hold, flags, retention, invites, RPCs, storage buckets) | Applied | Supabase migration history |
| Edge Function `api` v3 | Deployed | `/v1/health` returns `legal_status: hold` |
| Legal hold blocks public registration | Verified | `POST /v1/auth/register` → `423 legal_hold` |
| Test account via staging invite | Verified | `201`, `account_kind: test`, `test_data: true` |
| Owner bootstrap account via Owner invite | Verified | `201`, `account_kind: owner_staff` (test account removed afterwards so the Owner sets their own password) |
| Owner claim requires MFA | Verified | claim → `403 mfa_required` without AAL2 |
| Staff endpoints require staff | Verified | launch-control as member → `403`; unauthenticated → `401` |
| DB trigger blocks hold release without recorded review | Verified | direct `UPDATE launch_control SET legal_status='approved'` rejected; status stayed `hold` |
| DB trigger blocks test→member promotion during hold | Verified | rejected |
| 18+ declaration required | Verified | `400 age_declaration_required` |
| Private storage buckets `media`, `avatars`, `branding` | Created | Supabase Storage |
| Git repository with source | Created | GitHub `divinetestimony20100-sudo/faithscroll` (private) |

## API v1 (Phase A subset)

Base: `https://yznnkqeceujobzvzasqa.supabase.co/functions/v1/api`

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/v1/health` | none | Liveness + legal status |
| GET | `/v1/config` | none | Public settings and feature flags |
| POST | `/v1/auth/register` | none (+ invite during hold) | Account creation |
| GET | `/v1/me` | JWT | Own profile and staff roles |
| POST | `/v1/owner/claim` | JWT + AAL2 | One-time Owner bootstrap |
| GET | `/v1/owner/launch-control` | staff | Legal hold and governance records |
| POST | `/v1/owner/launch-control` | Owner + AAL2 | Record legal review / change hold |

Errors: `{ error: { code, message } }` with `x-request-id`. Guard codes: `legal_hold` (423), `mfa_required`, `owner_required`, `staff_required`, `owner_account_required`, `bootstrap_token_invalid`, `invite_invalid`, `rate_limited` (429), `age_declaration_required`, `terms_required` (400).

## Database highlights

- `profiles` deliberately has **no religion, denomination, language or region fields**.
- `launch_control` (singleton): `legal_status`, `cameroon_processing`, `transfer_authorisation`, `dpia_completed`, `processing_register_completed`, `legal_review`.
- Governance tables ready for lawyer input: `legal_review_records`, `processor_contracts`, `processing_register`, `dpia_records`, `retention_policies` (7 seeded policies), `geographic_scope_rules` (cameroon_residents = blocked).
- `feature_flags`: all product modules off; `personalised_feed`, `ai_assistant`, `cloudflare_stream`, `r2_storage` default off.
- `audit_logs`: append-only (UPDATE/DELETE blocked by trigger, no grants).
- Rate limiting: `svc_consume_rate_limit` (hashed IP keys, 10 registrations/hour/IP).
- All tables have RLS; deny-by-default; client grants limited to self-profile and public flags/settings.

## Known gaps in Phase A (not silent)

1. Auth settings (email confirmation templates, SMTP provider, Google OAuth, MFA toggles) are Supabase dashboard/API-level; TOTP MFA is enabled by default in Supabase Auth, but production SMTP and Google OAuth need Owner-provided credentials (Phase B/E).
2. `ALLOWED_ORIGINS` secret not set until the web app origin exists.
3. Sentry projects not created — waiting for the Owner's EU organisation `faithscroll-eu`.
4. GitHub push performed via the connected account; CI workflows not yet added (Phase B).
5. Android apps, web app and Owner dashboard not started (Phase B/C).
6. Free plan: project pauses after inactivity and has no backups — upgrade to Pro ($25/mo) before launch (Phase E gate).
