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
  caption: string; alt_text: string | null; audience: "public" | "friends" | "only_me"; status: string;
  moderation_status: string; is_official: boolean;
};
type MediaRow = {
  id: string; post_id: string; owner_id: string; media_kind: "image" | "video" | "audio"; role: string;
  display_order: number; storage_path: string; expected_mime_type: string; expected_size_bytes: number;
  status: string; width: number | null; height: number | null; duration_seconds: number | null;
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
  const { data, error } = await deps.admin.from("content_posts").select("id,author_id,format,title,caption,alt_text,audience,status,moderation_status,is_official").eq("id", postId).maybeSingle();
  if (error) throw error;
  if (!data) fail(deps, 404, "content_not_found");
  return data as PostRow;
}
async function getAssets(postId: string, deps: ContentApiDeps): Promise<MediaRow[]> {
  const { data, error } = await deps.admin.from("post_media_assets")
    .select("id,post_id,owner_id,media_kind,role,display_order,storage_path,expected_mime_type,expected_size_bytes,status,width,height,duration_seconds")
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
async function signedReadUrl(asset: MediaRow, deps: ContentApiDeps): Promise<string> {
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
    .select("id,author_id,format,title,caption,alt_text,audience,status,moderation_status,is_official")
    .eq("author_id", user.id).eq("idempotency_key", key).maybeSingle();
  if (existingError) throw existingError;
  if (existing) return deps.reply(req, 200, { post: existing, reused: true }, requestId);
  const { data, error } = await deps.admin.from("content_posts").insert({
    author_id: user.id, format: input.format, title: input.title, caption: input.caption, alt_text: input.altText,
    audience: input.audience, idempotency_key: key, is_official: official,
  }).select("id,author_id,format,title,caption,alt_text,audience,status,moderation_status,is_official,created_at").single();
  if (error) throw error;
  return deps.reply(req, 201, { post: data, reused: false }, requestId);
}

async function listMine(req: Request, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user } = await deps.authenticate(req);
  await requireTestProfile(user, deps);
  const { data, error } = await deps.admin.from("content_posts")
    .select("id,format,title,caption,alt_text,audience,status,moderation_status,is_official,created_at,updated_at,post_media_assets(id,media_kind,role,display_order,status,width,height,duration_seconds)")
    .eq("author_id", user.id).eq("is_official", false).order("updated_at", { ascending: false }).limit(25);
  if (error) throw error;
  return deps.reply(req, 200, { posts: data ?? [] }, requestId);
}

