# FaithScroll — Implementation Plan (from Master Build Specification V5.0)

## 1. Connected account verification (done 28 Dec 2026)

| Service | Result | Evidence |
| --- | --- | --- |
| GitHub | Accessible | Authenticated as `divinetestimony20100-sudo` via GitHub connector (GH_TOKEN, repo scope). No organisation; one unrelated public repo. Free-plan limitations: protected branches and private-repo secret scanning need GitHub Pro. |
| Supabase | Accessible | Organisation `Tenessine` (vvujtdnvoifuaqsrszqh). No projects yet. New project cost quoted: $0 (Free plan). Full tooling available: migrations, SQL, Edge Functions, keys. |
| Cloudflare | Partially accessible | Account reachable (KV/R2/D1 tools). R2 returns `10042 Please enable R2 through the Cloudflare Dashboard`. No Workers exist. Stream status cannot be queried with these tools; R2 being disabled suggests Stream is also not enabled. |
| Sentry | Accessible | User `divinetestimony20100-sudo`, organisation `faithscroll` (US region). Write scopes for projects, DSNs, alerts, monitors, dashboards. No projects yet. |
| Gemini | Available | A Gemini API key is available to the build environment. Production uses a server-side secret only (owner enters it via a secure input card / Supabase secret); it is never placed in source or clients. |

## 2. Architecture

![FaithScroll architecture](/home/ubuntu/faithscroll_plan/architecture.png)

**One production backend, three clients.** All business rules (authorisation, feed eligibility, publishing, moderation, analytics, AI) live in the backend. Web, Android and Owner app call the same versioned API and never duplicate security logic.

- **Supabase (owner-owned):** PostgreSQL with versioned migrations, Row Level Security as defence-in-depth, Supabase Auth (email/password, verification, recovery, Google OAuth, TOTP MFA, session revocation), Supabase Storage (private media buckets), Realtime (messages, notifications), pg_cron + pg_net for scheduled jobs (Story expiry, cleanup, aggregates, backups checks).
- **API layer:** Deno Edge Functions written in TypeScript (Hono router), deployed to the owner's Supabase project. Functions: `api` (versioned `/v1/*` REST API), `ai` (Gemini proxy), `webhooks` (media/processing callbacks), `jobs` (scheduled maintenance). Clients authenticate with the Supabase JWT; the API re-resolves role, permissions, block/mute, audience and moderation state on every request.
- **Provider adapters:** storage (`supabase` now, `r2` adapter when owner enables R2), video (`original` progressive playback now, `cloudflare-stream` adapter when owner subscribes), email (`supabase-smtp` now, `resend` adapter), AI (`gemini`). Switching is a platform setting, no client release.
- **Web:** React + Vite + TypeScript + Tailwind SPA in a Manus-managed project, published over HTTPS; source mirrored to the owner's private GitHub repository (`faithscroll`). The same app hosts the **Owner Web Dashboard** at `/owner` (server-checked staff permissions).
- **FaithScroll Android:** Expo SDK 58 / React Native / TypeScript (Manus Mobile project), package `com.faithscroll.app`.
- **FaithScroll Owner Android:** separate Expo application, package `com.faithscroll.owner`, same backend and API, staff-only screens (blocked server-side for non-staff).
- **Shared package:** API client, types, permission constants and design tokens shared by web and both Android apps (`packages/core`).

### Known platform deviations (disclosed, not silent)

1. **Android artefacts:** Manus builds APK (personal use) and signed AAB from the owner's Dashboard; signing keys are stored owner-side in the Dashboard and exportable. The build agent cannot click Build. Mobile source stays in a Manus-managed repository; a read-only mirror is pushed to the owner GitHub repo under `android/` for full ownership.
2. **Video transcoding:** without Cloudflare Stream, videos are served progressively from private storage with client-generated poster frames; adaptive renditions are not possible on Supabase Free/Pro storage. The Stream adapter is implemented and enabled by an owner setting.
3. **Upload size:** Supabase Free limits object uploads to 50 MB and pauses idle projects; Pro ($25/mo) removes this. R2 adapter removes the limit when R2 is enabled.
4. **Backups:** Supabase Free has no automatic backups. Launch requires Pro (daily backups, 7-day retention, PITR add-on optional). Documented as a launch gate.

