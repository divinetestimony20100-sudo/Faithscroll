# FaithScroll GitHub transfer audit — 2026-12-31

## Result

The existing public repository contains the latest provisional candidate snapshot and the December 30 Creator Studio and Stories/Highlights verification record. This follow-up adds the omitted planning set and V5 master specification, restores the Phase A environment template in its preserved snapshot, updates the migration manifest through 0009, and publishes the Phase A baseline history as a separate branch.

The audit covers source and project documentation files. It does not count local build/runtime caches or upload backup Vite configurations. The candidate remains provisional. The legal hold remains active; this audit made no shared Supabase changes, deployment, telemetry, or real-user data processing.

## Repository and method

Target: [https://github.com/divinetestimony20100-sudo/Faithscroll](https://github.com/divinetestimony20100-sudo/Faithscroll), public, default branch `main`. The audited starting commit was `a5199342144e8a07095f81bacb6554f861be5308`, whose parent is the original Phase B scaffold `7cfa82971c035aa8dfa209580cfcf141b82b0bd5`.

A fresh authenticated clone of the repository was compared with the local Phase A backup, active Phase B workspace, reconciliation candidate, planning folder, and uploaded V5 specification. The comparison used relative paths, byte sizes, and SHA-256 values. The full path-and-hash crosswalk is `docs/TRANSFER_FILE_INVENTORY_2026-12-31.csv`.

The source inventory contains **635 safe file instances** across the five source groups below. The counts include overlapping copies of Phase B files in the active workspace and reconciliation candidate. The remote starting tree had **426 files**.

| Source group | Files checked | Transfer location |
|---|---:|---|
| Active Phase B workspace | 184 | `reconciliation/inputs/phase-b/` |
| Phase A backup | 10 | `reconciliation/inputs/phase-a/` |
| Provisional reconciliation candidate | 428 | Repository root |
| Planning and region/legal analysis folder | 12 | `docs/planning/` |
| Master Build Specification V5.0 PDF | 1 | `docs/specifications/` |
| **Total file instances** | **635** | |

The candidate’s generated `.cache` tree contains 93,708 files and approximately 4.08 GB of local runtime data. It includes disposable Supabase stack state, local environment files, credentials, logs, caches, and temporary test material. Those files were not uploaded. The 126 files in `.cache/verification` were inventoried by name and size; sanitized results remain in the committed verification report.

## File comparison results

Before the follow-up, **426 of 428** safe candidate paths matched GitHub byte-for-byte. The two absent paths are `vite.config.ts.bak` and `reconciliation/inputs/phase-b/vite.config.ts.bak`. They are inactive backup copies of a Vite configuration containing a Manus development debug collector that records browser console, network, and session-replay data to local logs. They were excluded rather than published as active-looking project files.

The current active Phase B workspace has 184 safe files. At matching root-relative paths, 169 were identical to the candidate’s GitHub files, 14 were newer/different candidate versions, and one `.bak` file was absent. The preserved Phase B snapshot matched 183 of 184 files exactly; its only exclusion is the same inactive debug-collector backup. The 14 differing active paths are preserved as the original Phase B inputs under `reconciliation/inputs/phase-b/`.

The Phase A backup had nine tracked baseline files and one untracked migration. Nine of its ten current safe files were already preserved. The missing `.env.example` was added byte-for-byte to `reconciliation/inputs/phase-a/.env.example`. Its values are placeholders except for the client-safe Supabase project URL; it contains no service-role key or other credential.

All **12** planning assets were absent and have been added under `docs/planning/`, including the implementation plans, legal and region analyses, architecture diagram, and chart images. The uploaded Master Build Specification V5.0 PDF was also absent and has been added under `docs/specifications/`.

Across the mapped file instances, the final crosswalk records **631 exact matches**, **one intentional manifest update**, and **three excluded backup-file placements**. The same Phase B `.bak` content appears in overlapping source roots, so the three excluded placements represent two unique repository paths. There are no other missing safe source or documentation files in the crosswalk.

## Documentation and latest development

The current candidate documentation already present on GitHub includes the Phase B milestone, V5 feature assessment, source reconciliation, candidate verification and acceptance reports, and the latest isolated database verification report. These documents record the December 30 final results:

- Creator Studio’s actual Chromium browser suite passed **20/20 checks** against the disposable local Supabase-compatible API, with browser API mocks disabled. The delayed initial-loading state, pagination failure/retry, deletion confirmation, private-object cleanup, cross-account denial, and legal-hold state were covered.
- Stories/Highlights passed **71/71 assertions** against disposable local Auth, PostgreSQL, private Storage, and the candidate Edge API. The report records moderation, audience, expiry, block, Highlight, signed-media, and Owner/legal-hold checks.
- The local verification report also records `pnpm check`, `pnpm test` (20 files, 230 tests), `pnpm build`, Expo TypeScript, candidate-pinned Deno checking, and `git diff --check` as passing at that checkpoint.

These are local synthetic results only. They do not verify shared Supabase, deployed Edge behavior, Android-device playback, legal compliance, or production readiness. The corresponding source includes `backend/supabase/migrations/0008_stories_highlights.sql`, `0009_stories_workflow_completion.sql`, the Stories API, web/mobile Stories and Creator Studio clients, server tests, media fixtures, `docs/PHASE_B_MILESTONE.md`, `docs/PHASE_B_FEATURE_ASSESSMENT_V5.md`, and `docs/ISOLATED_SUPABASE_DATABASE_VERIFICATION.md`.

No separate prior handover document was found in the inventoried project roots. This audit and its CSV crosswalk provide a handover record.

## Migration manifest and checksums

`reconciliation/source_manifest.json` previously ended at migration 0007. The GitHub copy now lists migrations 0001–0009 and records the current candidate API index SHA-256. The manifest states that the sequence was replayed only in the disposable local environment. It does not claim shared-project application.

| Migration | Bytes | SHA-256 | Status |
|---|---:|---|---|
| `0001_foundation_identity_audit.sql` | 5,832 | `f3404a06e2797fe3cac90f34b0740132168de0ea3a4a6c5395e51f7ae561f73f` | Local replay passed; remote state not checked |
| `0002_governance_legal_hold.sql` | 13,111 | `57a096037eb931bde5166f558e2c041d93330279bcdf516417c849ea5c253f4f` | Local replay passed; remote state not checked |
| `0003_api_rpcs_storage.sql` | 7,777 | `abc898fe8fb74e23d89cacb394adc74758bd23b0e9ea1438292ddcc4b9c38d09` | Local replay passed; remote state not checked |
| `0004_security_linter_fixes.sql` | 4,551 | `1594bfc4f5d884c23001c29dae6db892bcdcfbd6d6a56b0547466bec59e2db4c` | Local replay passed; provenance and shared application unverified |
| `0005_content_feed_media.sql` | 5,208 | `04e0083780c768b2b70ee16357f20d9e07ca4c10d665b0168356e29772b4d7eb` | Local replay passed; not applied to shared Supabase |
| `0006_owner_aal2_and_authorisation_fixes.sql` | 3,953 | `112082dc6e1b4c8dc7706cfdf1738653a6a315f8588afb285fd1fe795bde13fc` | Candidate-only local replay |
| `0007_profile_privacy_relationships.sql` | 12,917 | `d17a5b9749937aa9b309605ecd61710d5c9d2398bf80778e6339e847565d35a8` | Candidate-only local replay |
| `0008_stories_highlights.sql` | 5,787 | `09d189b6260c6309bbc7ff474261ed21e150f52f4761064e0a610bb06126020a` | Candidate-only local replay |
| `0009_stories_workflow_completion.sql` | 5,552 | `0c0fcd5f224b62aa25fe476949198e6cc39abb925ab6af3bc4900cf1fb8219cf` | Candidate-only local replay |

Migrations 0004 and 0005 remain unverified against shared Supabase. Migration 0004’s provenance and shared application status remain unresolved. No migration was applied during this audit.

## Git history and branches

The Phase A backup has one original commit: `b0aea849778415d16c4bd6d61bd192daa48b027f`, “Phase A: backend foundation (migrations, legal hold, API scaffold, docs).” Its tracked baseline contains nine files. The working tree also has a modified API `index.ts` and untracked migration 0004. The baseline history is preserved on the separate `phase-a-original` branch. The Phase A working-tree snapshot, including its modified API and migration 0004, is preserved under `reconciliation/inputs/phase-a/` on `main`.

The active Phase B workspace and reconciliation candidate share only the scaffold commit `7cfa82971c035aa8dfa209580cfcf141b82b0bd5`. Their later code and reports were working-tree changes rather than additional commits. The prior transfer commit `a5199342144e8a07095f81bacb6554f861be5308` preserves that scaffold as its parent. The local `reconciliation/2026-12-28` branch contains no separate committed history beyond the scaffold; its current candidate files are transferred in the `main` snapshot.

## Items intentionally not transferred

- The two inactive `vite.config.ts.bak` paths described above. They are backup files and contain a local browser/network/session-replay collector.
- The local `.cache` and `.tools` trees, disposable stack state, environment files, raw logs, and cache copies. These may contain credentials, signed URLs, or local-only runtime data. The public repository instead contains the sanitized milestone and verification reports.
- The uncommitted state of the Phase A and Phase B worktrees as Git history. Their safe file contents are preserved as snapshots, and the original Phase A commit history is preserved on `phase-a-original`.

The audit did not alter the original workspaces, repository visibility, legal hold, shared Supabase, deployment settings, or telemetry configuration. The final follow-up commit SHA is the `main` branch head containing this audit report; it is reported separately in the task response.
