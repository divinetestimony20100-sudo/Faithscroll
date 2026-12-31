import { describe, expect, it, vi } from "vitest";
import { handleContentApi } from "../backend/supabase/functions/api/content_api";
import { SIGNED_READ_SECONDS, SIGNED_UPLOAD_SECONDS } from "../backend/supabase/functions/api/content_policy";

const viewerId = "44444444-4444-4444-8444-444444444444";
const otherId = "77777777-7777-4777-8777-777777777777";
const postId = "55555555-5555-4555-8555-555555555555";
const assetId = "66666666-6666-4666-8666-666666666666";
const now = new Date().toISOString();

function post(overrides: Record<string, unknown> = {}) {
  return {
    id: postId, author_id: viewerId, format: "image", title: null, caption: "synthetic",
    alt_text: "synthetic image", audience: "public", status: "draft", moderation_status: "pending",
    is_official: false, published_at: now, ...overrides,
  };
}

function asset(overrides: Record<string, unknown> = {}) {
  return {
    id: assetId, post_id: postId, owner_id: viewerId, media_kind: "image", role: "image", display_order: 0,
    storage_path: `staging/${viewerId}/${postId}/${assetId}.png`, expected_mime_type: "image/png",
    expected_size_bytes: 8, status: "ready", width: 1, height: 1, duration_seconds: null, ...overrides,
  };
}

