import type { SupabaseClient, User } from "jsr:@supabase/supabase-js@2.45.4";
import {
  canViewPublishedPost,
  checkFileSignature,
  isHomeFeedCandidate,
  MAX_CAROUSEL_IMAGES,
  MAX_MEDIA_BYTES,
  parseDraftInput,
  SIGNED_READ_SECONDS,
  SIGNED_UPLOAD_SECONDS,
  validateMediaDescriptor,
  validateMediaSet,
} from "./content_policy.ts";

type AuthResult = { user: User; token: string; userClient: SupabaseClient };
type ContentApiDeps = {
  admin: SupabaseClient;
  authenticate: (req: Request) => Promise<AuthResult>;
  requireOwnerAal2: (user: User, token: string) => Promise<void>;
  reply: (req: Request, status: number, body: unknown, requestId: string) => Response;
  apiError: (status: number, code: string, message?: string) => Error;
};
type TestProfile = { id: string; account_kind: string; status: string };
type PostRow = {
  id: string; author_id: string; format: "video" | "image" | "carousel" | "audio"; title: string | null;
  caption: string; alt_text: string | null; topics: string[]; audience: "public" | "friends" | "only_me"; status: string;
  moderation_status: string; is_official: boolean;
};
type MediaRow = {
  id: string; post_id: string; owner_id: string; media_kind: "image" | "video" | "audio"; role: string;
  display_order: number; storage_path: string; expected_mime_type: string; expected_size_bytes: number;
  status: string; upload_expires_at: string; width: number | null; height: number | null; duration_seconds: number | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
  "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm",
  "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/wav": "wav",
};

function fail(deps: ContentApiDeps, status: number, code: string, message?: string): never {
  throw deps.apiError(status, code, message);
}
function validId(value: string | undefined): value is string { return Boolean(value && UUID_RE.test(value)); }
async function readJson(req: Request, deps: ContentApiDeps): Promise<Record<string, unknown>> {
  const value = await req.json().catch(() => null);
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(deps, 400, "invalid_request");
  return value as Record<string, unknown>;
}
async function requireTestProfile(user: User, deps: ContentApiDeps): Promise<TestProfile> {
  const { data, error } = await deps.admin.from("profiles").select("id,account_kind,status").eq("id", user.id).maybeSingle();
  if (error) throw error;
  if (!data || data.account_kind !== "test" || data.status !== "active") fail(deps, 403, "test_account_only");
  return data as TestProfile;
}
async function getPost(postId: string, deps: ContentApiDeps): Promise<PostRow> {
  const { data, error } = await deps.admin.from("content_posts").select("id,author_id,format,title,caption,alt_text,topics,audience,status,moderation_status,is_official").eq("id", postId).maybeSingle();
  if (error) throw error;
  if (!data) fail(deps, 404, "content_not_found");
  return data as PostRow;
}
async function getAssets(postId: string, deps: ContentApiDeps): Promise<MediaRow[]> {
  const { data, error } = await deps.admin.from("post_media_assets")
    .select("id,post_id,owner_id,media_kind,role,display_order,storage_path,expected_mime_type,expected_size_bytes,status,upload_expires_at,width,height,duration_seconds")
    .eq("post_id", postId).order("display_order", { ascending: true }).limit(MAX_CAROUSEL_IMAGES + 2);
  if (error) throw error;
  return (data ?? []) as MediaRow[];
}
async function audit(action: string, actorId: string, target: string, requestId: string, deps: ContentApiDeps) {
  const { error } = await deps.admin.from("audit_logs").insert({
    actor_id: actorId, actor_kind: "owner", action, target, details: {}, request_id: requestId,
  });
  if (error) throw error;
}
function hasBoundStoragePath(asset: Pick<MediaRow, "id" | "post_id" | "owner_id" | "storage_path" | "expected_mime_type">): boolean {
  const extension = EXT_BY_MIME[asset.expected_mime_type];
  return Boolean(extension && validId(asset.id) && validId(asset.post_id) && validId(asset.owner_id)
    && new RegExp(`^staging/${asset.owner_id}/${asset.post_id}/${asset.id}(?:-[0-9a-f-]{36})?\\.${extension}$`, "i").test(asset.storage_path));
}
async function signedReadUrl(asset: MediaRow, deps: ContentApiDeps): Promise<string> {
  if (!hasBoundStoragePath(asset)) fail(deps, 409, "media_storage_binding_invalid");
  const { data, error } = await deps.admin.storage.from("media").createSignedUrl(asset.storage_path, SIGNED_READ_SECONDS);
  if (error || !data?.signedUrl) fail(deps, 503, "media_unavailable");
  return data.signedUrl;
}
function mediaKindFor(format: PostRow["format"], role: string): MediaRow["media_kind"] {
  if (role === "artwork" || role === "poster" || format === "image" || format === "carousel") return "image";
  return format === "video" ? "video" : "audio";
}
function countValidMediaSet(post: PostRow, assets: MediaRow[], deps: ContentApiDeps) {
  const issue = validateMediaSet(post.format, assets.map((asset) => ({ role: asset.role, media_kind: asset.media_kind, status: asset.status })));
  if (issue === "media_processing") return false;
  if (issue) fail(deps, 400, issue);
  return true;
}

async function createDraft(req: Request, requestId: string, deps: ContentApiDeps, official = false): Promise<Response> {
  const { user, token } = await deps.authenticate(req);
  if (official) await deps.requireOwnerAal2(user, token);
  else await requireTestProfile(user, deps);
  const body = await readJson(req, deps);
  const input = parseDraftInput(body);
  if (!input) fail(deps, 400, "invalid_content");
  if (official && input.audience !== "public") fail(deps, 400, "official_audience_must_be_public");
  const keyValue = body.idempotency_key;
  const key = typeof keyValue === "string" && validId(keyValue) ? keyValue : null;
  if (!key) fail(deps, 400, "idempotency_key_required");
  const { data: existing, error: existingError } = await deps.admin.from("content_posts")
    .select("id,author_id,format,title,caption,alt_text,topics,audience,status,moderation_status,is_official")
    .eq("author_id", user.id).eq("idempotency_key", key).maybeSingle();
  if (existingError) throw existingError;
  if (existing) return deps.reply(req, 200, { post: existing, reused: true }, requestId);
  const { data, error } = await deps.admin.from("content_posts").insert({
    author_id: user.id, format: input.format, title: input.title, caption: input.caption, alt_text: input.altText,
    topics: input.topics, audience: input.audience, idempotency_key: key, is_official: official,
  }).select("id,author_id,format,title,caption,alt_text,topics,audience,status,moderation_status,is_official,created_at").single();
  if (error) throw error;
  return deps.reply(req, 201, { post: data, reused: false }, requestId);
}

