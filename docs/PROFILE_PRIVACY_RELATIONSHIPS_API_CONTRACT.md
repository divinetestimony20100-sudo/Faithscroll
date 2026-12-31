# Candidate Profile Privacy and Relationships API Contract

**Status:** Candidate-only contract for migration 0007 and the un-deployed Edge API. These routes are not confirmed on the Preview or shared Supabase endpoint. Client screens must show live server errors and must not assume an operation succeeded until the response confirms it.

## Shared request rules

All routes below are under `${FAITHSCROLL_API}` (`/functions/v1/api`). They require a signed-in access token and the public/publishable Supabase key in request headers:

```http
apikey: <publishable-key>
Authorization: Bearer <current-access-token>
Content-Type: application/json   # for PATCH/POST
```

The server derives the actor exclusively from the validated bearer token. Clients must not send `user_id`, actor IDs, role claims, or another account's settings. Privacy/profile/relationship routes and ordinary signed-media reads require an active, non-deleted `account_kind=test` profile. Relationship targets must also be active, non-deleted test profiles with usernames matching `[a-z0-9_]{3,20}`. The exception is official-content preview, which uses the existing Owner+AAL2 authorization and requires the caller to be the official post author. These are staging-only guards, not production onboarding rules.

Successful responses use JSON. Error responses follow the Edge API envelope `{ "error": { "code": "...", "message": "..." } }`. Client state changes only after an HTTP success response; failed or unavailable APIs retain prior UI state and show an error.

## Routes

| Method and path | Request | Successful response | Authorization/visibility |
|---|---|---|---|
| `GET /v1/me/privacy` | None | `{ "privacy": { "is_private": boolean } }` | Authenticated active test account; self only. |
| `PATCH /v1/me/privacy` | Exactly `{ "is_private": boolean }` | Same privacy envelope | Self only. Unknown/extra fields or non-boolean value return `400 invalid_privacy_setting`. |
| `GET /v1/profiles/:username` | None | `{ "profile": { "username", "display_name", "is_private" } }` | Authenticated active test account. Blocked relationships and non-followers of private accounts receive `404 profile_not_found`; the card omits IDs, email, bio, role, moderation and age fields. |
| `GET /v1/me/relationships/requests` | None | `{ "requests": [{ "id", "requester_id", "created_at", "requester": { "username", "display_name" } }] }` | Inbound pending requests for caller only; maximum 100. |
| `GET /v1/me/relationships/following` | None | `{ "following": [{ "created_at", "followed": { "username", "display_name" } }] }` | Accepted follows created by caller only; maximum 500. |
| `GET /v1/me/relationships/outgoing-requests` | None | `{ "requests": [{ "id", "created_at", "target": { "username", "display_name" } }] }` | Pending requests created by caller only; maximum 100. |
| `GET /v1/me/relationships/blocked` | None | `{ "blocked": [{ "created_at", "blocked": { "username", "display_name" } }] }` | Accounts blocked by caller only; maximum 500. |
| `GET /v1/me/relationships/muted` | None | `{ "muted": [{ "created_at", "muted": { "username", "display_name" } }] }` | Accounts muted by caller only; maximum 500. |
| `POST /v1/relationships/:username/:action` | Empty JSON object `{}` | `{ "relationship": { "state": string } }` | Actor is caller. Actions are `follow`, `unfollow`, `accept`, `reject`, `block`, `unblock`, `mute`, `unmute`. Target must be an active test account; self-target is rejected. |
| `GET /v1/content/assets/:asset_id/url` | None | `{ "url": "<signed URL>", "expires_in": 300 }` | Asset must be ready, its `owner_id` must equal the post author, and its path must be correctly bound. Ordinary reads require an active test profile, `svc_can_view_feed_author=true` before signing, and a post eligible for the caller or owned by that caller. Official-owner preview requires Owner+AAL2 and caller ownership of the official post; this is the visibility-predicate exception. |

### Action outcomes and effects

- `follow`: returns `following` for a public account or `requested` for a private account. A pending request does not grant private-profile visibility.
- `unfollow`: returns `not_following`, removes an accepted directed follow and cancels caller's pending request to that target.
- `accept` / `reject`: target-account owner acts on an inbound request from the path username. Outcomes are `following` or `rejected`; missing pending request returns `404 follow_request_not_found`.
- `block`: returns `blocked`; removes follows in both directions and cancels pending requests in both directions. Block is a bidirectional privacy barrier.
- `unblock`: returns `unblocked`; does not restore follows.
- `mute` / `unmute`: return `muted` / `unmuted`; mute suppresses the target's Home feed content for the caller but does not hide an otherwise visible profile.

Known application errors include `401` unauthenticated, `403 test_account_only` or `relationship_blocked`, `404 profile_not_found`/`follow_request_not_found`, and `400 invalid_privacy_setting`/`invalid_relationship_target`/`invalid_relationship_action`. Clients should display generic safe messages and should not reveal whether a hidden profile is blocked or private when its profile-card lookup returns 404.

## Cross-surface enforcement

- Profile cards are produced through `svc_get_profile_card`, whose database predicate denies either-direction blocks and non-followers of private accounts.
- Home feed rows and direct signed-media URL requests call `svc_can_view_feed_author` before returning author content or producing a signed URL; predicate errors fail closed. The only bypass is the existing Owner+AAL2 official-content preview when the caller is the official post owner. Muting suppresses feed/media access; it does not independently deny the profile card.
- Signed read URLs last 300 seconds. They are bearer URLs: a URL already issued may remain usable until expiry even if a follow is removed, the account is blocked, or privacy changes. Immediate revocation and recipient binding are not implemented or verified.
- The authenticated client cannot query relationship tables or invoke service-only RPCs directly. User-specific lists are server-side and filter by the validated caller ID.
- This candidate currently has no Following/Friends feed handlers. Search, comments, notifications, messaging, share links, profile media collections, and account deletion do not yet have verified relationship checks. Do not imply they are protected by this API.

## Verification boundary

On 2026-12-29 the candidate-local Supabase-compatible stack clean-replayed migrations 0001–0007 and the synthetic loopback Edge/API suite passed **56/56** checks. It exercised unauthenticated list denial, caller-scoped inbound/outbound/following/blocked/muted lists, non-target approval denial, private pending/accepted profile and Home visibility, and pending/accepted/blocked/muted signed-media authorization. The first expanded run was **55 passed, 1 failed** because its reject test supplied account A's handle instead of the actual requester C; the fixture was corrected, the database was clean-reset, and the final run passed 56/56. Web and Expo API-client contract tests are in the root Vitest suite; the final full suite passed **174/174**.

The web/Expo controls are implemented against this contract and remain candidate code only. Root/Expo TypeScript checks and Deno `check` passed; a production web build and an Expo Android JS bundle export passed. No browser or Android device interaction test was run for these new controls. No shared project, deployment, real-person data, paid service, or legal-hold change occurred. Local API verification is not evidence that the same operations are deployed or connected on Preview/shared Supabase.
