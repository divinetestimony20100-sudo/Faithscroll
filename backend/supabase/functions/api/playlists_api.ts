import type { SupabaseClient, User } from "jsr:@supabase/supabase-js@2.45.4";
import { SIGNED_READ_SECONDS } from "./content_policy.ts";
import type { PlaylistItem } from "../../../../shared/playlist_contract.ts";

type Auth = { user: User; token: string; userClient: SupabaseClient };
type Deps = {
  admin: SupabaseClient;
  authenticate: (r: Request) => Promise<Auth>;
  reply: (r: Request, s: number, b: unknown, id: string) => Response;
  apiError: (s: number, c: string, m?: string) => Error;
};
type Row = Record<string, any>;
type Audience = "public" | "friends" | "only_me";
type Playlist = { id: string; owner_id: string; title: string; description: string; cover_asset_id: string | null; deleted_at: string | null };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
const IMAGE_FORMATS = ["video", "image", "carousel"];
const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
  "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm",
};

function fail(deps: Deps, status: number, code: string): never { throw deps.apiError(status, code); }
function validId(value: unknown): value is string { return typeof value === "string" && UUID_RE.test(value); }
function isAudience(value: unknown): value is Audience { return value === "public" || value === "friends" || value === "only_me"; }
async function readJson(req: Request, deps: Deps): Promise<Row> {
  const value = await req.json().catch(() => null);
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(deps, 400, "invalid_request");
  return value as Row;
}
async function requireTestProfile(user: User, deps: Deps): Promise<void> {
  const { data, error } = await deps.admin.from("profiles").select("id,account_kind,status,deleted_at").eq("id", user.id).maybeSingle();
  if (error) throw error;
  if (!data || data.account_kind !== "test" || data.status !== "active" || data.deleted_at) fail(deps, 403, "test_account_only");
}
async function requireEnabled(deps: Deps): Promise<void> {
  const { data, error } = await deps.admin.from("feature_flags").select("enabled").eq("key", "playlists").maybeSingle();
  if (error) throw error;
  if (data?.enabled !== true) fail(deps, 404, "feature_disabled");
}

// Pure policy predicates are exported for focused tests; data retrieval and the authoritative
// profile/relationship checks below always happen at request time.
export function playlistPrivacyAllows(privacy: Audience, viewerId: string, ownerId: string, authorVisible: boolean, mutual: boolean): boolean {
  if (viewerId === ownerId) return true;
  if (!authorVisible || privacy === "only_me") return false;
  return privacy === "public" || (privacy === "friends" && mutual);
}
export function postAudienceAllows(audience: Audience, viewerId: string, authorId: string, authorVisible: boolean, mutual: boolean): boolean {
  if (viewerId === authorId) return true;
  if (!authorVisible) return false;
  return audience === "public" || (audience === "friends" && mutual);
}
export function normalizeVisiblePlaylistItems<T extends { position: number }>(items: T[], isOwner: boolean): T[] {
  return isOwner ? items : items.map((item, position) => ({ ...item, position }));
}

