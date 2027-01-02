# FaithScroll isolated local Supabase test environment

**Purpose:** Recreate a disposable Supabase-compatible environment for synthetic FaithScroll development and testing. This setup does not link to or configure a hosted project. It is not production verification.

## Environment design

The repository pins Supabase CLI **3.8.0** and its native-service lock in `pnpm-lock.yaml` and `backend/supabase/supabase.lock`. The lock records checksummed Linux ARM64 service artifacts and marks service resolution as `unlinked`. The local project ID is `faithscroll-local-test`.

The native runtime was selected for this Ubuntu ARM64 host because it runs without Docker or Podman. The Supabase CLI documents this native runtime as experimental. Unlike its Docker runtime, native services are host processes, so this repository starts the stack inside a Linux network namespace that contains only loopback and has no IPv4 or IPv6 default route.

`scripts/local-supabase.sh` is the required entry point for service lifecycle and test commands. It refuses a linked project reference or Supabase project env file, removes common hosted Supabase, database, application, and Sentry variables from child processes, disables CLI telemetry and update checks, and keeps CLI state inside the checkout. Startup output that could contain keys is discarded; status output is sanitized. Do not invoke the CLI with `--remote`, `--linked`, or a hosted project reference.

## Requirements and first setup

Use Ubuntu 22.04 or later on Linux ARM64 or AMD64, `tar`, `iproute2`, `sudo` permission for `ip netns`, Node.js supported by the repository, pnpm, Python 3, and ffmpeg with `libx264` if regenerating the MP4 fixture. Run commands as the unprivileged checkout owner. The wrapper uses non-interactive `sudo` only to create and remove the namespace.

From the repository root:

```bash
pnpm install --frozen-lockfile
pnpm exec supabase --version
./scripts/local-supabase.sh install
./scripts/local-supabase.sh net-create
./scripts/local-supabase.sh start
./scripts/local-supabase.sh write-env
./scripts/local-supabase.sh stop
./scripts/local-supabase.sh start
./scripts/local-supabase.sh status
./scripts/local-supabase.sh reset
```

The version command should report `3.8.0`. Dependency installation and `local-supabase.sh install` may download the lockfile-pinned packages and checksummed Supabase runtime artifacts. These are setup-time downloads. They do not start Supabase or access a FaithScroll hosted project. The artifact install is deliberately separate from the runtime namespace because it needs access to the public artifact sources.

`start` launches the native stack in the isolated namespace. The API and other enabled services bind to loopback there. Ports can vary; read the sanitized `status` output rather than hardcoding ports. Studio, Mail, Analytics, and Pooler are excluded. Studio, Analytics, and local SMTP are also disabled in `backend/supabase/config.jsonc`.

`reset` replays repository migrations with `--no-seed`. Migrations 0001–0009 were applied successfully in this disposable stack. No Auth user is created by this setup sequence. The CLI can report non-migration files, such as `ORDER_AND_STATUS.md`, as skipped; only migration files are applied.

## Local app environment files

`write-env` creates `.env.local` at the repository root, `mobile_app/.env.local`, and `backend/supabase/functions/.env`. It only accepts an HTTP loopback project origin and a browser-safe publishable key. The two app files receive `VITE_*`/`EXPO_PUBLIC_*` values and explicit local-only flags; the Functions file contains only `ALLOWED_ORIGINS=http://127.0.0.1:3000`. All three files are mode `600`, ignored by Git, and protected by a generated-file marker. The generator refuses to overwrite any non-generated file.

None of the three files contains a service-role key or Supabase secret key. Do not copy keys from CLI status output into an app env file. Do not commit any of these private env files. Restart the local stack after creating or changing the Functions env file so the Edge Runtime reloads the CORS allowlist.

When `ALLOWED_ORIGINS` is explicitly configured, it is authoritative: the legacy preview-origin fallback is not added, and wildcard matching is not accepted. The verified local preflight returns `204` and allows only `http://127.0.0.1:3000`.

Web and Expo now require explicit URL and publishable-key environment values. There is no shared-project or hosted fallback. When the local-only flag is set, the shared URL validator accepts only HTTP origins on `127.0.0.1`, `localhost`, or `::1`. It rejects a missing or malformed URL and URLs with credentials, a path, query, or fragment. `server/supabase_url.test.ts` covers these cases.

The wrapper blocks outbound connections for commands run through `local-supabase.sh run`. Keep the wrapper in use for every app server, test runner, browser, and other runtime process. The host browser and external browser services are not inside this namespace. Do not use a tunnel, public preview, hosted Supabase URL, or external browser service to reach this stack.

