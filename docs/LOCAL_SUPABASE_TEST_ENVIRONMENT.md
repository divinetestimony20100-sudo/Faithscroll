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
./scripts/local-supabase.sh status
./scripts/local-supabase.sh reset
./scripts/local-supabase.sh write-env
```

The version command should report `3.8.0`. Dependency installation and `local-supabase.sh install` may download the lockfile-pinned packages and checksummed Supabase runtime artifacts. These are setup-time downloads. They do not start Supabase or access a FaithScroll hosted project. The artifact install is deliberately separate from the runtime namespace because it needs access to the public artifact sources.

`start` launches the native stack in the isolated namespace. The API and other enabled services bind to loopback there. Ports can vary; read the sanitized `status` output rather than hardcoding ports. Studio, Mail, Analytics, and Pooler are excluded. Studio, Analytics, and local SMTP are also disabled in `backend/supabase/config.jsonc`.

`reset` replays repository migrations with `--no-seed`. Migrations 0001–0009 were applied successfully in this disposable stack. No Auth user is created by this setup sequence. The CLI can report non-migration files, such as `ORDER_AND_STATUS.md`, as skipped; only migration files are applied.

## Local app environment files

`write-env` creates `.env.local` at the repository root and `mobile_app/.env.local`. It only accepts an HTTP loopback project origin and a browser-safe publishable key. It writes the `VITE_*` web variables and `EXPO_PUBLIC_*` Expo variables, including an explicit local-only flag. Both files are mode `600` and ignored by Git. The generator refuses to overwrite an existing file unless it has its own generated-file marker.

Neither file contains a service-role key or Supabase secret key. Do not copy keys from the CLI status output into an app env file. Do not commit either `.env.local` file.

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

## Deferred browser and Expo work

**Story video/audio browser and Expo verification was not started during environment preparation.** The prior verification report records synthetic Stories/Highlights API and Storage checks, but explicitly leaves Story video/audio upload and playback untested. Those earlier checks are historical evidence, not results of this setup task.

Chromium is present on the current host, but the repository has no Playwright or Puppeteer package. Any later browser test must run its browser process inside the same network namespace as the app and local stack. The application server listens on port 3000 by default; a later test can start it with `./scripts/local-supabase.sh run pnpm dev` and use Chromium from another process in the same namespace at `http://127.0.0.1:3000`. Do not launch that server or browser as part of setup. Add or select a pinned browser test harness before running interactive Story checks, capture only sanitized test output, and verify that the local Auth, API, and Storage endpoints were used.

Expo TypeScript checking is available through the command above. Android SDK, `adb`, emulator, and `sdkmanager` are not installed in the audited environment. The configured local Supabase URL uses loopback inside the namespace; Android emulator loopback points to the emulator, not this namespace. Native Expo Story verification therefore needs a separately reviewed, isolated device/emulator bridge that exposes only the required local endpoints and blocks other egress. Do not use Expo tunnel mode or change the Expo URL to a hosted project. Expo web behavior, if later used, does not establish native Android video/audio behavior.

The existing Story work remains subject to the legal hold. Synthetic users and media only; official publication stays disabled. No browser or Expo video/audio verification should start until separately authorized.

## Current setup check results

On 2026-12-31, this repository completed the following checks inside the egress-blocked namespace:

- Endpoint configuration tests: 12 passed.
- Full Vitest suite: 21 files and 242 tests passed.
- Root TypeScript check: passed.
- Web production build: passed. Vite emitted the existing warning that `/api/platform/config.js` lacks `type="module"`.
- Expo TypeScript check: passed.
- Supabase config validation and shell/Node syntax checks: passed.
- `ffprobe` confirmed the committed WAV and MP4 formats, streams, and two-second duration.
- A clean local reset applied migrations 0001–0009. No Auth users were created.
- The current web and Expo env files are ignored, mode `600`, loopback-only, and contain no service-role or secret variable names.

These results cover local configuration, migration replay, unit tests, typechecking, and build output. They do not establish Story video/audio behavior in a browser or Expo, hosted behavior, legal clearance, or production readiness.

## Stop and cleanup

Stop the stack before removing its namespace:

```bash
./scripts/local-supabase.sh stop
./scripts/local-supabase.sh status
./scripts/local-supabase.sh net-remove
```

`net-remove` refuses to delete a namespace that still contains processes. Stop any app server or browser started inside it first. The ignored app env files may be removed after all local tests finish:

```bash
rm -f .env.local mobile_app/.env.local
```

Only remove these files if they are the generated files created by `local-supabase.sh write-env`. Retain `.cache` only as needed for local runtime state. Never copy raw stack output or credential-bearing logs into reports or Git.

## References

- [Supabase native runtimes](https://supabase.com/docs/guides/local-development/docker-and-native-runtimes)
- [Supabase CLI getting started](https://supabase.com/docs/guides/local-development/cli/getting-started)
- [Local and hosted projects](https://supabase.com/docs/guides/local-development/local-and-hosted-projects)
- [Supabase CLI configuration](https://supabase.com/docs/guides/local-development/cli/config)
- [Running multiple local projects](https://supabase.com/docs/guides/local-development/running-multiple-local-projects)
- [Supabase CLI v3 migration notes](https://supabase.com/docs/guides/local-development/cli/migrating-to-v3)
- [Prior isolated database verification report](ISOLATED_SUPABASE_DATABASE_VERIFICATION.md)
