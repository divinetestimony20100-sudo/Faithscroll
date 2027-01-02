// FaithScroll API v1 — Phase A scaffold.
// All privileged access uses the service role only inside this server function.
// Legal hold: real-user registration is refused unless launch_control.legal_status is not 'hold'
// (also enforced by a database trigger). Test accounts require a valid staging invite.
import { createClient, type SupabaseClient, type User } from "jsr:@supabase/supabase-js@2.45.4";
import { handleContentApi } from "./content_api.ts";
import { handleProfileApi } from "./profile_api.ts";
import { handleStoriesApi } from "./stories_api.ts";
import { handlePlaylistsApi } from "./playlists_api.ts";
import { handleSearchApi } from "./search_api.ts";
import { handleCommentsApi } from "./comments_api.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const PREVIEW_ORIGIN = "https://8328-ixd3eroaoiu9iz6qlvjls-774a8694.us5.manus.computer";
const configuredOrigins = Deno.env.get("ALLOWED_ORIGINS");
const ALLOWED_ORIGINS = [...new Set(configuredOrigins === undefined
  ? [PREVIEW_ORIGIN]
  : configuredOrigins.split(",").map((s) => s.trim()).filter(Boolean))];
const API_VERSION = "2026-12-28.e";

const admin: SupabaseClient = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const publicAuth: SupabaseClient = createClient(SUPABASE_URL, ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

class ApiError extends Error {
  constructor(public status: number, public code: string, message?: string) {
    super(message ?? code);
  }
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const h: Record<string, string> = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Max-Age": "86400",
  };
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    h["Access-Control-Allow-Origin"] = origin;
  }
  return h;
}

function reply(req: Request, status: number, body: unknown, requestId: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "x-request-id": requestId, ...corsHeaders(req) },
  });
}

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for") ?? "";
  return fwd.split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown";
}

async function enforceRateLimit(req: Request, bucket: string, limit: number, windowSeconds: number, subjectId?: string) {
  const subject = subjectId ? `user:${subjectId}` : `ip:${clientIp(req)}`;
  const key = await sha256(`${bucket}:${subject}`);
  const { data, error } = await admin.rpc("svc_consume_rate_limit", {
    p_bucket: bucket, p_key_hash: key, p_limit: limit, p_window_seconds: windowSeconds,
  });
  if (error) throw error;
  if (data !== true) throw new ApiError(429, "rate_limited", "Too many requests. Please try again later.");
}

async function authenticate(req: Request): Promise<{ user: User; token: string; userClient: SupabaseClient }> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  if (!token) throw new ApiError(401, "auth_required");
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) throw new ApiError(401, "invalid_token");
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  return { user: data.user, token, userClient };
}

function verifiedJwtClaims(token: string): Record<string, unknown> {
  const segment = token.split(".")[1];
  if (!segment) throw new ApiError(401, "invalid_token");
  try {
    const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
  } catch { throw new ApiError(401, "invalid_token"); }
}

async function requireOwnerAal2(user: User, token: string) {
  // authenticate() first validated this exact JWT with Supabase Auth; inspect only its signed claims.
  const claims = verifiedJwtClaims(token);
  if (claims.sub !== user.id || typeof claims.exp !== "number" || claims.exp <= Math.floor(Date.now() / 1000)) {
    throw new ApiError(401, "invalid_token");
  }
  if (claims.aal !== "aal2") throw new ApiError(403, "mfa_required");
  const [{ data: profile, error: profileError }, { data: roles, error: roleError }] = await Promise.all([
    admin.from("profiles").select("id").eq("id", user.id).eq("account_kind", "owner_staff").eq("status", "active").maybeSingle(),
    admin.from("staff_role_assignments").select("id").eq("user_id", user.id).eq("role", "owner").is("revoked_at", null).limit(1),
  ]);
  if (profileError) throw profileError;
  if (roleError) throw roleError;
  if (!profile || !roles?.length) throw new ApiError(403, "owner_required");
}

const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function getLaunchControl() {
  const { data, error } = await admin.from("launch_control").select("*").eq("id", 1).single();
  if (error) throw error;
  return data;
}

