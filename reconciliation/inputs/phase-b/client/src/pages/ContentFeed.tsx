import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { ArrowLeft, ArrowRight, AudioLines, BookOpen, Film, ImagePlus, LoaderCircle, LockKeyhole, Plus, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FAITHSCROLL_API, supabase, SUPABASE_PUBLISHABLE_KEY } from "@/lib/supabase";
import { validCarouselFileCount } from "@/lib/contentValidation";
import { loadMoreFeedPage } from "@/lib/feedPagination";
import { refreshFeedSnapshot } from "@/lib/feedRefresh";
import { creatorContentAction, creatorContentLabel } from "@/lib/creatorContent";
import { CREATOR_STATUS_FILTERS, filterCreatorRecords, summarizeLoadedCreatorRecords } from "@/lib/creatorStudio";

type Format = "video" | "image" | "carousel" | "audio";
type Profile = { username: string; display_name: string; account_kind: "test" | "owner_staff" | "member"; status: string };
type Media = { id: string; kind: "image" | "video" | "audio"; role: string; order: number; mime_type: string; width: number | null; height: number | null; duration_seconds: number | null; url: string };
type Post = { id: string; format: Format; title: string | null; caption: string; alt_text: string | null; published_at: string; author: { username: string; display_name: string }; media: Media[] };
type Draft = { id: string; format: Format; title: string | null; caption: string; audience: "public" | "friends" | "only_me"; status: string; moderation_status: string; updated_at: string; post_media_assets: Array<{ id: string; media_kind: string; role: string; display_order: number; status: string }> };
type Composer = { format: Format; title: string; caption: string; altText: string; files: File[]; idempotencyKey: string };

const MIME_ACCEPT: Record<Format, string> = {
  video: "video/mp4,video/quicktime,video/webm",
  image: "image/jpeg,image/png,image/webp,image/gif",
  carousel: "image/jpeg,image/png,image/webp,image/gif",
  audio: "audio/mpeg,audio/mp4,audio/aac,audio/wav",
};
const FORMAT_LABEL: Record<Format, string> = { video: "Video", image: "Single image", carousel: "Image carousel", audio: "Audio" };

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

function FeedCard({ post }: { post: Post }) {
  const primary = post.media.filter((item) => item.role === "primary" || item.role === "image").sort((a, b) => a.order - b.order);
  const artwork = post.media.find((item) => item.role === "artwork" || item.role === "poster");
  return <article className="fs-post-card">
    <header className="fs-post-author"><span className="fs-post-avatar">{post.author.display_name.slice(0, 1).toUpperCase()}</span><div><strong>{post.author.display_name}</strong><span>@{post.author.username} · staging test content</span></div><time dateTime={post.published_at}>{new Date(post.published_at).toLocaleDateString()}</time></header>
    {post.format === "image" && primary[0] && <img className="fs-post-image" src={primary[0].url} alt={post.alt_text ?? ""} loading="lazy" />}
    {post.format === "carousel" && primary.length > 0 && <Carousel media={primary} altText={post.alt_text ?? "Image"} />}
    {post.format === "video" && primary[0] && <div className="fs-video-frame"><video controls playsInline preload="metadata" poster={artwork?.url}><source src={primary[0].url} type={primary[0].mime_type} />Video playback is not supported by this browser.</video></div>}
    {post.format === "audio" && <div className="fs-audio-panel">{artwork && <img src={artwork.url} alt="" loading="lazy" />}<div><p className="fs-eyebrow">AUDIO</p><h2>{post.title ?? "Audio post"}</h2>{primary[0] ? <audio controls preload="none"><source src={primary[0].url} type={primary[0].mime_type} />Audio playback is not supported by this browser.</audio> : <p className="fs-muted">No playable audio is available.</p>}</div></div>}
    <div className="fs-post-copy">{post.format === "image" && post.alt_text && <p className="fs-alt-label">{post.alt_text}</p>}{post.caption && <p>{post.caption}</p>}</div>
  </article>;
}