## Synthetic media fixtures

The committed fixtures live in `backend/supabase/tests/fixtures/story-media/`. The WAV is a two-second, mono 44.1 kHz 16-bit 440 Hz tone. The MP4 is a two-second synthetic test pattern with an embedded 660 Hz tone. `manifest.json` records file sizes and SHA-256 hashes. Its identity labels use the reserved `example.invalid` domain. The fixtures contain no real people, recordings, or user data.

To regenerate them:

```bash
./scripts/local-supabase.sh run python3 scripts/generate-story-media-fixtures.py
```

The generator requires ffmpeg with `libx264`. It writes deterministic fixture content and refreshes the manifest hashes. Regeneration is not needed for ordinary setup because the fixtures are committed.

## Checks and reset cycle

Run checks from the repository root through the namespace wrapper:

```bash
./scripts/local-supabase.sh run pnpm test
./scripts/local-supabase.sh run pnpm check
./scripts/local-supabase.sh run pnpm build
./scripts/local-supabase.sh run pnpm --dir mobile_app exec tsc --noEmit
./scripts/local-supabase.sh run ./node_modules/.bin/supabase --workdir backend config validate
```

For DB-backed future tests, start the stack, run `reset`, create only synthetic local Auth identities, and keep all API and Storage requests inside the namespace. A clean reset keeps the legal status on hold and the Stories feature disabled according to the repository's migrations and prior local verification. Do not alter legal controls or enable official publication as part of setup.

## Browser Story verification and Expo limitations

**Real browser Story media verification completed on 2026-12-31** in the isolated, no-egress local stack. To reproduce it, use three terminals after `reset` and `write-env`. First serve the local API Function, which reads the explicit loopback CORS allowlist:

```bash
./scripts/local-supabase.sh run ./node_modules/.bin/supabase --workdir backend functions serve api --no-verify-jwt --env-file backend/supabase/functions/.env
```

`--no-verify-jwt` disables only the local Edge gateway's duplicate JWT check; the API Function still authenticates users and enforces its authorization rules. Keep this command, the web server, and the browser harness inside the no-egress namespace.

In a second terminal, start the web server in the namespace:

```bash
./scripts/local-supabase.sh run pnpm dev:static
```

In a third terminal, run the pinned Playwright Core harness with system Chromium inside that same namespace:

```bash
./scripts/local-supabase.sh run node scripts/verify-story-media-browser.mjs
```

The harness fails closed unless it sees only the loopback interface and no IPv4/IPv6 default route; validates the local stack URL and mode-600 app env file; uses only reserved-domain synthetic test accounts and the committed MP4/WAV fixtures; obtains local service credentials in memory without printing or persisting them; and restores the Stories flag, test identities, invites, rows, and Storage objects in `finally`. Chromium aborts non-loopback requests and `/__manus__/logs` requests. Do not run it from the host network, through an external browser service, or through a tunnel.

Verified browser outcomes: actual signed `PUT` uploads for the synthetic MP4 and WAV; server completion validated exact byte size, MIME type, and file signature; Chromium loaded metadata and played both media files to their `ended` events; the private `media` bucket denied unsigned access; signed-read token claims had a remaining TTL no greater than the configured 300-second maximum; another synthetic test account could not read the owner's draft; the draft was absent from feed and Highlights; the owner created and listed a Highlight collection; adding an unapproved draft as a Highlight item returned `404`; the test account submitted its synthetic Story to moderation (`202 pending_review`) while legal hold stayed active; official Story creation remained disabled and `publication_allowed` remained false; local CORS allowed the loopback web origin and denied the hardcoded remote preview origin. No non-loopback browser requests were made, and the debug collector was blocked.

The legal hold remained active throughout. The local Stories feature flag was enabled only in the disposable database, restored to `false`, and teardown was independently verified: zero synthetic Auth users, test profiles, test invites, invite uses, Stories, Story assets, Highlights/items, or staging media objects remained. No Story was approved or rejected or officially published; legal status and publication authorization remained unchanged.

Limits of this evidence: the synthetic Story reached `pending_review` but was not approved, and no expired Story was manufactured. Therefore wall-clock expiry of a published Story and adding/playing active or expired approved Stories inside a Highlight were not browser-tested; mocked Story API tests do confirm expired content is not signed. Native Expo video/audio playback remains unverified. Android SDK, `adb`, emulator, and `sdkmanager` are not installed in this environment, and no isolated device/emulator bridge exists. Expo TypeScript checks do not prove native playback. Do not use Expo tunnel mode or a hosted URL. None of these local checks establish legal clearance, hosted behavior, or production readiness.

