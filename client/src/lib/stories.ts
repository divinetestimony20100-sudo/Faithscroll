import { FAITHSCROLL_API, SUPABASE_PUBLISHABLE_KEY } from "@/lib/supabase";

export type StoryAudience = "public" | "followers" | "friends";
export type StorySlideType = "text" | "image" | "video" | "audio";
export type StoryStatus = "draft" | "uploading" | "pending_review" | "active" | "rejected" | "expired" | "removed";
export const MAX_STORY_SLIDES = 10;
export type Sticker = { emoji: string; x: number; y: number; rotation: number };
export type StorySlideInput = {
  type: StorySlideType;
  text_content?: string;
  background?: string;
  stickers: Sticker[];
  scripture_reference?: string;
};
export type Story = {
  id: string;
  owner_id?: string;
  username?: string;
  display_name?: string;
  avatar_url?: string | null;
  audience?: StoryAudience;
  status?: string;
  moderation_status?: string;
  expires_at?: string | null;
  created_at?: string;
  slides?: StorySlide[];
  [key: string]: unknown;
};
export type StorySlide = {
  id: string;
  story_id?: string;
  type?: StorySlideType;
  text_content?: string | null;
  background?: string | null;
  stickers?: Sticker[];
  scripture_reference?: string | null;
  asset_url?: string | null;
  media_url?: string | null;
  [key: string]: unknown;
};
export type StoryFeedResponse = { stories?: Story[]; feed?: Story[]; items?: Story[]; [key: string]: unknown };
export type StoryListResponse = { stories?: Story[]; items?: Story[]; [key: string]: unknown };
export type StoryResponse = { story?: Story; [key: string]: unknown };
export type StoryUploadResponse = {
  asset?: { id?: string; asset_id?: string; upload_url?: string; signed_url?: string; headers?: Record<string, string>; [key: string]: unknown };
  asset_id?: string;
  upload_url?: string;
  signed_url?: string;
  headers?: Record<string, string>;
  [key: string]: unknown;
};
export type StoryHighlight = { id: string; title?: string; items?: Array<{ story_id: string; display_order?: number; story?: Story }>; [key: string]: unknown };
export type HighlightListResponse = { highlights?: StoryHighlight[]; items?: StoryHighlight[]; [key: string]: unknown };
export type OwnerStoryResponse = StoryResponse;

export class StoriesApiError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
    this.name = "StoriesApiError";
  }
}

