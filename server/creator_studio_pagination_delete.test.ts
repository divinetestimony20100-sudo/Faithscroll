import { describe, expect, it } from "vitest";
import { handleContentApi } from "../backend/supabase/functions/api/content_api";
import { canRemoveCreatorContent, loadNextCreatorPage } from "../client/src/lib/creatorStudio";

const authorId = "44444444-4444-4444-8444-444444444444";
const otherId = "77777777-7777-4777-8777-777777777777";
const postId = "55555555-5555-4555-8555-555555555555";
const assetId = "66666666-6666-4666-8666-666666666666";
const older = "2026-01-01T00:00:00.000Z";

function makePost(overrides: Record<string, unknown> = {}) {
  return {
    id: postId, author_id: authorId, format: "image", title: null, caption: "synthetic", alt_text: "test image",
    audience: "public", status: "draft", moderation_status: "pending", is_official: false,
    ...overrides,
  };
}
function makeAsset(overrides: Record<string, unknown> = {}) {
  return {
    id: assetId, post_id: postId, owner_id: authorId, media_kind: "image", role: "image", display_order: 0,
    storage_path: `staging/${authorId}/${postId}/${assetId}.png`, expected_mime_type: "image/png",
    expected_size_bytes: 64, status: "ready", upload_expires_at: older,
    width: 1, height: 1, duration_seconds: null,
    ...overrides,
  };
}
function rowMatches(row: Record<string, unknown>, equals: Record<string, unknown>, memberships: Record<string, unknown[]>, exclusions: Record<string, unknown>) {
  const value = (column: string) => column.split(".").reduce<unknown>((current, part) =>
    current && typeof current === "object" ? (current as Record<string, unknown>)[part] : undefined, row);
  return Object.entries(equals).every(([column, expected]) => value(column) === expected)
    && Object.entries(memberships).every(([column, allowed]) => allowed.includes(value(column)))
    && Object.entries(exclusions).every(([column, excluded]) => value(column) !== excluded);
}

