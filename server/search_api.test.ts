import { describe, expect, it, vi } from "vitest";
import { handleSearchApi } from "../backend/supabase/functions/api/search_api";

const userId = "44444444-4444-4444-8444-444444444444";
const postId = "55555555-5555-4555-8555-555555555555";

type Options = {
  profile?: Record<string, unknown> | null;
  enabled?: boolean;
  results?: unknown[];
  rpcError?: Error | null;
  authError?: Error | null;
  rateLimitError?: Error | null;
};

function apiError(status: number, code: string) {
  return Object.assign(new Error(code), { status, code });
}

function makeHarness(options: Options = {}) {
  const calls = {
    authenticated: 0,
    rateLimits: [] as Array<[string, number, number, string | undefined]>,
    tables: [] as string[],
    rpc: [] as Array<{ name: string; args: Record<string, unknown> }>,
  };
  const profile = options.profile === undefined
    ? { id: userId, account_kind: "test", status: "active", deleted_at: null }
    : options.profile;
  const admin = {
    from(table: string) {
      calls.tables.push(table);
      let key: string | undefined;
      return {
        select() { return this; },
        eq(column: string, value: unknown) { if (column === "id" || column === "key") key = String(value); return this; },
        async maybeSingle() {
          if (table === "profiles") return { data: profile && key === userId ? profile : null, error: null };
          if (table === "feature_flags") return { data: key === "search" ? { enabled: options.enabled ?? true } : null, error: null };
          return { data: null, error: null };
        },
      };
    },
    async rpc(name: string, args: Record<string, unknown>) {
      calls.rpc.push({ name, args });
      return { data: { results: options.results ?? [] }, error: options.rpcError ?? null };
    },
  };
  const deps = {
    admin: admin as never,
    authenticate: async () => {
      calls.authenticated++;
      if (options.authError) throw options.authError;
      return { user: { id: userId } as never, token: "synthetic-token", userClient: {} as never };
    },
    enforceRateLimit: async (_req: Request, bucket: string, limit: number, windowSeconds: number, subjectId?: string) => {
      calls.rateLimits.push([bucket, limit, windowSeconds, subjectId]);
      if (options.rateLimitError) throw options.rateLimitError;
    },
    reply: (_req: Request, status: number, body: unknown) => new Response(JSON.stringify(body), {
      status, headers: { "content-type": "application/json" },
    }),
    apiError,
  };
  return { deps, calls };
}

function request(body: string, url = "https://faithscroll.invalid/v1/search", headers: Record<string, string> = {}) {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
}

async function invoke(req: Request, harness = makeHarness()) {
  const response = await handleSearchApi(req, new URL(req.url).pathname, req.method, "synthetic-request-id", harness.deps);
  return { response, ...harness };
}

