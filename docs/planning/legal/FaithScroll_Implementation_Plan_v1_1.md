# FaithScroll — Implementation Plan v1.1 (revised with legal safeguards)

*Supersedes the 28 Dec 2026 draft plan. Region decision: **Paris (eu-west-3)**, subject to the safeguards below. No production processing of real user data until legal clearance.*

## 1. Decisions taken from your review

| # | Your instruction | Plan change |
| :-: | --- | --- |
| 1 | Specific legal assessment of Law 2024/017, Articles 5, 32, 48, 49, 73 | Done — see *FaithScroll Legal Compliance Assessment*. Section 48 prohibits religious-related data with no consent exception in the section; Section 49 requires prior authorisation; Section 73 compliance window ended 23 June 2026. |
| 2 | Identify features and data categories at risk | Full mapping in the compliance assessment (Section 2 there). Highest risk: viewing/likes/saves/follows, personalised feed, search history, comments/stories/messages, creator data, UI language, AI conversations. |
| 3 | Legal review as a mandatory gate; list authorisations | Hard **legal hold** in the backend (`launch_control`); Owner MFA step-up required to lift it, with a recorded legal review. Authorisations listed: prior processing authorisation (S19/S49), a Section 48 basis, transfer authorisation (S32), DPIA (S33), processing register (S29), processor contracts (S30), annual security report (S27(2)), breach notification (S22), parental-consent or 18+ policy. |
| 4 | Correct residency description | Primary database, Auth, Storage origin and backups in Paris; Edge Functions pinned to eu-west-3; Supabase support/telemetry/account processing, CDN delivery, Gemini (US), Sentry, email and hosting disclosed separately. |
| 5 | Confirm Sentry EU region | EU region exists (Frankfurt) but is chosen at organisation creation; the existing org is US. Free-plan availability is not documented (unverified). You create `faithscroll-eu`; US metadata list documented. |
| 6 | Gemini minimised and redacted; no religious-profile data to external AI | Assistant off by default; no identifiers, profile or history sent; redaction; no storage; blocked for Cameroon-resident users until legal review. |
| 7 | Cloudflare Stream disabled; R2 EU jurisdiction documented | Stream off (`media.video_provider="original"`). R2 configuration documented for later activation. |
| 8 | Keep Paris | Confirmed. |

## 2. Architecture (unchanged, with safeguards)

![FaithScroll architecture](/home/ubuntu/faithscroll_plan/architecture.png)

One owner-owned Supabase backend in **Paris** (PostgreSQL + RLS, Auth with email/password, Google, TOTP MFA, Storage, Realtime, pg_cron) with a TypeScript Edge Function API pinned to eu-west-3. Web (React SPA + Owner dashboard at `/owner`), FaithScroll Android (`com.faithscroll.app`) and the Owner Android app (`com.faithscroll.owner`) use the same versioned API. Provider adapters: storage (Supabase now, R2 EU later), video (original files now, Stream disabled), email, AI (Gemini, off by default).

New backend components: `launch_control` (legal hold), `processing_register` (S29 template), `dpia_records`, `processor_contracts` (S30 register of DPAs), `redaction` module for AI, `retention_jobs` (S11 schedule), `geographic_scope` check (S14), consent records with versioned policy texts, and an audit trail for every Owner approval action.

## 3. Database structure (additions and changes)

| Area | Change |
| --- | --- |
| Identity | **No religion/denomination, language or region fields.** UI language stored on device only. Age band and 18+ declaration stored (not date of birth). Consent records with policy version, timestamp, IP hash. |
| Content | Topic tags describe content (sermon, worship, Bible study) and are created by creators; they are not inferred for users. |
| Analytics | Per-post anonymous session tokens; **no user_id column in `analytics_events`**. Search queries not stored per user; aggregate table only after a minimum-bucket threshold. |
| Governance | `launch_control`, `legal_review_records`, `processing_register`, `dpia_records`, `processor_contracts`, `geographic_scope_rules`, `retention_policies`. |
| AI | `ai_usage` counts only (no prompts, no user content). `ai_requests` stores hashed request IDs and token counts for quotas. |