async function homeFeed(req: Request, requestId: string, deps: ContentApiDeps): Promise<Response> {
  const { user } = await deps.authenticate(req);
  await requireTestProfile(user, deps);
  const url = new URL(req.url);
  let query = deps.admin.from("content_posts")
    .select("id,author_id,format,title,caption,alt_text,audience,status,moderation_status,published_at,created_at,author:profiles!content_posts_author_id_fkey!inner(username,display_name,account_kind,status),media:post_media_assets!post_media_assets_post_id_owner_id_fkey(id,media_kind,role,display_order,status,width,height,duration_seconds,storage_path)")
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
  const page = candidates.slice(0, 20);
  const posts = await Promise.all(page.map(async (post) => {
    const assets = (post.media ?? []).filter((asset) => asset.status === "ready").sort((a, b) => a.display_order - b.display_order);
    const media = await Promise.all(assets.map(async (asset) => ({
      id: asset.id, kind: asset.media_kind, role: asset.role, order: asset.display_order,
      width: asset.width, height: asset.height, duration_seconds: asset.duration_seconds,
      url: await signedReadUrl(asset, deps),
    })));
    return {
      id: post.id, format: post.format, title: post.title, caption: post.caption, alt_text: post.alt_text,
      published_at: post.published_at, author: { username: post.author.username, display_name: post.author.display_name }, media,
    };
  }));
  const last = page.at(-1);
  const nextCursor = rows.length > 20 && last ? btoa(`${String(last.published_at)}|${String(last.id)}`).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : null;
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
  const { error: insertError } = await deps.admin.from("post_media_assets").insert({
    id: assetId, post_id: post.id, owner_id: user.id, media_kind: kind, role, display_order: order,
    storage_path: storagePath, expected_mime_type: mimeType, expected_size_bytes: body.size_bytes, upload_expires_at: expiresAt,
  });
  if (insertError) throw insertError;
  const { data, error } = await deps.admin.storage.from("media").createSignedUploadUrl(storagePath, { upsert: false });
  if (error || !data) {
    await deps.admin.from("post_media_assets").update({ status: "failed" }).eq("id", assetId);
    fail(deps, 503, "upload_service_unavailable");
  }
  await deps.admin.from("content_posts").update({ status: "uploading" }).eq("id", post.id);
  return deps.reply(req, 201, { asset_id: assetId, signed_url: data.signedUrl, expires_at: expiresAt, maximum_bytes: MAX_MEDIA_BYTES }, requestId);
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

async function readCompleteImage(storagePath: string, expectedSize: number, deps: ContentApiDeps): Promise<Uint8Array> {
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
  if (post.is_official) await deps.requireOwnerAal2(user, token);
  else await requireTestProfile(user, deps);
  if (asset.status !== "upload_pending") fail(deps, 409, "upload_not_pending");
  if (Date.parse(asset.upload_expires_at) < Date.now()) {
    await deps.admin.from("post_media_assets").update({ status: "failed" }).eq("id", assetId);
    fail(deps, 410, "upload_expired");
  }
  const { data: info, error: infoError } = await deps.admin.storage.from("media").info(asset.storage_path);
  if (infoError || !info) fail(deps, 422, "uploaded_object_missing");
  const objectSize = info.size;
  const objectMimeType = info.contentType ?? info.metadata?.mimetype;
  if (typeof objectSize !== "number" || objectSize !== asset.expected_size_bytes || objectSize > MAX_MEDIA_BYTES ||
    typeof objectMimeType !== "string" || objectMimeType !== asset.expected_mime_type) {
    await deps.admin.from("post_media_assets").update({ status: "failed" }).eq("id", assetId);
    fail(deps, 422, "uploaded_object_metadata_mismatch");
  }
  const validationBytes = asset.media_kind === "image"
    ? await readCompleteImage(asset.storage_path, objectSize, deps)
    : await readSignaturePrefix(asset.storage_path, deps);
  const signature = checkFileSignature(validationBytes, asset.expected_mime_type);
  if (!signature.ok) {
    await deps.admin.from("post_media_assets").update({ status: "failed" }).eq("id", assetId);
    fail(deps, 422, signature.code);
  }
  const ready = asset.media_kind === "image";
  const { error: updateError } = await deps.admin.from("post_media_assets").update({
    actual_mime_type: objectMimeType, actual_size_bytes: objectSize, signature_verified: true,
    width: signature.width ?? null, height: signature.height ?? null, status: ready ? "ready" : "processing",
  }).eq("id", assetId);
  if (updateError) throw updateError;
  if (!ready) await deps.admin.from("content_posts").update({ status: "processing" }).eq("id", post.id);
  return deps.reply(req, 200, { asset_id: assetId, status: ready ? "ready" : "processing", duration_verified: false }, requestId);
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
    const { error } = await deps.admin.from("content_posts").update({ status: "processing" }).eq("id", post.id);
    if (error) throw error;
    return deps.reply(req, 202, { post_id: post.id, status: "processing", message: "Server-side media duration and rendition checks are not available yet. This item will not appear in the feed." }, requestId);
  }
  const { error } = await deps.admin.from("content_posts").update({ status: "pending_review" }).eq("id", post.id);
  if (error) throw error;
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
    const { error } = await deps.admin.from("content_posts").update({ status: "processing" }).eq("id", post.id);
    if (error) throw error;
    return deps.reply(req, 202, { post_id: post.id, status: "processing", message: "Media checks are still pending; the draft is not publishable." }, requestId);
  }
  const { error } = await deps.admin.from("content_posts").update({ status: "pending_review" }).eq("id", post.id);
  if (error) throw error;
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
  if (post.is_official) await deps.requireOwnerAal2(user, token);
  else await requireTestProfile(user, deps);
  const { data: author, error: authorError } = await deps.admin.from("profiles").select("id,account_kind,status").eq("id", post.author_id).maybeSingle();
  if (authorError) throw authorError;
  const ownerCanPreview = post.is_official && post.author_id === user.id;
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
    .select("id,author_id,format,title,caption,alt_text,audience,status,moderation_status,is_official,created_at,updated_at,post_media_assets(id,media_kind,role,display_order,status,width,height,duration_seconds)")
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
  if (path === "/v1/content/mine" && method === "GET") return listMine(req, requestId, deps);
  if (path === "/v1/content/posts" && method === "POST") return createDraft(req, requestId, deps);
  if (path === "/v1/owner/content/posts" && method === "POST") return createDraft(req, requestId, deps, true);
  if (path === "/v1/owner/content" && method === "GET") return ownerContentList(req, requestId, deps);

  let match = path.match(/^\/v1\/content\/posts\/([0-9a-f-]{36})\/uploads$/i);
  if (match && method === "POST") return createUploadIntent(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/content\/posts\/([0-9a-f-]{36})\/submit$/i);
  if (match && method === "POST") return submitPost(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/owner\/content\/posts\/([0-9a-f-]{36})\/submit$/i);
  if (match && method === "POST") return submitOfficialPost(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/content\/posts\/([0-9a-f-]{36})\/publish$/i);
  if (match && method === "POST") return publishPost(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/content\/assets\/([0-9a-f-]{36})\/complete$/i);
  if (match && method === "POST") return completeUpload(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/content\/assets\/([0-9a-f-]{36})\/url$/i);
  if (match && method === "GET") return issueMediaUrl(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/owner\/content\/posts\/([0-9a-f-]{36})\/review$/i);
  if (match && method === "POST") return ownerReview(req, match[1], requestId, deps);
  match = path.match(/^\/v1\/owner\/content\/posts\/([0-9a-f-]{36})\/publish$/i);
  if (match && method === "POST") return ownerPublishOfficial(req, match[1], requestId, deps);
  return null;
}
