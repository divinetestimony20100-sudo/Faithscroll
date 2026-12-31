# FaithScroll architecture and design

## Current architecture

The web deliverable is the existing managed React 19 + Vite + TypeScript client, with its Express/tRPC starter server available for application-specific endpoints. FaithScroll business data, Auth and storage use Supabase project `yznnkqeceujobzvzasqa` in Paris (`eu-west-3`). The starter's MySQL/Drizzle schema and data helpers are not used for FaithScroll records. The Supabase Edge Function `api` is the trusted business API for invite-only registration and Owner operations; browser/mobile clients use Supabase's public publishable key only for Auth and RLS-governed self-service access. Service-role credentials remain exclusively in the Edge Function environment.

The existing Phase A Supabase project and source remain authoritative: `/home/ubuntu/faithscroll_phaseA_repo_backup` is preserved and contains migrations 0001–0004 plus the deployed API source. The managed web workspace is `/home/ubuntu/faithscroll`; changes here do not overwrite the backup. No R2, Stream, paid provider, or public deployment is enabled. The legal hold remains in force. The owner selected Sentry organization `faithscroll-fc`; its four staging projects exist, but application DSNs are not set and no events have been sent.

The Android application is a separate Expo deliverable using the same Supabase Auth/API/RLS contract, not the web starter's MySQL tables. A distinct Owner Android app and secure web dashboard will use its own client boundary and Owner/MFA server checks while sharing the same backend. Native app initialization/build and production distribution are separate gated tasks; this website cannot stand in for either native app.

## Visual direction

Three distinct options were considered: **Editorial devotional** — paper, ink and restrained brass, prioritising long-form reading (0.07); **Quiet sanctuary** — cool stone, deep blue and generous whitespace, prioritising calm navigation (0.06); **Community journal** — warm clay and forest green, prioritising personal expression (0.05). The chosen direction is **Editorial devotional**, sampled from the low-probability options because the product needs legible, contemplative media browsing rather than a conventional social feed.

- **Design movement:** Contemporary editorial publishing informed by book typography and devotional marginalia.
- **Core principles:** Readability before novelty; restrained sacred symbolism; explicit privacy and legal status; clear action and feedback.
- **Color philosophy:** Warm parchment softens long reading sessions; dark ink carries hierarchy; muted olive signals groundedness; a small brass accent is reserved for emphasis rather than decoration.
- **Layout paradigm:** A reading column with a narrow persistent navigation rail on wide screens; stacked editorial sections on mobile; no engagement metrics or fake feeds.
- **Signature elements:** Fine rule dividers; chapter-like section labels; subtle olive/brass folio markers.
- **Interaction philosophy:** Forms identify exactly what happens next; errors explain recovery; unavailable functions are plainly disabled or omitted, never decorative.
- **Animation:** Short, low-motion opacity/position transitions only; respect reduced-motion preferences; no looping ambient motion.
- **Typography:** System sans for controls and data; a high-legibility serif for editorial headlines and reading surfaces; maintain WCAG contrast and scalable type.
- **Brand essence:** A considered Christian media platform for readers and creators, distinct through thoughtful publishing and accountable operations. Personality: grounded, welcoming, trustworthy.
- **Brand voice:** Clear and unhurried. Example: “Stories and teaching, held to a higher standard.” “This service is still in a legally restricted staging period.”
- **Wordmark:** A custom future wordmark may pair a simple open-page line motif with a typographic FaithScroll name; do not use an off-the-shelf cross or claim licensed assets.
- **Signature brand color:** Olive ink, `#52624A`.

## Authentication and profile boundaries

The web client uses `@supabase/supabase-js` and Supabase Auth sessions; profile reads/edits are constrained by the existing RLS policies. New accounts use the Edge registration API, which must require a valid staging invite while legal hold is active. Sign-in, email confirmation and password recovery are Supabase Auth functions. Google OAuth remains provider-configuration dependent. No religious-affiliation, denomination, region/origin, UI-language or inferred-interest profile data may be collected. Do not store a user bio until the legal review permits assessment of free-text risk.

The Expo app now shares the same project URL/publishable key, Auth session, invite-registration Edge endpoint and RLS-governed `profiles` query; it stores the Supabase session through Expo SecureStore and handles native OAuth/recovery callbacks with the `faithscroll://` scheme. The app does not issue Owner privileges or write business data directly outside the existing client policies. Native registration is intentionally blocked by the current Edge API Origin allow-list, and native email confirmation has no approved redirect contract: current registration requires an accepted Origin and derives its confirmation URL from that Origin. Do not work around this in the client. Google OAuth and native recovery links remain unverified until the owner approves and configures provider/redirect settings and provides a staging mailbox. Do not deploy server or provider changes as part of this client work.

## Privacy, observability and hosting

Use staging/test accounts and minimal synthetic test content only. Keep API errors and monitoring metadata free of access tokens, email addresses, free-text content and religious-profile data. Sentry's staging initializers default disabled without an environment DSN; they suppress identity, request data and breadcrumbs. Tracing, replay and logs are off pending legal/privacy review. Use only the owner-confirmed EU organization `faithscroll-fc`; DSNs remain unset pending separate approval for synthetic test telemetry. Supabase's Paris database/Auth/storage origin does not imply all support, email, telemetry or network delivery data resides in France. Keep all analytics feature flags off unless actual, reviewed analytics are implemented.

The app is preview-only while legal hold applies. No automatic public deployment is enabled. GitHub repository creation remains an external blocker. The Sentry Deno project is not instrumented pending verification that the Supabase Edge runtime supports the beta Deno SDK. Do not add production DSNs, upload source maps, or deploy while the legal hold applies.

## Content, feeds and media boundary

Content tables are private server-owned records. The browser and Expo clients call authenticated Supabase Edge API routes; they do not query or mutate content tables directly. The Edge API uses the service-role client only after verifying the user token and active profile. While legal hold is active, content writes are limited to active staging `test` accounts and Owner+AAL2 can create synthetic official drafts only. Official publication is denied while legal hold is active.

The content model covers video, single-image, image-carousel and audio posts. It tracks media order, upload state, moderation state, author ownership, audience and idempotency. The existing `media` bucket is private with an existing 50 MiB object cap and allow-listed MIME types. New upload paths are server-generated and scoped to the authenticated author and post. Downloads use short-lived signed URLs issued after server-side checks; permanent public object paths are not returned.

The initial Home feed is limited to published public posts from active staging test accounts. The current schema has no tested privacy or relationship model. Following and Friends feeds, private/friends audience reads, account privacy, blocks and mutes remain unavailable until the accepted migration is tested in an isolated PostgreSQL environment and separately applied with authorization. Neither UI nor API may infer that these controls are already active.

Image posts may become publishable only after server-side storage metadata and file-signature checks. Video and audio remain in a non-playable processing state until server-side duration and media inspection exist. No external transcoder or paid media service is enabled. Engagement totals are omitted unless backed by real events. Owner official-content APIs reuse the same Owner+AAL2 guard; the Owner interface must not offer privileged controls before its staging authorization is verified.
