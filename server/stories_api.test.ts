import { describe, it, expect } from "vitest";
import { handleStoriesApi } from "../backend/supabase/functions/api/stories_api";

const viewer = "44444444-4444-4444-8444-444444444444";
const author = "77777777-7777-4777-8777-777777777777";
const storyId = "55555555-5555-4555-8555-555555555555";
const slideId = "66666666-6666-4666-8666-666666666666";
const assetId = "88888888-8888-4888-8888-888888888888";
type Options = { auth?: boolean; ownerAal2?: boolean; userId?: string; enabled?: boolean; visibility?: boolean; story?: Record<string, unknown>; feed?: Record<string, unknown>[]; slides?: Record<string, unknown>[]; assets?: Record<string, unknown>[]; follows?: Record<string, unknown>[]; updated?: Record<string, unknown> };
function fixture(options: Options = {}) {
  let signed = 0;
  let cleaned = 0;
  const admin = {
    rpc: async () => ({ data: options.visibility ?? true, error: null }),
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const query = {
        select() { return this; }, eq(key: string, value: unknown) { filters[key] = value; return this; }, gt() { return this; },
        update(value: Record<string, unknown>) { options.updated = value; return this; }, delete() { return this; }, insert() { return this; },
        order() { return this; }, limit() { return this; },
        maybeSingle: async () => ({
          data: table === "feature_flags" ? { enabled: options.enabled ?? true }
            : table === "stories" ? (options.story ?? null)
            : table === "story_slides" ? (options.slides?.[0] ?? null)
            : table === "story_assets" ? (options.assets?.[0] ?? (options.slides?.[0]?.story_assets as Record<string, unknown>[] | undefined)?.[0] ?? null)
            : table === "profiles" ? { account_kind: "test", status: "active" }
            : { owner_id: viewer }, error: null,
        }),
        single: async () => ({ data: table === "story_slides" ? { ...(options.slides?.[0] ?? {}), ...(options.updated ?? {}) } : { legal_status: "hold", cameroon_processing: "blocked", transfer_authorisation: "pending", dpia_completed: false, processing_register_completed: false }, error: null }),
        then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
          let rows: Record<string, unknown>[] = [];
          if (table === "stories") rows = options.feed ?? [];
          if (table === "story_slides") rows = options.slides ?? [];
          if (table === "follows") rows = options.follows ?? [];
          return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
      storage: { from: () => ({ createSignedUrl: async () => { signed++; return { data: { signedUrl: "local-private-signed-url" }, error: null }; }, remove: async () => { cleaned++; return { data: [], error: null }; }, info: async () => ({ data: null, error: null }), download: async () => ({ data: null, error: null }) }) },
  };
  const deps = {
    admin,
    authenticate: async () => { if (options.auth === false) throw Object.assign(new Error("auth_required"), { status: 401, code: "auth_required" }); return { user: { id: options.userId ?? viewer }, token: "synthetic-token", userClient: {} }; },
    requireOwnerAal2: async () => { if (options.ownerAal2 === false) throw Object.assign(new Error("mfa_required"), { status: 403, code: "mfa_required" }); },
    reply: (_request: Request, status: number, body: unknown) => Response.json(body, { status }),
    apiError: (status: number, code: string) => Object.assign(new Error(code), { status, code }),
  };
  return { deps, get signed() { return signed; }, get cleaned() { return cleaned; } };
}
async function call(path: string, method = "GET", f = fixture(), body?: unknown) {
  const request = new Request(`https://isolated.invalid${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  return handleStoriesApi(request, path, method, "synthetic-request", f.deps as never);
}
const liveStory = (audience = "public", expires = new Date(Date.now() + 60_000).toISOString()) => ({ id: storyId, author_id: author, audience, status: "active", moderation_status: "approved", expires_at: expires, is_official: false });
const readyImageSlide = { id: slideId, story_id: storyId, slide_order: 0, kind: "image", text_content: null, stickers: [], scripture_reference: null, story_assets: [{ id: assetId, owner_id: author, story_id: storyId, slide_id: slideId, storage_path: `staging/${author}/${storyId}/${slideId}/${assetId}.jpg`, expected_mime_type: "image/jpeg", status: "ready", signature_verified: true }] };

describe("Stories API isolated synthetic authorization tests (mocked Supabase; not database evidence)", () => {
  it("requires authentication", async () => { await expect(call("/v1/stories/feed", "GET", fixture({ auth: false }))).rejects.toMatchObject({ status: 401 }); });
  it("fails closed while the Stories feature flag is off", async () => { await expect(call("/v1/stories/feed", "GET", fixture({ enabled: false }))).rejects.toMatchObject({ code: "feature_disabled" }); });
  it("filters a private/blocked author before issuing any media signature", async () => {
    const f = fixture({ visibility: false, feed: [liveStory()], slides: [readyImageSlide] });
    const response = await call("/v1/stories/feed", "GET", f) as Response;
    expect((await response.json()).stories).toEqual([]); expect(f.signed).toBe(0);
  });
  it("denies followers-only Stories when the viewer has no accepted follow", async () => {
    const f = fixture({ feed: [liveStory("followers")], slides: [readyImageSlide] });
    const response = await call("/v1/stories/feed", "GET", f) as Response;
    expect((await response.json()).stories).toEqual([]); expect(f.signed).toBe(0);
  });
  it("returns the followers-only Story to an accepted follower", async () => {
    const f = fixture({ feed: [liveStory("followers")], follows: [{ follower_id: viewer }], slides: [readyImageSlide] });
    const response = await call("/v1/stories/feed", "GET", f) as Response;
    const payload = await response.json(); expect(payload.stories).toHaveLength(1); expect(payload.stories[0].slides[0].media_url).toBe("local-private-signed-url"); expect(f.signed).toBe(1);
  });
  it("does not return or sign an expired Story", async () => {
    const f = fixture({ feed: [liveStory("public", new Date(Date.now() - 1_000).toISOString())], slides: [readyImageSlide] });
    const response = await call("/v1/stories/feed", "GET", f) as Response;
    expect((await response.json()).stories).toEqual([]); expect(f.signed).toBe(0);
  });
  it("rejects malformed slide metadata/stickers before database insert", async () => {
    const f = fixture({ story: { id: storyId, author_id: viewer, status: "draft", is_official: false } });
    await expect(call(`/v1/stories/${storyId}/slides`, "POST", f, { kind: "image", stickers: [{ emoji: "x", x: 500, y: 0, rotation: 0 }] })).rejects.toMatchObject({ code: "invalid_slide" });
  });
  it("keeps legal hold a hard barrier for Owner official publication", async () => {
    const f = fixture(); await expect(call("/v1/owner/stories", "POST", f, { idempotency_key: storyId })).rejects.toMatchObject({ code: "legal_hold" });
  });
  it("allows a synthetic test Story to enter moderation without clearing legal hold", async () => {
    const f = fixture({ story: { id: storyId, author_id: viewer, status: "draft", is_official: false }, slides: [{ id: slideId, story_id: storyId, slide_order: 0, kind: "text" }] });
    const response = await call(`/v1/stories/${storyId}/submit`, "POST", f, {}) as Response;
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({ story_id: storyId, status: "pending_review" });
  });
  it("edits only an owned draft slide and persists a validated background", async () => {
    const f = fixture({ story: { id: storyId, author_id: viewer, status: "draft", is_official: false }, slides: [{ id: slideId, story_id: storyId, slide_order: 0, kind: "text", stickers: [] }] });
    const response = await call(`/v1/stories/${storyId}/slides/${slideId}`, "PATCH", f, { text_content: "Synthetic", background: "#123abc" }) as Response;
    expect(response.status).toBe(200); expect((await response.json()).slide.background).toBe("#123abc"); expect(f.deps.admin.from("story_slides")).toBeDefined();
  });
  it("rejects malformed background colors before updating a slide", async () => {
    const f = fixture({ story: { id: storyId, author_id: viewer, status: "draft", is_official: false }, slides: [{ id: slideId, story_id: storyId, slide_order: 0, kind: "text", stickers: [] }] });
    await expect(call(`/v1/stories/${storyId}/slides/${slideId}`, "PATCH", f, { background: "url(javascript:alert(1))" })).rejects.toMatchObject({ code: "invalid_slide" });
  });
  it("does not expose another creator's slide to edit or deletion", async () => {
    const f = fixture({ story: { id: storyId, author_id: author, status: "draft", is_official: false }, slides: [{ id: slideId, story_id: storyId, slide_order: 0, kind: "text", stickers: [] }] });
    await expect(call(`/v1/stories/${storyId}/slides/${slideId}`, "DELETE", f)).rejects.toMatchObject({ code: "story_not_found" });
  });
  it("deletes an owned draft slide", async () => {
    const f = fixture({ story: { id: storyId, author_id: viewer, status: "draft", is_official: false }, slides: [{ id: slideId, story_id: storyId, slide_order: 0, kind: "text", stickers: [] }] });
    const response = await call(`/v1/stories/${storyId}/slides/${slideId}`, "DELETE", f) as Response;
    expect(response.status).toBe(200); expect((await response.json()).deleted).toBe(true);
  });
  it("prevents cross-account asset cancellation", async () => {
    const f = fixture({ assets: [{ id: assetId, owner_id: author, story_id: storyId, slide_id: slideId, status: "upload_pending" }] });
    await expect(call(`/v1/stories/assets/${assetId}/cancel`, "POST", f, {})).rejects.toMatchObject({ code: "media_not_found" });
    expect(f.cleaned).toBe(0);
  });
  it("requires Owner AAL2 for the moderation queue", async () => {
    await expect(call("/v1/owner/stories", "GET", fixture({ ownerAal2: false }))).rejects.toMatchObject({ code: "mfa_required" });
  });
  it("keeps official approval blocked during legal hold", async () => {
    const f = fixture({ story: { ...liveStory(), author_id: author, status: "pending_review", is_official: true } });
    await expect(call(`/v1/owner/stories/${storyId}/review`, "POST", f, { decision: "approved" })).rejects.toMatchObject({ code: "legal_hold" });
  });
});