## 3. Database structure (PostgreSQL, all tables with RLS + audit columns)

Identity: `profiles`, `auth_identities` (link table to `auth.users`), `roles`, `role_assignments`, `permissions`, `role_permissions`, `profile_links`, `account_settings`, `mfa_requirements`.
Social graph: `follows`, `follow_requests`, `blocks`, `mutes`, `friend_edges` (view of mutual follows).
Content: `posts`, `post_media`, `media_assets`, `video_metadata`, `image_metadata`, `audio_metadata`, `post_settings` (comments/downloads/duet/stitch), `captions` (subtitles/tracks), `post_captions` (text captions), `hashtags`, `post_hashtags`, `mentions`.
Stories: `stories`, `story_slides`, `story_slide_media`, `story_view_events`, `story_highlights`, `highlight_items`.
Banners: `banners`, `banner_placements`, `banner_assets`, `announcements`.
Playlists: `playlists`, `playlist_items`.
Engagement: `comments` (with `parent_id`, `kind` text/emoji/sticker/gif/video_reply, `pinned`, `held`, `status`), `reactions`, `likes`, `saves`, `share_events`, `creator_video_replies`.
Messaging: `conversations`, `conversation_members`, `message_requests`, `messages`, `message_delivery_events`.
Notifications: `notification_events`, `notification_deliveries`, `notification_preferences`.
Creators: `creator_applications`, `creator_status_history`, `guideline_versions`, `guideline_acknowledgements`.
Moderation: `reports`, `moderation_cases`, `moderation_actions`, `strikes`, `appeals`, `blocked_terms`, `copyright_claims`.
Analytics: `analytics_events` (append-only, event_id idempotent), `view_sessions`, `playback_events`, `search_events`, `post_metrics` (derived aggregate), `creator_metrics_daily`, `platform_metrics_daily`.
Governance: `platform_settings`, `feature_flags`, `audit_logs` (append-only, trigger-protected), `incident_records`, `maintenance_windows`.
Operations: `provider_health`, `upload_jobs`, `processing_jobs`, `webhook_events`, `backup_records`, `restore_tests`, `data_export_requests`, `account_deletion_requests`, `ai_usage`, `rate_limits`.

Common fields: `id uuid`, `created_at`, `updated_at` (UTC), `owner/actor_id`, `status`, `audience`, `deleted_at`, `version` for optimistic concurrency. API access checks audience/block/mute/privacy/moderation **at request time**.

## 4. Permission matrix (server-enforced, least privilege)

| Capability | Owner | Admin | Moderator | Creator | Member | Visitor |
| --- | :-: | :-: | :-: | :-: | :-: | :-: |
| Browse public feed / search / public profile | Y | Y | Y | Y | Y | Y |
| Create posts, comments, messages, stories, playlists | Y | Y | Y | Y | Y (member content rules) | N |
| Creator publishing (Studio, analytics) | Y | Y | N | Y (approved) | N | N |
| Review reports, moderate content | Y | Y (scoped) | Y (permitted actions) | N | N | N |
| Creator application review | Y | Y (scoped) | N | N | N | N |
| Manage users, suspend, role grants | Y | Y (scoped, cannot grant Owner) | N | N | N | N |
| Banners, announcements, settings, feature flags | Y | Y (assigned scope) | N | N | N | N |
| Platform analytics, exports | Y | Y | N | own only | N | N |
| AI configuration, kill switch | Y | N | N | N | N | N |
| Audit log, operations, restore | Y | read | N | N | N | N |

Owner (`faithscroll`) is provisioned by a one-time server-side bootstrap token stored in Supabase Vault, requires TOTP MFA, and is never granted by a client request.

## 5. Development phases (spec §2.2)