## Playlist browser/API verification (2026-12-31)

After `reset` and `write-env`, use the same three-terminal layout as the Story run above. Keep every command inside `local-supabase.sh run`:

1. Serve the local Edge API:

   ```bash
   ./scripts/local-supabase.sh run ./node_modules/.bin/supabase --workdir backend functions serve api --no-verify-jwt --env-file backend/supabase/functions/.env
   ```

2. Start the web client:

   ```bash
   ./scripts/local-supabase.sh run pnpm dev:static
   ```

3. Run the real Chromium/API integration verifier:

   ```bash
   ./scripts/local-supabase.sh run node scripts/verify-playlists-local.mjs
   ```

The verifier requires the native local Supabase runtime, loopback-only endpoints and a mode-600 generated web env file that exactly matches the local stack. It creates reserved-domain `example.invalid` synthetic identities, uses a committed synthetic MP4, reads local service credentials only in memory, checks direct authenticated-client denial for all playlist tables, and restores the feature flag and deletes its Auth users, profiles, invites, playlist/post rows and private media objects in cleanup. The browser aborts non-loopback requests and `/__manus__/logs`; do not run it from the host network, an external browser service or a tunnel.


Limits: this is candidate-local synthetic evidence only. Native Expo UI/player runtime, device installation, shared/deployed behavior and legal clearance remain unverified. Playlist deletion currently uses reversible `deleted_at` soft deletion. No playlist-specific retention or purge schedule is defined; do not infer a period or implement an automatic hard purge. Signed URLs are bearer links until expiry (the verifier confirmed no more than 300 seconds remaining). The feature flag remains disabled outside the disposable test run.

## Unified-search database/API/browser verification (2027-01-01)

The search integration uses only the disposable native Supabase stack and synthetic records. After `start` and a clean `reset`, generate the mode-600 loopback app/Functions configuration, then run the Edge API and web client in separate terminals inside the namespace:

```bash
./scripts/local-supabase.sh write-env
./scripts/local-supabase.sh run ./node_modules/.bin/supabase --workdir backend functions serve api --no-verify-jwt --env-file backend/supabase/functions/.env
./scripts/local-supabase.sh run pnpm dev:static
```

From another terminal, run the single-statement SQL verifier and the Chromium verifier:

```bash
./scripts/local-supabase.sh run ./node_modules/.bin/supabase --workdir backend db query --file supabase/tests/unified_search.integration.sql
./scripts/local-supabase.sh run node scripts/verify-search-browser-local.mjs
```

The SQL `DO` statement creates only reserved-domain synthetic identities and an invite, and rolls back on any failed assertion. On success it explicitly removes the fixtures and restores the prior `search` flag. It checks migration grants and service-role-only RPC access, absence of query-history storage, the default-off flag and active legal hold, synthetic test-account invite gating, private-profile visibility, live profile-privacy and unfollow revocation, block/mute suppression, public-versus-friends audience, moderation/official/profile-status exclusions, ready-versus-unready primary media, allowlisted results without media/profile fields, username priority, edit/tag/topic refresh, removed-post tag cleanup, and fixture cleanup. The file emits one successful `DO` result only when every assertion passes.

The browser verifier checks the network namespace has only loopback and no default route, validates that generated web settings match the local stack, and uses the repository system Chromium binary. It signs in through the actual local Auth UI and calls the actual local Edge API and PostgreSQL search RPC. It temporarily simulates one HTTP 503 in the browser to exercise the retry state; retry then obtains real local video results. It also checks user, hashtag and topic categories, exact username matching, clear-query behavior, response-field allowlists, no media preview elements, and no query in the URL or web storage. A second reserved-domain synthetic account signs in from another tab while a search response is deliberately delayed; the original tab must clear viewer-scoped state and suppress the stale response. Browser routing blocks all non-loopback requests and the debug collector.

**Results:** the SQL verifier returned `DO`; CLI migration listing showed migrations `0001`–`0011` applied locally. Chromium reported **10 PASS checks**, including authenticated local sign-in, video result/retry, hashtag, topic, user result, response allowlist, query minimization, and the in-place account switch with a delayed old-viewer response. No non-loopback request was attempted. Cleanup left no synthetic profiles, posts, invites or search tags; `search=false` and `legal_status=hold` were verified after the run. The post fixture uses synthetic ready-media metadata only; this search check does not upload or play media. Both browser search and SQL fixtures use no real-user data, hosted services, telemetry or paid resources.

