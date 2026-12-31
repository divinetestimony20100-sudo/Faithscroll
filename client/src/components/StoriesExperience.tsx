import { useCallback, useEffect, useMemo, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { FAITHSCROLL_API, SUPABASE_PUBLISHABLE_KEY } from "@/lib/supabase";
import { StoriesApiError, StoriesClient, storyArray, type Story, type StoryAudience, type StoryHighlight, type StorySlideType } from "@/lib/stories";

type Props = { session: Session };
const audienceValues: StoryAudience[] = ["public", "followers", "friends"];
const mediaAccept: Record<StorySlideType, string> = { text: "", image: "image/jpeg,image/png,image/webp,image/gif", video: "video/mp4,video/quicktime,video/webm", audio: "audio/mpeg,audio/mp4,audio/aac,audio/wav" };

export default function StoriesExperience({ session }: Props) {
  const api = useMemo(() => new StoriesClient(session.access_token), [session.access_token]);
  const [enabled, setEnabled] = useState(false); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const [feed, setFeed] = useState<Story[]>([]); const [mine, setMine] = useState<Story[]>([]); const [highlights, setHighlights] = useState<StoryHighlight[]>([]);
  const [audience, setAudience] = useState<StoryAudience>("public"); const [slideType, setSlideType] = useState<StorySlideType>("text");
  const [text, setText] = useState(""); const [scripture, setScripture] = useState(""); const [emoji, setEmoji] = useState(""); const [file, setFile] = useState<File | null>(null);
  const [draftId, setDraftId] = useState(""); const [editingSlideId, setEditingSlideId] = useState(""); const [highlightTitle, setHighlightTitle] = useState(""); const [selectedHighlight, setSelectedHighlight] = useState("");
  const [legalHold, setLegalHold] = useState(true); const [publicationAllowed, setPublicationAllowed] = useState(false); const [publicUsername, setPublicUsername] = useState(""); const [publicHighlights, setPublicHighlights] = useState<StoryHighlight[]>([]); const [ownerStories, setOwnerStories] = useState<Story[]>([]); const [showOwner, setShowOwner] = useState(false);
  const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [tab, setTab] = useState<"feed" | "mine" | "highlights">("feed");

  const refresh = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch(`${FAITHSCROLL_API}/v1/config`, { headers: { apikey: SUPABASE_PUBLISHABLE_KEY }, credentials: "omit" });
      if (!response.ok) throw new Error("Feature availability could not be verified.");
      const config = await response.json() as { flags?: Record<string, boolean>; legal_status?: string; publication_allowed?: boolean };
      setLegalHold(config.legal_status !== "approved");
      setPublicationAllowed(config.publication_allowed === true);
      const available = config.flags?.stories === true; setEnabled(available);
      if (!available) { setFeed([]); setMine([]); setHighlights([]); return; }
      const [f, m, h] = await Promise.all([api.getFeed(), api.getMine(), api.getHighlights()]);
      setFeed(storyArray(f)); setMine(storyArray(m)); setHighlights(h.highlights ?? h.items ?? []);
    } catch (cause) { setError(message(cause)); }
    finally { setLoading(false); }
  }, [api]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function act(work: () => Promise<unknown>, success: string) {
    setBusy(true); setError(""); setNotice("");
    try { await work(); setNotice(success); await refresh(); }
    catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  async function createDraft() {
    if (!enabled) return;
    setBusy(true); setError("");
    try { const result = await api.create(audience, crypto.randomUUID()); const story = result.story; if (!story?.id) throw new Error("The service did not return a draft id."); setDraftId(story.id); setTab("mine"); setNotice("Draft opened. Save slides before submitting for moderation."); }
    catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  async function saveSlide() {
    if (!draftId) return;
    setBusy(true); setError("");
    try {
      const input = { type: slideType, text_content: text || undefined, scripture_reference: scripture || undefined, stickers: emoji ? [{ emoji: emoji.slice(0, 16), x: 0.5, y: 0.5, rotation: 0 }] : [] };
      if (editingSlideId) await api.patchSlide(draftId, editingSlideId, input);
      else { const result = await api.addSlide(draftId, input); const slideId = result.slide?.id; if (!slideId) throw new Error("The service did not confirm the slide."); if (file) await api.uploadAndComplete(slideId, file); }
      setEditingSlideId(""); setText(""); setScripture(""); setEmoji(""); setFile(null); setNotice(editingSlideId ? "Slide changes saved." : "Slide saved and media validated by the server."); await refresh();
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  async function createHighlight() { if (!highlightTitle.trim()) return; await act(async () => { await api.createHighlight(highlightTitle.trim()); setHighlightTitle(""); }, "Highlight saved."); }
  async function addToHighlight(storyId: string) { if (!selectedHighlight) return; await act(() => api.addHighlightItem(selectedHighlight, storyId), "Story added to highlight."); }
  async function reorder(h: StoryHighlight, i: number, delta: -1 | 1) {
    const items = h.items ?? []; const j = i + delta; if (j < 0 || j >= items.length) return;
    const ids = items.map((item) => item.story_id); [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    await act(() => api.reorderHighlight(h.id, ids), "Highlight order saved.");
  }
  async function reorderCollections(i: number, delta: -1 | 1) { const j = i + delta; if (j < 0 || j >= highlights.length) return; const ids = highlights.map((item) => item.id); [ids[i], ids[j]] = [ids[j]!, ids[i]!]; await act(() => api.reorderHighlights(ids), "Highlight order saved."); }
  async function removeHighlightItem(h: StoryHighlight, storyId: string) { await act(() => api.removeHighlightItem(h.id, storyId), "Story removed from highlight."); }
  async function browseHighlights() { if (!publicUsername.trim()) return; try { const result = await api.getPublicHighlights(publicUsername.trim().replace(/^@/, "")); setPublicHighlights(result.highlights ?? result.items ?? []); setError(""); } catch (cause) { setError(message(cause)); } }
  async function loadOwnerStories() { setBusy(true); try { const result = await api.getOwnerStories(); setOwnerStories(result.stories ?? result.items ?? []); setShowOwner(true); setError(""); } catch (cause) { setError(message(cause)); } finally { setBusy(false); } }
  async function createOwnerDraft() { await act(async () => { await api.createOwnerStory("public", crypto.randomUUID()); const result = await api.getOwnerStories(); setOwnerStories(result.stories ?? result.items ?? []); setShowOwner(true); }, "Owner announcement draft created; submission is disabled under legal hold."); }
  async function submitOwnerDraft(id: string) { await act(() => api.submitOwnerStory(id), "Owner draft submitted to review."); }
  async function editSlide(story: Story, slide: NonNullable<Story["slides"]>[number]) { setDraftId(story.id); setEditingSlideId(slide.id); setAudience((story.audience as StoryAudience) ?? "public"); setSlideType((slide.type as StorySlideType) ?? "text"); setText(slide.text_content ?? ""); setScripture(slide.scripture_reference ?? ""); setEmoji(slide.stickers?.[0]?.emoji ?? ""); setFile(null); setTab("mine"); }
  const stories = tab === "mine" ? mine : feed;
  return <section aria-label="Stories and highlights" style={styles.root}>
    <header style={styles.header}><div><small>FAITHSCROLL · STAGING</small><h2>Stories &amp; Highlights</h2></div><button disabled={!enabled || busy} onClick={() => void createDraft()}>Create story</button></header>
    <p style={styles.notice}>Test accounts only. Stories remain moderation-gated, expire 24 hours after publication, and are hidden unless the server authorizes the viewer. No view or engagement counts are collected here.</p>
    <p role="status">Legal hold: {legalHold ? "active — official publication is disabled; staging test Stories remain moderation-gated" : publicationAllowed ? "not active; submission remains server-controlled" : "not active, but other launch controls still block official publication"}</p>
    {error && <p role="alert" style={styles.error}>{error} <button onClick={() => void refresh()}>Retry</button></p>}
    {notice && <p role="status" style={styles.success}>{notice}</p>}
    {!enabled && !loading && <p role="status">Stories are disabled by the server feature flag. No Stories actions are available.</p>}
    {enabled && <>
      <nav style={styles.tabs}><button onClick={() => setTab("feed")}>Community</button><button onClick={() => setTab("mine")}>Your stories</button><button onClick={() => setTab("highlights")}>Highlights</button><button onClick={() => void refresh()}>Refresh</button></nav>
      {loading ? <p>Loading authorized Stories…</p> : tab !== "highlights" ? <div style={styles.grid}>{stories.length ? stories.map((story) => <article key={story.id} style={styles.card}><strong>{story.display_name ?? story.username ?? "FaithScroll member"}</strong><span>{story.status ?? story.moderation_status ?? "Status unavailable"}{story.expires_at ? ` · expires ${new Date(story.expires_at).toLocaleString()}` : ""}</span>{story.slides?.map((slide) => <div key={slide.id} style={styles.slide}>{slide.media_url || slide.asset_url ? slide.type === "video" ? <video controls src={slide.media_url ?? slide.asset_url ?? ""} style={styles.media}/> : slide.type === "audio" ? <audio controls src={slide.media_url ?? slide.asset_url ?? ""}/> : <img alt="Story slide" src={slide.media_url ?? slide.asset_url ?? ""} style={styles.media}/> : <p>{slide.text_content}</p>}{slide.scripture_reference && <small>{slide.scripture_reference}</small>}{(slide.stickers ?? []).map((s, i) => <span key={i}>{s.emoji}</span>)}{tab === "mine" && story.status === "draft" && <div style={styles.row}><button onClick={() => void editSlide(story, slide)}>Edit slide</button><button disabled={busy} onClick={() => void act(() => api.deleteSlide(story.id, slide.id), "Slide deleted.")}>Delete slide</button></div>}</div>)}{tab === "mine" && story.status === "draft" && <><button onClick={() => { setDraftId(story.id); setEditingSlideId(""); }}>Continue draft</button><button disabled={busy} onClick={() => void act(() => api.submit(story.id), "Submitted to moderation; publication remains server-controlled.")}>Submit for moderation</button></>}</article>) : <p>No authorized stories are available.</p>}</div> : <section>
        <form style={styles.row} onSubmit={(e) => { e.preventDefault(); void browseHighlights(); }}><input value={publicUsername} onChange={(e) => setPublicUsername(e.target.value)} placeholder="Public profile username"/><button disabled={busy || !publicUsername.trim()}>Browse public Highlights</button></form>
        {publicHighlights.map((h) => <article key={`public-${h.id}`} style={styles.card}><h3>{h.title}</h3>{(h.items ?? []).map((item) => <div key={item.story_id}>{item.story?.slides?.map((slide) => <div key={slide.id} style={styles.slide}>{slide.media_url || slide.asset_url ? slide.type === "video" ? <video controls src={slide.media_url ?? slide.asset_url ?? ""} style={styles.media}/> : slide.type === "audio" ? <audio controls src={slide.media_url ?? slide.asset_url ?? ""}/> : <img alt="Highlight story slide" src={slide.media_url ?? slide.asset_url ?? ""} style={styles.media}/> : <p>{slide.text_content}</p>}{slide.scripture_reference && <small>{slide.scripture_reference}</small>}</div>)}</div>)}</article>)}
        <form style={styles.row} onSubmit={(e) => { e.preventDefault(); void createHighlight(); }}><input value={highlightTitle} onChange={(e) => setHighlightTitle(e.target.value)} maxLength={80} placeholder="Create your highlight"/><button disabled={busy || !highlightTitle.trim()}>Create highlight</button></form>
        <label>Choose a highlight <select value={selectedHighlight} onChange={(e) => setSelectedHighlight(e.target.value)}><option value="">Select…</option>{highlights.map((h) => <option key={h.id} value={h.id}>{h.title}</option>)}</select></label>
        <div style={styles.grid}>{mine.filter((s) => s.moderation_status === "approved").map((s) => <button key={s.id} disabled={!selectedHighlight || busy} onClick={() => void addToHighlight(s.id)}>Add eligible story {s.id.slice(0, 8)}</button>)}</div>
        {highlights.map((h, hi) => <article key={h.id} style={styles.card}><h3>{h.title}</h3><div style={styles.row}><button disabled={busy || hi === 0} onClick={() => void reorderCollections(hi, -1)}>Move highlight up</button><button disabled={busy || hi === highlights.length - 1} onClick={() => void reorderCollections(hi, 1)}>Move highlight down</button></div>{(h.items ?? []).map((item, i) => <div key={item.story_id} style={styles.row}><span>{item.story_id.slice(0, 8)}</span><button disabled={busy || i === 0} onClick={() => void reorder(h, i, -1)}>Up</button><button disabled={busy || i === (h.items?.length ?? 0) - 1} onClick={() => void reorder(h, i, 1)}>Down</button><button disabled={busy} onClick={() => void removeHighlightItem(h, item.story_id)}>Remove</button></div>)}</article>)}
        <section style={styles.card}><h3>Owner announcements</h3><p>Owner-only routes enforce AAL2 on the server. Official creation and submission remain disabled until every launch gate passes.</p><button disabled={busy} onClick={() => void loadOwnerStories()}>Load Owner queue</button><button disabled={busy || !publicationAllowed} onClick={() => void createOwnerDraft()}>Create official draft</button>{showOwner && ownerStories.map((story) => <article key={story.id} style={styles.row}><span>{story.id} · {story.status ?? "status unavailable"}</span><button disabled={busy || !publicationAllowed || story.status !== "draft"} onClick={() => void submitOwnerDraft(story.id)}>Submit official draft</button></article>)}</section>
      </section>}
      {draftId && tab === "mine" && <section style={styles.card}><h3>{editingSlideId ? "Edit saved slide" : "Story editor · draft"}</h3><label>Audience <select value={audience} onChange={(e) => setAudience(e.target.value as StoryAudience)}>{audienceValues.map((v) => <option key={v} value={v}>{v}</option>)}</select></label><label>Slide type <select disabled={!!editingSlideId} value={slideType} onChange={(e) => { const v = e.target.value as StorySlideType; setSlideType(v); setFile(null); }}>{(["text", "image", "video", "audio"] as StorySlideType[]).map((v) => <option key={v} value={v}>{v}</option>)}</select></label><textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={5000} placeholder="Text for this slide"/><input value={scripture} onChange={(e) => setScripture(e.target.value)} maxLength={120} placeholder="Scripture reference only"/><input value={emoji} onChange={(e) => setEmoji(e.target.value)} maxLength={16} placeholder="One sticker or emoji"/>{slideType !== "text" && !editingSlideId && <input type="file" accept={mediaAccept[slideType]} onChange={(e) => setFile(e.target.files?.[0] ?? null)}/>}<button disabled={busy || (!editingSlideId && slideType !== "text" && !file)} onClick={() => void saveSlide()}>{editingSlideId ? "Save changes" : "Save slide"}</button>{editingSlideId && <button disabled={busy} onClick={() => { setEditingSlideId(""); setText(""); setScripture(""); setEmoji(""); }}>Cancel edit</button>}<button disabled={busy} onClick={() => void act(() => api.submit(draftId), "Submitted to moderation; publication remains server-controlled.")}>Submit for moderation</button></section>}
    </>}
  </section>;
}
function message(cause: unknown) { if (cause instanceof StoriesApiError && cause.status === 423) return "Legal hold prevents this action."; if (cause instanceof StoriesApiError && cause.status === 401) return "Sign in again to continue."; return cause instanceof Error ? cause.message : "The service could not confirm that action."; }
const styles: Record<string, React.CSSProperties> = { root: { maxWidth: 1100, margin: "24px auto", padding: 18, border: "1px solid #dce5dd", borderRadius: 14, background: "#fff", color: "#23382f" }, header: { display: "flex", alignItems: "center", justifyContent: "space-between" }, notice: { padding: 12, background: "#f7f5ec", borderRadius: 8 }, error: { color: "#8c2828" }, success: { color: "#24643f" }, tabs: { display: "flex", gap: 10, padding: "12px 0" }, grid: { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 12 }, card: { padding: 12, border: "1px solid #e0e7e1", borderRadius: 10, display: "flex", flexDirection: "column", gap: 8 }, slide: { minHeight: 80, padding: 12, borderRadius: 8, background: "#294d40", color: "white" }, media: { width: "100%", maxHeight: 360, objectFit: "contain" }, row: { display: "flex", gap: 8, alignItems: "center", margin: "8px 0" } };