async function publicConfig() {
  const [{ data: flags }, { data: settings }, lc] = await Promise.all([
    admin.from("feature_flags").select("key, enabled"),
    admin.from("platform_settings").select("key, value").eq("is_public", true),
    getLaunchControl(),
  ]);
  return {
    api_version: API_VERSION,
    legal_status: lc.legal_status,
    cameroon_processing: lc.cameroon_processing,
    publication_allowed: lc.legal_status === "approved" && lc.cameroon_processing === "authorised" &&
      lc.transfer_authorisation === "authorised" && lc.dpia_completed === true && lc.processing_register_completed === true,
    registration_open: lc.legal_status !== "hold",
    flags: Object.fromEntries((flags ?? []).map((f: { key: string; enabled: boolean }) => [f.key, f.enabled])),
    settings: Object.fromEntries((settings ?? []).map((s: { key: string; value: unknown }) => [s.key, s.value])),
  };
}

async function register(req: Request, requestId: string) {
  await enforceRateLimit(req, "register", 10, 3600);
  const origin = req.headers.get("origin") ?? "";
  if (!origin || !ALLOWED_ORIGINS.includes(origin)) throw new ApiError(403, "origin_not_allowed");
  const body = await req.json().catch(() => { throw new ApiError(400, "invalid_json"); }) as Record<string, unknown>;
  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  const username = String(body.username ?? "").trim().toLowerCase();
  const displayName = String(body.display_name ?? "").trim();
  const inviteCode = String(body.invite_code ?? "").trim();
  const is18 = body.is_18_plus === true;
  const acceptTerms = body.accept_terms === true;

  if (!EMAIL_RE.test(email) || email.length > 254) throw new ApiError(400, "invalid_email");
  if (password.length < 10 || password.length > 128) throw new ApiError(400, "weak_password", "Password must be 10–128 characters.");
  if (!USERNAME_RE.test(username)) throw new ApiError(400, "invalid_username", "Username must be 3–20 lowercase letters, digits or _.");
  if (displayName.length < 1 || displayName.length > 60) throw new ApiError(400, "invalid_display_name");
  if (!is18) throw new ApiError(400, "age_declaration_required", "You must confirm you are 18 or older.");
  if (!acceptTerms) throw new ApiError(400, "terms_required");

  const lc = await getLaunchControl();
  let accountKind: "test" | "owner_staff" | "member" = "member";
  let inviteId: string | null = null;

  if (lc.legal_status === "hold") {
    if (!inviteCode) {
      throw new ApiError(423, "legal_hold",
        "FaithScroll is not open for public registration. Processing of real user data is on legal hold pending data-protection clearance.");
    }
    const codeHash = await sha256(inviteCode);
    const { data: ownerInvite } = await admin.rpc("svc_consume_invite", { p_code_hash: codeHash, p_kind: "owner" });
    if (ownerInvite) {
      inviteId = ownerInvite; accountKind = "owner_staff";
    } else {
      const { data: testInvite } = await admin.rpc("svc_consume_invite", { p_code_hash: codeHash, p_kind: "test" });
      if (!testInvite) throw new ApiError(403, "invite_invalid", "Invite code is invalid, expired or already used.");
      inviteId = testInvite; accountKind = "test";
    }
  }

  const { data: created, error: createErr } = await publicAuth.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: new URL("/auth/confirmed", origin).toString() },
  });
  if (createErr || !created?.user) {
    if (createErr?.message?.toLowerCase().includes("already")) throw new ApiError(409, "email_taken");
    throw createErr ?? new ApiError(500, "user_create_failed");
  }
  if (created.user.identities?.length === 0) throw new ApiError(409, "email_taken");
  if (created.user.email_confirmed_at) {
    await admin.auth.admin.deleteUser(created.user.id).catch(() => {});
    throw new ApiError(503, "email_confirmation_required", "Email confirmation must be enabled before staging registration can proceed.");
  }
  const userId = created.user.id;

  try {
    if (inviteId) {
      await admin.from("staging_invite_uses").insert({ invite_id: inviteId, user_id: userId });
    }
    const { error: profileErr } = await admin.from("profiles").insert({
      id: userId, username, display_name: displayName, account_kind: accountKind, is_18_plus_declared: true,
    });
    if (profileErr) {
      if (profileErr.message.includes("profiles_username_key")) throw new ApiError(409, "username_taken");
      throw profileErr;
    }
    await admin.from("consent_records").insert([
      { user_id: userId, policy_key: "terms", policy_version: String(body.policy_version ?? "draft-0"), granted: true, ip_hash: await sha256(clientIp(req)) },
      { user_id: userId, policy_key: "privacy", policy_version: String(body.policy_version ?? "draft-0"), granted: true, ip_hash: await sha256(clientIp(req)) },
      { user_id: userId, policy_key: "age_18_plus_declaration", policy_version: "1", granted: true },
    ]);
    await admin.from("audit_logs").insert({
      actor_id: userId, actor_kind: "system", action: "account.register", target: `user:${userId}`,
      details: { account_kind: accountKind, invite: Boolean(inviteId), legal_status: lc.legal_status }, request_id: requestId,
    });
  } catch (e) {
    await admin.auth.admin.deleteUser(userId).catch(() => {});
    throw e;
  }

  return reply(req, 201, {
    account: { id: userId, username, account_kind: accountKind, test_data: accountKind === "test" },
    next: "confirm_email_before_sign_in",
  }, requestId);
}