function makeHarness(options: {
  post?: Record<string, unknown>;
  assets?: Record<string, unknown>[];
  listRows?: Record<string, unknown>[];
  viewerId?: string;
  unauthenticated?: boolean;
  profile?: Record<string, unknown>;
  cleanupError?: boolean;
  raceOnTombstone?: boolean;
} = {}) {
  const viewerId = options.viewerId ?? authorId;
  const post = { ...makePost(), ...(options.post ?? {}) };
  const assets = (options.assets ?? [makeAsset()]).map((item) => ({ ...item }));
  const profile = options.profile ?? { id: viewerId, account_kind: "test", status: "active" };
  const listRows = options.listRows ?? [];
  const updates: Array<{ table: string; values: Record<string, unknown> }> = [];
  const reads: string[] = [];
  const removals: string[][] = [];
  let cleanupError = options.cleanupError ?? false;

  function baseRows(table: string, equals: Record<string, unknown>, updateValues: Record<string, unknown> | null): Record<string, unknown>[] {
    if (table === "profiles") return [profile];
    if (table === "post_media_assets") return assets;
    if (table === "content_posts") {
      if (updateValues || Object.hasOwn(equals, "id")) return [post];
      return listRows;
    }
    return [];
  }

  const admin = {
    from(table: string) {
      reads.push(table);
      let updateValues: Record<string, unknown> | null = null;
      const equals: Record<string, unknown> = {};
      const memberships: Record<string, unknown[]> = {};
      const exclusions: Record<string, unknown> = {};
      let cursorFilter: string | null = null;
      let ordering: Array<{ column: string; ascending: boolean }> = [];
      let rowLimit: number | null = null;
      const query: any = {
        select() { return this; },
        eq(column: string, value: unknown) { equals[column] = value; return this; },
        neq(column: string, value: unknown) { exclusions[column] = value; return this; },
        in(column: string, values: unknown[]) { memberships[column] = values; return this; },
        or(value: string) { cursorFilter = value; return this; },
        order(column: string, options?: { ascending?: boolean }) { ordering.push({ column, ascending: options?.ascending ?? true }); return this; },
        limit(value: number) { rowLimit = value; return this; },
        update(values: Record<string, unknown>) {
          updateValues = values;
          updates.push({ table, values });
          if (table === "content_posts" && values.status === "removed" && options.raceOnTombstone) post.status = "uploading";
          return this;
        },
        async maybeSingle() {
          const rows = baseRows(table, equals, updateValues).filter((row) => rowMatches(row, equals, memberships, exclusions));
          if (updateValues) {
            if (!rows.length) return { data: null, error: null };
            Object.assign(rows[0], updateValues);
            return { data: { id: rows[0].id }, error: null };
          }
          return { data: rows[0] ? { ...rows[0] } : null, error: null };
        },
        async single() { return { data: { legal_status: "hold" }, error: null }; },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          let rows = baseRows(table, equals, updateValues).filter((row) => rowMatches(row, equals, memberships, exclusions));
          if (cursorFilter && table === "content_posts") {
            const match = cursorFilter.match(/updated_at\.lt\.([^,]+),and\(updated_at\.eq\.([^,]+),id\.lt\.([0-9a-f-]+)\)/i);
            if (match) rows = rows.filter((row) => String(row.updated_at) < match[1] || (String(row.updated_at) === match[2] && String(row.id) < match[3]));
          }
          if (updateValues) for (const row of rows) Object.assign(row, updateValues);
          for (const order of [...ordering].reverse()) {
            rows.sort((a, b) => {
              const result = String(a[order.column] ?? "").localeCompare(String(b[order.column] ?? ""));
              return order.ascending ? result : -result;
            });
          }
          if (rowLimit !== null) rows = rows.slice(0, rowLimit);
          return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
    async rpc() { return { data: null, error: null }; },
    storage: {
      from() {
        return {
          remove: async (paths: string[]) => {
            removals.push([...paths]);
            return cleanupError ? { data: null, error: new Error("synthetic storage cleanup failure") } : { data: paths.map((name) => ({ name })), error: null };
          },
        };
      },
    },
  };
  const deps: any = {
    admin,
    authenticate: async () => {
      if (options.unauthenticated) throw Object.assign(new Error("auth_required"), { status: 401, code: "auth_required" });
      return { user: { id: viewerId }, token: "synthetic-test-token", userClient: {} };
    },
    requireOwnerAal2: async () => {},
    reply: (_req: Request, status: number, body: unknown) => Response.json(body, { status }),
    apiError: (status: number, code: string) => Object.assign(new Error(code), { status, code }),
  };
  return { deps, post, assets, updates, reads, removals, setCleanupError: (value: boolean) => { cleanupError = value; } };
}
async function call(path: string, method: string, deps: any) {
  const url = new URL(`https://local.test${path}`);
  return handleContentApi(new Request(url, { method }), url.pathname, method, "synthetic-request", deps);
}
function uuid(index: number) { return `a0000000-0000-4000-8000-${String(index).padStart(12, "0")}`; }

 describe("Creator Studio cursor pagination and deletion API", () => {
  it("returns stable 25-row keyset pages ordered by updated_at and id", async () => {
    const rows = Array.from({ length: 34 }, (_, index) => ({
      ...makePost({ id: uuid(index + 1), author_id: authorId, is_official: false, status: "draft" }),
      updated_at: new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + Math.floor(index / 2) * 1000).toISOString(),
      created_at: older,
      post_media_assets: [],
    }));
    rows.push({ ...makePost({ id: uuid(80), author_id: otherId, is_official: false }), updated_at: "2027-01-01T00:00:00.000Z" });
    rows.push({ ...makePost({ id: uuid(81), is_official: true }), updated_at: "2027-01-02T00:00:00.000Z" });
    const expected = rows.filter((row) => row.author_id === authorId && row.is_official === false)
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)) || String(b.id).localeCompare(String(a.id)));
    const harness = makeHarness({ listRows: rows });
    const first = await call("/v1/content/mine", "GET", harness.deps);
    const firstPayload = await first?.json();
    expect(first?.status).toBe(200);
    expect(firstPayload.posts.map((row: { id: string }) => row.id)).toEqual(expected.slice(0, 25).map((row) => row.id));
    expect(firstPayload.next_cursor).toEqual(expect.any(String));
    const second = await call(`/v1/content/mine?cursor=${encodeURIComponent(firstPayload.next_cursor)}`, "GET", harness.deps);
    const secondPayload = await second?.json();
    expect(secondPayload.posts.map((row: { id: string }) => row.id)).toEqual(expected.slice(25).map((row) => row.id));
    expect(secondPayload.next_cursor).toBeNull();
  });

  it("rejects malformed cursors before querying content rows", async () => {
    const harness = makeHarness();
    await expect(call("/v1/content/mine?cursor=not-a-cursor", "GET", harness.deps)).rejects.toMatchObject({ status: 400, code: "invalid_cursor" });
    expect(harness.reads).toContain("profiles");
    expect(harness.reads).not.toContain("content_posts");
  });

  it("requires authentication and an active test profile for creator pagination", async () => {
    const anonymous = makeHarness({ unauthenticated: true });
    await expect(call("/v1/content/mine", "GET", anonymous.deps)).rejects.toMatchObject({ status: 401, code: "auth_required" });
    expect(anonymous.reads).toEqual([]);
    const inactive = makeHarness({ profile: { id: authorId, account_kind: "member", status: "active" } });
    await expect(call("/v1/content/mine", "GET", inactive.deps)).rejects.toMatchObject({ status: 403, code: "test_account_only" });
    expect(inactive.reads).not.toContain("content_posts");
  });

  it("denies cross-account deletion without changing state or touching Storage", async () => {
    const harness = makeHarness({ viewerId: otherId });
    await expect(call(`/v1/content/posts/${postId}`, "DELETE", harness.deps)).rejects.toMatchObject({ status: 404, code: "content_not_found" });
    expect(harness.post.status).toBe("draft");
    expect(harness.removals).toEqual([]);
  });

  it("refuses official content and nondeletable/rejected lifecycle states", async () => {
    for (const { post, code } of [
      { post: makePost({ is_official: true }), code: "official_content_not_deletable" },
      { post: makePost({ status: "processing" }), code: "content_not_deletable" },
      { post: makePost({ status: "pending_review" }), code: "content_not_deletable" },
      { post: makePost({ status: "published" }), code: "content_not_deletable" },
      { post: makePost({ status: "failed", moderation_status: "rejected" }), code: "content_not_deletable" },
    ]) {
      const harness = makeHarness({ post });
      await expect(call(`/v1/content/posts/${postId}`, "DELETE", harness.deps)).rejects.toMatchObject({ status: 409, code });
      expect(harness.removals).toEqual([]);
    }
  });

  it("does not tombstone or remove an asset whose storage path is not bound to the author/post/asset", async () => {
    const harness = makeHarness({ assets: [makeAsset({ storage_path: "staging/other/path/file.png" })] });
    await expect(call(`/v1/content/posts/${postId}`, "DELETE", harness.deps)).rejects.toMatchObject({ status: 409, code: "media_storage_binding_invalid" });
    expect(harness.post.status).toBe("draft");
    expect(harness.removals).toEqual([]);
  });

  it("tombstones an uploading draft but defers cleanup while its signed URL may still be valid", async () => {
    const harness = makeHarness({
      post: makePost({ status: "uploading" }),
      assets: [makeAsset({ status: "upload_pending", upload_expires_at: new Date(Date.now() + 120_000).toISOString() })],
    });
    const response = await call(`/v1/content/posts/${postId}`, "DELETE", harness.deps);
    const payload = await response?.json();
    expect(response?.status).toBe(202);
    expect(payload).toMatchObject({ status: "removed", cleanup: "waiting_for_upload_expiry" });
    expect(harness.post.status).toBe("removed");
    expect(harness.removals).toEqual([]);
  });

  it("refuses an uploading post with no bound asset metadata", async () => {
    const harness = makeHarness({ post: makePost({ status: "uploading" }), assets: [] });
    await expect(call(`/v1/content/posts/${postId}`, "DELETE", harness.deps)).rejects.toMatchObject({ status: 409, code: "content_not_deletable" });
    expect(harness.post.status).toBe("uploading");
    expect(harness.removals).toEqual([]);
  });

  it("uses a conditional status transition so deletion cannot win after upload has claimed the post", async () => {
    const harness = makeHarness({ raceOnTombstone: true });
    await expect(call(`/v1/content/posts/${postId}`, "DELETE", harness.deps)).rejects.toMatchObject({ status: 409, code: "content_delete_conflict" });
    expect(harness.post.status).toBe("uploading");
    expect(harness.removals).toEqual([]);
  });

  it("soft-removes idempotently and deletes only validated private objects", async () => {
    const secondAssetId = "88888888-8888-4888-8888-888888888888";
    const harness = makeHarness({ assets: [
      makeAsset({ status: "ready", upload_expires_at: older }),
      makeAsset({ id: secondAssetId, role: "poster", display_order: 1, storage_path: `staging/${authorId}/${postId}/${secondAssetId}.png`, status: "ready", upload_expires_at: older }),
    ] });
    const response = await call(`/v1/content/posts/${postId}`, "DELETE", harness.deps);
    const payload = await response?.json();
    expect(response?.status).toBe(200);
    expect(payload).toMatchObject({ status: "removed", cleanup: "complete", object_count: 2 });
    expect(harness.post.status).toBe("removed");
    expect(harness.removals).toHaveLength(1);
    expect(harness.removals[0]).toEqual([`staging/${authorId}/${postId}/${assetId}.png`, `staging/${authorId}/${postId}/${secondAssetId}.png`]);
    const repeat = await call(`/v1/content/posts/${postId}`, "DELETE", harness.deps);
    expect(repeat?.status).toBe(200);
    expect(harness.removals).toHaveLength(2);
  });

  it("keeps the tombstone and supports cleanup retry after Storage failure", async () => {
    const harness = makeHarness({ cleanupError: true });
    await expect(call(`/v1/content/posts/${postId}`, "DELETE", harness.deps)).rejects.toMatchObject({ status: 503, code: "private_media_cleanup_failed" });
    expect(harness.post.status).toBe("removed");
    expect(harness.removals).toHaveLength(1);
    harness.setCleanupError(false);
    const retry = await call(`/v1/content/posts/${postId}`, "DELETE", harness.deps);
    expect(retry?.status).toBe(200);
    expect(harness.removals).toHaveLength(2);
  });
});