function isolated(options: {
  profile?: Record<string, unknown>;
  post?: Record<string, unknown>;
  asset?: Record<string, unknown>;
  feedRows?: Record<string, unknown>[];
  feedVisibility?: boolean;
  visibilityError?: Error;
  ownerError?: Error;
  removePostAfterSigning?: boolean;
} = {}) {
  const operations: string[] = [];
  const inserts: Array<{ table: string; values: Record<string, unknown> }> = [];
  const signedReadArgs: Array<{ path: string; expiresIn: number }> = [];
  const signedUploadArgs: Array<{ path: string; options: { upsert?: boolean } }> = [];
  let signedReadCalls = 0;
  let signedUploadCalls = 0;
  const profile = options.profile ?? { id: viewerId, account_kind: "test", status: "active" };
  const postRow = options.post ?? post();
  const assetRow = options.asset ?? asset();
  const admin = {
    async rpc(name: string) {
      if (name === "svc_can_view_feed_author") {
        return { data: options.feedVisibility ?? true, error: options.visibilityError ?? null };
      }
      return { data: null, error: null };
    },
    from(table: string) {
      let updateValues: Record<string, unknown> | null = null;
      const query: any = {
        select() { return this; },
        eq() { return this; },
        neq() { return this; },
        is() { return this; },
        order() { return this; },
        limit() { return this; },
        or() { return this; },
        update(values: Record<string, unknown>) {
          updateValues = values;
          operations.push(`update:${table}`);
          return this;
        },
        insert(values: Record<string, unknown>) {
          operations.push(`insert:${table}`);
          inserts.push({ table, values });
          return Promise.resolve({ data: null, error: null });
        },
        maybeSingle() {
          const data = table === "profiles" ? profile : table === "content_posts" ? postRow : table === "post_media_assets" ? assetRow : null;
          if (data && updateValues) Object.assign(data, updateValues);
          return Promise.resolve({ data, error: null });
        },
        single() { return Promise.resolve({ data: null, error: null }); },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          const data = table === "content_posts" ? options.feedRows ?? null : table === "post_media_assets" ? [] : null;
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    storage: {
      from() {
        return {
          createSignedUrl: async (path: string, expiresIn: number) => {
            signedReadCalls++;
            operations.push("sign-read");
            signedReadArgs.push({ path, expiresIn });
            return { data: { signedUrl: "https://media.test/read" }, error: null };
          },
          createSignedUploadUrl: async (path: string, uploadOptions: { upsert?: boolean }) => {
            signedUploadCalls++;
            operations.push("sign-upload");
            signedUploadArgs.push({ path, options: uploadOptions });
            if (options.removePostAfterSigning) postRow.status = "removed";
            return { data: { signedUrl: "https://media.test/upload" }, error: null };
          },
        };
      },
    },
  };
  const deps: any = {
    admin,
    authenticate: async () => ({ user: { id: viewerId }, token: "synthetic-token", userClient: {} }),
    requireOwnerAal2: async () => { if (options.ownerError) throw options.ownerError; },
    reply: (_req: Request, status: number, body: unknown) => Response.json(body, { status }),
    apiError: (status: number, code: string) => Object.assign(new Error("synthetic API error"), { status, code }),
  };
  return {
    deps, operations, inserts, postRow,
    signedReadArgs, signedUploadArgs,
    get signedReadCalls() { return signedReadCalls; },
    get signedUploadCalls() { return signedUploadCalls; },
  };
}

async function invoke(path: string, method: string, deps: any, body?: unknown) {
  return handleContentApi(new Request(`https://local.test${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), path, method, "synthetic-request", deps);
}

const uploadBody = { role: "image", mime_type: "image/png", size_bytes: 8 };

describe("private Storage signed-URL authorization order (isolated synthetic dependencies)", () => {
  it("denies a cross-owner upload before metadata insertion or signed upload URL creation", async () => {
    const test = isolated({ post: post({ author_id: otherId }) });
    await expect(invoke(`/v1/content/posts/${postId}/uploads`, "POST", test.deps, uploadBody))
      .rejects.toMatchObject({ status: 403, code: "content_owner_required" });
    expect(test.inserts).toEqual([]);
    expect(test.signedUploadCalls).toBe(0);
  });

  it("denies a non-test account before metadata insertion or signed upload URL creation", async () => {
    const test = isolated({ profile: { id: viewerId, account_kind: "member", status: "active" } });
    await expect(invoke(`/v1/content/posts/${postId}/uploads`, "POST", test.deps, uploadBody))
      .rejects.toMatchObject({ status: 403, code: "test_account_only" });
    expect(test.inserts).toEqual([]);
    expect(test.signedUploadCalls).toBe(0);
  });

  it("requires Owner+AAL2 before signing an official-content upload", async () => {
    const test = isolated({
      post: post({ is_official: true }),
      ownerError: Object.assign(new Error("mfa_required"), { status: 403, code: "mfa_required" }),
    });
    await expect(invoke(`/v1/content/posts/${postId}/uploads`, "POST", test.deps, uploadBody))
      .rejects.toMatchObject({ status: 403, code: "mfa_required" });
    expect(test.inserts).toEqual([]);
    expect(test.signedUploadCalls).toBe(0);
  });

  it("creates an owner-bound upload URL after metadata insertion and reports the two-hour expiry contract", async () => {
    const fixedNow = new Date("2026-12-29T04:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(fixedNow);
    try {
      const test = isolated();
      const response = await invoke(`/v1/content/posts/${postId}/uploads`, "POST", test.deps, uploadBody);
      expect(response.status).toBe(201);
      expect(test.inserts).toHaveLength(1);
      const values = test.inserts[0].values;
      expect(test.inserts[0]).toMatchObject({ table: "post_media_assets", values: { owner_id: viewerId, post_id: postId } });
      expect(values.storage_path).toMatch(new RegExp(`^staging/${viewerId}/${postId}/[0-9a-f-]{36}\\.png$`));
      const expectedExpiry = new Date(fixedNow.getTime() + SIGNED_UPLOAD_SECONDS * 1000).toISOString();
      expect(values.upload_expires_at).toBe(expectedExpiry);
      expect(test.operations.indexOf("insert:post_media_assets")).toBeLessThan(test.operations.indexOf("sign-upload"));
      expect(test.signedUploadCalls).toBe(1);
      expect(test.signedUploadArgs).toEqual([{ path: values.storage_path, options: { upsert: false } }]);
      expect(await response.json()).toMatchObject({ signed_url: "https://media.test/upload", expires_at: expectedExpiry });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not return a signed upload URL if removal wins after signing", async () => {
    const test = isolated({ removePostAfterSigning: true });
    await expect(invoke(`/v1/content/posts/${postId}/uploads`, "POST", test.deps, uploadBody))
      .rejects.toMatchObject({ status: 409, code: "content_upload_conflict" });
    expect(test.signedUploadCalls).toBe(1);
    expect(test.inserts).toHaveLength(1);
    expect(test.postRow.status).toBe("removed");
    expect(test.operations).toContain("update:post_media_assets");
  });

  it("denies a private post read without invoking the signed read URL creator", async () => {
    const test = isolated({
      post: post({ author_id: otherId, status: "published", moderation_status: "approved", audience: "only_me" }),
      asset: asset({ owner_id: otherId }),
    });
    await expect(invoke(`/v1/content/assets/${assetId}/url`, "GET", test.deps))
      .rejects.toMatchObject({ status: 403, code: "media_access_denied" });
    expect(test.signedReadCalls).toBe(0);
  });

  it("denies an unready asset before invoking the signed read URL creator", async () => {
    const test = isolated({
      post: post({ author_id: otherId, status: "published", moderation_status: "approved" }),
      asset: asset({ owner_id: otherId, status: "processing" }),
    });
    await expect(invoke(`/v1/content/assets/${assetId}/url`, "GET", test.deps))
      .rejects.toMatchObject({ status: 403, code: "media_access_denied" });
    expect(test.signedReadCalls).toBe(0);
  });

  it("requires Owner+AAL2 before issuing a signed URL for official media", async () => {
    const test = isolated({
      post: post({ is_official: true, status: "draft", audience: "public" }),
      asset: asset({ status: "ready" }),
      ownerError: Object.assign(new Error("mfa_required"), { status: 403, code: "mfa_required" }),
    });
    await expect(invoke(`/v1/content/assets/${assetId}/url`, "GET", test.deps))
      .rejects.toMatchObject({ status: 403, code: "mfa_required" });
    expect(test.signedReadCalls).toBe(0);
  });

  it("allows the active owner to read their own ready private draft media", async () => {
    const test = isolated({
      post: post({ status: "draft", audience: "only_me" }),
      asset: asset({ status: "ready" }),
    });
    const response = await invoke(`/v1/content/assets/${assetId}/url`, "GET", test.deps);
    expect(response.status).toBe(200);
    expect(test.signedReadCalls).toBe(1);
  });

  it("rejects mismatched asset ownership and object-key binding before signing", async () => {
    const mismatchedOwner = isolated({
      post: post({ author_id: otherId, status: "published", moderation_status: "approved" }),
      asset: asset({ owner_id: viewerId, status: "ready" }),
    });
    await expect(invoke(`/v1/content/assets/${assetId}/url`, "GET", mismatchedOwner.deps))
      .rejects.toMatchObject({ status: 403, code: "media_access_denied" });
    expect(mismatchedOwner.signedReadCalls).toBe(0);

    const mismatchedPath = isolated({
      post: post({ status: "published", moderation_status: "approved" }),
      asset: asset({ status: "ready", storage_path: `staging/${otherId}/${postId}/${assetId}.png` }),
    });
    await expect(invoke(`/v1/content/assets/${assetId}/url`, "GET", mismatchedPath.deps))
      .rejects.toMatchObject({ status: 409, code: "media_storage_binding_invalid" });
    expect(mismatchedPath.signedReadCalls).toBe(0);
  });

  it("signs a public approved ready asset for an authorized active test-account viewer", async () => {
    const test = isolated({
      post: post({ author_id: otherId, status: "published", moderation_status: "approved", audience: "public" }),
      asset: asset({ owner_id: otherId, status: "ready", storage_path: `staging/${otherId}/${postId}/${assetId}.png` }),
    });
    const response = await invoke(`/v1/content/assets/${assetId}/url`, "GET", test.deps);
    expect(response.status).toBe(200);
    expect(test.signedReadCalls).toBe(1);
    expect(test.signedReadArgs).toEqual([{ path: `staging/${otherId}/${postId}/${assetId}.png`, expiresIn: SIGNED_READ_SECONDS }]);
    expect(await response.json()).toMatchObject({ url: "https://media.test/read", expires_in: SIGNED_READ_SECONDS });
  });

  it("denies signed media access when the viewer cannot see the creator due to privacy or a block", async () => {
    const test = isolated({
      post: post({ author_id: otherId, status: "published", moderation_status: "approved", audience: "public" }),
      asset: asset({ owner_id: otherId, status: "ready", storage_path: `staging/${otherId}/${postId}/${assetId}.png` }),
      feedVisibility: false,
    });
    await expect(invoke(`/v1/content/assets/${assetId}/url`, "GET", test.deps))
      .rejects.toMatchObject({ status: 403, code: "media_access_denied" });
    expect(test.signedReadCalls).toBe(0);
  });

  it("fails closed before signing media when the relationship predicate errors", async () => {
    const test = isolated({
      post: post({ author_id: otherId, status: "published", moderation_status: "approved", audience: "public" }),
      asset: asset({ owner_id: otherId, status: "ready", storage_path: `staging/${otherId}/${postId}/${assetId}.png` }),
      visibilityError: new Error("synthetic relationship lookup failure"),
    });
    await expect(invoke(`/v1/content/assets/${assetId}/url`, "GET", test.deps))
      .rejects.toThrow("synthetic relationship lookup failure");
    expect(test.signedReadCalls).toBe(0);
  });

  it("filters unapproved and private feed rows before issuing signed read URLs", async () => {
    const readyMedia = { ...asset({ owner_id: otherId }), storage_path: `staging/${otherId}/${postId}/${assetId}.png` };
    const author = { username: "synthetic_creator", display_name: "Synthetic Creator", account_kind: "test", status: "active" };
    const eligible = {
      ...post({ author_id: otherId, status: "published", moderation_status: "approved", audience: "public" }),
      author, media: [readyMedia],
    };
    const hidden = {
      ...eligible, id: "88888888-8888-4888-8888-888888888888", status: "pending_review",
      media: [{ ...readyMedia, id: "99999999-9999-4999-8999-999999999999" }],
    };
    const privatePost = {
      ...eligible, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", audience: "only_me",
      media: [{ ...readyMedia, id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }],
    };
    const inactiveAuthor = {
      ...eligible, id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      author: { ...author, status: "suspended" },
      media: [{ ...readyMedia, id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }],
    };
    const test = isolated({ feedRows: [eligible, hidden, privatePost, inactiveAuthor] });
    const response = await invoke("/v1/feeds/home", "GET", test.deps);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.posts.map((item: { id: string }) => item.id)).toEqual([postId]);
    expect(test.signedReadCalls).toBe(1);
  });

  it("filters a relationship-ineligible author before issuing any signed read URL", async () => {
    const readyMedia = { ...asset({ owner_id: otherId }), storage_path: `staging/${otherId}/${postId}/${assetId}.png` };
    const eligible = {
      ...post({ author_id: otherId, status: "published", moderation_status: "approved", audience: "public" }),
      author: { username: "synthetic_creator", display_name: "Synthetic Creator", account_kind: "test", status: "active" },
      media: [readyMedia],
    };
    const test = isolated({ feedRows: [eligible], feedVisibility: false });
    const response = await invoke("/v1/feeds/home", "GET", test.deps);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ posts: [] });
    expect(test.signedReadCalls).toBe(0);
  });

  it("fails closed on a feed visibility RPC error before issuing any signed read URL", async () => {
    const readyMedia = { ...asset({ owner_id: otherId }), storage_path: `staging/${otherId}/${postId}/${assetId}.png` };
    const eligible = {
      ...post({ author_id: otherId, status: "published", moderation_status: "approved", audience: "public" }),
      author: { username: "synthetic_creator", display_name: "Synthetic Creator", account_kind: "test", status: "active" },
      media: [readyMedia],
    };
    const test = isolated({ feedRows: [eligible], visibilityError: new Error("synthetic visibility failure") });
    await expect(invoke("/v1/feeds/home", "GET", test.deps)).rejects.toThrow("synthetic visibility failure");
    expect(test.signedReadCalls).toBe(0);
  });
});
