import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Image, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { Session } from "@supabase/supabase-js";
import { VideoView, useVideoPlayer } from "expo-video";
import { FAITHSCROLL_API, SUPABASE_PUBLISHABLE_KEY } from "../lib/supabase";
import { createMobilePlaylistClient, playlistErrorMessage } from "../lib/playlists";
import type { PlaylistDetail, PlaylistPrivacy, PlaylistSummary } from "../../../shared/playlist_contract";

const privacyChoices: { value: PlaylistPrivacy; label: string }[] = [
  { value: "only_me", label: "Only me" }, { value: "friends", label: "Friends" }, { value: "public", label: "Public" },
];

function PlaylistVideoPlayer({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri);
  return <VideoView player={player} style={styles.video} nativeControls contentFit="contain" fullscreenOptions={{ enable: true }} />;
}

export function MobilePlaylistsExperience({ session, accountKind }: { session: Session; accountKind: string }) {
  const api = useMemo(() => createMobilePlaylistClient({ apiBase: FAITHSCROLL_API, publishableKey: SUPABASE_PUBLISHABLE_KEY, accessToken: session.access_token }), [session.access_token]);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [active, setActive] = useState<PlaylistDetail | null>(null);
  const [videos, setVideos] = useState<{ id: string; title: string | null; caption: string }[]>([]);
  const [covers, setCovers] = useState<{ asset_id: string; title: string | null; media_url: string }[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [privacy, setPrivacy] = useState<PlaylistPrivacy>("only_me");
  const [coverAssetId, setCoverAssetId] = useState("");
  const [profileHandle, setProfileHandle] = useState("");
  const [publicPlaylists, setPublicPlaylists] = useState<PlaylistSummary[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);

  const playable = useMemo(() => (active?.items ?? []).filter((item) => item.available && item.video_url), [active]);
  const current = playable[Math.min(currentIndex, Math.max(0, playable.length - 1))];

  const refresh = useCallback(async () => {
    if (accountKind !== "test") { setEnabled(false); setPlaylists([]); setActive(null); setLoading(false); return; }
    setLoading(true); setError("");
    try {
      const config = await api.config();
      const available = config.flags?.playlists === true;
      setEnabled(available);
      if (!available) { setPlaylists([]); setVideos([]); setCovers([]); setActive(null); return; }
      const [mine, eligible, gallery] = await Promise.all([api.mine(), api.eligibleVideos(), api.covers()]);
      setPlaylists(mine.playlists); setVideos(eligible.videos); setCovers(gallery.covers);
    } catch (cause) { setEnabled(false); setError(playlistErrorMessage(cause, "Playlists could not be loaded.")); }
    finally { setLoading(false); }
  }, [api, accountKind]);

  useEffect(() => { void refresh(); }, [session.access_token]);

  async function openPlaylist(id: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api.detail(id); setActive(result.playlist); setTitle(result.playlist.title); setDescription(result.playlist.description);
      setPrivacy(result.playlist.privacy); setCoverAssetId(result.playlist.cover_asset_id ?? ""); setCurrentIndex(0);
    } catch (cause) { setError(playlistErrorMessage(cause, "Playlist is not available.")); }
    finally { setBusy(false); }
  }

  async function createPlaylist() {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api.create({ title, description, privacy }); setActive(result.playlist); setTitle(result.playlist.title);
      setDescription(result.playlist.description); setPrivacy(result.playlist.privacy); setCoverAssetId("");
      setNotice("Private-by-default playlist created for the staging account."); await refresh();
    } catch (cause) { setError(playlistErrorMessage(cause, "Playlist was not created.")); }
    finally { setBusy(false); }
  }

  async function save() {
    if (!active) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api.update(active.id, { title, description, privacy, cover_asset_id: coverAssetId || null });
      setNotice("Playlist details saved. Visibility is still checked by the server."); await openPlaylist(active.id); await refresh();
    } catch (cause) { setError(playlistErrorMessage(cause, "Playlist details were not changed.")); }
    finally { setBusy(false); }
  }

  async function addVideo(postId: string) {
    if (!active) return;
    setBusy(true); setError(""); setNotice("");
    try { await api.addVideo(active.id, postId); setNotice("Video added after the server rechecked publication and audience."); await openPlaylist(active.id); await refresh(); }
    catch (cause) { setError(playlistErrorMessage(cause, "Video was not added.")); }
    finally { setBusy(false); }
  }

  async function removeItem(itemId: string) {
    if (!active) return;
    setBusy(true); setError(""); setNotice("");
    try { await api.removeItem(active.id, itemId); setNotice("Playlist item removed."); await openPlaylist(active.id); await refresh(); }
    catch (cause) { setError(playlistErrorMessage(cause, "The item was not removed.")); }
    finally { setBusy(false); }
  }

  async function moveItem(index: number, direction: number) {
    if (!active) return;
    const ids = active.items.map((item) => item.id); const target = index + direction;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    setBusy(true); setError("");
    try { await api.reorder(active.id, ids); await openPlaylist(active.id); setNotice("Playlist order saved."); }
    catch (cause) { setError(playlistErrorMessage(cause, "Playlist order was not changed.")); }
    finally { setBusy(false); }
  }

  function deletePlaylist(id: string) {
    Alert.alert("Remove playlist?", "This removes the playlist from your staging account. The videos themselves will not be deleted.", [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => { void (async () => {
        setBusy(true); setError(""); setNotice("");
        try { await api.remove(id); if (active?.id === id) setActive(null); setNotice("Playlist removed. Its videos remain unchanged."); await refresh(); }
        catch (cause) { setError(playlistErrorMessage(cause, "Playlist was not removed.")); }
        finally { setBusy(false); }
      })(); } },
    ]);
  }

  async function browseProfile() {
    const handle = profileHandle.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(handle)) { setError("Enter an exact username with 3–20 lowercase letters, numbers or underscores."); return; }
    setBusy(true); setError(""); setPublicPlaylists([]);
    try { const result = await api.byUsername(handle); setPublicPlaylists(result.playlists); setNotice(result.playlists.length ? "Loaded currently visible playlists." : "No playlists are currently visible."); }
    catch (cause) { setError(playlistErrorMessage(cause, "No visible playlists were returned.")); }
    finally { setBusy(false); }
  }

  const choosePrivacy = (value: PlaylistPrivacy) => setPrivacy(value);
  const selectedCover = covers.find((cover) => cover.asset_id === coverAssetId);
  const selectedCoverUri = coverAssetId ? selectedCover?.media_url : null;
  if (accountKind !== "test") return null;

  return <View style={styles.panel}>
    <Text style={styles.heading}>Playlists</Text><Text style={styles.muted}>Videos, playlist privacy, current audience, moderation and blocks are checked by the server. Synthetic staging accounts only.</Text>
    {loading && <View style={styles.inline}><ActivityIndicator color="#14624d"/><Text style={styles.muted}>Loading playlist availability…</Text></View>}
    {enabled === false && !loading && !error && <Text style={styles.muted}>Playlists are disabled by the server feature flag. No playlist data or actions are available.</Text>}
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}{!!notice && <Text accessibilityRole="alert" style={styles.success}>{notice}</Text>}
    {enabled && <>
      <View style={styles.card}><Text style={styles.sectionTitle}>Create a playlist</Text><TextInput accessibilityLabel="Playlist title" placeholder="Title" maxLength={80} value={title} onChangeText={setTitle} style={styles.input}/><TextInput accessibilityLabel="Playlist description" placeholder="Description" maxLength={1000} multiline value={description} onChangeText={setDescription} style={[styles.input, styles.multiline]}/>
        <Text style={styles.label}>Privacy</Text><View style={styles.choiceRow}>{privacyChoices.map((choice) => <Pressable key={choice.value} accessibilityRole="button" accessibilityState={{ selected: privacy === choice.value }} onPress={() => choosePrivacy(choice.value)} style={[styles.choice, privacy === choice.value && styles.choiceSelected]}><Text style={[styles.choiceText, privacy === choice.value && styles.choiceTextSelected]}>{choice.label}</Text></Pressable>)}</View>
        <Pressable accessibilityRole="button" disabled={busy || loading || !title.trim()} onPress={() => void createPlaylist()} style={[styles.button, (busy || loading || !title.trim()) && styles.disabled]}><Text style={styles.buttonText}>{busy ? "Please wait…" : "Create playlist"}</Text></Pressable>
      </View>
      <View style={styles.card}><Text style={styles.sectionTitle}>Your playlists</Text>{playlists.length === 0 ? <Text style={styles.muted}>No playlists yet.</Text> : playlists.map((playlist) => <View key={playlist.id} style={styles.listItem}><View style={styles.flex}>{playlist.cover_url ? <Image source={{ uri: playlist.cover_url }} style={styles.coverThumb} accessibilityLabel="Playlist cover"/> : null}<Text style={styles.rowTitle}>{playlist.title}</Text><Text style={styles.muted}>{playlist.privacy.replaceAll("_", " ")} · {playlist.item_count} item(s)</Text></View><View style={styles.wrap}><SmallButton label="Open" disabled={busy} onPress={() => void openPlaylist(playlist.id)}/><SmallButton label="Remove" disabled={busy} onPress={() => deletePlaylist(playlist.id)} secondary/></View></View>)}</View>
      {active && <View style={styles.card}><Text style={styles.sectionTitle}>Edit playlist</Text><TextInput accessibilityLabel="Edit playlist title" value={title} onChangeText={setTitle} maxLength={80} style={styles.input}/><TextInput accessibilityLabel="Edit playlist description" value={description} onChangeText={setDescription} maxLength={1000} multiline style={[styles.input, styles.multiline]}/><Text style={styles.label}>Privacy</Text><View style={styles.choiceRow}>{privacyChoices.map((choice) => <Pressable key={choice.value} accessibilityRole="button" accessibilityState={{ selected: privacy === choice.value }} onPress={() => choosePrivacy(choice.value)} style={[styles.choice, privacy === choice.value && styles.choiceSelected]}><Text style={[styles.choiceText, privacy === choice.value && styles.choiceTextSelected]}>{choice.label}</Text></Pressable>)}</View>
        <Text style={styles.label}>Cover from your accessible image gallery</Text><View style={styles.wrap}><SmallButton label="No cover" disabled={busy} onPress={() => setCoverAssetId("")} secondary selected={!coverAssetId}/>{covers.map((cover) => <SmallButton key={cover.asset_id} label={cover.title ?? "Image cover"} disabled={busy} onPress={() => setCoverAssetId(cover.asset_id)} secondary selected={coverAssetId === cover.asset_id}/>)}</View>{selectedCoverUri ? <Image source={{ uri: selectedCoverUri }} style={styles.coverImage} accessibilityLabel="Selected playlist cover preview"/> : null}
        <Pressable accessibilityRole="button" disabled={busy || !title.trim()} onPress={() => void save()} style={[styles.button, (busy || !title.trim()) && styles.disabled]}><Text style={styles.buttonText}>Save playlist details</Text></Pressable>
        <Text style={styles.label}>Add an eligible published video</Text>{videos.filter((video) => !active.items.some((item) => item.available && item.post_id === video.id)).map((video) => <View key={video.id} style={styles.listItem}><Text style={styles.flex} numberOfLines={2}>{video.title || video.caption || "Published video"}</Text><SmallButton label="Add" disabled={busy} onPress={() => void addVideo(video.id)}/></View>)}
        <Text style={styles.label}>Videos in order</Text>{active.items.length === 0 ? <Text style={styles.muted}>No videos in this playlist.</Text> : active.items.map((item, index) => <View key={item.id} style={styles.itemCard}><Text style={styles.rowTitle}>{item.available ? item.title || `Video ${index + 1}` : "Unavailable video"}</Text>{item.available && item.caption ? <Text style={styles.muted}>{item.caption}</Text> : null}<Text style={styles.muted}>Position {index + 1}</Text><View style={styles.wrap}><SmallButton label="Up" disabled={busy || index === 0} onPress={() => void moveItem(index, -1)} secondary/><SmallButton label="Down" disabled={busy || index === active.items.length - 1} onPress={() => void moveItem(index, 1)} secondary/><SmallButton label="Remove" disabled={busy} onPress={() => void removeItem(item.id)} secondary/>{item.available && item.video_url ? <SmallButton label="Play" disabled={false} onPress={() => setCurrentIndex(Math.max(0, playable.findIndex((candidate) => candidate.id === item.id)))} secondary/> : null}</View></View>)}
        {current?.video_url && <View style={styles.playerWrap}><Text style={styles.rowTitle}>Ordered playback · {currentIndex + 1} of {playable.length}</Text><Text style={styles.muted}>{current.title || "Playlist video"}</Text><PlaylistVideoPlayer key={current.id} uri={current.video_url}/><View style={styles.wrap}><SmallButton label="Previous" disabled={currentIndex <= 0} onPress={() => setCurrentIndex((index) => Math.max(0, index - 1))} secondary/><SmallButton label="Next" disabled={currentIndex >= playable.length - 1} onPress={() => setCurrentIndex((index) => Math.min(playable.length - 1, index + 1))} secondary/></View><Text style={styles.small}>Playback links expire quickly. Refresh if the media becomes unavailable.</Text></View>}
        <SmallButton label="Close playlist" disabled={busy} onPress={() => setActive(null)} secondary/>
      </View>}
      <View style={styles.card}><Text style={styles.sectionTitle}>Browse visible playlists</Text><TextInput accessibilityLabel="Exact username" placeholder="Exact username" value={profileHandle} onChangeText={setProfileHandle} maxLength={20} autoCapitalize="none" autoCorrect={false} style={styles.input}/><Pressable accessibilityRole="button" disabled={busy || !profileHandle.trim()} onPress={() => void browseProfile()} style={[styles.button, (busy || !profileHandle.trim()) && styles.disabled]}><Text style={styles.buttonText}>Browse</Text></Pressable>{publicPlaylists.map((playlist) => <View key={`public-${playlist.id}`} style={styles.listItem}><View style={styles.flex}><Text style={styles.rowTitle}>{playlist.title}</Text><Text style={styles.muted}>{playlist.item_count} currently visible video(s)</Text></View><SmallButton label="Open" disabled={busy} onPress={() => void openPlaylist(playlist.id)} secondary/></View>)}</View>
    </>}
    <Text style={styles.small}>The feature flag must be enabled by the server. This screen does not change legal hold or official-publication controls.</Text>
  </View>;
}

