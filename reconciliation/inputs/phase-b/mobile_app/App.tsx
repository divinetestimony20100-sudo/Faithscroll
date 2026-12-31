import { useEffect, useState } from "react";
import * as Sentry from "@sentry/react-native";
import { ActivityIndicator, AppState, Linking, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { Session } from "@supabase/supabase-js";
import * as ExpoLinking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { FAITHSCROLL_API, SUPABASE_PUBLISHABLE_KEY, supabase } from "./src/lib/supabase";

WebBrowser.maybeCompleteAuthSession();
type Screen = "login" | "register" | "recover" | "reset";
type Profile = { username: string; display_name: string; account_kind: string; status: string };
const REDIRECT = ExpoLinking.createURL("auth/callback", { scheme: "faithscroll" });
const generic = "That action could not be completed. Check your details and try again, or contact the project owner.";

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [screen, setScreen] = useState<Screen>("login");
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState(""); const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState(""); const [invite, setInvite] = useState("");
  const [age, setAge] = useState(false); const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(true); const [profileBusy, setProfileBusy] = useState(false);
  const [message, setMessage] = useState(""); const [error, setError] = useState("");
  const sayError = (s: string) => { setMessage(""); setError(s); };
  const clearNotice = () => { setError(""); setMessage(""); };

  async function handleAuthUrl(url: string) {
    try {
      const parsed = ExpoLinking.parse(url);
      const q = parsed.queryParams ?? {};
      const code = typeof q.code === "string" ? q.code : null;
      const hash = url.split("#")[1] ?? ""; const params = new URLSearchParams(hash);
      if (code) {
        const { error: e } = await supabase.auth.exchangeCodeForSession(code); if (e) throw e;
      } else if (params.get("access_token") && params.get("refresh_token")) {
        const { error: e } = await supabase.auth.setSession({ access_token: params.get("access_token")!, refresh_token: params.get("refresh_token")! }); if (e) throw e;
      }
      if (q.type === "recovery" || params.get("type") === "recovery") setScreen("reset");
    } catch { sayError("The sign-in or recovery link could not be verified. Request a new link and try again."); }
  }

  useEffect(() => {
    let mounted = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, next) => {
      if (!mounted) return;
      setSession(next);
      if (event === "PASSWORD_RECOVERY") setScreen("reset");
      if (event === "SIGNED_OUT") { setProfile(null); setScreen("login"); }
    });
    void supabase.auth.getSession().then(({ data, error: e }) => {
      if (!mounted) return;
      if (e) sayError("Could not restore your secure session. Please sign in again.");
      setSession(data.session); setBusy(false);
    });
    void Linking.getInitialURL().then((url) => { if (url) void handleAuthUrl(url); });
    const linkSub = Linking.addEventListener("url", ({ url }) => { void handleAuthUrl(url); });
    const appSub = AppState.addEventListener("change", (state) => {
      if (state === "active") void supabase.auth.startAutoRefresh(); else void supabase.auth.stopAutoRefresh();
    });
    return () => { mounted = false; subscription.unsubscribe(); linkSub.remove(); appSub.remove(); };
  }, []);

  useEffect(() => {
    let active = true;
    if (!session) { setProfile(null); return; }
    setProfileBusy(true);
    void supabase.from("profiles").select("username,display_name,account_kind,status").eq("id", session.user.id).maybeSingle()
      .then(({ data, error: e }) => { if (!active) return; setProfile(e ? null : data as Profile | null); if (e) sayError("Your session is valid, but server permissions prevented loading the profile."); setProfileBusy(false); });
    return () => { active = false; };
  }, [session]);

  async function submit() {
    clearNotice(); setBusy(true);
    try {
      if (screen === "login") {
        const { error: e } = await supabase.auth.signInWithPassword({ email: email.trim(), password }); if (e) throw e;
        setMessage("Signed in. This staging account remains subject to legal hold.");
      } else if (screen === "register") {
        if (!age || !terms) throw new Error("Confirm the age and staging terms before continuing.");
        const response = await fetch(`${FAITHSCROLL_API}/v1/auth/register`, { method: "POST", headers: { "Content-Type": "application/json", apikey: SUPABASE_PUBLISHABLE_KEY }, body: JSON.stringify({ email: email.trim(), password, username: username.trim().toLowerCase(), display_name: displayName.trim(), invite_code: invite.trim(), is_18_plus: true, accept_terms: true, policy_version: "draft-0" }) });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          const code = body?.error?.code;
          if (code === "legal_hold") throw new Error("Registration is closed by legal hold unless an active staging invite is accepted.");
          if (code === "origin_not_allowed") throw new Error("The existing staging API does not yet allow the native app origin. Registration is safely blocked; no account was created.");
          if (code === "invite_invalid") throw new Error("The staging invitation is invalid, expired, or already used.");
          throw new Error(generic);
        }
        setScreen("login"); setMessage("Request accepted. Check the invited staging mailbox and verify the email before signing in.");
      } else if (screen === "recover") {
        const { error: e } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: REDIRECT }); if (e) throw e;
        setMessage("If the staging account exists, a recovery link has been sent.");
      } else {
        const { error: e } = await supabase.auth.updateUser({ password: newPassword }); if (e) throw e;
        await supabase.auth.signOut(); setScreen("login"); setNewPassword(""); setMessage("Password updated. Sign in with the new password.");
      }
    } catch (e) {
      const text = e instanceof Error ? e.message : "";
      sayError(text.startsWith("Confirm the age") || text.includes("legal hold") || text.includes("staging API") || text.includes("invitation") ? text : generic);
    } finally { setBusy(false); }
  }

  async function google() {
    clearNotice(); setBusy(true);
    try {
      const { data, error: e } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: REDIRECT, skipBrowserRedirect: true } });
      if (e) throw e; if (!data.url) throw new Error("oauth_unavailable");
      const result = await WebBrowser.openAuthSessionAsync(data.url, REDIRECT);
      if (result.type === "success" && result.url) await handleAuthUrl(result.url);
      else if (result.type === "cancel") setMessage("Google sign-in was cancelled.");
    } catch { sayError("Google sign-in is unavailable until the provider and FaithScroll native redirect URI are configured in Supabase."); }
    finally { setBusy(false); }
  }

  async function logout() { setBusy(true); const { error: e } = await supabase.auth.signOut(); if (e) sayError("Could not end the session. Try again."); else clearNotice(); setBusy(false); }
  const field = (label: string, value: string, set: (v: string) => void, opts: { secure?: boolean; keyboard?: "email-address"; auto?: string } = {}) => <TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor="#758176" value={value} onChangeText={set} secureTextEntry={opts.secure} keyboardType={opts.keyboard} autoCapitalize={opts.auto === "email" ? "none" : "none"} autoComplete={opts.auto as never} style={styles.input} />;
  const button = (label: string, action: () => void, disabled = busy) => <Pressable accessibilityRole="button" disabled={disabled} onPress={action} style={[styles.button, disabled && styles.disabled]}><Text style={styles.buttonText}>{disabled ? "Please wait…" : label}</Text></Pressable>;

  if (busy && !session && !error) return <SafeAreaView style={styles.center}><ActivityIndicator color="#14624d" /><Text style={styles.muted}>Restoring secure session…</Text></SafeAreaView>;
  return <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
    <Text style={styles.brand}>FaithScroll</Text><Text style={styles.badge}>STAGING · LEGAL HOLD</Text>
    <Text style={styles.title}>{session ? "Your staging account" : screen === "login" ? "Sign in" : screen === "register" ? "Request a test account" : screen === "recover" ? "Recover access" : "Choose a new password"}</Text>
    <Text style={styles.muted}>Invited test accounts only. Do not enter real-person information or real religious content.</Text>
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}{!!message && <Text accessibilityRole="alert" style={styles.success}>{message}</Text>}
    {session ? <View style={styles.card}>{profileBusy ? <ActivityIndicator color="#14624d" /> : profile ? <><Text style={styles.name}>{profile.display_name}</Text><Text style={styles.muted}>@{profile.username} · {profile.account_kind} · {profile.status}</Text></> : <Text style={styles.muted}>No profile is available for this session. Profile access follows Supabase RLS.</Text>}{button("Sign out", () => void logout())}</View> : <View style={styles.card}>
      {screen === "register" && <>{field("Display name", displayName, setDisplayName)}{field("Username", username, setUsername)}{field("Staging invite code", invite, setInvite)}</>}
      {screen !== "reset" && field("Email address", email, setEmail, { keyboard: "email-address", auto: "email" })}
      {(screen === "login" || screen === "register") && field("Password (10–128 characters)", password, setPassword, { secure: true, auto: screen === "login" ? "current-password" : "new-password" })}
      {screen === "reset" && field("New password (10–128 characters)", newPassword, setNewPassword, { secure: true, auto: "new-password" })}
      {screen === "register" && <><Pressable onPress={() => setAge(!age)} style={styles.check}><Text>{age ? "☑" : "□"} I confirm I am at least 18 years old.</Text></Pressable><Pressable onPress={() => setTerms(!terms)} style={styles.check}><Text>{terms ? "☑" : "□"} I acknowledge the staging terms and privacy notice.</Text></Pressable></>}
      {button(screen === "login" ? "Sign in" : screen === "register" ? "Request test account" : screen === "recover" ? "Send recovery link" : "Update password", () => void submit(), busy || (screen === "register" && (!age || !terms)))}
      {screen === "login" && <>{button("Continue with Google", () => void google())}<Pressable onPress={() => { clearNotice(); setScreen("recover"); }}><Text style={styles.link}>Forgot password?</Text></Pressable><Pressable onPress={() => { clearNotice(); setScreen("register"); }}><Text style={styles.link}>Have an invite? Request a test account</Text></Pressable></>}
      {screen !== "login" && <Pressable onPress={() => { clearNotice(); setScreen("login"); }}><Text style={styles.link}>Back to sign in</Text></Pressable>}
    </View>}
    <Text style={styles.foot}>Access and roles are enforced by Supabase and the server, not by this screen. Public launch remains disabled pending legal review.</Text>
  </ScrollView></SafeAreaView>;
}
export default Sentry.wrap(App);
const styles = StyleSheet.create({ safe: { flex: 1, backgroundColor: "#f3f2ec" }, page: { flexGrow: 1, padding: 26, justifyContent: "center", gap: 14, maxWidth: 560, width: "100%", alignSelf: "center" }, center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 }, brand: { fontSize: 22, fontWeight: "700", color: "#183c31" }, badge: { alignSelf: "flex-start", borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6, overflow: "hidden", color: "#725d2b", backgroundColor: "#efe8cf", fontSize: 11, fontWeight: "700" }, title: { fontSize: 30, fontWeight: "700", color: "#183c31", marginTop: 8 }, muted: { color: "#606960", lineHeight: 21 }, card: { backgroundColor: "#fff", borderRadius: 18, padding: 20, gap: 12, marginTop: 8 }, input: { minHeight: 48, borderWidth: 1, borderColor: "#d6d9d2", borderRadius: 10, paddingHorizontal: 13, color: "#202923", backgroundColor: "#fff" }, button: { minHeight: 48, padding: 13, alignItems: "center", justifyContent: "center", backgroundColor: "#14624d", borderRadius: 10, marginTop: 4 }, disabled: { opacity: 0.55 }, buttonText: { color: "#fff", fontWeight: "700" }, link: { color: "#14624d", textAlign: "center", paddingVertical: 8, fontWeight: "600" }, error: { color: "#922f2f", backgroundColor: "#fae9e6", padding: 12, borderRadius: 9 }, success: { color: "#1d5c3e", backgroundColor: "#e4f2e8", padding: 12, borderRadius: 9 }, name: { fontSize: 22, fontWeight: "700", color: "#183c31" }, check: { paddingVertical: 4 }, foot: { color: "#71786f", fontSize: 12, lineHeight: 18, marginTop: 12 } });