| Phase | Work | Exit gate (acceptance IDs) |
| --- | --- | --- |
| A — Architecture | Supabase project, migrations (schema, RLS, permissions, audit), auth config, storage buckets, Edge Functions scaffold, owner bootstrap + MFA, GitHub repo, Sentry projects, secrets, CI checks, architecture docs | A03, A27 scaffold, staging environment live |
| B — Core product | Web shell + design system, Android app shell, profiles, bio links, follow/requests, blocks/mutes, privacy, Home/Following/Friends feeds, composer + upload pipeline (video, image, carousel, audio), playback incl. landscape + full screen, audience changes, search, comments + ranking | A01, A02, A04–A15, A16–A17 |
| C — Operations | Creator applications + Studio, Owner dashboard + Owner Android, moderation (reports, actions, strikes, appeals, blocked terms, copyright), banners/announcements, stories + highlights, notifications/activity, real platform dashboard, audit log, settings/feature flags, emergency controls | A06, A18–A20, A25, A26 |
| D — Advanced | Messaging (requests, who-can-message), playlists, stories reuse, Gemini assistant proxy (limits, quotas, kill switch), analytics definitions + creator analytics, sharing, exports | A15, A21–A24 |
| E — Launch hardening | Security review + API attack tests, accessibility pass, performance (lazy media, pagination), backup/restore runbook + restore test, Sentry alerts, legal pages, signing/release docs, traceability matrix | A27–A30, all Critical/High fixed |
| F — Handover | Runbooks (deploy, rollback, incident, backup, restore, maintenance), owner guide, cost inventory, data export/migration docs, known issues + risk register | Handover pack delivered |

## 6. Estimated provider costs (USD/month, to be confirmed against live billing)

| Provider | Low (staging) | Expected (launch ~1k users) | High (10k+ users, heavy video) |
| --- | --- | --- | --- |
| Supabase | $0 Free | $25 Pro | $60–120 (Pro + compute) |
| Cloudflare R2 (egress-free) | $0–2 | ~$1–3 | ~$10 |
| Cloudflare Stream ($5/1,000 min stored, $1/1,000 min delivered) | $0–5 | ~$30 | ~$250+ |
| Sentry | $0 Free | $26 Team | ~$80 Business |
| Gemini 2.5 Flash | ~$5–20 | ~$20–60 | ~$150–400 |
| Transactional email (Resend) | $0 Free | $20 | $20–80 |
| Cloudflare DNS | $0 | $0 | $0 |
| GitHub | $0 Free | $4 Pro (protected branches) | $4–21 |
| Android builds | Manus plan | Manus plan / EAS ~$99 optional | Manus plan / EAS |
| Manus hosting/backend runtime | per owner plan | per owner plan | per owner plan |
| **Total (excluding Manus)** | **~$5–27** | **~$126–270** | **~$575–1,000+** |

## 7. Owner actions genuinely required

1. Approve creating one Supabase project (Free, $0) in organisation `Tenessine`, region London `eu-west-2` (change if you prefer another region).
2. Cloudflare: enable R2 in the Cloudflare Dashboard and create an R2 API token (Object Read & Write for a `faithscroll` bucket); subscribe to Stream if adaptive video is wanted now. Both optional for build; needed for production media scale.
3. Supabase: upgrade to Pro ($25/mo) before public launch for backups, larger uploads and no idle pausing.
4. Email: choose an SMTP provider (e.g. Resend) for production verification/reset emails; add its API key through a secure secret card. Supabase default SMTP is rate-limited (staging only).
5. Google sign-in: create Google OAuth client and enable the provider in Supabase Auth (client ID + secret entered in Supabase, not chat).
6. Gemini: enter the production Gemini API key as a Supabase Edge Function secret (secure card or Supabase dashboard).
7. Domain: provide the production domain name and DNS access (Cloudflare DNS supported).
8. Android: click Build (APK/AAB) in the Manus Dashboard after each release checkpoint; create a Google Play Console account for store release.
9. Legal: review of Privacy Policy, Terms, Community Guidelines, age policy (proposed 13+ with age declaration and safeguarding escalation) by a qualified adviser for UK/EU.
10. GitHub: accept the repository connection card to create a private `faithscroll` repo under your account.

## 8. Honesty rules applied

No fabricated counts, analytics, health or moderation outcomes. Every displayed number comes from an API endpoint backed by real event rows. Staging data is labelled. Features that cannot be completed are reported as blocked/deferred with reason, never silently dropped.
