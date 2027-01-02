# Candidate migration chain: local ordering only

Migrations **0001–0011** replayed in numeric dependency order in the disposable candidate-local Supabase stack. Migration 0012 is a new candidate-only comments/interactions stage and has not been replayed or database-verified. None has been applied to shared or hosted Supabase.

1. `0001_foundation_identity_audit.sql` — Phase A source; defines profiles, audit foundation and `private.touch_updated_at()`. Locally replayed.
2. `0002_governance_legal_hold.sql` — Phase A source; depends on the Phase A foundation and update helper. Locally replayed; the legal hold remains active.
3. `0003_api_rpcs_storage.sql` — Phase A source; adds RPC and Storage declarations. Locally replayed; the Owner RPC runtime issue is corrected by candidate-only migration 0006.
4. `0004_security_linter_fixes.sql` — recovered Phase A working-tree file; locally replayed. Provenance and shared application status remain unverified. Preserved byte-for-byte.
5. `0005_content_feed_media.sql` — active Phase B working-tree file; locally replayed. It remains unapplied to shared Supabase.
6. `0006_owner_aal2_and_authorisation_fixes.sql` — candidate-only remediation; locally replayed. It casts nullable authorisation arguments before enum `COALESCE` and requires AAL2 in direct audit-log RLS. It preserves migrations 0001–0005 and is not approved for shared application.
7. `0007_profile_privacy_relationships.sql` — candidate-only privacy and relationship foundation; locally replayed. Shared application remains unverified and unauthorized.
8. `0008_stories_highlights.sql` — candidate-only Stories/Highlights foundation; locally replayed. Its feature flag remains disabled outside disposable tests.
9. `0009_stories_workflow_completion.sql` — candidate-only Stories/Highlights workflow completion; locally replayed.
10. `0010_playlists.sql` — candidate-only playlist schema and RPCs; locally replayed. The `playlists` feature flag is disabled outside disposable tests.
11. `0011_unified_search.sql` — candidate-only privacy-aware search tags, indexes and service-role RPC; locally replayed. Search defaults to disabled and was restored to disabled after local SQL and browser verification.
12. `0012_comments_interactions.sql` — new candidate-only service-role comments, reactions, pinning and append-only moderation-audit schema. The pre-existing `comments` feature flag remains seeded false; this migration does not alter legal status. The local rollback-safe verifier has not yet been run.

The prior clean local reset/replay used `--no-seed`; the final CLI migration list showed 0001–0011 present in both local files and the local database ledger. Migration 0012 is not part of that replay evidence. `ORDER_AND_STATUS.md` itself is skipped because it is not a timestamped SQL migration. The search SQL integration verifier passed, leaving the search flag disabled and `legal_status=hold` unchanged.

This ledger is evidence for local application only. It does not establish migration provenance, canonical status, authorization to apply, or deployment to the Paris/shared project. Keep the candidate provisional, preserve the legal hold, and do not claim production readiness.
