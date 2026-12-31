import { useCallback, useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { FAITHSCROLL_API, SUPABASE_PUBLISHABLE_KEY } from "@/lib/supabase";
import type { PlaylistCoverOption, PlaylistDetail, PlaylistPrivacy, PlaylistSummary, PlaylistVideoOption } from "../../../shared/playlist_contract";

type Config = { flags?: Record<string, boolean> };
type ListResult = { playlists: PlaylistSummary[] };
type DetailResult = { playlist: PlaylistDetail };
type VideosResult = { videos: PlaylistVideoOption[] };
type CoversResult = { covers: PlaylistCoverOption[] };

async function request<T>(path: string, session: Session, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${FAITHSCROLL_API}${path}`, {
      ...init,
      redirect: "error",
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${session.access_token}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new Error("The playlist service could not be reached. No change was assumed.");
  }
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok) {
    if (response.status === 401) throw new Error("Your session is no longer authorized. Sign in again before changing playlists.");
    if (response.status === 403) throw new Error("Playlists are limited to active staging test accounts.");
    if (response.status === 404) throw new Error("That playlist or video is unavailable under the current privacy rules.");
    if (response.status === 409) throw new Error("The playlist changed or already contains that video. Refresh and try again.");
    throw new Error("The server did not confirm this playlist action. Refresh before retrying.");
  }
  if (!body || typeof body !== "object") throw new Error("The playlist response was invalid. No state change was assumed.");
  return body as T;
}

const buttonClass = "rounded-md border px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50";
const privacyLabel: Record<PlaylistPrivacy, string> = { public: "Public", friends: "Friends", only_me: "Only me" };

export function PlaylistsExperience({ session }: { session: Session }) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [videos, setVideos] = useState<PlaylistVideoOption[]>([]);
  const [covers, setCovers] = useState<PlaylistCoverOption[]>([]);
  const [active, setActive] = useState<PlaylistDetail | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [privacy, setPrivacy] = useState<PlaylistPrivacy>("only_me");
  const [coverAssetId, setCoverAssetId] = useState("");
  const [videoId, setVideoId] = useState("");
  const [profileHandle, setProfileHandle] = useState("");
  const [publicPlaylists, setPublicPlaylists] = useState<PlaylistSummary[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const playable = useMemo(() => (active?.items ?? []).filter((item) => item.available && item.video_url), [active]);
  const currentItem = playable[Math.min(currentIndex, Math.max(0, playable.length - 1))];

  const refresh = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const config = await request<Config>("/v1/config", session);
      const available = config.flags?.playlists === true;
      setEnabled(available);
      if (!available) {
        setPlaylists([]); setVideos([]); setCovers([]); setActive(null);
        return;
      }
      const [mine, eligible, gallery] = await Promise.all([
        request<ListResult>("/v1/playlists/mine", session),
        request<VideosResult>("/v1/playlists/eligible-videos", session),
        request<CoversResult>("/v1/playlists/covers", session),
      ]);
      setPlaylists(mine.playlists);
      setVideos(eligible.videos);
      setCovers(gallery.covers);
    } catch (cause) {
      setEnabled(false); setError(cause instanceof Error ? cause.message : "Playlists could not be loaded.");
    } finally { setLoading(false); }
  }, [session]);

  useEffect(() => { void refresh(); }, [session.access_token]);

  async function openPlaylist(id: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await request<DetailResult>(`/v1/playlists/${encodeURIComponent(id)}`, session);
      setActive(result.playlist); setTitle(result.playlist.title); setDescription(result.playlist.description);
      setPrivacy(result.playlist.privacy); setCoverAssetId(result.playlist.cover_asset_id ?? ""); setCurrentIndex(0);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Playlist is not available."); }
    finally { setBusy(false); }
  }

  async function createPlaylist() {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await request<DetailResult>("/v1/playlists", session, { method: "POST", body: JSON.stringify({ title, description, privacy }) });
      setActive(result.playlist); setTitle(result.playlist.title); setDescription(result.playlist.description); setPrivacy(result.playlist.privacy);
      setCoverAssetId(""); setNotice("Private-by-default playlist created in the staging account."); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Playlist was not created."); }
    finally { setBusy(false); }
  }

  async function savePlaylist() {
    if (!active) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await request(`/v1/playlists/${encodeURIComponent(active.id)}`, session, { method: "PATCH", body: JSON.stringify({ title, description, privacy, cover_asset_id: coverAssetId || null }) });
      setNotice("Playlist details saved. Viewer visibility remains server-checked."); await openPlaylist(active.id); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Playlist was not updated."); }
    finally { setBusy(false); }
  }

  async function addVideo() {
    if (!active || !videoId) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await request(`/v1/playlists/${encodeURIComponent(active.id)}/items`, session, { method: "POST", body: JSON.stringify({ post_id: videoId }) });
      setVideoId(""); setNotice("Video added after the server rechecked its current audience and publication state."); await openPlaylist(active.id); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Video was not added."); }
    finally { setBusy(false); }
  }

  async function removeVideo(itemId: string) {
    if (!active) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await request(`/v1/playlists/${encodeURIComponent(active.id)}/items/${encodeURIComponent(itemId)}`, session, { method: "DELETE" });
      setNotice("Playlist item removed."); await openPlaylist(active.id); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The item was not removed."); }
    finally { setBusy(false); }
  }

  async function moveItem(index: number, direction: number) {
    if (!active) return;
    const ids = active.items.map((item) => item.id);
    const target = index + direction;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    setBusy(true); setError(""); setNotice("");
    try {
      await request(`/v1/playlists/${encodeURIComponent(active.id)}/order`, session, { method: "PUT", body: JSON.stringify({ item_ids: ids }) });
      await openPlaylist(active.id); setNotice("Playlist order saved.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Playlist order was not changed."); }
    finally { setBusy(false); }
  }

  async function deletePlaylist(id: string) {
    if (!window.confirm("Remove this playlist from your staging account? Existing videos will not be deleted.")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await request(`/v1/playlists/${encodeURIComponent(id)}`, session, { method: "DELETE" });
      if (active?.id === id) setActive(null);
      setNotice("Playlist removed. Its videos remain unchanged."); await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Playlist was not removed."); }
    finally { setBusy(false); }
  }

  async function browseProfile() {
    const handle = profileHandle.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(handle)) { setError("Enter an exact username with 3–20 lowercase letters, numbers or underscores."); return; }
    setBusy(true); setError(""); setNotice(""); setPublicPlaylists([]);
    try {
      const result = await request<ListResult>(`/v1/playlists/profile/${encodeURIComponent(handle)}`, session);
      setPublicPlaylists(result.playlists); setNotice(result.playlists.length ? `Loaded ${result.playlists.length} currently visible playlist(s).` : "No playlists are currently visible.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No visible playlists were returned."); }
    finally { setBusy(false); }
  }

  const activeCover = covers.find((cover) => cover.asset_id === coverAssetId);
  const coverPreviewUrl = coverAssetId ? activeCover?.media_url : null;

  return <section aria-label="Playlists" className="my-6 space-y-4 rounded-xl border bg-white p-4 sm:p-6">
    <div><p className="text-xs font-semibold tracking-wide text-emerald-800">CREATOR STUDIO · TEST ACCOUNTS ONLY</p><h2 className="text-xl font-bold text-emerald-950">Playlists</h2><p className="mt-1 text-sm text-slate-600">Server-checked videos only. Privacy, blocks, moderation and current audience are rechecked on every read. No viewer counts are collected.</p></div>
    {loading && <p role="status">Loading playlist availability…</p>}
    {enabled === false && !loading && !error && <p role="status">Playlists are disabled by the server feature flag. No playlist data or actions are available.</p>}
    {error && <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
    {enabled && <>
      <form className="grid gap-3 rounded-lg border p-4" onSubmit={(event) => { event.preventDefault(); void createPlaylist(); }}>
        <h3 className="font-semibold">Create a playlist</h3>
        <label className="grid gap-1 text-sm">Title <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} required className="rounded-md border px-3 py-2" /></label>
        <label className="grid gap-1 text-sm">Description <textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} rows={2} className="rounded-md border px-3 py-2" /></label>
        <label className="grid gap-1 text-sm">Privacy <select value={privacy} onChange={(event) => setPrivacy(event.target.value as PlaylistPrivacy)} className="rounded-md border px-3 py-2">{(["only_me", "friends", "public"] as PlaylistPrivacy[]).map((value) => <option key={value} value={value}>{privacyLabel[value]}</option>)}</select></label>
        <button className={buttonClass} disabled={busy || loading || !title.trim()}>Create private-by-default playlist</button>
      </form>
      <div className="grid gap-4 lg:grid-cols-[minmax(220px,1fr)_minmax(0,2fr)]">
        <section className="space-y-2" aria-label="Your playlists"><h3 className="font-semibold">Your playlists</h3>{playlists.length ? playlists.map((playlist) => <article key={playlist.id} className="flex items-center gap-3 rounded-lg border p-3">
          {playlist.cover_url ? <img src={playlist.cover_url} alt="Playlist cover" className="h-14 w-14 rounded object-cover" /> : <div aria-hidden="true" className="h-14 w-14 rounded bg-emerald-50" />}
          <div className="min-w-0 flex-1"><strong className="block truncate">{playlist.title}</strong><span className="text-xs text-slate-600">{privacyLabel[playlist.privacy]} · {playlist.item_count} item(s)</span></div>
          <button type="button" className={buttonClass} disabled={busy} onClick={() => void openPlaylist(playlist.id)}>Open</button>
          <button type="button" className={buttonClass} disabled={busy} onClick={() => void deletePlaylist(playlist.id)}>Remove</button>
        </article>) : <p className="text-sm text-slate-600">No playlists yet.</p>}</section>
        {active && <section className="space-y-3 rounded-lg border p-4" aria-label="Selected playlist">
          <div><h3 className="text-lg font-semibold">Edit playlist</h3><p className="text-xs text-slate-600">{active.item_count} item(s) · ordered from first to last</p></div>
          <label className="grid gap-1 text-sm">Title <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} className="rounded-md border px-3 py-2" /></label>
          <label className="grid gap-1 text-sm">Description <textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={1000} rows={2} className="rounded-md border px-3 py-2" /></label>
          <label className="grid gap-1 text-sm">Privacy <select value={privacy} onChange={(event) => setPrivacy(event.target.value as PlaylistPrivacy)} className="rounded-md border px-3 py-2">{(["only_me", "friends", "public"] as PlaylistPrivacy[]).map((value) => <option key={value} value={value}>{privacyLabel[value]}</option>)}</select></label>
          <label className="grid gap-1 text-sm">Cover from your accessible image gallery <select value={coverAssetId} onChange={(event) => setCoverAssetId(event.target.value)} className="rounded-md border px-3 py-2"><option value="">No cover</option>{covers.map((cover) => <option key={cover.asset_id} value={cover.asset_id}>{cover.title ?? "Image cover"}</option>)}</select></label>
          {coverPreviewUrl && <img src={coverPreviewUrl} alt="Selected playlist cover preview" className="max-h-52 w-full rounded object-cover" />}
          <button type="button" className={buttonClass} disabled={busy || !title.trim()} onClick={() => void savePlaylist()}>Save playlist details</button>
          <div className="flex flex-wrap items-end gap-2 border-t pt-3"><label className="grid min-w-0 flex-1 gap-1 text-sm">Add an eligible published video<select value={videoId} onChange={(event) => setVideoId(event.target.value)} className="rounded-md border px-3 py-2"><option value="">Choose a video…</option>{videos.filter((video) => !active.items.some((item) => item.available && item.post_id === video.id)).map((video) => <option key={video.id} value={video.id}>{video.title || video.caption || "Published video"}</option>)}</select></label><button type="button" className={buttonClass} disabled={busy || !videoId} onClick={() => void addVideo()}>Add video</button></div>
          {active.items.length ? <ol className="space-y-3 border-t pt-3">{active.items.map((item, index) => <li key={item.id} className="rounded-md border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><strong>{item.available ? item.title || `Video ${index + 1}` : "Unavailable video"}</strong><span className="text-xs text-slate-600">Position {index + 1}</span></div>
            {item.available && item.caption && <p className="mt-1 text-sm text-slate-600">{item.caption}</p>}
            <div className="mt-2 flex flex-wrap gap-2"><button type="button" className={buttonClass} disabled={busy || index === 0} onClick={() => void moveItem(index, -1)}>Move up</button><button type="button" className={buttonClass} disabled={busy || index === active.items.length - 1} onClick={() => void moveItem(index, 1)}>Move down</button><button type="button" className={buttonClass} disabled={busy} onClick={() => void removeVideo(item.id)}>Remove item</button>{item.available && item.video_url && <button type="button" className={buttonClass} onClick={() => setCurrentIndex(Math.max(0, playable.findIndex((playableItem) => playableItem.id === item.id)))}>Play this video</button>}</div>
          </li>)}</ol> : <p className="text-sm text-slate-600">No videos in this playlist. Add an eligible published video above.</p>}
          {currentItem && <div className="space-y-2 border-t pt-3"><h4 className="font-semibold">Ordered playback</h4><p className="text-sm" aria-live="polite">{currentItem.title || "Playlist video"} · {currentIndex + 1} of {playable.length}</p><video key={currentItem.id} controls playsInline preload="metadata" src={currentItem.video_url} className="max-h-[60vh] w-full rounded bg-black" /><div className="flex gap-2"><button className={buttonClass} type="button" disabled={currentIndex <= 0} onClick={() => setCurrentIndex((index) => Math.max(0, index - 1))}>Previous video</button><button className={buttonClass} type="button" disabled={currentIndex >= playable.length - 1} onClick={() => setCurrentIndex((index) => Math.min(playable.length - 1, index + 1))}>Next video</button></div><p className="text-xs text-slate-600">Playback links are short-lived. Refresh this playlist if a signed media link expires.</p></div>}
          <button className={buttonClass} type="button" disabled={busy} onClick={() => { setActive(null); setTitle(""); setDescription(""); setPrivacy("only_me"); setCoverAssetId(""); }}>Close playlist</button>
        </section>}
      </div>
      <section className="space-y-2 border-t pt-4" aria-label="Browse visible playlists"><h3 className="font-semibold">Browse visible playlists by username</h3><div className="flex flex-wrap gap-2"><input aria-label="Exact username" value={profileHandle} onChange={(event) => setProfileHandle(event.target.value)} maxLength={20} autoCapitalize="none" autoCorrect="off" placeholder="Exact username" className="rounded-md border px-3 py-2" /><button type="button" className={buttonClass} disabled={busy || !profileHandle.trim()} onClick={() => void browseProfile()}>Browse</button></div>{publicPlaylists.map((playlist) => <article key={`public-${playlist.id}`} className="flex items-center gap-3 rounded-lg border p-3">{playlist.cover_url && <img src={playlist.cover_url} alt="Playlist cover" className="h-12 w-12 rounded object-cover" />}<div className="min-w-0 flex-1"><strong>{playlist.title}</strong><p className="text-sm text-slate-600">{privacyLabel[playlist.privacy]} · {playlist.item_count} currently visible video(s)</p></div><button type="button" className={buttonClass} disabled={busy} onClick={() => void openPlaylist(playlist.id)}>Open visible playlist</button></article>)}</section>
    </>}
    <p className="text-xs text-slate-500">Synthetic staging accounts only. No playlist data is shown unless the API flag is on; the server controls membership, privacy, current item access, and media links. Legal hold and official publication controls are unchanged.</p>
  </section>;
}
