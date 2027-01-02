import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { Session } from "@supabase/supabase-js";
import { VideoView, useVideoPlayer } from "expo-video";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { MobileFeedInteractions } from "./MobileFeedInteractions";
import { FAITHSCROLL_API, SUPABASE_PUBLISHABLE_KEY } from "../lib/supabase";
import { FeedRequestError, getMobileFeedPage, type FeedPost } from "../lib/feeds";
import type { FeedKind } from "../../../shared/feed_contract";

const MODES: { id: FeedKind; label: string }[] = [
  { id: "home", label: "Home" },
  { id: "following", label: "Following" },
  { id: "friends", label: "Friends" },
];

function MobileVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri);
  return <VideoView player={player} style={styles.video} nativeControls contentFit="contain" fullscreenOptions={{ enable: true }} />;
}

function MobileAudio({ uri, title, artwork }: { uri: string; title: string; artwork?: string }) {
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);
  return <View style={styles.audioPanel}>
    {artwork ? <Image source={{ uri: artwork }} style={styles.audioArtwork} accessibilityLabel={`${title} artwork`} /> : <View style={styles.audioArtworkFallback}><Text style={styles.audioGlyph}>♪</Text></View>}
    <View style={styles.audioInfo}><Text style={styles.audioEyebrow}>FAITHSCROLL AUDIO</Text><Text style={styles.audioTitle} numberOfLines={2}>{title}</Text>
      <View style={styles.audioControls}><Pressable accessibilityRole="button" accessibilityLabel={status.playing ? "Pause audio" : "Play audio"} onPress={() => status.playing ? player.pause() : player.play()} style={styles.audioButton}><Text style={styles.audioButtonText}>{status.playing ? "Pause" : "Play"}</Text></Pressable><Text style={styles.audioTime}>{status.isLoaded ? `${Math.floor(status.currentTime)}s / ${Math.floor(status.duration)}s` : "Loading audio…"}</Text></View>
    </View>
  </View>;
}

function MobileImages({ uris, alt }: { uris: string[]; alt: string }) {
  return <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false} style={styles.carousel}>
    {uris.map((uri, index) => <View key={`${uri}-${index}`} style={styles.carouselSlide}><Image source={{ uri }} accessibilityLabel={`${alt || "Post image"}, image ${index + 1} of ${uris.length}`} resizeMode="contain" style={styles.image} /><Text style={styles.carouselCount}>{index + 1} / {uris.length}</Text></View>)}
  </ScrollView>;
}

function feedError(cause: unknown): string {
  if (cause instanceof FeedRequestError && cause.status === 404) return "This feed route is unavailable in the current backend. No posts were fabricated.";
  if (cause instanceof FeedRequestError && cause.status === 401) return "Your session is no longer authorized. Sign in again to load this feed.";
  if (cause instanceof FeedRequestError && cause.status === 0) return "The feed service could not be reached. Your loaded posts remain available; retry when connected.";
  return "The feed could not be loaded. Existing posts are preserved; retry the request.";
}

