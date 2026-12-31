import { feedRequestPath, type FeedKind } from "../../../shared/feed_contract";

export type FeedMedia = {
  id: string;
  kind: "image" | "video" | "audio";
  role: string;
  order: number;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  url: string;
};

export type FeedPost = {
  id: string;
  format: "video" | "image" | "carousel" | "audio";
  title: string | null;
  caption: string;
  alt_text: string | null;
  published_at: string;
  author: { username: string; display_name: string };
  media: FeedMedia[];
};

export type FeedPage = { posts: FeedPost[]; next_cursor: string | null };

export class FeedRequestError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(status: number, code: string | null) {
    super(status === 0 ? "feed_unavailable" : code ?? "feed_request_failed");
    this.name = "FeedRequestError";
    this.status = status;
    this.code = code;
  }
}

export async function getMobileFeedPage(options: {
  apiBase: string;
  publishableKey: string;
  accessToken: string;
  feed: FeedKind;
  cursor?: string | null;
  fetcher?: typeof fetch;
}): Promise<FeedPage> {
  const fetcher = options.fetcher ?? fetch;
  let response: Response;
  try {
    response = await fetcher(`${options.apiBase}${feedRequestPath(options.feed, options.cursor ?? null)}`, {
      headers: {
        apikey: options.publishableKey,
        Authorization: `Bearer ${options.accessToken}`,
      },
    });
  } catch {
    throw new FeedRequestError(0, null);
  }
  const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok) {
    const error = payload?.error as Record<string, unknown> | undefined;
    throw new FeedRequestError(response.status, typeof error?.code === "string" ? error.code : null);
  }
  if (!payload || !Array.isArray(payload.posts) || !(payload.next_cursor === null || typeof payload.next_cursor === "string")) {
    throw new FeedRequestError(502, "invalid_feed_response");
  }
  return payload as unknown as FeedPage;
}
