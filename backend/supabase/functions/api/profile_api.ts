import type { SupabaseClient, User } from "jsr:@supabase/supabase-js@2.45.4";

type AuthResult = { user: User; token: string; userClient: SupabaseClient };
type ProfileApiDeps = {
  admin: SupabaseClient;
  authenticate: (req: Request) => Promise<AuthResult>;
  reply: (req: Request, status: number, body: unknown, requestId: string) => Response;
  apiError: (status: number, code: string, message?: string) => Error;
};

const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
const ACTIONS = new Set(["follow", "unfollow", "accept", "reject", "block", "unblock", "mute", "unmute"]);

function fail(deps: ProfileApiDeps, status: number, code: string): never {
  throw deps.apiError(status, code);
}

async function requireTestProfile(user: User, deps: ProfileApiDeps) {
  const { data, error } = await deps.admin.from("profiles")
    .select("id,account_kind,status,deleted_at").eq("id", user.id).maybeSingle();
  if (error) throw error;
  if (!data || data.account_kind !== "test" || data.status !== "active" || data.deleted_at) {
    fail(deps, 403, "test_account_only");
  }
}

async function targetTestProfile(username: string, deps: ProfileApiDeps) {
  if (!USERNAME_RE.test(username)) fail(deps, 404, "profile_not_found");
  const { data, error } = await deps.admin.from("profiles")
    .select("id,account_kind,status,deleted_at").eq("username", username).maybeSingle();
  if (error) throw error;
  if (!data || data.account_kind !== "test" || data.status !== "active" || data.deleted_at) {
    fail(deps, 404, "profile_not_found");
  }
  return data as { id: string; account_kind: string; status: string; deleted_at: string | null };
}

async function privacy(req: Request, method: string, requestId: string, deps: ProfileApiDeps): Promise<Response> {
  const { user } = await deps.authenticate(req);
  await requireTestProfile(user, deps);
  if (method === "GET") {
    const { data, error } = await deps.admin.rpc("svc_get_account_privacy", { p_user_id: user.id });
    if (error) throw error;
    if (!data) fail(deps, 404, "profile_not_found");
    return deps.reply(req, 200, { privacy: data }, requestId);
  }
  if (method !== "PATCH") fail(deps, 405, "method_not_allowed");
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.is_private !== "boolean" || Object.keys(body).some((key) => key !== "is_private")) {
    fail(deps, 400, "invalid_privacy_setting");
  }
  const { data, error } = await deps.admin.rpc("svc_set_account_privacy", {
    p_user_id: user.id, p_is_private: body.is_private,
  });
  if (error) throw error;
  return deps.reply(req, 200, { privacy: data }, requestId);
}

async function profileCard(req: Request, username: string, requestId: string, deps: ProfileApiDeps): Promise<Response> {
  const { user } = await deps.authenticate(req);
  await requireTestProfile(user, deps);
  if (!USERNAME_RE.test(username)) fail(deps, 404, "profile_not_found");
  const { data, error } = await deps.admin.rpc("svc_get_profile_card", {
    p_viewer_id: user.id, p_username: username,
  });
  if (error) throw error;
  if (!data) fail(deps, 404, "profile_not_found");
  return deps.reply(req, 200, { profile: data }, requestId);
}

async function relationships(req: Request, method: string, route: string[], requestId: string, deps: ProfileApiDeps): Promise<Response> {
  const { user } = await deps.authenticate(req);
  await requireTestProfile(user, deps);

  if (route.length === 3 && route[0] === "me" && route[1] === "relationships" && method === "GET") {
    if (route[2] === "requests") {
      const { data, error } = await deps.admin.from("follow_requests")
        .select("id,requester_id,created_at,requester:profiles!follow_requests_requester_id_fkey(username,display_name)")
        .eq("target_id", user.id).eq("state", "pending").order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return deps.reply(req, 200, { requests: data ?? [] }, requestId);
    }
    if (route[2] === "following") {
      const { data, error } = await deps.admin.from("follows")
        .select("created_at,followed:profiles!follows_followed_id_fkey(username,display_name)")
        .eq("follower_id", user.id).order("created_at", { ascending: false }).limit(500);
      if (error) throw error;
      return deps.reply(req, 200, { following: data ?? [] }, requestId);
    }
    if (route[2] === "outgoing-requests") {
      const { data, error } = await deps.admin.from("follow_requests")
        .select("id,created_at,target:profiles!follow_requests_target_id_fkey(username,display_name)")
        .eq("requester_id", user.id).eq("state", "pending").order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return deps.reply(req, 200, { requests: data ?? [] }, requestId);
    }
    if (route[2] === "blocked") {
      const { data, error } = await deps.admin.from("user_blocks")
        .select("created_at,blocked:profiles!user_blocks_blocked_id_fkey(username,display_name)")
        .eq("blocker_id", user.id).order("created_at", { ascending: false }).limit(500);
      if (error) throw error;
      return deps.reply(req, 200, { blocked: data ?? [] }, requestId);
    }
    if (route[2] === "muted") {
      const { data, error } = await deps.admin.from("user_mutes")
        .select("created_at,muted:profiles!user_mutes_muted_id_fkey(username,display_name)")
        .eq("muter_id", user.id).order("created_at", { ascending: false }).limit(500);
      if (error) throw error;
      return deps.reply(req, 200, { muted: data ?? [] }, requestId);
    }
  }

  if (route.length === 3 && route[0] === "relationships" && method === "POST") {
    const [, encodedUsername, action] = route;
    if (!ACTIONS.has(action)) fail(deps, 404, "not_found");
    const target = await targetTestProfile(decodeURIComponent(encodedUsername), deps);
    if (target.id === user.id) fail(deps, 400, "invalid_relationship_target");
    const { data, error } = await deps.admin.rpc("svc_relationship_action", {
      p_actor_id: user.id, p_target_id: target.id, p_action: action,
    });
    if (error) {
      const message = error.message ?? "";
      if (message.includes("relationship_blocked")) fail(deps, 403, "relationship_blocked");
      if (message.includes("follow_request_not_found")) fail(deps, 404, "follow_request_not_found");
      if (message.includes("invalid_relationship")) fail(deps, 400, "invalid_relationship_action");
      throw error;
    }
    return deps.reply(req, 200, { relationship: data }, requestId);
  }
  return deps.reply(req, 404, { error: { code: "not_found", message: "Not found" } }, requestId);
}

export async function handleProfileApi(
  req: Request,
  path: string,
  method: string,
  requestId: string,
  deps: ProfileApiDeps,
): Promise<Response | null> {
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 3 && parts[0] === "v1" && parts[1] === "me" && parts[2] === "privacy") {
    return await privacy(req, method, requestId, deps);
  }
  if (parts.length === 3 && parts[0] === "v1" && parts[1] === "profiles" && method === "GET") {
    return await profileCard(req, decodeURIComponent(parts[2]), requestId, deps);
  }
  if (parts[0] === "v1" && (parts[1] === "relationships" || parts[1] === "me")) {
    return await relationships(req, method, parts.slice(1), requestId, deps);
  }
  return null;
}
