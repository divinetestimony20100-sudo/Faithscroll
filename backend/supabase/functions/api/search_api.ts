import type { SupabaseClient, User } from "jsr:@supabase/supabase-js@2.45.4";

type AuthResult = { user: User; token: string; userClient: SupabaseClient };
type SearchType = "all" | "users" | "videos" | "audio" | "hashtags" | "topics";
type SearchApiDeps = {
  admin: SupabaseClient;
  authenticate: (req: Request) => Promise<AuthResult>;
  enforceRateLimit: (req: Request, bucket: string, limit: number, windowSeconds: number, subjectId?: string) => Promise<void>;
  reply: (req: Request, status: number, body: unknown, requestId: string) => Response;
  apiError: (status: number, code: string, message?: string) => Error;
};

type SearchResult =
  | { kind: "user"; username: string; display_name: string }
  | { kind: "video" | "audio"; post_id: string; title: string | null; caption_excerpt: string; author: { username: string; display_name: string } }
  | { kind: "hashtag" | "topic"; value: string };

const SEARCH_TYPES = new Set<SearchType>(["all", "users", "videos", "audio", "hashtags", "topics"]);
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TAG_RE = /^[\p{L}\p{N}][\p{L}\p{N}_ -]{1,39}$/u;

function fail(deps: SearchApiDeps, status: number, code: string): never {
  throw deps.apiError(status, code);
}

function parseType(value: unknown): SearchType | null {
  return typeof value === "string" && SEARCH_TYPES.has(value as SearchType) ? value as SearchType : null;
}

function parseQuery(value: unknown, deps: SearchApiDeps): string {
  if (typeof value !== "string") fail(deps, 400, "search_request_invalid");
  const query = value.normalize("NFKC").trim();
  if (query.length < 2 || query.length > 80 || /[\u0000-\u001f\u007f]/u.test(query)) {
    fail(deps, 400, "search_request_invalid");
  }
  return query.toLowerCase();
}

function safeText(value: unknown, maximum: number, allowEmpty = false): value is string {
  return typeof value === "string" && value.length <= maximum && (allowEmpty || value.trim().length > 0);
}

function sanitizeResult(value: unknown): SearchResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (item.kind === "user" && safeText(item.username, 20) && USERNAME_RE.test(item.username)
      && safeText(item.display_name, 60)) {
    return { kind: "user", username: item.username, display_name: item.display_name };
  }
  if ((item.kind === "video" || item.kind === "audio") && typeof item.post_id === "string" && UUID_RE.test(item.post_id)
      && (item.title === null || safeText(item.title, 160)) && safeText(item.caption_excerpt, 240, true)
      && item.author && typeof item.author === "object" && !Array.isArray(item.author)) {
    const author = item.author as Record<string, unknown>;
    if (!safeText(author.username, 20) || !USERNAME_RE.test(author.username) || !safeText(author.display_name, 60)) return null;
    return {
      kind: item.kind,
      post_id: item.post_id,
      title: item.title as string | null,
      caption_excerpt: item.caption_excerpt,
      author: { username: author.username, display_name: author.display_name },
    };
  }
  if ((item.kind === "hashtag" || item.kind === "topic") && safeText(item.value, 40) && TAG_RE.test(item.value)) {
    return { kind: item.kind, value: item.value };
  }
  return null;
}

async function readJsonBody(req: Request, deps: SearchApiDeps): Promise<unknown> {
  if (!req.body) fail(deps, 400, "search_request_invalid");
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > MAX_SEARCH_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      fail(deps, 413, "search_request_too_large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { fail(deps, 400, "search_request_invalid"); }
}

async function search(req: Request, requestId: string, deps: SearchApiDeps): Promise<Response> {
  // Raw terms are accepted only in a bounded JSON POST body. Never echo, persist, or log them.
  const url = new URL(req.url);
  if (url.search) fail(deps, 400, "search_query_body_required");
  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_SEARCH_BODY_BYTES) fail(deps, 413, "search_request_too_large");

  const { user } = await deps.authenticate(req);
  await deps.enforceRateLimit(req, "search", 30, 60, user.id);

  const { data: profile, error: profileError } = await deps.admin.from("profiles")
    .select("id,account_kind,status,deleted_at")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profile || profile.account_kind !== "test" || profile.status !== "active" || profile.deleted_at !== null) {
    fail(deps, 403, "test_account_only");
  }

  const { data: flag, error: flagError } = await deps.admin.from("feature_flags")
    .select("enabled")
    .eq("key", "search")
    .maybeSingle();
  if (flagError) throw flagError;
  if (flag?.enabled !== true) fail(deps, 404, "search_disabled");

  const body = await readJsonBody(req, deps) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) fail(deps, 400, "search_request_invalid");
  const query = parseQuery(body.query, deps);
  const type = parseType(body.type);
  if (!type) fail(deps, 400, "search_request_invalid");

  const { data, error } = await deps.admin.rpc("svc_search_v1", {
    p_viewer_id: user.id,
    p_query: query,
    p_type: type,
    p_limit: 10,
  });
  if (error) throw error;
  if (!data || typeof data !== "object" || Array.isArray(data)) fail(deps, 503, "search_unavailable");
  const rawResults = (data as Record<string, unknown>).results;
  if (!Array.isArray(rawResults) || rawResults.length > 60) fail(deps, 503, "search_unavailable");
  const results: SearchResult[] = [];
  for (const raw of rawResults) {
    const result = sanitizeResult(raw);
    if (!result) fail(deps, 503, "search_unavailable");
    results.push(result);
  }
  return deps.reply(req, 200, { results }, requestId);
}

export async function handleSearchApi(
  req: Request,
  path: string,
  method: string,
  requestId: string,
  deps: SearchApiDeps,
): Promise<Response | null> {
  if (path !== "/v1/search" || method !== "POST") return null;
  return search(req, requestId, deps);
}
const MAX_SEARCH_BODY_BYTES = 4096;
