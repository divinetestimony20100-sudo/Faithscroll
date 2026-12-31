# FaithScroll Phase B core architecture

## Scope and current state

The Master Build Specification V5.0 remains authoritative. The current app is an invite-only staging/auth foundation backed by the Paris Supabase project. It is not yet a production social network. This document defines the next implementation boundaries; it does not claim those product features exist.

Candidate-only migration `0007_profile_privacy_relationships.sql` and its Edge API handlers now implement the accepted public/private profile, follow-request, block and mute design. A clean local Supabase-compatible replay through migration 0007 and a loopback synthetic profile/relationship/Home-feed suite have passed. This verifies candidate-local behavior only. Migration 0007 and the handlers have not been applied or deployed to shared Supabase, and the web/Expo clients do not yet expose privacy or relationship controls. No client or product surface may assume these rules are active outside the candidate's verified local stack.

## Shared platform boundaries

All member, creator, moderator, and Owner clients use the same Supabase Auth identity, Paris Postgres database, private object storage, and server-side authorization rules. Browser and mobile clients receive only publishable keys. Service-role credentials remain in Edge Functions. The existing web starter MySQL/Drizzle models remain unused for FaithScroll product data.

Protected operations must authenticate the principal, evaluate role and resource scope on the server, apply privacy and moderation checks, and write an audit event for privileged changes. Client-side route guards improve navigation but never grant access. Owner functions keep their existing Owner and AAL2 checks. The member app must not expose Owner RPCs or bootstrap operations.

## Owner Management dashboard

The Owner experience is a separate private web dashboard plus a separate Android client. It shares backend services but has its own navigation, session-expiry behavior, and administrative API boundary. Staff role and fine-grained permission checks belong in Edge API handlers and PostgreSQL policies/RPCs. Every sensitive action requires step-up MFA when specified and an append-only audit record containing actor, action, target, result, reason, request id, and timestamp; avoid copying secrets or user free text into audit details.

The initial dashboard should be limited to existing real backend state: launch/legal status, service health, and audit-visible operational configuration. User counts, report queues, storage metrics, and creator analytics must display unavailable until their query and privacy rules exist. The owner modules to deliver later are dashboard, users/roles, creators, content, moderation/appeals, announcements/banners, settings, privacy-safe analytics, integrations, operations, and audit log. Do not render sample counts or fake controls.

## Profile and account settings

Existing self-service scope is username/display name/profile fields under the current RLS grants, with the current UI editing display name. The current stage adds Auth-based email change and password change controls to that view. Email changes must use Supabase Auth confirmation and retain the current address until the configured confirmation flow completes. Password changes use `auth.updateUser` and end the local session after success. These client actions require a staging-account round trip before being called end-to-end tested.

The candidate Edge API also exposes authenticated privacy settings and relationship operations through the new migration-0007 database predicates/RPCs. The loopback synthetic integration suite exercised these routes against the candidate-local database. Do not wire them into a user-facing web or native screen until the Edge artifact and migration are reviewed and their separate staging deployment/integration is authorized and verified; the current preview/shared endpoint is not established to serve them.

Do not add privacy toggles to the UI before the relationship/privacy migration is tested and applied. Do not expose `bio` or add new free-text fields while the Cameroon legal assessment is outstanding. Email, internal ids, status, age declaration, moderation state, and staff roles are never part of public profile cards.

## Feed, follows, and account visibility

Home, Following, and Friends are distinct server queries. Home may include only eligible content. Following is limited to permitted content from followed accounts. Friends is limited to mutual relationships. No unrelated recommendations may enter Following or Friends.

Feed eligibility is a single shared authorization predicate consumed by timeline, profile, search, comment, notification, share-link, and media-signing services. It considers account privacy, post audience, follow state, blocks, mutes, suspension, removal, and moderation state. Follow/request/block/mute behavior must use transaction-safe server functions. Client state must not directly promote a pending relationship or modify another user's setting.

## Media and storage

The existing Supabase `media` and `avatars` buckets are private. A media pipeline must create a post and upload intent server-side, validate creator eligibility and limits, issue a short-lived scoped upload token, then verify ownership, magic bytes, size, duration, dimensions, and allowed codec at completion. Store content metadata and processing state in Postgres. Idempotency keys prevent duplicate posts on retry. A post is visible only after validation, required processing, and moderation gates pass.

Media reads use authenticated requests or short-lived signed URLs. The Edge API must call the shared feed/media authorization function immediately before signing. Signed URLs must be short-lived and cannot outlive privacy changes, blocks, takedowns, or deletions by design; caches must be invalidated where supported. Stream and R2 remain disabled. This architecture alone does not authorize storage reads or imply that a media endpoint exists.

## Search, comments, messaging, notifications

Search indexes only records that are eligible at query time. Search results, previews, thumbnails, and creator labels re-check profile/post access; privacy changes and moderation removals must remove or invalidate indexed records. User, media, audio/sound, hashtag, and topic search are separate result types under one permission-aware API. Individual search history is not available to creators or Owner analytics.

Comments, reactions, saves, and shares are stored only as real user events. Counts derive from deduplicated events and show zero or unavailable when no verified event exists. Every interaction checks the post's current visibility, comment switch, block/mute relationship, and moderation status. Comments and reports need server-side rate limiting, tombstone/removal semantics, creator pin limits, and audit trail for moderation decisions.

Messaging is a later phase and remains disabled pending legal review. When authorized, message delivery, previews, push notifications, unread state, blocks, retention and deletion must all use recipient-specific server checks. Notifications contain the minimum text necessary and never reveal restricted content in push previews.

## Testing and release gates

Each module needs isolated PostgreSQL RLS tests and API tests for anonymous, unrelated authenticated, owner/staff, pending/accepted follower, blocked, muted, suspended, and removed-resource cases as applicable. Web UI tests should assert real API outcomes rather than mocked engagement. Android device tests follow only after native registration and confirmation redirects are approved. No production policy migration, deployment, publishing, or APK is included in this stage.