async function authorVisible(viewerId: string, authorId: string, deps: Deps): Promise<boolean> {
  const { data, error } = await deps.admin.rpc("svc_can_view_feed_author", { p_viewer_id: viewerId, p_author_id: authorId });
  if (error) throw error; // An unavailable predicate never degrades to a permissive read.
  return data === true;
}
async function mutualFollow(viewerId: string, authorId: string, deps: Deps): Promise<boolean> {
  if (viewerId === authorId) return true;
  const { data: outgoing, error: outError } = await deps.admin.from("follows").select("follower_id")
    .eq("follower_id", viewerId).eq("followed_id", authorId).limit(1);
  if (outError) throw outError;
  if (!outgoing?.length) return false;
  const { data: incoming, error: inError } = await deps.admin.from("follows").select("follower_id")
    .eq("follower_id", authorId).eq("followed_id", viewerId).limit(1);
  if (inError) throw inError;
  return Boolean(incoming?.length);
}
async function playlistCanBeViewed(privacy: Audience, viewerId: string, ownerId: string, deps: Deps): Promise<boolean> {
  const { data: owner, error } = await deps.admin.from("profiles").select("account_kind,status,deleted_at").eq("id", ownerId).maybeSingle();
  if (error) throw error;
  if (!owner || owner.account_kind !== "test" || owner.status !== "active" || owner.deleted_at) return false;
  const visible = await authorVisible(viewerId, ownerId, deps);
  if (privacy === "friends" && visible && viewerId !== ownerId) {
    return playlistPrivacyAllows(privacy, viewerId, ownerId, visible, await mutualFollow(viewerId, ownerId, deps));
  }
  return playlistPrivacyAllows(privacy, viewerId, ownerId, visible, false);
}
async function postCanBeViewed(post: Row, viewerId: string, deps: Deps): Promise<boolean> {
  if (!post || post.status !== "published" || post.moderation_status !== "approved" || post.is_official === true) return false;
  if (!isAudience(post.audience) || !post.author_id) return false;
  const { data: author, error } = await deps.admin.from("profiles").select("id,account_kind,status,deleted_at")
    .eq("id", post.author_id).maybeSingle();
  if (error) throw error;
  if (!author || author.account_kind !== "test" || author.status !== "active" || author.deleted_at) return false;
  const visible = await authorVisible(viewerId, post.author_id, deps);
  if (!visible) return false;
  const mutual = post.audience === "friends" && viewerId !== post.author_id
    ? await mutualFollow(viewerId, post.author_id, deps)
    : viewerId === post.author_id;
  return postAudienceAllows(post.audience, viewerId, post.author_id, visible, mutual);
}
async function getPlaylist(id: string, deps: Deps): Promise<Playlist | null> {
  const { data, error } = await deps.admin.from("playlists")
    .select("id,owner_id,title,description,cover_asset_id,deleted_at").eq("id", id).maybeSingle();
  if (error) throw error;
  return (data as Playlist | null) ?? null;
}
async function playlistPrivacy(id: string, deps: Deps): Promise<Audience> {
  const { data, error } = await deps.admin.from("playlist_access").select("privacy").eq("playlist_id", id).maybeSingle();
  if (error) throw error;
  return isAudience(data?.privacy) ? data.privacy : "only_me"; // Missing policy is denied for non-owners.
}
async function ownedPlaylist(id: string, ownerId: string, deps: Deps): Promise<Playlist> {
  if (!validId(id)) fail(deps, 400, "invalid_playlist_id");
  const item = await getPlaylist(id, deps);
  if (!item || item.deleted_at || item.owner_id !== ownerId) fail(deps, 404, "playlist_not_found");
  return item;
}
async function postById(id: string, deps: Deps): Promise<Row | null> {
  const { data, error } = await deps.admin.from("content_posts")
    .select("id,author_id,format,title,caption,audience,status,moderation_status,is_official,published_at")
    .eq("id", id).maybeSingle();
  if (error) throw error;
  return data ?? null;
}
function validBoundAsset(asset: Row): boolean {
  const ext = EXT_BY_MIME[asset.expected_mime_type];
  return Boolean(ext && validId(asset.id) && validId(asset.post_id) && validId(asset.owner_id)
    && asset.owner_id && asset.owner_id === asset.post_author_id
    && new RegExp(`^staging/${asset.owner_id}/${asset.post_id}/${asset.id}(?:-[0-9a-f-]{36})?\\.${ext}$`, "i").test(asset.storage_path));
}
async function signedUrl(asset: Row, deps: Deps): Promise<string> {
  if (!validBoundAsset(asset)) fail(deps, 409, "media_storage_binding_invalid");
  const { data, error } = await deps.admin.storage.from("media").createSignedUrl(asset.storage_path, SIGNED_READ_SECONDS);
  if (error || !data?.signedUrl) fail(deps, 503, "media_unavailable");
  return data.signedUrl;
}
async function videoAsset(post: Row, deps: Deps): Promise<Row | null> {
  const { data, error } = await deps.admin.from("post_media_assets")
    .select("id,post_id,owner_id,media_kind,role,storage_path,expected_mime_type,status,signature_verified,duration_seconds")
    .eq("post_id", post.id).eq("owner_id", post.author_id).eq("media_kind", "video").eq("role", "primary")
    .eq("status", "ready").eq("signature_verified", true).order("display_order").limit(1).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const asset = { ...data, post_author_id: post.author_id };
  return data.expected_mime_type?.startsWith("video/") && validBoundAsset(asset) ? asset : null;
}
async function imageAsset(post: Row, assetId: string, deps: Deps): Promise<Row | null> {
  const { data, error } = await deps.admin.from("post_media_assets")
    .select("id,post_id,owner_id,media_kind,role,storage_path,expected_mime_type,status,signature_verified")
    .eq("id", assetId).eq("post_id", post.id).eq("owner_id", post.author_id).eq("media_kind", "image")
    .in("role", ["image", "poster"]).eq("status", "ready").eq("signature_verified", true).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const asset = { ...data, post_author_id: post.author_id };
  return data.expected_mime_type?.startsWith("image/") && validBoundAsset(asset) ? asset : null;
}
async function coverValue(playlist: Playlist, viewerId: string, deps: Deps): Promise<{ cover_asset_id: string | null; cover_url: string | null }> {
  if (!playlist.cover_asset_id) return { cover_asset_id: null, cover_url: null };
  const post = await postByIdFromAsset(playlist.cover_asset_id, deps);
  if (!post || !IMAGE_FORMATS.includes(post.format) || !await postCanBeViewed(post, viewerId, deps)) {
    return { cover_asset_id: null, cover_url: null };
  }
  const asset = await imageAsset(post, playlist.cover_asset_id, deps);
  if (!asset) return { cover_asset_id: null, cover_url: null };
  return { cover_asset_id: asset.id, cover_url: await signedUrl(asset, deps) };
}
async function postByIdFromAsset(assetId: string, deps: Deps): Promise<Row | null> {
  const { data: asset, error: assetError } = await deps.admin.from("post_media_assets").select("post_id")
    .eq("id", assetId).maybeSingle();
  if (assetError) throw assetError;
  if (!asset?.post_id) return null;
  return await postById(asset.post_id, deps);
}
async function playlistSummary(playlist: Playlist, privacy: Audience, viewerId: string, deps: Deps): Promise<Row> {
  const { data: entries, error } = await deps.admin.from("playlist_items").select("post_id")
    .eq("playlist_id", playlist.id).order("position").limit(100);
  if (error) throw error;
  let item_count = entries?.length ?? 0;
  if (viewerId !== playlist.owner_id) {
    item_count = 0;
    for (const entry of entries ?? []) {
      if (!entry.post_id) continue;
      const post = await postById(entry.post_id, deps);
      if (post?.format === "video" && await postCanBeViewed(post, viewerId, deps) && await videoAsset(post, deps)) item_count++;
    }
  }
  const cover = await coverValue(playlist, viewerId, deps);
  return { id: playlist.id, title: playlist.title, description: playlist.description, privacy, item_count, ...cover };
}
async function playlistCollection(ownerId: string, viewerId: string, ownOnly: boolean, deps: Deps): Promise<Row[]> {
  const { data, error } = await deps.admin.from("playlists")
    .select("id,owner_id,title,description,cover_asset_id,deleted_at")
    .eq("owner_id", ownerId).is("deleted_at", null).order("created_at", { ascending: false }).limit(50);
  if (error) throw error;
  const output: Row[] = [];
  for (const raw of data ?? []) {
    const playlist = raw as Playlist;
    const privacy = await playlistPrivacy(playlist.id, deps);
    if (!ownOnly && !await playlistCanBeViewed(privacy, viewerId, ownerId, deps)) continue;
    output.push(await playlistSummary(playlist, privacy, viewerId, deps));
  }
  return output;
}
async function playlistDetail(playlist: Playlist, privacy: Audience, viewerId: string, deps: Deps): Promise<Row> {
  const { data: entries, error } = await deps.admin.from("playlist_items")
    .select("id,position,post_id").eq("playlist_id", playlist.id).order("position").limit(100);
  if (error) throw error;
  const items: PlaylistItem[] = [];
  for (const entry of entries ?? []) {
    const unavailable = () => ({ id: entry.id, position: entry.position, available: false });
    if (!entry.post_id) { if (viewerId === playlist.owner_id) items.push(unavailable()); continue; }
    const post = await postById(entry.post_id, deps);
    if (!post || post.format !== "video" || !await postCanBeViewed(post, viewerId, deps)) {
      if (viewerId === playlist.owner_id) items.push(unavailable());
      continue;
    }
    const asset = await videoAsset(post, deps);
    if (!asset) { if (viewerId === playlist.owner_id) items.push(unavailable()); continue; }
    // No post text, identity, asset details or URL is exposed before all access and readiness checks pass.
    items.push({
      id: entry.id, position: entry.position, available: true, post_id: post.id,
      title: post.title, caption: post.caption, duration_seconds: asset.duration_seconds,
      video_url: await signedUrl(asset, deps),
    });
  }
  const visibleItems = normalizeVisiblePlaylistItems(items, viewerId === playlist.owner_id);
  const cover = await coverValue(playlist, viewerId, deps);
  return {
    id: playlist.id, title: playlist.title, description: playlist.description, privacy, item_count: visibleItems.length,
    cover_asset_id: cover.cover_asset_id, cover_url: cover.cover_url, items: visibleItems,
  };
}
async function eligibleVideos(viewerId: string, deps: Deps): Promise<Row[]> {
  const { data: posts, error } = await deps.admin.from("content_posts")
    .select("id,author_id,format,title,caption,audience,status,moderation_status,is_official")
    .eq("format", "video").eq("status", "published")
    .eq("moderation_status", "approved").eq("is_official", false)
    .order("published_at", { ascending: false }).limit(250);
  if (error) throw error;
  const result: Row[] = [];
  for (const post of posts ?? []) {
    if (!await postCanBeViewed(post, viewerId, deps)) continue;
    if (await videoAsset(post, deps)) result.push({ id: post.id, title: post.title, caption: post.caption });
    if (result.length >= 100) break;
  }
  return result;
}
async function eligibleCover(post: Row, assetId: string, viewerId: string, deps: Deps): Promise<Row | null> {
  if (!IMAGE_FORMATS.includes(post.format) || !await postCanBeViewed(post, viewerId, deps)) return null;
  const asset = await imageAsset(post, assetId, deps);
  return asset?.owner_id === viewerId ? asset : null;
}
async function availableCovers(viewerId: string, deps: Deps): Promise<Row[]> {
  const { data: posts, error } = await deps.admin.from("content_posts")
    .select("id,author_id,format,title,caption,audience,status,moderation_status,is_official")
    .eq("author_id", viewerId).in("format", IMAGE_FORMATS).eq("status", "published")
    .eq("moderation_status", "approved").eq("is_official", false)
    .order("published_at", { ascending: false }).limit(100);
  if (error) throw error;
  const result: Row[] = [];
  for (const post of posts ?? []) {
    if (!await postCanBeViewed(post, viewerId, deps)) continue;
    const { data: assets, error: assetError } = await deps.admin.from("post_media_assets")
      .select("id,post_id,owner_id,media_kind,role,storage_path,expected_mime_type,status,signature_verified")
      .eq("post_id", post.id).eq("owner_id", viewerId).eq("media_kind", "image").in("role", ["image", "poster"])
      .eq("status", "ready").eq("signature_verified", true).order("display_order").limit(12);
    if (assetError) throw assetError;
    for (const raw of assets ?? []) {
      const asset = { ...raw, post_author_id: post.author_id };
      if (!raw.expected_mime_type?.startsWith("image/") || !validBoundAsset(asset)) continue;
      result.push({ asset_id: raw.id, title: post.title || (raw.role === "poster" ? "Video cover" : "Image cover"), media_url: await signedUrl(asset, deps) });
    }
  }
  return result;
}

