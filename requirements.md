# FaithScroll product requirements

## Authoritative scope
The FaithScroll Master Build Specification V5.0 PDF remains the source of truth. This project record tracks decisions implemented in Phase A and Phase B without replacing the specification.

## Platform deliverables
- Public-facing FaithScroll React website, genuine installable Android application, and a separate private Owner Management Android app with secure web dashboard.
- All deliverables share the Paris Supabase backend, Auth, database, storage, and server-enforced permissions. The starter MySQL/Drizzle schema is not an application data source.
- Build feature flows end-to-end; do not report placeholder screens, decorative controls, or generated scaffolds as complete.
- Maintain source ownership and deliver usable architecture, operation, testing, and handover documentation.

## Mandatory legal and data safeguards
- Maintain a hard legal hold and staging/test-data-only use. Public registration and production real-person personal/religious-data processing are not allowed until the required qualified Cameroon legal review and authorizations are recorded.
- Do not put religious affiliation, denomination, language, region/origin, or inferred religious-profile fields into profiles. Treat bios, content, interactions, and community features as potentially revealing religious opinions/activities.
- Do not infer that consent alone resolves the Cameroon Law No. 2024/017 issues. Keep AI, personalization, messaging, Cloudflare Stream and R2 disabled pending their separate legal and privacy assessments.
- Use test accounts only; do not introduce real-person data. Keep secrets out of client bundles and source files. Only Supabase publishable credentials may be client-side.
- No paid service or upgrade without approval.

## Phase B auth and profile foundations
- Supabase-backed email/password sign-in, invite-only staged registration, email confirmation, password recovery/reset, and Google OAuth entry point.
- Profile data remains minimal and subject to RLS. Server-side roles and Owner actions are enforced by Supabase policies/RPCs and the API, not UI state.
- Do not claim Google OAuth or email delivery tested until provider credentials, redirects, templates, and a staging mailbox are available and a full round-trip succeeds.

## Integration verification
- GitHub source ownership/repository creation must be verified; preserve the Phase A source repository.
- Cloudflare R2/Stream remain disabled until legal and cost approval.
- Sentry must use the intended FaithScroll EU organisation only. Do not substitute the US `faithscroll` organisation.

## Work status
- Phase A database, Edge API, storage origin and legal hold are preserved in the separate Phase A repository.
- Phase B remediation migration 0004 has been applied to Supabase. See the current milestone report in `docs/PHASE_B_MILESTONE.md` for verified findings and outstanding items.
- Web project is an initialized React 19/Vite/TypeScript/Express starter. FaithScroll app data/auth is Supabase-based; starter MySQL/Drizzle remains unused.
- Expo and separate Owner-app foundations are staged separately; do not treat this web app as either Android deliverable.

## Current Phase B verification (2026-12-28)
- Expo native auth client uses SecureStore and the existing Supabase project; TypeScript compilation and Expo Doctor pass. No APK/device test; real auth flows remain unverified without a staging account.
- Preserve two native integration blockers: `/v1/auth/register` currently requires an allow-listed HTTP Origin and does not allow the native scheme; server-mediated email confirmation derives its redirect from the accepted Origin and has no approved native redirect contract. Do not bypass or weaken either control.
- Google OAuth and native recovery/reset round trips require owner-configured provider and redirect allow-list, plus a staging mailbox. Do not change these settings without approval.
- Web `pnpm check`, 123 tests across 7 files, and `pnpm build` pass; auth still lacks end-to-end staging-account verification.
- Supabase findings after migration 0004: leaked-password protection remains disabled; two authenticated SECURITY DEFINER Owner RPC warnings remain intentional and MFA/Owner-guarded; four service-only tables have no policies by design; two indexes are unused with sparse test data.
- Site analytics injection is disabled in the managed staging project. Legal hold remains active; no real-person data, public launch, paid provider, deployment or API change was made.

## Content and feed implementation constraints
- Content is potentially sensitive religious-expression data. During legal hold, accept only synthetic staging content from active `test` accounts; do not permit member-account publishing or public production access.
- Model video, single image, image carousel and audio posts with captions, media ordering, per-post audience, upload/processing state, ownership and moderation state. Keep media objects private; the browser never receives a permanent public object URL.
- All content records and visibility decisions are server-owned. The client uses authenticated API routes; service-role access stays in the Edge Function. Reject `friends` and `only_me` feed exposure until the approved privacy/relationship migration is security-tested and active.
- The Home feed may return only published, public synthetic test posts whose creator account is active. Following and Friends surfaces must stay absent until relationship semantics and privacy controls are implemented and verified.
- Do not invent views, likes, comments, shares or other engagement totals. Do not show content until the server reports a publishable moderation and media state.
- Official FaithScroll content remains Owner+AAL2-only. During legal hold, management may create synthetic drafts only; publication remains blocked. Owner functionality is not considered verified until an authorized staging Owner+AAL2 session passes the relevant checks.
- Keep video/audio processing and playback private until server-side file signature, size, duration, dimensions and ownership validation are implemented. Do not enable Stream, R2 or paid processing services without approval.