async function handle(req: Request): Promise<Response> {
  const requestId = crypto.randomUUID();
  const url = new URL(req.url);
  const prefix = "/functions/v1/api";
  let path = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : url.pathname.replace(/^\/api/, "");
  path = path.replace(/\/+$/, "") || "/";
  const method = req.method;

  if (method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });

  if (path === "/" || path === "/v1/health") {
    const { data, error } = await admin.rpc("api_health");
    if (error) throw error;
    return reply(req, 200, { ...data, api_version: API_VERSION }, requestId);
  }
  if (path === "/v1/config" && method === "GET") {
    return reply(req, 200, await publicConfig(), requestId);
  }
  if (path === "/v1/auth/register" && method === "POST") {
    return await register(req, requestId);
  }
  if (path === "/v1/me" && method === "GET") {
    const { user, userClient } = await authenticate(req);
    const [{ data: profile }, { data: roles }] = await Promise.all([
      userClient.from("profiles").select("id, username, display_name, bio, avatar_path, account_kind, status, created_at").eq("id", user.id).maybeSingle(),
      userClient.from("staff_role_assignments").select("role").eq("user_id", user.id).is("revoked_at", null),
    ]);
    return reply(req, 200, { user: { id: user.id }, profile, staff_roles: (roles ?? []).map((r: { role: string }) => r.role) }, requestId);
  }
  const searchResponse = await handleSearchApi(req, path, method, requestId, {
    admin,
    authenticate,
    enforceRateLimit,
    reply,
    apiError: (status, code, message) => new ApiError(status, code, message),
  });
  if (searchResponse) return searchResponse;
  const profileResponse = await handleProfileApi(req, path, method, requestId, {
    admin,
    authenticate,
    reply,
    apiError: (status, code, message) => new ApiError(status, code, message),
  });
  if (profileResponse) return profileResponse;
  const commentsResponse = await handleCommentsApi(req, path, method, requestId, {
    admin,
    authenticate,
    enforceRateLimit,
    requireOwnerAal2,
    reply,
    apiError: (status, code, message) => new ApiError(status, code, message),
  });
  if (commentsResponse) return commentsResponse;
  const contentResponse = await handleContentApi(req, path, method, requestId, {
    admin,
    authenticate,
    requireOwnerAal2,
    reply,
    apiError: (status, code, message) => new ApiError(status, code, message),
  });
  if (contentResponse) return contentResponse;
  const storiesResponse = await handleStoriesApi(req, path, method, requestId, {
    admin,
    authenticate,
    requireOwnerAal2,
    reply,
    apiError: (status, code, message) => new ApiError(status, code, message),
  });
  if (storiesResponse) return storiesResponse;
  const playlistsResponse = await handlePlaylistsApi(req, path, method, requestId, {
    admin,
    authenticate,
    reply,
    apiError: (status, code, message) => new ApiError(status, code, message),
  });
  if (playlistsResponse) return playlistsResponse;
  if (path === "/v1/owner/claim" && method === "POST") {
    const { userClient } = await authenticate(req);
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const { data, error } = await userClient.rpc("owner_bootstrap_claim", { p_token: String(body.token ?? ""), p_request_id: requestId });
    if (error) throw error;
    return reply(req, 200, data, requestId);
  }
  if (path === "/v1/owner/launch-control") {
    const { user, token, userClient } = await authenticate(req);
    await requireOwnerAal2(user, token);
    if (method === "GET") {
      const { data, error } = await userClient.from("launch_control").select("*").eq("id", 1).single();
      if (error) throw new ApiError(403, "staff_required");
      const [{ data: reviews }, { data: processors }, { data: dpia }] = await Promise.all([
        userClient.from("legal_review_records").select("id, reviewer_name, firm, review_date, scope, outcome, recorded_at").order("recorded_at", { ascending: false }).limit(20),
        userClient.from("processor_contracts").select("processor, service, status, dpa_signed, data_location"),
        userClient.from("dpia_records").select("title, status"),
      ]);
      return reply(req, 200, { launch_control: data, legal_reviews: reviews ?? [], processor_contracts: processors ?? [], dpia: dpia ?? [] }, requestId);
    }
    if (method === "POST") {
      const b = await req.json().catch(() => ({})) as Record<string, unknown>;
      const { data, error } = await userClient.rpc("owner_record_launch_control", {
        p_legal_status: String(b.legal_status ?? ""),
        p_reviewer_name: b.reviewer_name ?? null,
        p_firm: b.firm ?? null,
        p_review_date: b.review_date ?? null,
        p_scope: b.scope ?? null,
        p_outcome: b.outcome ?? null,
        p_conditions: b.conditions ?? null,
        p_document_refs: b.document_refs ?? [],
        p_cameroon_processing: b.cameroon_processing ?? null,
        p_cameroon_ref: b.cameroon_authorisation_ref ?? null,
        p_transfer_authorisation: b.transfer_authorisation ?? null,
        p_dpia_completed: b.dpia_completed ?? null,
        p_processing_register_completed: b.processing_register_completed ?? null,
        p_request_id: requestId,
      });
      if (error) throw error;
      return reply(req, 200, data, requestId);
    }
  }
  if (path === "/v1/owner/audit" && method === "GET") {
    const { user, token } = await authenticate(req);
    await requireOwnerAal2(user, token);
    const { data, error } = await admin.from("audit_logs")
      .select("id,at,actor_kind,action,request_id")
      .order("at", { ascending: false }).limit(50);
    if (error) throw error;
    return reply(req, 200, { entries: data ?? [] }, requestId);
  }
  throw new ApiError(404, "not_found");
}

