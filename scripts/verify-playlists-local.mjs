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
const videoFixture = path.join(root, "backend/supabase/tests/fixtures/story-media/synthetic-test-pattern.mp4");
const cleanup = { userIds: [], userEmails: [], inviteIds: [], inviteCodeHashes: [], playlistIds: [], postIds: [], storagePaths: [] };
const allUserIds = new Set();
const allStoragePaths = new Set();
let admin;
let originalPlaylistFlag;
let flagChanged = false;
let browser;
let fatalCheck = "startup";
let cleanupComplete = false;

function assert(condition, label) {
  if (!condition) throw new Error(label);
}

function check(description) {
  console.log(`PASS: ${description}`);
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
    } else assert(result.stdout.trim() === "", "no_default_network_route");
  }
}

function localStatus() {
  const result = spawnSync(cli, ["--workdir", path.join(root, "backend"), "stack", "status", "--output-format", "json"], {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 4 * 1024 * 1024,
  });
  assert(result.status === 0, "local_stack_status");
  let status;
  try { status = JSON.parse(result.stdout); } catch { throw new Error("local_stack_status_json"); }
  assert(status.runtime === "native", "native_local_runtime_required");
  const env = status.env ?? {};
  const apiUrl = String(env.API_URL ?? "");
  let parsed;
  try { parsed = new URL(apiUrl); } catch { throw new Error("local_api_url_invalid"); }
  const allowedHosts = ["127.0.0.1", "localhost", "::1"];
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  assert(parsed.protocol === "http:" && allowedHosts.includes(host) && !parsed.username && !parsed.password && !parsed.search && !parsed.hash, "local_loopback_api_required");
  const endpointRows = Object.values(status.endpoints ?? {}).flat(Infinity).filter((item) => item && typeof item === "object" && "address" in item);
  assert(endpointRows.length > 0 && endpointRows.every((item) => allowedHosts.includes(String(item.address).replace(/^\[|\]$/g, ""))), "all_services_loopback_only");
  const publishableKey = String(env.PUBLISHABLE_KEY ?? env.ANON_KEY ?? "");
  const serviceRoleKey = String(env.SERVICE_ROLE_KEY ?? "");
  assert(publishableKey && !publishableKey.startsWith("sb_secret_") && serviceRoleKey, "local_keys_available_in_memory");
  return { apiOrigin: parsed.origin, publishableKey, serviceRoleKey };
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

async function createSyntheticAccount(label) {
  const inviteCode = randomBytes(32).toString("base64url");
  const inviteCodeHash = hash(inviteCode);
  cleanup.inviteCodeHashes.push(inviteCodeHash);
  const invite = await requireResult(admin.from("staging_invites").insert({
    code_hash: inviteCodeHash, kind: "test", label: `temporary synthetic playlist ${label}`,
    max_uses: 1, uses: 1, expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  }).select("id").single(), "synthetic_invite_create");
  cleanup.inviteIds.push(invite.data.id);
  const suffix = randomBytes(7).toString("hex");
  const email = `faithscroll-playlist-${label}-${suffix}@example.invalid`;
  cleanup.userEmails.push(email);
  const password = `${randomBytes(24).toString("base64url")}Aa9!`;
  const username = `pl_${randomBytes(7).toString("hex")}`;
  const created = await requireResult(admin.auth.admin.createUser({ email, password, email_confirm: true }), "synthetic_auth_user_create");
  const userId = created.data.user?.id;
  assert(typeof userId === "string", "synthetic_auth_user_id");
  cleanup.userIds.push(userId);
  allUserIds.add(userId);
  await requireResult(admin.from("staging_invite_uses").insert({ invite_id: invite.data.id, user_id: userId }), "synthetic_invite_use_create");
  await requireResult(admin.from("profiles").insert({
    id: userId, username, display_name: `Synthetic Playlist ${label}`, account_kind: "test", status: "active", is_18_plus_declared: true,
  }), "synthetic_test_profile_create");
  return { userId, email, password, username };
}

async function signIn(account, apiOrigin, publishableKey) {
  const client = createClient(apiOrigin, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const result = await client.auth.signInWithPassword({ email: account.email, password: account.password });
  assert(!result.error && result.data.session?.access_token, "synthetic_account_sign_in");
  return result.data.session.access_token;
}

async function apiRequest(apiOrigin, publishableKey, token, apiPath, options = {}) {
  const headers = { apikey: publishableKey, Authorization: `Bearer ${token}` };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${apiOrigin}/functions/v1/api${apiPath}`, {
    method: options.method ?? "GET", headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body), redirect: "error",
  });
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

async function assertClientTableDenied(apiOrigin, publishableKey, token, table) {
  const keyColumn = table === "playlist_access" ? "playlist_id" : "id";
  const response = await fetch(`${apiOrigin}/rest/v1/${table}?select=${keyColumn}&limit=1`, {
    headers: { apikey: publishableKey, Authorization: `Bearer ${token}` }, redirect: "error",
  });
  const payload = await response.json().catch(() => null);
  assert(response.status === 401 || response.status === 403 || payload?.code === "42501", `direct_table_access_${table}_${response.status}`);
}

function assertShortLivedSignedUrl(value, apiOrigin) {
  assert(typeof value === "string", "signed_media_url_present");
  const url = new URL(value, apiOrigin);
  assert(["127.0.0.1", "localhost", "::1"].includes(url.hostname.replace(/^\[|\]$/g, "")), "signed_media_url_loopback_only");
  assert(url.pathname.includes("/storage/v1/object/sign/media/"), "signed_media_url_private_media_route");
  const token = url.searchParams.get("token");
  assert(token && token.split(".").length === 3, "signed_media_token_shape");
  let claims;
  try { claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")); } catch { throw new Error("signed_media_token_claims"); }
  const ttl = Number(claims.exp) - Math.floor(Date.now() / 1000);
  assert(Number.isFinite(ttl) && ttl > 0 && ttl <= 300, "signed_media_ttl_at_most_300_seconds");
}

async function createSyntheticVideo(author, title, apiOrigin, videoBytes, posterBytes) {
  const postId = randomUUID();
  const publishedAt = new Date().toISOString();
  await requireResult(admin.from("content_posts").insert({
    id: postId, author_id: author.userId, format: "video", title, caption: `Synthetic integration fixture ${title}`,
    audience: "public", status: "published", moderation_status: "approved", is_official: false,
    idempotency_key: randomUUID(), published_at: publishedAt,
  }), "synthetic_video_post_create");
  cleanup.postIds.push(postId);
  const videoAssetId = randomUUID();
  const videoPath = `staging/${author.userId}/${postId}/${videoAssetId}.mp4`;
  cleanup.storagePaths.push(videoPath);
  allStoragePaths.add(videoPath);
  const videoUpload = await admin.storage.from("media").upload(videoPath, videoBytes, { contentType: "video/mp4", upsert: false });
  if (videoUpload.error) throw new Error("synthetic_video_upload");
  await requireResult(admin.from("post_media_assets").insert({
    id: videoAssetId, post_id: postId, owner_id: author.userId, media_kind: "video", role: "primary", display_order: 0,
    bucket_id: "media", storage_path: videoPath, expected_mime_type: "video/mp4", expected_size_bytes: videoBytes.length,
    actual_mime_type: "video/mp4", actual_size_bytes: videoBytes.length, signature_verified: true,
    duration_seconds: 2, status: "ready", upload_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  }), "synthetic_video_asset_create");

  const posterAssetId = randomUUID();
  const posterPath = `staging/${author.userId}/${postId}/${posterAssetId}.png`;
  cleanup.storagePaths.push(posterPath);
  allStoragePaths.add(posterPath);
  const posterUpload = await admin.storage.from("media").upload(posterPath, posterBytes, { contentType: "image/png", upsert: false });
  if (posterUpload.error) throw new Error("synthetic_poster_upload");
  await requireResult(admin.from("post_media_assets").insert({
    id: posterAssetId, post_id: postId, owner_id: author.userId, media_kind: "image", role: "poster", display_order: 1,
    bucket_id: "media", storage_path: posterPath, expected_mime_type: "image/png", expected_size_bytes: posterBytes.length,
    actual_mime_type: "image/png", actual_size_bytes: posterBytes.length, signature_verified: true,
    status: "ready", upload_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  }), "synthetic_video_poster_create");
  return { postId, title, videoAssetId, posterAssetId, videoPath, posterPath };
}

async function waitForPlayback(locator) {
  await locator.evaluate((media) => {
    if (media.readyState >= 1) return;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("metadata_timeout")), 10_000);
      media.addEventListener("loadedmetadata", () => { clearTimeout(timer); resolve(); }, { once: true });
      media.addEventListener("error", () => { clearTimeout(timer); reject(new Error("metadata_error")); }, { once: true });
    });
  });
  return locator.evaluate(async (media) => {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const duration = Number.isFinite(media.duration) ? media.duration.toFixed(2) : "unknown";
        reject(new Error(`playback_timeout_r${media.readyState}_t${media.currentTime.toFixed(2)}_d${duration}_p${Number(media.paused)}_e${media.error?.code ?? 0}_n${media.networkState}`));
      }, 8_000);
      media.addEventListener("ended", () => { clearTimeout(timer); resolve(); }, { once: true });
      media.addEventListener("error", () => { clearTimeout(timer); reject(new Error("playback_error")); }, { once: true });
      Promise.resolve(media.play()).catch(() => { clearTimeout(timer); reject(new Error("play_rejected")); });
    });
    return { ended: media.ended, duration: media.duration, readyState: media.readyState };
  });
}

async function waitForTextOrder(locator, expected) {
  const until = Date.now() + 10_000;
  while (Date.now() < until) {
    const actual = (await locator.allTextContents()).map((value) => value.trim());
    if (JSON.stringify(actual) === JSON.stringify(expected)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("playlist_order_ui_timeout");
}

async function cleanupLocalData(apiOrigin, publishableKey) {
  if (!admin || cleanupComplete) return;
  const failures = [];
  const attempt = async (label, operation) => {
    try { await operation(); return true; } catch { failures.push(label); return false; }
  };

  if (flagChanged) {
    const restored = await attempt("playlist_flag_restore", async () => {
      const result = await admin.from("feature_flags").update({ enabled: originalPlaylistFlag }).eq("key", "playlists").select("key");
      if (result.error || result.data?.length !== 1) throw new Error();
      flagChanged = false;
    });
    if (!restored) throw new Error("cleanup_failed:playlist_flag_restore");
  }

  let recordsReconciled = true;
  if (cleanup.inviteCodeHashes.length) {
    recordsReconciled = await attempt("synthetic_invite_reconciliation", async () => {
      const result = await admin.from("staging_invites").select("id").in("code_hash", cleanup.inviteCodeHashes);
      if (result.error) throw new Error();
      cleanup.inviteIds = [...new Set([...cleanup.inviteIds, ...(result.data ?? []).map((row) => row.id)])];
    });
  }
  if (cleanup.userEmails.length) {
    const usersReconciled = await attempt("synthetic_auth_reconciliation", async () => {
      const wanted = new Set(cleanup.userEmails.map((email) => email.toLowerCase()));
      const perPage = 1000;
      for (let page = 1; page <= 100; page++) {
        const result = await admin.auth.admin.listUsers({ page, perPage });
        if (result.error) throw new Error();
        for (const user of result.data.users) {
          if (!user.email || !wanted.has(user.email.toLowerCase())) continue;
          cleanup.userIds = [...new Set([...cleanup.userIds, user.id])];
          allUserIds.add(user.id);
        }
        if (result.data.users.length < perPage) break;
      }
    });
    recordsReconciled = recordsReconciled && usersReconciled;
  }
  if (!recordsReconciled) throw new Error("cleanup_failed:synthetic_record_reconciliation");

  let assetsListed = cleanup.userIds.length === 0;
  if (cleanup.userIds.length) {
    assetsListed = await attempt("media_asset_listing", async () => {
      const result = await admin.from("post_media_assets").select("storage_path").in("owner_id", cleanup.userIds);
      if (result.error) throw new Error();
      cleanup.storagePaths = [...new Set([...cleanup.storagePaths, ...(result.data ?? []).map((row) => row.storage_path).filter(Boolean)])];
    });
  }
  let objectsRemoved = cleanup.storagePaths.length === 0;
  if (cleanup.storagePaths.length) {
    objectsRemoved = await attempt("media_object_cleanup", async () => {
      const result = await admin.storage.from("media").remove([...cleanup.storagePaths]);
      if (result.error) throw new Error();
      cleanup.storagePaths.length = 0;
    });
  }
  if (assetsListed && objectsRemoved && cleanup.userIds.length) {
    const playlistsRemoved = await attempt("playlist_cleanup", async () => {
      const result = await admin.from("playlists").delete().in("owner_id", cleanup.userIds);
      if (result.error) throw new Error();
    });
    const postsRemoved = await attempt("post_cleanup", async () => {
      const result = await admin.from("content_posts").delete().in("author_id", cleanup.userIds);
      if (result.error) throw new Error();
    });
    const usesRemoved = await attempt("invite_use_cleanup", async () => {
      const result = await admin.from("staging_invite_uses").delete().in("user_id", cleanup.userIds);
      if (result.error) throw new Error();
    });
    if (playlistsRemoved && postsRemoved && usesRemoved) {
      for (const userId of [...cleanup.userIds]) {
        const deleted = await attempt("synthetic_auth_user_cleanup", async () => {
          const result = await admin.auth.admin.deleteUser(userId);
          if (result.error && result.error.status !== 404 && result.error.code !== "user_not_found") throw new Error();
          cleanup.userIds.splice(cleanup.userIds.indexOf(userId), 1);
        });
        if (!deleted) break;
      }
    }
  }
  for (const inviteId of [...cleanup.inviteIds]) {
    await attempt("synthetic_invite_cleanup", async () => {
      const result = await admin.from("staging_invites").delete().eq("id", inviteId);
      if (result.error) throw new Error();
      cleanup.inviteIds.splice(cleanup.inviteIds.indexOf(inviteId), 1);
    });
  }
  if (cleanup.userIds.length) failures.push("synthetic_users_pending");
  if (cleanup.inviteIds.length) failures.push("synthetic_invites_pending");
  if (cleanup.storagePaths.length) failures.push("synthetic_media_pending");
  if (flagChanged) failures.push("playlist_flag_pending");
  if (failures.length) throw new Error(`cleanup_failed:${[...new Set(failures)].join(",")}`);

  const control = await requireResult(admin.from("launch_control").select("legal_status").eq("id", 1).single(), "cleanup_legal_hold_check");
  const feature = await requireResult(admin.from("feature_flags").select("enabled").eq("key", "playlists").single(), "cleanup_playlist_flag_check");
  assert(control.data.legal_status === "hold" && feature.data.enabled === false, "cleanup_hold_and_flag_state");
  if (allUserIds.size) {
    const profiles = await requireResult(admin.from("profiles").select("id").in("id", [...allUserIds]).limit(allUserIds.size), "cleanup_profile_audit");
    const posts = await requireResult(admin.from("content_posts").select("id").in("author_id", [...allUserIds]).limit(100), "cleanup_post_audit");
    const lists = await requireResult(admin.from("playlists").select("id").in("owner_id", [...allUserIds]).limit(100), "cleanup_playlist_audit");
    assert(!(profiles.data?.length) && !(posts.data?.length) && !(lists.data?.length), "synthetic_rows_removed");
  }
  const wantedEmails = new Set(cleanup.userEmails.map((email) => email.toLowerCase()));
  if (wantedEmails.size) {
    const remainingEmails = new Set();
    const perPage = 1000;
    for (let page = 1; page <= 100; page++) {
      const users = await requireResult(admin.auth.admin.listUsers({ page, perPage }), "cleanup_auth_user_audit");
      for (const user of users.data.users) if (user.email && wantedEmails.has(user.email.toLowerCase())) remainingEmails.add(user.email.toLowerCase());
      if (users.data.users.length < perPage) break;
    }
    assert(remainingEmails.size === 0, "synthetic_auth_users_removed");
  }
  for (const storagePath of allStoragePaths) {
    const object = await admin.storage.from("media").download(storagePath);
    assert(Boolean(object.error) && String(object.error.statusCode) === "404", "synthetic_storage_object_removed");
  }
  cleanupComplete = true;
}

async function main() {
  checkNamespace();
  assert(fs.existsSync(videoFixture), "synthetic_video_fixture_present");
  const { apiOrigin, publishableKey, serviceRoleKey } = localStatus();
  const webEnvPath = path.join(root, ".env.local");
  const webEnv = parseEnvFile(webEnvPath);
  assert(webEnv.VITE_FAITHSCROLL_LOCAL_ONLY === "1" && webEnv.VITE_SUPABASE_URL === apiOrigin && webEnv.VITE_SUPABASE_PUBLISHABLE_KEY === publishableKey, "web_env_matches_local_stack");
  assert((fs.statSync(webEnvPath).mode & 0o777) === 0o600 && apiOrigin.startsWith("http://127.0.0.1:"), "private_loopback_web_env");

  admin = createClient(apiOrigin, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const control = await requireResult(admin.from("launch_control").select("legal_status").eq("id", 1).single(), "launch_control_read");
  assert(control.data.legal_status === "hold", "legal_hold_still_active");
  const mediaBucket = await requireResult(admin.storage.getBucket("media"), "private_media_bucket_read");
  assert(mediaBucket.data.public === false, "private_media_bucket_required");
  const flag = await requireResult(admin.from("feature_flags").select("enabled").eq("key", "playlists").single(), "playlist_flag_read");
  originalPlaylistFlag = flag.data.enabled;
  assert(originalPlaylistFlag === false, "playlists_flag_must_start_disabled");

  const allowedPreflight = await fetch(`${apiOrigin}/functions/v1/api/v1/config`, {
    method: "OPTIONS", headers: { Origin: appOrigin, "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": "authorization,content-type,apikey,x-client-info" },
  });
  const allowedMethods = (allowedPreflight.headers.get("access-control-allow-methods") ?? "").split(",").map((method) => method.trim());
  assert(allowedPreflight.status === 204 && allowedPreflight.headers.get("access-control-allow-origin") === appOrigin && allowedMethods.includes("PUT"), "loopback_cors_put_allowed");
  const deniedPreflight = await fetch(`${apiOrigin}/functions/v1/api/v1/config`, {
    method: "OPTIONS", headers: { Origin: previewOrigin, "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": "authorization,content-type,apikey,x-client-info" },
  });
  assert(deniedPreflight.status === 204 && !deniedPreflight.headers.has("access-control-allow-origin"), "remote_preview_cors_denied");
  check("launch legal hold remains active; PUT preflight is allowed only from loopback web origin");

  const owner = await createSyntheticAccount("owner");
  const friend = await createSyntheticAccount("friend");
  const viewer = await createSyntheticAccount("viewer");
  await requireResult(admin.from("follows").insert([
    { follower_id: owner.userId, followed_id: friend.userId },
    { follower_id: friend.userId, followed_id: owner.userId },
  ]), "synthetic_mutual_follow_create");

  const videoBytes = fs.readFileSync(videoFixture);
  const posterBytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aI6cAAAAASUVORK5CYII=", "base64");
  const ownerA = await createSyntheticVideo(owner, "Synthetic playlist A", apiOrigin, videoBytes, posterBytes);
  const friendB = await createSyntheticVideo(friend, "Synthetic playlist B", apiOrigin, videoBytes, posterBytes);
  const ownerC = await createSyntheticVideo(owner, "Synthetic playlist C", apiOrigin, videoBytes, posterBytes);
  const ownerD = await createSyntheticVideo(owner, "Synthetic playlist D", apiOrigin, videoBytes, posterBytes);

  flagChanged = true;
  const enabled = await admin.from("feature_flags").update({ enabled: true }).eq("key", "playlists").select("key");
  if (enabled.error || enabled.data?.length !== 1) throw new Error("enable_disposable_playlist_flag");
  const configResponse = await fetch(`${apiOrigin}/functions/v1/api/v1/config`, { headers: { apikey: publishableKey } });
  const config = await configResponse.json();
  assert(configResponse.ok && config.flags?.playlists === true && config.legal_status === "hold" && config.publication_allowed === false, "local_flag_enabled_without_publication");
  check("playlists flag enabled only in the disposable local database; official publication remains blocked");

  const ownerToken = await signIn(owner, apiOrigin, publishableKey);
  const friendToken = await signIn(friend, apiOrigin, publishableKey);
  const viewerToken = await signIn(viewer, apiOrigin, publishableKey);
  for (const token of [ownerToken, viewerToken]) {
    for (const table of ["playlists", "playlist_access", "playlist_items"]) {
      await assertClientTableDenied(apiOrigin, publishableKey, token, table);
    }
  }
  check("direct authenticated-client reads are denied for all three playlist tables");
  const ownerCovers = await apiRequest(apiOrigin, publishableKey, ownerToken, "/v1/playlists/covers");
  assert(ownerCovers.response.ok && ownerCovers.payload.covers.some((cover) => cover.asset_id === ownerA.posterAssetId)
    && !ownerCovers.payload.covers.some((cover) => cover.asset_id === friendB.posterAssetId), "cover_gallery_is_owner_scoped");

  let blockedExternal = 0;
  let blockedCollector = 0;
  browser = await chromium.launch({
    executablePath: process.env.FAITHSCROLL_CHROMIUM_PATH ?? "/usr/bin/chromium", headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-background-networking", "--disable-sync", "--no-first-run", "--no-default-browser-check", "--autoplay-policy=no-user-gesture-required"],
  });
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/*", async (route) => {
    const raw = route.request().url();
    let url;
    try { url = new URL(raw); } catch { blockedExternal++; await route.abort(); return; }
    if (url.protocol === "data:" || url.protocol === "blob:") { await route.continue(); return; }
    if (!["127.0.0.1", "localhost", "::1"].includes(url.hostname.replace(/^\[|\]$/g, ""))) { blockedExternal++; await route.abort(); return; }
    if (url.pathname === "/__manus__/logs" || url.pathname.startsWith("/__manus__/logs/")) { blockedCollector++; await route.abort(); return; }
    await route.continue();
  });

  const page = await context.newPage();
  fatalCheck = "browser_login";
  await page.goto(appOrigin, { waitUntil: "domcontentloaded", timeout: 20_000 });
  await page.locator('input[type="email"]').fill(owner.email);
  await page.locator('input[type="password"]').fill(owner.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  const feedLink = page.getByRole("link", { name: "Open private staging Home feed" });
  await feedLink.waitFor({ state: "visible", timeout: 15_000 });
  await feedLink.click();
  await page.waitForURL("**/feed", { timeout: 10_000 });
  const playlists = page.locator('section[aria-label="Playlists"]');
  await playlists.waitFor({ state: "visible", timeout: 20_000 });
  await playlists.getByRole("heading", { name: "Playlists", exact: true }).waitFor();
  fatalCheck = "web_playlist_create";
  const playlistTitle = `Synthetic playlist ${randomBytes(4).toString("hex")}`;
  const createForm = playlists.locator("form");
  await createForm.getByLabel("Title", { exact: true }).fill(playlistTitle);
  await createForm.getByLabel("Description", { exact: true }).fill("Synthetic privacy and playback integration fixture.");
  await createForm.locator("select").selectOption("public");
  const createPromise = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/v1/playlists"));
  await playlists.getByRole("button", { name: "Create private-by-default playlist" }).click();
  const createResponse = await createPromise;
  const createPayload = await createResponse.json();
  assert(createResponse.status() === 201 && createPayload.playlist?.id && Array.isArray(createPayload.playlist.items) && createPayload.playlist.item_count === 0, "web_create_returns_detail_contract");
  const publicPlaylistId = createPayload.playlist.id;
  cleanup.playlistIds.push(publicPlaylistId);
  await playlists.getByRole("heading", { name: "Edit playlist", exact: true }).waitFor();
  check("web app creates and opens a public playlist with the shared detail contract");

  fatalCheck = "web_add_videos";
  for (const video of [ownerA, friendB, ownerC, ownerD]) {
    const selector = playlists.getByLabel("Add an eligible published video");
    await selector.selectOption(video.postId);
    const itemPromise = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith(`/v1/playlists/${publicPlaylistId}/items`));
    await playlists.getByRole("button", { name: "Add video", exact: true }).click();
    const response = await itemPromise;
    const payload = await response.json();
    assert(response.status() === 201 && payload.item?.available === true && payload.item?.post_id === video.postId, "append_item_response_contract");
  }
  const itemTitleLocator = playlists.locator("ol li strong");
  const originalOrder = [ownerA.title, friendB.title, ownerC.title, ownerD.title];
  await waitForTextOrder(itemTitleLocator, originalOrder);

  fatalCheck = "web_cover_and_playback";
  const editedTitle = `${playlistTitle} edited`;
  const selectedPlaylist = playlists.locator('section[aria-label="Selected playlist"]');
  await selectedPlaylist.locator("input").first().fill(editedTitle);
  await selectedPlaylist.locator("textarea").first().fill("Edited synthetic playlist details for integration verification.");
  const coverPicker = selectedPlaylist.locator("select").nth(1);
  await coverPicker.selectOption(ownerA.posterAssetId);
  await playlists.getByRole("img", { name: "Selected playlist cover preview" }).waitFor({ state: "visible", timeout: 10_000 });
  const saveResponsePromise = page.waitForResponse((response) => response.request().method() === "PATCH" && new URL(response.url()).pathname.endsWith(`/v1/playlists/${publicPlaylistId}`));
  await selectedPlaylist.getByRole("button", { name: "Save playlist details" }).click();
  const saveResponse = await saveResponsePromise;
  const savedPayload = await saveResponse.json();
  assert(saveResponse.status() === 200 && savedPayload.playlist?.title === editedTitle
    && savedPayload.playlist?.description === "Edited synthetic playlist details for integration verification." , "web_edit_returns_updated_detail");
  await playlists.locator('video').first().waitFor({ state: "visible", timeout: 10_000 });
  await playlists.getByRole("button", { name: "Play this video" }).first().click();
  const playback = await waitForPlayback(playlists.locator("video").first());
  assert(playback.ended && playback.readyState >= 2 && playback.duration >= 1.5 && playback.duration <= 3.5, "web_playlist_video_playback");
  check("web client selects a video poster, saves the playlist, and plays the signed synthetic MP4 to completion");

  fatalCheck = "web_reorder";
  await playlists.getByRole("button", { name: "Move down", exact: true }).first().click();
  await waitForTextOrder(itemTitleLocator, [friendB.title, ownerA.title, ownerC.title, ownerD.title]);
  await playlists.getByRole("button", { name: "Move up", exact: true }).nth(1).click();
  await waitForTextOrder(itemTitleLocator, originalOrder);
  check("web client reorders items atomically and restores the original sequence");

  fatalCheck = "privacy_and_idor";
  const listResponse = await apiRequest(apiOrigin, publishableKey, ownerToken, "/v1/playlists/mine");
  assert(listResponse.response.ok && listResponse.payload.playlists.some((item) => item.id === publicPlaylistId && item.item_count === 4), "owner_summary_item_count");
  const ownerDetailBefore = await apiRequest(apiOrigin, publishableKey, ownerToken, `/v1/playlists/${publicPlaylistId}`);
  assert(ownerDetailBefore.response.ok && ownerDetailBefore.payload.playlist.title === editedTitle
    && ownerDetailBefore.payload.playlist.description === "Edited synthetic playlist details for integration verification."
    && ownerDetailBefore.payload.playlist.cover_asset_id === ownerA.posterAssetId
    && ownerDetailBefore.payload.playlist.items.length === 4 && ownerDetailBefore.payload.playlist.items.every((item, position) => item.position === position), "owner_detail_and_cover");
  for (const url of [ownerDetailBefore.payload.playlist.cover_url, ...ownerDetailBefore.payload.playlist.items.map((item) => item.video_url)]) {
    assertShortLivedSignedUrl(url, apiOrigin);
  }
  const anonymousMedia = await fetch(`${apiOrigin}/storage/v1/object/public/media/${ownerA.videoPath.split("/").map(encodeURIComponent).join("/")}`, {
    headers: { apikey: publishableKey }, redirect: "error",
  });
  assert(!anonymousMedia.ok, "private_playlist_media_rejects_anonymous_object_read");
  check("playlist video and cover URLs are loopback signed reads expiring within 300 seconds; anonymous media access is denied");
  const mainItemIds = ownerDetailBefore.payload.playlist.items.map((item) => item.id);
  const reorder = await apiRequest(apiOrigin, publishableKey, ownerToken, `/v1/playlists/${publicPlaylistId}/order`, { method: "PUT", body: { item_ids: [mainItemIds[3], mainItemIds[0], mainItemIds[1], mainItemIds[2]] } });
  assert(reorder.response.ok && JSON.stringify(reorder.payload.item_ids) === JSON.stringify([mainItemIds[3], mainItemIds[0], mainItemIds[1], mainItemIds[2]]), "api_reorder_contract");
  const reorderBack = await apiRequest(apiOrigin, publishableKey, ownerToken, `/v1/playlists/${publicPlaylistId}/order`, { method: "PUT", body: { item_ids: mainItemIds } });
  assert(reorderBack.response.ok, "api_reorder_restore");

  const viewerDelete = await apiRequest(apiOrigin, publishableKey, viewerToken, `/v1/playlists/${publicPlaylistId}/items/${mainItemIds[0]}`, { method: "DELETE" });
  assert(viewerDelete.response.status === 404, "cross_account_item_delete_denied");
  const stolenCover = await apiRequest(apiOrigin, publishableKey, ownerToken, `/v1/playlists/${publicPlaylistId}`, { method: "PATCH", body: { cover_asset_id: friendB.posterAssetId } });
  assert(stolenCover.response.status === 404, "foreign_cover_asset_denied");

  await requireResult(admin.from("content_posts").update({ audience: "only_me" }).eq("id", friendB.postId), "synthetic_source_privacy_change");
  const ownerHidden = await apiRequest(apiOrigin, publishableKey, ownerToken, `/v1/playlists/${publicPlaylistId}`);
  assert(ownerHidden.response.ok && ownerHidden.payload.playlist.items.length === 4
    && ownerHidden.payload.playlist.items[1].available === false && ownerHidden.payload.playlist.items[1].position === 1, "owner_gets_generic_unavailable_slot");
  const outsiderHidden = await apiRequest(apiOrigin, publishableKey, viewerToken, `/v1/playlists/${publicPlaylistId}`);
  assert(outsiderHidden.response.ok && outsiderHidden.payload.playlist.item_count === 3
    && outsiderHidden.payload.playlist.items.map((item) => item.position).join(",") === "0,1,2"
    && outsiderHidden.payload.playlist.items.every((item) => item.post_id !== friendB.postId && item.title !== friendB.title), "hidden_item_filtered_and_positions_renumbered");
  const newlyIneligible = await apiRequest(apiOrigin, publishableKey, ownerToken, `/v1/playlists/${publicPlaylistId}/items`, { method: "POST", body: { post_id: friendB.postId } });
  assert(newlyIneligible.response.status === 409, "currently_inaccessible_video_cannot_be_added");
  check("item privacy is rechecked; outsiders see no hidden item details or position gaps; cross-account item and cover writes are denied");

  fatalCheck = "friends_and_private_playlist_visibility";
  const friendPlaylistResponse = await apiRequest(apiOrigin, publishableKey, ownerToken, "/v1/playlists", { method: "POST", body: { title: "Synthetic friends playlist", description: "", privacy: "friends" } });
  assert(friendPlaylistResponse.response.status === 201, "friends_playlist_create");
  const friendsPlaylistId = friendPlaylistResponse.payload.playlist.id;
  cleanup.playlistIds.push(friendsPlaylistId);
  const friendCanRead = await apiRequest(apiOrigin, publishableKey, friendToken, `/v1/playlists/${friendsPlaylistId}`);
  const nonFriendCannotRead = await apiRequest(apiOrigin, publishableKey, viewerToken, `/v1/playlists/${friendsPlaylistId}`);
  assert(friendCanRead.response.ok && nonFriendCannotRead.response.status === 404, "mutual_friend_access_only");
  await requireResult(admin.from("follows").delete().eq("follower_id", owner.userId).eq("followed_id", friend.userId), "break_synthetic_mutual_follow");
  const afterMutualFollowRevoked = await apiRequest(apiOrigin, publishableKey, friendToken, `/v1/playlists/${friendsPlaylistId}`);
  assert(afterMutualFollowRevoked.response.status === 404, "friends_playlist_access_revoked_after_unfollow");
  await requireResult(admin.from("follows").insert({ follower_id: owner.userId, followed_id: friend.userId }), "restore_synthetic_mutual_follow");
  await requireResult(admin.from("account_settings").upsert({ user_id: owner.userId, is_private: true }), "set_synthetic_owner_profile_private");
  await requireResult(admin.from("follows").delete().eq("follower_id", friend.userId).eq("followed_id", owner.userId), "remove_synthetic_profile_follower");
  const afterProfilePrivacyChanged = await apiRequest(apiOrigin, publishableKey, friendToken, `/v1/playlists/${friendsPlaylistId}`);
  assert(afterProfilePrivacyChanged.response.status === 404, "friends_playlist_hidden_after_profile_visibility_change");
  await requireResult(admin.from("follows").insert({ follower_id: friend.userId, followed_id: owner.userId }), "restore_synthetic_profile_follower");
  await requireResult(admin.from("account_settings").delete().eq("user_id", owner.userId), "restore_synthetic_owner_profile_visibility");
  const privatePlaylistResponse = await apiRequest(apiOrigin, publishableKey, ownerToken, "/v1/playlists", { method: "POST", body: { title: "Synthetic private playlist", description: "", privacy: "only_me" } });
  assert(privatePlaylistResponse.response.status === 201, "private_playlist_create");
  const privatePlaylistId = privatePlaylistResponse.payload.playlist.id;
  cleanup.playlistIds.push(privatePlaylistId);
  const privateRead = await apiRequest(apiOrigin, publishableKey, friendToken, `/v1/playlists/${privatePlaylistId}`);
  assert(privateRead.response.status === 404, "only_me_playlist_denied_to_others");
  check("friends playlists require current mutual follows; only_me playlists stay hidden from every other account");

  fatalCheck = "removed_video_and_item_delete";
  await requireResult(admin.from("content_posts").delete().eq("id", ownerC.postId), "synthetic_source_video_remove");
  const removedObjectPaths = [ownerC.videoPath, ownerC.posterPath];
  const storageRemoval = await admin.storage.from("media").remove(removedObjectPaths);
  if (storageRemoval.error) throw new Error("synthetic_removed_media_object_cleanup");
  cleanup.storagePaths = cleanup.storagePaths.filter((item) => !removedObjectPaths.includes(item));
  const ownerWithMissing = await apiRequest(apiOrigin, publishableKey, ownerToken, `/v1/playlists/${publicPlaylistId}`);
  const viewerWithMissing = await apiRequest(apiOrigin, publishableKey, viewerToken, `/v1/playlists/${publicPlaylistId}`);
  assert(ownerWithMissing.response.ok && ownerWithMissing.payload.playlist.items[2].available === false, "owner_sees_generic_removed_video_slot");
  assert(viewerWithMissing.response.ok && viewerWithMissing.payload.playlist.item_count === 2
    && viewerWithMissing.payload.playlist.items.map((item) => item.position).join(",") === "0,1", "viewer_sees_only_currently_available_items");
  const addRemoved = await apiRequest(apiOrigin, publishableKey, ownerToken, `/v1/playlists/${publicPlaylistId}/items`, { method: "POST", body: { post_id: ownerC.postId } });
  assert(addRemoved.response.status === 409, "removed_video_cannot_be_added");
  const ownerUnavailableItemId = ownerWithMissing.payload.playlist.items[2].id;
  const removedItem = await apiRequest(apiOrigin, publishableKey, ownerToken, `/v1/playlists/${publicPlaylistId}/items/${ownerUnavailableItemId}`, { method: "DELETE" });
  assert(removedItem.response.ok && removedItem.payload.removed === true, "owner_can_remove_unavailable_slot");
  check("removed source videos are gracefully hidden from viewers and remain removable by the playlist owner");

  fatalCheck = "browser_delete_stale_state";
  page.once("dialog", (dialog) => void dialog.accept());
  const ownPlaylistRow = playlists.locator('section[aria-label="Your playlists"] article').filter({ hasText: editedTitle });
  await ownPlaylistRow.getByRole("button", { name: "Remove", exact: true }).click();
  await ownPlaylistRow.waitFor({ state: "detached", timeout: 10_000 });
  await playlists.getByText("Playlists are disabled by the server feature flag.", { exact: false }).waitFor({ state: "hidden" }).catch(() => {});
  assert(await playlists.getByRole("heading", { name: "Playlists", exact: true }).isVisible(), "delete_does_not_hide_playlist_experience");
  const deletedDetail = await apiRequest(apiOrigin, publishableKey, ownerToken, `/v1/playlists/${publicPlaylistId}`);
  assert(deletedDetail.response.status === 404, "deleted_playlist_not_retrievable");
  check("web deletion refreshes lists without stale-detail failure; the feature remains visible and the playlist is hidden");

  await new Promise((resolve) => setTimeout(resolve, 500));
  assert(blockedExternal === 0, "browser_attempted_no_non_loopback_requests");
  check(`browser made no non-loopback requests; debug collector blocked (${blockedCollector} request${blockedCollector === 1 ? "" : "s"})`);
  await context.close();
  await browser.close();
  browser = undefined;
  await cleanupLocalData(apiOrigin, publishableKey);
  check("all synthetic profiles, invites, playlists, posts, media objects were cleaned; playlists flag is disabled and legal hold unchanged");
  console.log("RESULT: isolated synthetic playlist integration passed; no shared service, deployment, telemetry, real-user data, or paid service was used.");
}

try {
  await main();
} catch (error) {
  const code = error instanceof Error ? error.message : "unknown";
  console.error(`FAILED: ${fatalCheck} (${code})`);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (!cleanupComplete) {
    try {
      const { apiOrigin, publishableKey, serviceRoleKey } = localStatus();
      if (!admin) admin = createClient(apiOrigin, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
      await cleanupLocalData(apiOrigin, publishableKey);
    } catch (error) {
      const code = error instanceof Error ? error.message : "unknown";
      console.error(`CLEANUP FAILED: ${code}; retain the isolated local stack for controlled cleanup before reuse.`);
      process.exitCode = 1;
    }
  }
}
