import { useCallback, useEffect, useState } from "react";
import { BookOpen, FileClock, LayoutDashboard, LockKeyhole, RefreshCw } from "lucide-react";
import type { Session } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { FAITHSCROLL_API, supabase, SUPABASE_PUBLISHABLE_KEY } from "@/lib/supabase";

type Section = "overview" | "audit";
type LaunchData = { launch_control: { legal_status: string; cameroon_processing: string; transfer_authorisation: string; dpia_completed: boolean; processing_register_completed: boolean; updated_at: string }; legal_reviews: Array<{ id: string; reviewer_name: string; firm: string; review_date: string; scope: string; outcome: string }>; processor_contracts: Array<{ processor: string; service: string; status: string; dpa_signed: boolean; data_location: string | null }>; dpia: Array<{ title: string; status: string }> };
type AuditEntry = { id: number; at: string; actor_kind: string; action: string; request_id: string | null };

export default function OwnerDashboard() {
  const [session, setSession] = useState<Session | null>(null);
  const [loadingSession, setLoadingSession] = useState(true);
  const [section, setSection] = useState<Section>("overview");
  const [launch, setLaunch] = useState<LaunchData | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    let mounted = true;
    void supabase.auth.getSession().then(({ data }) => { if (mounted) { setSession(data.session); setLoadingSession(false); } });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, next) => { if (mounted) setSession(next); });
    return () => { mounted = false; subscription.unsubscribe(); };
  }, []);

  const loadSection = useCallback(async (current: Session, selected: Section) => {
    setBusy(true); setError(""); setDenied(false);
    try {
      const path = selected === "overview" ? "/v1/owner/launch-control" : "/v1/owner/audit";
      const response = await fetch(`${FAITHSCROLL_API}${path}`, { headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${current.access_token}` } });
      const body = await response.json().catch(() => ({}));
      if (response.status === 401 || response.status === 403) { setDenied(true); throw new Error("Owner access requires an active Owner role and an AAL2 session. No administrative data was returned."); }
      if (!response.ok) throw new Error("The Owner service is unavailable. Retry or contact the project owner.");
      if (selected === "overview") setLaunch(body as LaunchData); else setAudit((body.entries ?? []) as AuditEntry[]);
    } catch (e) { setError(e instanceof Error ? e.message : "Request failed."); }
    finally { setBusy(false); }
  }, []);

  useEffect(() => { if (session) void loadSection(session, section); else { setLaunch(null); setAudit([]); } }, [session, section, loadSection]);

  async function signOut() { await supabase.auth.signOut(); setLaunch(null); setAudit([]); }
  if (loadingSession) return <main style={styles.center}>Checking session…</main>;

  return <main style={styles.page}>
    <header style={styles.header}><a href="/" style={styles.brand}><BookOpen size={19}/> FaithScroll <span style={styles.badge}>OWNER · PRIVATE</span></a><Button variant="outline" onClick={() => void signOut()} disabled={!session}>Sign out</Button></header>
    <div style={styles.layout}>
      <aside style={styles.nav} aria-label="Owner navigation">
        <p style={styles.eyebrow}>CONTROL CENTRE</p>
        <button style={section === "overview" ? styles.activeNav : styles.navItem} onClick={() => setSection("overview")}><LayoutDashboard size={16}/> Legal & operations</button>
        <button style={section === "audit" ? styles.activeNav : styles.navItem} onClick={() => setSection("audit")}><FileClock size={16}/> Audit log</button>
        <p style={styles.note}>Other modules appear only when their server routes and data controls are implemented.</p>
      </aside>
      <section style={styles.content}>
        <div style={styles.titleRow}><div><p style={styles.eyebrow}>FAITHSCROLL · STAGING</p><h1 style={styles.title}>{section === "overview" ? "Legal & operations" : "Audit log"}</h1></div><Button variant="outline" disabled={!session || busy} onClick={() => session && void loadSection(session, section)}><RefreshCw size={15}/> Refresh</Button></div>
        <div style={styles.hold}><LockKeyhole size={16}/> Legal hold is active. This console cannot clear or modify it.</div>
        {!session && <div style={styles.card}><h2>Owner sign-in required</h2><p>Authenticate with the configured Owner account, then complete MFA. The server checks the Owner role and AAL2 on every request.</p><Button onClick={() => { window.location.assign("/"); }}>Go to sign in</Button></div>}
        {busy && session && <p role="status">Loading protected data…</p>}
        {error && <div role="alert" style={styles.error}>{error}</div>}
        {denied && <p style={styles.note}>Access denial is server-enforced. Client navigation does not grant permissions.</p>}
        {session && section === "overview" && launch && <>
          <div style={styles.grid}>
            <article style={styles.card}><p style={styles.eyebrow}>LEGAL STATUS</p><h2>{launch.launch_control.legal_status}</h2><p>Cameroon processing: {launch.launch_control.cameroon_processing}</p><p>Transfer authorisation: {launch.launch_control.transfer_authorisation}</p></article>
            <article style={styles.card}><p style={styles.eyebrow}>GOVERNANCE CHECKLIST</p><p>DPIA: {launch.launch_control.dpia_completed ? "Recorded complete" : "Not recorded complete"}</p><p>Processing register: {launch.launch_control.processing_register_completed ? "Recorded complete" : "Not recorded complete"}</p><p>Updated: {new Date(launch.launch_control.updated_at).toLocaleString()}</p></article>
          </div>
          <article style={styles.card}><h2>Legal reviews</h2>{launch.legal_reviews.length ? launch.legal_reviews.map((r) => <p key={r.id}>{r.firm} · {r.outcome} · {r.review_date} · {r.scope}</p>) : <p>No legal review records.</p>}</article>
          <article style={styles.card}><h2>Processor register</h2>{launch.processor_contracts.length ? launch.processor_contracts.map((p) => <p key={`${p.processor}:${p.service}`}>{p.processor} · {p.service} · {p.status} · DPA {p.dpa_signed ? "signed" : "not signed"}</p>) : <p>No processor records.</p>}</article>
          <article style={styles.card}><h2>Impact assessments</h2>{launch.dpia.length ? launch.dpia.map((d) => <p key={d.title}>{d.title} · {d.status}</p>) : <p>No assessment records.</p>}</article>
        </>}
        {session && section === "audit" && audit.length > 0 && <article style={styles.card}><h2>Recent events</h2>{audit.map((entry) => <div key={entry.id} style={styles.auditRow}><time>{new Date(entry.at).toLocaleString()}</time><strong>{entry.action}</strong><span>{entry.actor_kind}</span></div>)}</article>}
        {session && section === "audit" && !busy && !error && audit.length === 0 && <article style={styles.card}><h2>No audit events</h2><p>The server returned no records in the current window.</p></article>}
      </section>
    </div>
  </main>;
}
const styles: Record<string, React.CSSProperties> = {
  page: { minHeight: "100vh", background: "#f4f3ee", color: "#1f3028", fontFamily: "Inter, system-ui, sans-serif" }, header: { height: 68, padding: "0 28px", display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid #dadbd3", background: "#fff" }, brand: { display: "flex", gap: 10, alignItems: "center", color: "#183c31", fontWeight: 700, textDecoration: "none" }, badge: { background: "#efe8cf", color: "#725d2b", borderRadius: 20, padding: "5px 9px", fontSize: 10, letterSpacing: 1 }, layout: { display: "grid", gridTemplateColumns: "230px minmax(0, 1fr)", minHeight: "calc(100vh - 68px)" }, nav: { padding: 22, background: "#ebece5", borderRight: "1px solid #dadbd3" }, eyebrow: { fontSize: 10, letterSpacing: 1.5, color: "#69756c", fontWeight: 700 }, navItem: { width: "100%", border: 0, background: "transparent", textAlign: "left", padding: 11, display: "flex", gap: 9, alignItems: "center", cursor: "pointer", color: "#34483d", borderRadius: 8 }, activeNav: { width: "100%", border: 0, background: "#dce5dc", textAlign: "left", padding: 11, display: "flex", gap: 9, alignItems: "center", cursor: "pointer", color: "#163f31", borderRadius: 8, fontWeight: 700 }, content: { maxWidth: 1050, width: "100%", padding: "32px clamp(18px, 4vw, 54px)", margin: "0 auto" }, titleRow: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }, title: { fontSize: 30, margin: "4px 0 0" }, hold: { display: "flex", gap: 9, alignItems: "center", padding: 13, background: "#f2ebd6", color: "#66531f", borderRadius: 9, marginBottom: 20 }, grid: { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(250px,1fr))", gap: 14 }, card: { background: "#fff", border: "1px solid #e0e2dc", borderRadius: 12, padding: 18, marginBottom: 14 }, error: { background: "#fae9e6", color: "#8b2929", padding: 13, borderRadius: 9 }, note: { color: "#657168", fontSize: 13, lineHeight: 1.5 }, center: { padding: 40, textAlign: "center" }, auditRow: { display: "grid", gridTemplateColumns: "200px 1fr 100px", gap: 12, padding: "10px 0", borderBottom: "1px solid #e5e6e1", fontSize: 13 }
};