async function updateDraft(req: Request, postId: string, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user, token } = await deps.authenticate(req);
  const post = await getPost(postId, deps);
  if (post.author_id !== user.id) fail(deps, 404, "content_not_found");
  if (post.is_official) await deps.requireOwnerAal2(user, token);
  else await requireTestProfile(user, deps);
  if (post.is_official || !["draft", "uploading", "processing", "failed"].includes(post.status) || post.moderation_status === "rejected") {
    fail(deps, 409, "content_not_editable");
  }
  const body = await readJson(req, deps);
  const input = parseDraftInput(body);
  if (!input) fail(deps, 400, "invalid_content");
  const topics = body.topics === undefined ? (Array.isArray(post.topics) ? post.topics : []) : input.topics;
  if (input.format !== post.format) fail(deps, 409, "draft_format_immutable");
  if (input.audience !== "public") fail(deps, 409, "relationship_privacy_not_active");
  const { data, error } = await deps.admin.from("content_posts").update({
    title: input.title, caption: input.caption, alt_text: input.altText, topics, audience: input.audience,
  }).eq("id", post.id).eq("author_id", user.id)
    .in("status", ["draft", "uploading", "processing", "failed"]).neq("moderation_status", "rejected")
    .select("id,author_id,format,title,caption,alt_text,topics,audience,status,moderation_status,is_official,updated_at").maybeSingle();
  if (error) throw error;
  if (!data) fail(deps, 409, "content_edit_conflict");
  return deps.reply(req, 200, { post: data }, requestId);
}

