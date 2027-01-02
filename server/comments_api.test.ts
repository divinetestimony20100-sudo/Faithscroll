import { describe, expect, it } from "vitest";
import { handleCommentsApi } from "../backend/supabase/functions/api/comments_api";

const viewer = "44444444-4444-4444-8444-444444444444";
const author = "77777777-7777-4777-8777-777777777777";
const postId = "55555555-5555-4555-8555-555555555555";
const commentId = "66666666-6666-4666-8666-666666666666";
const key = "88888888-8888-4888-8888-888888888888";
type Opts = { profile?: Record<string, unknown> | null; authorProfile?: Record<string, unknown> | null; enabled?: boolean; postComments?: boolean; visible?: boolean; mutual?: boolean; post?: Record<string, unknown> | null; comments?: Record<string, unknown>[]; existing?: Record<string, unknown> | null; authError?: Error; ownerError?: Error; };
function makeHarness(opts: Opts = {}) {
  const calls = { tables: [] as string[], rpc: [] as string[], limits: [] as unknown[][], writes: [] as Array<{ table: string; op: string; value: unknown }> };
  const basePost = { id: postId, author_id: author, audience: "public", status: "published", moderation_status: "approved", comments_enabled: opts.postComments ?? true, is_official: false };
  const baseProfile = { id: viewer, account_kind: "test", status: "active", deleted_at: null };
  const baseAuthor = { id: author, account_kind: "test", status: "active", deleted_at: null };
  const admin = {
    from(table: string) {
      calls.tables.push(table);
      const filters: Record<string, unknown> = {};
      let op = "select", value: unknown;
      const q: any = {
        select() { return this; }, eq(column: string, val: unknown) { filters[column] = val; return this; }, is(column: string, val: unknown) { filters[column] = val; return this; },
        neq() { return this; }, in() { return this; }, or() { return this; }, order() { return this; }, limit() { return this; },
        insert(v: unknown) { op = "insert"; value = v; calls.writes.push({ table, op, value }); return this; },
        update(v: unknown) { op = "update"; value = v; calls.writes.push({ table, op, value }); return this; },
        upsert(v: unknown) { op = "upsert"; value = v; calls.writes.push({ table, op, value }); return this; },
        delete() { op = "delete"; calls.writes.push({ table, op, value: null }); return this; },
        async maybeSingle() {
          if (table === "profiles") return { data: filters.id === author ? (opts.authorProfile ?? baseAuthor) : (opts.profile === undefined ? baseProfile : opts.profile), error: null };
          if (table === "feature_flags") return { data: { enabled: opts.enabled ?? true }, error: null };
          if (table === "content_posts") return { data: opts.post === undefined ? basePost : opts.post, error: null };
          if (table === "post_comments") {
            if (op === "insert") return { data: { id: commentId, parent_id: null, body: (value as any).body, status: "pending_review", created_at: "2027-01-01T00:00:00Z" }, error: null };
            if (filters.id === commentId) return { data: opts.comments?.find((row) => row.id === commentId) ?? (opts.existing ?? null), error: null };
            return { data: opts.existing ?? null, error: null };
          }
          return { data: null, error: null };
        },
        async single() { return this.maybeSingle(); },
        then(resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) {
          let data: Record<string, unknown>[] = table === "post_reactions" ? [] : table === "post_comments" ? (opts.comments ?? []) : [];
          if (table === "follows" && opts.mutual) data = [{ follower_id: viewer, followed_id: author }, { follower_id: author, followed_id: viewer }];
          if (table === "follows") data = data.filter((row) => Object.entries(filters).every(([column, val]) => row[column] === val));
          return Promise.resolve({ data, error: null, count: table === "post_comments" ? data.length : null }).then(resolve, reject);
        },
      };
      return q;
    },
    async rpc(name: string) { calls.rpc.push(name); return { data: opts.visible ?? true, error: null }; },
  };
  const deps = {
    admin: admin as never,
    authenticate: async () => { if (opts.authError) throw opts.authError; return { user: { id: viewer } as never, token: "test", userClient: {} as never }; },
    enforceRateLimit: async (_req: Request, bucket: string, limit: number, window: number, subject?: string) => { calls.limits.push([bucket, limit, window, subject]); },
    requireOwnerAal2: async () => { if (opts.ownerError) throw opts.ownerError; },
    reply: (_req: Request, status: number, body: unknown) => Response.json(body, { status }),
    apiError: (status: number, code: string) => Object.assign(new Error(code), { status, code }),
  };
  return { deps, calls };
}
async function call(path: string, method = "GET", opts: Opts = {}, body?: unknown, query = "") {
  const request = new Request(`https://isolated.invalid${path}${query}`, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const harness = makeHarness(opts);
  const response = await handleCommentsApi(request, path, method, "99999999-9999-4999-8999-999999999999", harness.deps);
  return { response, harness };
}

describe("comments interactions isolated API contract", () => {
  it("does not dispatch unrelated paths", async () => {
    const { deps } = makeHarness();
    expect(await handleCommentsApi(new Request("https://local/other"), "/other", "GET", "request", deps)).toBeNull();
  });
  it("requires authentication and only admits active synthetic test accounts", async () => {
    await expect(call(`/v1/content/posts/${postId}/comments`, "GET", { authError: Object.assign(new Error("auth_required"), { status: 401 }) })).rejects.toMatchObject({ status: 401 });
    await expect(call(`/v1/content/posts/${postId}/comments`, "GET", { profile: { id: viewer, account_kind: "member", status: "active", deleted_at: null } })).rejects.toMatchObject({ code: "test_account_only" });
    await expect(call(`/v1/content/posts/${postId}/comments`, "GET", { profile: { id: viewer, account_kind: "test", status: "suspended", deleted_at: null } })).rejects.toMatchObject({ code: "test_account_only" });
    await expect(call(`/v1/content/posts/${postId}/comments`, "GET", { profile: { id: viewer, account_kind: "test", status: "active", deleted_at: "2027-01-01" } })).rejects.toMatchObject({ code: "test_account_only" });
  });
  it("checks flag and current post-level switch before comments access", async () => {
    const disabled = await call(`/v1/content/posts/${postId}/interactions`, "GET", { enabled: false });
    expect(await disabled.response!.json()).toEqual({ enabled: false });
    await expect(call(`/v1/content/posts/${postId}/comments`, "GET", { postComments: false })).rejects.toMatchObject({ code: "comments_disabled" });
    await expect(call(`/v1/content/posts/${postId}/comments`, "GET", { visible: false })).rejects.toMatchObject({ code: "content_not_found" });
  });
  it("rejects removed, pending, official, and ineligible author posts", async () => {
    await expect(call(`/v1/content/posts/${postId}/comments`, "GET", { post: { id: postId, author_id: author, audience: "public", status: "removed", moderation_status: "approved", comments_enabled: true, is_official: false } })).rejects.toMatchObject({ code: "content_not_found" });
    await expect(call(`/v1/content/posts/${postId}/comments`, "GET", { post: { id: postId, author_id: author, audience: "public", status: "published", moderation_status: "pending", comments_enabled: true, is_official: false } })).rejects.toMatchObject({ code: "content_not_found" });
    await expect(call(`/v1/content/posts/${postId}/comments`, "GET", { authorProfile: { id: author, account_kind: "member", status: "active", deleted_at: null } })).rejects.toMatchObject({ code: "content_not_found" });
  });
  it("requires mutual accepted follows for friends-audience posts", async () => {
    const friendsPost = { id: postId, author_id: author, audience: "friends", status: "published", moderation_status: "approved", comments_enabled: true, is_official: false };
    await expect(call(`/v1/content/posts/${postId}/comments`, "GET", { post: friendsPost })).rejects.toMatchObject({ code: "content_not_found" });
    const visible = await call(`/v1/content/posts/${postId}/comments`, "GET", { post: friendsPost, mutual: true });
    expect(visible.response?.status).toBe(200);
  });
  it("inserts exact validated comments as pending review and applies per-user rate limiting", async () => {
    const result = await call(`/v1/content/posts/${postId}/comments`, "POST", {}, { body: "Synthetic comment", idempotency_key: key });
    expect(result.response?.status).toBe(201);
    expect(await result.response!.json()).toMatchObject({ comment: { id: commentId, body: "Synthetic comment", status: "pending_review", parent_id: null } });
    expect(result.harness.calls.limits).toEqual([["comments", 60, 60, viewer]]);
    expect(result.harness.calls.writes.some((write) => write.table === "post_comments" && write.op === "insert")).toBe(true);
    await expect(call(`/v1/content/posts/${postId}/comments`, "POST", {}, { body: " ", idempotency_key: key })).rejects.toMatchObject({ code: "invalid_comment" });
    await expect(call(`/v1/content/posts/${postId}/comments`, "POST", {}, { body: "bad", idempotency_key: key, unexpected: "field" })).rejects.toMatchObject({ code: "invalid_request" });
  });
  it("does not reuse an idempotency key for a different comment payload", async () => {
    await expect(call(`/v1/content/posts/${postId}/comments`, "POST", {
      existing: { id: commentId, parent_id: null, body: "Original text", status: "pending_review", created_at: "2027-01-01T00:00:00Z" },
    }, { body: "Changed text", idempotency_key: key })).rejects.toMatchObject({ status: 409, code: "idempotency_conflict" });
  });
  it("returns an identical prior reply without requiring its parent to remain visible", async () => {
    const prior = { id: commentId, parent_id: author, body: "Same reply", status: "pending_review", created_at: "2027-01-01T00:00:00Z" };
    const result = await call(`/v1/content/posts/${postId}/comments`, "POST", { existing: prior }, {
      body: "Same reply", parent_id: author, idempotency_key: key,
    });
    expect(result.response?.status).toBe(200);
    expect(await result.response!.json()).toEqual({ comment: prior });
  });
  it("updates one reaction kind and deletes idempotently", async () => {
    const put = await call(`/v1/content/posts/${postId}/reaction`, "PUT", {}, { kind: "amen" });
    expect(put.response?.status).toBe(200);
    expect(put.harness.calls.writes.some((write) => write.table === "post_reactions" && write.op === "upsert")).toBe(true);
    const del = await call(`/v1/content/posts/${postId}/reaction`, "DELETE");
    expect(del.response?.status).toBe(200);
    expect(del.harness.calls.writes.some((write) => write.table === "post_reactions" && write.op === "delete")).toBe(true);
    await expect(call(`/v1/content/posts/${postId}/reaction`, "PUT", {}, { kind: "love" })).rejects.toMatchObject({ code: "invalid_reaction" });
  });
  it("keeps reactions available when the post author disables comments", async () => {
    const result = await call(`/v1/content/posts/${postId}/reaction`, "PUT", { postComments: false }, { kind: "like" });
    expect(result.response?.status).toBe(200);
    expect(result.harness.calls.writes.some((write) => write.table === "post_reactions" && write.op === "upsert")).toBe(true);
  });
  it("records creator pin actions without storing comment text", async () => {
    const comment = { id: commentId, post_id: postId, author_id: author, parent_id: null, body: "Synthetic", status: "approved", created_at: "2027-01-01T00:00:00Z", is_pinned: false, deleted_at: null };
    const result = await call(`/v1/content/comments/${commentId}/pin`, "PUT", {
      post: { id: postId, author_id: viewer, audience: "public", status: "published", moderation_status: "approved", comments_enabled: true, is_official: false },
      comments: [comment],
    });
    expect(result.response?.status).toBe(200);
    const audit = result.harness.calls.writes.find((write) => write.table === "comment_audit_events");
    expect(audit?.value).toMatchObject({ action: "pin", actor_id: viewer, comment_id: commentId, post_id: postId });
    expect(audit?.value).not.toHaveProperty("body");
  });
  it("lists only the allowed comment shape and owner queue requires AAL2", async () => {
    const comment = { id: commentId, post_id: postId, author_id: author, parent_id: null, body: "Synthetic approved", status: "approved", created_at: "2027-01-01T00:00:00Z", is_pinned: true, deleted_at: null, author: { username: "maker_01", display_name: "Maker", email: "hidden@example.invalid" } };
    const { response } = await call(`/v1/content/posts/${postId}/comments`, "GET", { comments: [comment] });
    expect(await response!.json()).toEqual({ comments: [{ id: commentId, parent_id: null, body: "Synthetic approved", created_at: comment.created_at, author: { username: "maker_01", display_name: "Maker" }, is_mine: false, is_post_author: true, is_pinned: true }], next_cursor: null });
    await expect(call("/v1/owner/comments/queue", "GET", { ownerError: Object.assign(new Error("mfa_required"), { status: 403, code: "mfa_required" }) })).rejects.toMatchObject({ code: "mfa_required" });
    const queue = await call("/v1/owner/comments/queue");
    expect(queue.response?.status).toBe(200);
  });
});