describe("authenticated unified search API", () => {
  it("does not dispatch unrelated paths or methods", async () => {
    const harness = makeHarness();
    await expect(handleSearchApi(request('{"query":"faith","type":"all"}'), "/v1/search", "GET", "id", harness.deps)).resolves.toBeNull();
    await expect(handleSearchApi(request('{"query":"faith","type":"all"}'), "/v1/other", "POST", "id", harness.deps)).resolves.toBeNull();
    expect(harness.calls.authenticated).toBe(0);
  });

  it("requires authentication before profile, flag or search access", async () => {
    const harness = makeHarness({ authError: apiError(401, "auth_required") });
    await expect(invoke(request('{"query":"faith","type":"all"}'), harness)).rejects.toMatchObject({ status: 401, code: "auth_required" });
    expect(harness.calls.tables).toEqual([]);
    expect(harness.calls.rateLimits).toEqual([]);
    expect(harness.calls.rpc).toEqual([]);
  });

  it.each([
    [{ id: userId, account_kind: "member", status: "active", deleted_at: null }, "member"],
    [{ id: userId, account_kind: "test", status: "suspended", deleted_at: null }, "suspended"],
    [{ id: userId, account_kind: "test", status: "active", deleted_at: "2026-01-01T00:00:00Z" }, "deleted"],
    [null, "missing"],
  ] as const)("rejects a %s profile before search access", async (profile) => {
    const harness = makeHarness({ profile });
    await expect(invoke(request('{"query":"faith","type":"all"}'), harness)).rejects.toMatchObject({ status: 403, code: "test_account_only" });
    expect(harness.calls.tables).toEqual(["profiles"]);
    expect(harness.calls.rpc).toEqual([]);
  });

  it("requires the search feature flag to be enabled", async () => {
    const harness = makeHarness({ enabled: false });
    await expect(invoke(request('{"query":"faith","type":"all"}'), harness)).rejects.toMatchObject({ status: 404, code: "search_disabled" });
    expect(harness.calls.tables).toEqual(["profiles", "feature_flags"]);
    expect(harness.calls.rpc).toEqual([]);
  });

  it("rejects URL query parameters without authenticating or persisting the term", async () => {
    const harness = makeHarness();
    await expect(invoke(request('{"query":"not-in-url","type":"all"}', "https://faithscroll.invalid/v1/search?query=private-term"), harness))
      .rejects.toMatchObject({ status: 400, code: "search_query_body_required" });
    expect(harness.calls.authenticated).toBe(0);
    expect(harness.calls.tables).toEqual([]);
    expect(harness.calls.rpc).toEqual([]);
  });

  it.each([
    ["not-json", "invalid JSON"],
    ["{}", "missing query"],
    [JSON.stringify({ query: "x", type: "all" }), "short query"],
    [JSON.stringify({ query: "faith", type: "unknown" }), "unknown filter"],
    [JSON.stringify({ query: "  ", type: "all" }), "blank query"],
    [JSON.stringify({ query: "x".repeat(81), type: "all" }), "long query"],
    [JSON.stringify({ query: "faith\nterm", type: "all" }), "control character"],
    [JSON.stringify(["faith", "all"]), "non-object body"],
  ])("rejects malformed input: %s", async (raw) => {
    const harness = makeHarness();
    await expect(invoke(request(raw), harness)).rejects.toMatchObject({ status: 400, code: "search_request_invalid" });
    expect(harness.calls.rpc).toEqual([]);
  });

  it("enforces a 4096-byte limit even when the request omits Content-Length", async () => {
    const harness = makeHarness();
    const raw = JSON.stringify({ query: "faith", type: "all", extra: "x".repeat(5000) });
    await expect(invoke(request(raw), harness)).rejects.toMatchObject({ status: 413, code: "search_request_too_large" });
    expect(harness.calls.rpc).toEqual([]);
  });

  it("uses an authenticated-account-scoped limit after authentication", async () => {
    const harness = makeHarness({ rateLimitError: apiError(429, "rate_limited") });
    await expect(invoke(request('{"query":"faith","type":"all"}'), harness)).rejects.toMatchObject({ status: 429, code: "rate_limited" });
    expect(harness.calls.rateLimits).toEqual([["search", 30, 60, userId]]);
    expect(harness.calls.tables).toEqual([]);
    expect(harness.calls.rpc).toEqual([]);
  });

  it("returns only allowlisted fields and never echoes or logs the raw query", async () => {
    const privateTerm = "synthetic-private-query-84726";
    const harness = makeHarness({ results: [
      { kind: "user", username: "synthetic_user", display_name: "Synthetic User", email: "private@example.invalid", profile_id: userId },
      { kind: "video", post_id: postId, title: "Synthetic clip", caption_excerpt: "A test caption", author: { username: "maker_01", display_name: "Maker", id: userId }, media_url: "https://private.invalid/signed" },
      { kind: "hashtag", value: "encouragement", post_ids: [postId] },
      { kind: "topic", value: "bible study", private_owner_id: userId },
    ] });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { response } = await invoke(request(JSON.stringify({ query: privateTerm, type: "all" })), harness);
      expect(response?.status).toBe(200);
      const body = await response!.json();
      expect(body).toEqual({ results: [
        { kind: "user", username: "synthetic_user", display_name: "Synthetic User" },
        { kind: "video", post_id: postId, title: "Synthetic clip", caption_excerpt: "A test caption", author: { username: "maker_01", display_name: "Maker" } },
        { kind: "hashtag", value: "encouragement" },
        { kind: "topic", value: "bible study" },
      ] });
      expect(JSON.stringify(body)).not.toContain(privateTerm);
      expect(JSON.stringify([...log.mock.calls, ...error.mock.calls])).not.toContain(privateTerm);
      expect(harness.calls.rpc).toEqual([{ name: "svc_search_v1", args: { p_viewer_id: userId, p_query: privateTerm, p_type: "all", p_limit: 10 } }]);
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  });

  it("fails closed if the database returns a result outside the response contract", async () => {
    const harness = makeHarness({ results: [{ kind: "user", username: "bad name", display_name: "Synthetic" }] });
    await expect(invoke(request('{"query":"faith","type":"all"}'), harness)).rejects.toMatchObject({ status: 503, code: "search_unavailable" });
  });

  it("does not write query history", async () => {
    const harness = makeHarness();
    await invoke(request('{"query":"synthetic term","type":"topics"}'), harness);
    expect(harness.calls.tables).toEqual(["profiles", "feature_flags"]);
    expect(harness.calls.rpc.map((call) => call.name)).toEqual(["svc_search_v1"]);
  });
});
