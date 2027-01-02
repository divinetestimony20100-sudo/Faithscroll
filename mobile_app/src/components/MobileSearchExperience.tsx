import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { Session } from "@supabase/supabase-js";
import { FAITHSCROLL_API, SUPABASE_PUBLISHABLE_KEY } from "../lib/supabase";
import { searchMobile, SearchRequestError, type SearchResult, type SearchType } from "../lib/search";

type SearchFilter = { value: SearchType; label: string };
const FILTERS: SearchFilter[] = [
  { value: "all", label: "All" },
  { value: "users", label: "Users" },
  { value: "videos", label: "Videos" },
  { value: "audio", label: "Audio" },
  { value: "hashtags", label: "Hashtags" },
  { value: "topics", label: "Topics" },
];

type SearchRequest = { query: string; type: SearchType };

function searchError(cause: unknown): string {
  if (cause instanceof SearchRequestError && cause.status === 401) return "Your session is no longer authorized. Sign in again before searching.";
  if (cause instanceof SearchRequestError && cause.status === 403) return "Search is unavailable for this staging account.";
  if (cause instanceof SearchRequestError && cause.status === 0) return "The search service could not be reached or returned an invalid response. Retry when ready.";
  return "Search could not be completed. Retry the request.";
}

export function MobileSearchExperience({ session, accountKind }: { session: Session; accountKind: string }) {
  const viewerKey = `${session.user.id}:${accountKind}`;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<SearchType>("all");
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [lastRequest, setLastRequest] = useState<SearchRequest | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [boundViewerKey, setBoundViewerKey] = useState(viewerKey);
  const viewerKeyRef = useRef(viewerKey);
  const requestEpochRef = useRef(0);
  const requestAbortRef = useRef<AbortController | null>(null);

  function invalidateSearch() {
    requestEpochRef.current += 1;
    requestAbortRef.current?.abort();
    requestAbortRef.current = null;
    setLoading(false);
  }

  useEffect(() => {
    if (viewerKeyRef.current === viewerKey) return;
    viewerKeyRef.current = viewerKey;
    invalidateSearch();
    setQuery("");
    setFilter("all");
    setResults(null);
    setLastRequest(null);
    setError("");
    setBoundViewerKey(viewerKey);
  }, [viewerKey]);

  useEffect(() => () => {
    requestEpochRef.current += 1;
    requestAbortRef.current?.abort();
  }, []);

  if (boundViewerKey !== viewerKey || accountKind !== "test") return null;

  async function runSearch(request: SearchRequest) {
    if (loading || viewerKeyRef.current !== viewerKey || boundViewerKey !== viewerKey) return;
    requestAbortRef.current?.abort();
    const controller = new AbortController();
    requestAbortRef.current = controller;
    const epoch = ++requestEpochRef.current;
    setLoading(true);
    setError("");
    setResults(null);
    setLastRequest(request);
    try {
      const response = await searchMobile({
        apiBase: FAITHSCROLL_API,
        publishableKey: SUPABASE_PUBLISHABLE_KEY,
        accessToken: session.access_token,
        query: request.query,
        type: request.type,
        signal: controller.signal,
      });
      if (epoch !== requestEpochRef.current || viewerKeyRef.current !== viewerKey) return;
      setResults(response.results);
    } catch (cause) {
      if (!controller.signal.aborted && epoch === requestEpochRef.current && viewerKeyRef.current === viewerKey) {
        setError(searchError(cause));
      }
    } finally {
      if (epoch === requestEpochRef.current && viewerKeyRef.current === viewerKey) {
        setLoading(false);
        if (requestAbortRef.current === controller) requestAbortRef.current = null;
      }
    }
  }

  function submitSearch() {
    const trimmed = query.trim();
    if (!trimmed || loading) return;
    void runSearch({ query: trimmed, type: filter });
  }

  function updateQuery(value: string) {
    invalidateSearch();
    setQuery(value);
    setResults(null);
    setLastRequest(null);
    setError("");
  }

  function updateFilter(value: SearchType) {
    invalidateSearch();
    setFilter(value);
    setResults(null);
    setLastRequest(null);
    setError("");
  }

  function clearQuery() {
    invalidateSearch();
    setQuery("");
    setResults(null);
    setLastRequest(null);
    setError("");
  }

  return <View style={styles.panel}>
    <Text style={styles.heading}>Search</Text>
    <Text style={styles.muted}>STAGING · LEGAL HOLD. Search is for synthetic test accounts only. Do not enter real-person information or real religious content.</Text>
    <View style={styles.searchRow}>
      <TextInput
        accessibilityLabel="Search query"
        accessibilityHint="Enter a term, then select Search to send it to the staging service."
        placeholder="Search staging content"
        placeholderTextColor="#758176"
        value={query}
        onChangeText={updateQuery}
        onSubmitEditing={submitSearch}
        returnKeyType="search"
        autoCapitalize="none"
        autoCorrect={false}
        editable={!loading}
        style={styles.input}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Search"
        disabled={loading || !query.trim()}
        onPress={submitSearch}
        style={[styles.searchButton, (loading || !query.trim()) && styles.disabled]}
      >
        <Text style={styles.searchButtonText}>Search</Text>
      </Pressable>
    </View>
    <View style={styles.clearRow}>
      <Pressable accessibilityRole="button" accessibilityLabel="Clear search query and results" disabled={loading || (!query && results === null && !error)} onPress={clearQuery} style={[styles.clearButton, (loading || (!query && results === null && !error)) && styles.disabled]}>
        <Text style={styles.clearText}>Clear</Text>
      </Pressable>
    </View>
    <Text style={styles.label}>Filter results</Text>
    <View style={styles.filters}>
      {FILTERS.map((item) => <Pressable
        key={item.value}
        accessibilityRole="button"
        accessibilityLabel={`Search ${item.label.toLowerCase()}`}
        accessibilityState={{ selected: filter === item.value }}
        disabled={loading}
        onPress={() => updateFilter(item.value)}
        style={[styles.filter, filter === item.value && styles.filterSelected, loading && styles.filterDisabled]}
      ><Text style={[styles.filterText, filter === item.value && styles.filterTextSelected]}>{item.label}</Text></Pressable>)}
    </View>
    {loading && <View style={styles.inline} accessibilityLiveRegion="polite"><ActivityIndicator color="#14624d" /><Text style={styles.muted}>Searching staging content…</Text></View>}
    {!!error && <View><Text accessibilityRole="alert" style={styles.error}>{error}</Text><Pressable accessibilityRole="button" disabled={loading || !lastRequest} onPress={() => { if (lastRequest) void runSearch(lastRequest); }} style={[styles.retryButton, (!lastRequest || loading) && styles.disabled]}><Text style={styles.retryText}>Retry</Text></Pressable></View>}
    {!loading && !error && results !== null && results.length === 0 && <View style={styles.empty}><Text style={styles.resultTitle}>No results</Text><Text style={styles.muted}>No matching staging results were returned for this query.</Text></View>}
    {!loading && !error && results !== null && results.length > 0 && <View style={styles.resultList}>
      <Text style={styles.label}>{results.length} result{results.length === 1 ? "" : "s"}</Text>
      {results.map((result, index) => <SearchResultRow key={`${result.kind}-${index}`} result={result} />)}
    </View>}
    <Text style={styles.small}>Search runs only when you submit. Queries and results are not saved as search history.</Text>
  </View>;
}

