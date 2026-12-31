import { FormEvent, useEffect, useState } from "react";
import { ArrowRight, BookOpen, CheckCircle2, Eye, EyeOff, LockKeyhole, ShieldCheck } from "lucide-react";
import type { Session } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { FAITHSCROLL_API, supabase, SUPABASE_PUBLISHABLE_KEY } from "@/lib/supabase";
import ProfileRelationshipsPanel from "@/components/ProfileRelationshipsPanel";
import StoriesExperience from "@/components/StoriesExperience";

type View = "sign-in" | "register" | "recover" | "reset";
type Profile = { username: string; display_name: string; account_kind: "test" | "owner_staff" | "member"; status: string };

const genericError = "That action could not be completed. Check your details and try again, or contact the project owner.";

function Field({ label, type = "text", value, onChange, required = true, autoComplete, minLength, maxLength, pattern }: {
  label: string; type?: string; value: string; onChange: (value: string) => void; required?: boolean;
  autoComplete?: string; minLength?: number; maxLength?: number; pattern?: string;
}) {
  return <label className="auth-field">
    <span>{label}</span>
    <input type={type} value={value} onChange={(e) => onChange(e.target.value)} required={required}
      autoComplete={autoComplete} minLength={minLength} maxLength={maxLength} pattern={pattern} />
  </label>;
}

