# Phase B stage 3 — account settings and core architecture

**Date:** 2026-12-28

## Implemented

The authenticated web account view now displays the signed-in email and offers Supabase Auth email-change and password-change actions. Email change uses Supabase's confirmation flow; password change requires a 10-character minimum and matching confirmation, then signs out after success. Existing RLS-governed display-name editing remains unchanged. No privacy setting was added because the relationship/privacy migration has not been tested or applied.

A separate architecture document records the Owner dashboard security boundary and staged designs for feeds, relationships, media authorization, search, comments, messaging, and notifications. It explicitly identifies the untested privacy/relationship migration as a dependency and does not claim any of these modules are implemented.

## Verification

`pnpm check` passed. `pnpm test` passed with 7 files and 123 tests. `pnpm build` passed, with the existing Vite `/api/platform/config.js` and large-chunk warnings. This verifies compilation/build and the existing suite; it does not verify Supabase email/password updates end to end. No staging mailbox/account was supplied for live Auth flow testing.

## Outstanding

The current account screen still has no username edit, profile photo/banner, or privacy controls. Email-change delivery and password update require a staging-account round trip. Google OAuth, native registration, and native confirmation remain blocked by the previously recorded provider/redirect/API-origin dependencies. The privacy and relationship migration still requires isolated PostgreSQL testing and legal review before authorization to apply.

The Owner dashboard, feed, follow system, multimedia upload/playback, search, comments, messaging, notifications, and moderation interfaces are architecture only. No live database policy, migration, Edge Function, OAuth setting, deployment, public release, paid service, APK, or device test was changed or created. Legal hold and test-data-only restrictions remain active.
