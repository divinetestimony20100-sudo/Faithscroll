import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(root, "node_modules", ".bin", "supabase");
const appOrigin = "http://127.0.0.1:3000";
const previewOrigin = "https://8328-ixd3eroaoiu9iz6qlvjls-774a8694.us5.manus.computer";
const fixtureVideo = path.join(root, "backend/supabase/tests/fixtures/story-media/synthetic-test-pattern.mp4");
const fixtureAudio = path.join(root, "backend/supabase/tests/fixtures/story-media/synthetic-tone-440hz.wav");
const cleanup = { userIds: [], inviteIds: [], storagePaths: [] };
let admin;
let originalStoriesFlag;
let flagChanged = false;
let browser;
let fatalCheck = "startup";
let cleanupComplete = false;

function assert(condition, label) {
  if (!condition) throw new Error(label);
}

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

function checkNamespace() {
  for (const args of [["-o", "link", "show"], ["route", "show", "default"], ["-6", "route", "show", "default"]]) {
    const result = spawnSync("ip", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    assert(result.status === 0, "network_namespace_inspection");
    if (args[0] === "-o") {
      const names = result.stdout.split("\n").filter(Boolean).map((line) => line.split(": ")[1]?.split("@")[0]).filter(Boolean).sort();
      assert(names.length === 1 && names[0] === "lo", "loopback_only_interface");
    } else {
      assert(result.stdout.trim() === "", "no_default_network_route");
    }
  }
}

function localStatus() {
  const result = spawnSync(cli, ["--workdir", path.join(root, "backend"), "stack", "status", "--output-format", "json"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 4 * 1024 * 1024,
  });
  assert(result.status === 0, "local_stack_status");
  let status;
  try { status = JSON.parse(result.stdout); } catch { throw new Error("local_stack_status_json"); }
  assert(status.runtime === "native", "native_local_runtime_required");
  const env = status.env ?? {};
  const apiUrl = String(env.API_URL ?? "");
  let parsed;
  try { parsed = new URL(apiUrl); } catch { throw new Error("local_api_url_invalid"); }
  assert(parsed.protocol === "http:" && ["127.0.0.1", "localhost", "::1"].includes(parsed.hostname.replace(/^\[|\]$/g, "")) && !parsed.username && !parsed.password && !parsed.search && !parsed.hash, "local_loopback_api_required");
  const endpointRows = Object.values(status.endpoints ?? {}).flat(Infinity).filter((item) => item && typeof item === "object" && "address" in item);
  assert(endpointRows.length > 0 && endpointRows.every((item) => ["127.0.0.1", "localhost", "::1"].includes(String(item.address).replace(/^\[|\]$/g, ""))), "all_services_loopback_only");
  const publishableKey = String(env.PUBLISHABLE_KEY ?? env.ANON_KEY ?? "");
  const serviceRoleKey = String(env.SERVICE_ROLE_KEY ?? "");
  assert(publishableKey && !publishableKey.startsWith("sb_secret_") && serviceRoleKey, "local_keys_available_in_memory");
  return { status, apiOrigin: parsed.origin, publishableKey, serviceRoleKey };
}

function parseEnvFile(filePath) {
  const values = {};
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) values[match[1]] = match[2];
  }
  return values;
}

async function requireResult(promise, label) {
  const result = await promise;
  if (result?.error) throw new Error(label);
  return result;
}

async function createSyntheticTestAccount(label) {
  const code = randomBytes(32).toString("base64url");
  const invite = await requireResult(admin.from("staging_invites").insert({
    code_hash: hash(code), kind: "test", label: `temporary synthetic ${label}`, max_uses: 1, uses: 1,
    expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  }).select("id").single(), "synthetic_invite_create");
  cleanup.inviteIds.push(invite.data.id);

  const suffix = randomBytes(7).toString("hex");
  const email = `faithscroll-${label}-${suffix}@example.invalid`;
  const password = `${randomBytes(24).toString("base64url")}Aa9!`;
  const username = `fs_${label.replace(/[^a-z0-9]/g, "")}_${suffix}`.slice(0, 20);
  const created = await requireResult(admin.auth.admin.createUser({ email, password, email_confirm: true }), "synthetic_auth_user_create");
  const userId = created.data.user?.id;
  assert(typeof userId === "string", "synthetic_auth_user_id");
  cleanup.userIds.push(userId);

  await requireResult(admin.from("staging_invite_uses").insert({ invite_id: invite.data.id, user_id: userId }), "synthetic_invite_use_create");
  await requireResult(admin.from("profiles").insert({
    id: userId,
    username,
    display_name: `Synthetic ${label} Story Test`,
    account_kind: "test",
    status: "active",
    is_18_plus_declared: true,
  }), "synthetic_test_profile_create");
  return { userId, email, password, username };
}

