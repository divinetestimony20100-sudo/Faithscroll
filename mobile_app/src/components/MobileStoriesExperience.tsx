import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { Session } from "@supabase/supabase-js";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths, UploadTask, UploadType } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { VideoView, useVideoPlayer } from "expo-video";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { FAITHSCROLL_API, SUPABASE_PUBLISHABLE_KEY } from "../lib/supabase";
import { createMobileStoriesClient, createStoryIdempotencyKey, MAX_STORY_MEDIA_BYTES, MAX_STORY_SLIDES, normalizeStoryStickers, StoryApiError, storyPlaybackSource, validateStoryStickersJson, type LocalStorySource, type Story, type StoryAudience, type StoryHighlight, type StorySlide, type StorySlideType } from "../lib/stories";

const LOCAL_KEY = "faithscroll.stories.local.v1";
type DraftSlide = { localKey: string; type: StorySlideType; text: string; background: string; scripture: string; stickersJson: string; source?: LocalStorySource; remoteId?: string; assetId?: string; assetStatus?: string };
const emptySlide = (type: StorySlideType = "text"): DraftSlide => ({ localKey: `${Date.now()}-${Math.random()}`, type, text: "", background: "#173f34", scripture: "", stickersJson: "[]" });
const pickExt = (name: string, mime: string) => name.split(".").pop() || mime.split("/")[1] || "bin";
function localError(error: unknown) {
  if (error instanceof StoryApiError && error.status === 401) return "Your session is not authorized. Sign in again; the local draft is retained.";
  if (error instanceof StoryApiError && error.status === 0) return "Stories service is unreachable. Your draft and app-private media copies are retained for retry.";
  if (error instanceof StoryApiError && error.status === 404) return "Stories are not available in this backend or the feature flag is off. Your draft is retained.";
  return "The server did not confirm the action. The draft is retained; retry or refresh before continuing.";
}
async function readLocal(): Promise<{ storyId?: string; audience: StoryAudience; slides: DraftSlide[] }> {
  try { const value = await SecureStore.getItemAsync(LOCAL_KEY); return value ? JSON.parse(value) : { audience: "public", slides: [emptySlide()] }; }
  catch { return { audience: "public", slides: [emptySlide()] }; }
}
async function saveLocal(value: { storyId?: string; audience: StoryAudience; slides: DraftSlide[] }) {
  // Only opaque metadata and app-sandbox source paths are stored here; auth tokens stay in Supabase auth storage.
  await SecureStore.setItemAsync(LOCAL_KEY, JSON.stringify({ ...value, slides: value.slides.slice(0, MAX_STORY_SLIDES) }));
}
async function stage(uri: string, name: string, mimeType: string, sizeBytes: number): Promise<LocalStorySource> {
  if (!mimeType.match(/^(image|video|audio)\//) || !sizeBytes || sizeBytes > MAX_STORY_MEDIA_BYTES) throw new Error("Choose an image, video, or audio file with a known size under 50 MiB.");
  const original = new File(uri);
  if (!original.exists) throw new Error("The selected file is no longer available. Select it again.");
  if (!Paths.document.exists) Paths.document.create({ intermediates: true });
  const target = new File(Paths.document, `story-${Date.now()}-${Math.floor(Math.random() * 1e9)}.${pickExt(name, mimeType).replace(/[^a-z0-9]/gi, "")}`);
  await original.copy(target);
  if (!target.exists) throw new Error("Could not copy media into private app storage.");
  return { localKey: `${Date.now()}-${Math.random()}`, uri: target.uri, name, mimeType, sizeBytes };
}
function UploadMedia({ uri, type }: { uri: string; type: StorySlideType }) {
  if (type === "image") return <Image source={{ uri }} style={styles.previewImage} resizeMode="contain" accessibilityLabel="Story image preview" />;
  return <View style={styles.mediaPreview}><Text style={styles.mediaIcon}>{type === "video" ? "▶" : "♫"}</Text><Text style={styles.light}>{type.toUpperCase()} preview</Text></View>;
}
function StoryVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri);
  return <VideoView player={player} style={styles.previewImage} nativeControls contentFit="contain" fullscreenOptions={{ enable: true }} />;
}
function StoryAudio({ uri }: { uri: string }) {
  const player = useAudioPlayer(uri); const status = useAudioPlayerStatus(player);
  return <View style={styles.mediaPreview}><Text style={styles.mediaIcon}>♫</Text><View style={styles.row}><Button title={status.playing ? "Pause audio" : "Play audio"} onPress={() => status.playing ? player.pause() : player.play()} secondary/><Text style={styles.light}>{status.isLoaded ? `${Math.floor(status.currentTime)}s / ${Math.floor(status.duration)}s` : "Loading audio…"}</Text></View></View>;
}
function StorySlideView({ slide, index, count }: { slide: StorySlide; index: number; count: number }) {
  const playback = storyPlaybackSource(slide);
  const uri = playback?.uri;
  return <View style={[styles.preview, { backgroundColor: slide.background || "#173f34" }]}>
    <Text style={styles.light}>{index + 1} / {count} · {slide.type}</Text>
    {playback?.kind === "image" ? <Image source={{ uri: playback.uri }} style={styles.previewImage} resizeMode="contain" /> : null}
    {playback?.kind === "video" ? <StoryVideo uri={playback.uri} /> : null}
    {playback?.kind === "audio" ? <StoryAudio uri={playback.uri} /> : null}
    {!!slide.text_content && <Text style={styles.light}>{slide.text_content}</Text>}
    {slide.scripture_reference ? <Text style={styles.scripture}>{slide.scripture_reference}</Text> : null}
    {(slide.stickers ?? []).map((sticker, i) => <Text key={`${i}-${sticker.emoji}`} style={styles.light}>{sticker.emoji}</Text>)}
  </View>;
}

