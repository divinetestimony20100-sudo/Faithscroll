import { createHash, randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(root, "node_modules", ".bin", "supabase");
const webOrigin = "http://127.0.0.1:3000";
const cleanup = { userId: null, inviteId: null, postId: null, switchUserId: null, switchInviteId: null };
let admin;
let originalSearchFlag;
let flagChanged = false;
let browser;
let cleanupComplete = false;

function assert(condition, label) {
  if (!condition) throw new Error(label);
}

function check(label) {
  console.log(`PASS: ${label}`);
}

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

function inspectNamespace() {
  for (const args of [["-o", "link", "show"], ["route", "show", "default"], ["-6", "route", "show", "default"]]) {
    const result = spawnSync("ip", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    assert(result.status === 0, "namespace_inspection_failed");
    if (args[0] === "-o") {
      const names = result.stdout.split("\n").filter(Boolean).map((line) => line.split(": ")[1]?.split("@")[0]).filter(Boolean).sort();
      assert(names.length === 1 && names[0] === "lo", "loopback_only_interface_required");
    } else assert(result.stdout.trim() === "", "default_route_must_be_absent");
  }
}

function getLocalCredentials() {
  const result = spawnSync(cli, ["--workdir", path.join(root, "backend"), "stack", "status", "--output-format", "json"], {
    cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 4 * 1024 * 1024,
  });
  assert(result.status === 0, "local_stack_status_unavailable");
  let status;
  try { status = JSON.parse(result.stdout); } catch { throw new Error("local_stack_status_invalid"); }
  assert(status.runtime === "native", "native_loopback_stack_required");
  const env = status.env ?? {};
  let parsed;
  try { parsed = new URL(String(env.API_URL ?? "")); } catch { throw new Error("local_api_url_invalid"); }
  const loopback = ["127.0.0.1", "localhost", "::1"];
  assert(parsed.protocol === "http:" && loopback.includes(parsed.hostname.replace(/^\[|\]$/g, ""))
    && !parsed.username && !parsed.password && !parsed.search && !parsed.hash, "loopback_api_required");
  const endpoints = Object.values(status.endpoints ?? {}).flat(Infinity).filter((item) => item && typeof item === "object" && "address" in item);
  assert(endpoints.length > 0 && endpoints.every((item) => loopback.includes(String(item.address).replace(/^\[|\]$/g, ""))), "all_supabase_services_must_bind_loopback");
  const publishableKey = String(env.PUBLISHABLE_KEY ?? env.ANON_KEY ?? "");
  const serviceRoleKey = String(env.SERVICE_ROLE_KEY ?? "");
  assert(publishableKey && !publishableKey.startsWith("sb_secret_") && serviceRoleKey, "local_credentials_missing");
  return { apiOrigin: parsed.origin, publishableKey, serviceRoleKey };
}

function readEnv(filePath) {
  const entries = {};
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match) entries[match[1]] = match[2];
  }
  return entries;
}

async function requireResult(promise, label) {
  const result = await promise;
  if (result?.error) throw new Error(label);
  return result;
}

