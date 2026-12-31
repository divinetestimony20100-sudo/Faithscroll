import type { PlaylistCoverOption, PlaylistDetail, PlaylistItem, PlaylistPrivacy, PlaylistSummary, PlaylistVideoOption } from "../../../shared/playlist_contract";

type Options = { apiBase: string; publishableKey: string; accessToken: string; fetcher?: typeof fetch };

export class PlaylistApiError extends Error {
  constructor(readonly status: number, readonly code: string | null) {
    super(code ?? (status === 0 ? "playlist_service_unavailable" : "playlist_request_failed"));
    this.name = "PlaylistApiError";
  }
}

export function createMobilePlaylistClient(options: Options) {
  const fetcher = options.fetcher ?? fetch;
  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetcher(`${options.apiBase}${path}`, {
        ...init,
        redirect: "error",
        headers: {
          apikey: options.publishableKey,
          Authorization: `Bearer ${options.accessToken}`,
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...init.headers,
        },
      });
    } catch { throw new PlaylistApiError(0, null); }
    const body = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (!response.ok) {
      const payloadError = body?.error as Record<string, unknown> | undefined;
      throw new PlaylistApiError(response.status, typeof payloadError?.code === "string" ? payloadError.code : null);
    }
    if (!body || typeof body !== "object") throw new PlaylistApiError(502, "invalid_playlist_response");
    return body as T;
  }
  return {
    config: () => request<{ flags?: Record<string, boolean> }>("/v1/config"),
    mine: () => request<{ playlists: PlaylistSummary[] }>("/v1/playlists/mine"),
    eligibleVideos: () => request<{ videos: PlaylistVideoOption[] }>("/v1/playlists/eligible-videos"),
    covers: () => request<{ covers: PlaylistCoverOption[] }>("/v1/playlists/covers"),
    detail: (id: string) => request<{ playlist: PlaylistDetail }>(`/v1/playlists/${encodeURIComponent(id)}`),
    create: (input: { title: string; description: string; privacy: PlaylistPrivacy }) =>
      request<{ playlist: PlaylistDetail }>("/v1/playlists", { method: "POST", body: JSON.stringify(input) }),
    update: (id: string, input: { title?: string; description?: string; privacy?: PlaylistPrivacy; cover_asset_id?: string | null }) =>
      request<{ playlist: PlaylistDetail }>(`/v1/playlists/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) }),
    remove: (id: string) => request<{ deleted: boolean }>(`/v1/playlists/${encodeURIComponent(id)}`, { method: "DELETE" }),
    addVideo: (id: string, postId: string) => request<{ item: Pick<PlaylistItem, "id" | "post_id" | "position" | "available"> }>(`/v1/playlists/${encodeURIComponent(id)}/items`, { method: "POST", body: JSON.stringify({ post_id: postId }) }),
    removeItem: (id: string, itemId: string) => request<{ removed: boolean }>(`/v1/playlists/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}`, { method: "DELETE" }),
    reorder: (id: string, itemIds: string[]) => request<{ item_ids: string[] }>(`/v1/playlists/${encodeURIComponent(id)}/order`, { method: "PUT", body: JSON.stringify({ item_ids: itemIds }) }),
    byUsername: (username: string) => request<{ playlists: PlaylistSummary[] }>(`/v1/playlists/profile/${encodeURIComponent(username)}`),
  };
}

export function playlistErrorMessage(cause: unknown, fallback: string): string {
  if (!(cause instanceof PlaylistApiError)) return fallback;
  if (cause.status === 0) return "The playlist service could not be reached. No change was assumed.";
  if (cause.status === 401) return "Your session is no longer authorized. Sign in again before changing playlists.";
  if (cause.status === 403 || cause.code === "test_account_only") return "Playlists are limited to active staging test accounts.";
  if (cause.status === 404) return "That playlist or video is unavailable under the current privacy rules.";
  if (cause.status === 409) return "The playlist changed or already contains that video. Refresh and try again.";
  return fallback;
}
