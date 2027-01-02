export type SearchType = "all" | "users" | "videos" | "audio" | "hashtags" | "topics";

export type SearchResult =
  | { kind: "user"; username: string; display_name: string }
  | {
      kind: "video" | "audio";
      post_id: string;
      title: string | null;
      caption_excerpt: string;
      author: { username: string; display_name: string };
    }
  | { kind: "hashtag" | "topic"; value: string };

export class SearchRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "SearchRequestError";
  }
}

type SearchRequest = {
  apiBase: string;
  publishableKey: string;
  accessToken: string;
  query: string;
  type: SearchType;
  signal?: AbortSignal;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseResult(value: unknown): SearchResult | null {
  if (!isRecord(value)) return null;
  if (value.kind === "user" && typeof value.username === "string" && typeof value.display_name === "string") {
    return { kind: "user", username: value.username, display_name: value.display_name };
  }
  if ((value.kind === "video" || value.kind === "audio") &&
      typeof value.post_id === "string" &&
      (typeof value.title === "string" || value.title === null) &&
      typeof value.caption_excerpt === "string" &&
      isRecord(value.author) &&
      typeof value.author.username === "string" &&
      typeof value.author.display_name === "string") {
    return {
      kind: value.kind,
      post_id: value.post_id,
      title: value.title,
      caption_excerpt: value.caption_excerpt,
      author: { username: value.author.username, display_name: value.author.display_name },
    };
  }
  if ((value.kind === "hashtag" || value.kind === "topic") && typeof value.value === "string") {
    return { kind: value.kind, value: value.value };
  }
  return null;
}

export async function searchMobile(request: SearchRequest): Promise<{ results: SearchResult[] }> {
  let response: Response;
  try {
    response = await fetch(`${request.apiBase}/v1/search`, {
      method: "POST",
      headers: {
        apikey: request.publishableKey,
        Authorization: `Bearer ${request.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ query: request.query, type: request.type }),
      signal: request.signal,
    });
  } catch {
    throw new SearchRequestError(0, "Search service unavailable.");
  }

  if (!response.ok) throw new SearchRequestError(response.status, "Search request was not accepted.");

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new SearchRequestError(0, "Search response was invalid.");
  }
  if (!isRecord(payload) || !Array.isArray(payload.results)) {
    throw new SearchRequestError(0, "Search response was invalid.");
  }

  const results: SearchResult[] = [];
  for (const item of payload.results) {
    const result = parseResult(item);
    if (!result) throw new SearchRequestError(0, "Search response was invalid.");
    results.push(result);
  }
  return { results };
}