async function signIn(email, password, apiOrigin, publishableKey) {
  const client = createClient(apiOrigin, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const result = await client.auth.signInWithPassword({ email, password });
  assert(!result.error && result.data.session?.access_token, "synthetic_account_sign_in");
  return result.data.session.access_token;
}

async function apiRequest(apiOrigin, publishableKey, token, apiPath, options = {}) {
  const headers = { apikey: publishableKey, Authorization: `Bearer ${token}` };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${apiOrigin}/functions/v1/api${apiPath}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: "error",
  });
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

async function waitForMetadata(locator) {
  await locator.evaluate((media) => {
    if (media.readyState >= 1) return;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("metadata_timeout")), 10_000);
      media.addEventListener("loadedmetadata", () => { clearTimeout(timer); resolve(); }, { once: true });
      media.addEventListener("error", () => { clearTimeout(timer); reject(new Error("metadata_error")); }, { once: true });
    });
  });
}

async function playToEnd(locator) {
  await waitForMetadata(locator);
  return locator.evaluate(async (media) => {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("playback_timeout")), 8_000);
      media.addEventListener("ended", () => { clearTimeout(timer); resolve(); }, { once: true });
      media.addEventListener("error", () => { clearTimeout(timer); reject(new Error("playback_error")); }, { once: true });
      Promise.resolve(media.play()).catch(() => { clearTimeout(timer); reject(new Error("play_rejected")); });
    });
    return {
      readyState: media.readyState,
      duration: media.duration,
      ended: media.ended,
      width: media instanceof HTMLVideoElement ? media.videoWidth : null,
      height: media instanceof HTMLVideoElement ? media.videoHeight : null,
    };
  });
}

