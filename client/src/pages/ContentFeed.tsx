import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { ArrowLeft, ArrowRight, AudioLines, BookOpen, Film, ImagePlus, LoaderCircle, LockKeyhole, Plus, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PlaylistsExperience } from "@/components/PlaylistsExperience";
import { FeedPostInteractions } from "@/components/FeedPostInteractions";
import { FAITHSCROLL_API, supabase, SUPABASE_PUBLISHABLE_KEY } from "@/lib/supabase";
import { validCarouselFileCount } from "@/lib/contentValidation";
import { clearCreatorDraftRecovery, getCreatorRecoveryStorage, readCreatorDraftRecovery, saveCreatorDraftRecovery, type CreatorDraftRecovery } from "@/lib/creatorDraftRecovery";
import { loadMoreFeedPage } from "@/lib/feedPagination";
import { refreshFeedSnapshot } from "@/lib/feedRefresh";
import { creatorContentAction, creatorContentLabel } from "@/lib/creatorContent";
import { canRemoveCreatorContent, CREATOR_STATUS_FILTERS, filterCreatorRecords, loadNextCreatorPage, summarizeLoadedCreatorRecords } from "@/lib/creatorStudio";
import { feedRequestPath, type FeedKind } from "../../../shared/feed_contract";

type Format = "video" | "image" | "carousel" | "audio";
type Profile = { username: string; display_name: string; account_kind: "test" | "owner_staff" | "member"; status: string };
type Media = { id: string; kind: "image" | "video" | "audio"; role: string; order: number; mime_type: string; width: number | null; height: number | null; duration_seconds: number | null; url: string };
type Post = { id: string; format: Format; title: string | null; caption: string; alt_text: string | null; published_at: string; author: { username: string; display_name: string }; media: Media[] };
type DraftAsset = { id: string; media_kind: string; role: string; display_order: number; status: string; expected_mime_type: string; expected_size_bytes: number; duration_seconds: number | null };
type Draft = { id: string; format: Format; title: string | null; caption: string; alt_text: string | null; topics?: string[]; audience: "public" | "friends" | "only_me"; status: string; moderation_status: string; is_official: boolean; updated_at: string; post_media_assets: DraftAsset[] };
type Composer = { format: Format; title: string; caption: string; altText: string; topics: string; files: File[]; idempotencyKey: string; postId: string | null; existingAssets: DraftAsset[] };

