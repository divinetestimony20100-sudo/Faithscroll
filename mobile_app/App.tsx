import { useEffect, useState } from "react";
import * as Sentry from "@sentry/react-native";
import { ActivityIndicator, AppState, Linking, Pressable, SafeAreaView, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import type { Session } from "@supabase/supabase-js";
import * as ExpoLinking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { FAITHSCROLL_API, SUPABASE_PUBLISHABLE_KEY, supabase } from "./src/lib/supabase";
import { createMobileProfileClient, relationshipPerson, type MobileAction, type MobileEntry } from "./src/lib/profileRelationships";
import { MobileFeedPanel } from "./src/components/MobileFeedPanel";
import { MobileCreatorStudio } from "./src/components/MobileCreatorStudio";
import { MobileStoriesExperience } from "./src/components/MobileStoriesExperience";
import { MobilePlaylistsExperience } from "./src/components/MobilePlaylistsExperience";
import { MobileSearchExperience } from "./src/components/MobileSearchExperience";

WebBrowser.maybeCompleteAuthSession();
type Screen = "login" | "register" | "recover" | "reset";
type Profile = { username: string; display_name: string; account_kind: string; status: string };
type RelationshipLists = { incoming: MobileEntry[]; following: MobileEntry[]; outgoing: MobileEntry[]; blocked: MobileEntry[]; muted: MobileEntry[] };
const emptyRelationshipLists: RelationshipLists = { incoming: [], following: [], outgoing: [], blocked: [], muted: [] };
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
  const [privacy, setPrivacy] = useState<{ is_private: boolean } | null>(null);
  const [relationshipLists, setRelationshipLists] = useState<RelationshipLists>(emptyRelationshipLists);
  const [relationshipsLoading, setRelationshipsLoading] = useState(false); const [relationshipsLoaded, setRelationshipsLoaded] = useState(false);
  const [relationshipBusy, setRelationshipBusy] = useState(false); const [relationshipError, setRelationshipError] = useState(""); const [relationshipSuccess, setRelationshipSuccess] = useState("");
  const [targetHandle, setTargetHandle] = useState(""); const [targetProfile, setTargetProfile] = useState<{ username: string; display_name: string; is_private: boolean } | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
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

  useEffect(() => {
    let active = true;
    if (!session || profileBusy || profile?.status !== "active") {
      setPrivacy(null); setRelationshipLists(emptyRelationshipLists); setRelationshipsLoaded(false); setRelationshipsLoading(false);
      return () => { active = false; };
    }
    setRelationshipsLoading(true); setRelationshipsLoaded(false); setRelationshipError(""); setRelationshipSuccess("");
    const api = createMobileProfileClient({ apiBase: FAITHSCROLL_API, publishableKey: SUPABASE_PUBLISHABLE_KEY, accessToken: session.access_token });
    void Promise.all([api.getPrivacy(), api.getIncoming(), api.getFollowing(), api.getOutgoing(), api.getBlocked(), api.getMuted()])
      .then(([privacyResult, incoming, following, outgoing, blocked, muted]) => {
        if (!active) return;
        setPrivacy(privacyResult.privacy);
        setRelationshipLists({ incoming: incoming.requests, following: following.following, outgoing: outgoing.requests, blocked: blocked.blocked, muted: muted.muted });
        setRelationshipsLoaded(true);
      })
      .catch((cause) => {
        if (!active) return;
        setRelationshipsLoaded(false);
        setRelationshipError(mobileRelationshipError(cause, "Privacy and relationship information could not be loaded. Retry before changing anything."));
      })
      .finally(() => { if (active) setRelationshipsLoading(false); });
    return () => { active = false; };
  }, [session?.access_token, profile?.status, profileBusy]);

  function relationshipApi() {
    if (!session) throw new Error("session_required");
    return createMobileProfileClient({ apiBase: FAITHSCROLL_API, publishableKey: SUPABASE_PUBLISHABLE_KEY, accessToken: session.access_token });
  }
  async function reloadRelationships() {
    if (!session) return;
    setRelationshipsLoading(true); setRelationshipError("");
    try {
      const api = relationshipApi();
      const [privacyResult, incoming, following, outgoing, blocked, muted] = await Promise.all([api.getPrivacy(), api.getIncoming(), api.getFollowing(), api.getOutgoing(), api.getBlocked(), api.getMuted()]);
      setPrivacy(privacyResult.privacy);
      setRelationshipLists({ incoming: incoming.requests, following: following.following, outgoing: outgoing.requests, blocked: blocked.blocked, muted: muted.muted });
      setRelationshipsLoaded(true);
    } catch (cause) {
      setRelationshipsLoaded(false);
      setRelationshipError(mobileRelationshipError(cause, "Privacy and relationship information could not be refreshed."));
    } finally { setRelationshipsLoading(false); }
  }
  async function setPrivateAccount(isPrivate: boolean) {
    setRelationshipBusy(true); setRelationshipError(""); setRelationshipSuccess("");
    try {
      const result = await relationshipApi().setPrivacy(isPrivate);
      setPrivacy(result.privacy);
      setRelationshipSuccess(result.privacy.is_private ? "Your account is private. Only accepted followers can view protected content." : "Your account is public.");
    } catch (cause) { setRelationshipError(mobileRelationshipError(cause, "Privacy setting was not changed; the server did not confirm the update.")); }
    finally { setRelationshipBusy(false); }
  }
  async function lookupProfile() {
    const handle = targetHandle.trim().toLowerCase(); setTargetProfile(null); setRelationshipError(""); setRelationshipSuccess("");
    if (!/^[a-z0-9_]{3,20}$/.test(handle)) { setRelationshipError("Enter an exact handle with 3–20 lowercase letters, numbers, or underscores."); return; }
    setLookupBusy(true);
    try { const result = await relationshipApi().getProfile(handle); setTargetProfile(result.profile); }
    catch (cause) { setRelationshipError(mobileRelationshipError(cause, "No visible profile card was returned. Protected details remain hidden.")); }
    finally { setLookupBusy(false); }
  }
  async function relationshipAction(handle: string, action: MobileAction, feedback?: string) {
    setRelationshipBusy(true); setRelationshipError(""); setRelationshipSuccess("");
    try {
      const result = await relationshipApi().act(handle, action);
      setRelationshipSuccess(feedback ?? `Relationship updated: ${result.relationship.state.replaceAll("_", " ")}.`);
      if (["block", "unblock", "unfollow"].includes(action)) setTargetProfile(null);
      await reloadRelationships();
    } catch (cause) { setRelationshipError(mobileRelationshipError(cause, "The server did not confirm this action. No change was assumed.")); }
    finally { setRelationshipBusy(false); }
  }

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
    {session ? <View style={styles.card}>{profileBusy ? <ActivityIndicator color="#14624d" /> : profile ? <><Text style={styles.name}>{profile.display_name}</Text><Text style={styles.muted}>@{profile.username} · {profile.account_kind} · {profile.status}</Text></> : <Text style={styles.muted}>No profile is available for this session. Profile access follows Supabase RLS.</Text>}
      {!profileBusy && profile?.status === "active" && <View style={styles.relationshipCard}>
        <Text style={styles.sectionTitle}>Privacy and relationships</Text><Text style={styles.muted}>These staging controls use the authenticated Edge API. Changes are displayed only after server confirmation.</Text>
        {relationshipsLoading ? <View style={styles.inline}><ActivityIndicator color="#14624d" /><Text style={styles.muted}>Loading privacy and relationship lists…</Text></View> : !relationshipsLoaded ? <><Text accessibilityRole="alert" style={styles.error}>{relationshipError || "Relationship state is unavailable. Actions remain disabled."}</Text>{relationshipButton("Retry loading", () => void reloadRelationships(), relationshipBusy)}</> : <>
          {!!relationshipError && <Text accessibilityRole="alert" style={styles.error}>{relationshipError}</Text>}{!!relationshipSuccess && <Text accessibilityRole="alert" style={styles.success}>{relationshipSuccess}</Text>}
          {privacy && <View style={styles.privacyRow}><View style={styles.privacyLabel}><Text style={styles.rowTitle}>Private account</Text><Text style={styles.muted}>New followers must be approved before viewing protected content.</Text></View><Switch accessibilityLabel="Private account" value={privacy.is_private} disabled={relationshipBusy || !relationshipsLoaded} onValueChange={(value) => void setPrivateAccount(value)} trackColor={{ false: "#b9c0b8", true: "#7caf97" }} thumbColor={privacy.is_private ? "#14624d" : "#f4f5f3"} /></View>}
          <View style={styles.lookupRow}><TextInput accessibilityLabel="Exact username" placeholder="Exact username" placeholderTextColor="#758176" value={targetHandle} onChangeText={(value) => { setTargetHandle(value); setTargetProfile(null); setRelationshipError(""); setRelationshipSuccess(""); }} autoCapitalize="none" autoCorrect={false} maxLength={20} style={[styles.input, styles.lookupInput]} /><Pressable accessibilityRole="button" disabled={relationshipBusy || lookupBusy || !relationshipsLoaded || !targetHandle.trim()} onPress={() => void lookupProfile()} style={[styles.smallButton, (relationshipBusy || lookupBusy || !relationshipsLoaded || !targetHandle.trim()) && styles.disabled]}><Text style={styles.smallButtonText}>{lookupBusy ? "Looking…" : "Look up"}</Text></Pressable></View>
          {targetProfile && <View style={styles.personCard}><Text style={styles.rowTitle}>{targetProfile.display_name}</Text><Text style={styles.muted}>@{targetProfile.username} · {targetProfile.is_private ? "private" : "public"}</Text>
            {(() => { const following = relationshipLists.following.some((row) => relationshipPerson(row.followed)?.username === targetProfile.username); const pending = relationshipLists.outgoing.some((row) => relationshipPerson(row.target)?.username === targetProfile.username); const blocked = relationshipLists.blocked.some((row) => relationshipPerson(row.blocked)?.username === targetProfile.username); const muted = relationshipLists.muted.some((row) => relationshipPerson(row.muted)?.username === targetProfile.username); return <View style={styles.actionWrap}>
              {relationshipButton(following ? "Unfollow" : pending ? "Cancel request" : "Follow / request", () => void relationshipAction(targetProfile.username, following || pending ? "unfollow" : "follow", following ? "Unfollowed account." : pending ? "Canceled follow request." : undefined), relationshipBusy)}
              {relationshipButton(blocked ? "Unblock" : "Block", () => void relationshipAction(targetProfile.username, blocked ? "unblock" : "block"), relationshipBusy, true)}
              {relationshipButton(muted ? "Unmute" : "Mute", () => void relationshipAction(targetProfile.username, muted ? "unmute" : "mute"), relationshipBusy, true)}
            </View>; })()}
          </View>}
          {!targetProfile && targetHandle.trim() && !lookupBusy && <View><Text style={styles.muted}>No visible profile card is available. Private or blocked details remain hidden. If you know the exact handle, the server can still process a follow request.</Text>{relationshipButton("Follow / request exact handle", () => void relationshipAction(targetHandle.trim().toLowerCase(), "follow"), relationshipBusy || !/^[a-z0-9_]{3,20}$/.test(targetHandle.trim().toLowerCase()))}</View>}
          <MobileRelationshipList title="Follow requests to review" rows={relationshipLists.incoming} personKey="requester" empty="No pending requests." busy={relationshipBusy} onAction={(handle, action) => void relationshipAction(handle, action)} actions={[{ label: "Approve", action: "accept" }, { label: "Reject", action: "reject", secondary: true }]} />
          <MobileRelationshipList title="Your following" rows={relationshipLists.following} personKey="followed" empty="You are not following any accounts." busy={relationshipBusy} onAction={(handle, action) => void relationshipAction(handle, action)} actions={[{ label: "Unfollow", action: "unfollow", secondary: true }]} />
          <MobileRelationshipList title="Requests you sent" rows={relationshipLists.outgoing} personKey="target" empty="No pending outgoing requests." busy={relationshipBusy} onAction={(handle, action) => void relationshipAction(handle, action)} actions={[{ label: "Cancel request", action: "unfollow", secondary: true }]} />
          <MobileRelationshipList title="Blocked accounts" rows={relationshipLists.blocked} personKey="blocked" empty="No blocked accounts." busy={relationshipBusy} onAction={(handle, action) => void relationshipAction(handle, action)} actions={[{ label: "Unblock", action: "unblock", secondary: true }]} />
          <MobileRelationshipList title="Muted accounts" rows={relationshipLists.muted} personKey="muted" empty="No muted accounts." busy={relationshipBusy} onAction={(handle, action) => void relationshipAction(handle, action)} actions={[{ label: "Unmute", action: "unmute", secondary: true }]} />
        </>}
      </View>}
      {profile?.status === "active" && profile.account_kind === "test" && <MobileCreatorStudio session={session} accountKind={profile.account_kind} />}
      {profile?.status === "active" && profile.account_kind === "test" && <MobileFeedPanel session={session} accountKind={profile.account_kind} />}
      {profile?.status === "active" && profile.account_kind === "test" && <MobileStoriesExperience session={session} accountKind={profile.account_kind} />}
      {profile?.status === "active" && profile.account_kind === "test" && <MobilePlaylistsExperience session={session} accountKind={profile.account_kind} />}
      {profile?.status === "active" && profile.account_kind === "test" && <MobileSearchExperience session={session} accountKind={profile.account_kind} />}
      {profile && profile.status !== "active" && <Text style={styles.muted}>Privacy and relationship controls are available only for active staging test accounts.</Text>}
      {button("Sign out", () => void logout())}</View> : <View style={styles.card}>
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
const styles = StyleSheet.create({ safe: { flex: 1, backgroundColor: "#f3f2ec" }, page: { flexGrow: 1, padding: 26, justifyContent: "center", gap: 14, maxWidth: 560, width: "100%", alignSelf: "center" }, center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 }, brand: { fontSize: 22, fontWeight: "700", color: "#183c31" }, badge: { alignSelf: "flex-start", borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6, overflow: "hidden", color: "#725d2b", backgroundColor: "#efe8cf", fontSize: 11, fontWeight: "700" }, title: { fontSize: 30, fontWeight: "700", color: "#183c31", marginTop: 8 }, sectionTitle: { color: "#183c31", fontSize: 19, fontWeight: "700" }, muted: { color: "#606960", lineHeight: 21 }, card: { backgroundColor: "#fff", borderRadius: 18, padding: 20, gap: 12, marginTop: 8 }, relationshipCard: { backgroundColor: "#f8faf7", borderColor: "#e2e8df", borderWidth: 1, borderRadius: 12, padding: 14, gap: 12, marginTop: 8 }, input: { minHeight: 48, borderWidth: 1, borderColor: "#d6d9d2", borderRadius: 10, paddingHorizontal: 13, color: "#202923", backgroundColor: "#fff" }, button: { minHeight: 48, padding: 13, alignItems: "center", justifyContent: "center", backgroundColor: "#14624d", borderRadius: 10, marginTop: 4 }, disabled: { opacity: 0.55 }, buttonText: { color: "#fff", fontWeight: "700" }, smallButton: { minHeight: 42, paddingHorizontal: 14, alignItems: "center", justifyContent: "center", backgroundColor: "#14624d", borderRadius: 9 }, smallButtonText: { color: "#fff", fontWeight: "700" }, smallButtonSecondary: { minHeight: 42, paddingHorizontal: 14, alignItems: "center", justifyContent: "center", backgroundColor: "#fff", borderColor: "#b9c9be", borderWidth: 1, borderRadius: 9 }, smallButtonSecondaryText: { color: "#245944", fontWeight: "700" }, link: { color: "#14624d", textAlign: "center", paddingVertical: 8, fontWeight: "600" }, error: { color: "#922f2f", backgroundColor: "#fae9e6", padding: 12, borderRadius: 9 }, success: { color: "#1d5c3e", backgroundColor: "#e4f2e8", padding: 12, borderRadius: 9 }, name: { fontSize: 22, fontWeight: "700", color: "#183c31" }, rowTitle: { color: "#20392e", fontWeight: "700" }, check: { paddingVertical: 4 }, foot: { color: "#71786f", fontSize: 12, lineHeight: 18, marginTop: 12 }, inline: { flexDirection: "row", gap: 10, alignItems: "center" }, privacyRow: { flexDirection: "row", gap: 12, alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: "#e2e8df", paddingBottom: 10 }, privacyLabel: { flex: 1, gap: 3 }, lookupRow: { flexDirection: "row", alignItems: "center", gap: 8 }, lookupInput: { flex: 1 }, personCard: { borderWidth: 1, borderColor: "#dce4db", borderRadius: 10, padding: 12, gap: 8 }, actionWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 }, listCard: { borderTopWidth: 1, borderColor: "#e2e8df", paddingTop: 10, gap: 8 }, listItem: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: "#eef0eb" }, listPerson: { flex: 1, gap: 2 } });