export async function handlePlaylistsApi(req: Request, path: string, method: string, requestId: string, deps: Deps): Promise<Response | null> {
  if (path !== "/v1/playlists" && !path.startsWith("/v1/playlists/")) return null;
  const { user } = await deps.authenticate(req);
  await requireTestProfile(user, deps);
  await requireEnabled(deps); // Checked for every route, including unknown playlist subpaths.

  if (path === "/v1/playlists/mine" && method === "GET") {
    return deps.reply(req, 200, { playlists: await playlistCollection(user.id, user.id, true, deps) }, requestId);
  }
  if (path === "/v1/playlists" && method === "POST") {
    const body = await readJson(req, deps);
    if (Object.keys(body).some((key) => !["title", "description", "privacy"].includes(key))
      || typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 80
      || body.description !== undefined && body.description !== null && (typeof body.description !== "string" || body.description.length > 1000)
      || body.privacy !== undefined && !isAudience(body.privacy)) fail(deps, 400, "invalid_playlist");
    const { data: id, error } = await deps.admin.rpc("svc_create_playlist", {
      p_owner_id: user.id, p_title: body.title.trim(), p_description: body.description ?? "", p_privacy: body.privacy ?? "only_me",
    });
    if (error) throw error;
    if (!id) fail(deps, 403, "test_account_only");
    const playlist = await getPlaylist(id, deps);
    if (!playlist) fail(deps, 500, "playlist_create_failed");
    return deps.reply(req, 201, { playlist: await playlistDetail(playlist, await playlistPrivacy(id, deps), user.id, deps) }, requestId);
  }
  if (path === "/v1/playlists/eligible-videos" && method === "GET") {
    return deps.reply(req, 200, { videos: await eligibleVideos(user.id, deps) }, requestId);
  }
  if (path === "/v1/playlists/covers" && method === "GET") {
    return deps.reply(req, 200, { covers: await availableCovers(user.id, deps) }, requestId);
  }
  const profileMatch = path.match(/^\/v1\/playlists\/profile\/([^/]+)$/);
  if (profileMatch && method === "GET") {
    let username = "";
    try { username = decodeURIComponent(profileMatch[1]).replace(/^@/, "").toLowerCase(); } catch { fail(deps, 404, "profile_not_found"); }
    if (!USERNAME_RE.test(username)) fail(deps, 404, "profile_not_found");
    const { data: target, error } = await deps.admin.from("profiles").select("id,username,account_kind,status,deleted_at")
      .eq("username", username).maybeSingle();
    if (error) throw error;
    if (!target || target.account_kind !== "test" || target.status !== "active" || target.deleted_at
      || !await authorVisible(user.id, target.id, deps)) return deps.reply(req, 200, { playlists: [] }, requestId);
    return deps.reply(req, 200, { playlists: await playlistCollection(target.id, user.id, false, deps) }, requestId);
  }

  const itemDelete = path.match(/^\/v1\/playlists\/([0-9a-f-]+)\/items\/([0-9a-f-]+)$/i);
  if (itemDelete && method === "DELETE") {
    const playlist = await ownedPlaylist(itemDelete[1], user.id, deps);
    if (!validId(itemDelete[2])) fail(deps, 400, "invalid_playlist_item_id");
    const { data, error } = await deps.admin.rpc("svc_remove_playlist_item", {
      p_playlist_id: playlist.id, p_owner_id: user.id, p_item_id: itemDelete[2],
    });
    if (error) throw error;
    if (data !== true) fail(deps, 404, "playlist_item_not_found");
    return deps.reply(req, 200, { removed: true }, requestId);
  }
  const itemsRoute = path.match(/^\/v1\/playlists\/([0-9a-f-]+)\/items$/i);
  if (itemsRoute && method === "POST") {
    const playlist = await ownedPlaylist(itemsRoute[1], user.id, deps);
    const body = await readJson(req, deps);
    if (!validId(body.post_id) || Object.keys(body).some((key) => key !== "post_id")) fail(deps, 400, "invalid_post_id");
    const post = await postById(body.post_id, deps);
    if (!post || post.format !== "video" || !await postCanBeViewed(post, user.id, deps) || !await videoAsset(post, deps)) {
      fail(deps, 409, "video_not_eligible");
    }
    const { data: itemId, error } = await deps.admin.rpc("svc_append_playlist_item", {
      p_playlist_id: playlist.id, p_owner_id: user.id, p_post_id: post.id,
    });
    if (error) throw error;
    if (!itemId) fail(deps, 404, "playlist_not_found");
    const { data: item, error: itemError } = await deps.admin.from("playlist_items").select("id,post_id,position")
      .eq("id", itemId).maybeSingle();
    if (itemError) throw itemError;
    if (!item) fail(deps, 500, "playlist_item_create_failed");
    return deps.reply(req, 201, { item: { id: item.id, post_id: item.post_id, position: item.position, available: true } }, requestId);
  }
  const orderRoute = path.match(/^\/v1\/playlists\/([0-9a-f-]+)\/order$/i);
  if (orderRoute && method === "PUT") {
    const playlist = await ownedPlaylist(orderRoute[1], user.id, deps);
    const body = await readJson(req, deps);
    if (!Array.isArray(body.item_ids) || body.item_ids.length > 100 || body.item_ids.some((v: unknown) => !validId(v))
      || new Set(body.item_ids).size !== body.item_ids.length || Object.keys(body).some((key) => key !== "item_ids")) fail(deps, 400, "invalid_order");
    const { data, error } = await deps.admin.rpc("svc_reorder_playlist_items", {
      p_playlist_id: playlist.id, p_owner_id: user.id, p_item_ids: body.item_ids,
    });
    if (error) throw error;
    if (data !== true) fail(deps, 400, "invalid_order");
    return deps.reply(req, 200, { item_ids: body.item_ids }, requestId);
  }
  const orderMatch = path.match(/^\/v1\/playlists\/([0-9a-f-]+)\/order$/i);
  if (orderMatch) fail(deps, 405, "method_not_allowed");
  if (itemDelete || itemsRoute) fail(deps, 405, "method_not_allowed");

  const idMatch = path.match(/^\/v1\/playlists\/([0-9a-f-]+)$/i);
  if (idMatch) {
    const id = idMatch[1];
    if (!validId(id)) fail(deps, 400, "invalid_playlist_id");
    if (method === "GET") {
      const playlist = await getPlaylist(id, deps);
      if (!playlist || playlist.deleted_at) fail(deps, 404, "playlist_not_found");
      const privacy = await playlistPrivacy(id, deps);
      if (!await playlistCanBeViewed(privacy, user.id, playlist.owner_id, deps)) fail(deps, 404, "playlist_not_found");
      return deps.reply(req, 200, { playlist: await playlistDetail(playlist, privacy, user.id, deps) }, requestId);
    }
    if (method === "PATCH") {
      const playlist = await ownedPlaylist(id, user.id, deps);
      const body = await readJson(req, deps);
      const keys = Object.keys(body);
      if (!keys.length || keys.some((key) => !["title", "description", "privacy", "cover_asset_id"].includes(key))) fail(deps, 400, "invalid_playlist_patch");
      if (body.title !== undefined && (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 80)) fail(deps, 400, "invalid_playlist_title");
      if (body.description !== undefined && (typeof body.description !== "string" || body.description.length > 1000)) fail(deps, 400, "invalid_playlist_description");
      if (body.privacy !== undefined && !isAudience(body.privacy)) fail(deps, 400, "invalid_playlist_privacy");
      let coverId: string | null = null;
      if (body.cover_asset_id !== undefined && body.cover_asset_id !== null) {
        if (!validId(body.cover_asset_id)) fail(deps, 400, "invalid_cover_asset_id");
        const post = await postByIdFromAsset(body.cover_asset_id, deps);
        if (!post || !await eligibleCover(post, body.cover_asset_id, user.id, deps)) fail(deps, 404, "cover_not_found");
        coverId = body.cover_asset_id;
      }
      const { data, error } = await deps.admin.rpc("svc_update_playlist", {
        p_playlist_id: playlist.id, p_owner_id: user.id,
        p_has_title: body.title !== undefined, p_title: body.title === undefined ? null : body.title.trim(),
        p_has_description: body.description !== undefined, p_description: body.description ?? null,
        p_has_privacy: body.privacy !== undefined, p_privacy: body.privacy ?? null,
        p_has_cover: body.cover_asset_id !== undefined, p_cover_asset_id: coverId,
      });
      if (error) throw error;
      if (data !== true) fail(deps, 404, "playlist_not_found");
      const updated = await getPlaylist(id, deps);
      const privacy = await playlistPrivacy(id, deps);
      return deps.reply(req, 200, { playlist: await playlistDetail(updated!, privacy, user.id, deps) }, requestId);
    }
    if (method === "DELETE") {
      const playlist = await ownedPlaylist(id, user.id, deps);
      const { data, error } = await deps.admin.from("playlists").update({ deleted_at: new Date().toISOString() })
        .eq("id", playlist.id).eq("owner_id", user.id).is("deleted_at", null).select("id").maybeSingle();
      if (error) throw error;
      if (!data) fail(deps, 404, "playlist_not_found");
      return deps.reply(req, 200, { deleted: true }, requestId);
    }
    fail(deps, 405, "method_not_allowed");
  }
  if (path === "/v1/playlists" || path === "/v1/playlists/mine" || path === "/v1/playlists/eligible-videos" || path === "/v1/playlists/covers" || profileMatch) {
    fail(deps, 405, "method_not_allowed");
  }
  fail(deps, 404, "not_found");
}