async function cleanupLocalData() {
  if (!admin || cleanupComplete) return;
  const failures = [];
  const attempt = async (label, operation) => {
    try { await operation(); return true; } catch { failures.push(label); return false; }
  };

  // Restore the safety gate first so a later cleanup error cannot leave Stories enabled.
  if (flagChanged) {
    const flagRestored = await attempt("cleanup_story_feature_flag", async () => {
      const restored = await admin.from("feature_flags").update({ enabled: originalStoriesFlag }).eq("key", "stories").select("key");
      if (restored.error || restored.data?.length !== 1) throw new Error();
      flagChanged = false;
    });
    if (!flagRestored) throw new Error("cleanup_failed:cleanup_story_feature_flag");
  }

  let assetListingComplete = cleanup.userIds.length === 0;
  if (cleanup.userIds.length) {
    assetListingComplete = await attempt("cleanup_asset_list", async () => {
      const assets = await admin.from("story_assets").select("storage_path").in("owner_id", cleanup.userIds);
      if (assets.error) throw new Error();
      const assetPaths = (assets.data ?? []).map((row) => row.storage_path).filter(Boolean);
      cleanup.storagePaths = [...new Set([...cleanup.storagePaths, ...assetPaths])];
    });
  }
  let storageCleanupComplete = cleanup.storagePaths.length === 0;
  if (cleanup.storagePaths.length) {
    storageCleanupComplete = await attempt("cleanup_storage_objects", async () => {
      const removed = await admin.storage.from("media").remove([...cleanup.storagePaths]);
      if (removed.error) throw new Error();
      cleanup.storagePaths.length = 0;
    });
  }
  if (cleanup.userIds.length && assetListingComplete && storageCleanupComplete) {
    const storiesClean = await attempt("cleanup_stories", async () => {
      const stories = await admin.from("stories").delete().in("author_id", cleanup.userIds);
      if (stories.error) throw new Error();
    });
    const inviteUsesClean = await attempt("cleanup_invite_uses", async () => {
      const uses = await admin.from("staging_invite_uses").delete().in("user_id", cleanup.userIds);
      if (uses.error) throw new Error();
    });
    if (storiesClean && inviteUsesClean) {
      for (const userId of [...cleanup.userIds]) {
        await attempt("cleanup_synthetic_auth_user", async () => {
          const result = await admin.auth.admin.deleteUser(userId);
          if (result.error && result.error.status !== 404 && result.error.code !== "user_not_found") throw new Error();
          cleanup.userIds.splice(cleanup.userIds.indexOf(userId), 1);
        });
      }
    }
  }
  for (const inviteId of [...cleanup.inviteIds]) {
    await attempt("cleanup_invites", async () => {
      const invites = await admin.from("staging_invites").delete().eq("id", inviteId);
      if (invites.error) throw new Error();
      cleanup.inviteIds.splice(cleanup.inviteIds.indexOf(inviteId), 1);
    });
  }
  if (cleanup.userIds.length) failures.push("cleanup_users_pending");
  if (cleanup.inviteIds.length) failures.push("cleanup_invites_pending");
  if (cleanup.storagePaths.length) failures.push("cleanup_storage_pending");
  if (flagChanged) failures.push("cleanup_story_feature_flag_pending");
  if (failures.length) throw new Error(`cleanup_failed:${[...new Set(failures)].join(",")}`);
  cleanupComplete = true;
}