function encodeCreatorCursor(updatedAt: string, id: string): string {
  return btoa(JSON.stringify({ v: 1, updated_at: updatedAt, id })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decodeCreatorCursor(value: string, deps: ContentApiDeps): { updatedAt: string; id: string } {
  try {
    if (!/^[A-Za-z0-9_-]{1,512}$/.test(value)) fail(deps, 400, "invalid_cursor");
    const payload = JSON.parse(atob(value.replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;
    const updatedAt = payload.updated_at;
    const id = payload.id;
    if (payload.v !== 1 || typeof updatedAt !== "string" || !/^[0-9T:.+Z-]+$/i.test(updatedAt) || !Number.isFinite(Date.parse(updatedAt)) || typeof id !== "string" || !validId(id)) {
      fail(deps, 400, "invalid_cursor");
    }
    return { updatedAt, id };
  } catch (error) {
    if ((error as { status?: number })?.status === 400) throw error;
    fail(deps, 400, "invalid_cursor");
  }
}

async function listMine(req: Request, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user } = await deps.authenticate(req);
  await requireTestProfile(user, deps);
  const rawCursor = new URL(req.url).searchParams.get("cursor");
  const cursor = rawCursor === null ? null : decodeCreatorCursor(rawCursor, deps);
  let query = deps.admin.from("content_posts")
    .select("id,format,title,caption,alt_text,topics,audience,status,moderation_status,is_official,created_at,updated_at,post_media_assets(id,media_kind,role,display_order,status,width,height,duration_seconds,expected_mime_type,expected_size_bytes,upload_expires_at)")
    .eq("author_id", user.id).eq("is_official", false);
  if (cursor) query = query.or(`updated_at.lt.${cursor.updatedAt},and(updated_at.eq.${cursor.updatedAt},id.lt.${cursor.id})`);
  const { data, error } = await query.order("updated_at", { ascending: false }).order("id", { ascending: false }).limit(26);
  if (error) throw error;
  const rows = data ?? [];
  const posts = rows.slice(0, 25);
  const last = posts.at(-1) as { updated_at?: string; id?: string } | undefined;
  const nextCursor = rows.length > 25 && last?.updated_at && last.id ? encodeCreatorCursor(last.updated_at, last.id) : null;
  return deps.reply(req, 200, { posts, next_cursor: nextCursor }, requestId);
}

async function deleteDraft(req: Request, postId: string, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user } = await deps.authenticate(req);
  if (!validId(postId)) fail(deps, 400, "invalid_content_id");
  const post = await getPost(postId, deps);
  if (post.author_id !== user.id) fail(deps, 404, "content_not_found");
  if (post.is_official) fail(deps, 409, "official_content_not_deletable");
  await requireTestProfile(user, deps);
  if (post.moderation_status === "rejected" || !["draft", "uploading", "failed", "removed"].includes(post.status)) {
    fail(deps, 409, "content_not_deletable");
  }

  const assets = await getAssets(post.id, deps);
  if (post.status === "uploading" && assets.length === 0) fail(deps, 409, "content_not_deletable");
  for (const asset of assets) {
    if (asset.owner_id !== user.id || asset.post_id !== post.id || !hasBoundStoragePath(asset)) {
      fail(deps, 409, "media_storage_binding_invalid");
    }
  }

  if (post.status !== "removed") {
    const { data: tombstone, error } = await deps.admin.from("content_posts").update({ status: "removed" })
      .eq("id", post.id).eq("author_id", user.id).eq("is_official", false).eq("status", post.status)
      .neq("moderation_status", "rejected").select("id").maybeSingle();
    if (error) throw error;
    if (!tombstone) fail(deps, 409, "content_delete_conflict");
  }

  const activeUploadExpiries = assets.map((asset) => Date.parse(asset.upload_expires_at)).filter((value) => Number.isFinite(value) && value > Date.now());
  if (activeUploadExpiries.length) {
    return deps.reply(req, 202, {
      status: "removed", cleanup: "waiting_for_upload_expiry",
      retry_after: new Date(Math.max(...activeUploadExpiries)).toISOString(),
    }, requestId);
  }

  const paths = [...new Set(assets.map((asset) => asset.storage_path))];
  if (paths.length) {
    const { error } = await deps.admin.storage.from("media").remove(paths);
    if (error) fail(deps, 503, "private_media_cleanup_failed");
  }
  if (assets.length) {
    const { error } = await deps.admin.from("post_media_assets").update({ status: "removed", actual_mime_type: null, actual_size_bytes: null, signature_verified: false, width: null, height: null, duration_seconds: null })
      .eq("post_id", post.id).eq("owner_id", user.id).in("id", assets.map((asset) => asset.id));
    if (error) fail(deps, 503, "private_media_cleanup_failed");
  }
  return deps.reply(req, 200, { status: "removed", cleanup: "complete", object_count: paths.length }, requestId);
}

async function homeFeed(req: Request, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user } = await deps.authenticate(req);
  await requireTestProfile(user, deps);
  const url = new URL(req.url);
  let query = deps.admin.from("content_posts")
    .select("id,author_id,format,title,caption,alt_text,audience,status,moderation_status,published_at,created_at,author:profiles!content_posts_author_id_fkey!inner(username,display_name,account_kind,status),media:post_media_assets!post_media_assets_post_id_owner_id_fkey(id,post_id,owner_id,expected_mime_type,media_kind,role,display_order,status,width,height,duration_seconds,storage_path)")
    .eq("status", "published").eq("audience", "public").eq("moderation_status", "approved")
    .eq("author.account_kind", "test").eq("author.status", "active")
    .order("published_at", { ascending: false }).order("id", { ascending: false }).limit(21);
  const cursor = url.searchParams.get("cursor");
  if (cursor) {
    let decoded = "";
    try { decoded = atob(cursor.replace(/-/g, "+").replace(/_/g, "/")); } catch { fail(deps, 400, "invalid_cursor"); }
    const split = decoded.lastIndexOf("|");
    const beforeAt = decoded.slice(0, split);
    const beforeId = decoded.slice(split + 1);
    if (split < 0 || Number.isNaN(Date.parse(beforeAt)) || !validId(beforeId)) fail(deps, 400, "invalid_cursor");
    query = query.or(`published_at.lt.${new Date(beforeAt).toISOString()},and(published_at.eq.${new Date(beforeAt).toISOString()},id.lt.${beforeId})`);
  }
  const { data, error } = await query;
  if (error) throw error;
  type FeedAuthor = { username: string; display_name: string; account_kind: string; status: string };
  type FeedRow = Record<string, unknown> & { author: FeedAuthor | FeedAuthor[] | null; media: MediaRow[] | null };
  const rows = (data ?? []) as unknown as FeedRow[];
  const candidates = rows.flatMap((row) => {
    const author = Array.isArray(row.author) ? row.author[0] : row.author;
    if (!author) return [];
    const post: FeedRow & { author: FeedAuthor } = { ...row, author };
    return isHomeFeedCandidate({
      post_status: String(post.status), audience: post.audience as "public", moderation_status: String(post.moderation_status),
      author_id: String(post.author_id), author_kind: author.account_kind, author_status: author.status,
    }) ? [post] : [];
  });
  // Relationship/privacy decisions are made by the database predicate and applied
  // before post data or any private-media URL is returned to the client.
  const visibility = new Map<string, boolean>();
  const visibleCandidates: typeof candidates = [];
  for (const post of candidates) {
    const authorId = String(post.author_id);
    let canView = visibility.get(authorId);
    if (canView === undefined) {
      const { data, error } = await deps.admin.rpc("svc_can_view_feed_author", {
        p_viewer_id: user.id, p_author_id: authorId,
      });
      if (error) throw error;
      canView = data === true;
      visibility.set(authorId, canView);
    }
    if (canView) visibleCandidates.push(post);
  }
  const page = visibleCandidates.slice(0, 20);
  const posts = await Promise.all(page.map(async (post) => {
    const assets = (post.media ?? []).filter((asset) => asset.status === "ready").sort((a, b) => a.display_order - b.display_order);
    const media = await Promise.all(assets.map(async (asset) => ({
      ...(asset.owner_id !== String(post.author_id) || asset.post_id !== String(post.id)
        ? fail(deps, 409, "media_storage_binding_invalid") : {}),
      id: asset.id, kind: asset.media_kind, role: asset.role, order: asset.display_order, mime_type: asset.expected_mime_type,
      width: asset.width, height: asset.height, duration_seconds: asset.duration_seconds,
      url: await signedReadUrl(asset, deps),
    })));
    return {
      id: post.id, format: post.format, title: post.title, caption: post.caption, alt_text: post.alt_text,
      published_at: post.published_at, author: { username: post.author.username, display_name: post.author.display_name }, media,
    };
  }));
  const cursorRow = visibleCandidates.length > 20 ? page.at(-1) : rows.length > 20 ? rows.at(-1) : null;
  const nextCursor = cursorRow ? btoa(`${String(cursorRow.published_at)}|${String(cursorRow.id)}`).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : null;
  return deps.reply(req, 200, { posts, next_cursor: nextCursor }, requestId);
}

type RelationshipFeedRow = {
  id: string; author_id: string; format: PostRow["format"]; title: string | null; caption: string; alt_text: string | null;
  audience: "public" | "friends" | "only_me"; published_at: string; created_at: string;
  status: string; moderation_status: string;
  author: { username: string; display_name: string; account_kind: string; status: string } | Array<{ username: string; display_name: string; account_kind: string; status: string }> | null;
  media: MediaRow[] | null;
};
type NormalizedRelationshipFeedRow = {
  id: string; author_id: string; format: PostRow["format"]; title: string | null; caption: string; alt_text: string | null;
  audience: "public" | "friends" | "only_me"; published_at: string; created_at: string;
  status: string; moderation_status: string;
  author: { username: string; display_name: string; account_kind: string; status: string };
  media: MediaRow[] | null;
};

async function relationshipIds(
  deps: ContentApiDeps, ownerColumn: "follower_id" | "followed_id", targetColumn: "followed_id" | "follower_id", userId: string,
): Promise<string[]> {
  const ids: string[] = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await deps.admin.from("follows").select(targetColumn)
      .eq(ownerColumn, userId).order(targetColumn, { ascending: true }).range(offset, offset + pageSize - 1);
    if (error) throw error;
    const rows = (data ?? []) as Array<Record<string, unknown>>;
    for (const row of rows) {
      const id = row[targetColumn];
      if (typeof id === "string" && validId(id)) ids.push(id);
    }
    if (rows.length < pageSize) return [...new Set(ids)];
  }
}

function decodeRelationshipFeedCursor(cursor: string | null, deps: ContentApiDeps): { publishedAt: string; id: string } | null {
  if (!cursor) return null;
  let decoded = "";
  try { decoded = atob(cursor.replace(/-/g, "+").replace(/_/g, "/")); } catch { fail(deps, 400, "invalid_cursor"); }
  const split = decoded.lastIndexOf("|");
  const rawPublishedAt = decoded.slice(0, split);
  const id = decoded.slice(split + 1);
  const timestamp = Date.parse(rawPublishedAt);
  if (split < 0 || Number.isNaN(timestamp) || !validId(id)) fail(deps, 400, "invalid_cursor");
  return { publishedAt: new Date(timestamp).toISOString(), id };
}