function SmallButton({ label, onPress, disabled, secondary = false, selected }: { label: string; onPress: () => void; disabled: boolean; secondary?: boolean; selected?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={selected === undefined ? undefined : { selected }} disabled={disabled} onPress={onPress} style={[secondary ? styles.secondaryButton : styles.button, selected && styles.choiceSelected, disabled && styles.disabled]}><Text style={selected ? styles.choiceTextSelected : secondary ? styles.secondaryButtonText : styles.buttonText}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  panel: { backgroundColor: "#fff", borderRadius: 12, borderWidth: 1, borderColor: "#e2e8df", padding: 14, gap: 12, marginTop: 12 },
  heading: { color: "#183c31", fontSize: 20, fontWeight: "700" }, sectionTitle: { color: "#183c31", fontSize: 17, fontWeight: "700" }, label: { color: "#35473d", fontWeight: "600", marginTop: 4 }, muted: { color: "#606960", lineHeight: 20 }, small: { color: "#71786f", fontSize: 12, lineHeight: 18 },
  card: { backgroundColor: "#f8faf7", borderColor: "#e2e8df", borderWidth: 1, borderRadius: 10, padding: 12, gap: 9 }, input: { minHeight: 46, borderWidth: 1, borderColor: "#d6d9d2", borderRadius: 9, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: "#fff", color: "#202923" }, multiline: { minHeight: 76, textAlignVertical: "top" },
  choiceRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 }, choice: { borderWidth: 1, borderColor: "#b9c9be", borderRadius: 18, paddingHorizontal: 12, paddingVertical: 8 }, choiceSelected: { backgroundColor: "#14624d", borderColor: "#14624d" }, choiceText: { color: "#245944", fontWeight: "600" }, choiceTextSelected: { color: "#fff" },
  button: { minHeight: 42, paddingHorizontal: 14, paddingVertical: 10, alignItems: "center", justifyContent: "center", backgroundColor: "#14624d", borderRadius: 9 }, buttonText: { color: "#fff", fontWeight: "700" }, secondaryButton: { minHeight: 38, paddingHorizontal: 11, paddingVertical: 8, alignItems: "center", justifyContent: "center", backgroundColor: "#fff", borderColor: "#b9c9be", borderWidth: 1, borderRadius: 8 }, secondaryButtonText: { color: "#245944", fontWeight: "700" }, disabled: { opacity: 0.5 },
  inline: { flexDirection: "row", gap: 9, alignItems: "center" }, error: { color: "#922f2f", backgroundColor: "#fae9e6", padding: 10, borderRadius: 8 }, success: { color: "#1d5c3e", backgroundColor: "#e4f2e8", padding: 10, borderRadius: 8 }, listItem: { flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: 1, borderColor: "#e2e8df", paddingVertical: 9 }, itemCard: { gap: 7, borderTopWidth: 1, borderColor: "#e2e8df", paddingTop: 10 }, rowTitle: { color: "#20392e", fontWeight: "700" }, flex: { flex: 1 }, wrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 }, coverThumb: { width: 48, height: 48, borderRadius: 7, backgroundColor: "#eef2eb" }, coverImage: { width: "100%", height: 200, borderRadius: 8, backgroundColor: "#eef2eb" }, video: { width: "100%", height: 240, backgroundColor: "#111", borderRadius: 8 }, playerWrap: { borderTopWidth: 1, borderColor: "#e2e8df", paddingTop: 10, gap: 8 },
});