const MIME_ACCEPT: Record<Format, string> = {
  video: "video/mp4,video/quicktime,video/webm",
  image: "image/jpeg,image/png,image/webp,image/gif",
  carousel: "image/jpeg,image/png,image/webp,image/gif",
  audio: "audio/mpeg,audio/mp4,audio/aac,audio/wav",
};
const FORMAT_LABEL: Record<Format, string> = { video: "Video", image: "Single image", carousel: "Image carousel", audio: "Audio" };
function parseTopicText(value: string): string[] | null {
  const raw = value.split(",").map((topic) => topic.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ")).filter(Boolean);
  const topics = [...new Set(raw)];
  return topics.length <= 10 && topics.every((topic) => topic.length >= 2 && topic.length <= 40
    && /^[\p{L}\p{N}][\p{L}\p{N}_ -]{1,39}$/u.test(topic)) ? topics : null;
}

async function apiRequest<T>(path: string, session: Session, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${FAITHSCROLL_API}${path}`, {
    ...init,
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${session.access_token}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = payload?.error?.code;
    if (response.status === 404) throw new Error("Content services are not available in the current staging backend. No content was loaded or saved.");
    if (response.status === 401 || response.status === 403) throw new Error("This area is limited to an active staging test account. No content was returned.");
    throw new Error(code === "relationship_privacy_not_active"
      ? "This audience is unavailable until the privacy and relationship rules are tested and active."
      : "The content request could not be completed. Check the saved draft or try again later.");
  }
  return payload as T;
}

function uploadFile(url: string, file: File, onProgress: (fraction: number) => void, onXhr: (xhr: XMLHttpRequest) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    onXhr(xhr);
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress(event.loaded / event.total); };
    xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error("The private media upload was rejected."));
    xhr.onerror = () => reject(new Error("Network error during private media upload."));
    xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
    xhr.send(file);
  });
}

function Carousel({ media, altText }: { media: Media[]; altText: string }) {
  const viewport = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const scroll = (direction: number) => viewport.current?.scrollBy({ left: direction * (viewport.current.clientWidth || 1), behavior: "smooth" });
  return <div className="fs-carousel" aria-label="Image carousel">
    <div className="fs-carousel-track" ref={viewport} onScroll={(event) => {
      const element = event.currentTarget;
      setIndex(Math.min(media.length - 1, Math.round(element.scrollLeft / Math.max(element.clientWidth, 1))));
    }}>
      {media.map((item, i) => <div className="fs-carousel-slide" key={item.id}>
        <img src={item.url} alt={`${altText}, image ${i + 1} of ${media.length}`} loading="lazy" />
      </div>)}
    </div>
    {media.length > 1 && <div className="fs-carousel-controls">
      <button type="button" onClick={() => scroll(-1)} disabled={index === 0} aria-label="Previous image"><ArrowLeft size={17} /></button>
      <span aria-live="polite">{index + 1} / {media.length}</span>
      <button type="button" onClick={() => scroll(1)} disabled={index >= media.length - 1} aria-label="Next image"><ArrowRight size={17} /></button>
    </div>}
  </div>;
}

function FeedCard({ post, session }: { post: Post; session: Session }) {
  const primary = post.media.filter((item) => item.role === "primary" || item.role === "image").sort((a, b) => a.order - b.order);
  const artwork = post.media.find((item) => item.role === "artwork" || item.role === "poster");
  return <article className="fs-post-card">
    <header className="fs-post-author"><span className="fs-post-avatar">{post.author.display_name.slice(0, 1).toUpperCase()}</span><div><strong>{post.author.display_name}</strong><span>@{post.author.username} · staging test content</span></div><time dateTime={post.published_at}>{new Date(post.published_at).toLocaleDateString()}</time></header>
    {post.format === "image" && primary[0] && <img className="fs-post-image" src={primary[0].url} alt={post.alt_text ?? ""} loading="lazy" />}
    {post.format === "carousel" && primary.length > 0 && <Carousel media={primary} altText={post.alt_text ?? "Image"} />}
    {post.format === "video" && primary[0] && <div className="fs-video-frame"><video controls playsInline preload="metadata" poster={artwork?.url}><source src={primary[0].url} type={primary[0].mime_type} />Video playback is not supported by this browser.</video></div>}
    {post.format === "audio" && <div className="fs-audio-panel">{artwork && <img src={artwork.url} alt="" loading="lazy" />}<div><p className="fs-eyebrow">AUDIO</p><h2>{post.title ?? "Audio post"}</h2>{primary[0] ? <audio controls preload="none"><source src={primary[0].url} type={primary[0].mime_type} />Audio playback is not supported by this browser.</audio> : <p className="fs-muted">No playable audio is available.</p>}</div></div>}
    <div className="fs-post-copy">{post.format === "image" && post.alt_text && <p className="fs-alt-label">{post.alt_text}</p>}{post.caption && <p>{post.caption}</p>}</div>
    <FeedPostInteractions postId={post.id} session={session} />
  </article>;
}

export default function ContentFeed() {
  const [activeFeed, setActiveFeed] = useState<FeedKind>("home");
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [apiAvailable, setApiAvailable] = useState(false);
  const [posts, setPosts] = useState<Post[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [draftCursor, setDraftCursor] = useState<string | null>(null);
  const [initialCreatorContentLoading, setInitialCreatorContentLoading] = useState(false);
  const [draftPageLoading, setDraftPageLoading] = useState(false);
  const [draftPageError, setDraftPageError] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draftActionId, setDraftActionId] = useState<string | null>(null);
  const [contentFilter, setContentFilter] = useState<(typeof CREATOR_STATUS_FILTERS)[number]>("all");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [composer, setComposer] = useState<Composer | null>(null);
  const [localRecovery, setLocalRecovery] = useState<CreatorDraftRecovery | null>(null);
  const recoveryUserId = session?.user.id;
  const [previews, setPreviews] = useState<string[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const activeAssetIdRef = useRef<string | null>(null);
  const cancelRequestedRef = useRef(false);
  const recoveryOwnerRef = useRef<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void supabase.auth.getSession().then(({ data }) => { if (mounted) { setSession(data.session); setSessionLoading(false); } });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => { if (mounted) setSession(next); });
    return () => { mounted = false; subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!recoveryUserId) {
      recoveryOwnerRef.current = null;
      setComposer(null);
      setLocalRecovery(null);
      return;
    }
    const userId = recoveryUserId;
    if (recoveryOwnerRef.current && recoveryOwnerRef.current !== userId) setComposer(null);
    recoveryOwnerRef.current = userId;
    const storage = getCreatorRecoveryStorage();
    setLocalRecovery(storage ? readCreatorDraftRecovery(storage, userId) : null);
  }, [recoveryUserId]);

  useEffect(() => {
    if (!recoveryUserId || !composer) return;
    const storage = getCreatorRecoveryStorage();
    if (!storage) return;
    const savedAt = Date.now();
    const snapshot = {
      format: composer.format,
      title: composer.title,
      caption: composer.caption,
      altText: composer.altText,
      topics: composer.topics,
      postId: composer.postId,
    };
    const saved = saveCreatorDraftRecovery(storage, recoveryUserId, snapshot, savedAt);
    setLocalRecovery(saved ? { ...snapshot, savedAt } : null);
  }, [recoveryUserId, composer?.format, composer?.title, composer?.caption, composer?.altText, composer?.topics, composer?.postId]);

  useEffect(() => {
    let cancelled = false;
    if (!session) { setProfile(null); setApiAvailable(false); setPosts([]); setDrafts([]); setCursor(null); setDraftCursor(null); setInitialCreatorContentLoading(false); setDraftPageError(""); return; }
    void supabase.from("profiles").select("username,display_name,account_kind,status").eq("id", session.user.id).maybeSingle()
      .then(({ data, error: readError }) => {
        if (cancelled) return;
        if (readError) setError("Profile access was rejected by the existing Supabase permission rules.");
        else setProfile(data as Profile | null);
      });
    return () => { cancelled = true; };
  }, [session]);

  const loadContent = useCallback(async (current: Session) => {
    setInitialCreatorContentLoading(true);
    setLoading(true); setError("");
    try {
      const [feed, mine] = await Promise.all([
        apiRequest<{ posts: Post[]; next_cursor: string | null }>(feedRequestPath(activeFeed), current),
        apiRequest<{ posts: Draft[]; next_cursor: string | null }>("/v1/content/mine", current),
      ]);
      setApiAvailable(true);
      setPosts(feed.posts);
      setDrafts(mine.posts);
      setCursor(feed.next_cursor);
      setDraftCursor(mine.next_cursor);
      setDraftPageError("");
    } catch (cause) {
      setApiAvailable(false);
      setPosts([]); setDrafts([]); setCursor(null); setDraftCursor(null); setDraftPageError("");
      setError(cause instanceof Error ? cause.message : "Content services could not be reached.");
    } finally { setLoading(false); setInitialCreatorContentLoading(false); }
  }, [activeFeed]);

  async function loadMoreContent() {
    const current = session;
    const continuation = cursor;
    if (!current || !continuation) return;
    setError("");
    const result = await loadMoreFeedPage(posts, continuation, (pageCursor) =>
      apiRequest<{ posts: Post[]; next_cursor: string | null }>(
        feedRequestPath(activeFeed, pageCursor),
        current,
      ), setLoading);
    setPosts(result.posts);
    setCursor(result.cursor);
    setError(result.error ?? "");
  }

  async function loadMoreCreatorContent() {
    const current = session;
    const continuation = draftCursor;
    if (!current || !continuation || draftPageLoading) return;
    setDraftPageError("");
    const result = await loadNextCreatorPage(
      drafts,
      continuation,
      (pageCursor) => apiRequest<{ posts: Draft[]; next_cursor: string | null }>(
        `/v1/content/mine?cursor=${encodeURIComponent(pageCursor)}`, current,
      ),
      setDraftPageLoading,
    );
    setDrafts(result.records);
    setDraftCursor(result.cursor);
    setDraftPageError(result.error);
  }

  async function refreshContent() {
    if (!session) return;
    setLoading(true);
    const refreshed = await refreshFeedSnapshot({ posts, drafts, cursor, draftCursor, apiAvailable, error }, async () => {
      const [feed, mine] = await Promise.all([
        apiRequest<{ posts: Post[]; next_cursor: string | null }>(feedRequestPath(activeFeed), session),
        apiRequest<{ posts: Draft[]; next_cursor: string | null }>("/v1/content/mine", session),
      ]);
      return { posts: feed.posts, drafts: mine.posts, cursor: feed.next_cursor, draftCursor: mine.next_cursor };
    });
    setPosts(refreshed.posts);
    setDrafts(refreshed.drafts);
    setCursor(refreshed.cursor);
    setDraftCursor(refreshed.draftCursor ?? null);
    setApiAvailable(refreshed.apiAvailable);
    setError(refreshed.error);
    setDraftPageError("");
    setLoading(false);
  }

  function selectFeed(feed: FeedKind) {
    if (feed === activeFeed) return;
    setActiveFeed(feed);
    setPosts([]);
    setCursor(null);
    setError("");
  }

  async function manageCreatorPost(draft: Draft) {
    if (!session) return;
    const action = creatorContentAction(draft);
    if (!action) return;
    setDraftActionId(draft.id);
    setError("");
    setNotice("");
    try {
      const result = action === "submit"
        ? await apiRequest<{ status: string; message?: string }>(`/v1/content/posts/${draft.id}/submit`, session, { method: "POST", body: JSON.stringify({}) })
        : await apiRequest<{ status: string; message?: string }>(`/v1/content/posts/${draft.id}/publish`, session, { method: "POST", body: JSON.stringify({}) });
      setNotice(result.message ?? (action === "submit"
        ? result.status === "processing"
          ? "Media checks are still pending. This post remains private and is not visible in the feed."
          : "Submitted for moderation. This post remains private until approved and published."
        : "Published to the public staging feed."));
      await refreshContent();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The content action failed. Your saved item was not confirmed as changed.");
    } finally {
      setDraftActionId(null);
    }
  }

  async function removeCreatorPost(draft: Draft) {
    if (!session || !canRemoveCreatorContent(draft) || draftActionId !== null) return;
    const retryCleanup = draft.status === "removed";
    if (!retryCleanup && !window.confirm("Remove this draft from Creator Studio? It will be hidden immediately; private media cleanup may be deferred while signed upload URLs remain valid.")) return;
    setDraftActionId(draft.id);
    setError("");
    setNotice("");
    try {
      const result = await apiRequest<{ status: string; cleanup: string; retry_after?: string; object_count?: number }>(
        `/v1/content/posts/${draft.id}`, session, { method: "DELETE" },
      );
      setNotice(result.cleanup === "waiting_for_upload_expiry"
        ? `Removed from feeds. Private-object cleanup is deferred until ${result.retry_after ?? "the upload link expires"}; use the cleanup retry action afterward.`
        : `Removed from feeds; ${result.object_count ?? 0} bound private object(s) were cleaned up.`);
      await refreshContent();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The draft removal was not confirmed. Retry after checking the current record.");
    } finally {
      setDraftActionId(null);
    }
  }

  useEffect(() => {
    if (session && profile?.account_kind === "test" && profile.status === "active") void loadContent(session);
  }, [session, profile, loadContent]);

  useEffect(() => {
    if (!composer?.files.length) { setPreviews([]); return; }
    const urls = composer.files.map((file) => URL.createObjectURL(file));
    setPreviews(urls);
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, [composer?.files]);

  const format = composer?.format;
  const fileCount = composer?.files.length ?? 0;
  const creatorSummary = summarizeLoadedCreatorRecords(drafts);
  const visibleDrafts = filterCreatorRecords(drafts, contentFilter);
  const requiredRole = format === "video" || format === "audio" ? "primary" : "image";
  const readyAssetCount = composer?.existingAssets.filter((asset) => asset.status === "ready" && asset.role === requiredRole).length ?? 0;
  const totalImageCount = (composer?.existingAssets.filter((asset) => asset.role === "image" && asset.status === "ready").length ?? 0) + fileCount;
  const canSaveDraft = Boolean(composer && !busy
    && (format !== "carousel" || totalImageCount === 0 || validCarouselFileCount(totalImageCount))
    && parseTopicText(composer.topics) !== null
    && (format !== "audio" || composer.title.trim())
    && (!(["image", "carousel"] as Format[]).includes(format!) || composer.altText.trim()));

  const canSubmit = Boolean(composer && !busy && readyAssetCount + fileCount > 0
    && parseTopicText(composer.topics) !== null
    && (format === "carousel" || readyAssetCount === 0 || fileCount === 0)
    && (format !== "carousel" || validCarouselFileCount(totalImageCount))
    && (format !== "audio" || composer.title.trim())
    && (!( ["image", "carousel"] as Format[]).includes(format!) || composer.altText.trim()));

  function startComposer(nextFormat: Format) {
    if (localRecovery) {
      setError("Restore or discard the available local editor recovery before starting a different draft.");
      return;
    }
    setError(""); setNotice("");
    setComposer({ format: nextFormat, title: "", caption: "", altText: "", topics: "", files: [], idempotencyKey: crypto.randomUUID(), postId: null, existingAssets: [] });
  }

  function editDraft(draft: Draft) {
    if (!session || draft.is_official || !["draft", "uploading", "processing", "failed"].includes(draft.status)) return;
    setError(""); setNotice("");
    setComposer({ format: draft.format, title: draft.title ?? "", caption: draft.caption, altText: draft.alt_text ?? "", topics: (draft.topics ?? []).join(", "), files: [], idempotencyKey: crypto.randomUUID(), postId: draft.id, existingAssets: [...draft.post_media_assets].sort((a, b) => a.display_order - b.display_order) });
  }

  function restoreLocalComposer() {
    if (!session || !localRecovery) return;
    const linkedDraft = localRecovery.postId
      ? drafts.find((draft) => draft.id === localRecovery.postId && !draft.is_official && ["draft", "uploading", "processing", "failed"].includes(draft.status))
      : undefined;
    if (localRecovery.postId && !linkedDraft) {
      setError("This local edit refers to a server draft that is not in the authenticated account's current editable list. No server content was changed; the local recovery remains available to discard.");
      return;
    }
    setComposer({
      format: linkedDraft?.format ?? localRecovery.format,
      title: localRecovery.title,
      caption: localRecovery.caption,
      altText: localRecovery.altText,
      topics: localRecovery.topics,
      files: [],
      idempotencyKey: crypto.randomUUID(),
      postId: linkedDraft?.id ?? null,
      existingAssets: linkedDraft ? [...linkedDraft.post_media_assets].sort((a, b) => a.display_order - b.display_order) : [],
    });
    const storage = getCreatorRecoveryStorage();
    if (storage) clearCreatorDraftRecovery(storage, session.user.id);
    setLocalRecovery(null);
    setNotice(linkedDraft
      ? "Recovered local editor text for an editable server draft. Server media remains attached; files that were only selected in this browser tab must be selected again."
      : "Recovered local editor text only. No selected media files were stored; choose files again before uploading.");
    setError("");
  }

  async function saveDraft() {
    if (!session || !composer || !canSaveDraft) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const body = JSON.stringify({ format: composer.format, title: composer.title.trim() || null, caption: composer.caption.trim(), alt_text: composer.altText.trim() || null, topics: parseTopicText(composer.topics) ?? [], audience: "public", idempotency_key: composer.idempotencyKey });
      if (composer.postId) {
        await apiRequest(`/v1/content/posts/${composer.postId}`, session, { method: "PATCH", body });
      } else {
        const result = await apiRequest<{ post: { id: string } }>("/v1/content/posts", session, { method: "POST", body });
        setComposer((current) => current ? { ...current, postId: result.post.id } : current);
      }
      setNotice("Draft saved to the authenticated staging account. It remains private and unsubmitted.");
      const recoveryStorage = getCreatorRecoveryStorage();
      if (recoveryStorage) clearCreatorDraftRecovery(recoveryStorage, session.user.id);
      setLocalRecovery(null);
      await loadContent(session);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The draft could not be saved.");
    } finally { setBusy(false); }
  }

  function pickFiles(event: ChangeEvent<HTMLInputElement>) {
    if (!composer || !event.target.files) return;
    const picked = Array.from(event.target.files);
    const existingReady = composer.existingAssets.filter((asset) => asset.status === "ready" && asset.role === (composer.format === "video" || composer.format === "audio" ? "primary" : "image")).length;
    if (composer.format !== "carousel" && existingReady > 0) { setError("Ready media is reused as-is in this draft. Replacing it is not supported by the current API."); event.target.value = ""; return; }
    const maxCount = composer.format === "carousel" ? Math.max(0, 10 - existingReady - composer.files.length) : 1;
    if (maxCount < 1) { setError("This draft has reached the server's media limit."); event.target.value = ""; return; }
    const invalid = picked.find((file) => !MIME_ACCEPT[composer.format].split(",").includes(file.type) || file.size < 1 || file.size > 50 * 1024 * 1024);
    if (invalid) { setError("Choose an allowed file type no larger than 50 MiB. The server validates the uploaded bytes again."); event.target.value = ""; return; }
    if (composer.format === "carousel" && picked.length > maxCount) setError(`Only ${maxCount} more image${maxCount === 1 ? "" : "s"} can be added to this carousel.`);
    const chosen = picked.slice(0, maxCount);
    setComposer((current) => current ? { ...current, files: current.format === "carousel" ? [...current.files, ...chosen].slice(0, 10) : chosen } : current);
    event.target.value = "";
  }

  function moveFile(index: number, direction: number) {
    setComposer((current) => {
      if (!current) return current;
      const target = index + direction;
      if (target < 0 || target >= current.files.length) return current;
      const files = [...current.files];
      [files[index], files[target]] = [files[target], files[index]];
      return { ...current, files };
    });
  }

  async function submitDraft() {
    if (!session || !composer || !canSubmit) return;
    setBusy(true); setError(""); setNotice(""); setProgress(0);
    try {
      const body = JSON.stringify({ format: composer.format, title: composer.title.trim() || null, caption: composer.caption.trim(), alt_text: composer.altText.trim() || null, topics: parseTopicText(composer.topics) ?? [], audience: "public", idempotency_key: composer.idempotencyKey });
      const postId = composer.postId ?? (await apiRequest<{ post: { id: string } }>("/v1/content/posts", session, { method: "POST", body })).post.id;
      if (composer.postId) await apiRequest(`/v1/content/posts/${postId}`, session, { method: "PATCH", body });
      setComposer((current) => current ? { ...current, postId } : current);
      const selected = composer.files;
      const retriedAssetIds = new Set<string>();
      for (let i = 0; i < selected.length; i++) {
        const file = selected[i];
        const role = composer.format === "video" || composer.format === "audio" ? "primary" : "image";
        const retryAsset = composer.existingAssets.find((asset) => asset.status === "failed" && asset.role === role && asset.expected_mime_type === file.type && !retriedAssetIds.has(asset.id));
        if (retryAsset) retriedAssetIds.add(retryAsset.id);
        const intent = retryAsset
          ? await apiRequest<{ asset_id: string; signed_url: string }>(`/v1/content/assets/${retryAsset.id}/retry`, session, { method: "POST", body: JSON.stringify({ role, mime_type: file.type, size_bytes: file.size }) })
          : await apiRequest<{ asset_id: string; signed_url: string }>(`/v1/content/posts/${postId}/uploads`, session, { method: "POST", body: JSON.stringify({ role, mime_type: file.type, size_bytes: file.size }) });
        activeAssetIdRef.current = intent.asset_id;
        await uploadFile(intent.signed_url, file, (fraction) => setProgress(Math.round(((i + fraction) / selected.length) * 100)), (xhr) => { xhrRef.current = xhr; });
        await apiRequest(`/v1/content/assets/${intent.asset_id}/complete`, session, { method: "POST", body: JSON.stringify({}) });
        activeAssetIdRef.current = null;
      }
      const submitted = await apiRequest<{ status: string; message?: string }>(`/v1/content/posts/${postId}/submit`, session, { method: "POST", body: JSON.stringify({}) });
      setNotice(submitted.message ?? (submitted.status === "processing" ? "Media checks are pending; the post is not visible in the feed." : "The staging post is awaiting review and is not visible in feeds."));
      const recoveryStorage = getCreatorRecoveryStorage();
      if (recoveryStorage) clearCreatorDraftRecovery(recoveryStorage, session.user.id);
      setLocalRecovery(null);
      setComposer(null); setProgress(100);
      await loadContent(session);
    } catch (cause) {
      const failureMessage = cancelRequestedRef.current ? "Upload cancellation was requested. The draft remains private; refresh content to confirm its server state." : cause instanceof Error ? cause.message : "The content could not be saved. Your draft may still be available in the staging account.";
      if (session) await loadContent(session);
      setError(failureMessage);
    } finally { xhrRef.current = null; activeAssetIdRef.current = null; cancelRequestedRef.current = false; setBusy(false); }
  }

  function cancelUpload() {
    cancelRequestedRef.current = true;
    xhrRef.current?.abort();
    const assetId = activeAssetIdRef.current;
    if (session && assetId) void apiRequest(`/v1/content/assets/${assetId}/cancel`, session, { method: "POST", body: JSON.stringify({}) })
      .then(() => setNotice("Upload cancelled; the server marked the attempt failed and removed the private object where possible."))
      .catch(() => setError("Browser cancellation was sent, but server cleanup could not be confirmed. Refresh the draft before retrying."));
    else setNotice("Upload cancellation requested. The saved draft remains private.");
  }

  async function signOut() { await supabase.auth.signOut(); window.location.assign("/"); }

  if (sessionLoading) return <main className="fs-feed-page"><p role="status">Checking session…</p></main>;
  if (!session) return <main className="fs-feed-page"><header className="fs-feed-header"><a href="/" className="fs-brand"><BookOpen size={20}/> FaithScroll</a><span className="hold-pill"><span className="hold-dot"/> Staging · legal hold</span></header><section className="fs-locked"><LockKeyhole size={26}/><h1>Sign in to view the staging feed</h1><p>Only authenticated staging test accounts can access content services.</p><Button onClick={() => window.location.assign("/")}>Go to sign in</Button></section></main>;
  if (!profile || profile.account_kind !== "test" || profile.status !== "active") return <main className="fs-feed-page"><header className="fs-feed-header"><a href="/" className="fs-brand"><BookOpen size={20}/> FaithScroll</a><span className="hold-pill"><span className="hold-dot"/> Staging · legal hold</span></header><section className="fs-locked"><LockKeyhole size={26}/><h1>Staging test account required</h1><p>This content area is restricted to active synthetic test accounts during legal hold.</p><Button variant="outline" onClick={() => window.location.assign("/")}>Back to account</Button></section></main>;

  return <main className="fs-feed-page">
    <header className="fs-feed-header"><a href="/" className="fs-brand"><BookOpen size={20}/> FaithScroll</a><div className="fs-header-actions"><span className="hold-pill"><span className="hold-dot"/> Staging · legal hold</span><Button size="sm" variant="outline" onClick={signOut}>Sign out</Button></div></header>
    <div className="fs-feed-layout">
      <section className="fs-feed-main">
        <nav className="flex flex-wrap gap-2" aria-label="Choose feed">
          {(["home", "following", "friends"] as FeedKind[]).map((feed) => <Button key={feed} type="button" variant={activeFeed === feed ? "default" : "outline"} aria-pressed={activeFeed === feed} onClick={() => selectFeed(feed)} disabled={loading}>
            {feed === "home" ? "Home" : feed === "following" ? "Following" : "Friends"}
          </Button>)}
        </nav>
        <div className="fs-feed-heading"><div><p className="fs-eyebrow">{activeFeed.toUpperCase()} · TEST ACCOUNTS ONLY</p><h1>{activeFeed === "home" ? "Home feed" : activeFeed === "following" ? "Following feed" : "Friends feed"}</h1><p>{activeFeed === "home" ? "Public synthetic staging posts. No engagement totals are displayed." : activeFeed === "following" ? "Public posts from accepted follows; friends-only posts require a mutual follow." : "Public and friends-only posts from mutually accepted follows only."}</p></div><div className="flex flex-wrap gap-2"><a href="/search" className="rounded-md border px-3 py-2 text-sm font-medium">Search staging content</a><Button variant="outline" onClick={() => void refreshContent()} disabled={loading}><RefreshCw size={15}/> Refresh</Button></div></div>
        {error && <div className="fs-feed-alert" role="alert">{error}</div>}
        {notice && <div className="fs-feed-notice" role="status">{notice}</div>}
        {initialCreatorContentLoading && <p role="status" className="fs-muted" aria-live="polite">Loading your Creator Studio content…</p>}
        {!apiAvailable && !error && <div className="fs-feed-alert">Content routes and migration are not active in this staging backend. The composer is hidden until the backend is available.</div>}
        {apiAvailable && <>
          <section className="fs-composer-launch" aria-label="Create staging content">
            <p className="fs-eyebrow">CREATE SYNTHETIC STAGING CONTENT</p>
            <div className="fs-format-actions">
              <Button variant="outline" onClick={() => startComposer("video")} disabled={busy || Boolean(localRecovery)}><Film size={16}/> Video</Button>
              <Button variant="outline" onClick={() => startComposer("image")} disabled={busy || Boolean(localRecovery)}><ImagePlus size={16}/> Image</Button>
              <Button variant="outline" onClick={() => startComposer("carousel")} disabled={busy || Boolean(localRecovery)}><ImagePlus size={16}/> Carousel</Button>
              <Button variant="outline" onClick={() => startComposer("audio")} disabled={busy || Boolean(localRecovery)}><AudioLines size={16}/> Audio</Button>
            </div>
          </section>
          {localRecovery && !composer && <section className="fs-feed-notice" aria-label="Local draft recovery">
            <p><strong>Unfinished editor text is available in this browser tab.</strong> Recovery is limited to this signed-in account and stores title, caption, topics, format and alt text in session storage. Selected files and media bytes are not saved; files selected only in the previous tab must be chosen again.</p>
            <div className="fs-format-actions"><Button variant="outline" onClick={restoreLocalComposer} disabled={loading || busy}>Restore editor text</Button><Button variant="outline" onClick={() => { const storage = getCreatorRecoveryStorage(); if (storage) clearCreatorDraftRecovery(storage, session.user.id); setLocalRecovery(null); }}>Discard local recovery</Button></div>
          </section>}
          {composer && <section className="fs-compose-card" aria-labelledby="compose-title">
            <div className="fs-compose-title"><div><p className="fs-eyebrow">{composer.postId ? "EDIT SAVED" : "NEW"} {FORMAT_LABEL[composer.format].toUpperCase()}</p><h2 id="compose-title">{composer.postId ? "Resume staging draft" : "Prepare a staging draft"}</h2></div><button className="fs-icon-button" type="button" aria-label="Close composer" onClick={() => !busy && setComposer(null)} disabled={busy}><X size={18}/></button></div>
            {composer.format === "audio" && <label className="fs-compose-field"><span>Audio title</span><input maxLength={160} value={composer.title} onChange={(e) => setComposer({ ...composer, title: e.target.value })}/></label>}
            <label className="fs-compose-field"><span>Caption</span><textarea maxLength={5000} rows={4} value={composer.caption} onChange={(e) => setComposer({ ...composer, caption: e.target.value })}/></label>
            <label className="fs-compose-field"><span>Topics (optional; up to 10, comma-separated)</span><input maxLength={420} value={composer.topics} onChange={(e) => setComposer({ ...composer, topics: e.target.value })} placeholder="e.g. encouragement, Bible study" aria-describedby="composer-topics-help"/></label>
            <p id="composer-topics-help" className="fs-small-note">Topics are explicit content metadata, not inferred from your profile. A topic is searchable only while a related post is currently visible to the viewer.</p>
            {(composer.format === "image" || composer.format === "carousel") && <label className="fs-compose-field"><span>Accessible image description</span><input maxLength={500} value={composer.altText} onChange={(e) => setComposer({ ...composer, altText: e.target.value })}/></label>}
            <p className="fs-audience-note"><LockKeyhole size={15}/> Audience: Public staging feed only. Friends and private audiences are unavailable until relationship privacy is tested and active.</p>
            <input ref={picker} className="fs-hidden-input" type="file" accept={MIME_ACCEPT[composer.format]} multiple={composer.format === "carousel"} onChange={pickFiles}/>
            <Button variant="outline" onClick={() => picker.current?.click()} disabled={busy || (composer.format !== "carousel" && readyAssetCount > 0)}><Plus size={16}/> {composer.format !== "carousel" && readyAssetCount > 0 ? "Ready media attached" : `Choose ${composer.format === "carousel" ? "images" : "file"}`}</Button>
            {composer.files.length > 0 && <div className="fs-file-list">
              {composer.files.map((file, index) => <div className="fs-file-item" key={`${file.name}:${file.size}:${index}`}>
                {previews[index] && file.type.startsWith("image/") && <img src={previews[index]} alt={`Selected preview ${index + 1}`} />}
                {previews[index] && file.type.startsWith("video/") && <video src={previews[index]} controls playsInline preload="metadata" />}
                {previews[index] && file.type.startsWith("audio/") && <audio src={previews[index]} controls preload="metadata" />}
                <div className="fs-file-details"><strong>{file.name}</strong><span>{(file.size / (1024 * 1024)).toFixed(2)} MiB</span></div>
                {composer.format === "carousel" && <div className="fs-reorder"><button type="button" aria-label={`Move image ${index + 1} left`} onClick={() => moveFile(index, -1)} disabled={busy || index === 0}>←</button><button type="button" aria-label={`Move image ${index + 1} right`} onClick={() => moveFile(index, 1)} disabled={busy || index === composer.files.length - 1}>→</button></div>}
                <button className="fs-icon-button" type="button" aria-label={`Remove ${file.name}`} onClick={() => setComposer({ ...composer, files: composer.files.filter((_, i) => i !== index) })} disabled={busy}><X size={17}/></button>
              </div>)}
            </div>}
            {composer.format === "carousel" && composer.files.length === 1 && <p role="alert" className="fs-small-note">A carousel needs at least two images.</p>}
            {composer.existingAssets.length > 0 && <ul className="fs-existing-assets" aria-label="Previously uploaded media">{composer.existingAssets.map((asset) => <li key={asset.id}>{asset.role} · {asset.status}{asset.duration_seconds ? ` · ${asset.duration_seconds.toFixed(1)} seconds` : ""}</li>)}</ul>}
            {busy && <div className="fs-upload-progress"><div className="fs-progress-label"><span>Uploading media</span><span>{progress}%</span></div><progress value={progress} max={100} aria-label="Upload progress"/></div>}
            <div className="fs-compose-actions"><Button variant="outline" onClick={() => void saveDraft()} disabled={!canSaveDraft}>{busy ? "Saving…" : "Save draft"}</Button><Button onClick={() => void submitDraft()} disabled={!canSubmit}>{busy ? <><LoaderCircle className="fs-spin" size={16}/> Working…</> : "Submit for moderation"}</Button>{busy && <Button variant="outline" onClick={cancelUpload}>Cancel upload</Button>}</div>
            <p className="fs-small-note">A saved draft remains private. Complete image, video or audio validation runs on the server; video/audio encoding and renditions are not generated. Submission does not publish: a server-side moderation decision is required.</p>
          </section>}
          <section className="fs-drafts" aria-labelledby="creator-content-heading">
            <h2 id="creator-content-heading">Your content</h2>
            {drafts.length === 0 ? <p className="fs-muted">No creator content records are available for this account.</p> : <>
              <div className="mb-4 flex flex-wrap items-end justify-between gap-4 rounded-md border p-3">
                <div>
                  <p><strong>Loaded record summary</strong></p>
                  <p className="fs-small-note">{creatorSummary.loadedRecords} loaded records · 25 per page, most recently updated first. Counts reflect loaded records only, not lifetime totals or engagement.</p>
                  <p className="fs-small-note">Published: {creatorSummary.published} · In progress: {creatorSummary.inProgress} · Awaiting review: {creatorSummary.awaitingReview} · Approved to publish: {creatorSummary.approvedToPublish} · Needs attention: {creatorSummary.needsAttention}</p>
                </div>
                <label className="flex flex-col gap-1 text-sm">Content / review status
                  <select value={contentFilter} onChange={(event) => setContentFilter(event.target.value as typeof contentFilter)} className="rounded-md border bg-background px-3 py-2">
                    {CREATOR_STATUS_FILTERS.map((status) => <option key={status} value={status}>{status === "all" ? "All statuses" : status.replaceAll("_", " ")}</option>)}
                  </select>
                </label>
              </div>
              {visibleDrafts.length === 0 ? <p className="fs-muted">No returned records match this status filter.</p> : <ul>
              {visibleDrafts.map((draft) => {
                const action = creatorContentAction(draft);
                const actionBusy = draftActionId === draft.id;
                return <li key={draft.id} className="flex flex-wrap items-center justify-between gap-3 border-b py-3">
                  <div className="min-w-0">
                    <strong>{FORMAT_LABEL[draft.format]}</strong>{draft.title ? ` · ${draft.title}` : ""}
                    <p className="fs-status fs-status-readable" role="status">{creatorContentLabel(draft)}</p>
                  </div>
                  {["draft", "uploading", "processing", "failed"].includes(draft.status) && draft.moderation_status !== "rejected" && <Button size="sm" variant="outline" onClick={() => editDraft(draft)} disabled={busy || loading || draftActionId !== null}>Edit draft</Button>}
                  {action && <Button size="sm" variant="outline" onClick={() => void manageCreatorPost(draft)} disabled={busy || loading || draftActionId !== null}>
                    {actionBusy ? <><LoaderCircle className="fs-spin" size={14}/> Working…</> : action === "submit" ? "Submit / retry review" : "Publish approved post"}
                  </Button>}
                  {canRemoveCreatorContent(draft) && <Button size="sm" variant="outline" onClick={() => void removeCreatorPost(draft)} disabled={busy || loading || draftPageLoading || draftActionId !== null}>
                    {actionBusy ? <><LoaderCircle className="fs-spin" size={14}/> Working…</> : draft.status === "removed" ? "Retry private-object cleanup" : "Remove draft"}
                  </Button>}
                  </li>;
              })}
              </ul>}
            </>}
            {draftPageError && <p role="alert" className="fs-error">{draftPageError}</p>}
            {draftPageLoading && <p role="status" className="fs-muted">Loading the next Creator Studio page…</p>}
            {draftCursor && <Button variant="outline" onClick={() => void loadMoreCreatorContent()} disabled={draftPageLoading || loading || draftActionId !== null}>
              {draftPageLoading ? "Loading…" : "Load more creator content"}
            </Button>}
            <p className="fs-small-note">Failed media attempts can be retried by choosing a matching file. Existing ready media is reused; replacing ready single-file media is not supported by the current API. Pending review, rejected, removed and published records cannot be edited here.</p>
            <p className="fs-small-note">Removal is a soft tombstone, not hard erasure. A signed upload URL can remain valid until expiry, so private-object cleanup may need a later manual retry; no background cleanup job is configured.</p>
            <p className="fs-small-note">Playlists are unavailable: no playlist schema or authenticated API route exists in the current verified interface. No sample playlists are shown.</p>
          </section>
          <div className="fs-feed-rule"><span>{activeFeed === "home" ? "Latest published content" : activeFeed === "following" ? "Latest posts from accounts you follow" : "Latest posts from friends"}</span></div>
          {loading && <p role="status" className="fs-muted">Loading server records…</p>}
          {!loading && posts.length === 0 && <section className="fs-empty"><BookOpen size={22}/><h2>{activeFeed === "home" ? "No published staging posts" : activeFeed === "following" ? "No posts from followed accounts" : "No posts from friends"}</h2><p>Only published, approved records passing server-side relationship, privacy, block, mute and media authorization checks can appear here.</p></section>}
          {posts.map((post) => <FeedCard key={post.id} post={post} session={session}/>)}
          {cursor && <Button variant="outline" onClick={() => void loadMoreContent()} disabled={loading}>Load more</Button>}
        </>}
        {apiAvailable && <PlaylistsExperience session={session} />}
      </section>
      <aside className="fs-feed-side"><div className="fs-side-card"><p className="fs-eyebrow">STAGING ACCOUNT</p><div className="fs-side-profile"><span className="fs-post-avatar">{profile.display_name.slice(0, 1).toUpperCase()}</span><div><strong>{profile.display_name}</strong><span>@{profile.username}</span></div></div><a href="/">Account settings</a></div><div className="fs-side-card fs-hold-card"><LockKeyhole size={18}/><strong>Legal hold remains active</strong><p>Use synthetic test media only. No real-person or religious-profile content.</p></div></aside>
    </div>
    <footer className="fs-feed-footer"><span>FaithScroll · Private staging environment</span><span>Engagement totals are omitted unless backed by actual events.</span></footer>
  </main>;
}