export default function ContentFeed() {
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [apiAvailable, setApiAvailable] = useState(false);
  const [posts, setPosts] = useState<Post[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draftActionId, setDraftActionId] = useState<string | null>(null);
  const [contentFilter, setContentFilter] = useState<(typeof CREATOR_STATUS_FILTERS)[number]>("all");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [composer, setComposer] = useState<Composer | null>(null);
  const [previews, setPreviews] = useState<string[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const xhrRef = useRef<XMLHttpRequest | null>(null);

  useEffect(() => {
    let mounted = true;
    void supabase.auth.getSession().then(({ data }) => { if (mounted) { setSession(data.session); setSessionLoading(false); } });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => { if (mounted) setSession(next); });
    return () => { mounted = false; subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!session) { setProfile(null); setApiAvailable(false); setPosts([]); setDrafts([]); return; }
    void supabase.from("profiles").select("username,display_name,account_kind,status").eq("id", session.user.id).maybeSingle()
      .then(({ data, error: readError }) => {
        if (cancelled) return;
        if (readError) setError("Profile access was rejected by the existing Supabase permission rules.");
        else setProfile(data as Profile | null);
      });
    return () => { cancelled = true; };
  }, [session]);

  const loadContent = useCallback(async (current: Session) => {
    setLoading(true); setError("");
    try {
      const feedPath = "/v1/feeds/home";
      const [feed, mine] = await Promise.all([
        apiRequest<{ posts: Post[]; next_cursor: string | null }>(feedPath, current),
        apiRequest<{ posts: Draft[] }>("/v1/content/mine", current),
      ]);
      setApiAvailable(true);
      setPosts(feed.posts);
      setDrafts(mine.posts);
      setCursor(feed.next_cursor);
    } catch (cause) {
      setApiAvailable(false);
      setPosts([]); setDrafts([]); setCursor(null);
      setError(cause instanceof Error ? cause.message : "Content services could not be reached.");
    } finally { setLoading(false); }
  }, []);

  async function loadMoreContent() {
    const current = session;
    const continuation = cursor;
    if (!current || !continuation) return;
    setError("");
    const result = await loadMoreFeedPage(posts, continuation, (pageCursor) =>
      apiRequest<{ posts: Post[]; next_cursor: string | null }>(
        `/v1/feeds/home?cursor=${encodeURIComponent(pageCursor)}`,
        current,
      ), setLoading);
    setPosts(result.posts);
    setCursor(result.cursor);
    setError(result.error ?? "");
  }

  async function refreshContent() {
    if (!session) return;
    setLoading(true);
    const refreshed = await refreshFeedSnapshot({ posts, drafts, cursor, apiAvailable, error }, async () => {
      const [feed, mine] = await Promise.all([
        apiRequest<{ posts: Post[]; next_cursor: string | null }>("/v1/feeds/home", session),
        apiRequest<{ posts: Draft[] }>("/v1/content/mine", session),
      ]);
      return { posts: feed.posts, drafts: mine.posts, cursor: feed.next_cursor };
    });
    setPosts(refreshed.posts);
    setDrafts(refreshed.drafts);
    setCursor(refreshed.cursor);
    setApiAvailable(refreshed.apiAvailable);
    setError(refreshed.error);
    setLoading(false);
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
  const canSend = Boolean(composer && fileCount > 0 && !busy
    && (format !== "carousel" || validCarouselFileCount(fileCount))
    && (format !== "audio" || composer.title.trim())
    && (!(["image", "carousel"] as Format[]).includes(format!) || composer.altText.trim()));

  function startComposer(nextFormat: Format) {
    setError(""); setNotice("");
    setComposer({ format: nextFormat, title: "", caption: "", altText: "", files: [], idempotencyKey: crypto.randomUUID() });
  }

  function pickFiles(event: ChangeEvent<HTMLInputElement>) {
    if (!composer || !event.target.files) return;
    const picked = Array.from(event.target.files);
    const maxCount = composer.format === "carousel" ? 10 : 1;
    const invalid = picked.find((file) => !MIME_ACCEPT[composer.format].split(",").includes(file.type) || file.size < 1 || file.size > 50 * 1024 * 1024);
    if (invalid) { setError("Choose an allowed file type no larger than 50 MiB. The server validates the uploaded bytes again."); event.target.value = ""; return; }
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
    if (!session || !composer || !canSend) return;
    setBusy(true); setError(""); setNotice(""); setProgress(0);
    try {
      const created = await apiRequest<{ post: { id: string } }>("/v1/content/posts", session, {
        method: "POST",
        body: JSON.stringify({ format: composer.format, title: composer.title.trim() || null, caption: composer.caption.trim(), alt_text: composer.altText.trim() || null, audience: "public", idempotency_key: composer.idempotencyKey }),
      });
      const postId = created.post.id;
      const selected = composer.files;
      for (let i = 0; i < selected.length; i++) {
        const file = selected[i];
        const role = composer.format === "video" || composer.format === "audio" ? "primary" : "image";
        const intent = await apiRequest<{ asset_id: string; signed_url: string }>(`/v1/content/posts/${postId}/uploads`, session, {
          method: "POST", body: JSON.stringify({ role, mime_type: file.type, size_bytes: file.size }),
        });
        await uploadFile(intent.signed_url, file, (fraction) => setProgress(Math.round(((i + fraction) / selected.length) * 100)), (xhr) => { xhrRef.current = xhr; });
        await apiRequest(`/v1/content/assets/${intent.asset_id}/complete`, session, { method: "POST", body: JSON.stringify({}) });
      }
      const submitted = await apiRequest<{ status: string; message?: string }>(`/v1/content/posts/${postId}/submit`, session, { method: "POST", body: JSON.stringify({}) });
      setNotice(submitted.message ?? (submitted.status === "processing" ? "Media checks are pending; the post is not visible in the feed." : "The staging post is awaiting review and is not visible in feeds."));
      setComposer(null); setProgress(100);
      await loadContent(session);
    } catch (cause) {
      const failureMessage = cause instanceof Error ? cause.message : "The content could not be saved. Your draft may still be available in the staging account.";
      if (session) await loadContent(session);
      setError(failureMessage);
    } finally { xhrRef.current = null; setBusy(false); }
  }

  function cancelUpload() {
    xhrRef.current?.abort();
    setNotice("The browser upload was cancelled. The server-side draft remains in its current state.");
  }

  async function signOut() { await supabase.auth.signOut(); window.location.assign("/"); }

  if (sessionLoading) return <main className="fs-feed-page"><p role="status">Checking session…</p></main>;
  if (!session) return <main className="fs-feed-page"><header className="fs-feed-header"><a href="/" className="fs-brand"><BookOpen size={20}/> FaithScroll</a><span className="hold-pill"><span className="hold-dot"/> Staging · legal hold</span></header><section className="fs-locked"><LockKeyhole size={26}/><h1>Sign in to view the staging feed</h1><p>Only authenticated staging test accounts can access content services.</p><Button onClick={() => window.location.assign("/")}>Go to sign in</Button></section></main>;
  if (!profile || profile.account_kind !== "test" || profile.status !== "active") return <main className="fs-feed-page"><header className="fs-feed-header"><a href="/" className="fs-brand"><BookOpen size={20}/> FaithScroll</a><span className="hold-pill"><span className="hold-dot"/> Staging · legal hold</span></header><section className="fs-locked"><LockKeyhole size={26}/><h1>Staging test account required</h1><p>This content area is restricted to active synthetic test accounts during legal hold.</p><Button variant="outline" onClick={() => window.location.assign("/")}>Back to account</Button></section></main>;

  return <main className="fs-feed-page">
    <header className="fs-feed-header"><a href="/" className="fs-brand"><BookOpen size={20}/> FaithScroll</a><div className="fs-header-actions"><span className="hold-pill"><span className="hold-dot"/> Staging · legal hold</span><Button size="sm" variant="outline" onClick={signOut}>Sign out</Button></div></header>
    <div className="fs-feed-layout">
      <section className="fs-feed-main">
        <div className="fs-feed-heading"><div><p className="fs-eyebrow">HOME · TEST ACCOUNTS ONLY</p><h1>Home feed</h1><p>Public synthetic staging posts only. No engagement totals are displayed.</p></div><Button variant="outline" onClick={() => void refreshContent()} disabled={loading}><RefreshCw size={15}/> Refresh</Button></div>
        {error && <div className="fs-feed-alert" role="alert">{error}</div>}
        {notice && <div className="fs-feed-notice" role="status">{notice}</div>}
        {!apiAvailable && !error && <div className="fs-feed-alert">Content routes and migration are not active in this staging backend. The composer is hidden until the backend is available.</div>}
        {apiAvailable && <>
          <section className="fs-composer-launch" aria-label="Create staging content">
            <p className="fs-eyebrow">CREATE SYNTHETIC STAGING CONTENT</p>
            <div className="fs-format-actions">
              <Button variant="outline" onClick={() => startComposer("video")} disabled={busy}><Film size={16}/> Video</Button>
              <Button variant="outline" onClick={() => startComposer("image")} disabled={busy}><ImagePlus size={16}/> Image</Button>
              <Button variant="outline" onClick={() => startComposer("carousel")} disabled={busy}><ImagePlus size={16}/> Carousel</Button>
              <Button variant="outline" onClick={() => startComposer("audio")} disabled={busy}><AudioLines size={16}/> Audio</Button>
            </div>
          </section>
          {composer && <section className="fs-compose-card" aria-labelledby="compose-title">
            <div className="fs-compose-title"><div><p className="fs-eyebrow">NEW {FORMAT_LABEL[composer.format].toUpperCase()}</p><h2 id="compose-title">Prepare a staging draft</h2></div><button className="fs-icon-button" type="button" aria-label="Close composer" onClick={() => !busy && setComposer(null)} disabled={busy}><X size={18}/></button></div>
            {composer.format === "audio" && <label className="fs-compose-field"><span>Audio title</span><input maxLength={160} value={composer.title} onChange={(e) => setComposer({ ...composer, title: e.target.value })}/></label>}
            <label className="fs-compose-field"><span>Caption</span><textarea maxLength={5000} rows={4} value={composer.caption} onChange={(e) => setComposer({ ...composer, caption: e.target.value })}/></label>
            {(composer.format === "image" || composer.format === "carousel") && <label className="fs-compose-field"><span>Accessible image description</span><input maxLength={500} value={composer.altText} onChange={(e) => setComposer({ ...composer, altText: e.target.value })}/></label>}
            <p className="fs-audience-note"><LockKeyhole size={15}/> Audience: Public staging feed only. Friends and private audiences are unavailable until relationship privacy is tested and active.</p>
            <input ref={picker} className="fs-hidden-input" type="file" accept={MIME_ACCEPT[composer.format]} multiple={composer.format === "carousel"} onChange={pickFiles}/>
            <Button variant="outline" onClick={() => picker.current?.click()} disabled={busy}><Plus size={16}/> Choose {composer.format === "carousel" ? "images" : "file"}</Button>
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
            {busy && <div className="fs-upload-progress"><div className="fs-progress-label"><span>Uploading media</span><span>{progress}%</span></div><progress value={progress} max={100} aria-label="Upload progress"/></div>}
            <div className="fs-compose-actions"><Button onClick={() => void submitDraft()} disabled={!canSend}>{busy ? <><LoaderCircle className="fs-spin" size={16}/> Saving…</> : "Save and submit for review"}</Button>{busy && <Button variant="outline" onClick={cancelUpload}>Cancel upload</Button>}</div>
            <p className="fs-small-note">Images are checked server-side. Video and audio uploads remain private and processing until duration checks are available. Nothing appears in the feed until Owner review.</p>
          </section>}
          <section className="fs-drafts" aria-labelledby="creator-content-heading">
            <h2 id="creator-content-heading">Your content</h2>
            {drafts.length === 0 ? <p className="fs-muted">No creator content records are available for this account.</p> : <>
              <div className="mb-4 flex flex-wrap items-end justify-between gap-4 rounded-md border p-3">
                <div>
                  <p><strong>Loaded record summary</strong></p>
                  <p className="fs-small-note">{creatorSummary.loadedRecords} returned records · up to 25 most recently updated. Counts reflect these records only, not lifetime totals or engagement.</p>
                  <p className="fs-small-note">Published: {creatorSummary.published} · In progress: {creatorSummary.inProgress} · Awaiting review: {creatorSummary.awaitingReview} · Needs attention: {creatorSummary.needsAttention}</p>
                </div>
                <label className="flex flex-col gap-1 text-sm">Lifecycle status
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
                  {action && <Button size="sm" variant="outline" onClick={() => void manageCreatorPost(draft)} disabled={busy || loading || draftActionId !== null}>
                    {actionBusy ? <><LoaderCircle className="fs-spin" size={14}/> Working…</> : action === "submit" ? "Submit / retry review" : "Publish approved post"}
                  </Button>}
                </li>;
              })}
              </ul>}
            </>}
            <p className="fs-small-note">Editing saved captions or media is unavailable because the current content API has no verified update operation. Moderation and publication decisions remain server-controlled.</p>
            <p className="fs-small-note">Playlists are unavailable: no playlist schema or authenticated API route exists in the current verified interface. No sample playlists are shown.</p>
          </section>
          <div className="fs-feed-rule"><span>Latest published content</span></div>
          {loading && <p role="status" className="fs-muted">Loading server records…</p>}
          {!loading && posts.length === 0 && <section className="fs-empty"><BookOpen size={22}/><h2>No published staging posts</h2><p>No feed items are shown until real records pass media validation, Owner review and server-side visibility checks.</p></section>}
          {posts.map((post) => <FeedCard key={post.id} post={post}/>)}
          {cursor && <Button variant="outline" onClick={() => void loadMoreContent()} disabled={loading}>Load more</Button>}
          <p className="fs-relationship-dependency">Following and Friends feeds are withheld until the privacy and relationship migration has passed isolated security tests and is separately applied.</p>
        </>}
      </section>
      <aside className="fs-feed-side"><div className="fs-side-card"><p className="fs-eyebrow">STAGING ACCOUNT</p><div className="fs-side-profile"><span className="fs-post-avatar">{profile.display_name.slice(0, 1).toUpperCase()}</span><div><strong>{profile.display_name}</strong><span>@{profile.username}</span></div></div><a href="/">Account settings</a></div><div className="fs-side-card fs-hold-card"><LockKeyhole size={18}/><strong>Legal hold remains active</strong><p>Use synthetic test media only. No real-person or religious-profile content.</p></div></aside>
    </div>
    <footer className="fs-feed-footer"><span>FaithScroll · Private staging environment</span><span>Engagement totals are omitted unless backed by actual events.</span></footer>
  </main>;
}