function mapError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  const msg = (e as { message?: string })?.message ?? String(e);
  const code = (e as { code?: string })?.code;
  if (msg.includes("legal_hold")) {
    return new ApiError(423, "legal_hold", "Production processing of real users is blocked until the legal review is recorded.");
  }
  if (msg.includes("playlist_item_limit")) return new ApiError(409, "playlist_item_limit");
  if (msg.includes("playlist_limit")) return new ApiError(409, "playlist_limit");
  const GUARD: Record<string, number> = {
    auth_required: 401, invalid_token: 401, mfa_required: 403, owner_required: 403, staff_required: 403,
    owner_account_required: 403, bootstrap_token_invalid: 403, test_account_requires_invite: 403,
    legal_review_required: 403, cameroon_authorisation_ref_required: 403, account_kind_immutable: 403,
    legal_review_details_required: 400, outcome_must_match_status: 400, invalid_legal_status: 400,
    age_declaration_required: 400, rate_limited: 429,
  };
  for (const [k, st] of Object.entries(GUARD)) if (msg.includes(k)) return new ApiError(st, k);
  if (code === "23505") return new ApiError(409, "conflict");
  const safeCode = typeof code === "string" && /^[A-Z0-9_]{1,32}$/.test(code) ? code : "unclassified";
  console.error(JSON.stringify({ level: "error", code: safeCode }));
  return new ApiError(500, "internal_error");
}

Deno.serve(async (req) => {
  const requestId = crypto.randomUUID();
  try {
    return await handle(req);
  } catch (e) {
    const err = mapError(e);
    return reply(req, err.status, { error: { code: err.code, message: err.message } }, requestId);
  }
});