async function relationshipFeedRows(
  deps: ContentApiDeps, authorIds: string[], audiences: Array<"public" | "friends">,
  cursor: { publishedAt: string; id: string } | null,
): Promise<RelationshipFeedRow[]> {
  if (!authorIds.length) return [];
  let query = deps.admin.from("content_posts")
    .select("id,author_id,format,title,caption,alt_text,audience,status,moderation_status,published_at,created_at,author:profiles!content_posts_author_id_fkey!inner(username,display_name,account_kind,status),media:post_media_assets!post_media_assets_post_id_owner_id_fkey(id,post_id,owner_id,expected_mime_type,media_kind,role,display_order,status,width,height,duration_seconds,storage_path)")
    .in("author_id", authorIds).in("audience", audiences)
    .eq("status", "published").eq("moderation_status", "approved")
    .eq("author.account_kind", "test").eq("author.status", "active")
    .order("published_at", { ascending: false }).order("id", { ascending: false }).limit(21);
  if (cursor) query = query.or(`published_at.lt.${cursor.publishedAt},and(published_at.eq.${cursor.publishedAt},id.lt.${cursor.id})`);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as unknown as RelationshipFeedRow[];
}

async function relationshipFeedRowsForAuthors(
  deps: ContentApiDeps, authorIds: string[], audiences: Array<"public" | "friends">,
  cursor: { publishedAt: string; id: string } | null,
): Promise<RelationshipFeedRow[]> {
  const rows: RelationshipFeedRow[] = [];
  // Keep PostgREST URL filters bounded for viewers with large follow graphs.
  for (let offset = 0; offset < authorIds.length; offset += 100) {
    rows.push(...await relationshipFeedRows(deps, authorIds.slice(offset, offset + 100), audiences, cursor));
  }
  return rows;
}

async function relationshipFeed(req: Request, requestId: string, deps: ContentApiDeps, mode: "following" | "friends"): Promise<Response> {
  const { user } = await deps.authenticate(req);
  await requireTestProfile(user, deps);
  const url = new URL(req.url);
  const cursor = decodeRelationshipFeedCursor(url.searchParams.get("cursor"), deps);
  const [followingIds, followerIds] = await Promise.all([
    relationshipIds(deps, "follower_id", "followed_id", user.id),
    relationshipIds(deps, "followed_id", "follower_id", user.id),
  ]);
  const followerSet = new Set(followerIds);
  const mutualIds = followingIds.filter((id) => followerSet.has(id));
  const authorIds = mode === "friends" ? mutualIds : followingIds;

  // Following shows public posts from accepted follows and friends-audience posts only
  // from mutual follows. Friends shows public and friends-audience posts from mutuals.
  const streams = mode === "friends"
    ? [await relationshipFeedRowsForAuthors(deps, authorIds, ["public", "friends"], cursor)]
    : await Promise.all([
      relationshipFeedRowsForAuthors(deps, authorIds, ["public"], cursor),
      relationshipFeedRowsForAuthors(deps, mutualIds, ["friends"], cursor),
    ]);
  const uniqueRows = new Map<string, RelationshipFeedRow>();
  for (const row of streams.flat()) uniqueRows.set(row.id, row);
  const orderedRows = [...uniqueRows.values()].sort((a, b) =>
    b.published_at.localeCompare(a.published_at) || b.id.localeCompare(a.id));
  const candidates = orderedRows.slice(0, 21);
  const mutualSet = new Set(mutualIds);
  const visible: NormalizedRelationshipFeedRow[] = [];
  const authorVisibility = new Map<string, boolean>();
  for (const row of candidates) {
    const author = Array.isArray(row.author) ? row.author[0] : row.author;
    if (!author || (row.audience !== "public" && row.audience !== "friends")) continue;
    if (row.audience === "friends" && !mutualSet.has(row.author_id)) continue;
    if (author.account_kind !== "test" || author.status !== "active") continue;
    let allowed = authorVisibility.get(row.author_id);
    if (allowed === undefined) {
      const { data, error } = await deps.admin.rpc("svc_can_view_feed_author", {
        p_viewer_id: user.id, p_author_id: row.author_id,
      });
      if (error) throw error;
      allowed = data === true;
      authorVisibility.set(row.author_id, allowed);
    }
    if (allowed) visible.push({ ...row, author });
  }
  const page = visible.slice(0, 20);
  const posts = await Promise.all(page.map(async (post) => {
    const assets = (post.media ?? []).filter((asset) => asset.status === "ready").sort((a, b) => a.display_order - b.display_order);
    const media = await Promise.all(assets.map(async (asset) => {
      if (asset.owner_id !== post.author_id || asset.post_id !== post.id) fail(deps, 409, "media_storage_binding_invalid");
      return {
        id: asset.id, kind: asset.media_kind, role: asset.role, order: asset.display_order, mime_type: asset.expected_mime_type,
        width: asset.width, height: asset.height, duration_seconds: asset.duration_seconds,
        url: await signedReadUrl(asset, deps),
      };
    }));
    const author = Array.isArray(post.author) ? post.author[0] : post.author;
    return {
      id: post.id, format: post.format, title: post.title, caption: post.caption, alt_text: post.alt_text,
      published_at: post.published_at, author: { username: author.username, display_name: author.display_name }, media,
    };
  }));
  const cursorRow = visible.length > 20 ? page.at(-1) : candidates.length > 20 ? candidates.at(-1) : null;
  const nextCursor = cursorRow ? btoa(`${cursorRow.published_at}|${cursorRow.id}`).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : null;
  return deps.reply(req, 200, { posts, next_cursor: nextCursor }, requestId);
}

