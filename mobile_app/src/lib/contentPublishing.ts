export type ContentFormat = "video" | "image" | "carousel" | "audio";
export type ContentLifecycle = "draft" | "uploading" | "processing" | "pending_review" | "published" | "failed" | "removed";
export type DraftAsset = {
  id: string;
  media_kind: "image" | "video" | "audio";
  role: "primary" | "image" | "artwork" | "poster";
  display_order: number;
  status: string;
  expected_mime_type: string;
  expected_size_bytes: number;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
};
export type CreatorDraft = {
  id: string;
  format: ContentFormat;
  title: string | null;
  caption: string;
  alt_text: string | null;
  topics?: string[];
  audience: "public" | "friends" | "only_me";
  status: ContentLifecycle;
  moderation_status: string;
  is_official: boolean;
  created_at?: string;
  updated_at?: string;
  post_media_assets: DraftAsset[];
};
export type LocalMedia = {
  uri: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  role: DraftAsset["role"];
  assetId?: string;
};

export class ContentApiError extends Error {
  constructor(readonly status: number, readonly code: string | null) {
    super(code ?? (status === 0 ? "content_service_unavailable" : "content_request_failed"));
    this.name = "ContentApiError";
  }
}

type ClientOptions = { apiBase: string; publishableKey: string; accessToken: string; fetcher?: typeof fetch };

export function createMobileContentClient(options: ClientOptions) {
  const fetcher = options.fetcher ?? fetch;
  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetcher(`${options.apiBase}${path}`, {
        ...init,
        headers: {
          apikey: options.publishableKey,
          Authorization: `Bearer ${options.accessToken}`,
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...init.headers,
        },
      });
    } catch {
      throw new ContentApiError(0, null);
    }
    const body = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (!response.ok) {
      const error = body?.error as Record<string, unknown> | undefined;
      throw new ContentApiError(response.status, typeof error?.code === "string" ? error.code : null);
    }
    if (!body || typeof body !== "object") throw new ContentApiError(502, "invalid_content_response");
    return body as T;
  }
  return {
    listMine: () => request<{ posts: CreatorDraft[] }>("/v1/content/mine"),
    createDraft: (draft: { format: ContentFormat; title: string | null; caption: string; alt_text: string | null; topics: string[]; audience: "public"; idempotency_key: string }) =>
      request<{ post: CreatorDraft; reused: boolean }>("/v1/content/posts", { method: "POST", body: JSON.stringify(draft) }),
    updateDraft: (postId: string, draft: { format: ContentFormat; title: string | null; caption: string; alt_text: string | null; topics: string[]; audience: "public" }) =>
      request<{ post: CreatorDraft }>(`/v1/content/posts/${encodeURIComponent(postId)}`, { method: "PATCH", body: JSON.stringify(draft) }),
    createUploadIntent: (postId: string, media: Pick<LocalMedia, "role" | "mimeType" | "sizeBytes">) =>
      request<{ asset_id: string; signed_url: string; expires_at: string; maximum_bytes: number }>(`/v1/content/posts/${encodeURIComponent(postId)}/uploads`, {
        method: "POST", body: JSON.stringify({ role: media.role, mime_type: media.mimeType, size_bytes: media.sizeBytes }),
      }),
    retryUpload: (assetId: string, media: Pick<LocalMedia, "role" | "mimeType" | "sizeBytes">) =>
      request<{ asset_id: string; signed_url: string; expires_at: string; maximum_bytes: number }>(`/v1/content/assets/${encodeURIComponent(assetId)}/retry`, {
        method: "POST", body: JSON.stringify({ role: media.role, mime_type: media.mimeType, size_bytes: media.sizeBytes }),
      }),
    cancelUpload: (assetId: string) => request<{ asset_id: string; status: string; object_removed: boolean }>(`/v1/content/assets/${encodeURIComponent(assetId)}/cancel`, { method: "POST", body: "{}" }),
    completeUpload: (assetId: string) => request<{ asset_id: string; status: string; duration_verified: boolean }>(`/v1/content/assets/${encodeURIComponent(assetId)}/complete`, { method: "POST", body: "{}" }),
    submit: (postId: string) => request<{ post_id: string; status: string; message?: string }>(`/v1/content/posts/${encodeURIComponent(postId)}/submit`, { method: "POST", body: "{}" }),
  };
}

export type BinaryUploadTask = {
  uploadAsync(): Promise<{ status: number; body?: string }>;
  cancel(): void;
};
export type BinaryUploadTaskFactory = (sourceUri: string, signedUrl: string, mimeType: string, onProgress: (fraction: number) => void) => BinaryUploadTask;

export async function uploadLocalMedia(options: {
  media: LocalMedia;
  signedUrl: string;
  createTask: BinaryUploadTaskFactory;
  onProgress: (fraction: number) => void;
  setCancel: (cancel: (() => void) | null) => void;
}): Promise<void> {
  const task = options.createTask(options.media.uri, options.signedUrl, options.media.mimeType, options.onProgress);
  options.setCancel(() => task.cancel());
  try {
    const result = await task.uploadAsync();
    if (result.status < 200 || result.status >= 300) throw new ContentApiError(result.status, "storage_upload_failed");
  } finally {
    options.setCancel(null);
  }
}

export function canSubmitCarousel(assets: Array<Pick<DraftAsset, "role" | "media_kind" | "status">>, newlySelectedCount: number): boolean {
  const images = assets.filter((asset) => asset.role === "image" && asset.media_kind === "image" && asset.status === "ready").length;
  return images + newlySelectedCount >= 2 && images + newlySelectedCount <= 10;
}

export function createDraftIdempotencyKey(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (token) => {
    const value = Math.floor(Math.random() * 16);
    return (token === "x" ? value : (value & 0x3) | 0x8).toString(16);
  });
}