function relationshipButton(label: string, action: () => void, disabled: boolean, secondary = false) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={action} style={[secondary ? styles.smallButtonSecondary : styles.smallButton, disabled && styles.disabled]}><Text style={secondary ? styles.smallButtonSecondaryText : styles.smallButtonText}>{disabled ? "Please wait…" : label}</Text></Pressable>;
}

function MobileRelationshipList({ title, rows, personKey, empty, busy, onAction, actions }: { title: string; rows: MobileEntry[]; personKey: "requester" | "followed" | "target" | "blocked" | "muted"; empty: string; busy: boolean; onAction: (username: string, action: MobileAction) => void; actions: { label: string; action: MobileAction; secondary?: boolean }[] }) {
  return <View style={styles.listCard}><Text style={styles.rowTitle}>{title}</Text>{rows.length === 0 ? <Text style={styles.muted}>{empty}</Text> : rows.map((row, index) => { const person = relationshipPerson(row[personKey]); if (!person) return null; return <View key={`${person.username}-${row.id ?? index}`} style={styles.listItem}><View style={styles.listPerson}><Text style={styles.rowTitle}>{person.display_name}</Text><Text style={styles.muted}>@{person.username}</Text></View><View style={styles.actionWrap}>{actions.map((item) => relationshipButton(item.label, () => onAction(person.username, item.action), busy, item.secondary))}</View></View>; })}</View>;
}

function mobileRelationshipError(cause: unknown, fallback: string) {
  const error = cause as { status?: number; code?: string };
  if (error?.code === "profile_not_found" || error?.status === 404) return "No visible profile card was returned. A private or blocked profile stays hidden.";
  if (error?.code === "relationship_blocked") return "That relationship action is unavailable because of a block.";
  if (error?.code === "test_account_only") return "These controls are limited to active staging test accounts.";
  if (error?.status === 0) return "The privacy and relationship service could not be reached. No change was made.";
  return fallback;
}