export default function Home() {
  const [view, setView] = useState<View>(window.location.pathname === "/auth/reset-password" ? "reset" : "sign-in");
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [accountPassword, setAccountPassword] = useState("");
  const [confirmAccountPassword, setConfirmAccountPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let mounted = true;
    void supabase.auth.getSession().then(({ data }) => { if (mounted) setSession(data.session); });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      if (event === "PASSWORD_RECOVERY") setView("reset");
      if (event === "SIGNED_IN" && nextSession) setMessage("Signed in. Your account remains in staging-only mode.");
    });
    return () => { mounted = false; subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!session) { setProfile(null); return; }
    setProfileLoading(true);
    void supabase.from("profiles").select("username,display_name,account_kind,status")
      .eq("id", session.user.id).maybeSingle()
      .then(({ data, error: profileError }) => {
        if (cancelled) return;
        if (profileError) setError("Your session is valid, but the profile could not be loaded. Please retry shortly.");
        else setProfile(data as Profile | null);
        setProfileLoading(false);
      });
    return () => { cancelled = true; };
  }, [session]);

  function start(viewName: View) {
    setError(""); setMessage(""); setPassword(""); setView(viewName);
    if (viewName === "reset") history.replaceState(null, "", "/auth/reset-password");
    else history.replaceState(null, "", "/");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      if (view === "sign-in") {
        const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (authError) throw authError;
      } else if (view === "register") {
        const response = await fetch(`${FAITHSCROLL_API}/v1/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json", apikey: SUPABASE_PUBLISHABLE_KEY },
          body: JSON.stringify({
            email: email.trim(), password, username: username.trim().toLowerCase(), display_name: displayName.trim(),
            invite_code: inviteCode.trim(), is_18_plus: ageConfirmed, accept_terms: termsAccepted, policy_version: "draft-0",
          }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
          const code = payload?.error?.code;
          if (code === "legal_hold") throw new Error("Public registration is closed. Only invited staging test accounts are permitted during legal hold.");
          if (code === "invite_invalid") throw new Error("This staging invite is invalid, expired, or already used.");
          if (code === "username_taken" || code === "email_taken") throw new Error("Those account details could not be used. Check them or contact the project owner.");
          throw new Error(genericError);
        }
        start("sign-in");
        setEmail(email.trim());
        setMessage("Account request received. If the staging invite is valid, check the supplied mailbox for the account-confirmation link before signing in.");
      } else if (view === "recover") {
        const { error: recoveryError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/auth/reset-password`,
        });
        if (recoveryError) throw recoveryError;
        setMessage("If this staging account exists, a password-recovery link has been sent.");
      } else {
        const { error: updateError } = await supabase.auth.updateUser({ password: newPassword });
        if (updateError) throw updateError;
        await supabase.auth.signOut();
        start("sign-in");
        setMessage("Password updated. Sign in with the new password.");
      }
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : "";
      setError(raw === genericError || raw.includes("staging") || raw.includes("registration is closed") ? raw : genericError);
    } finally { setBusy(false); }
  }

  async function googleSignIn() {
    setBusy(true); setError(""); setMessage("");
    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google", options: { redirectTo: `${window.location.origin}/auth/confirmed` },
      });
      if (oauthError) throw oauthError;
    } catch {
      setError("Google sign-in is not ready yet. The owner must configure the Google OAuth provider and Supabase redirect allow-list first.");
    } finally { setBusy(false); }
  }

  async function saveDisplayName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!session) return;
    setBusy(true); setError(""); setMessage("");
    const { error: updateError } = await supabase.from("profiles").update({ display_name: displayName.trim() }).eq("id", session.user.id);
    if (updateError) setError("Profile update was rejected by server-side permissions or validation.");
    else { setProfile((current) => current ? { ...current, display_name: displayName.trim() } : current); setMessage("Display name updated."); }
    setBusy(false);
  }

  async function changeEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!session || !newEmail.trim()) return;
    setBusy(true); setError(""); setMessage("");
    const { error: updateError } = await supabase.auth.updateUser({ email: newEmail.trim() });
    if (updateError) setError("The email change could not be started. Check the address or try again later.");
    else { setNewEmail(""); setMessage("Check the current and new email inboxes for Supabase confirmation links before the change takes effect."); }
    setBusy(false);
  }

  async function changeAccountPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!session) return;
    if (accountPassword.length < 10 || accountPassword !== confirmAccountPassword) {
      setError(accountPassword.length < 10 ? "Use a password with at least 10 characters." : "The password entries do not match."); return;
    }
    setBusy(true); setError(""); setMessage("");
    const { error: updateError } = await supabase.auth.updateUser({ password: accountPassword });
    if (updateError) setError("The password could not be updated. Please try again.");
    else {
      await supabase.auth.signOut(); setAccountPassword(""); setConfirmAccountPassword("");
      setMessage("Password updated. Sign in again with the new password.");
    }
    setBusy(false);
  }

  async function signOut() {
    setBusy(true); setError("");
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) setError("Could not end the session. Please try again.");
    else { setProfile(null); setMessage("You are signed out."); }
    setBusy(false);
  }

  const isAuthed = Boolean(session);
  const isReset = view === "reset";
  const title = isAuthed ? "Your staging account" : view === "register" ? "Request a test account" : view === "recover" ? "Recover access" : isReset ? "Choose a new password" : "A quieter place to watch, listen and read.";

  return <div className="faith-page">
    <header className="faith-header">
      <a className="brand" href="/" aria-label="FaithScroll home"><span className="brand-mark"><BookOpen size={20} strokeWidth={1.8} /></span><span>FaithScroll</span></a>
      <span className="hold-pill"><span className="hold-dot" /> Staging · legal hold</span>
    </header>

    <main className="faith-main">
      <section className="editorial" aria-labelledby="page-title">
        <p className="eyebrow">A considered space for Christian media</p>
        <h1 id="page-title">{title}</h1>
        <p className="lead">Stories and teaching, held to a higher standard. FaithScroll is being built with care, privacy, and accountable stewardship at its centre.</p>
        <div className="principles">
          <div><ShieldCheck size={19} /><span>Test accounts only</span></div>
          <div><LockKeyhole size={19} /><span>Private by design</span></div>
          <div><CheckCircle2 size={19} /><span>No public launch</span></div>
        </div>
        <p className="legal-note">This environment is restricted to invited staging accounts. Do not enter real-person information or publish real-world personal or religious content.</p>
      </section>

      <section className="auth-card" aria-label="Account access">
        <div className="card-heading">
          <p className="eyebrow">Account access</p>
          <h2>{isAuthed ? "Account settings" : view === "register" ? "Invite-only registration" : view === "recover" ? "Password recovery" : isReset ? "Password reset" : "Sign in"}</h2>
        </div>

        {error && <div className="notice notice-error" role="alert">{error}</div>}
        {message && <div className="notice notice-success" role="status">{message}</div>}

        {isAuthed ? <>
          {profileLoading ? <p className="muted">Loading your profile…</p> : profile ? <>
            <div className="profile-summary"><span className="profile-avatar">{profile.display_name.slice(0, 1).toUpperCase()}</span><div><strong>{profile.display_name}</strong><span>@{profile.username} · {profile.account_kind === "test" ? "staging test account" : "restricted account"}</span></div></div>
            <form className="auth-form" onSubmit={saveDisplayName}>
              <Field label="Display name" value={displayName || profile.display_name} onChange={setDisplayName} maxLength={60} />
              <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save profile"}<ArrowRight size={16} /></Button>
            </form>
            <p className="muted">Signed in as {session?.user.email ?? "email unavailable"}</p>
            <form className="auth-form" onSubmit={changeEmail}>
              <Field label="Change email address" type="email" value={newEmail} onChange={setNewEmail} autoComplete="email" />
              <Button type="submit" disabled={busy || !newEmail.trim()}>{busy ? "Please wait…" : "Request email change"}<ArrowRight size={16} /></Button>
            </form>
            <form className="auth-form" onSubmit={changeAccountPassword}>
              <Field label="New password (10–128 characters)" type="password" value={accountPassword} onChange={setAccountPassword} minLength={10} maxLength={128} autoComplete="new-password" />
              <Field label="Confirm new password" type="password" value={confirmAccountPassword} onChange={setConfirmAccountPassword} minLength={10} maxLength={128} autoComplete="new-password" />
              <Button type="submit" disabled={busy || accountPassword.length < 10 || accountPassword !== confirmAccountPassword}>{busy ? "Please wait…" : "Change password"}<ArrowRight size={16} /></Button>
            </form>
            {profile.account_kind === "test" && profile.status === "active" && session && <ProfileRelationshipsPanel session={session} />}
            {profile.account_kind === "test" && profile.status === "active" && session && <StoriesExperience session={session} />}
            {profile.account_kind === "test" && profile.status === "active" && <a className="fs-account-feed-link" href="/feed">Open private staging Home feed <ArrowRight size={15}/></a>}
          </> : <p className="muted">No profile is attached to this session. Registration must use a valid staging invite.</p>}
          <Button type="button" variant="outline" className="full-button" disabled={busy} onClick={signOut}>Sign out</Button>
        </> : <>
          <form className="auth-form" onSubmit={submit}>
            {view === "register" && <>
              <Field label="Display name" value={displayName} onChange={setDisplayName} maxLength={60} autoComplete="name" />
              <Field label="Username" value={username} onChange={setUsername} maxLength={20} minLength={3} pattern="[a-zA-Z0-9_]{3,20}" autoComplete="username" />
              <Field label="Staging invite code" value={inviteCode} onChange={setInviteCode} autoComplete="off" />
            </>}
            {view !== "reset" && <Field label="Email address" type="email" value={email} onChange={setEmail} autoComplete="email" />}
            {(view === "sign-in" || view === "register") && <label className="auth-field"><span>Password</span><div className="password-wrap"><input type={showPassword ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} required minLength={10} maxLength={128} autoComplete={view === "register" ? "new-password" : "current-password"} /><button type="button" className="eye-button" onClick={() => setShowPassword((s) => !s)} aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>}
            {isReset && <Field label="New password" type="password" value={newPassword} onChange={setNewPassword} minLength={10} maxLength={128} autoComplete="new-password" />}
            {view === "register" && <div className="checks">
              <label><input type="checkbox" checked={ageConfirmed} onChange={(e) => setAgeConfirmed(e.target.checked)} required /> <span>I confirm I am at least 18 years old.</span></label>
              <label><input type="checkbox" checked={termsAccepted} onChange={(e) => setTermsAccepted(e.target.checked)} required /> <span>I acknowledge the staging terms and privacy notice.</span></label>
            </div>}
            <Button type="submit" disabled={busy || (view === "register" && (!ageConfirmed || !termsAccepted))} className="submit-button">
              {busy ? "Please wait…" : view === "sign-in" ? "Sign in" : view === "register" ? "Request test account" : view === "recover" ? "Send recovery link" : "Update password"}
              {!busy && <ArrowRight size={16} />}
            </Button>
          </form>

          {view === "sign-in" && <>
            <button type="button" className="text-link forgot-link" onClick={() => start("recover")}>Forgot password?</button>
            <div className="divider"><span>or</span></div>
            <Button type="button" variant="outline" className="full-button google-button" disabled={busy} onClick={googleSignIn}><span className="google-g">G</span> Continue with Google</Button>
          </>}
          <div className="card-footer">
            {view === "sign-in" && <p>Have a staging invite? <button className="text-link" onClick={() => start("register")}>Request a test account</button></p>}
            {view !== "sign-in" && <p><button className="text-link" onClick={() => start("sign-in")}>Back to sign in</button></p>}
            {view === "register" && <p className="fine-print">Public registration is disabled by legal hold. Account requests require an active invitation and a test-only identity.</p>}
          </div>
        </>}
        <div className="security-caption"><LockKeyhole size={14} /><span>Roles and access are enforced by Supabase, not this screen.</span></div>
      </section>
    </main>
    <footer className="faith-footer"><span>FaithScroll · Staging environment</span><span>Legal review required before public operation</span></footer>
  </div>;
}