async function createUploadIntent(req: Request, postId: string, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user, token } = await deps.authenticate(req);
  const post = await getPost(postId, deps);
  if (post.author_id !== user.id) fail(deps, 403, "content_owner_required");
  if (post.is_official) await deps.requireOwnerAal2(user, token);
  else await requireTestProfile(user, deps);
  if (post.status !== "draft" && post.status !== "uploading" && post.status !== "failed") fail(deps, 409, "content_not_editable");
  const body = await readJson(req, deps);
  const role = body.role;
  if (role !== "primary" && role !== "image" && role !== "artwork" && role !== "poster") fail(deps, 400, "media_role_invalid");
  const issue = validateMediaDescriptor(post.format, role, body.mime_type, body.size_bytes);
  if (issue) fail(deps, 400, issue);
  const current = await getAssets(post.id, deps);
  if (current.length >= MAX_CAROUSEL_IMAGES + 2) fail(deps, 400, "media_count_exceeded");
  const kind = mediaKindFor(post.format, role);
  if (post.format === "image" && current.length > 0) fail(deps, 400, "media_count_exceeded");
  if (post.format === "carousel" && current.filter((item) => item.role === "image").length >= MAX_CAROUSEL_IMAGES) fail(deps, 400, "media_count_exceeded");
  if ((post.format === "video" || post.format === "audio") && role === "primary" && current.some((item) => item.role === "primary")) fail(deps, 400, "media_count_exceeded");
  if (role === "poster" && current.some((item) => item.role === "poster")) fail(deps, 400, "media_count_exceeded");
  if (role === "artwork" && current.some((item) => item.role === "artwork")) fail(deps, 400, "media_count_exceeded");
  const order = current.reduce((max, asset) => Math.max(max, asset.display_order), -1) + 1;
  const assetId = crypto.randomUUID();
  const mimeType = body.mime_type as string;
  const storagePath = `staging/${user.id}/${post.id}/${assetId}.${EXT_BY_MIME[mimeType]}`;
  const expiresAt = new Date(Date.now() + SIGNED_UPLOAD_SECONDS * 1000).toISOString();
  const { data: claimed, error: claimError } = await deps.admin.from("content_posts").update({ status: "uploading" })
    .eq("id", post.id).eq("author_id", user.id).eq("is_official", post.is_official).eq("status", post.status)
    .neq("moderation_status", "rejected").select("id").maybeSingle();
  if (claimError) throw claimError;
  if (!claimed) fail(deps, 409, "content_upload_conflict");
  const { error: insertError } = await deps.admin.from("post_media_assets").insert({
    id: assetId, post_id: post.id, owner_id: user.id, media_kind: kind, role, display_order: order,
    storage_path: storagePath, expected_mime_type: mimeType, expected_size_bytes: body.size_bytes, upload_expires_at: expiresAt,
  });
  if (insertError) throw insertError;
  const { data, error } = await deps.admin.storage.from("media").createSignedUploadUrl(storagePath, { upsert: false });
  if (error || !data) {
    await deps.admin.from("post_media_assets").update({ status: "failed" }).eq("id", assetId);
    if (post.status === "draft" || post.status === "failed") {
      await deps.admin.from("content_posts").update({ status: "failed" }).eq("id", post.id).eq("author_id", user.id).eq("status", "uploading");
    }
    fail(deps, 503, "upload_service_unavailable");
  }
  const { data: currentPost, error: currentPostError } = await deps.admin.from("content_posts")
    .select("status").eq("id", post.id).eq("author_id", user.id).maybeSingle();
  if (currentPostError) throw currentPostError;
  if (!currentPost || currentPost.status !== "uploading") {
    // A delete may have won after metadata insertion. Do not expose the just-created
    // bearer URL once the post is tombstoned; cleanup remains bounded by its expiry.
    await deps.admin.from("post_media_assets").update({ status: "failed" })
      .eq("id", assetId).eq("owner_id", user.id).eq("status", "upload_pending");
    fail(deps, 409, "content_upload_conflict");
  }
  return deps.reply(req, 201, { asset_id: assetId, signed_url: data.signedUrl, expires_at: expiresAt, maximum_bytes: MAX_MEDIA_BYTES }, requestId);
}

async function retryUpload(req: Request, assetId: string, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user, token } = await deps.authenticate(req);
  if (!validId(assetId)) fail(deps, 400, "invalid_asset_id");
  const { data: asset, error } = await deps.admin.from("post_media_assets")
    .select("id,post_id,owner_id,media_kind,role,display_order,storage_path,expected_mime_type,expected_size_bytes,status,upload_expires_at")
    .eq("id", assetId).maybeSingle();
  if (error) throw error;
  if (!asset || asset.owner_id !== user.id) fail(deps, 404, "media_not_found");
  const post = await getPost(asset.post_id, deps);
  if (post.author_id !== user.id || !hasBoundStoragePath(asset)) fail(deps, 404, "media_not_found");
  if (post.is_official) await deps.requireOwnerAal2(user, token);
  else await requireTestProfile(user, deps);
  if (!["draft", "uploading", "processing", "failed"].includes(post.status) || post.moderation_status === "rejected") fail(deps, 409, "content_not_editable");
  const expired = asset.status === "upload_pending" && Date.parse(asset.upload_expires_at) < Date.now();
  if (asset.status !== "failed" && !expired) fail(deps, 409, "upload_not_retryable");
  const body = await readJson(req, deps);
  if (body.role !== asset.role) fail(deps, 400, "media_role_invalid");
  const issue = validateMediaDescriptor(post.format, asset.role, body.mime_type, body.size_bytes);
  if (issue) fail(deps, 400, issue);
  const mimeType = body.mime_type as string;
  const attemptId = crypto.randomUUID();
  const storagePath = `staging/${user.id}/${post.id}/${asset.id}-${attemptId}.${EXT_BY_MIME[mimeType]}`;
  const expiresAt = new Date(Date.now() + SIGNED_UPLOAD_SECONDS * 1000).toISOString();
  const { data: postClaim, error: postClaimError } = await deps.admin.from("content_posts").update({ status: "uploading" })
    .eq("id", post.id).eq("author_id", user.id).eq("is_official", post.is_official).eq("status", post.status)
    .neq("moderation_status", "rejected").select("id").maybeSingle();
  if (postClaimError) throw postClaimError;
  if (!postClaim) fail(deps, 409, "content_upload_conflict");
  const { data: reserved, error: reserveError } = await deps.admin.from("post_media_assets").update({
    storage_path: storagePath, expected_mime_type: mimeType, expected_size_bytes: body.size_bytes,
    actual_mime_type: null, actual_size_bytes: null, signature_verified: false,
    width: null, height: null, duration_seconds: null, status: "processing", upload_expires_at: expiresAt,
  }).eq("id", asset.id).eq("owner_id", user.id).eq("status", asset.status).select("id").maybeSingle();
  if (reserveError) throw reserveError;
  if (!reserved) fail(deps, 409, "upload_retry_conflict");
  const { data: signed, error: signedError } = await deps.admin.storage.from("media").createSignedUploadUrl(storagePath, { upsert: false });
  if (signedError || !signed) {
    await deps.admin.from("post_media_assets").update({ status: "failed" }).eq("id", asset.id).eq("storage_path", storagePath);
    fail(deps, 503, "upload_service_unavailable");
  }
  const { data: activated, error: activateError } = await deps.admin.from("post_media_assets").update({ status: "upload_pending" })
    .eq("id", asset.id).eq("owner_id", user.id).eq("status", "processing").eq("storage_path", storagePath).select("id").maybeSingle();
  if (activateError) throw activateError;
  if (!activated) fail(deps, 409, "upload_retry_conflict");
  return deps.reply(req, 201, { asset_id: asset.id, signed_url: signed.signedUrl, expires_at: expiresAt, maximum_bytes: MAX_MEDIA_BYTES }, requestId);
}

