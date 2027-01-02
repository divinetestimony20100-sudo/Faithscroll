import type { SupabaseClient, User } from "jsr:@supabase/supabase-js@2.45.4";

type AuthResult = { user: User; token: string; userClient: SupabaseClient };
type Deps = {
  admin: SupabaseClient;
  authenticate: (req: Request) => Promise<AuthResult>;
  enforceRateLimit: (req: Request, bucket: string, limit: number, windowSeconds: number, subjectId?: string) => Promise<void>;
  requireOwnerAal2: (user: User, token: string) => Promise<void>;
  reply: (req: Request, status: number, body: unknown, requestId: string) => Response;
  apiError: (status: number, code: string, message?: string) => Error;
};
type Profile = { id: string; account_kind: string; status: string; deleted_at: string | null };
type Post = { id: string; author_id: string; audience: string; status: string; moderation_status: string; comments_enabled: boolean; is_official: boolean };
type Comment = { id: string; post_id: string; author_id: string; parent_id: string | null; body: string; status: string; created_at: string; is_pinned: boolean; deleted_at: string | null };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES = 4096;

function fail(deps: Deps, status: number, code: string): never { throw deps.apiError(status, code); }
function validId(id: string | undefined): id is string { return Boolean(id && UUID_RE.test(id)); }
function exactKeys(body: Record<string, unknown>, allowed: string[], required: string[] = []): boolean {
  return Object.keys(body).every((key) => allowed.includes(key)) && required.every((key) => Object.hasOwn(body, key));
}
async function readJson(req: Request, deps: Deps): Promise<Record<string, unknown>> {
  const length = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) fail(deps, 413, "request_too_large");
  const raw = await req.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) fail(deps, 413, "request_too_large");
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { fail(deps, 400, "invalid_request"); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) fail(deps, 400, "invalid_request");
  return parsed as Record<string, unknown>;
}
async function requireTestProfile(user: User, deps: Deps): Promise<Profile> {
  const { data, error } = await deps.admin.from("profiles").select("id,account_kind,status,deleted_at").eq("id", user.id).maybeSingle();
  if (error) throw error;
  if (!data || data.account_kind !== "test" || data.status !== "active" || data.deleted_at !== null) fail(deps, 403, "test_account_only");
  return data as Profile;
}
async function enabledForPost(post: Post, deps: Deps, throwWhenOff = true): Promise<boolean> {
  const { data, error } = await deps.admin.from("feature_flags").select("enabled").eq("key", "comments").maybeSingle();
  if (error) throw error;
  const enabled = data?.enabled === true && post.comments_enabled === true;
  if (!enabled && throwWhenOff) fail(deps, 404, "comments_disabled");
  return enabled;
}
async function globalFeatureEnabled(deps: Deps): Promise<boolean> {
  const { data, error } = await deps.admin.from("feature_flags").select("enabled").eq("key", "comments").maybeSingle();
  if (error) throw error;
  return data?.enabled === true;
}
async function getPost(postId: string, deps: Deps): Promise<Post> {
  if (!validId(postId)) fail(deps, 400, "invalid_content_id");
  const { data, error } = await deps.admin.from("content_posts")
    .select("id,author_id,audience,status,moderation_status,comments_enabled,is_official")
    .eq("id", postId).maybeSingle();
  if (error) throw error;
  if (!data) fail(deps, 404, "content_not_found");
  return data as Post;
}
async function authorizePost(viewer: User, post: Post, deps: Deps): Promise<{ isPostAuthor: boolean; author: Profile }> {
  const { data: author, error } = await deps.admin.from("profiles")
    .select("id,account_kind,status,deleted_at").eq("id", post.author_id).maybeSingle();
  if (error) throw error;
  if (!author || author.account_kind !== "test" || author.status !== "active" || author.deleted_at !== null) fail(deps, 404, "content_not_found");
  if (post.status !== "published" || post.moderation_status !== "approved" || post.is_official || !["public", "friends"].includes(post.audience)) fail(deps, 404, "content_not_found");
  if (post.audience === "friends" && viewer.id !== post.author_id) {
    const [{ data: following, error: followingError }, { data: followers, error: followerError }] = await Promise.all([
      deps.admin.from("follows").select("follower_id").eq("follower_id", viewer.id).eq("followed_id", post.author_id),
      deps.admin.from("follows").select("follower_id").eq("follower_id", post.author_id).eq("followed_id", viewer.id),
    ]);
    if (followingError) throw followingError;
    if (followerError) throw followerError;
    if (!following?.length || !followers?.length) fail(deps, 404, "content_not_found");
  }
  const { data: visible, error: visibilityError } = await deps.admin.rpc("svc_can_view_feed_author", {
    p_viewer_id: viewer.id, p_author_id: post.author_id,
  });
  if (visibilityError) throw visibilityError;
  if (visible !== true) fail(deps, 404, "content_not_found");
  return { isPostAuthor: viewer.id === post.author_id, author: author as Profile };
}
async function getCounts(postId: string, userId: string, deps: Deps) {
  const [{ count: like, error: likeError }, { count: amen, error: amenError }, { data: mine, error: mineError }] = await Promise.all([
    deps.admin.from("post_reactions").select("post_id", { count: "exact", head: true }).eq("post_id", postId).eq("kind", "like"),
    deps.admin.from("post_reactions").select("post_id", { count: "exact", head: true }).eq("post_id", postId).eq("kind", "amen"),
    deps.admin.from("post_reactions").select("kind").eq("post_id", postId).eq("user_id", userId).maybeSingle(),
  ]);
  if (likeError) throw likeError;
  if (amenError) throw amenError;
  if (mineError) throw mineError;
  return { reactions: { like: like ?? 0, amen: amen ?? 0 }, my_reaction: mine?.kind === "like" || mine?.kind === "amen" ? mine.kind : null };
}
function encodeCursor(createdAt: string, id: string): string {
  return btoa(JSON.stringify({ v: 1, created_at: createdAt, id })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decodeCursor(value: string, deps: Deps): { createdAt: string; id: string } {
  try {
    if (!/^[A-Za-z0-9_-]{1,512}$/.test(value)) fail(deps, 400, "invalid_cursor");
    const parsed = JSON.parse(atob(value.replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;
    if (parsed.v !== 1 || typeof parsed.created_at !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(parsed.created_at) || !Number.isFinite(Date.parse(parsed.created_at)) || typeof parsed.id !== "string" || !validId(parsed.id)) fail(deps, 400, "invalid_cursor");
    return { createdAt: parsed.created_at, id: parsed.id };
  } catch (error) {
    if ((error as { status?: number }).status === 400) throw error;
    fail(deps, 400, "invalid_cursor");
  }
}
async function routeUser(req: Request, path: string, method: string, requestId: string, deps: Deps): Promise<Response | null> {
  const interactionMatch = path.match(/^\/v1\/content\/posts\/([^/]+)\/interactions$/);
  const commentsMatch = path.match(/^\/v1\/content\/posts\/([^/]+)\/comments$/);
  const deleteCommentMatch = path.match(/^\/v1\/content\/comments\/([^/]+)$/);
  const reactionMatch = path.match(/^\/v1\/content\/posts\/([^/]+)\/reaction$/);
  const pinMatch = path.match(/^\/v1\/content\/comments\/([^/]+)\/pin$/);
  if (!interactionMatch && !commentsMatch && !deleteCommentMatch && !reactionMatch && !pinMatch) return null;
  const { user } = await deps.authenticate(req);
  await requireTestProfile(user, deps);
  await deps.enforceRateLimit(req, "comments", 60, 60, user.id);

  if (interactionMatch) {
    if (method !== "GET") return null;
    const post = await getPost(interactionMatch[1], deps);
    const { isPostAuthor } = await authorizePost(user, post, deps);
    const enabled = await globalFeatureEnabled(deps);
    if (!enabled) return deps.reply(req, 200, { enabled: false }, requestId);
    const commentsEnabled = post.comments_enabled === true;
    const [{ count, error: countError }, counts] = await Promise.all([
      commentsEnabled
        ? deps.admin.from("post_comments").select("id", { count: "exact", head: true }).eq("post_id", post.id).eq("status", "approved").is("deleted_at", null)
        : Promise.resolve({ count: 0, error: null }),
      getCounts(post.id, user.id, deps),
    ]);
    if (countError) throw countError;
    return deps.reply(req, 200, { enabled: true, comments_enabled: commentsEnabled, comment_count: count ?? 0, ...counts, is_post_author: isPostAuthor }, requestId);
  }
  if (commentsMatch) {
    const post = await getPost(commentsMatch[1], deps);
    await enabledForPost(post, deps);
    await authorizePost(user, post, deps);
    if (method === "GET") {
      const url = new URL(req.url);
      if ([...url.searchParams.keys()].some((key) => key !== "limit" && key !== "cursor")) fail(deps, 400, "invalid_query");
      const rawLimit = url.searchParams.get("limit") ?? "20";
      if (!/^(?:[1-9]|1\d|20)$/.test(rawLimit)) fail(deps, 400, "invalid_limit");
      const limit = Number(rawLimit), rawCursor = url.searchParams.get("cursor");
      const cursor = rawCursor ? decodeCursor(rawCursor, deps) : null;
      let query = deps.admin.from("post_comments")
        .select("id,post_id,author_id,parent_id,body,status,created_at,is_pinned,deleted_at,author:profiles!post_comments_author_id_fkey!inner(username,display_name,account_kind,status,deleted_at)")
        .eq("post_id", post.id).eq("status", "approved").is("deleted_at", null)
        .eq("author.account_kind", "test").eq("author.status", "active").is("author.deleted_at", null);
      if (cursor) query = query.or(`created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`);
      const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit + 1);
      if (error) throw error;
      type Row = Comment & { author: { username: string; display_name: string } | Array<{ username: string; display_name: string }> };
      const rows = (data ?? []) as unknown as Row[];
      const page = rows.slice(0, limit);
      const visibleRows: Row[] = [];
      for (const row of page) {
        const { data: canView, error: visibilityError } = await deps.admin.rpc("svc_can_view_feed_author", {
          p_viewer_id: user.id, p_author_id: row.author_id,
        });
        if (visibilityError) throw visibilityError;
        if (canView === true) visibleRows.push(row);
      }
      const comments = visibleRows.map((row) => {
        const author = Array.isArray(row.author) ? row.author[0] : row.author;
        return { id: row.id, parent_id: row.parent_id, body: row.body, created_at: row.created_at,
          author: { username: author?.username ?? "", display_name: author?.display_name ?? "" },
          is_mine: row.author_id === user.id, is_post_author: row.author_id === post.author_id, is_pinned: row.is_pinned };
      });
      const last = page.at(-1);
      const next_cursor = rows.length > limit && last ? encodeCursor(last.created_at, last.id) : null;
      return deps.reply(req, 200, { comments, next_cursor }, requestId);
    }
    if (method === "POST") {
      const body = await readJson(req, deps);
      if (!exactKeys(body, ["body", "parent_id", "idempotency_key"], ["body", "idempotency_key"])) fail(deps, 400, "invalid_request");
      if (typeof body.body !== "string" || body.body.length < 1 || body.body.length > 500 || body.body.trim().length === 0 || body.body.includes("\0") || !validId(body.idempotency_key as string)) fail(deps, 400, "invalid_comment");
      let parentId: string | null = null;
      if (body.parent_id !== undefined) {
        if (typeof body.parent_id !== "string" || !validId(body.parent_id)) fail(deps, 400, "invalid_parent");
        parentId = body.parent_id;
      }
      const key = body.idempotency_key as string;
      const { data: existing, error: existingError } = await deps.admin.from("post_comments")
        .select("id,parent_id,body,status,created_at").eq("author_id", user.id).eq("post_id", post.id).eq("idempotency_key", key).maybeSingle();
      if (existingError) throw existingError;
      if (existing) {
        if (existing.body !== body.body || existing.parent_id !== parentId) fail(deps, 409, "idempotency_conflict");
        return deps.reply(req, 200, { comment: existing }, requestId);
      }
      if (parentId) {
        const { data: parent, error } = await deps.admin.from("post_comments").select("id,parent_id,status,deleted_at")
          .eq("id", parentId).eq("post_id", post.id).maybeSingle();
        if (error) throw error;
        if (!parent || parent.parent_id !== null || parent.status !== "approved" || parent.deleted_at !== null) fail(deps, 404, "comment_not_found");
      }
      const { data, error } = await deps.admin.from("post_comments").insert({
        post_id: post.id, author_id: user.id, parent_id: parentId, body: body.body,
        idempotency_key: key, status: "pending_review",
      }).select("id,parent_id,body,status,created_at").single();
      if (error) {
        if (error.code === "23505") {
          const { data: raced, error: raceError } = await deps.admin.from("post_comments")
            .select("id,parent_id,body,status,created_at").eq("author_id", user.id).eq("post_id", post.id).eq("idempotency_key", key).maybeSingle();
          if (raceError) throw raceError;
          if (raced) {
            if (raced.body !== body.body || raced.parent_id !== parentId) fail(deps, 409, "idempotency_conflict");
            return deps.reply(req, 200, { comment: raced }, requestId);
          }
        }
        throw error;
      }
      return deps.reply(req, 201, { comment: data }, requestId);
    }
    return null;
  }
  if (reactionMatch) {
    const post = await getPost(reactionMatch[1], deps);
    if (!(await globalFeatureEnabled(deps))) fail(deps, 404, "comments_disabled");
    await authorizePost(user, post, deps);
    if (method === "PUT") {
      const body = await readJson(req, deps);
      if (!exactKeys(body, ["kind"], ["kind"]) || (body.kind !== "like" && body.kind !== "amen")) fail(deps, 400, "invalid_reaction");
      const { error } = await deps.admin.from("post_reactions").upsert({ post_id: post.id, user_id: user.id, kind: body.kind }, { onConflict: "post_id,user_id" });
      if (error) throw error;
      return deps.reply(req, 200, await getCounts(post.id, user.id, deps), requestId);
    }
    if (method === "DELETE") {
      const { error } = await deps.admin.from("post_reactions").delete().eq("post_id", post.id).eq("user_id", user.id);
      if (error) throw error;
      return deps.reply(req, 200, await getCounts(post.id, user.id, deps), requestId);
    }
    return null;
  }
  if (deleteCommentMatch) {
    if (method !== "DELETE") return null;
    if (!validId(deleteCommentMatch[1])) fail(deps, 400, "invalid_comment_id");
    const { data: comment, error } = await deps.admin.from("post_comments").select("id,post_id,author_id")
      .eq("id", deleteCommentMatch[1]).maybeSingle();
    if (error) throw error;
    if (!comment || comment.author_id !== user.id) fail(deps, 404, "comment_not_found");
    const post = await getPost(comment.post_id, deps);
    await enabledForPost(post, deps);
    await authorizePost(user, post, deps);
    const { error: updateError } = await deps.admin.from("post_comments").update({ body: "", status: "removed", deleted_at: new Date().toISOString(), is_pinned: false })
      .eq("id", comment.id).eq("author_id", user.id).is("deleted_at", null);
    if (updateError) throw updateError;
    return deps.reply(req, 200, { deleted: true }, requestId);
  }
  if (pinMatch) {
    if (method !== "PUT" && method !== "DELETE") return null;
    if (!validId(pinMatch[1])) fail(deps, 400, "invalid_comment_id");
    const { data: comment, error } = await deps.admin.from("post_comments").select("id,post_id,parent_id,status,deleted_at")
      .eq("id", pinMatch[1]).maybeSingle();
    if (error) throw error;
    if (!comment) fail(deps, 404, "comment_not_found");
    const post = await getPost(comment.post_id, deps);
    await enabledForPost(post, deps);
    await authorizePost(user, post, deps);
    if (post.author_id !== user.id) fail(deps, 403, "post_author_required");
    if (method === "PUT" && (comment.parent_id !== null || comment.status !== "approved" || comment.deleted_at !== null)) fail(deps, 409, "comment_not_pinnable");
    if (method === "PUT") {
      const { error: clearError } = await deps.admin.from("post_comments").update({ is_pinned: false }).eq("post_id", post.id).eq("is_pinned", true);
      if (clearError) throw clearError;
      const { error: pinError } = await deps.admin.from("post_comments").update({ is_pinned: true }).eq("id", comment.id).eq("status", "approved").is("deleted_at", null);
      if (pinError) throw pinError;
    } else {
      const { error: unpinError } = await deps.admin.from("post_comments").update({ is_pinned: false }).eq("id", comment.id).eq("post_id", post.id);
      if (unpinError) throw unpinError;
    }
    const { error: auditError } = await deps.admin.from("comment_audit_events").insert({
      comment_id: comment.id, post_id: post.id, actor_id: user.id,
      action: method === "PUT" ? "pin" : "unpin", request_id: requestId,
    });
    if (auditError) throw auditError;
    return deps.reply(req, 200, { pinned: method === "PUT" }, requestId);
  }
  return null;
}
async function routeOwner(req: Request, path: string, method: string, requestId: string, deps: Deps): Promise<Response | null> {
  const queue = path === "/v1/owner/comments/queue";
  const reviewMatch = path.match(/^\/v1\/owner\/comments\/([^/]+)\/review$/);
  if (!queue && !reviewMatch) return null;
  const { user, token } = await deps.authenticate(req);
  await deps.requireOwnerAal2(user, token);
  await deps.enforceRateLimit(req, "owner_comments", 30, 60, user.id);
  if (queue && method === "GET") {
    const { data, error } = await deps.admin.from("post_comments")
      .select("id,post_id,parent_id,author_id,body,created_at,status")
      .eq("status", "pending_review").is("deleted_at", null).order("created_at", { ascending: true }).limit(100);
    if (error) throw error;
    return deps.reply(req, 200, { comments: data ?? [] }, requestId);
  }
  if (reviewMatch && method === "POST") {
    if (!validId(reviewMatch[1])) fail(deps, 400, "invalid_comment_id");
    const body = await readJson(req, deps);
    if (!exactKeys(body, ["decision"], ["decision"]) || !["approve", "reject", "remove"].includes(String(body.decision))) fail(deps, 400, "invalid_review_decision");
    const decision = body.decision as "approve" | "reject" | "remove";
    const status = decision === "approve" ? "approved" : decision === "reject" ? "rejected" : "removed";
    const patch: Record<string, unknown> = { status, reviewed_at: new Date().toISOString(), deleted_at: decision === "remove" ? new Date().toISOString() : null, is_pinned: false };
    if (decision === "remove") patch.body = "";
    const { data: comment, error } = await deps.admin.from("post_comments").update(patch)
      .eq("id", reviewMatch[1]).eq("status", "pending_review").is("deleted_at", null)
      .select("id,post_id,status").maybeSingle();
    if (error) throw error;
    if (!comment) fail(deps, 404, "comment_not_found");
    const { error: auditError } = await deps.admin.from("comment_audit_events").insert({ comment_id: comment.id, post_id: comment.post_id, actor_id: user.id, action: decision, request_id: requestId });
    if (auditError) throw auditError;
    return deps.reply(req, 200, { id: comment.id, status: comment.status }, requestId);
  }
  return null;
}
export async function handleCommentsApi(req: Request, path: string, method: string, requestId: string, deps: Deps): Promise<Response | null> {
  const owner = await routeOwner(req, path, method, requestId, deps);
  if (owner) return owner;
  return routeUser(req, path, method, requestId, deps);
}
