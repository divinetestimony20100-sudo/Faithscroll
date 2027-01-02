import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { BookOpen, LockKeyhole, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FAITHSCROLL_API, supabase, SUPABASE_PUBLISHABLE_KEY } from "@/lib/supabase";

type SearchType = "all" | "users" | "videos" | "audio" | "hashtags" | "topics";
type Profile = { username: string; display_name: string; account_kind: "test" | "owner_staff" | "member"; status: string };
type SearchResult =
  | { kind: "user"; username: string; display_name: string }
  | { kind: "video" | "audio"; post_id: string; title: string | null; caption_excerpt: string; author: { username: string; display_name: string } }
  | { kind: "hashtag" | "topic"; value: string };

const SEARCH_TYPES: SearchType[] = ["all", "users", "videos", "audio", "hashtags", "topics"];

export default function SearchExperience() {
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState(false);
  const [query, setQuery] = useState("");
  const [type, setType] = useState<SearchType>("all");
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const viewerIdRef = useRef<string | null>(null);
  const searchEpochRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);

  function invalidateSearch() {
    searchEpochRef.current += 1;
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    setLoading(false);
  }

  function acceptSession(nextSession: Session | null) {
    const nextViewerId = nextSession?.user.id ?? null;
    if (viewerIdRef.current !== nextViewerId) {
      viewerIdRef.current = nextViewerId;
      invalidateSearch();
      setQuery("");
      setType("all");
      setResults(null);
      setError("");
    }
    setProfile(null);
    setProfileError(false);
    setProfileLoading(Boolean(nextSession));
    setSession(nextSession);
  }

  useEffect(() => {
    let mounted = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (mounted) {
        acceptSession(data.session);
        setSessionLoading(false);
      }
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (mounted) {
        acceptSession(nextSession);
        setSessionLoading(false);
      }
    });
    return () => { mounted = false; subscription.unsubscribe(); };
  }, []);

  useEffect(() => () => {
    searchEpochRef.current += 1;
    searchAbortRef.current?.abort();
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!session) {
      setProfile(null);
      setProfileError(false);
      setProfileLoading(false);
      return;
    }
    setProfile(null);
    setProfileError(false);
    setProfileLoading(true);
    void supabase.from("profiles").select("username,display_name,account_kind,status")
      .eq("id", session.user.id).maybeSingle()
      .then(({ data, error: readError }) => {
        if (cancelled) return;
        setProfile(data as Profile | null);
        setProfileError(Boolean(readError));
        setProfileLoading(false);
      });
    return () => { cancelled = true; };
  }, [session]);

  async function runSearch() {
    const current = session;
    const submittedQuery = query.trim();
    if (!current || !submittedQuery || loading || viewerIdRef.current !== current.user.id) return;
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;
    const epoch = ++searchEpochRef.current;
    setLoading(true);
    setError("");
    setResults(null);
    try {
      const response = await fetch(`${FAITHSCROLL_API}/v1/search`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${current.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query: submittedQuery, type }),
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload || !Array.isArray(payload.results)) {
        throw new Error("Search could not be completed. Try again shortly.");
      }
      if (epoch !== searchEpochRef.current || viewerIdRef.current !== current.user.id) return;
      setResults(payload.results as SearchResult[]);
    } catch {
      if (!controller.signal.aborted && epoch === searchEpochRef.current && viewerIdRef.current === current.user.id) {
        setError("Search could not be completed. Try again shortly.");
      }
    } finally {
      if (epoch === searchEpochRef.current && viewerIdRef.current === current.user.id) {
        setLoading(false);
        if (searchAbortRef.current === controller) searchAbortRef.current = null;
      }
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runSearch();
  }

  function clearQuery() {
    invalidateSearch();
    setQuery("");
    setResults(null);
    setError("");
  }

  if (sessionLoading || (session && profileLoading)) {
    return <main className="fs-feed-page"><p role="status" aria-live="polite">Checking staging access…</p></main>;
  }

  if (!session) return <main className="fs-feed-page">
    <header className="fs-feed-header"><a href="/" className="fs-brand"><BookOpen size={20}/> FaithScroll</a><span className="hold-pill"><span className="hold-dot"/> Staging · legal hold</span></header>
    <section className="fs-locked"><LockKeyhole size={26}/><h1>Sign in to search staging content</h1><p>Search is available only to authenticated staging test accounts.</p><Button onClick={() => window.location.assign("/")}>Go to sign in</Button></section>
  </main>;

  if (profileError || !profile || profile.account_kind !== "test" || profile.status !== "active") return <main className="fs-feed-page">
    <header className="fs-feed-header"><a href="/" className="fs-brand"><BookOpen size={20}/> FaithScroll</a><span className="hold-pill"><span className="hold-dot"/> Staging · legal hold</span></header>
    <section className="fs-locked"><LockKeyhole size={26}/><h1>Staging test account required</h1><p>{profileError ? "Profile access could not be confirmed. Search was not performed." : "Search is restricted to active synthetic test accounts during legal hold."}</p><Button variant="outline" onClick={() => window.location.assign("/")}>Back to account</Button></section>
  </main>;

  return <main className="fs-feed-page">
    <header className="fs-feed-header">
      <a href="/" className="fs-brand"><BookOpen size={20}/> FaithScroll</a>
      <div className="fs-header-actions"><span className="hold-pill"><span className="hold-dot"/> Staging · legal hold</span><Button size="sm" variant="outline" onClick={() => { void supabase.auth.signOut().then(() => window.location.assign("/")); }}>Sign out</Button></div>
    </header>
    <div className="fs-feed-layout">
      <section className="fs-feed-main" aria-labelledby="search-heading">
        <div className="fs-feed-heading">
          <div><p className="fs-eyebrow">SYNTHETIC TEST ACCOUNTS ONLY</p><h1 id="search-heading">Search</h1><p>Search staging users and content. Search terms are not saved in the URL or browser history.</p></div>
          <a href="/feed" className="rounded-md border px-3 py-2 text-sm font-medium">Back to feed</a>
        </div>
        <section className="fs-compose-card" aria-label="Unified search">
          <form onSubmit={submit} className="flex flex-col gap-4">
            <label className="fs-compose-field" htmlFor="unified-search-query"><span>Search terms</span>
              <input id="unified-search-query" type="text" autoComplete="off" value={query} disabled={loading} onChange={(event) => { invalidateSearch(); setQuery(event.target.value); setResults(null); setError(""); }} required />
            </label>
            <label className="fs-compose-field" htmlFor="unified-search-type"><span>Search category</span>
              <select id="unified-search-type" value={type} disabled={loading} onChange={(event) => { invalidateSearch(); setType(event.target.value as SearchType); setResults(null); setError(""); }}>
                {SEARCH_TYPES.map((option) => <option key={option} value={option}>{option === "all" ? "All" : option[0].toUpperCase() + option.slice(1)}</option>)}
              </select>
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={loading || !query.trim()}>{loading ? "Searching…" : <><Search size={16}/> Search</>}</Button>
              <Button type="button" variant="outline" onClick={clearQuery} disabled={loading || (!query && results === null && !error)}><X size={16}/> Clear query</Button>
            </div>
          </form>
          <p className="fs-small-note">Staging · legal hold. Results are limited to the exact fields returned by the search service; no media or thumbnails are shown.</p>
        </section>
        {loading && <p className="fs-muted" role="status" aria-live="polite">Searching staging content…</p>}
        {error && <div className="fs-feed-alert" role="alert"><p>{error}</p><Button type="button" variant="outline" onClick={() => void runSearch()} disabled={loading || !query.trim()}>Retry search</Button></div>}
        {results !== null && !loading && !error && results.length === 0 && <section className="fs-empty" aria-live="polite"><h2>No results found</h2><p>Try another term or search category.</p></section>}
        {results !== null && results.length > 0 && <ul className="mt-4 flex flex-col gap-3" aria-label="Search results">
          {results.map((result, index) => {
            if (result.kind === "user") return <li key={`user:${result.username}:${index}`} className="fs-post-card"><p className="fs-eyebrow">USER</p><strong>{result.display_name}</strong><p>@{result.username}</p></li>;
            if (result.kind === "video" || result.kind === "audio") return <li key={`${result.kind}:${result.post_id}`} className="fs-post-card"><p className="fs-eyebrow">{result.kind.toUpperCase()}</p><strong>{result.title ?? (result.kind === "video" ? "Video" : "Audio")}</strong><p>{result.caption_excerpt}</p><p className="fs-small-note">By {result.author.display_name} · @{result.author.username}</p></li>;
            if (result.kind === "hashtag" || result.kind === "topic") return <li key={`${result.kind}:${result.value}:${index}`} className="fs-post-card"><p className="fs-eyebrow">{result.kind.toUpperCase()}</p><strong>{result.value}</strong></li>;
            return null;
          })}
        </ul>}
      </section>
    </div>
    <footer className="fs-feed-footer"><span>FaithScroll · Private staging environment</span><span>Legal hold remains active.</span></footer>
  </main>;
}