describe("Creator Studio page continuation state", () => {
  const existing = [
    { id: "first", status: "draft", moderation_status: "pending", is_official: false },
    { id: "second", status: "failed", moderation_status: "pending", is_official: false },
  ];

  it("preserves loaded records and the exact continuation cursor on failure, then retries that cursor", async () => {
    const loading: boolean[] = [];
    const failed = await loadNextCreatorPage(existing, "cursor-one", async () => { throw new Error("temporary network failure"); }, (value) => loading.push(value));
    expect(failed.records).toBe(existing);
    expect(failed.cursor).toBe("cursor-one");
    expect(failed.error).toBe("temporary network failure");
    expect(loading).toEqual([true, false]);

    const used: string[] = [];
    const retried = await loadNextCreatorPage(failed.records, failed.cursor, async (cursor) => {
      used.push(cursor);
      return { posts: [existing[1], { id: "third", status: "draft", moderation_status: "pending", is_official: false }], next_cursor: "cursor-two" };
    }, (value) => loading.push(value));
    expect(used).toEqual(["cursor-one"]);
    expect(retried.records.map((record) => record.id)).toEqual(["first", "second", "third"]);
    expect(retried.cursor).toBe("cursor-two");
    expect(retried.error).toBe("");
    expect(loading).toEqual([true, false, true, false]);
  });

  it("does not call the page loader when there is no cursor and restricts removal to eligible nonofficial content", async () => {
    let called = false;
    const noMore = await loadNextCreatorPage(existing, null, async () => { called = true; return { posts: [], next_cursor: null }; });
    expect(called).toBe(false);
    expect(noMore.records).toBe(existing);
    expect(canRemoveCreatorContent(existing[0])).toBe(true);
    expect(canRemoveCreatorContent({ id: "uploading", status: "uploading", moderation_status: "pending", is_official: false })).toBe(true);
    expect(canRemoveCreatorContent({ id: "official", status: "draft", moderation_status: "pending", is_official: true })).toBe(false);
    expect(canRemoveCreatorContent({ id: "published", status: "published", moderation_status: "approved" })).toBe(false);
    expect(canRemoveCreatorContent({ id: "rejected", status: "failed", moderation_status: "rejected" })).toBe(false);
  });
});