**Limits:** Android search has a TypeScript check only; it has not been exercised on an Android device or emulator. The browser run queried a video, user, hashtag and topic; local audio search, large-scale query plans, production behavior and shared/deployed behavior remain unverified. Friends-audience content is intentionally excluded for now because the existing read/signing APIs do not yet offer consistent friends-content parity; this is a security boundary to revisit, not abandonment of the planned feature. Web and Expo clear viewer-scoped search state, abort pending calls where supported, and ignore completions from older viewer epochs, but this client protection does not let the server retract data already delivered to an arbitrary client. Substring tag matching and username-prefix query plans need representative scale testing. Search returns no media URL, but elsewhere short-lived signed URLs remain bearer links until expiry and metadata removal may leave stale Storage objects. Do not claim instantaneous revocation, legal clearance or production readiness.

## Current setup check results

On 2027-01-01, the latest unified-search candidate checks completed inside the egress-blocked namespace:

- Full Vitest suite: **24 files, 274 tests passed**, including search endpoint tests and mobile cancellation/allowlisting tests.
- Root `pnpm check`: passed; Expo `tsc --noEmit`: passed.
- Production `pnpm build`: passed. Vite emitted the existing warning that `/api/platform/config.js` lacks `type="module"`; largest client chunk was 491.91 kB.
- Supabase config validation: passed; local CLI migration listing showed 0001–0011 applied; unified-search SQL verifier returned `DO`.
- `scripts/verify-search-browser-local.mjs` syntax check: passed; real Chromium/Edge verifier: **10 PASS checks**, including stale-response suppression during account switch; no attempted non-loopback requests, cleanup audited and search flag restored to false.
- Deno was not available on `PATH` in this resumed environment, so the Edge Deno type-check was not rerun for the search stage. A previous dated checkpoint recorded a cached Deno 2.9.10 check; it is not new evidence for this change.
- Prior playlist Chromium/API verifier: all 13 reported checks passed; zero non-loopback requests, four debug-collector requests blocked, and synthetic data removed during cleanup.
- `ffprobe` confirmed the committed WAV and MP4 formats, streams, and two-second duration.
- Candidate migrations 0001–0011 were applied only to the disposable local database. Both search verifiers restored `search` to disabled and retained `legal_status=hold`; no hosted database was accessed.
- The generated web, Expo, and Functions env files are ignored and mode `600`; app endpoints are loopback-only and no service-role or secret variable is exported to them.

These setup results cover local configuration, migration replay, unit tests, typechecking, and build output. The dated Story and playlist browser results above separately verify synthetic media workflows against the disposable local stack. They do not establish native Expo playback, hosted behavior, legal clearance, or production readiness.

## Stop and cleanup

Stop the stack before removing its namespace:

```bash
./scripts/local-supabase.sh stop
./scripts/local-supabase.sh status
./scripts/local-supabase.sh net-remove
```

`net-remove` refuses to delete a namespace that still contains processes. Stop any app server or browser started inside it first. After local tests, remove only the generated private env files:

```bash
rm -f .env.local mobile_app/.env.local backend/supabase/functions/.env
```

Only remove these files if they are the generated files created by `local-supabase.sh write-env`. Retain `.cache` only as needed for local runtime state. Never copy raw stack output or credential-bearing logs into reports or Git.

## References

- [Supabase native runtimes](https://supabase.com/docs/guides/local-development/docker-and-native-runtimes)
- [Supabase CLI getting started](https://supabase.com/docs/guides/local-development/cli/getting-started)
- [Local and hosted projects](https://supabase.com/docs/guides/local-development/local-and-hosted-projects)
- [Supabase CLI configuration](https://supabase.com/docs/guides/local-development/cli/config)
- [Running multiple local projects](https://supabase.com/docs/guides/local-development/running-multiple-local-projects)
- [Supabase CLI v3 migration notes](https://supabase.com/docs/guides/local-development/cli/migrating-to-v3)
- [Supabase Edge Function dependencies and per-function Deno config](https://supabase.com/docs/guides/functions/dependencies)
- [Troubleshooting locally served Edge Functions](https://supabase.com/kb/troubleshooting/issues-serving-edge-functions-locally)
- [Prior isolated database verification report](ISOLATED_SUPABASE_DATABASE_VERIFICATION.md)
