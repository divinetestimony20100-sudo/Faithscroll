import { describe, expect, it, vi } from "vitest";
import {
  canSubmitCarousel, ContentApiError, createMobileContentClient, uploadLocalMedia,
  type BinaryUploadTaskFactory, type CreatorDraft, type LocalMedia,
} from "../mobile_app/src/lib/contentPublishing";

const draft: CreatorDraft = {
  id: "f1403a45-7a1b-4d5c-8c72-dba0b4cf612c", format: "image", title: null,
  caption: "synthetic caption", alt_text: "synthetic alt", audience: "public", status: "draft",
  moderation_status: "pending", is_official: false, post_media_assets: [],
};
const media: LocalMedia = { uri: "file:///sandbox/image.jpg", name: "image.jpg", mimeType: "image/jpeg", sizeBytes: 633, role: "image", assetId: "d5edb456-3f38-4a99-bad9-faf9fcb20a11" };

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("native content publishing API client", () => {
  it("uses the authenticated bearer and publishable key and lists server-owned drafts", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ posts: [draft] }));
    const api = createMobileContentClient({ apiBase: "http://127.0.0.1:8000", publishableKey: "synthetic-publishable", accessToken: "synthetic-user-token", fetcher });
    await expect(api.listMine()).resolves.toEqual({ posts: [draft] });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).toBe("http://127.0.0.1:8000/v1/content/mine");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer synthetic-user-token");
    expect(new Headers(init?.headers).get("apikey")).toBe("synthetic-publishable");
  });

  it("creates and updates drafts using the candidate's exact public-audience contract", async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({ post: draft }));
    const api = createMobileContentClient({ apiBase: "https://local.invalid", publishableKey: "pk", accessToken: "jwt", fetcher });
    await api.createDraft({ format: "image", title: null, caption: "hello", alt_text: "alt", audience: "public", idempotency_key: "f1403a45-7a1b-4d5c-8c72-dba0b4cf612c" });
    await api.updateDraft(draft.id, { format: "image", title: null, caption: "edited", alt_text: "alt", audience: "public" });
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      "https://local.invalid/v1/content/posts", `https://local.invalid/v1/content/posts/${draft.id}`,
    ]);
    expect(JSON.parse(String(fetcher.mock.calls[0]![1]?.body))).toMatchObject({ audience: "public", idempotency_key: draft.id });
    expect(fetcher.mock.calls[1]![1]?.method).toBe("PATCH");
  });

  it("retries the exact failed asset with its original role, MIME type and size", async () => {
    const fetcher = vi.fn(async () => jsonResponse({ asset_id: media.assetId, signed_url: "http://127.0.0.1:54321/storage/v1/object/upload/sign/x", expires_at: "2099-01-01T00:00:00Z", maximum_bytes: 50 * 1024 * 1024 }, 201));
    const api = createMobileContentClient({ apiBase: "http://127.0.0.1:8000", publishableKey: "pk", accessToken: "jwt", fetcher });
    await api.retryUpload(media.assetId!, media);
    expect(String(fetcher.mock.calls[0]![0])).toBe(`http://127.0.0.1:8000/v1/content/assets/${media.assetId}/retry`);
    expect(JSON.parse(String(fetcher.mock.calls[0]![1]?.body))).toEqual({ role: "image", mime_type: "image/jpeg", size_bytes: 633 });
  });

  it("calls the authenticated server cancellation route and requires its persisted state response", async () => {
    const fetcher = vi.fn(async () => jsonResponse({ asset_id: media.assetId, status: "failed", object_removed: true }));
    const api = createMobileContentClient({ apiBase: "http://127.0.0.1:8000", publishableKey: "pk", accessToken: "jwt", fetcher });
    await expect(api.cancelUpload(media.assetId!)).resolves.toMatchObject({ status: "failed", object_removed: true });
    expect(String(fetcher.mock.calls[0]![0])).toBe(`http://127.0.0.1:8000/v1/content/assets/${media.assetId}/cancel`);
    expect(fetcher.mock.calls[0]![1]?.method).toBe("POST");
  });

  it("routes submit only to the server moderation transition and surfaces errors without assuming publication", async () => {
    const fetcher = vi.fn(async () => jsonResponse({ post_id: draft.id, status: "pending_review", message: "awaiting review" }, 202));
    const api = createMobileContentClient({ apiBase: "http://local.invalid", publishableKey: "pk", accessToken: "jwt", fetcher });
    await expect(api.submit(draft.id)).resolves.toMatchObject({ status: "pending_review" });
    expect(String(fetcher.mock.calls[0]![0])).toContain(`/v1/content/posts/${draft.id}/submit`);
    const denied = createMobileContentClient({ apiBase: "http://local.invalid", publishableKey: "pk", accessToken: "jwt", fetcher: async () => jsonResponse({ error: { code: "legal_hold" } }, 423) });
    await expect(denied.submit(draft.id)).rejects.toMatchObject<Partial<ContentApiError>>({ status: 423, code: "legal_hold" });
  });

  it("keeps binary task progress and cancellation injectable while requiring a successful Storage status", async () => {
    const progress = vi.fn(); const cancelSetter = vi.fn(); const taskCancel = vi.fn();
    const taskFactory: BinaryUploadTaskFactory = (_uri, _url, _mime, onProgress) => ({
      uploadAsync: async () => { onProgress(0.4); onProgress(1); return { status: 200 }; },
      cancel: taskCancel,
    });
    await uploadLocalMedia({ media, signedUrl: "http://signed.invalid/upload", createTask: taskFactory, onProgress: progress, setCancel: cancelSetter });
    expect(progress.mock.calls).toEqual([[0.4], [1]]);
    expect(cancelSetter).toHaveBeenNthCalledWith(1, expect.any(Function));
    expect(cancelSetter).toHaveBeenLastCalledWith(null);
    const failedTask: BinaryUploadTaskFactory = () => ({ uploadAsync: async () => ({ status: 403 }), cancel: taskCancel });
    await expect(uploadLocalMedia({ media, signedUrl: "https://expired.invalid", createTask: failedTask, onProgress: vi.fn(), setCancel: vi.fn() })).rejects.toMatchObject({ code: "storage_upload_failed" });
    const cancel = cancelSetter.mock.calls[0]![0] as () => void;
    cancel(); expect(taskCancel).toHaveBeenCalledOnce();
  });

  it("requires two through ten total ready-or-selected carousel images", () => {
    expect(canSubmitCarousel([], 0)).toBe(false);
    expect(canSubmitCarousel([], 1)).toBe(false);
    expect(canSubmitCarousel([], 2)).toBe(true);
    expect(canSubmitCarousel([{ role: "image", media_kind: "image", status: "ready" }], 1)).toBe(true);
    expect(canSubmitCarousel(Array.from({ length: 10 }, () => ({ role: "image", media_kind: "image", status: "ready" })), 1)).toBe(false);
    expect(canSubmitCarousel([{ role: "image", media_kind: "image", status: "failed" }], 1)).toBe(false);
  });
});