function SearchResultRow({ result }: { result: SearchResult }) {
  if (result.kind === "user") {
    return <View accessible accessibilityLabel={`User result: ${result.display_name}, @${result.username}`} style={styles.resultCard}>
      <Text style={styles.resultKind}>USER</Text><Text style={styles.resultTitle}>{result.display_name}</Text><Text style={styles.muted}>@{result.username}</Text>
    </View>;
  }
  if (result.kind === "video" || result.kind === "audio") {
    const label = result.kind === "video" ? "VIDEO" : "AUDIO";
    const title = result.title ?? (result.kind === "video" ? "Untitled video" : "Untitled audio");
    return <View accessible accessibilityLabel={`${label.toLowerCase()} result: ${title}, by ${result.author.display_name}, @${result.author.username}`} style={styles.resultCard}>
      <Text style={styles.resultKind}>{label}</Text><Text style={styles.resultTitle}>{title}</Text>
      <Text style={styles.muted}>By {result.author.display_name} · @{result.author.username}</Text>
      {!!result.caption_excerpt && <Text style={styles.caption}>{result.caption_excerpt}</Text>}
    </View>;
  }
  if ("value" in result) {
    const isHashtag = result.kind === "hashtag";
    const displayValue = isHashtag ? `#${result.value}` : result.value;
    return <View accessible accessibilityLabel={`${isHashtag ? "Hashtag" : "Topic"} result: ${displayValue}`} style={styles.resultCard}>
      <Text style={styles.resultKind}>{isHashtag ? "HASHTAG" : "TOPIC"}</Text><Text style={styles.resultTitle}>{displayValue}</Text>
    </View>;
  }
  return null;
}