export function MobileStoriesExperience({ session, accountKind, role }: { session: Session; accountKind: string; role?: string }) {
  const client = useMemo(() => createMobileStoriesClient({ apiBase: FAITHSCROLL_API, publishableKey: SUPABASE_PUBLISHABLE_KEY, accessToken: session.access_token }), [session.access_token]);
  const [stories, setStories] = useState<Story[]>([]); const [mine, setMine] = useState<Story[]>([]); const [highlights, setHighlights] = useState<StoryHighlight[]>([]);
  const [storyId, setStoryId] = useState<string | undefined>(); const [audience, setAudience] = useState<StoryAudience>("public");
  const [slides, setSlides] = useState<DraftSlide[]>([emptySlide()]); const [active, setActive] = useState(0); const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [featureEnabled, setFeatureEnabled] = useState(false);
  const [error, setError] = useState(""); const [notice, setNotice] = useState("Feature availability is controlled by the server; stories may remain disabled. Submissions are never directly published.");
  const [progress, setProgress] = useState(0); const [highlightTitle, setHighlightTitle] = useState(""); const [username, setUsername] = useState(""); const [publicHighlights, setPublicHighlights] = useState<StoryHighlight[]>([]); const [legalHold, setLegalHold] = useState(true);
  const cancelTask = useRef<(() => void) | null>(null); const canceled = useRef(false);
  const testAllowed = accountKind === "test" && featureEnabled; const ownerAllowed = role === "owner_staff" && featureEnabled;
  const current = slides[active] ?? slides[0]!;
  async function refresh() {
    setLoading(true); setError("");
    try {
      const configResponse = await fetch(`${FAITHSCROLL_API}/v1/config`, { headers: { apikey: SUPABASE_PUBLISHABLE_KEY } });
      if (!configResponse.ok) throw new Error("Stories availability could not be verified.");
      const config = await configResponse.json() as { flags?: Record<string, boolean>; legal_status?: string };
      setLegalHold(config.legal_status !== "approved");
      const enabled = config.flags?.stories === true; setFeatureEnabled(enabled);
      if (!enabled) { setStories([]); setMine([]); setHighlights([]); return; }
      const [feed, own, featured] = await Promise.all([client.feed(), client.mine(), client.highlightsMine()]);
      setStories(feed.stories ?? []); setMine(own.stories ?? []); setHighlights(featured.highlights ?? []);
    } catch (cause) { setError(localError(cause)); }
    finally { setLoading(false); }
  }
  useEffect(() => {
    let live = true;
    void readLocal().then((saved) => { if (live) { setStoryId(saved.storyId); setAudience(saved.audience); setSlides(saved.slides.length ? saved.slides : [emptySlide()]); } });
    void refresh(); return () => { live = false; };
  }, [session.access_token]);
  function updateSlide(patch: Partial<DraftSlide>) { setSlides((old) => old.map((item, i) => i === active ? { ...item, ...patch } : item)); }
  async function persist(next?: Partial<{ slides: DraftSlide[]; audience: StoryAudience; storyId?: string }>) {
    const value = { storyId: next?.storyId ?? storyId, audience: next?.audience ?? audience, slides: next?.slides ?? slides };
    await saveLocal(value);
  }
  function addSlide(type: StorySlideType) {
    if (slides.length >= MAX_STORY_SLIDES) { setError(`A story supports up to ${MAX_STORY_SLIDES} slides.`); return; }
    const fresh = emptySlide(type); setSlides((old) => [...old, fresh]); setActive(slides.length); setError("");
  }
  async function pickMedia(type: "image" | "video" | "audio") {
    setError("");
    try {
      let asset: { uri: string; name: string; mimeType: string; size: number } | undefined;
      if (type === "audio") {
        const result = await DocumentPicker.getDocumentAsync({ type: "audio/*", multiple: false, copyToCacheDirectory: true });
        if (result.canceled || !result.assets[0]) return;
        const item = result.assets[0]; const f = new File(item.uri); asset = { uri: item.uri, name: item.name, mimeType: item.mimeType ?? "audio/*", size: item.size ?? f.size };
      } else {
        const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!permission.granted) throw new Error("Photo-library permission is required to select media.");
        const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: type === "image" ? ["images"] : ["videos"], allowsMultipleSelection: false, quality: 1, exif: false, base64: false } as ImagePicker.ImagePickerOptions);
        if (result.canceled || !result.assets[0]) return;
        const item = result.assets[0]; const f = new File(item.uri); asset = { uri: item.uri, name: item.fileName ?? `${type}.${type === "image" ? "jpg" : "mp4"}`, mimeType: item.mimeType ?? `${type}/*`, size: item.fileSize ?? f.size };
      }
      const source = await stage(asset.uri, asset.name, asset.mimeType, asset.size);
      updateSlide({ type, source }); await persist({ slides: slides.map((s, i) => i === active ? { ...s, type, source } : s) });
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Media could not be selected."); }
  }
  async function ensureStory() {
    if (!storyId) {
      const result = await client.create(audience, createStoryIdempotencyKey());
      const id = result.story.id; setStoryId(id); await persist({ storyId: id }); return id;
    }
    await client.update(storyId, { audience }); return storyId;
  }
  function uploadFactory(uri: string, signedUrl: string, mimeType: string, onProgress: (fraction: number) => void) {
    const task = new UploadTask(new File(uri), signedUrl, { httpMethod: "PUT", uploadType: UploadType.BINARY_CONTENT, headers: { "Content-Type": mimeType, "x-upsert": "false" }, onProgress: ({ bytesSent, totalBytes }) => onProgress(totalBytes ? Math.min(1, bytesSent / totalBytes) : 0) });
    return task;
  }
  async function saveStory(submit: boolean) {
    if (!testAllowed) { setError("Story drafts and submissions are restricted to the active staging test account."); return; }
    if (busy) return;
    setBusy(true); setError(""); setNotice(""); setProgress(0); canceled.current = false;
    let assetId: string | undefined;
    try {
      if (slides.length < 1 || slides.length > MAX_STORY_SLIDES) throw new Error(`Use 1–${MAX_STORY_SLIDES} slides.`);
      const stickerIssues = slides.map((s) => validateStoryStickersJson(s.stickersJson).error).filter(Boolean);
      if (stickerIssues.length) throw new Error(stickerIssues[0]);
      const id = await ensureStory();
      for (let i = 0; i < slides.length; i++) {
        const draft = slides[i]!; const stickers = normalizeStoryStickers(JSON.parse(draft.stickersJson || "[]"));
        const data = { type: draft.type, text_content: draft.text.trim() || undefined, background: draft.background.trim() || undefined, stickers, scripture_reference: draft.scripture.trim() || undefined };
        let slideId = draft.remoteId;
        if (slideId) await client.updateSlide(id, slideId, data);
        else { const response = await client.createSlide(id, data); slideId = response.slide.id; setSlides((old) => old.map((s, n) => n === i ? { ...s, remoteId: slideId } : s)); }
        if (draft.source && slideId && draft.assetStatus !== "ready") {
          const intent = draft.assetId ? await client.retry(draft.assetId) : await client.createUpload(slideId, draft.source.mimeType, draft.source.sizeBytes); assetId = intent.asset_id;
          const uploading = slides.map((s, n) => n === i ? { ...s, remoteId: slideId, assetId: intent.asset_id, assetStatus: "uploading", source: { ...draft.source!, slideId } } : s);
          setSlides(uploading); await persist({ slides: uploading });
          const task = uploadFactory(draft.source.uri, intent.signed_url, draft.source.mimeType, (f) => setProgress(Math.round(((i + f) / slides.length) * 100)));
          cancelTask.current = () => task.cancel(); const result = await task.uploadAsync(); cancelTask.current = null;
          if (result.status < 200 || result.status >= 300) throw new Error(`Binary upload failed (${result.status}); retry is available.`);
          if (canceled.current) throw new Error("Upload canceled. Draft and local file are retained.");
          await client.complete(assetId); assetId = undefined;
          setSlides((old) => { const updated = old.map((s, n) => n === i ? { ...s, assetStatus: "ready" } : s); void saveLocal({ storyId: id, audience, slides: updated }); return updated; });
        }
      }
      await persist();
      if (submit) {
        if (canceled.current) throw new Error("Canceled before submission; draft remains saved.");
        const response = await client.submit(id); const status = response.story?.status ?? response.status ?? "pending_review";
        setNotice(`Server status: ${status.replaceAll("_", " ")}. Moderation is server-controlled; this action does not publish directly.`);
      } else setNotice("Draft saved to the authenticated server and private app storage; not published.");
      await refresh();
    } catch (cause) {
      if (assetId) { try { await client.cancel(assetId); } catch { /* Keep the original error and preserve sources for retry. */ } }
      setError(cause instanceof Error && !(cause instanceof StoryApiError) ? cause.message : localError(cause));
      try { await persist(); } catch { /* Server errors must not erase editor state. */ }
    } finally { cancelTask.current = null; setBusy(false); }
  }
  async function restore(story: Story) {
    try {
      setStoryId(story.id); setAudience(story.audience ?? "public");
      const local = await readLocal();
      const mapped = story.slides.map((slide) => {
        const source = local.slides.find((s) => s.remoteId === slide.id || s.source?.slideId === slide.id)?.source;
        return { ...emptySlide(slide.type), remoteId: slide.id, assetId: slide.asset?.id, text: slide.text_content ?? "", background: slide.background ?? "#173f34", scripture: slide.scripture_reference ?? "", stickersJson: JSON.stringify(slide.stickers ?? [], null, 2), source, assetStatus: slide.asset?.status };
      });
      const next = mapped.length ? mapped : [emptySlide()]; setSlides(next); setActive(0); await persist({ storyId: story.id, slides: next, audience: story.audience ?? "public" });
      setNotice(sourceCount(next) ? "Draft restored with saved app-private media sources." : "Server draft restored. Re-select media if an interrupted upload has no local source file.");
    } catch { setError("Could not restore this story draft."); }
  }
  function sourceCount(items: DraftSlide[]) { return items.filter((s) => !!s.source).length; }
  async function refreshPublicHighlights() {
    if (!username.trim()) return;
    try { const result = await client.highlightsFor(username.trim().replace(/^@/, "")); setPublicHighlights(result.highlights ?? []); setError(""); }
    catch (cause) { setError(localError(cause)); }
  }
  async function createHighlight() {
    if (!highlightTitle.trim()) return;
    try { await client.createHighlight(highlightTitle.trim()); setHighlightTitle(""); const result = await client.highlightsMine(); setHighlights(result.highlights ?? []); }
    catch (cause) { setError(localError(cause)); }
  }
  async function mutateHighlight(fn: () => Promise<unknown>) {
    try { await fn(); const result = await client.highlightsMine(); setHighlights(result.highlights ?? []); }
    catch (cause) { setError(localError(cause)); }
  }
  const remainingStories = stories.filter((s) => s.status === "active" && (!s.expires_at || new Date(s.expires_at).getTime() > Date.now()));
  return <View style={styles.panel}>
    <Text style={styles.heading}>Stories</Text>
    <Text style={styles.muted}>Authenticated staging account only. Feature flags may keep this unavailable. Server visibility, expiration, moderation and media access are authoritative; no engagement totals are fabricated.</Text>
    {!testAllowed && <Text accessibilityRole="alert" style={styles.alert}>Stories are available only to the active staging test account.</Text>}
    <View style={styles.row}><Text style={styles.section}>Story feed · {remainingStories.length} available</Text><Button title="Refresh" onPress={() => void refresh()} disabled={loading || busy} secondary /></View>
    {loading && <View style={styles.row}><ActivityIndicator color="#14624d"/><Text style={styles.muted}>Loading authorized stories…</Text></View>}
    {!loading && remainingStories.length > 0 && remainingStories.map((story) => <View key={story.id} style={styles.storyCard}>
      <Text style={styles.section}>{story.author?.display_name ?? story.author?.username ?? "Story"}</Text>
      <Text style={styles.muted}>{story.status.replaceAll("_", " ")}{story.expires_at ? ` · expires ${new Date(story.expires_at).toLocaleString()}` : " · expiration server-controlled"}</Text>
      {story.slides.map((slide, i) => <StorySlideView key={slide.id} slide={slide} index={i} count={story.slides.length} />)}
    </View>)}
    {!loading && remainingStories.length === 0 && <Text style={styles.muted}>No currently visible stories were returned by the server.</Text>}
    <View style={styles.divider}/><Text style={styles.section}>Your stories and drafts</Text>
    {mine.map((story) => <View key={story.id} style={styles.storyCard}><View style={styles.row}><View style={styles.flex}><Text style={styles.itemTitle}>{story.status.replaceAll("_", " ")} · {story.slides.length} slides</Text><Text style={styles.muted}>Moderation: {(story.moderation_status ?? "server-controlled").replaceAll("_", " ")}{story.expires_at ? ` · expires ${new Date(story.expires_at).toLocaleDateString()}` : ""}</Text></View>{story.status === "draft" || story.status === "uploading" ? <Button title="Restore / edit" onPress={() => void restore(story)} disabled={busy} secondary/> : null}</View>{story.slides.map((slide, index) => <StorySlideView key={slide.id} slide={slide} index={index} count={story.slides.length} />)}</View>)}
    <Text style={styles.section}>Create or edit multi-slide story</Text>
    {!!storyId && <Text style={styles.muted}>Editing server draft {storyId.slice(0, 8)}…</Text>}
    <View style={styles.row}><Text style={styles.muted}>Audience</Text>{(["public", "followers", "friends"] as StoryAudience[]).map((item) => <Pressable key={item} disabled={busy || !testAllowed} onPress={() => setAudience(item)} style={[styles.pill, audience === item && styles.pillSelected]}><Text style={[styles.pillText, audience === item && styles.pillTextSelected]}>{item}</Text></Pressable>)}</View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>{slides.map((s, i) => <Pressable key={s.localKey} onPress={() => setActive(i)} style={[styles.pill, active === i && styles.pillSelected]}><Text style={[styles.pillText, active === i && styles.pillTextSelected]}>Slide {i + 1} · {s.type}</Text></Pressable>)}<Button title="+ Text" onPress={() => addSlide("text")} disabled={busy || slides.length >= MAX_STORY_SLIDES}/><Button title="+ Image" onPress={() => addSlide("image")} disabled={busy || slides.length >= MAX_STORY_SLIDES} secondary/><Button title="+ Video" onPress={() => addSlide("video")} disabled={busy || slides.length >= MAX_STORY_SLIDES} secondary/><Button title="+ Audio" onPress={() => addSlide("audio")} disabled={busy || slides.length >= MAX_STORY_SLIDES} secondary/></ScrollView>
    {!!current && <View style={[styles.editor, { backgroundColor: current.background || "#173f34" }]}>
      <Text style={styles.light}>Slide {active + 1} preview · {current.type}</Text>
      <TextInput accessibilityLabel="Story text" placeholder="Add story text" placeholderTextColor="#d7e4db" value={current.text} onChangeText={(text) => updateSlide({ text })} multiline maxLength={2000} style={styles.storyText}/>
      {current.source ? <UploadMedia uri={current.source.uri} type={current.type}/> : null}
      <TextInput accessibilityLabel="Slide background color" placeholder="Background (color or server-supported token)" value={current.background} onChangeText={(background) => updateSlide({ background: background.slice(0, 64) })} maxLength={64} style={styles.input}/>
      <TextInput accessibilityLabel="Scripture reference" placeholder="Scripture reference (optional)" value={current.scripture} onChangeText={(scripture) => updateSlide({ scripture })} maxLength={120} style={styles.input}/>
      <TextInput accessibilityLabel="Sticker JSON" placeholder='Sticker JSON: [{"emoji":"✨","x":0.5,"y":0.5,"rotation":0}]' value={current.stickersJson} onChangeText={(stickersJson) => updateSlide({ stickersJson })} multiline style={[styles.input, styles.code]}/>
      <View style={styles.row}><Button title={`Choose ${current.type === "text" ? "image" : current.type}`} onPress={() => void pickMedia(current.type === "video" || current.type === "audio" ? current.type : "image")} disabled={busy || !testAllowed} secondary/><Button title="Remove slide" onPress={() => { if (slides.length <= 1) return; const next = slides.filter((_, i) => i !== active); setSlides(next); setActive(Math.max(0, active - 1)); }} disabled={busy || slides.length <= 1} secondary/></View>
    </View>}
    {!loading && !featureEnabled && <Text accessibilityRole="alert" style={styles.muted}>Stories are disabled by the server feature flag. No Stories actions are available.</Text>}
    {!!error && <Text accessibilityRole="alert" style={styles.alert}>{error}</Text>}{!!notice && <Text accessibilityRole="alert" style={styles.notice}>{notice}</Text>}
    {busy && <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: progress }}><Text style={styles.muted}>{progress}% uploaded</Text><View style={styles.progress}><View style={[styles.progressFill, { width: `${progress}%` }]}/></View><Button title="Cancel upload" onPress={() => { canceled.current = true; cancelTask.current?.(); setNotice("Cancellation requested; draft and local media remain available for retry."); }} disabled={false} secondary/></View>}
    <View style={styles.row}><Button title={busy ? "Saving…" : "Save draft"} onPress={() => void saveStory(false)} disabled={busy || !testAllowed} secondary/><Button title={busy ? "Working…" : "Submit for review"} onPress={() => void saveStory(true)} disabled={busy || !testAllowed}/></View>
    <View style={styles.divider}/><Text style={styles.section}>Highlights</Text><Text style={styles.muted}>Organize eligible stories; the server validates ownership and expiration.</Text>
    <View style={styles.row}><TextInput accessibilityLabel="New highlight title" placeholder="Highlight title" value={highlightTitle} onChangeText={setHighlightTitle} maxLength={80} style={[styles.input, styles.flex]}/><Button title="Create" onPress={() => void createHighlight()} disabled={!testAllowed || !highlightTitle.trim()} /></View>
    {highlights.map((h) => <View key={h.id} style={styles.highlight}><View style={styles.row}><TextInput accessibilityLabel={`Edit highlight ${h.title}`} defaultValue={h.title} onEndEditing={(e) => { const value = e.nativeEvent.text.trim(); if (value && value !== h.title) void mutateHighlight(() => client.updateHighlight(h.id, value)); }} maxLength={80} style={[styles.input, styles.flex]}/><Button title="Add latest" onPress={() => { const candidate = mine.find((s) => s.status === "active" && !h.items.some((x) => x.story_id === s.id)); if (candidate) void mutateHighlight(() => client.addHighlightItem(h.id, candidate.id)); else setError("No additional eligible active story is available."); }} disabled={!testAllowed}/></View>
      {h.items.map((item, i) => <View key={item.story_id}><View style={styles.row}><Text style={styles.muted}>Story {i + 1} · {item.story_id.slice(0, 8)}</Text><Button title="↑" onPress={() => { if (!i) return; const ids = h.items.map((x) => x.story_id); [ids[i - 1], ids[i]] = [ids[i]!, ids[i - 1]!]; void mutateHighlight(() => client.reorderHighlight(h.id, ids)); }} disabled={!testAllowed || i === 0} secondary/><Button title="↓" onPress={() => { if (i >= h.items.length - 1) return; const ids = h.items.map((x) => x.story_id); [ids[i], ids[i + 1]] = [ids[i + 1]!, ids[i]!]; void mutateHighlight(() => client.reorderHighlight(h.id, ids)); }} disabled={!testAllowed || i >= h.items.length - 1} secondary/><Button title="Remove" onPress={() => void mutateHighlight(() => client.removeHighlightItem(h.id, item.story_id))} disabled={!testAllowed} secondary/></View>{item.story?.slides.map((slide, index) => <StorySlideView key={slide.id} slide={slide} index={index} count={item.story!.slides.length} />)}</View>)}
    </View>)}
    <View style={styles.row}><TextInput accessibilityLabel="Username for public highlights" placeholder="Username" value={username} onChangeText={setUsername} style={[styles.input, styles.flex]}/><Button title="View highlights" onPress={() => void refreshPublicHighlights()} disabled={!username.trim()}/></View>
    {publicHighlights.map((h) => <View key={h.id} style={styles.highlight}><Text style={styles.itemTitle}>{h.title}</Text><Text style={styles.muted}>{h.items.length} items · server-authorized</Text>{h.items.map((item) => <View key={item.story_id}>{item.story?.slides.map((slide, index) => <StorySlideView key={slide.id} slide={slide} index={index} count={item.story!.slides.length} />)}</View>)}</View>)}
    {ownerAllowed && <OwnerStories client={client} legalHold={legalHold} />}
  </View>;
}
function OwnerStories({ client, legalHold }: { client: ReturnType<typeof createMobileStoriesClient>; legalHold: boolean }) {
  const [items, setItems] = useState<Story[]>([]); const [message, setMessage] = useState(""); const [busy, setBusy] = useState(false);
  async function load() { try { const result = await client.ownerList(); setItems(result.stories ?? []); setMessage(""); } catch (error) { setMessage(localError(error)); } }
  useEffect(() => { void load(); }, []);
  async function act(action: () => Promise<unknown>) { setBusy(true); try { await action(); await load(); } catch (error) { setMessage(localError(error)); } finally { setBusy(false); } }
  return <View style={styles.owner}><Text style={styles.section}>Owner official Stories</Text><Text style={styles.muted}>Server authorization and AAL2 are mandatory. Official submissions and approvals remain blocked during legal hold.</Text>{legalHold && <Text accessibilityRole="alert" style={styles.alert}>Legal hold is active; official Story creation/submission and approval are disabled.</Text>}<Button title="Create official draft" onPress={() => void act(() => client.ownerCreate("public", createStoryIdempotencyKey()))} disabled={busy || legalHold}/>{items.map((story) => <View key={story.id} style={styles.row}><Text style={styles.muted}>{story.id.slice(0, 8)} · {story.status} · {story.moderation_status}</Text>{story.status === "draft" && <Button title="Submit for review" onPress={() => void act(() => client.ownerSubmit(story.id))} disabled={busy || legalHold} secondary/>}{story.status === "pending_review" && <><Button title="Approve" onPress={() => void act(() => client.ownerReview(story.id, "approved"))} disabled={busy || (legalHold && story.is_official)} secondary/><Button title="Reject" onPress={() => void act(() => client.ownerReview(story.id, "rejected"))} disabled={busy} secondary/></>}</View>)}{!!message && <Text accessibilityRole="alert" style={styles.alert}>{message}</Text>}</View>;
}
function Button({ title, onPress, disabled, secondary }: { title: string; onPress: () => void; disabled?: boolean; secondary?: boolean }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.button, secondary && styles.buttonSecondary, disabled && styles.disabled]}><Text style={[styles.buttonText, secondary && styles.buttonSecondaryText]}>{title}</Text></Pressable>;
}
const styles = StyleSheet.create({
  panel: { backgroundColor: "#fff", borderRadius: 12, borderWidth: 1, borderColor: "#e2e8df", padding: 14, gap: 10, marginTop: 12 }, heading: { color: "#183c31", fontSize: 19, fontWeight: "700" }, section: { color: "#183c31", fontSize: 15, fontWeight: "700" }, itemTitle: { color: "#20392e", fontWeight: "700" }, muted: { color: "#606960", lineHeight: 19, flexShrink: 1 }, row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 7, flexWrap: "wrap" }, flex: { flex: 1 }, storyCard: { gap: 7, borderBottomWidth: 1, borderColor: "#e6eae4", paddingBottom: 10 }, editor: { gap: 9, padding: 12, borderRadius: 12, minHeight: 170 }, preview: { gap: 7, padding: 12, minHeight: 100, borderRadius: 9 }, light: { color: "#fff", lineHeight: 21 }, storyText: { color: "#fff", fontSize: 22, minHeight: 55, textAlignVertical: "top" }, scripture: { color: "#ead9a6", fontWeight: "700" }, previewImage: { width: "100%", height: 220, backgroundColor: "#17231e", borderRadius: 9 }, mediaPreview: { height: 105, backgroundColor: "#294a3f", borderRadius: 9, alignItems: "center", justifyContent: "center", gap: 5 }, mediaIcon: { color: "#ead9a6", fontSize: 32 }, input: { minHeight: 42, borderWidth: 1, borderColor: "#cbd5ca", borderRadius: 8, padding: 9, color: "#202923", backgroundColor: "#fff" }, code: { minHeight: 75, fontFamily: "monospace" }, button: { minHeight: 38, paddingHorizontal: 11, paddingVertical: 8, alignItems: "center", justifyContent: "center", backgroundColor: "#14624d", borderRadius: 8 }, buttonSecondary: { backgroundColor: "#fff", borderColor: "#b9c9be", borderWidth: 1 }, buttonText: { color: "#fff", fontWeight: "700" }, buttonSecondaryText: { color: "#245944" }, disabled: { opacity: 0.45 }, pill: { borderWidth: 1, borderColor: "#b9c9be", borderRadius: 18, paddingHorizontal: 11, paddingVertical: 7 }, pillSelected: { backgroundColor: "#14624d", borderColor: "#14624d" }, pillText: { color: "#245944", fontWeight: "600" }, pillTextSelected: { color: "#fff" }, alert: { color: "#922f2f", backgroundColor: "#fae9e6", padding: 10, borderRadius: 8 }, notice: { color: "#1d5c3e", backgroundColor: "#e4f2e8", padding: 9, borderRadius: 8 }, divider: { height: 1, backgroundColor: "#e3e9e1", marginVertical: 4 }, progress: { height: 5, backgroundColor: "#e6eae4", borderRadius: 4 }, progressFill: { height: 5, backgroundColor: "#3b9b73", borderRadius: 4 }, highlight: { gap: 6, padding: 9, backgroundColor: "#f7f9f6", borderRadius: 8 }, owner: { gap: 8, padding: 10, borderWidth: 1, borderColor: "#ddc990", borderRadius: 9, backgroundColor: "#fcfaf4" },
});