/** Authenticated client for the Stories API. All API calls carry both required headers. */
export class StoriesClient {
  constructor(private readonly accessToken: string, private readonly baseUrl = FAITHSCROLL_API) {}

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("apikey", SUPABASE_PUBLISHABLE_KEY);
    headers.set("Authorization", `Bearer ${this.accessToken}`);
    if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, { ...init, headers, credentials: "omit" });
    } catch {
      throw new StoriesApiError("Stories could not be reached. Check your connection and try again.", 0);
    }
    const text = await response.text();
    let payload: unknown = undefined;
    try { payload = text ? JSON.parse(text) : undefined; } catch { payload = undefined; }
    if (!response.ok) {
      const record = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
      const message = typeof record.message === "string" ? record.message : typeof record.error === "string" ? record.error : `Stories request failed (${response.status}).`;
      throw new StoriesApiError(message, response.status, typeof record.code === "string" ? record.code : undefined);
    }
    return payload as T;
  }

  getFeed() { return this.request<StoryFeedResponse>("/v1/stories/feed"); }
  getMine() { return this.request<StoryListResponse>("/v1/stories/mine"); }
  create(audience: StoryAudience, idempotency_key: string) { return this.request<StoryResponse>("/v1/stories", { method: "POST", body: JSON.stringify({ audience, idempotency_key }) }); }
  patchStory(id: string, metadata: Record<string, unknown>) { return this.request<StoryResponse>(`/v1/stories/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(metadata) }); }
  addSlide(id: string, slide: StorySlideInput) { return this.request<{ slide?: StorySlide; [key: string]: unknown }>(`/v1/stories/${encodeURIComponent(id)}/slides`, { method: "POST", body: JSON.stringify(slide) }); }
  patchSlide(id: string, slideId: string, slide: Partial<StorySlideInput>) { return this.request<{ slide?: StorySlide }>(`/v1/stories/${encodeURIComponent(id)}/slides/${encodeURIComponent(slideId)}`, { method: "PATCH", body: JSON.stringify(slide) }); }
  deleteSlide(id: string, slideId: string) { return this.request<void>(`/v1/stories/${encodeURIComponent(id)}/slides/${encodeURIComponent(slideId)}`, { method: "DELETE" }); }
  requestUpload(slideId: string, mime_type: string, size_bytes: number) { return this.request<StoryUploadResponse>(`/v1/stories/slides/${encodeURIComponent(slideId)}/uploads`, { method: "POST", body: JSON.stringify({ mime_type, size_bytes }) }); }
  completeAsset(assetId: string) { return this.request<StoryResponse>(`/v1/stories/assets/${encodeURIComponent(assetId)}/complete`, { method: "POST", body: "{}" }); }
  retryAsset(assetId: string) { return this.request<StoryResponse>(`/v1/stories/assets/${encodeURIComponent(assetId)}/retry`, { method: "POST", body: "{}" }); }
  cancelAsset(assetId: string) { return this.request<StoryResponse>(`/v1/stories/assets/${encodeURIComponent(assetId)}/cancel`, { method: "POST", body: "{}" }); }
  submit(id: string) { return this.request<StoryResponse>(`/v1/stories/${encodeURIComponent(id)}/submit`, { method: "POST", body: "{}" }); }
  getHighlights() { return this.request<HighlightListResponse>("/v1/stories/highlights/mine"); }
  createHighlight(title: string) { return this.request<{ highlight?: StoryHighlight }>("/v1/stories/highlights", { method: "POST", body: JSON.stringify({ title }) }); }
  patchHighlight(id: string, title: string) { return this.request<{ highlight?: StoryHighlight }>(`/v1/stories/highlights/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ title }) }); }
  addHighlightItem(id: string, story_id: string) { return this.request<void>(`/v1/stories/highlights/${encodeURIComponent(id)}/items`, { method: "POST", body: JSON.stringify({ story_id }) }); }
  removeHighlightItem(id: string, storyId: string) { return this.request<void>(`/v1/stories/highlights/${encodeURIComponent(id)}/items/${encodeURIComponent(storyId)}`, { method: "DELETE" }); }
  reorderHighlight(id: string, story_ids: string[]) { return this.request<void>(`/v1/stories/highlights/${encodeURIComponent(id)}/reorder`, { method: "PATCH", body: JSON.stringify({ story_ids }) }); }
  reorderHighlights(highlight_ids: string[]) { return this.request<{ highlight_ids: string[] }>("/v1/stories/highlights/reorder", { method: "PATCH", body: JSON.stringify({ highlight_ids }) }); }
  getPublicHighlights(username: string) { return this.request<HighlightListResponse>(`/v1/stories/highlights/${encodeURIComponent(username)}`); }
  getOwnerStories() { return this.request<StoryListResponse>("/v1/owner/stories"); }
  createOwnerStory(audience: StoryAudience, idempotency_key: string) { return this.request<OwnerStoryResponse>("/v1/owner/stories", { method: "POST", body: JSON.stringify({ audience, idempotency_key }) }); }
  submitOwnerStory(id: string) { return this.request<OwnerStoryResponse>(`/v1/owner/stories/${encodeURIComponent(id)}/submit`, { method: "POST", body: "{}" }); }
  reviewOwnerStory(id: string, decision: "approved" | "rejected") { return this.request<OwnerStoryResponse>(`/v1/owner/stories/${encodeURIComponent(id)}/review`, { method: "POST", body: JSON.stringify({ decision }) }); }

  /** Upload bytes only to the server-issued signed URL, then confirm via authenticated API. */
  async uploadAndComplete(slideId: string, file: File): Promise<StoryResponse> {
    const grant = await this.requestUpload(slideId, file.type, file.size);
    const asset = grant.asset ?? {};
    const uploadUrl = grant.upload_url ?? grant.signed_url ?? asset.upload_url ?? asset.signed_url;
    const assetId = grant.asset_id ?? asset.id ?? asset.asset_id;
    if (!uploadUrl || !assetId) throw new StoriesApiError("The upload service did not return a complete signed upload grant.", 502);
    let response: Response;
    try { response = await fetch(uploadUrl, { method: "PUT", headers: grant.headers ?? asset.headers ?? { "Content-Type": file.type }, body: file }); }
    catch { await this.cancelAsset(assetId).catch(() => undefined); throw new StoriesApiError("The signed upload could not be reached. The asset was canceled where possible.", 0); }
    if (!response.ok) { await this.cancelAsset(assetId).catch(() => undefined); throw new StoriesApiError("The signed upload was rejected. The asset was canceled where possible.", response.status); }
    return this.completeAsset(assetId);
  }
}

export function storyArray(response?: StoryFeedResponse | StoryListResponse): Story[] {
  if (Array.isArray(response?.stories)) return response.stories;
  const feed = (response as StoryFeedResponse | undefined)?.feed;
  if (Array.isArray(feed)) return feed;
  const items = response?.items;
  return Array.isArray(items) ? items : [];
}
