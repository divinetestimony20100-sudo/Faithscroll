import type { SupabaseClient, User } from "jsr:@supabase/supabase-js@2.45.4";
import { checkFileSignature, MAX_MEDIA_BYTES, SIGNED_READ_SECONDS, SIGNED_UPLOAD_SECONDS } from "./content_policy.ts";

type Auth = { user: User; token: string; userClient: SupabaseClient };
type Deps = { admin: SupabaseClient; authenticate: (r: Request) => Promise<Auth>; requireOwnerAal2: (u: User, t: string) => Promise<void>; reply: (r: Request, s: number, b: unknown, id: string) => Response; apiError: (s: number, c: string, m?: string) => Error };
type Row = Record<string, any>;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MIME: Record<string, string> = { "image/jpeg":"jpg", "image/png":"png", "image/webp":"webp", "image/gif":"gif", "video/mp4":"mp4", "video/quicktime":"mov", "video/webm":"webm", "audio/mpeg":"mp3", "audio/mp4":"m4a", "audio/aac":"aac", "audio/wav":"wav" };
const MAX_SLIDES = 10;
const fail = (d: Deps, s: number, c: string): never => { throw d.apiError(s, c); };
async function body(r: Request, d: Deps): Promise<Row> { const v = await r.json().catch(() => null); if (!v || typeof v !== "object" || Array.isArray(v)) fail(d, 400, "invalid_request"); return v; }
async function profile(u: User, d: Deps) { const { data, error } = await d.admin.from("profiles").select("id,account_kind,status").eq("id", u.id).maybeSingle(); if (error) throw error; if (!data || data.account_kind !== "test" || data.status !== "active") fail(d, 403, "test_account_only"); }
async function enabled(d: Deps) { const { data, error } = await d.admin.from("feature_flags").select("enabled").eq("key", "stories").maybeSingle(); if (error) throw error; if (data?.enabled !== true) fail(d, 404, "feature_disabled"); }
async function story(id: string, d: Deps): Promise<Row> { if (!ID.test(id)) fail(d, 400, "invalid_story_id"); const { data, error } = await d.admin.from("stories").select("*").eq("id", id).maybeSingle(); if (error) throw error; if (!data) fail(d, 404, "story_not_found"); return data; }
function editable(s: Row, d: Deps) { if (s.status !== "draft" && s.status !== "uploading") fail(d, 409, "story_not_editable"); }
function validStickers(v: unknown): boolean { if (v === undefined) return true; if (!Array.isArray(v) || v.length > 20) return false; return v.every((item: unknown) => { if (!item || typeof item !== "object") return false; const x = item as Row; return typeof x.emoji === "string" && x.emoji.length > 0 && x.emoji.length <= 16 && typeof x.x === "number" && Number.isFinite(x.x) && x.x >= 0 && x.x <= 1 && typeof x.y === "number" && Number.isFinite(x.y) && x.y >= 0 && x.y <= 1 && typeof x.rotation === "number" && Number.isFinite(x.rotation) && x.rotation >= -180 && x.rotation <= 180; }); }
async function allowed(viewer: string, author: string, audience: string, d: Deps): Promise<boolean> { const { data, error } = await d.admin.rpc("svc_can_view_feed_author", { p_viewer_id: viewer, p_author_id: author }); if (error) throw error; if (data !== true) return false; if (viewer === author || audience === "public") return true; const { data: follows, error: fe } = await d.admin.from("follows").select("follower_id").eq("follower_id", viewer).eq("followed_id", author).limit(1); if (fe) throw fe; if (!follows?.length) return false; if (audience === "followers") return true; const { data: reverse, error: re } = await d.admin.from("follows").select("follower_id").eq("follower_id", author).eq("followed_id", viewer).limit(1); if (re) throw re; return Boolean(reverse?.length); }
async function launchAllowed(d: Deps): Promise<boolean> { const { data, error } = await d.admin.from("launch_control").select("legal_status,cameroon_processing,transfer_authorisation,dpia_completed,processing_register_completed").eq("id", 1).single(); if (error) throw error; return Boolean(data && data.legal_status === "approved" && data.cameroon_processing === "authorised" && data.transfer_authorisation === "authorised" && data.dpia_completed === true && data.processing_register_completed === true); }
function bound(a: Row, s: Row) { return ID.test(a.id) && a.owner_id === s.author_id && a.story_id === s.id && a.slide_id && a.storage_path === `staging/${a.owner_id}/${s.id}/${a.slide_id}/${a.id}.${MIME[a.expected_mime_type]}`; }
async function signed(a: Row, s: Row, d: Deps): Promise<string> { if (!bound(a, s) || a.status !== "ready" || a.signature_verified !== true) return fail(d, 409, "media_not_ready"); const { data, error } = await d.admin.storage.from("media").createSignedUrl(a.storage_path, SIGNED_READ_SECONDS); if (error || !data?.signedUrl) return fail(d, 503, "media_unavailable"); return data.signedUrl; }
async function currentAsset(slideId: string, d: Deps): Promise<Row | null> { const { data, error } = await d.admin.from("story_assets").select("*").eq("slide_id", slideId).eq("status", "ready").eq("signature_verified", true).order("created_at", { ascending: false }).limit(1).maybeSingle(); if (error) throw error; return data ?? null; }
async function profileCanViewStory(s: Row, viewer: string, d: Deps, highlight = false): Promise<boolean> {
  if (s.moderation_status !== "approved" || s.status === "removed" || s.status === "rejected") return false;
  if (highlight && !["active", "expired"].includes(s.status)) return false;
  if (!highlight && (s.status !== "active" || !s.expires_at || Date.parse(s.expires_at) <= Date.now())) return false;
  if (s.is_official) return s.status === "active" && s.moderation_status === "approved" && (!s.expires_at || Date.parse(s.expires_at) > Date.now());
  const { data, error } = await d.admin.from("profiles").select("account_kind,status").eq("id", s.author_id).maybeSingle(); if (error) throw error;
  if (!data || data.account_kind !== "test" || data.status !== "active") return false;
  return allowed(viewer, s.author_id, s.audience, d);
}
async function serializeStory(s: Row, viewer: string, d: Deps, highlight = false, ownerReview = false): Promise<Row | null> {
  if (!ownerReview && !await profileCanViewStory(s, viewer, d, highlight)) return null;
  const { data: slides, error } = await d.admin.from("story_slides").select("id,story_id,slide_order,kind,text_content,background,stickers,scripture_reference").eq("story_id", s.id).order("slide_order").limit(MAX_SLIDES); if (error) throw error;
  const output: Row[] = [];
  for (const slide of slides ?? []) {
    const asset = await currentAsset(slide.id, d);
    if (asset && !bound(asset, s)) fail(d, 409, "media_storage_binding_invalid");
    if (slide.kind !== "text" && !asset) { if (!ownerReview) continue; output.push({ ...slide, type: slide.kind, asset: null, media_url: null }); continue; }
    const mediaUrl = asset ? await signed(asset, s, d) : null;
    output.push({ ...slide, type: slide.kind, asset: asset ? { id: asset.id, status: asset.status, mime_type: asset.expected_mime_type, url: mediaUrl } : null, media_url: mediaUrl });
  }
  return { id: s.id, author_id: s.author_id, audience: s.audience, status: s.status, moderation_status: s.moderation_status, expires_at: s.expires_at, is_official: s.is_official, published_at: s.published_at, slides: output };
}
async function uploadGrant(req: Request, slide: Row, s: Row, userId: string, mime: unknown, size: unknown, d: Deps, requestId: string, existingAssetId?: string) {
  const mimeType = typeof mime === "string" ? mime : "";
  if (!MIME[mimeType] || !Number.isSafeInteger(size) || (size as number) < 1 || (size as number) > MAX_MEDIA_BYTES) fail(d, 400, "media_descriptor_invalid");
  const kind = mimeType.startsWith("image/") ? "image" : mimeType.startsWith("video/") ? "video" : "audio"; if (kind !== slide.kind) fail(d, 400, "media_kind_mismatch");
  const assetId = existingAssetId ?? crypto.randomUUID(); const path = `staging/${userId}/${s.id}/${slide.id}/${assetId}.${MIME[mimeType]}`; const expiry = new Date(Date.now() + SIGNED_UPLOAD_SECONDS * 1000).toISOString();
  const values = { id: assetId, story_id: s.id, slide_id: slide.id, owner_id: userId, media_kind: kind, storage_path: path, expected_mime_type: mimeType, expected_size_bytes: size, actual_mime_type: null, actual_size_bytes: null, signature_verified: false, status: "upload_pending", upload_expires_at: expiry };
  const result = existingAssetId ? await d.admin.from("story_assets").update(values).eq("id", assetId).eq("owner_id", userId).select("id").single() : await d.admin.from("story_assets").insert(values).select("id").single();
  if (result.error) throw result.error;
  const { data, error } = await d.admin.storage.from("media").createSignedUploadUrl(path, { upsert: false }); if (error || !data) { await d.admin.from("story_assets").update({ status: "failed" }).eq("id", assetId).eq("owner_id", userId); return fail(d, 503, "upload_service_unavailable"); }
  return d.reply(req, 201, { asset_id: assetId, signed_url: data.signedUrl, expires_at: expiry, maximum_bytes: MAX_MEDIA_BYTES }, requestId);
}
async function updateStoryAssetStatus(assetId: string, ownerId: string, status: string, d: Deps) { const { error } = await d.admin.from("story_assets").update({ status }).eq("id", assetId).eq("owner_id", ownerId); if (error) throw error; }
async function submitStory(s: Row, d: Deps): Promise<void> {
  if (s.status !== "draft" && s.status !== "uploading") fail(d, 409, "story_not_submittable");
  const { data: slides, error } = await d.admin.from("story_slides").select("id,kind").eq("story_id", s.id).order("slide_order").limit(MAX_SLIDES); if (error) throw error;
  if (!slides?.length || slides.length > MAX_SLIDES) fail(d, 409, "story_slide_count_invalid");
  for (const slide of slides) { if (slide.kind === "text") continue; const asset = await currentAsset(slide.id, d); if (!asset || !bound(asset, s)) fail(d, 409, "media_processing"); }
  const { error: ue } = await d.admin.from("stories").update({ status: "pending_review", submitted_at: new Date().toISOString() }).eq("id", s.id).eq("author_id", s.author_id); if (ue) throw ue;
}
async function getHighlight(h: Row, viewer: string, d: Deps, publicRead: boolean): Promise<Row | null> {
  const { data: items, error } = await d.admin.from("story_highlight_items").select("story_id,display_order").eq("highlight_id", h.id).eq("owner_id", h.owner_id).order("display_order").limit(100); if (error) throw error;
  const stories: Row[] = [];
  for (const item of items ?? []) { const s = await story(item.story_id, d); const value = await serializeStory(s, viewer, d, true); if (value) stories.push({ story_id: s.id, display_order: item.display_order, story: value }); }
  return { id: h.id, title: h.title, display_order: h.display_order, items: stories };
}
async function ownedHighlight(id: string, ownerId: string, d: Deps): Promise<Row> { const { data, error } = await d.admin.from("story_highlights").select("id,owner_id,title,display_order").eq("id", id).maybeSingle(); if (error) throw error; if (!data || data.owner_id !== ownerId) return fail(d, 404, "highlight_not_found"); return data; }