async function cancelUpload(req: Request, assetId: string, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user, token } = await deps.authenticate(req);
  if (!validId(assetId)) fail(deps, 400, "invalid_asset_id");
  const { data: asset, error } = await deps.admin.from("post_media_assets")
    .select("id,post_id,owner_id,media_kind,role,display_order,storage_path,expected_mime_type,expected_size_bytes,status,upload_expires_at")
    .eq("id", assetId).maybeSingle();
  if (error) throw error;
  if (!asset || asset.owner_id !== user.id) fail(deps, 404, "media_not_found");
  const post = await getPost(asset.post_id, deps);
  if (post.author_id !== user.id || !hasBoundStoragePath(asset)) fail(deps, 404, "media_not_found");
  if (post.is_official) await deps.requireOwnerAal2(user, token);
  else await requireTestProfile(user, deps);
  if (asset.status !== "upload_pending" || !["draft", "uploading", "failed"].includes(post.status)) fail(deps, 409, "upload_not_cancellable");
  const { data: reserved, error: updateError } = await deps.admin.from("post_media_assets").update({
    status: "failed", actual_mime_type: null, actual_size_bytes: null, signature_verified: false,
    width: null, height: null, duration_seconds: null,
  }).eq("id", asset.id).eq("owner_id", user.id).eq("status", "upload_pending").select("id").maybeSingle();
  if (updateError) throw updateError;
  if (!reserved) fail(deps, 409, "upload_cancel_conflict");
  const { data: postUpdated, error: postUpdateError } = await deps.admin.from("content_posts").update({ status: "failed" })
    .eq("id", post.id).eq("author_id", user.id).in("status", ["draft", "uploading", "failed"])
    .neq("moderation_status", "rejected").select("id").maybeSingle();
  if (postUpdateError) throw postUpdateError;
  if (!postUpdated) fail(deps, 409, "upload_cancel_conflict");
  const expiresAt = Date.parse(asset.upload_expires_at);
  if (Number.isFinite(expiresAt) && expiresAt > Date.now()) {
    return deps.reply(req, 202, {
      asset_id: asset.id, status: "failed", object_removed: false, cleanup: "waiting_for_upload_expiry",
      retry_after: new Date(expiresAt).toISOString(),
    }, requestId);
  }
  const { error: cleanupError } = await deps.admin.storage.from("media").remove([asset.storage_path]);
  return deps.reply(req, cleanupError ? 202 : 200, { asset_id: asset.id, status: "failed", object_removed: !cleanupError, cleanup: cleanupError ? "retry_required" : "complete" }, requestId);
}

async function readSignaturePrefix(storagePath: string, deps: ContentApiDeps): Promise<Uint8Array> {
  const { data, error } = await deps.admin.storage.from("media").createSignedUrl(storagePath, 60);
  if (error || !data) fail(deps, 503, "media_validation_unavailable");
  const response = await fetch(data.signedUrl, { headers: { Range: "bytes=0-65535" } });
  if (!response.ok || (response.status !== 200 && response.status !== 206) || !response.body) fail(deps, 422, "media_validation_failed");
  if (response.status === 206 && !response.headers.get("content-range")?.startsWith("bytes 0-")) fail(deps, 422, "media_validation_failed");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < 65_536) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const needed = Math.min(value.byteLength, 65_536 - total);
      chunks.push(value.slice(0, needed));
      total += needed;
      if (needed < value.byteLength) break;
    }
  } finally { await reader.cancel().catch(() => {}); }
  const prefix = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { prefix.set(chunk, offset); offset += chunk.length; }
  return prefix;
}

async function readCompleteObject(storagePath: string, expectedSize: number, deps: ContentApiDeps): Promise<Uint8Array> {
  if (!Number.isSafeInteger(expectedSize) || expectedSize < 1 || expectedSize > MAX_MEDIA_BYTES) fail(deps, 422, "media_validation_failed");
  const { data, error } = await deps.admin.storage.from("media").createSignedUrl(storagePath, 60);
  if (error || !data) fail(deps, 503, "media_validation_unavailable");
  const response = await fetch(data.signedUrl, { cache: "no-store" });
  if (!response.ok || response.status !== 200 || !response.body) fail(deps, 422, "media_validation_failed");
  const contentLength = response.headers.get("content-length");
  if (contentLength && Number(contentLength) !== expectedSize) fail(deps, 422, "media_validation_failed");
  const reader = response.body.getReader();
  const complete = new Uint8Array(expectedSize);
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > expectedSize) fail(deps, 422, "media_validation_failed");
      complete.set(value, total - value.byteLength);
    }
  } finally { await reader.cancel().catch(() => {}); }
  if (total !== expectedSize) fail(deps, 422, "media_validation_failed");
  return complete;
}

async function completeUpload(req: Request, assetId: string, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user, token } = await deps.authenticate(req);
  if (!validId(assetId)) fail(deps, 400, "invalid_asset_id");
  const { data: asset, error } = await deps.admin.from("post_media_assets")
    .select("id,post_id,owner_id,media_kind,role,display_order,storage_path,expected_mime_type,expected_size_bytes,status,upload_expires_at")
    .eq("id", assetId).maybeSingle();
  if (error) throw error;
  if (!asset || asset.owner_id !== user.id) fail(deps, 404, "media_not_found");
  const post = await getPost(asset.post_id, deps);
  if (post.author_id !== asset.owner_id || !hasBoundStoragePath(asset)) fail(deps, 404, "media_not_found");
  if (post.is_official) await deps.requireOwnerAal2(user, token);
  else await requireTestProfile(user, deps);
  if (!["draft", "uploading", "processing", "failed"].includes(post.status) || post.moderation_status === "rejected") {
    fail(deps, 409, "content_not_editable");
  }
  const { data: postClaim, error: postClaimError } = await deps.admin.from("content_posts").update({ status: "uploading" })
    .eq("id", post.id).eq("author_id", user.id).eq("is_official", post.is_official).eq("status", post.status)
    .neq("moderation_status", "rejected").select("id").maybeSingle();
  if (postClaimError) throw postClaimError;
  if (!postClaim) fail(deps, 409, "content_upload_conflict");
  if (asset.status !== "upload_pending") fail(deps, 409, "upload_not_pending");
  if (Date.parse(asset.upload_expires_at) < Date.now()) {
    await deps.admin.from("post_media_assets").update({ status: "failed" }).eq("id", assetId).eq("owner_id", user.id).eq("status", "upload_pending");
    fail(deps, 410, "upload_expired");
  }
  const { data: info, error: infoError } = await deps.admin.storage.from("media").info(asset.storage_path);
  if (infoError || !info) fail(deps, 422, "uploaded_object_missing");
  const objectSize = info.size;
  const objectMimeType = info.contentType ?? info.metadata?.mimetype;
  if (typeof objectSize !== "number" || objectSize !== asset.expected_size_bytes || objectSize > MAX_MEDIA_BYTES ||
    typeof objectMimeType !== "string" || objectMimeType !== asset.expected_mime_type) {
    await deps.admin.from("post_media_assets").update({ status: "failed" }).eq("id", assetId).eq("owner_id", user.id).eq("status", "upload_pending");
    fail(deps, 422, "uploaded_object_metadata_mismatch");
  }
  const validationBytes = await readCompleteObject(asset.storage_path, objectSize, deps);
  const signature = checkFileSignature(validationBytes, asset.expected_mime_type);
  if (!signature.ok) {
    await deps.admin.from("post_media_assets").update({ status: "failed" }).eq("id", assetId).eq("owner_id", user.id).eq("status", "upload_pending");
    fail(deps, 422, signature.code);
  }
  const { data: updated, error: updateError } = await deps.admin.from("post_media_assets").update({
    actual_mime_type: objectMimeType, actual_size_bytes: objectSize, signature_verified: true,
    width: signature.width ?? null, height: signature.height ?? null, duration_seconds: signature.durationSeconds ?? null, status: "ready",
  }).eq("id", assetId).eq("owner_id", user.id).eq("status", "upload_pending").eq("storage_path", asset.storage_path).select("id").maybeSingle();
  if (updateError) throw updateError;
  if (!updated) fail(deps, 409, "upload_completion_conflict");
  return deps.reply(req, 200, { asset_id: assetId, status: "ready", duration_verified: asset.media_kind !== "image" }, requestId);
}