const styles = StyleSheet.create({
  panel: { backgroundColor: "#fff", borderRadius: 12, borderWidth: 1, borderColor: "#e2e8df", padding: 14, gap: 10, marginTop: 12 },
  heading: { color: "#183c31", fontSize: 20, fontWeight: "700" },
  muted: { color: "#606960", lineHeight: 20 },
  small: { color: "#71786f", fontSize: 12, lineHeight: 18, marginTop: 2 },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  input: { flex: 1, minHeight: 46, borderWidth: 1, borderColor: "#d6d9d2", borderRadius: 9, paddingHorizontal: 12, paddingVertical: 9, backgroundColor: "#fff", color: "#202923" },
  searchButton: { minHeight: 44, paddingHorizontal: 14, alignItems: "center", justifyContent: "center", backgroundColor: "#14624d", borderRadius: 9 },
  searchButtonText: { color: "#fff", fontWeight: "700" },
  clearRow: { alignItems: "flex-end" },
  clearButton: { minHeight: 36, paddingHorizontal: 10, justifyContent: "center" },
  clearText: { color: "#245944", fontWeight: "700" },
  label: { color: "#35473d", fontWeight: "600", marginTop: 2 },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  filter: { borderWidth: 1, borderColor: "#b9c9be", borderRadius: 18, paddingHorizontal: 12, paddingVertical: 8 },
  filterSelected: { backgroundColor: "#14624d", borderColor: "#14624d" },
  filterDisabled: { opacity: 0.65 },
  filterText: { color: "#245944", fontWeight: "600" },
  filterTextSelected: { color: "#fff" },
  inline: { flexDirection: "row", gap: 9, alignItems: "center" },
  error: { color: "#922f2f", backgroundColor: "#fae9e6", padding: 10, borderRadius: 8 },
  retryButton: { alignSelf: "flex-start", minHeight: 40, paddingHorizontal: 14, paddingVertical: 9, justifyContent: "center", backgroundColor: "#fff", borderColor: "#b9c9be", borderWidth: 1, borderRadius: 8, marginTop: 8 },
  retryText: { color: "#245944", fontWeight: "700" },
  empty: { borderStyle: "dashed", borderWidth: 1, borderColor: "#dce4db", padding: 12, gap: 4 },
  resultList: { gap: 8 },
  resultCard: { borderTopWidth: 1, borderColor: "#e6eae4", paddingTop: 10, gap: 4 },
  resultKind: { color: "#71786f", fontSize: 10, fontWeight: "700", letterSpacing: 0.8 },
  resultTitle: { color: "#183c31", fontWeight: "700", fontSize: 16 },
  caption: { color: "#202923", lineHeight: 20 },
  disabled: { opacity: 0.5 },
});
