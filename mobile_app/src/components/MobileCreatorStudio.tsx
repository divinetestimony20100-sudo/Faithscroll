import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { Session } from "@supabase/supabase-js";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { File, Paths, UploadTask, UploadType } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { FAITHSCROLL_API, SUPABASE_PUBLISHABLE_KEY } from "../lib/supabase";
import {
  canSubmitCarousel, ContentApiError, createDraftIdempotencyKey, createMobileContentClient, uploadLocalMedia,
  type ContentFormat, type CreatorDraft, type DraftAsset, type LocalMedia,
} from "../lib/contentPublishing";

const MAX_BYTES = 50 * 1024 * 1024;
const MEDIA_INDEX = "faithscroll.native_creator.media.v1";
type LocalRecord = LocalMedia & { localKey: string; draftId?: string };
const FORMATS: { key: ContentFormat; title: string }[] = [
  { key: "video", title: "Video" }, { key: "image", title: "Image" },
  { key: "carousel", title: "Carousel" }, { key: "audio", title: "Audio" },
];

function apiError(cause: unknown): string {
  if (cause instanceof ContentApiError && cause.status === 401) return "Your session is no longer authorized. Sign in again; the saved draft remains on the server.";
  if (cause instanceof ContentApiError && cause.status === 0) return "The content service could not be reached. The local media copy and saved draft were kept; retry when connected.";
  if (cause instanceof ContentApiError && cause.code === "legal_hold") return "Submission is blocked by the active legal hold. Your private draft is retained.";
  if (cause instanceof ContentApiError && cause.code === "media_set_invalid") return "The server did not accept this media set. A carousel requires 2–10 ready images.";
  if (cause instanceof ContentApiError && cause.code === "relationship_privacy_not_active") return "This API currently accepts public-audience drafts only. No privacy rule was bypassed.";
  return "The server did not confirm this action. Your draft and picked files are preserved; retry or refresh the creator list.";
}
function randomName(extension: string) {
  return `media-${Date.now()}-${Math.floor(Math.random() * 1e9)}.${extension.replace(/[^a-z0-9]/gi, "") || "bin"}`;
}
function parseTopicText(value: string): string[] | null {
  const raw = value.split(",").map((topic) => topic.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ")).filter(Boolean);
  const topics = [...new Set(raw)];
  return topics.length <= 10 && topics.every((topic) => topic.length >= 2 && topic.length <= 40
    && /^[\p{L}\p{N}][\p{L}\p{N}_ -]{1,39}$/u.test(topic)) ? topics : null;
}

async function readIndex(): Promise<LocalRecord[]> {
  try { const raw = await SecureStore.getItemAsync(MEDIA_INDEX); return raw ? JSON.parse(raw) as LocalRecord[] : []; }
  catch { return []; }
}
async function writeIndex(records: LocalRecord[]) {
  // The server remains the source of truth for draft metadata; this bounded local index only maps
  // server asset IDs to app-sandbox file copies so interrupted uploads can resume without repicking.
  await SecureStore.setItemAsync(MEDIA_INDEX, JSON.stringify(records.slice(-120)));
}
async function persistPickedFile(uri: string, extension: string): Promise<string> {
  const original = new File(uri);
  if (!original.exists) throw new Error("The selected file is no longer available. Select it again.");
  if (!Paths.document.exists) Paths.document.create({ intermediates: true });
  const target = new File(Paths.document, randomName(extension));
  await original.copy(target);
  if (!target.exists) throw new Error("The selected file could not be saved in the app's private draft storage.");
  return target.uri;
}

export function MobileCreatorStudio({ session, accountKind }: { session: Session; accountKind: string }) {
  const [drafts, setDrafts] = useState<CreatorDraft[]>([]);
  const [format, setFormat] = useState<ContentFormat>("video");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");
  const [altText, setAltText] = useState("");
  const [topicsText, setTopicsText] = useState("");
  const [selected, setSelected] = useState<LocalRecord[]>([]);
  const [index, setIndex] = useState<LocalRecord[]>([]);
  const indexRef = useRef<LocalRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentStatus, setCurrentStatus] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const cancelTask = useRef<(() => void) | null>(null);
  const cancelRequested = useRef(false);
  const client = useMemo(() => createMobileContentClient({ apiBase: FAITHSCROLL_API, publishableKey: SUPABASE_PUBLISHABLE_KEY, accessToken: session.access_token }), [session.access_token]);

  async function refresh() {
    setLoading(true); setError("");
    try {
      const [result, local] = await Promise.all([client.listMine(), readIndex()]);
      setDrafts(result.posts); setIndex(local); indexRef.current = local;
      if (activeId) {
        const saved = result.posts.find((post) => post.id === activeId);
        if (saved) setCurrentStatus(`${saved.status.replaceAll("_", " ")} · moderation ${saved.moderation_status.replaceAll("_", " ")}`);
      }
    } catch (cause) { setError(apiError(cause)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, [session.access_token]);

  function startNew(nextFormat: ContentFormat) {
    if (busy) return;
    setFormat(nextFormat); setActiveId(null); setTitle(""); setCaption(""); setAltText(""); setTopicsText(""); setSelected([]); setCurrentStatus("New private draft · not submitted"); setError(""); setNotice("");
  }
  function restoreDraft(draft: CreatorDraft) {
    if (busy || draft.is_official) return;
    const restored = index.filter((record) => record.draftId === draft.id || draft.post_media_assets.some((asset) => asset.id === record.assetId));
    setActiveId(draft.id); setFormat(draft.format); setTitle(draft.title ?? ""); setCaption(draft.caption); setAltText(draft.alt_text ?? ""); setTopicsText((draft.topics ?? []).join(", ")); setSelected(restored);
    setCurrentStatus(`${draft.status.replaceAll("_", " ")} · moderation ${draft.moderation_status.replaceAll("_", " ")}`);
    setError(""); setNotice(restored.length ? "Draft restored with app-sandbox media copies available for retry." : "Draft metadata restored from the authenticated server. Re-select media if a failed upload has no local source copy.");
  }
  function validateForm() {
    if (caption.length > 5000 || title.length > 160 || altText.length > 500) return "Text exceeds the current server limits.";
    if (parseTopicText(topicsText) === null) return "Enter up to 10 topics, each 2–40 letters, numbers, spaces, underscores or hyphens, separated by commas.";
    if (format === "audio" && !title.trim()) return "Audio posts require a title.";
    if ((format === "image" || format === "carousel") && !altText.trim()) return "Image posts require alt text.";
    if (format === "carousel" && selected.length > 10) return "A carousel supports at most 10 images.";
    if (selected.some((item) => !item.sizeBytes || item.sizeBytes > MAX_BYTES)) return "Each selected file must have a known size under 50 MiB.";
    return "";
  }
  async function ensureDraft() {
    const issue = validateForm(); if (issue) throw new Error(issue);
    const input = { format, title: title.trim() || null, caption, alt_text: altText.trim() || null, topics: parseTopicText(topicsText) ?? [], audience: "public" as const };
    if (activeId) {
      await client.updateDraft(activeId, input);
      return activeId;
    }
    const created = await client.createDraft({ ...input, idempotency_key: createDraftIdempotencyKey() });
    setActiveId(created.post.id); setCurrentStatus(`${created.post.status.replaceAll("_", " ")} · moderation ${created.post.moderation_status.replaceAll("_", " ")}`);
    return created.post.id;
  }
  async function saveDraft() {
    setBusy(true); setError(""); setNotice("");
    try {
      const postId = await ensureDraft();
      if (selected.length) {
        const savedSources = [...indexRef.current.filter((record) => record.draftId !== postId && !selected.some((source) => source.localKey === record.localKey)), ...selected.map((record) => ({ ...record, draftId: postId }))];
        indexRef.current = savedSources; setIndex(savedSources); await writeIndex(savedSources);
      }
      setNotice("Draft saved to the authenticated server. It remains private and is not in feeds.");
      setCurrentStatus("draft · not submitted");
      await refresh();
      setActiveId(postId);
    } catch (cause) { setError(cause instanceof Error && !(cause instanceof ContentApiError) ? cause.message : apiError(cause)); }
    finally { setBusy(false); }
  }

  async function pickImageSet(carousel: boolean) {
    setError("");
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) { setError("Photo-library permission is required to select media. No file was read."); return; }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: carousel, selectionLimit: carousel ? 10 : 1, quality: 1, exif: false, base64: false, copyToCacheDirectory: true } as ImagePicker.ImagePickerOptions);
    if (result.canceled) return;
    const chosen = carousel ? result.assets : result.assets.slice(0, 1);
    try {
      const staged: LocalRecord[] = [];
      for (const asset of chosen) {
        const mimeType = asset.mimeType ?? "";
        const file = new File(asset.uri);
        const sizeBytes = asset.fileSize ?? file.size;
        if (!mimeType.startsWith("image/") || !sizeBytes || sizeBytes > MAX_BYTES) throw new Error("Choose a supported JPEG, PNG, WebP or GIF image smaller than 50 MiB.");
        const extension = asset.fileName?.split(".").pop() || mimeType.split("/")[1] || "img";
        const uri = await persistPickedFile(asset.uri, extension);
        staged.push({ localKey: randomName("ref"), uri, name: asset.fileName ?? "image", mimeType, sizeBytes, role: "image" });
      }
      setSelected((current) => carousel ? [...current.filter((entry) => entry.role !== "image"), ...staged].slice(0, 10) : staged);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The image could not be staged in private app storage."); }
  }
  async function pickVideo() {
    setError("");
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) { setError("Photo-library permission is required to select a video."); return; }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["videos"], allowsMultipleSelection: false, quality: 1, exif: false, base64: false } as ImagePicker.ImagePickerOptions);
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0]; const file = new File(asset.uri); const sizeBytes = asset.fileSize ?? file.size; const mimeType = asset.mimeType ?? "";
    if (!mimeType.startsWith("video/") || !sizeBytes || sizeBytes > MAX_BYTES) { setError("Choose a supported MP4, QuickTime or WebM video smaller than 50 MiB."); return; }
    try { const uri = await persistPickedFile(asset.uri, asset.fileName?.split(".").pop() ?? "mp4"); setSelected([{ localKey: randomName("ref"), uri, name: asset.fileName ?? "video", mimeType, sizeBytes, role: "primary" }]); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Video could not be copied into app storage."); }
  }
  async function pickAudio() {
    setError("");
    const result = await DocumentPicker.getDocumentAsync({ type: "audio/*", multiple: false, copyToCacheDirectory: true });
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0]; const file = new File(asset.uri); const sizeBytes = asset.size ?? file.size; const mimeType = asset.mimeType ?? "";
    if (!mimeType.startsWith("audio/") || !sizeBytes || sizeBytes > MAX_BYTES) { setError("Choose a supported MP3, M4A, AAC or WAV audio file smaller than 50 MiB."); return; }
    try { const uri = await persistPickedFile(asset.uri, asset.name.split(".").pop() ?? "mp3"); setSelected([{ localKey: randomName("ref"), uri, name: asset.name, mimeType, sizeBytes, role: "primary" }]); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Audio could not be copied into app storage."); }
  }

  function taskFactory(uri: string, signedUrl: string, mimeType: string, onProgress: (fraction: number) => void) {
    return new UploadTask(new File(uri), signedUrl, {
      httpMethod: "PUT", uploadType: UploadType.BINARY_CONTENT,
      headers: { "Content-Type": mimeType, "x-upsert": "false" },
      onProgress: ({ bytesSent, totalBytes }) => onProgress(totalBytes > 0 ? Math.min(1, bytesSent / totalBytes) : 0),
    });
  }
  async function uploadAndSubmit() {
    setBusy(true); setError(""); setNotice(""); setProgress(0); cancelRequested.current = false;
    let currentAssetId: string | null = null;
    try {
      const postId = await ensureDraft();
      const initial = drafts.find((draft) => draft.id === postId);
      if (selected.length) {
        const savedSources = [...indexRef.current.filter((record) => record.draftId !== postId && !selected.some((source) => source.localKey === record.localKey)), ...selected.map((record) => ({ ...record, draftId: postId }))];
        indexRef.current = savedSources; setIndex(savedSources); await writeIndex(savedSources);
      }
      const alreadyReady = initial?.post_media_assets.filter((asset) => asset.status === "ready" && (format === "carousel" ? asset.role === "image" : asset.role === (format === "image" ? "image" : "primary"))) ?? [];
      const pendingSelectedCount = selected.filter((local) => !alreadyReady.some((asset) => asset.id === local.assetId)).length;
      if (format === "carousel" && !canSubmitCarousel(alreadyReady, pendingSelectedCount)) throw new Error("Select at least two images for a carousel before submitting.");
      const media = selected.length ? selected : index.filter((entry) => initial?.post_media_assets.some((asset) => asset.id === entry.assetId));
      const required = format === "carousel" ? 2 : 1;
      if (alreadyReady.length + pendingSelectedCount < required) throw new Error(format === "carousel" ? "Select at least two images before uploading." : "Select the media file before uploading.");
      for (let i = 0; i < media.length; i++) {
        const local = media[i]!;
        const existing = initial?.post_media_assets.find((asset) => asset.id === local.assetId);
        if (existing?.status === "ready") continue;
        if (existing && (existing.expected_mime_type !== local.mimeType || existing.expected_size_bytes !== local.sizeBytes || existing.role !== local.role)) {
          throw new Error("Retry must use the exact original file type, size and role. The saved draft was not changed.");
        }
        const intent = existing
          ? await client.retryUpload(existing.id, { role: local.role, mimeType: local.mimeType, sizeBytes: local.sizeBytes })
          : await client.createUploadIntent(postId, { role: local.role, mimeType: local.mimeType, sizeBytes: local.sizeBytes });
        currentAssetId = intent.asset_id;
        const savedSource: LocalRecord = { ...local, assetId: intent.asset_id, localKey: `asset:${intent.asset_id}` };
        const nextIndex = [...indexRef.current.filter((entry) => entry.assetId !== intent.asset_id && entry.localKey !== local.localKey), { ...savedSource, draftId: postId }];
        indexRef.current = nextIndex; setIndex(nextIndex); await writeIndex(nextIndex);
        await uploadLocalMedia({
          media: savedSource, signedUrl: intent.signed_url, createTask: taskFactory,
          onProgress: (fraction) => setProgress(Math.round(((i + fraction) / media.length) * 100)),
          setCancel: (cancel) => { cancelTask.current = cancel; },
        });
        if (cancelRequested.current) throw new Error("Upload canceled. The saved draft and local media copy were preserved.");
        await client.completeUpload(intent.asset_id);
        currentAssetId = null;
      }
      if (cancelRequested.current) throw new Error("Upload canceled. Your saved draft was kept and was not submitted.");
      const result = await client.submit(postId);
      setCurrentStatus(`${result.status.replaceAll("_", " ")} · moderation review is server-controlled`);
      setNotice(result.status === "pending_review" ? "Submitted to moderation review. This is not direct publication; the item remains out of feeds until server/Owner approval." : result.message ?? "The server accepted the request but has not approved or published the content.");
      await refresh(); setActiveId(postId);
    } catch (cause) {
      if (currentAssetId) {
        try { await client.cancelUpload(currentAssetId); } catch { /* Preserve the original failure and rely on server expiry/reconciliation. */ }
      }
      setError(cause instanceof Error && !(cause instanceof ContentApiError) ? cause.message : apiError(cause));
      await refresh();
    } finally { cancelTask.current = null; setBusy(false); }
  }
  function cancelUpload() { cancelRequested.current = true; cancelTask.current?.(); setNotice("Cancellation requested. The server cancellation route will mark the asset failed; the draft remains saved."); }
  function removeSelected(localKey: string) { if (!busy) setSelected((current) => current.filter((media) => media.localKey !== localKey)); }
  const currentDraft = drafts.find((draft) => draft.id === activeId);

  return <View style={styles.panel}>
    <Text style={styles.heading}>Creator studio</Text>
    <Text style={styles.muted}>Authenticated staging test account only. Media is copied into private app storage; the server decides ownership, readiness, visibility and moderation. Submission never bypasses review.</Text>
    {accountKind !== "test" && <Text accessibilityRole="alert" style={styles.alert}>Publishing is limited to staging test accounts.</Text>}
    {loading ? <View style={styles.row}><ActivityIndicator color="#14624d" /><Text style={styles.muted}>Loading your server-saved drafts…</Text></View> : <>
      <View style={styles.row}><Text style={styles.section}>Your content · recent 25</Text><Button label="Refresh" onPress={() => void refresh()} disabled={busy} secondary /></View>
      {drafts.length === 0 ? <Text style={styles.muted}>No creator drafts or published records were returned by the authenticated API.</Text> : drafts.map((draft) => <View key={draft.id} style={styles.draftRow}>
        <View style={styles.flex}><Text style={styles.draftTitle}>{draft.title || draft.format.toUpperCase()}</Text><Text style={styles.muted}>{draft.format} · {draft.status.replaceAll("_", " ")} · moderation {draft.moderation_status.replaceAll("_", " ")} · {draft.post_media_assets.filter((asset) => asset.status === "ready").length} ready media</Text></View>
        {["draft", "uploading", "processing", "failed"].includes(draft.status) && draft.moderation_status !== "rejected" && <Button label={activeId === draft.id ? "Editing" : "Restore / edit"} onPress={() => restoreDraft(draft)} disabled={busy} secondary />}
      </View>)}
    </>}
    <Text style={styles.section}>Create or edit a draft</Text>
    <View style={styles.formats}>{FORMATS.map((item) => <Pressable key={item.key} accessibilityRole="button" accessibilityState={{ selected: format === item.key }} disabled={busy || !!activeId} onPress={() => startNew(item.key)} style={[styles.formatButton, format === item.key && styles.formatSelected, busy && styles.disabled]}><Text style={[styles.formatText, format === item.key && styles.formatSelectedText]}>{item.title}</Text></Pressable>)}</View>
    {!!activeId && <View style={styles.row}><Text style={styles.muted}>Editing saved draft {activeId.slice(0, 8)}…</Text><Button label="New draft" onPress={() => startNew(format)} disabled={busy} secondary /></View>}
    {format === "audio" && <TextInput accessibilityLabel="Audio title" placeholder="Audio title (required)" value={title} onChangeText={setTitle} maxLength={160} style={styles.input} />}
    {(format === "image" || format === "carousel") && <TextInput accessibilityLabel="Image alt text" placeholder="Describe the image(s) for accessibility (required)" value={altText} onChangeText={setAltText} maxLength={500} multiline style={styles.input} />}
    <TextInput accessibilityLabel="Caption" placeholder="Caption (optional, up to 5,000 characters)" value={caption} onChangeText={setCaption} maxLength={5000} multiline style={[styles.input, styles.captionInput]} />
    <TextInput accessibilityLabel="Topics" placeholder="Topics (optional; up to 10, comma-separated)" value={topicsText} onChangeText={setTopicsText} maxLength={420} autoCapitalize="none" style={styles.input} />
    <Text style={styles.muted}>Topics are explicit content metadata, not inferred from your profile. Search exposes a topic only while at least one associated post is currently visible to the viewer.</Text>
    <View style={styles.formats}>
      {format === "video" && <Button label="Choose video" onPress={() => void pickVideo()} disabled={busy} />}
      {format === "image" && <Button label="Choose image" onPress={() => void pickImageSet(false)} disabled={busy} />}
      {format === "carousel" && <Button label="Choose 2–10 images" onPress={() => void pickImageSet(true)} disabled={busy} />}
      {format === "audio" && <Button label="Choose audio" onPress={() => void pickAudio()} disabled={busy} />}
    </View>
    {selected.length > 0 && <View style={styles.selection}><Text style={styles.section}>Selected source files</Text>{selected.map((item, i) => <View key={item.localKey} style={styles.row}><Text style={styles.muted} numberOfLines={1}>{i + 1}. {item.name} · {Math.ceil(item.sizeBytes / 1024)} KiB · {item.assetId ? "retryable saved asset" : "ready to upload"}</Text><Button label="Remove" onPress={() => removeSelected(item.localKey)} disabled={busy} secondary /></View>)}</View>}
    {!!currentDraft && <Text style={styles.state}>Server state: {currentDraft.status.replaceAll("_", " ")} · moderation: {currentDraft.moderation_status.replaceAll("_", " ")}</Text>}
    {!!currentStatus && <Text style={styles.state}>{currentStatus}</Text>}
    {!!error && <Text accessibilityRole="alert" style={styles.alert}>{error}</Text>}{!!notice && <Text accessibilityRole="alert" style={styles.notice}>{notice}</Text>}
    {busy && <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: progress }} style={styles.progressWrap}><View style={[styles.progressBar, { width: `${progress}%` }]} /><Text style={styles.muted}>{progress}% uploaded · server validates each object after transfer</Text></View>}
    <View style={styles.formats}><Button label={busy ? "Saving…" : "Save draft"} onPress={() => void saveDraft()} disabled={busy || accountKind !== "test"} secondary /><Button label={busy ? "Uploading…" : "Upload & submit for review"} onPress={() => void uploadAndSubmit()} disabled={busy || accountKind !== "test"} />{busy && <Button label="Cancel upload" onPress={cancelUpload} disabled={false} secondary />}</View>
  </View>;
}
function Button({ label, onPress, disabled, secondary }: { label: string; onPress: () => void; disabled: boolean; secondary?: boolean }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.button, secondary && styles.buttonSecondary, disabled && styles.disabled]}><Text style={[styles.buttonText, secondary && styles.buttonSecondaryText]}>{label}</Text></Pressable>;
}
const styles = StyleSheet.create({
  panel: { backgroundColor: "#fff", borderRadius: 12, borderWidth: 1, borderColor: "#e2e8df", padding: 14, gap: 10, marginTop: 12 },
  heading: { color: "#183c31", fontSize: 19, fontWeight: "700" }, section: { color: "#183c31", fontSize: 15, fontWeight: "700" }, muted: { color: "#606960", lineHeight: 19, flexShrink: 1 }, state: { color: "#725d2b", backgroundColor: "#f8f3e5", padding: 9, borderRadius: 8 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }, flex: { flex: 1 }, draftRow: { flexDirection: "row", alignItems: "center", gap: 8, borderTopWidth: 1, borderColor: "#e6eae4", paddingVertical: 8 }, draftTitle: { color: "#20392e", fontWeight: "700" },
  formats: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 7 }, formatButton: { borderWidth: 1, borderColor: "#b9c9be", borderRadius: 18, paddingHorizontal: 13, paddingVertical: 8 }, formatSelected: { backgroundColor: "#14624d", borderColor: "#14624d" }, formatText: { color: "#245944", fontWeight: "600" }, formatSelectedText: { color: "#fff" },
  input: { minHeight: 46, borderWidth: 1, borderColor: "#d6d9d2", borderRadius: 9, padding: 11, color: "#202923", backgroundColor: "#fff" }, captionInput: { minHeight: 85, textAlignVertical: "top" }, selection: { gap: 6, backgroundColor: "#f8faf7", borderRadius: 9, padding: 9 }, button: { minHeight: 40, paddingHorizontal: 12, paddingVertical: 9, alignItems: "center", justifyContent: "center", backgroundColor: "#14624d", borderRadius: 9 }, buttonSecondary: { backgroundColor: "#fff", borderColor: "#b9c9be", borderWidth: 1 }, buttonText: { color: "#fff", fontWeight: "700" }, buttonSecondaryText: { color: "#245944" }, disabled: { opacity: 0.5 }, alert: { color: "#922f2f", backgroundColor: "#fae9e6", padding: 10, borderRadius: 8 }, notice: { color: "#1d5c3e", backgroundColor: "#e4f2e8", padding: 10, borderRadius: 8 }, progressWrap: { height: 44, justifyContent: "center", gap: 5 }, progressBar: { height: 5, backgroundColor: "#3b9b73", borderRadius: 4 },
});