async function submitPost(req: Request, postId: string, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user } = await deps.authenticate(req);
  await requireTestProfile(user, deps);
  const post = await getPost(postId, deps);
  if (post.author_id !== user.id || post.is_official) fail(deps, 403, "content_owner_required");
  if (post.audience === "friends") fail(deps, 409, "relationship_privacy_not_active");
  if (!["draft", "uploading", "processing", "failed"].includes(post.status) || post.moderation_status === "rejected") {
    fail(deps, 409, "content_not_editable");
  }
  const assets = await getAssets(post.id, deps);
  const complete = countValidMediaSet(post, assets, deps);
  if (!complete) {
    const { data: updated, error } = await deps.admin.from("content_posts").update({ status: "processing" })
      .eq("id", post.id).eq("author_id", user.id).eq("is_official", false).eq("status", post.status)
      .neq("moderation_status", "rejected").select("id").maybeSingle();
    if (error) throw error;
    if (!updated) fail(deps, 409, "content_submit_conflict");
    return deps.reply(req, 202, { post_id: post.id, status: "processing", message: "Server-side media duration and rendition checks are not available yet. This item will not appear in the feed." }, requestId);
  }
  const { data: updated, error } = await deps.admin.from("content_posts").update({ status: "pending_review" })
    .eq("id", post.id).eq("author_id", user.id).eq("is_official", false).eq("status", post.status)
    .neq("moderation_status", "rejected").select("id").maybeSingle();
  if (error) throw error;
  if (!updated) fail(deps, 409, "content_submit_conflict");
  return deps.reply(req, 202, { post_id: post.id, status: "pending_review", message: "The staging post is awaiting Owner review and is not visible in feeds." }, requestId);
}

async function submitOfficialPost(req: Request, postId: string, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user, token } = await deps.authenticate(req);
  await deps.requireOwnerAal2(user, token);
  if (!validId(postId)) fail(deps, 400, "invalid_content_id");
  const post = await getPost(postId, deps);
  if (post.author_id !== user.id || !post.is_official) fail(deps, 403, "official_content_owner_required");
  if (post.status !== "draft" && post.status !== "uploading" && post.status !== "failed") fail(deps, 409, "content_not_editable");
  const assets = await getAssets(post.id, deps);
  const complete = countValidMediaSet(post, assets, deps);
  if (!complete) {
    const { data: updated, error } = await deps.admin.from("content_posts").update({ status: "processing" })
      .eq("id", post.id).eq("author_id", user.id).eq("is_official", true).eq("status", post.status)
      .select("id").maybeSingle();
    if (error) throw error;
    if (!updated) fail(deps, 409, "content_submit_conflict");
    return deps.reply(req, 202, { post_id: post.id, status: "processing", message: "Media checks are still pending; the draft is not publishable." }, requestId);
  }
  const { data: updated, error } = await deps.admin.from("content_posts").update({ status: "pending_review" })
    .eq("id", post.id).eq("author_id", user.id).eq("is_official", true).eq("status", post.status)
    .select("id").maybeSingle();
  if (error) throw error;
  if (!updated) fail(deps, 409, "content_submit_conflict");
  return deps.reply(req, 202, { post_id: post.id, status: "pending_review" }, requestId);
}

async function publishPost(req: Request, postId: string, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user } = await deps.authenticate(req);
  await requireTestProfile(user, deps);
  const post = await getPost(postId, deps);
  if (post.author_id !== user.id || post.is_official) fail(deps, 403, "content_owner_required");
  if (post.audience !== "public") fail(deps, 409, "relationship_privacy_not_active");
  if (post.status !== "pending_review" || post.moderation_status !== "approved") fail(deps, 409, "content_not_approved");
  const assets = await getAssets(post.id, deps);
  countValidMediaSet(post, assets, deps);
  const { error } = await deps.admin.from("content_posts").update({ status: "published", published_at: new Date().toISOString() }).eq("id", post.id);
  if (error) throw error;
  return deps.reply(req, 200, { post_id: post.id, status: "published" }, requestId);
}

