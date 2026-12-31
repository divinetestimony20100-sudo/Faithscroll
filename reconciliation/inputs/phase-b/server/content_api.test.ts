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
    storage_path: `staging/${userId}/${postId}/${assetId}`, expected_mime_type: mimeType,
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
} = {}) {
  const profile = options.profile ?? { id: userId, account_kind: "test", status: "active" };
  const post = options.post ?? makePost();
  const asset = options.asset ?? makeAsset(options.bytes, options.mimeType);
  const updates = options.updates ?? [];
  const tablesRead = options.tablesRead ?? [];
  let signedUrlCalls = 0;
  let infoCalls = 0;
  const admin = {
    from(table: string) {
      tablesRead.push(table);
      let updateValues: Record<string, unknown> | null = null;
      const row = table === "profiles" ? profile : table === "content_posts" ? post : table === "post_media_assets" ? asset : null;
      const query: any = {
        select() { return this; },
        eq() { return this; },
        is() { return this; },
        order() { return this; },
        limit() { return this; },
        update(values: Record<string, unknown>) { updateValues = values; updates.push({ table, values }); return this; },
        maybeSingle() { return Promise.resolve({ data: row, error: null }); },
        single() { return Promise.resolve({ data: { legal_status: "hold", cameroon_processing: "not_authorised", transfer_authorisation: "not_authorised", dpia_completed: false, processing_register_completed: false }, error: null }); },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        },
      };
      return query;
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
  return { deps, updates, tablesRead, get signedUrlCalls() { return signedUrlCalls; }, get infoCalls() { return infoCalls; } };
}
async function call(path: string, method: string, deps: any, body?: unknown) {
  const req = new Request(`https://local.test${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return handleContentApi(req, path, method, "test-request", deps);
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

  it("marks a complete CRC-checked image ready, but fails a truncated object closed", async () => {
    const validBytes = validPng();
    const { deps, updates } = makeDeps({ bytes: validBytes });
    vi.stubGlobal("fetch", async () => new Response(Uint8Array.from(validBytes).buffer, { status: 200, headers: { "content-length": String(validBytes.length) } }));
    const response = await call(`/v1/content/assets/${assetId}/complete`, "POST", deps, {});
    expect(response?.status).toBe(200);
    expect(updates.at(-1)?.values).toMatchObject({ status: "ready", signature_verified: true, width: 1, height: 1 });

    const truncated = validBytes.slice(0, 24);
    const second = makeDeps({ bytes: truncated });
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
      const accepted = makeDeps({ bytes, mimeType });
      vi.stubGlobal("fetch", async () => new Response(Uint8Array.from(bytes).buffer, { status: 200, headers: { "content-length": String(bytes.length) } }));
      const goodResponse = await call(`/v1/content/assets/${assetId}/complete`, "POST", accepted.deps, {});
      expect(goodResponse?.status, filename).toBe(200);
      expect(accepted.updates.at(-1)?.values, filename).toMatchObject({ status: "ready", signature_verified: true, width: 2, height: 2 });

      const truncated = bytes.slice(0, -1);
      const rejected = makeDeps({ bytes: truncated, mimeType });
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
      { id: "c", status: "published", moderation_status: "approved" },
    ];
    expect(filterCreatorRecords(records, "all")).toEqual(records);
    expect(filterCreatorRecords(records, "pending_review").map((record) => record.id)).toEqual(["b"]);
    expect(filterCreatorRecords(records, "removed")).toEqual([]);
  });

  it("summarizes only records returned by the current creator-list response", () => {
    expect(summarizeLoadedCreatorRecords([
      { status: "draft", moderation_status: "pending" },
      { status: "pending_review", moderation_status: "pending" },
      { status: "published", moderation_status: "approved" },
      { status: "failed", moderation_status: "rejected" },
    ])).toEqual({ loadedRecords: 4, published: 1, awaitingReview: 1, inProgress: 1, needsAttention: 1 });
    expect(summarizeLoadedCreatorRecords([])).toEqual({ loadedRecords: 0, published: 0, awaitingReview: 0, inProgress: 0, needsAttention: 0 });
  });
});