export async function handleStoriesApi(req: Request, path: string, method: string, requestId: string, deps: Deps): Promise<Response | null> {
  const ownerPath = path.startsWith("/v1/owner/stories");
  if (!path.startsWith("/v1/stories") && !ownerPath) return null;
  const { user, token } = await deps.authenticate(req);
  if (ownerPath) await deps.requireOwnerAal2(user, token); else { await enabled(deps); await profile(user, deps); }
  if (ownerPath) {
    if (path === "/v1/owner/stories" && method === "GET") {
      const { data, error } = await deps.admin.from("stories").select("*").or("status.eq.pending_review,is_official.eq.true").order("created_at", { ascending: false }).limit(100); if (error) throw error;
      const stories: Row[] = []; for (const s of data ?? []) { const item = await serializeStory(s, user.id, deps, false, true); if (item) stories.push(item); }
      const { data: lc, error: le } = await deps.admin.from("launch_control").select("legal_status").eq("id", 1).single(); if (le) throw le;
      return deps.reply(req, 200, { stories, legal_status: lc.legal_status, publication_allowed: await launchAllowed(deps) }, requestId);
    }
    if (path === "/v1/owner/stories" && method === "POST") {
      if (!await launchAllowed(deps)) fail(deps, 423, "legal_hold"); await enabled(deps);
      const b = await body(req, deps); if (typeof b.idempotency_key !== "string" || !ID.test(b.idempotency_key)) fail(deps, 400, "idempotency_key_required");
      const { data, error } = await deps.admin.from("stories").insert({ author_id: user.id, audience: "public", is_official: true, idempotency_key: b.idempotency_key }).select("id,author_id,audience,status,is_official").single(); if (error) throw error;
      return deps.reply(req, 201, { story: data }, requestId);
    }
    const ownerSubmit = path.match(/^\/v1\/owner\/stories\/([\w-]+)\/submit$/);
    if (ownerSubmit && method === "POST") {
      if (!await launchAllowed(deps)) fail(deps, 423, "legal_hold"); await enabled(deps);
      const s = await story(ownerSubmit[1], deps); if (!s.is_official || s.author_id !== user.id) fail(deps, 404, "story_not_found"); await submitStory(s, deps);
      return deps.reply(req, 202, { story_id: s.id, status: "pending_review" }, requestId);
    }
    const review = path.match(/^\/v1\/owner\/stories\/([\w-]+)\/review$/);
    if (review && method === "POST") {
      const s = await story(review[1], deps); if (s.status !== "pending_review") fail(deps, 409, "story_not_pending_review"); if (s.author_id === user.id) fail(deps, 403, "reviewer_must_differ");
      const b = await body(req, deps); if (b.decision !== "approved" && b.decision !== "rejected") fail(deps, 400, "invalid_decision");
      if (b.decision === "approved" && s.is_official && !await launchAllowed(deps)) fail(deps, 423, "legal_hold");
      const { error: ae } = await deps.admin.from("story_review_audit").insert({ story_id: s.id, reviewer_id: user.id, creator_id: s.author_id, decision: b.decision, request_id: requestId }); if (ae) throw ae;
      const fields = b.decision === "rejected" ? { status: "rejected", moderation_status: "rejected" } : { status: "active", moderation_status: "approved", published_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString() };
      const { error } = await deps.admin.from("stories").update(fields).eq("id", s.id); if (error) throw error;
      return deps.reply(req, 200, { story_id: s.id, ...fields }, requestId);
    }
    return null;
  }

  if (path === "/v1/stories" && method === "POST") {
    const b = await body(req, deps); if (!["public", "followers", "friends"].includes(b.audience) || typeof b.idempotency_key !== "string" || !ID.test(b.idempotency_key)) fail(deps, 400, "invalid_story");
    const { data, error } = await deps.admin.from("stories").insert({ author_id: user.id, audience: b.audience, idempotency_key: b.idempotency_key }).select("id,author_id,audience,status,created_at").single(); if (error) throw error;
    return deps.reply(req, 201, { story: data }, requestId);
  }
  if (path === "/v1/stories/mine" && method === "GET") {
    const { data, error } = await deps.admin.from("stories").select("*").eq("author_id", user.id).eq("is_official", false).order("created_at", { ascending: false }).limit(30); if (error) throw error;
    const stories: Row[] = []; for (const s of data ?? []) { const result = await serializeStory(s, user.id, deps, true, true); if (result) stories.push(result); }
    return deps.reply(req, 200, { stories }, requestId);
  }
  if (path === "/v1/stories/feed" && method === "GET") {
    const { data, error } = await deps.admin.from("stories").select("*").eq("status", "active").eq("moderation_status", "approved").gt("expires_at", new Date().toISOString()).order("published_at", { ascending: false }).limit(100); if (error) throw error;
    const stories: Row[] = []; for (const s of data ?? []) { const result = await serializeStory(s, user.id, deps); if (result) stories.push(result); }
    return deps.reply(req, 200, { stories }, requestId);
  }
  const publicHighlight = path.match(/^\/v1\/stories\/highlights\/([^/]+)$/);
  if (publicHighlight && publicHighlight[1] !== "mine" && publicHighlight[1] !== "reorder" && method === "GET") {
    const username = decodeURIComponent(publicHighlight[1]).replace(/^@/, "").toLowerCase(); const { data: author, error: pe } = await deps.admin.from("profiles").select("id,username,account_kind,status").eq("username", username).maybeSingle(); if (pe) throw pe;
    if (!author || author.account_kind !== "test" || author.status !== "active" || !await allowed(user.id, author.id, "public", deps)) return deps.reply(req, 200, { highlights: [] }, requestId);
    const { data, error } = await deps.admin.from("story_highlights").select("id,title,display_order,owner_id").eq("owner_id", author.id).order("display_order").limit(50); if (error) throw error;
    const highlights: Row[] = []; for (const h of data ?? []) { const value = await getHighlight(h, user.id, deps, true); if (value) highlights.push(value); }
    return deps.reply(req, 200, { highlights }, requestId);
  }
  if (path === "/v1/stories/highlights/mine" && method === "GET") {
    const { data, error } = await deps.admin.from("story_highlights").select("id,title,display_order,owner_id").eq("owner_id", user.id).order("display_order").limit(50); if (error) throw error;
    const highlights: Row[] = []; for (const h of data ?? []) { const value = await getHighlight(h, user.id, deps, false); if (value) highlights.push(value); }
    return deps.reply(req, 200, { highlights }, requestId);
  }
  if (path === "/v1/stories/highlights" && method === "POST") {
    const b = await body(req, deps); if (typeof b.title !== "string" || !b.title.trim() || b.title.trim().length > 80) fail(deps, 400, "invalid_highlight");
    const { count, error: ce } = await deps.admin.from("story_highlights").select("id", { count: "exact", head: true }).eq("owner_id", user.id); if (ce) throw ce; if ((count ?? 0) >= 50) fail(deps, 409, "highlight_limit");
    const { data, error } = await deps.admin.from("story_highlights").insert({ owner_id: user.id, title: b.title.trim(), display_order: count ?? 0 }).select("id,title,display_order").single(); if (error) throw error;
    return deps.reply(req, 201, { highlight: { ...data, items: [] } }, requestId);
  }
  if (path === "/v1/stories/highlights/reorder" && method === "PATCH") {
    const b = await body(req, deps); if (!Array.isArray(b.highlight_ids) || b.highlight_ids.length > 50 || b.highlight_ids.some((v: unknown) => typeof v !== "string" || !ID.test(v)) || new Set(b.highlight_ids).size !== b.highlight_ids.length) fail(deps, 400, "invalid_order");
    const { data, error } = await deps.admin.rpc("svc_reorder_story_highlights", { p_owner_id: user.id, p_highlight_ids: b.highlight_ids }); if (error) throw error; if (data !== true) fail(deps, 400, "invalid_order");
    return deps.reply(req, 200, { highlight_ids: b.highlight_ids }, requestId);
  }
  const addHighlight = path.match(/^\/v1\/stories\/highlights\/([\w-]+)\/items$/);
  if (addHighlight && method === "POST") {
    const h = await ownedHighlight(addHighlight[1], user.id, deps); const b = await body(req, deps); if (typeof b.story_id !== "string" || !ID.test(b.story_id)) fail(deps, 400, "invalid_story_id");
    const s = await story(b.story_id, deps); if (s.author_id !== user.id || s.is_official || s.moderation_status !== "approved" || !["active", "expired"].includes(s.status)) fail(deps, 404, "story_not_eligible");
    const { count, error: ce } = await deps.admin.from("story_highlight_items").select("story_id", { count: "exact", head: true }).eq("highlight_id", h.id); if (ce) throw ce; if ((count ?? 0) >= 100) fail(deps, 409, "highlight_item_limit");
    const { error } = await deps.admin.from("story_highlight_items").insert({ highlight_id: h.id, owner_id: user.id, story_id: s.id, display_order: count ?? 0 }); if (error) throw error;
    return deps.reply(req, 201, { story_id: s.id }, requestId);
  }
  const removeItem = path.match(/^\/v1\/stories\/highlights\/([\w-]+)\/items\/([\w-]+)$/);
  if (removeItem && method === "DELETE") {
    const h = await ownedHighlight(removeItem[1], user.id, deps); if (!ID.test(removeItem[2])) fail(deps, 400, "invalid_story_id");
    const { data, error } = await deps.admin.from("story_highlight_items").delete().eq("highlight_id", h.id).eq("owner_id", user.id).eq("story_id", removeItem[2]).select("story_id").maybeSingle(); if (error) throw error; if (!data) fail(deps, 404, "highlight_item_not_found");
    const { data: items, error: ie } = await deps.admin.from("story_highlight_items").select("story_id").eq("highlight_id", h.id).eq("owner_id", user.id).order("display_order"); if (ie) throw ie;
    for (let i = 0; i < (items ?? []).length; i++) { const { error: ue } = await deps.admin.from("story_highlight_items").update({ display_order: i }).eq("highlight_id", h.id).eq("owner_id", user.id).eq("story_id", items[i].story_id); if (ue) throw ue; }
    return deps.reply(req, 200, { removed: true }, requestId);
  }
  const reorderItems = path.match(/^\/v1\/stories\/highlights\/([\w-]+)\/reorder$/);
  if (reorderItems && method === "PATCH") {
    const h = await ownedHighlight(reorderItems[1], user.id, deps); const b = await body(req, deps); if (!Array.isArray(b.story_ids) || b.story_ids.length > 100 || b.story_ids.some((v: unknown) => typeof v !== "string" || !ID.test(v)) || new Set(b.story_ids).size !== b.story_ids.length) fail(deps, 400, "invalid_order");
    const { data, error } = await deps.admin.rpc("svc_reorder_story_highlight_items", { p_highlight_id: h.id, p_owner_id: user.id, p_story_ids: b.story_ids }); if (error) throw error; if (data !== true) fail(deps, 400, "invalid_order");
    return deps.reply(req, 200, { story_ids: b.story_ids }, requestId);
  }
  const editHighlight = path.match(/^\/v1\/stories\/highlights\/([\w-]+)$/);
  if (editHighlight && method === "PATCH") {
    await ownedHighlight(editHighlight[1], user.id, deps); const b = await body(req, deps); if (typeof b.title !== "string" || !b.title.trim() || b.title.trim().length > 80) fail(deps, 400, "invalid_highlight");
    const { data, error } = await deps.admin.from("story_highlights").update({ title: b.title.trim() }).eq("id", editHighlight[1]).eq("owner_id", user.id).select("id,title,display_order").single(); if (error) throw error;
    return deps.reply(req, 200, { highlight: { ...data, items: [] } }, requestId);
  }
  const slideEdit = path.match(/^\/v1\/stories\/([\w-]+)\/slides\/([\w-]+)$/);
  if (slideEdit && (method === "PATCH" || method === "DELETE")) {
    const s = await story(slideEdit[1], deps); if (s.author_id !== user.id) fail(deps, 404, "story_not_found"); editable(s, deps);
    const { data: slide, error: se } = await deps.admin.from("story_slides").select("id,story_id,slide_order,kind,text_content,stickers,scripture_reference").eq("id", slideEdit[2]).eq("story_id", s.id).maybeSingle(); if (se) throw se; if (!slide) throw deps.apiError(404, "slide_not_found");
    if (method === "PATCH") {
      const b = await body(req, deps); const patch: Row = {};
      if (b.kind !== undefined || b.type !== undefined) { const kind = b.kind ?? b.type; if (!["text", "image", "video", "audio"].includes(kind)) fail(deps, 400, "invalid_slide"); if (kind !== slide.kind) { const { data: assets, error } = await deps.admin.from("story_assets").select("id").eq("slide_id", slide.id).limit(1); if (error) throw error; if (assets?.length) fail(deps, 409, "slide_media_exists"); } patch.kind = kind; }
      if (b.text_content !== undefined) { if (b.text_content !== null && (typeof b.text_content !== "string" || b.text_content.length > 5000)) fail(deps, 400, "invalid_slide"); patch.text_content = b.text_content; }
      if (b.scripture_reference !== undefined) { if (b.scripture_reference !== null && (typeof b.scripture_reference !== "string" || b.scripture_reference.length > 120)) fail(deps, 400, "invalid_slide"); patch.scripture_reference = b.scripture_reference; }
      if (b.background !== undefined) { if (b.background !== null && (typeof b.background !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(b.background))) fail(deps, 400, "invalid_slide"); patch.background = b.background; }
      if (b.stickers !== undefined) { if (!validStickers(b.stickers)) fail(deps, 400, "invalid_slide"); patch.stickers = b.stickers; }
      if (!Object.keys(patch).length) fail(deps, 400, "empty_slide_patch");
      const { data, error } = await deps.admin.from("story_slides").update(patch).eq("id", slide.id).eq("story_id", s.id).select("id,story_id,slide_order,kind,text_content,background,stickers,scripture_reference").single(); if (error) throw error;
      return deps.reply(req, 200, { slide: { ...data, type: data.kind } }, requestId);
    }
    const { data: assets, error: ae } = await deps.admin.from("story_assets").select("storage_path").eq("slide_id", slide.id); if (ae) throw ae;
    const paths = (assets ?? []).map((a: Row) => a.storage_path).filter((p: unknown) => typeof p === "string"); if (paths.length) { const { error } = await deps.admin.storage.from("media").remove(paths); if (error) fail(deps, 503, "media_cleanup_failed"); }
    const { error: de } = await deps.admin.from("story_slides").delete().eq("id", slide.id).eq("story_id", s.id); if (de) throw de;
    const { data: remaining, error: re } = await deps.admin.from("story_slides").select("id,slide_order").eq("story_id", s.id).order("slide_order"); if (re) throw re;
    for (let i = 0; i < (remaining ?? []).length; i++) { if (remaining[i].slide_order === i) continue; const { error } = await deps.admin.from("story_slides").update({ slide_order: i }).eq("id", remaining[i].id); if (error) throw error; }
    return deps.reply(req, 200, { deleted: true }, requestId);
  }
  const createSlide = path.match(/^\/v1\/stories\/([\w-]+)\/slides$/);
  if (createSlide && method === "POST") {
    const s = await story(createSlide[1], deps); if (s.author_id !== user.id) fail(deps, 404, "story_not_found"); editable(s, deps); const b = await body(req, deps); const kind = b.kind ?? b.type;
    if (!["text", "image", "video", "audio"].includes(kind) || !validStickers(b.stickers) || typeof b.text_content === "string" && b.text_content.length > 5000 || typeof b.scripture_reference === "string" && b.scripture_reference.length > 120 || b.background !== undefined && b.background !== null && (typeof b.background !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(b.background))) fail(deps, 400, "invalid_slide");
    const { count, error: ce } = await deps.admin.from("story_slides").select("id", { count: "exact", head: true }).eq("story_id", s.id); if (ce) throw ce; if ((count ?? 0) >= MAX_SLIDES) fail(deps, 409, "slide_limit");
    const { data, error } = await deps.admin.from("story_slides").insert({ story_id: s.id, slide_order: count ?? 0, kind, text_content: b.text_content ?? null, background: b.background ?? null, stickers: b.stickers ?? [], scripture_reference: b.scripture_reference ?? null }).select("id,story_id,slide_order,kind,text_content,background,stickers,scripture_reference").single(); if (error) throw error;
    return deps.reply(req, 201, { slide: { ...data, type: data.kind } }, requestId);
  }
  const upload = path.match(/^\/v1\/stories\/slides\/([\w-]+)\/uploads$/);
  if (upload && method === "POST") {
    const { data: slide, error } = await deps.admin.from("story_slides").select("id,story_id,kind").eq("id", upload[1]).maybeSingle(); if (error) throw error; if (!slide) throw deps.apiError(404, "slide_not_found"); const s = await story(slide.story_id, deps); if (s.author_id !== user.id) fail(deps, 404, "slide_not_found"); editable(s, deps); const b = await body(req, deps); return await uploadGrant(req, slide, s, user.id, b.mime_type, b.size_bytes, deps, requestId);
  }
  const retry = path.match(/^\/v1\/stories\/assets\/([\w-]+)\/retry$/);
  if (retry && method === "POST") {
    const { data: old, error } = await deps.admin.from("story_assets").select("*").eq("id", retry[1]).maybeSingle(); if (error) throw error; if (!old || old.owner_id !== user.id) fail(deps, 404, "media_not_found"); if (!["failed", "canceled"].includes(old.status)) fail(deps, 409, "asset_not_retryable");
    const s = await story(old.story_id, deps); editable(s, deps); if (!bound(old, s)) fail(deps, 409, "media_storage_binding_invalid"); const { data: slide, error: se } = await deps.admin.from("story_slides").select("id,story_id,kind").eq("id", old.slide_id).maybeSingle(); if (se) throw se; if (!slide) throw deps.apiError(404, "slide_not_found");
    return await uploadGrant(req, slide, s, user.id, old.expected_mime_type, old.expected_size_bytes, deps, requestId);
  }
  const cancel = path.match(/^\/v1\/stories\/assets\/([\w-]+)\/cancel$/);
  if (cancel && method === "POST") {
    const { data: asset, error } = await deps.admin.from("story_assets").select("*").eq("id", cancel[1]).maybeSingle(); if (error) throw error; if (!asset || asset.owner_id !== user.id) fail(deps, 404, "media_not_found"); if (asset.status !== "upload_pending") fail(deps, 409, "asset_not_cancelable");
    const s = await story(asset.story_id, deps); editable(s, deps); if (!bound(asset, s)) fail(deps, 409, "media_storage_binding_invalid");
    const { data: info, error: ie } = await deps.admin.storage.from("media").info(asset.storage_path); if (info) { const { error: re } = await deps.admin.storage.from("media").remove([asset.storage_path]); if (re) fail(deps, 503, "media_cleanup_failed"); } else if (ie && String((ie as Row).statusCode) !== "404") fail(deps, 503, "media_cleanup_failed");
    await updateStoryAssetStatus(asset.id, user.id, "canceled", deps); return deps.reply(req, 200, { asset_id: asset.id, status: "canceled", object_removed: Boolean(info) }, requestId);
  }
  const complete = path.match(/^\/v1\/stories\/assets\/([\w-]+)\/complete$/);
  if (complete && method === "POST") {
    const { data: asset, error } = await deps.admin.from("story_assets").select("*").eq("id", complete[1]).maybeSingle(); if (error) throw error; if (!asset || asset.owner_id !== user.id) fail(deps, 404, "media_not_found"); const s = await story(asset.story_id, deps); editable(s, deps); if (!bound(asset, s) || asset.status !== "upload_pending") fail(deps, 409, "media_storage_binding_invalid");
    const { data: info, error: ie } = await deps.admin.storage.from("media").info(asset.storage_path); if (ie || !info || info.size !== asset.expected_size_bytes || info.contentType !== asset.expected_mime_type) fail(deps, 422, "uploaded_object_metadata_mismatch");
    const { data: object, error: oe } = await deps.admin.storage.from("media").download(asset.storage_path); if (oe || !object) throw deps.apiError(422, "media_validation_failed"); const bytes = new Uint8Array(await object.arrayBuffer()); if (bytes.length !== asset.expected_size_bytes || !checkFileSignature(bytes, asset.expected_mime_type).ok) fail(deps, 422, "media_validation_failed");
    const { error: ue } = await deps.admin.from("story_assets").update({ status: "ready", actual_mime_type: asset.expected_mime_type, actual_size_bytes: bytes.length, signature_verified: true }).eq("id", asset.id).eq("owner_id", user.id); if (ue) throw ue; return deps.reply(req, 200, { asset_id: asset.id, status: "ready" }, requestId);
  }
  const storyPatch = path.match(/^\/v1\/stories\/([\w-]+)$/);
  if (storyPatch && method === "PATCH") { const s = await story(storyPatch[1], deps); if (s.author_id !== user.id) fail(deps, 404, "story_not_found"); editable(s, deps); const b = await body(req, deps); if (!["public", "followers", "friends"].includes(b.audience)) fail(deps, 400, "invalid_audience"); const { data, error } = await deps.admin.from("stories").update({ audience: b.audience }).eq("id", s.id).eq("author_id", user.id).select("id,audience,status").single(); if (error) throw error; return deps.reply(req, 200, { story: data }, requestId); }
  const submit = path.match(/^\/v1\/stories\/([\w-]+)\/submit$/);
  if (submit && method === "POST") { const s = await story(submit[1], deps); if (s.author_id !== user.id || s.is_official) fail(deps, 404, "story_not_found"); editable(s, deps); await submitStory(s, deps); return deps.reply(req, 202, { story_id: s.id, status: "pending_review" }, requestId); }
  return null;
}