async function main() {
  checkNamespace();
  assert(fs.existsSync(fixtureVideo) && fs.existsSync(fixtureAudio), "synthetic_fixtures_present");
  const { status, apiOrigin, publishableKey, serviceRoleKey } = localStatus();
  const rootEnv = parseEnvFile(path.join(root, ".env.local"));
  assert(rootEnv.VITE_FAITHSCROLL_LOCAL_ONLY === "1" && rootEnv.VITE_SUPABASE_URL === apiOrigin && rootEnv.VITE_SUPABASE_PUBLISHABLE_KEY === publishableKey, "web_env_matches_local_stack");
  assert((fs.statSync(path.join(root, ".env.local")).mode & 0o777) === 0o600, "web_env_private_mode");
  assert(rootEnv.VITE_SUPABASE_URL.startsWith("http://127.0.0.1:"), "strict_loopback_test_origin");

  admin = createClient(apiOrigin, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const control = await requireResult(admin.from("launch_control").select("legal_status").eq("id", 1).single(), "launch_control_read");
  assert(control.data.legal_status === "hold", "legal_hold_still_active");
  const flag = await requireResult(admin.from("feature_flags").select("enabled").eq("key", "stories").single(), "story_flag_read");
  originalStoriesFlag = flag.data.enabled;
  assert(originalStoriesFlag === false, "stories_flag_must_start_disabled");

  const bucket = await requireResult(admin.storage.getBucket("media"), "private_media_bucket_read");
  assert(bucket.data.public === false, "story_media_bucket_private");
  check("Stories media bucket is private; launch legal hold is unchanged");

  const preflight = await fetch(`${apiOrigin}/functions/v1/api/v1/config`, {
    method: "OPTIONS",
    headers: { Origin: appOrigin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type,apikey,x-client-info" },
  });
  assert(preflight.status === 204 && preflight.headers.get("access-control-allow-origin") === appOrigin, "loopback_cors_preflight");
  const previewPreflight = await fetch(`${apiOrigin}/functions/v1/api/v1/config`, {
    method: "OPTIONS",
    headers: { Origin: previewOrigin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type,apikey,x-client-info" },
  });
  assert(previewPreflight.status === 204 && !previewPreflight.headers.has("access-control-allow-origin"), "explicit_loopback_allowlist_overrides_remote_preview_origin");
  check("CORS allows the configured loopback origin and denies the remote preview origin");

  const owner = await createSyntheticTestAccount("owner");
  const viewer = await createSyntheticTestAccount("viewer");
  if (!originalStoriesFlag) {
    const enabled = await admin.from("feature_flags").update({ enabled: true }).eq("key", "stories");
    if (enabled.error) throw new Error("enable_disposable_story_flag");
    flagChanged = true;
  }
  const config = await fetch(`${apiOrigin}/functions/v1/api/v1/config`, { headers: { apikey: publishableKey } });
  const configData = await config.json();
  assert(config.ok && configData.flags?.stories === true && configData.legal_status === "hold" && configData.publication_allowed === false, "staging_config_and_hold_gate");
  check("Stories enabled only in the disposable database; publication remains blocked");

  fatalCheck = "browser_launch";
  browser = await chromium.launch({
    executablePath: process.env.FAITHSCROLL_CHROMIUM_PATH ?? "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-background-networking", "--disable-sync", "--no-first-run", "--no-default-browser-check", "--autoplay-policy=no-user-gesture-required"],
  });
  const context = await browser.newContext({ serviceWorkers: "block" });
  let blockedExternal = 0;
  let blockedCollector = 0;
  await context.route("**/*", async (route) => {
    const raw = route.request().url();
    let url;
    try { url = new URL(raw); } catch { blockedExternal++; await route.abort(); return; }
    if (url.protocol === "data:" || url.protocol === "blob:") { await route.continue(); return; }
    const local = ["127.0.0.1", "localhost", "::1"].includes(url.hostname.replace(/^\[|\]$/g, ""));
    if (!local) { blockedExternal++; await route.abort(); return; }
    if (url.pathname === "/__manus__/logs" || url.pathname.startsWith("/__manus__/logs/")) { blockedCollector++; await route.abort(); return; }
    await route.continue();
  });

  const page = await context.newPage();
  fatalCheck = "browser_login";
  await page.goto(appOrigin, { waitUntil: "domcontentloaded", timeout: 20_000 });
  await page.locator('input[type="email"]').fill(owner.email);
  await page.locator('input[type="password"]').fill(owner.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  const stories = page.locator('section[aria-label="Stories and highlights"]');
  await stories.waitFor({ state: "visible", timeout: 20_000 });
  await stories.getByText("Legal hold: active", { exact: false }).waitFor({ state: "visible", timeout: 10_000 });
  await stories.getByRole("button", { name: "Create story" }).click();
  await stories.getByRole("heading", { name: "Story editor · draft" }).waitFor({ state: "visible", timeout: 10_000 });
  check("synthetic test account authenticated and opened an owner-only draft editor");

  fatalCheck = "video_upload_playback";
  await stories.getByLabel("Slide type").selectOption("video");
  await stories.locator('input[type="file"]').setInputFiles(fixtureVideo);
  await stories.getByRole("button", { name: "Save slide" }).click();
  const video = stories.locator("video").first();
  await video.waitFor({ state: "visible", timeout: 30_000 });
  const videoResult = await playToEnd(video);
  assert(videoResult.ended && videoResult.readyState >= 2 && videoResult.duration >= 1.5 && videoResult.duration <= 3.5 && videoResult.width === 360 && videoResult.height === 640, "video_upload_metadata_and_playback");
  check("synthetic MP4 uploaded through signed PUT, passed server signature/size validation, and played to end in Chromium");

  fatalCheck = "audio_upload_playback";
  await stories.getByLabel("Slide type").selectOption("audio");
  await stories.locator('input[type="file"]').setInputFiles(fixtureAudio);
  await stories.getByRole("button", { name: "Save slide" }).click();
  const audio = stories.locator("audio").first();
  await audio.waitFor({ state: "visible", timeout: 30_000 });
  const audioResult = await playToEnd(audio);
  assert(audioResult.ended && audioResult.readyState >= 2 && audioResult.duration >= 1.5 && audioResult.duration <= 3.5, "audio_upload_metadata_and_playback");
  check("synthetic WAV uploaded through signed PUT, passed server signature/size validation, and played to end in Chromium");

  fatalCheck = "browser_highlight_create";
  const highlightTitle = `Synthetic highlight ${randomBytes(4).toString("hex")}`;
  await stories.getByRole("button", { name: "Highlights", exact: true }).click();
  await stories.getByPlaceholder("Create your highlight").fill(highlightTitle);
  await stories.getByRole("button", { name: "Create highlight", exact: true }).click();
  await stories.getByRole("heading", { name: highlightTitle, exact: true }).waitFor({ state: "visible", timeout: 15_000 });
  const officialCreate = stories.getByRole("button", { name: "Create official draft", exact: true });
  assert(await officialCreate.isDisabled(), "official_story_creation_remains_blocked_under_hold");
  check("synthetic Highlight collection created and rendered in the browser");

  fatalCheck = "privacy_and_server_gates";
  const ownerToken = await signIn(owner.email, owner.password, apiOrigin, publishableKey);
  const viewerToken = await signIn(viewer.email, viewer.password, apiOrigin, publishableKey);
  const mineResult = await apiRequest(apiOrigin, publishableKey, ownerToken, "/v1/stories/mine");
  assert(mineResult.response.ok && Array.isArray(mineResult.payload?.stories), "owner_story_list");
  const storyRow = mineResult.payload.stories.find((item) => item.status === "draft" && item.author_id === owner.userId);
  assert(storyRow?.id && storyRow.slides?.length === 2, "owner_draft_has_both_uploaded_media_slides");

  const assetsResult = await requireResult(admin.from("story_assets").select("id,storage_path,expected_mime_type,expected_size_bytes,actual_mime_type,actual_size_bytes,status,signature_verified").eq("owner_id", owner.userId), "verified_asset_read");
  const expectedSizes = { "video/mp4": fs.statSync(fixtureVideo).size, "audio/wav": fs.statSync(fixtureAudio).size };
  assert(assetsResult.data.length === 2 && assetsResult.data.every((asset) => asset.status === "ready" && asset.signature_verified === true && asset.actual_mime_type === asset.expected_mime_type && asset.actual_size_bytes === asset.expected_size_bytes && asset.expected_size_bytes === expectedSizes[asset.expected_mime_type]), "stored_media_metadata_and_signature_verified");
  cleanup.storagePaths.push(...assetsResult.data.map((asset) => asset.storage_path));
  check("both private Storage objects are ready with exact byte counts, MIME types, and verified file signatures");

  const videoSigned = storyRow.slides.find((slide) => slide.type === "video")?.media_url;
  const audioSigned = storyRow.slides.find((slide) => slide.type === "audio")?.media_url;
  assert(typeof videoSigned === "string" && typeof audioSigned === "string", "owner_signed_media_urls");
  for (const signedValue of [videoSigned, audioSigned]) {
    const signedUrl = new URL(signedValue, apiOrigin);
    assert(["127.0.0.1", "localhost", "::1"].includes(signedUrl.hostname.replace(/^\[|\]$/g, "")), "signed_url_loopback_only");
    const token = signedUrl.searchParams.get("token");
    assert(token && token.split(".").length === 3, "signed_url_token_shape");
    const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    const ttl = Number(claims.exp) - Math.floor(Date.now() / 1000);
    assert(Number.isFinite(ttl) && ttl > 0 && ttl <= 300 && ttl >= 180, "signed_read_url_ttl_at_most_300_seconds");
  }
  const noAuthUrl = `${apiOrigin}/storage/v1/object/public/media/${assetsResult.data[0].storage_path.split("/").map(encodeURIComponent).join("/")}`;
  const anonymousObject = await fetch(noAuthUrl, { headers: { apikey: publishableKey }, redirect: "error" });
  assert(!anonymousObject.ok, "anonymous_private_object_read_denied");

  const viewerMine = await apiRequest(apiOrigin, publishableKey, viewerToken, "/v1/stories/mine");
  const viewerFeed = await apiRequest(apiOrigin, publishableKey, viewerToken, "/v1/stories/feed");
  assert(viewerMine.response.ok && !(viewerMine.payload?.stories ?? []).some((item) => item.id === storyRow.id), "other_test_user_cannot_read_owner_draft");
  assert(viewerFeed.response.ok && !(viewerFeed.payload?.stories ?? []).some((item) => item.id === storyRow.id), "draft_absent_from_community_feed");

  await stories.getByRole("button", { name: "Your stories", exact: true }).click();
  await stories.getByRole("heading", { name: "Story editor · draft" }).waitFor({ state: "visible", timeout: 10_000 });
  const submitButtons = await stories.getByRole("button", { name: "Submit for moderation", exact: true }).all();
  assert(submitButtons.length > 0 && (await Promise.all(submitButtons.map((button) => button.isDisabled()))).every((disabled) => !disabled), "staging_test_submission_available_under_hold");
  const submitResponsePromise = page.waitForResponse((response) => {
    if (response.request().method() !== "POST") return false;
    try { return new URL(response.url()).pathname.endsWith(`/v1/stories/${storyRow.id}/submit`); } catch { return false; }
  });
  await submitButtons[0].click();
  const submitResponse = await submitResponsePromise;
  const submitPayload = await submitResponse.json();
  assert(submitResponse.status() === 202 && submitPayload.status === "pending_review", "test_story_submitted_to_moderation_under_hold");
  await stories.getByText("Submitted to moderation; publication remains server-controlled.", { exact: true }).waitFor({ state: "visible", timeout: 10_000 });
  const highlightsResult = await apiRequest(apiOrigin, publishableKey, ownerToken, "/v1/stories/highlights/mine");
  assert(highlightsResult.response.ok && (highlightsResult.payload?.highlights ?? []).some((item) => item.title === highlightTitle), "highlight_persisted_for_owner");
  const highlight = highlightsResult.payload.highlights.find((item) => item.title === highlightTitle);
  const ineligible = await apiRequest(apiOrigin, publishableKey, ownerToken, `/v1/stories/highlights/${highlight.id}/items`, { method: "POST", body: { story_id: storyRow.id } });
  assert(ineligible.response.status === 404, "draft_cannot_be_added_to_highlight");
  const publicHighlights = await apiRequest(apiOrigin, publishableKey, viewerToken, `/v1/stories/highlights/${encodeURIComponent(owner.username)}`);
  assert(publicHighlights.response.ok && !(publicHighlights.payload?.highlights ?? []).some((item) => (item.items ?? []).some((entry) => entry.story_id === storyRow.id)), "public_highlight_does_not_expose_draft_story");
  const afterConfigResponse = await fetch(`${apiOrigin}/functions/v1/api/v1/config`, { headers: { apikey: publishableKey } });
  const afterConfig = await afterConfigResponse.json();
  assert(afterConfig.legal_status === "hold" && afterConfig.publication_allowed === false, "legal_hold_unchanged_after_browser_tests");
  check("signed-read token TTLs were 180–300 seconds; anonymous/other-user access is denied; synthetic Story remains pending moderation while publication stays blocked");

  await new Promise((resolve) => setTimeout(resolve, 500));
  assert(blockedExternal === 0, "browser_attempted_no_non_loopback_requests");
  check(`browser made no non-loopback requests; debug collector blocked (${blockedCollector} request${blockedCollector === 1 ? "" : "s"})`);

  await context.close();
  await browser.close();
  browser = undefined;
  await cleanupLocalData();
  check("temporary synthetic users, invite rows, Story rows, media objects, and local Stories flag were cleaned/restored");
  console.log("RESULT: local synthetic Story browser verification passed; no moderation approval, legal-control change, hosted service, telemetry endpoint, or production publication was used.");
}

try {
  await main();
} catch (error) {
  const code = error instanceof Error ? error.message : "unknown";
  console.error(`FAILED: ${fatalCheck} (${code})`);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  try {
    await cleanupLocalData();
  } catch (error) {
    const code = error instanceof Error ? error.message : "unknown";
    console.error(`CLEANUP FAILED: ${code}; retain the isolated stack for controlled cleanup before reuse.`);
    process.exitCode = 1;
  }
}

function check(description) {
  console.log(`PASS: ${description}`);
}