export function MobileFeedPanel({ session, accountKind }: { session: Session; accountKind: string }) {
  const [feed, setFeed] = useState<FeedKind>("home");
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  async function requestPage(kind: FeedKind, continuation: string | null) {
    return getMobileFeedPage({
      apiBase: FAITHSCROLL_API,
      publishableKey: SUPABASE_PUBLISHABLE_KEY,
      accessToken: session.access_token,
      feed: kind,
      cursor: continuation,
    });
  }

  useEffect(() => {
    let active = true;
    setPosts([]); setCursor(null); setError(""); setLoading(true);
    void requestPage(feed, null).then((page) => {
      if (!active) return;
      setPosts(page.posts); setCursor(page.next_cursor);
    }).catch((cause) => {
      if (active) setError(feedError(cause));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [feed, session.access_token]);

  async function refresh() {
    setRefreshing(true); setError("");
    try {
      const page = await requestPage(feed, null);
      setPosts(page.posts); setCursor(page.next_cursor);
    } catch (cause) { setError(feedError(cause)); }
    finally { setRefreshing(false); }
  }

  async function loadMore() {
    if (!cursor || loadingMore) return;
    const continuation = cursor;
    setLoadingMore(true); setError("");
    try {
      const page = await requestPage(feed, continuation);
      setPosts((current) => {
        const merged = new Map(current.map((post) => [post.id, post]));
        for (const post of page.posts) merged.set(post.id, post);
        return [...merged.values()];
      });
      setCursor(page.next_cursor);
    } catch (cause) {
      // Do not clear the existing list or cursor: the same continuation can be retried.
      setError(feedError(cause));
    } finally { setLoadingMore(false); }
  }

  const emptyTitle = feed === "home" ? "No published staging posts" : feed === "following" ? "No posts from followed accounts" : "No posts from friends";
  return <View style={styles.panel}>
    <Text style={styles.heading}>Feeds</Text>
    <Text style={styles.subheading}>Authenticated staging test accounts only. Relationship and media access are checked by the server.</Text>
    {accountKind !== "test" && <Text accessibilityRole="alert" style={styles.alert}>Feed access is limited to staging test accounts.</Text>}
    <View style={styles.tabs} accessibilityRole="tablist">
      {MODES.map((mode) => <Pressable key={mode.id} accessibilityRole="tab" accessibilityState={{ selected: feed === mode.id }} disabled={loading || accountKind !== "test"} onPress={() => setFeed(mode.id)} style={[styles.tab, feed === mode.id && styles.tabSelected]}><Text style={[styles.tabText, feed === mode.id && styles.tabTextSelected]}>{mode.label}</Text></Pressable>)}
    </View>
    <View style={styles.actions}>
      <Text style={styles.modeTitle}>{feed === "home" ? "Home feed" : feed === "following" ? "Following feed" : "Friends feed"}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Refresh feed" disabled={loading || refreshing || accountKind !== "test"} onPress={() => void refresh()} style={styles.actionButton}><Text style={styles.actionText}>{refreshing ? "Refreshing…" : "Refresh"}</Text></Pressable>
    </View>
    {loading && <View style={styles.inline}><ActivityIndicator color="#14624d" /><Text style={styles.muted}>Loading authorized posts…</Text></View>}
    {!!error && <View><Text accessibilityRole="alert" style={styles.alert}>{error}</Text><Pressable accessibilityRole="button" disabled={loading} onPress={() => void refresh()} style={styles.actionButton}><Text style={styles.actionText}>Retry</Text></Pressable></View>}
    {!loading && !error && posts.length === 0 && <View style={styles.empty}><Text style={styles.postTitle}>{emptyTitle}</Text><Text style={styles.muted}>No posts are shown unless the server confirms publication, approval, relationship visibility and media authorization.</Text></View>}
    {posts.map((post) => <View key={post.id} style={styles.post}>
      <Text style={styles.author}>{post.author.display_name}</Text><Text style={styles.handle}>@{post.author.username} · {new Date(post.published_at).toLocaleDateString()}</Text>
      {!!post.title && <Text style={styles.postTitle}>{post.title}</Text>}{!!post.caption && <Text style={styles.caption}>{post.caption}</Text>}
      {post.format === "image" && post.media.find((item) => item.role === "image") && <MobileImages uris={[post.media.find((item) => item.role === "image")!.url]} alt={post.alt_text ?? "Authorized image"} />}
      {post.format === "carousel" && <MobileImages uris={post.media.filter((item) => item.kind === "image" && item.role === "image").sort((a, b) => a.order - b.order).map((item) => item.url)} alt={post.alt_text ?? "Authorized carousel image"} />}
      {post.format === "video" && post.media.find((item) => item.kind === "video" && item.role === "primary") && <MobileVideo uri={post.media.find((item) => item.kind === "video" && item.role === "primary")!.url} />}
      {post.format === "audio" && post.media.find((item) => item.kind === "audio" && item.role === "primary") && <MobileAudio uri={post.media.find((item) => item.kind === "audio" && item.role === "primary")!.url} title={post.title ?? "Audio post"} artwork={post.media.find((item) => item.role === "artwork" || item.role === "poster")?.url} />}
      <MobileFeedInteractions postId={post.id} session={session} accountKind={accountKind} />
    </View>)}
    {!loading && posts.length > 0 && cursor && <Pressable accessibilityRole="button" disabled={loadingMore || refreshing} onPress={() => void loadMore()} style={styles.moreButton}><Text style={styles.moreText}>{loadingMore ? "Loading…" : "Load more"}</Text></Pressable>}
  </View>;
}

const styles = StyleSheet.create({
  panel: { backgroundColor: "#fff", borderRadius: 12, borderWidth: 1, borderColor: "#e2e8df", padding: 14, gap: 10, marginTop: 12 },
  heading: { color: "#183c31", fontSize: 19, fontWeight: "700" }, subheading: { color: "#606960", lineHeight: 20 },
  tabs: { flexDirection: "row", flexWrap: "wrap", gap: 6 }, tab: { borderWidth: 1, borderColor: "#b9c9be", borderRadius: 18, paddingHorizontal: 13, paddingVertical: 8 }, tabSelected: { backgroundColor: "#14624d", borderColor: "#14624d" }, tabText: { color: "#245944", fontWeight: "600" }, tabTextSelected: { color: "#fff" },
  actions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" }, modeTitle: { color: "#183c31", fontSize: 16, fontWeight: "700" }, actionButton: { alignSelf: "flex-start", borderRadius: 8, borderWidth: 1, borderColor: "#b9c9be", paddingHorizontal: 12, paddingVertical: 9 }, actionText: { color: "#245944", fontWeight: "700" },
  inline: { flexDirection: "row", alignItems: "center", gap: 9 }, muted: { color: "#606960", lineHeight: 20 }, alert: { color: "#922f2f", backgroundColor: "#fae9e6", padding: 10, borderRadius: 8 }, empty: { borderStyle: "dashed", borderWidth: 1, borderColor: "#dce4db", padding: 12, gap: 4 },
  post: { borderTopWidth: 1, borderColor: "#e6eae4", paddingTop: 11, gap: 6 }, author: { color: "#20392e", fontWeight: "700" }, handle: { color: "#71786f", fontSize: 12 }, postTitle: { color: "#183c31", fontWeight: "700", fontSize: 16 }, caption: { color: "#202923", lineHeight: 21 }, image: { width: "100%", height: 250, backgroundColor: "#f3f2ec", borderRadius: 8 }, video: { width: "100%", height: 250, backgroundColor: "#111", borderRadius: 8 }, carousel: { width: "100%", height: 270 }, carouselSlide: { width: 330, height: 260, paddingRight: 8 }, carouselCount: { position: "absolute", right: 17, top: 9, color: "#fff", backgroundColor: "#183c31cc", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12, overflow: "hidden" }, audioPanel: { minHeight: 128, borderRadius: 12, backgroundColor: "#183c31", padding: 12, flexDirection: "row", alignItems: "center", gap: 12 }, audioArtwork: { width: 92, height: 92, borderRadius: 8, backgroundColor: "#d8e0cf" }, audioArtworkFallback: { width: 92, height: 92, borderRadius: 8, backgroundColor: "#c1a86a", alignItems: "center", justifyContent: "center" }, audioGlyph: { color: "#183c31", fontSize: 42, fontWeight: "700" }, audioInfo: { flex: 1, gap: 6 }, audioEyebrow: { color: "#d4c28c", fontSize: 10, fontWeight: "700", letterSpacing: 1 }, audioTitle: { color: "#fff", fontSize: 16, fontWeight: "700" }, audioControls: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }, audioButton: { backgroundColor: "#e1d19f", borderRadius: 18, paddingHorizontal: 15, paddingVertical: 7 }, audioButtonText: { color: "#183c31", fontWeight: "700" }, audioTime: { color: "#dfe7dc", fontSize: 12 },
  moreButton: { backgroundColor: "#14624d", borderRadius: 8, alignItems: "center", padding: 12 }, moreText: { color: "#fff", fontWeight: "700" },
});
