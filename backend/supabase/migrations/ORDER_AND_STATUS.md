# Candidate migration chain: local ordering only

The six migrations below replayed in numeric dependency order in the candidate-local isolated Supabase stack. None has been applied to shared or hosted Supabase.

1. `0001_foundation_identity_audit.sql` — Phase A source; defines profiles, audit foundation and `private.touch_updated_at()`. Locally replayed.
2. `0002_governance_legal_hold.sql` — Phase A source; depends on the Phase A foundation and update helper. Locally replayed.
3. `0003_api_rpcs_storage.sql` — Phase A source; adds RPC and Storage declarations. Locally replayed; the Owner RPC runtime issue is corrected by candidate-only migration 0006.
4. `0004_security_linter_fixes.sql` — recovered Phase A working-tree file; locally replayed. Provenance and shared application status remain unverified. Preserved byte-for-byte.
5. `0005_content_feed_media.sql` — active Phase B working-tree file; locally replayed. It remains unapplied to shared Supabase.
6. `0006_owner_aal2_and_authorisation_fixes.sql` — candidate-only remediation; locally replayed. It casts nullable authorisation arguments before enum `COALESCE` and requires AAL2 in direct audit-log RLS. It preserves migrations 0001–0005 and is not approved for shared application.

The local migration ledger is evidence for local application only. A successful scratch replay does not establish provenance, canonical status, or deployment to the Paris/shared project. Keep the candidate provisional.
