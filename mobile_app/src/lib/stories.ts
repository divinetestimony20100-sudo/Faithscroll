export type StoryAudience = "public" | "followers" | "friends";
export type StorySlideType = "text" | "image" | "video" | "audio";
export type StoryStatus = "draft" | "uploading" | "pending_review" | "active" | "rejected" | "expired" | "removed";
export type StorySticker = { emoji: string; x: number; y: number; rotation: number };
export type StorySlide = {
  id: string; type: StorySlideType; text_content?: string | null; background?: string | null;
  stickers: StorySticker[]; scripture_reference?: string | null; asset?: { id: string; status: string; mime_type?: string; url?: string } | null;
};
export type Story = {
  id: string; status: StoryStatus; moderation_status?: string; audience?: StoryAudience; is_official?: boolean;
  created_at?: string; expires_at?: string | null; author?: { username?: string; display_name?: string };
  slides: StorySlide[];
};
export type StoryHighlight = { id: string; title: string; items: Array<{ story_id: string; story?: Story; order?: number }> };
export type LocalStorySource = { localKey: string; slideId?: string; uri: string; name: string; mimeType: string; sizeBytes: number };

/** Contract consumed by the native player: only server-signed, ready media is playable. */
export function storyPlaybackSource(slide: StorySlide): { kind: "image" | "video" | "audio"; uri: string } | null {
  if (slide.type === "text" || !slide.asset || slide.asset.status !== "ready" || !slide.asset.url) return null;
  return { kind: slide.type, uri: slide.asset.url };
}

export const MAX_STORY_MEDIA_BYTES = 50 * 1024 * 1024;
export const MAX_STORY_SLIDES = 10;
export const MAX_STICKERS_PER_SLIDE = 12;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Normalize editable JSON to a small, safe, bounded sticker list. Coordinates use 0..1. */
export function normalizeStoryStickers(input: unknown): StorySticker[] {
  if (!Array.isArray(input)) return [];
  return input.slice(0, MAX_STICKERS_PER_SLIDE).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const sticker = item as Record<string, unknown>;
    if (typeof sticker.emoji !== "string") return [];
    const emoji = sticker.emoji.trim().slice(0, 16);
    if (!emoji || !Number.isFinite(sticker.x) || !Number.isFinite(sticker.y) || !Number.isFinite(sticker.rotation)) return [];
    return [{ emoji, x: clamp(sticker.x as number, 0, 1), y: clamp(sticker.y as number, 0, 1), rotation: clamp(sticker.rotation as number, -180, 180) }];
  });
}
export function validateStoryStickersJson(source: string): { stickers: StorySticker[]; error?: string } {
  try {
    const parsed: unknown = JSON.parse(source);
    if (!Array.isArray(parsed)) return { stickers: [], error: "Stickers must be a JSON array." };
    const stickers = normalizeStoryStickers(parsed);
    if (parsed.length && !stickers.length) return { stickers, error: "No valid stickers found. Each item needs emoji and numeric x, y, rotation." };
    return { stickers };
  } catch { return { stickers: [], error: "Sticker JSON is invalid." }; }
}