The rest of the model (social graph, posts/media, stories, banners, playlists, comments, messaging, notifications, creators, moderation, audit) is as in the draft plan.

## 4. Permission matrix (unchanged)

Owner, Admin, Moderator, Approved creator, Member and Visitor, enforced server-side. New privileged action: **lifting the legal hold** (Owner only, MFA step-up, recorded review). No Admin can lift it.

## 5. Phases (revised)

| Phase | Scope | Exit gate |
| --- | --- | --- |
| **A — Architecture & legal hold** | Supabase project (Paris), migrations, RLS, permissions, audit, **launch_control + legal hold**, processing register and DPIA templates, processor contract register, Auth configuration (TOTP MFA), storage buckets, Edge Function scaffold, GitHub repo, Sentry (EU org once created), secrets, CI checks | A03; legal hold blocks production signups (tested); staging test accounts work; architecture docs |
| B — Core product | Web shell, design system, Android shell, profiles (no religion/language fields), follow/requests, blocks/mutes, privacy, Home/Following/Friends feeds, composer and uploads (video, image, carousel, audio), playback, audience changes, search (aggregate-only), comments and ranking | A01, A02, A04–A17, tested with **test accounts only** |
| C — Operations | Creator applications (no religion questions), Studio, Owner dashboard and Owner Android, moderation, banners/announcements, stories/highlights, notifications, real dashboard, audit, settings/feature flags, emergency controls | A06, A18–A20, A25, A26 (test data) |
| D — Advanced | Messaging, playlists, Gemini assistant (off by default, redaction, quotas, kill switch), analytics definitions and creator analytics, sharing, export/erasure | A15, A21–A24 |
| E — Launch hardening & legal clearance | Security and API attack tests, accessibility, performance, restore test, Sentry alerts, legal pages, **legal review completed and recorded**, Cameroon processing authorised or geo-scope defined, signing/release docs, traceability matrix | A27–A30; legal gate recorded by Owner |
| F — Handover | Runbooks, owner guide, cost inventory, export/migration docs, known issues, risk register | Handover pack |

## 6. Legal hold behaviour (summary)

Production registrations and non-invited writes return `423 legal_hold` with a clear message while `launch_control.legal_status = "hold"`. Staging accounts (`is_test=true`) work fully and are labelled "Test data". The Owner lifts the hold only through the Owner app or dashboard with MFA step-up, supplying reviewer, firm, date, scope, documents and outcome. Every change is audited and cannot be deleted. Separate flags block Cameroon-resident processing and international transfers until the relevant authorisations are recorded.

## 7. Provider actions required from you (revised)

1. **Legal**: engage a qualified Cameroonian data-protection lawyer; obtain written advice on the questions in the compliance assessment; decide the launch scope (Cameroon blocked until authorised, or authorised). **Mandatory before production processing.**
2. **Sentry**: create organisation `faithscroll-eu` with EU data storage (verify Free-plan availability at creation) and reconnect the Sentry connector.
3. **Supabase**: approve one Free ($0) project in `Tenessine`, Paris (eu-west-3).
4. **Cloudflare**: leave Stream disabled. Enable R2 later and create an R2 API token (entered through a secure card).
5. **Gemini**: provide the production key as a Supabase Edge Function secret when the assistant is approved.
6. **Email**: choose an SMTP provider for production (EU region recommended).
7. **Domain** and **Google OAuth** client (as before).
8. **Android builds** from the Manus Dashboard after release checkpoints.
9. **GitHub**: accept the repository connection card.

## 8. Costs (unchanged)

Low ≈ $5–27/month (staging), expected ≈ $126–270/month (launch), high ≈ $575–1,000+/month (scale, excluding Manus). Stream costs apply only if enabled later. Legal review is a separate professional cost.

## 9. Honesty commitments

No fabricated metrics, health, moderation outcomes or compliance claims. The platform will not be described as "compliant with Cameroon law" until a lawyer confirms it. Staging data is always labelled. Any requirement that conflicts with law is recorded in the change log with alternatives, and you will be asked to approve the approach.