async function issueMediaUrl(req: Request, assetId: string, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user, token } = await deps.authenticate(req);
  if (!validId(assetId)) fail(deps, 400, "invalid_asset_id");
  const { data: asset, error } = await deps.admin.from("post_media_assets")
    .select("id,post_id,owner_id,media_kind,role,display_order,storage_path,expected_mime_type,expected_size_bytes,status,width,height,duration_seconds")
    .eq("id", assetId).maybeSingle();
  if (error) throw error;
  if (!asset) fail(deps, 404, "media_not_found");
  const post = await getPost(asset.post_id, deps);
  if (asset.owner_id !== post.author_id) fail(deps, 403, "media_access_denied");
  if (post.is_official) await deps.requireOwnerAal2(user, token);
  else await requireTestProfile(user, deps);
  const { data: author, error: authorError } = await deps.admin.from("profiles").select("id,account_kind,status").eq("id", post.author_id).maybeSingle();
  if (authorError) throw authorError;
  const ownerCanPreview = post.is_official && post.author_id === user.id;
  if (!ownerCanPreview) {
    const { data: canViewAuthor, error: visibilityError } = await deps.admin.rpc("svc_can_view_feed_author", {
      p_viewer_id: user.id, p_author_id: post.author_id,
    });
    if (visibilityError) throw visibilityError;
    if (canViewAuthor !== true) fail(deps, 403, "media_access_denied");
  }
  const allowed = ownerCanPreview || canViewPublishedPost({
    post_status: post.status, audience: post.audience, moderation_status: post.moderation_status,
    author_id: post.author_id, author_kind: author?.account_kind ?? "", author_status: author?.status ?? "",
  }, user.id, "test", "active");
  if (!allowed || asset.status !== "ready" || (!post.is_official && post.status !== "published" && post.author_id !== user.id)) fail(deps, 403, "media_access_denied");
  const signedUrl = await signedReadUrl(asset as MediaRow, deps);
  return deps.reply(req, 200, { url: signedUrl, expires_in: SIGNED_READ_SECONDS }, requestId);
}

async function ownerContentList(req: Request, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user, token } = await deps.authenticate(req);
  await deps.requireOwnerAal2(user, token);
  const { data, error } = await deps.admin.from("content_posts")
    .select("id,author_id,format,title,caption,alt_text,topics,audience,status,moderation_status,is_official,created_at,updated_at,post_media_assets(id,media_kind,role,display_order,status,width,height,duration_seconds)")
    .or("is_official.eq.true,status.eq.pending_review").order("created_at", { ascending: false }).limit(50);
  if (error) throw error;
  return deps.reply(req, 200, { posts: data ?? [] }, requestId);
}

async function ownerReview(req: Request, postId: string, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user, token } = await deps.authenticate(req);
  await deps.requireOwnerAal2(user, token);
  if (!validId(postId)) fail(deps, 400, "invalid_content_id");
  const body = await readJson(req, deps);
  if (body.decision !== "approved" && body.decision !== "rejected") fail(deps, 400, "invalid_review_decision");
  const post = await getPost(postId, deps);
  if (post.status !== "pending_review") fail(deps, 409, "content_not_reviewable");
  const { error } = await deps.admin.from("content_posts").update({
    moderation_status: body.decision,
    status: body.decision === "rejected" ? "failed" : "pending_review",
  }).eq("id", post.id);
  if (error) throw error;
  await audit(`content.review.${body.decision}`, user.id, `content:${post.id}`, requestId, deps);
  return deps.reply(req, 200, { post_id: post.id, moderation_status: body.decision }, requestId);
}

async function ownerPublishOfficial(req: Request, postId: string, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user, token } = await deps.authenticate(req);
  await deps.requireOwnerAal2(user, token);
  if (!validId(postId)) fail(deps, 400, "invalid_content_id");
  const post = await getPost(postId, deps);
  if (!post.is_official || post.status !== "pending_review" || post.moderation_status !== "approved") fail(deps, 409, "official_content_not_ready");
  const control = await getLaunchControl(deps);
  if (control.legal_status !== "approved" || control.cameroon_processing !== "authorised" || control.transfer_authorisation !== "authorised" || !control.dpia_completed || !control.processing_register_completed) {
    fail(deps, 423, "legal_hold", "Official publication is blocked until the recorded legal and operational gates are complete.");
  }
  const assets = await getAssets(post.id, deps);
  countValidMediaSet(post, assets, deps);
  const { error } = await deps.admin.from("content_posts").update({ status: "published", published_at: new Date().toISOString() }).eq("id", post.id);
  if (error) throw error;
  await audit("content.official.publish", user.id, `content:${post.id}`, requestId, deps);
  return deps.reply(req, 200, { post_id: post.id, status: "published" }, requestId);
}
async function getLaunchControl(deps: ContentApiDeps) {
  const { data, error } = await deps.admin.from("launch_control").select("legal_status,cameroon_processing,transfer_authorisation,dpia_completed,processing_register_completed").eq("id", 1).single();
  if (error) throw error;
  return data;
}

export async function handleContentApi(req: Request, path: string, method: string, requestId: string, deps: ContentApiDeps): Promise<Response | null> {
  if (path === "/v1/feeds/home" && method === "GET") return homeFeed(req, requestId, deps);
  if (path === "/v1/feeds/following" && method === "GET") return relationshipFeed(req, requestId, deps, "following");
  if (path === "/v1/feeds/friends" && method === "GET") return relationshipFeed(req, requestId, deps, "friends");
  if (path === "/v1/content/mine" && method === "GET") return listMine(req, requestId, deps);
  if (path === "/v1/content/posts" && method === "POST") return createDraft(req, requestId, deps);
  if (path === "/v1/owner/content/posts" && method === "POST") return createDraft(req, requestId, deps, true);
  if (path === "/v1/owner/content" && method === "GET") return ownerContentList(req, requestId, deps);

  let match = path.match(/^\/v1\/content\/posts\/([0-9a-f-]{36})\/uploads$/i);
  if (match && method === "POST") return createUploadIntent(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/content\/posts\/([0-9a-f-]{36})$/i);
  if (match && method === "PATCH") return updateDraft(req, match[1], requestId, deps);
  if (match && method === "DELETE") return deleteDraft(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/content\/posts\/([0-9a-f-]{36})\/submit$/i);
  if (match && method === "POST") return submitPost(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/owner\/content\/posts\/([0-9a-f-]{36})\/submit$/i);
  if (match && method === "POST") return submitOfficialPost(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/content\/posts\/([0-9a-f-]{36})\/publish$/i);
  if (match && method === "POST") return publishPost(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/content\/assets\/([0-9a-f-]{36})\/complete$/i);
  if (match && method === "POST") return completeUpload(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/content\/assets\/([0-9a-f-]{36})\/retry$/i);
  if (match && method === "POST") return retryUpload(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/content\/assets\/([0-9a-f-]{36})\/cancel$/i);
  if (match && method === "POST") return cancelUpload(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/content\/assets\/([0-9a-f-]{36})\/url$/i);
  if (match && method === "GET") return issueMediaUrl(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/owner\/content\/posts\/([0-9a-f-]{36})\/review$/i);
  if (match && method === "POST") return ownerReview(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/owner\/content\/posts\/([0-9a-f-]{36})\/publish$/i);
  if (match && method === "POST") return ownerPublishOfficial(req, match[1], requestId, deps);
  return null;
}