export class StoryApiError extends Error {
  constructor(readonly status: number, readonly code: string | null) {
    super(code ?? (status === 0 ? "stories_service_unavailable" : "stories_request_failed"));
    this.name = "StoryApiError";
  }
}
type ClientOptions = { apiBase: string; publishableKey: string; accessToken: string; fetcher?: typeof fetch };
export function createMobileStoriesClient(options: ClientOptions) {
  const fetcher = options.fetcher ?? fetch;
  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetcher(`${options.apiBase}${path}`, { ...init, headers: {
        apikey: options.publishableKey, Authorization: `Bearer ${options.accessToken}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers,
      } });
    } catch { throw new StoryApiError(0, null); }
    const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (!response.ok) {
      const error = payload?.error as Record<string, unknown> | undefined;
      throw new StoryApiError(response.status, typeof error?.code === "string" ? error.code : null);
    }
    if (!payload || typeof payload !== "object") throw new StoryApiError(502, "invalid_stories_response");
    return payload as T;
  }
  const json = (method: string, value: unknown): RequestInit => ({ method, body: JSON.stringify(value) });
  return {
    feed: () => request<{ stories: Story[] }>("/v1/stories/feed"),
    mine: () => request<{ stories: Story[] }>("/v1/stories/mine"),
    create: (audience: StoryAudience, idempotency_key: string) => request<{ story: Story }>("/v1/stories", json("POST", { audience, idempotency_key })),
    update: (id: string, value: { audience: StoryAudience }) => request<{ story: Story }>(`/v1/stories/${encodeURIComponent(id)}`, json("PATCH", value)),
    createSlide: (storyId: string, slide: Omit<StorySlide, "id" | "asset">) => request<{ slide: StorySlide }>(`/v1/stories/${encodeURIComponent(storyId)}/slides`, json("POST", slide)),
    updateSlide: (storyId: string, slideId: string, slide: Partial<Omit<StorySlide, "id" | "asset">>) => request<{ slide: StorySlide }>(`/v1/stories/${encodeURIComponent(storyId)}/slides/${encodeURIComponent(slideId)}`, json("PATCH", slide)),
    deleteSlide: (storyId: string, slideId: string) => request<{ deleted: boolean }>(`/v1/stories/${encodeURIComponent(storyId)}/slides/${encodeURIComponent(slideId)}`, { method: "DELETE" }),
    createUpload: (slideId: string, mime_type: string, size_bytes: number) => request<{ asset_id: string; signed_url: string; expires_at?: string }>(`/v1/stories/slides/${encodeURIComponent(slideId)}/uploads`, json("POST", { mime_type, size_bytes })),
    complete: (assetId: string) => request<{ asset_id: string; status: string }>(`/v1/stories/assets/${encodeURIComponent(assetId)}/complete`, json("POST", {})),
    retry: (assetId: string) => request<{ asset_id: string; signed_url: string; expires_at?: string }>(`/v1/stories/assets/${encodeURIComponent(assetId)}/retry`, json("POST", {})),
    cancel: (assetId: string) => request<{ asset_id: string; status: string }>(`/v1/stories/assets/${encodeURIComponent(assetId)}/cancel`, json("POST", {})),
    submit: (id: string) => request<{ story: Story; status?: string; message?: string }>(`/v1/stories/${encodeURIComponent(id)}/submit`, json("POST", {})),
    highlightsMine: () => request<{ highlights: StoryHighlight[] }>("/v1/stories/highlights/mine"),
    createHighlight: (title: string) => request<{ highlight: StoryHighlight }>("/v1/stories/highlights", json("POST", { title })),
    updateHighlight: (id: string, title: string) => request<{ highlight: StoryHighlight }>(`/v1/stories/highlights/${encodeURIComponent(id)}`, json("PATCH", { title })),
    addHighlightItem: (id: string, story_id: string) => request<{ highlight: StoryHighlight }>(`/v1/stories/highlights/${encodeURIComponent(id)}/items`, json("POST", { story_id })),
    removeHighlightItem: (id: string, storyId: string) => request<{ highlight: StoryHighlight }>(`/v1/stories/highlights/${encodeURIComponent(id)}/items/${encodeURIComponent(storyId)}`, { method: "DELETE" }),
    reorderHighlight: (id: string, story_ids: string[]) => request<{ highlight: StoryHighlight }>(`/v1/stories/highlights/${encodeURIComponent(id)}/reorder`, json("PATCH", { story_ids })),
    reorderHighlights: (highlight_ids: string[]) => request<{ highlight_ids: string[] }>("/v1/stories/highlights/reorder", json("PATCH", { highlight_ids })),
    highlightsFor: (username: string) => request<{ highlights: StoryHighlight[] }>(`/v1/stories/highlights/${encodeURIComponent(username)}`),
    ownerList: () => request<{ stories: Story[] }>("/v1/owner/stories"),
    ownerCreate: (audience: StoryAudience, idempotency_key: string) => request<{ story: Story }>("/v1/owner/stories", json("POST", { audience, idempotency_key })),
    ownerSubmit: (id: string) => request<{ story: Story }>(`/v1/owner/stories/${encodeURIComponent(id)}/submit`, json("POST", {})),
    ownerReview: (id: string, decision: "approved" | "rejected") => request<{ story: Story }>(`/v1/owner/stories/${encodeURIComponent(id)}/review`, json("POST", { decision })),
  };
}
export function createStoryIdempotencyKey(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (token) => {
    const value = Math.floor(Math.random() * 16);
    return (token === "x" ? value : (value & 3) | 8).toString(16);
  });
}
