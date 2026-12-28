# Owner bootstrap (one-time)

Owner username: `faithscroll`. Authority is granted server-side only by the bootstrap RPC, which requires a one-time token **and** an MFA (TOTP, AAL2) session.

## Steps

1. **Register the Owner account** — `POST /v1/auth/register` with your own email and password, `username: "faithscroll"`, and `invite_code` = the one-time Owner invite (stored in the owner's credentials file; valid 72 hours, single use).
   Expected: `201 { account: { account_kind: "owner_staff" } }`.
2. **Sign in** with the Supabase Auth password grant to obtain a session.
3. **Enrol TOTP MFA** in Supabase Auth (`auth.mfa.enroll({ factorType: "totp" })` from any Supabase client using the publishable key), scan the QR code, and verify to obtain an **AAL2** session.
4. **Claim the Owner role** — `POST /v1/owner/claim` with `Authorization: Bearer <AAL2 access token>` and body `{ "token": "<bootstrap token>" }`. Expected: `{ "ok": true, "role": "owner" }`. The token is consumed and audited (`owner.bootstrap.claim`).
5. **Record the legal review** when available — `POST /v1/owner/launch-control` (Owner + AAL2) with `legal_status`, `reviewer_name`, `firm`, `review_date`, `scope`, `outcome`, `conditions`, `document_refs`, `cameroon_processing`, `cameroon_authorisation_ref`, `transfer_authorisation`. Leaving the hold without a recorded review is impossible (database trigger).

## Security notes

- If either credential is lost before use, the Owner can revoke it: `update public.staging_invites set revoked_at = now() where kind = 'owner';` and `delete from public.owner_bootstrap_tokens where used_at is null;`, then generate new ones.
- Never paste the token or invite into public channels. Delete the owner credentials file after use.
- Later owner sign-ins require email/password + TOTP. Session revocation is available in Supabase Auth.