async function setupSyntheticData(apiOrigin, serviceRoleKey) {
  admin = createClient(apiOrigin, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const flag = await requireResult(admin.from("feature_flags").select("enabled").eq("key", "search").maybeSingle(), "search_flag_read");
  assert(flag.data?.enabled === false, "search_flag_must_start_disabled");
  originalSearchFlag = flag.data.enabled;
  const launch = await requireResult(admin.from("launch_control").select("legal_status").eq("id", 1).maybeSingle(), "legal_hold_read");
  assert(launch.data?.legal_status === "hold", "legal_hold_must_remain_active");

  const suffix = randomBytes(4).toString("hex");
  const email = `faithscroll-search-${suffix}@example.invalid`;
  const password = `${randomBytes(24).toString("base64url")}Aa9!`;
  const username = `fs_search_${suffix}`;
  const user = await requireResult(admin.auth.admin.createUser({ email, password, email_confirm: true }), "synthetic_auth_user_create");
  cleanup.userId = user.data.user?.id ?? null;
  assert(cleanup.userId, "synthetic_auth_user_id");

  const inviteCodeHash = hash(randomBytes(32).toString("base64url"));
  const invite = await requireResult(admin.from("staging_invites").insert({
    code_hash: inviteCodeHash, kind: "test", label: "temporary synthetic search browser test",
    max_uses: 1, uses: 1, expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  }).select("id").single(), "synthetic_invite_create");
  cleanup.inviteId = invite.data.id;
  await requireResult(admin.from("staging_invite_uses").insert({ invite_id: cleanup.inviteId, user_id: cleanup.userId }), "synthetic_invite_use_create");
  await requireResult(admin.from("profiles").insert({
    id: cleanup.userId, username, display_name: "Synthetic Search Browser", account_kind: "test", status: "active", is_18_plus_declared: true,
  }), "synthetic_test_profile_create");

  const switchEmail = `faithscroll-search-switch-${suffix}@example.invalid`;
  const switchPassword = `${randomBytes(24).toString("base64url")}Bb8!`;
  const switchUsername = `fs_switch_${suffix}`;
  const switchUser = await requireResult(admin.auth.admin.createUser({ email: switchEmail, password: switchPassword, email_confirm: true }), "synthetic_switch_user_create");
  cleanup.switchUserId = switchUser.data.user?.id ?? null;
  assert(cleanup.switchUserId, "synthetic_switch_user_id");
  const switchInvite = await requireResult(admin.from("staging_invites").insert({
    code_hash: hash(randomBytes(32).toString("base64url")), kind: "test", label: "temporary synthetic account-switch browser test",
    max_uses: 1, uses: 1, expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  }).select("id").single(), "synthetic_switch_invite_create");
  cleanup.switchInviteId = switchInvite.data.id;
  await requireResult(admin.from("staging_invite_uses").insert({ invite_id: cleanup.switchInviteId, user_id: cleanup.switchUserId }), "synthetic_switch_invite_use_create");
  await requireResult(admin.from("profiles").insert({
    id: cleanup.switchUserId, username: switchUsername, display_name: "Synthetic Switch Browser", account_kind: "test", status: "active", is_18_plus_declared: true,
  }), "synthetic_switch_profile_create");

  cleanup.postId = randomUUID();
  await requireResult(admin.from("content_posts").insert({
    id: cleanup.postId, author_id: cleanup.userId, format: "video", title: `browsersearchunique ${suffix}`,
    caption: `Synthetic browser search caption #BrowserMarker${suffix}`, topics: [`browser topic ${suffix}`],
    audience: "public", status: "draft", moderation_status: "pending", is_official: false,
    idempotency_key: randomUUID(), published_at: null,
  }), "synthetic_post_create");
  await requireResult(admin.from("post_media_assets").insert({
    post_id: cleanup.postId, owner_id: cleanup.userId, media_kind: "video", role: "primary", display_order: 0,
    storage_path: `staging/${cleanup.userId}/${cleanup.postId}/synthetic-search-${suffix}.mp4`,
    expected_mime_type: "video/mp4", expected_size_bytes: 1024, actual_mime_type: "video/mp4", actual_size_bytes: 1024,
    signature_verified: true, duration_seconds: 2, status: "ready", upload_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  }), "synthetic_ready_media_metadata_create");
  await requireResult(admin.from("content_posts").update({ status: "published", moderation_status: "approved", published_at: new Date().toISOString() }).eq("id", cleanup.postId), "synthetic_post_publish_state");

  const rpc = await requireResult(admin.rpc("svc_search_v1", { p_viewer_id: cleanup.userId, p_query: "browsersearchunique", p_type: "videos", p_limit: 10 }), "synthetic_search_rpc_fixture_check");
  assert(Array.isArray(rpc.data?.results) && rpc.data.results.some((item) => item.post_id === cleanup.postId), "synthetic_search_rpc_fixture_missing");
  flagChanged = true;
  await requireResult(admin.from("feature_flags").update({ enabled: true }).eq("key", "search").select("key").single(), "search_flag_enable_for_local_test");
  return { email, password, username, suffix, switchAccount: { email: switchEmail, password: switchPassword, username: switchUsername }, apiOrigin, publishableKey: getLocalCredentials().publishableKey };
}

async function verifyBrowser(account) {
  browser = await chromium.launch({ headless: true, executablePath: "/usr/bin/chromium", args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const context = await browser.newContext();
  const blockedRequests = [];
  const pageErrors = [];
  const realSearchPayloads = [];
  let failNextSearch = true;
  let delayNextSearch = false;
  let delayedSearchStartedResolve;
  let releaseDelayedSearch;
  const delayedSearchStarted = new Promise((resolve) => { delayedSearchStartedResolve = resolve; });

  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.includes("/__manus__/logs")) return route.abort("blockedbyclient");
    if (url.protocol === "http:" || url.protocol === "https:") {
      if (!["127.0.0.1", "localhost", "::1"].includes(url.hostname.replace(/^\[|\]$/g, ""))) {
        blockedRequests.push(url.origin);
        return route.abort("blockedbyclient");
      }
    }
    if (url.pathname.endsWith("/v1/search") && route.request().method() === "POST" && failNextSearch) {
      failNextSearch = false;
      return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "search_unavailable" } }) });
    }
    if (url.pathname.endsWith("/v1/search") && route.request().method() === "POST" && delayNextSearch) {
      delayNextSearch = false;
      delayedSearchStartedResolve();
      await new Promise((resolve) => { releaseDelayedSearch = resolve; });
      try {
        return await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ results: [
          { kind: "video", post_id: "stale-viewer-result", title: "Stale Viewer Result", caption_excerpt: "must not be shown", author: { username: account.username, display_name: "Synthetic Search Browser" } },
        ] }) });
      } catch { return; }
    }
    return route.continue();
  });
  pageErrors.length = 0;
  const page = await context.newPage();
  page.on("pageerror", () => pageErrors.push("pageerror"));
  page.on("response", (response) => {
    const request = response.request();
    if (request.method() === "POST" && new URL(response.url()).pathname.endsWith("/v1/search") && response.status() === 200) {
      realSearchPayloads.push(response.json().catch(() => null));
    }
  });

  await page.goto(webOrigin, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Email address").fill(account.email);
  await page.getByLabel("Password", { exact: true }).fill(account.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByText("@" + account.username + " · staging test account").waitFor({ timeout: 15_000 });
  check("real Chromium sign-in to the loopback synthetic Auth account");

  await page.goto(`${webOrigin}/search`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Search", exact: true }).waitFor({ timeout: 15_000 });
  check("authenticated web search route loads against loopback config");

  await page.getByLabel("Search terms").fill("browsersearchunique");
  await page.getByLabel("Search category").selectOption("videos");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("alert").getByText("Search could not be completed. Try again shortly.").waitFor({ timeout: 10_000 });
  await page.getByRole("button", { name: "Retry search" }).click();
  const videoResults = page.getByRole("list", { name: "Search results" });
  await videoResults.getByText(`browsersearchunique ${account.suffix}`).waitFor({ timeout: 15_000 });
  await videoResults.getByText("Synthetic Search Browser").waitFor();
  check("search failure state retries to real Edge/PostgreSQL video result");

  await page.getByLabel("Search terms").fill(`browsermarker${account.suffix}`);
  await page.getByLabel("Search category").selectOption("hashtags");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("list", { name: "Search results" }).getByText(`browsermarker${account.suffix}`).waitFor({ timeout: 15_000 });
  check("hashtag category returns the derived synthetic tag");

  await page.getByLabel("Search terms").fill(`browser topic ${account.suffix}`);
  await page.getByLabel("Search category").selectOption("topics");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("list", { name: "Search results" }).getByText(`browser topic ${account.suffix}`).waitFor({ timeout: 15_000 });
  check("topic category returns the synthetic topic");

  await page.getByLabel("Search terms").fill(account.username);
  await page.getByLabel("Search category").selectOption("users");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("list", { name: "Search results" }).getByText("Synthetic Search Browser").waitFor({ timeout: 15_000 });
  check("exact synthetic username appears in user results");

  assert(new URL(page.url()).pathname === "/search" && !new URL(page.url()).search, "query_not_written_to_url");
  const mediaElementCount = await page.locator("video, audio, img").count();
  assert(mediaElementCount === 0, "search_page_must_not_render_media_previews");
  const searchTextStored = await page.evaluate(() => {
    const allValues = [...Object.values(localStorage), ...Object.values(sessionStorage)];
    return allValues.some((value) => /browsersearchunique|browsermarker|browser topic/i.test(value));
  });
  assert(!searchTextStored, "search_terms_must_not_be_stored_in_web_storage");
  assert(blockedRequests.length === 0, "browser_attempted_non_loopback_request");
  assert(pageErrors.length === 0, "browser_page_error");
  assert(realSearchPayloads.length >= 4, "real_search_responses_missing");
  const payloads = await Promise.all(realSearchPayloads);
  const allowedTopKeys = new Set(["results"]);
  for (const payload of payloads) {
    assert(payload && Object.keys(payload).every((key) => allowedTopKeys.has(key)), "response_top_level_allowlist_failed");
    assert(Array.isArray(payload.results), "response_results_missing");
    for (const item of payload.results) {
      const allowed = item.kind === "user" ? ["kind", "username", "display_name"]
        : item.kind === "video" || item.kind === "audio" ? ["kind", "post_id", "title", "caption_excerpt", "author"]
          : item.kind === "hashtag" || item.kind === "topic" ? ["kind", "value"] : [];
      assert(allowed.length > 0 && Object.keys(item).every((key) => allowed.includes(key)), "response_item_allowlist_failed");
      if (item.author) assert(Object.keys(item.author).every((key) => ["username", "display_name"].includes(key)), "response_author_allowlist_failed");
    }
  }
  check("no external requests, query URL/storage persistence, media previews, or non-allowlisted response fields");
  await page.getByRole("button", { name: "Clear query" }).click();
  assert((await page.getByLabel("Search terms").inputValue()) === "", "clear_query_failed");
  check("clear query control clears form state");

  delayNextSearch = true;
  await page.getByLabel("Search terms").fill("pending-old-viewer-query");
  await page.getByLabel("Search category").selectOption("videos");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await delayedSearchStarted;
  const switchPage = await context.newPage();
  switchPage.on("pageerror", () => pageErrors.push("switch_pageerror"));
  const switchAuthRequests = [];
  const switchAuthStatuses = [];
  switchPage.on("request", (request) => {
    if (new URL(request.url()).pathname === "/auth/v1/token") switchAuthRequests.push(request.method());
  });
  switchPage.on("response", (response) => {
    if (new URL(response.url()).pathname === "/auth/v1/token") switchAuthStatuses.push(response.status());
  });
  await switchPage.goto(webOrigin, { waitUntil: "domcontentloaded" });
  await switchPage.getByRole("button", { name: "Sign out", exact: true }).click();
  await switchPage.getByLabel("Email address").waitFor({ timeout: 10_000 });
  await switchPage.getByRole("status").filter({ hasText: "You are signed out." }).waitFor({ timeout: 10_000 });
  await switchPage.getByLabel("Email address").fill(account.switchAccount.email);
  await switchPage.getByLabel("Password", { exact: true }).fill(account.switchAccount.password);
  await switchPage.getByRole("button", { name: "Sign in", exact: true }).click();
  try {
    await switchPage.getByText("@" + account.switchAccount.username + " · staging test account").waitFor({ timeout: 15_000 });
  } catch {
    const alertCount = await switchPage.getByRole("alert").count();
    const formState = await switchPage.locator("form.auth-form").evaluate((form, expectedEmail) => {
      const email = form.querySelector('input[type="email"]');
      const password = form.querySelector('input[type="password"]');
      const submit = form.querySelector('button[type="submit"]');
      return { valid: form.checkValidity(), emailValid: email?.checkValidity(), emailMatchesTarget: email?.value === expectedEmail, passwordValid: password?.checkValidity(), submitDisabled: submit?.disabled };
    }, account.switchAccount.email).catch(() => null);
    throw new Error(`switch_account_signin_failed:requests=${switchAuthRequests.length}:statuses=${switchAuthStatuses.join(",") || "none"}:form=${JSON.stringify(formState)}:alerts=${alertCount}`);
  }
  await page.getByLabel("Search terms").waitFor({ timeout: 15_000 });
  await page.waitForFunction(() => {
    const input = document.querySelector("#unified-search-query");
    return input instanceof HTMLInputElement && input.value === "";
  }, { timeout: 10_000 });
  releaseDelayedSearch?.();
  await page.waitForTimeout(250);
  assert((await page.getByText("Stale Viewer Result", { exact: true }).count()) === 0, "stale_viewer_result_must_not_return");
  assert((await page.getByLabel("Search terms").inputValue()) === "", "query_must_clear_on_viewer_change");
  check("in-place account switch clears prior query/results and ignores a delayed old-viewer response");

  await browser.close();
  browser = null;
}

async function cleanupLocal() {
  if (!admin || cleanupComplete) return;
  const failures = [];
  const attempt = async (name, operation) => { try { await operation(); return true; } catch { failures.push(name); return false; } };
  if (flagChanged) {
    await attempt("search_flag_restore", async () => {
      const result = await admin.from("feature_flags").update({ enabled: originalSearchFlag }).eq("key", "search").select("key");
      if (result.error || result.data?.length !== 1) throw new Error();
      flagChanged = false;
    });
  }
  if (cleanup.postId) await attempt("synthetic_post_delete", async () => {
    const result = await admin.from("content_posts").delete().eq("id", cleanup.postId);
    if (result.error) throw new Error();
  });
  if (cleanup.userId) await attempt("synthetic_auth_user_delete", async () => {
    const result = await admin.auth.admin.deleteUser(cleanup.userId);
    if (result.error) throw new Error();
  });
  if (cleanup.switchUserId) await attempt("synthetic_switch_auth_user_delete", async () => {
    const result = await admin.auth.admin.deleteUser(cleanup.switchUserId);
    if (result.error) throw new Error();
  });
  if (cleanup.inviteId) await attempt("synthetic_invite_delete", async () => {
    const result = await admin.from("staging_invites").delete().eq("id", cleanup.inviteId);
    if (result.error) throw new Error();
  });
  if (cleanup.switchInviteId) await attempt("synthetic_switch_invite_delete", async () => {
    const result = await admin.from("staging_invites").delete().eq("id", cleanup.switchInviteId);
    if (result.error) throw new Error();
  });
  if (browser) { await attempt("browser_close", async () => browser.close()); browser = null; }
  if (failures.length) throw new Error(`cleanup_failed:${failures.join(",")}`);

  const flag = await requireResult(admin.from("feature_flags").select("enabled").eq("key", "search").maybeSingle(), "cleanup_search_flag_audit");
  assert(flag.data?.enabled === false, "cleanup_search_flag_not_off");
  const launch = await requireResult(admin.from("launch_control").select("legal_status").eq("id", 1).maybeSingle(), "cleanup_legal_hold_audit");
  assert(launch.data?.legal_status === "hold", "cleanup_legal_hold_changed");
  if (cleanup.userId) {
    const profile = await requireResult(admin.from("profiles").select("id").eq("id", cleanup.userId), "cleanup_profile_audit");
    assert((profile.data ?? []).length === 0, "cleanup_profile_remains");
  }
  if (cleanup.switchUserId) {
    const profile = await requireResult(admin.from("profiles").select("id").eq("id", cleanup.switchUserId), "cleanup_switch_profile_audit");
    assert((profile.data ?? []).length === 0, "cleanup_switch_profile_remains");
  }
  if (cleanup.postId) {
    const post = await requireResult(admin.from("content_posts").select("id").eq("id", cleanup.postId), "cleanup_post_audit");
    assert((post.data ?? []).length === 0, "cleanup_post_remains");
    const tags = await requireResult(admin.from("content_post_search_tags").select("post_id").eq("post_id", cleanup.postId), "cleanup_tags_audit");
    assert((tags.data ?? []).length === 0, "cleanup_search_tags_remain");
  }
  cleanupComplete = true;
  check("cleanup audited: no synthetic profile/post/tags; search=false; legal_status=hold");
}

async function main() {
  inspectNamespace();
  const credentials = getLocalCredentials();
  const webEnvPath = path.join(root, ".env.local");
  assert(fs.existsSync(webEnvPath) && (fs.statSync(webEnvPath).mode & 0o777) === 0o600, "mode_600_generated_web_env_required");
  const webEnv = readEnv(webEnvPath);
  assert(webEnv.VITE_SUPABASE_URL === credentials.apiOrigin && webEnv.VITE_FAITHSCROLL_LOCAL_ONLY === "1"
    && webEnv.VITE_SUPABASE_PUBLISHABLE_KEY === credentials.publishableKey, "generated_web_env_must_match_local_stack");
  assert(!Object.keys(webEnv).some((key) => /SERVICE_ROLE|SECRET|ACCESS_TOKEN|PASSWORD/i.test(key)), "web_env_contains_no_server_secret");
  check("loopback-only namespace, local Supabase endpoints and generated mode-600 web config");
  const account = await setupSyntheticData(credentials.apiOrigin, credentials.serviceRoleKey);
  await verifyBrowser(account);
}

try {
  await main();
} catch (error) {
  console.error(`FAIL: ${error instanceof Error ? error.message : "unknown"}`);
  process.exitCode = 1;
} finally {
  try { await cleanupLocal(); }
  catch (error) {
    console.error(`FAIL: ${error instanceof Error ? error.message : "cleanup_unknown"}`);
    process.exitCode = 1;
  }
}
