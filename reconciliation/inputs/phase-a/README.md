# FaithScroll

Production Christian multimedia, creator and community platform. Authoritative requirements: **FaithScroll Master Build Specification V5.0** (owner-held PDF). Planning decisions and safeguards: the plan documents in the owner's workspace and the `docs/` folder.

## Repository layout

```
backend/supabase/migrations/   Versioned PostgreSQL migrations (applied in order)
backend/supabase/functions/api Phase A API Edge Function (Deno + TypeScript, supabase-js)
docs/                          Phase A report, owner bootstrap, API reference
.env.example                   Placeholder environment variables (never commit real secrets)
```

## Backend

- Supabase project `faithscroll-prod`, organisation `Tenessine`, region **eu-west-3 (Paris)**, project ref `yznnkqeceujobzvzasqa`.
- API base URL: `https://yznnkqeceujobzvzasqa.supabase.co/functions/v1/api`
- Edge Function `api` is deployed with `verify_jwt=false`; protected routes validate the Supabase JWT inside the function.
- Client-safe keys only (publishable/anon) belong in clients. The service-role key exists only in the Edge Function runtime.

## Legal hold (mandatory)

Law No. 2024/017 (Cameroon) Sections 48/49/32/73 — see the Legal Compliance Assessment. Until the Owner records a qualified legal review through `POST /v1/owner/launch-control` (Owner + TOTP MFA step-up), `launch_control.legal_status = 'hold'`:

- Public registration returns `423 legal_hold`.
- Only labelled test accounts (valid staging invite) and the one-time Owner account can be created.
- A database trigger (`private.enforce_launch_hold`) independently blocks real-member profiles.
- Gemini, Cloudflare Stream, R2, personalised feeds and messaging are disabled by feature flag.

## Applying migrations

Use the Supabase CLI (`supabase link --project-ref yznnkqeceujobzvzasqa`, then `supabase db push`) or the Manus Supabase integration. Migrations are written to be applied in filename order on an empty project.

## Deploying the API

`supabase functions deploy api --project-ref yznnkqeceujobzvzasqa --no-verify-jwt` or via the Manus Supabase integration. Optional secret: `ALLOWED_ORIGINS` (comma-separated list of exact web origins).
