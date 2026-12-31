import { afterEach, describe, expect, it, vi } from "vitest";
import { handleContentApi } from "../backend/supabase/functions/api/content_api";
import { creatorContentAction, creatorContentLabel } from "../client/src/lib/creatorContent";
import { filterCreatorRecords, summarizeLoadedCreatorRecords } from "../client/src/lib/creatorStudio";
import { deflateSync } from "node:zlib";
import { readFileSync } from "node:fs";

const userId = "44444444-4444-4444-8444-444444444444";
const postId = "55555555-5555-4555-8555-555555555555";
const assetId = "66666666-6666-4666-8666-666666666666";

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++) {
    crc ^= out[i];
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0, false);
  return out;
}
function validPng(): Uint8Array {
  const parts = [
    Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),
    makeChunk("IHDR", Uint8Array.from([0,0,0,1,0,0,0,1,8,6,0,0,0])),
    makeChunk("IDAT", new Uint8Array(deflateSync(Uint8Array.from([0,0,0,0,0])))),
    makeChunk("IEND", new Uint8Array()),
  ];
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
}

function makePost(overrides: Record<string, unknown> = {}) {
  return {
    id: postId, author_id: userId, format: "image", title: null, caption: "synthetic", alt_text: "one pixel",
    audience: "public", status: "pending_review", moderation_status: "pending", is_official: false, ...overrides,
  };
}
function makeAsset(bytes = validPng(), mimeType = "image/png") {
  return {
    id: assetId, post_id: postId, owner_id: userId, media_kind: "image", role: "image", display_order: 0,
    storage_path: `staging/${userId}/${postId}/${assetId}.${({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" } as Record<string, string>)[mimeType]}`, expected_mime_type: mimeType,
    expected_size_bytes: bytes.length, status: "upload_pending", upload_expires_at: new Date(Date.now() + 60_000).toISOString(),
  };
}
function makeDeps(options: {
  profile?: Record<string, unknown> | null;
  post?: Record<string, unknown>;
  asset?: Record<string, unknown>;
  viewerId?: string;
  ownerError?: Error | null;
  unauthenticated?: boolean;
  bytes?: Uint8Array;
  mimeType?: string;
  updates?: Array<{ table: string; values: Record<string, unknown> }>;
  tablesRead?: string[];
  feedRows?: Record<string, unknown>[];
  followRows?: Record<string, unknown>[];
  feedAuthorVisible?: boolean;
  feedVisibility?: Record<string, boolean>;
} = {}) {
  const profile = options.profile ?? { id: userId, account_kind: "test", status: "active" };
  const post = options.post ?? makePost();
  const asset = options.asset ?? makeAsset(options.bytes, options.mimeType);
  const updates = options.updates ?? [];
  const tablesRead = options.tablesRead ?? [];
  const relationshipChecks: Array<Record<string, unknown>> = [];
  let signedUrlCalls = 0;
  let infoCalls = 0;
  const admin = {
    from(table: string) {
      tablesRead.push(table);
      let updateValues: Record<string, unknown> | null = null;
      const equals: Record<string, unknown> = {};
      const memberships: Record<string, unknown[]> = {};
      const exclusions: Record<string, unknown> = {};
      let cursorFilter: string | null = null;
      let rowRange: [number, number] | null = null;
      let rowLimit: number | null = null;
      const row = table === "profiles" ? profile : table === "content_posts" ? post : table === "post_media_assets" ? asset : null;
      const query: any = {
        select() { return this; },
        eq(column: string, value: unknown) { equals[column] = value; return this; },
        neq(column: string, value: unknown) { exclusions[column] = value; return this; },
        in(column: string, values: unknown[]) { memberships[column] = values; return this; },
        range(from: number, to: number) { rowRange = [from, to]; return this; },
        is() { return this; },
        or(value: string) { cursorFilter = value; return this; },
        order() { return this; },
        limit(value: number) { rowLimit = value; return this; },
        update(values: Record<string, unknown>) { updateValues = values; updates.push({ table, values }); return this; },
        maybeSingle() {
          const matches = Boolean(row)
            && Object.entries(equals).every(([column, value]) => (row as Record<string, unknown>)[column] === value)
            && Object.entries(memberships).every(([column, values]) => values.includes((row as Record<string, unknown>)[column]))
            && Object.entries(exclusions).every(([column, value]) => (row as Record<string, unknown>)[column] !== value);
          if (!matches) return Promise.resolve({ data: null, error: null });
          if (updateValues) Object.assign(row, updateValues);
          return Promise.resolve({ data: row, error: null });
        },
        single() { return Promise.resolve({ data: { legal_status: "hold", cameroon_processing: "not_authorised", transfer_authorisation: "not_authorised", dpia_completed: false, processing_register_completed: false }, error: null }); },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          let rows = table === "content_posts" ? [...(options.feedRows ?? [])]
            : table === "follows" ? [...(options.followRows ?? [])] : [];
          const columnValue = (item: Record<string, unknown>, column: string): unknown => column.split(".").reduce<unknown>((value, part) =>
            value && typeof value === "object" ? (value as Record<string, unknown>)[part] : undefined, item);
          rows = rows.filter((item) => Object.entries(equals).every(([column, value]) => columnValue(item, column) === value));
          rows = rows.filter((item) => Object.entries(memberships).every(([column, values]) => values.includes(columnValue(item, column))));
          if (cursorFilter) {
            const match = cursorFilter.match(/published_at\.lt\.([^,]+),and\(published_at\.eq\.([^,]+),id\.lt\.([0-9a-f-]+)\)/i);
            if (match) rows = rows.filter((item) => String(item.published_at) < match[1] || (String(item.published_at) === match[2] && String(item.id) < match[3]));
          }
          if (rowRange) rows = rows.slice(rowRange[0], rowRange[1] + 1);
          if (rowLimit !== null) rows = rows.slice(0, rowLimit);
          return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    async rpc(name: string, args: Record<string, unknown>) {
      if (name === "svc_can_view_feed_author") {
        relationshipChecks.push(args);
        return { data: options.feedVisibility?.[String(args.p_author_id)] ?? options.feedAuthorVisible ?? true, error: null };
      }
      return { data: null, error: null };
    },
    storage: {
      from() {
        return {
          info: async () => { infoCalls++; return { data: { size: (asset as any).expected_size_bytes, contentType: (asset as any).expected_mime_type }, error: null }; },
          createSignedUrl: async () => { signedUrlCalls++; return { data: { signedUrl: "https://media.test/full" }, error: null }; },
        };
      },
    },
  };
  const deps: any = {
    admin,
    authenticate: async () => {
      if (options.unauthenticated) throw Object.assign(new Error("auth_required"), { status: 401, code: "auth_required" });
      return { user: { id: options.viewerId ?? userId }, token: "test-token", userClient: {} };
    },
    requireOwnerAal2: async () => { if (options.ownerError) throw options.ownerError; },
    reply: (_req: Request, status: number, body: unknown) => Response.json(body, { status }),
    apiError: (status: number, code: string) => Object.assign(new Error(code), { status, code }),
  };
  return { deps, updates, tablesRead, relationshipChecks, get signedUrlCalls() { return signedUrlCalls; }, get infoCalls() { return infoCalls; } };
}
async function call(path: string, method: string, deps: any, body?: unknown) {
  const url = new URL(`https://local.test${path}`);
  const req = new Request(url, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return handleContentApi(req, url.pathname, method, "test-request", deps);
}
function syntheticFeedRow(index: number, authorId: string, audience: "public" | "friends" | "only_me", publishedAt: string, withMedia = true) {
  const suffix = String(index).padStart(12, "0");
  const id = `a0000000-0000-4000-8000-${suffix}`;
  const mediaId = `b0000000-0000-4000-8000-${suffix}`;
  return {
    ...makePost({ id, author_id: authorId, audience, status: "published", moderation_status: "approved" }),
    published_at: publishedAt,
    created_at: publishedAt,
    author: { username: `creator_${index}`, display_name: `Synthetic creator ${index}`, account_kind: "test", status: "active" },
    media: withMedia ? [{
      ...makeAsset(), id: mediaId, post_id: id, owner_id: authorId,
      storage_path: `staging/${authorId}/${id}/${mediaId}.png`, status: "ready", display_order: 0,
    }] : [],
  };
}
function encodeFeedCursor(publishedAt: string, id: string) {
  return btoa(`${publishedAt}|${id}`).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
afterEach(() => vi.unstubAllGlobals());

describe("content API authorization and state transitions (isolated dependencies)", () => {
  it("rejects unauthenticated feed access before querying profile data", async () => {
    const { deps, tablesRead } = makeDeps({ unauthenticated: true });
    await expect(call("/v1/content/mine", "GET", deps)).rejects.toMatchObject({ status: 401, code: "auth_required" });
    expect(tablesRead).toEqual([]);
  });

  it("rejects member and inactive accounts from content listing", async () => {
    for (const profile of [
      { id: userId, account_kind: "member", status: "active" },
      { id: userId, account_kind: "test", status: "suspended" },
    ]) {
      const { deps } = makeDeps({ profile });
      await expect(call("/v1/content/mine", "GET", deps)).rejects.toMatchObject({ status: 403, code: "test_account_only" });
    }
  });

  it("requires the Owner+AAL2 gate before the Owner queue is read", async () => {
    const { deps, tablesRead } = makeDeps({ ownerError: Object.assign(new Error("mfa_required"), { status: 403, code: "mfa_required" }) });
    await expect(call("/v1/owner/content", "GET", deps)).rejects.toMatchObject({ status: 403, code: "mfa_required" });
    expect(tablesRead).toEqual([]);
  });

  it("rejects cross-owner upload completion before reading storage or mutating state", async () => {
    const asset = { ...makeAsset(), owner_id: "77777777-7777-4777-8777-777777777777" };
    const isolated = makeDeps({ asset });
    await expect(call(`/v1/content/assets/${assetId}/complete`, "POST", isolated.deps, {}))
      .rejects.toMatchObject({ status: 404, code: "media_not_found" });
    expect(isolated.infoCalls).toBe(0);
    expect(isolated.updates).toEqual([]);
  });

  it("rejects an expired upload intent before inspecting or signing Storage", async () => {
    const expiredAsset = { ...makeAsset(), upload_expires_at: new Date(Date.now() - 1).toISOString() };
    const isolated = makeDeps({ post: makePost({ status: "uploading" }), asset: expiredAsset });
    await expect(call(`/v1/content/assets/${assetId}/complete`, "POST", isolated.deps, {}))
      .rejects.toMatchObject({ status: 410, code: "upload_expired" });
    expect(isolated.infoCalls).toBe(0);
    expect(isolated.signedUrlCalls).toBe(0);
    expect(isolated.updates.at(-1)).toMatchObject({ table: "post_media_assets", values: { status: "failed" } });
  });

  it("denies a signed media URL for another test account's unpublished post", async () => {
    const otherId = "77777777-7777-4777-8777-777777777777";
    const post = makePost({ author_id: otherId, status: "pending_review", moderation_status: "pending" });
    const asset = { ...makeAsset(), owner_id: otherId, status: "ready" };
    const isolated = makeDeps({ post, asset });
    await expect(call(`/v1/content/assets/${assetId}/url`, "GET", isolated.deps))
      .rejects.toMatchObject({ status: 403, code: "media_access_denied" });
    expect(isolated.signedUrlCalls).toBe(0);
  });

  it("refuses publication until moderation is approved and does not mutate state", async () => {
    const { deps, updates, tablesRead } = makeDeps({ post: makePost({ moderation_status: "pending" }) });
    await expect(call(`/v1/content/posts/${postId}/publish`, "POST", deps, {})).rejects.toMatchObject({ status: 409, code: "content_not_approved" });
    expect(tablesRead).not.toContain("post_media_assets");
    expect(updates).toEqual([]);
  });

  it("rejects a malformed home-feed cursor before executing the query", async () => {
    const { deps } = makeDeps();
    const req = new Request("https://local.test/v1/feeds/home?cursor=%25");
    await expect(handleContentApi(req, "/v1/feeds/home", "GET", "test-request", deps))
      .rejects.toMatchObject({ status: 400, code: "invalid_cursor" });
  });

  it("applies the server privacy/block/mute predicate before returning a feed row or signing its media", async () => {
    const otherId = "77777777-7777-4777-8777-777777777777";
    const row = {
      ...makePost({ author_id: otherId, status: "published", moderation_status: "approved" }),
      published_at: "2026-01-01T00:00:00.000Z", created_at: "2026-01-01T00:00:00.000Z",
      author: { username: "synthetic_creator", display_name: "Synthetic Creator", account_kind: "test", status: "active" },
      media: [{ ...makeAsset(), owner_id: otherId, status: "ready" }],
    };
    const isolated = makeDeps({ feedRows: [row], feedAuthorVisible: false });
    const response = await call("/v1/feeds/home", "GET", isolated.deps);
    const payload = await response?.json();
    expect(response?.status).toBe(200);
    expect(payload.posts).toEqual([]);
    expect(isolated.relationshipChecks).toEqual([{ p_viewer_id: userId, p_author_id: otherId }]);
    expect(isolated.signedUrlCalls).toBe(0);
  });

  it("fails closed if the relationship privacy predicate is unavailable", async () => {
    const otherId = "77777777-7777-4777-8777-777777777777";
    const row = {
      ...makePost({ author_id: otherId, status: "published", moderation_status: "approved" }),
      published_at: "2026-01-01T00:00:00.000Z", created_at: "2026-01-01T00:00:00.000Z",
      author: { username: "synthetic_creator", display_name: "Synthetic Creator", account_kind: "test", status: "active" },
      media: [{ ...makeAsset(), owner_id: otherId, status: "ready" }],
    };
    const isolated = makeDeps({ feedRows: [row] });
    isolated.deps.admin.rpc = async () => ({ data: null, error: new Error("function unavailable") });
    await expect(call("/v1/feeds/home", "GET", isolated.deps)).rejects.toMatchObject({ message: "function unavailable" });
    expect(isolated.signedUrlCalls).toBe(0);
  });

  it("denies unauthenticated access to Following and Friends before reading relationship rows", async () => {
    for (const path of ["/v1/feeds/following", "/v1/feeds/friends"]) {
      const isolated = makeDeps({ unauthenticated: true });
      await expect(call(path, "GET", isolated.deps)).rejects.toMatchObject({ status: 401, code: "auth_required" });
      expect(isolated.tablesRead).toEqual([]);
      expect(isolated.signedUrlCalls).toBe(0);
    }
  });

  it("isolates Following to accepted outgoing follows and Friends to mutual follows with audience rules", async () => {
    const oneWay = "77777777-7777-4777-8777-777777777777";
    const mutual = "88888888-8888-4888-8888-888888888888";
    const pending = "99999999-9999-4999-8999-999999999999";
    const unrelated = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const follows = [
      { follower_id: userId, followed_id: oneWay }, { follower_id: userId, followed_id: mutual },
      { follower_id: mutual, followed_id: userId },
    ];
    const rows = [
      syntheticFeedRow(1, oneWay, "public", "2026-01-08T00:00:00.000Z"),
      syntheticFeedRow(2, oneWay, "friends", "2026-01-07T00:00:00.000Z"),
      syntheticFeedRow(3, mutual, "public", "2026-01-06T00:00:00.000Z"),
      syntheticFeedRow(4, mutual, "friends", "2026-01-05T00:00:00.000Z"),
      syntheticFeedRow(5, pending, "public", "2026-01-04T00:00:00.000Z"),
      syntheticFeedRow(6, unrelated, "public", "2026-01-03T00:00:00.000Z"),
      syntheticFeedRow(7, mutual, "only_me", "2026-01-02T00:00:00.000Z"),
    ];
    const following = makeDeps({ followRows: follows, feedRows: rows });
    const followingResponse = await call("/v1/feeds/following", "GET", following.deps);
    const followingPayload = await followingResponse?.json();
    expect(followingResponse?.status).toBe(200);
    expect(followingPayload.posts.map((post: { id: string }) => post.id)).toEqual([rows[0].id, rows[2].id, rows[3].id]);
    expect(following.signedUrlCalls).toBe(3);

    const friends = makeDeps({ followRows: follows, feedRows: rows });
    const friendsResponse = await call("/v1/feeds/friends", "GET", friends.deps);
    const friendsPayload = await friendsResponse?.json();
    expect(friendsResponse?.status).toBe(200);
    expect(friendsPayload.posts.map((post: { id: string }) => post.id)).toEqual([rows[2].id, rows[3].id]);
    expect(friends.signedUrlCalls).toBe(2);
  });

  it("excludes pending, blocked and muted accounts and signs media only for authorized accepted relationships", async () => {
    const acceptedPrivate = "77777777-7777-4777-8777-777777777777";
    const blocked = "88888888-8888-4888-8888-888888888888";
    const muted = "99999999-9999-4999-8999-999999999999";
    const pendingOnly = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const rows = [
      syntheticFeedRow(11, acceptedPrivate, "public", "2026-02-04T00:00:00.000Z"),
      syntheticFeedRow(12, blocked, "public", "2026-02-03T00:00:00.000Z"),
      syntheticFeedRow(13, muted, "public", "2026-02-02T00:00:00.000Z"),
      syntheticFeedRow(14, pendingOnly, "public", "2026-02-01T00:00:00.000Z"),
    ];
    const isolated = makeDeps({
      followRows: [
        { follower_id: userId, followed_id: acceptedPrivate },
        { follower_id: userId, followed_id: blocked },
        { follower_id: userId, followed_id: muted },
      ],
      feedRows: rows,
      feedVisibility: { [acceptedPrivate]: true, [blocked]: false, [muted]: false },
    });
    const response = await call("/v1/feeds/following", "GET", isolated.deps);
    const payload = await response?.json();
    expect(payload.posts.map((post: { id: string }) => post.id)).toEqual([rows[0].id]);
    expect(isolated.relationshipChecks.map((args) => args.p_author_id)).toEqual([acceptedPrivate, blocked, muted]);
    expect(isolated.signedUrlCalls).toBe(1);
    expect(JSON.stringify(payload)).not.toContain(blocked);
    expect(JSON.stringify(payload)).not.toContain(muted);
    expect(JSON.stringify(payload)).not.toContain(pendingOnly);
  });

  it("paginates relationship feeds with a stable descending timestamp/id cursor", async () => {
    const followed = "77777777-7777-4777-8777-777777777777";
    const rows = Array.from({ length: 22 }, (_, offset) => syntheticFeedRow(
      100 + offset, followed, "public", new Date(Date.UTC(2026, 2, 22 - offset)).toISOString(), false,
    ));
    const isolated = makeDeps({ followRows: [{ follower_id: userId, followed_id: followed }], feedRows: rows });
    const firstResponse = await call("/v1/feeds/following", "GET", isolated.deps);
    const first = await firstResponse?.json();
    expect(first.posts).toHaveLength(20);
    expect(typeof first.next_cursor).toBe("string");
    const secondResponse = await call(`/v1/feeds/following?cursor=${encodeURIComponent(first.next_cursor)}`, "GET", isolated.deps);
    const second = await secondResponse?.json();
    expect(second.posts.map((post: { id: string }) => post.id)).toEqual([rows[20].id, rows[21].id]);
    expect(second.next_cursor).toBeNull();
  });

  it("rejects an invalid Following cursor before reading any relationship or post rows", async () => {
    const isolated = makeDeps();
    await expect(call("/v1/feeds/following?cursor=%25", "GET", isolated.deps)).rejects.toMatchObject({ status: 400, code: "invalid_cursor" });
    expect(isolated.tablesRead).toContain("profiles");
    expect(isolated.tablesRead).not.toContain("follows");
    expect(isolated.tablesRead).not.toContain("content_posts");
  });

  it("marks a complete CRC-checked image ready, but fails a truncated object closed", async () => {
    const validBytes = validPng();
    const { deps, updates } = makeDeps({ post: makePost({ status: "uploading" }), bytes: validBytes });
    vi.stubGlobal("fetch", async () => new Response(Uint8Array.from(validBytes).buffer, { status: 200, headers: { "content-length": String(validBytes.length) } }));
    const response = await call(`/v1/content/assets/${assetId}/complete`, "POST", deps, {});
    expect(response?.status).toBe(200);
    expect(updates.at(-1)?.values).toMatchObject({ status: "ready", signature_verified: true, width: 1, height: 1 });

    const truncated = validBytes.slice(0, 24);
    const second = makeDeps({ post: makePost({ status: "uploading" }), bytes: truncated });
    vi.stubGlobal("fetch", async () => new Response(Uint8Array.from(truncated).buffer, { status: 200, headers: { "content-length": String(truncated.length) } }));
    await expect(call(`/v1/content/assets/${assetId}/complete`, "POST", second.deps, {})).rejects.toMatchObject({ status: 422, code: "file_signature_invalid" });
    expect(second.updates.at(-1)?.values).toMatchObject({ status: "failed" });
  });

  it("accepts complete JPEG, GIF, and WebP fixtures and rejects truncated upload objects", async () => {
    const fixtures = [
      ["valid-2x2.jpg", "image/jpeg"],
      ["valid-2x2.gif", "image/gif"],
      ["valid-2x2.webp", "image/webp"],
    ] as const;
    for (const [filename, mimeType] of fixtures) {
      const bytes = new Uint8Array(readFileSync(new URL(`./fixtures/image-validation/${filename}`, import.meta.url)));
      const accepted = makeDeps({ post: makePost({ status: "uploading" }), bytes, mimeType });
      vi.stubGlobal("fetch", async () => new Response(Uint8Array.from(bytes).buffer, { status: 200, headers: { "content-length": String(bytes.length) } }));
      const goodResponse = await call(`/v1/content/assets/${assetId}/complete`, "POST", accepted.deps, {});
      expect(goodResponse?.status, filename).toBe(200);
      expect(accepted.updates.at(-1)?.values, filename).toMatchObject({ status: "ready", signature_verified: true, width: 2, height: 2 });

      const truncated = bytes.slice(0, -1);
      const rejected = makeDeps({ post: makePost({ status: "uploading" }), bytes: truncated, mimeType });
      vi.stubGlobal("fetch", async () => new Response(Uint8Array.from(truncated).buffer, { status: 200, headers: { "content-length": String(truncated.length) } }));
      await expect(call(`/v1/content/assets/${assetId}/complete`, "POST", rejected.deps, {}), filename)
        .rejects.toMatchObject({ status: 422, code: "file_signature_invalid" });
      expect(rejected.updates.at(-1)?.values, filename).toMatchObject({ status: "failed" });
    }
  });

  it("requires the authenticated author to resubmit a creator post", async () => {
    const otherId = "77777777-7777-4777-8777-777777777777";
    const isolated = makeDeps({ post: makePost({ author_id: otherId, status: "draft" }) });
    await expect(call(`/v1/content/posts/${postId}/submit`, "POST", isolated.deps, {}))
      .rejects.toMatchObject({ status: 403, code: "content_owner_required" });
    expect(isolated.tablesRead).not.toContain("post_media_assets");
    expect(isolated.updates).toEqual([]);
  });

  it("rejects creator submission from non-resubmittable or moderation-rejected states", async () => {
    const posts = [
      makePost({ status: "pending_review" }),
      makePost({ status: "published", moderation_status: "approved" }),
      makePost({ status: "removed" }),
      makePost({ status: "failed", moderation_status: "rejected" }),
    ];
    for (const post of posts) {
      const isolated = makeDeps({ post });
      await expect(call(`/v1/content/posts/${postId}/submit`, "POST", isolated.deps, {}))
        .rejects.toMatchObject({ status: 409, code: "content_not_editable" });
      expect(isolated.tablesRead).not.toContain("post_media_assets");
      expect(isolated.updates).toEqual([]);
    }
  });

  it("offers only server-supported creator actions for eligible public records", () => {
    expect(creatorContentAction({ status: "draft", moderation_status: "pending", audience: "public" })).toBe("submit");
    expect(creatorContentAction({ status: "processing", moderation_status: "pending", audience: "public" })).toBe("submit");
    expect(creatorContentAction({ status: "pending_review", moderation_status: "approved", audience: "public" })).toBe("publish");
    expect(creatorContentAction({ status: "failed", moderation_status: "rejected", audience: "public" })).toBeNull();
    expect(creatorContentAction({ status: "draft", moderation_status: "pending", audience: "friends" })).toBeNull();
    expect(creatorContentLabel({ status: "pending_review", moderation_status: "pending", audience: "public" }))
      .toBe("Awaiting moderation · not visible");
  });

  it("filters the returned creator snapshot by lifecycle status", () => {
    const records = [
      { id: "a", status: "draft", moderation_status: "pending" },
      { id: "b", status: "pending_review", moderation_status: "pending" },
      { id: "c", status: "pending_review", moderation_status: "approved" },
      { id: "d", status: "failed", moderation_status: "rejected" },
      { id: "e", status: "failed", moderation_status: "pending" },
      { id: "f", status: "published", moderation_status: "approved" },
    ];
    expect(filterCreatorRecords(records, "all")).toEqual(records);
    expect(filterCreatorRecords(records, "pending_review").map((record) => record.id)).toEqual(["b"]);
    expect(filterCreatorRecords(records, "approved").map((record) => record.id)).toEqual(["c"]);
    expect(filterCreatorRecords(records, "rejected").map((record) => record.id)).toEqual(["d"]);
    expect(filterCreatorRecords(records, "failed").map((record) => record.id)).toEqual(["e"]);
    expect(filterCreatorRecords(records, "removed")).toEqual([]);
  });

  it("summarizes only records returned by the current creator-list response", () => {
    expect(summarizeLoadedCreatorRecords([
      { status: "draft", moderation_status: "pending" },
      { status: "pending_review", moderation_status: "pending" },
      { status: "pending_review", moderation_status: "approved" },
      { status: "published", moderation_status: "approved" },
      { status: "failed", moderation_status: "rejected" },
      { status: "failed", moderation_status: "pending" },
    ])).toEqual({ loadedRecords: 6, published: 1, inProgress: 1, awaitingReview: 1, approvedToPublish: 1, needsAttention: 2 });
    expect(summarizeLoadedCreatorRecords([])).toEqual({ loadedRecords: 0, published: 0, inProgress: 0, awaitingReview: 0, approvedToPublish: 0, needsAttention: 0 });
  });
});
