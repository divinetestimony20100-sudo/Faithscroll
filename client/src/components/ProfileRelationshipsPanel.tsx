import { FormEvent, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { FAITHSCROLL_API, SUPABASE_PUBLISHABLE_KEY } from "@/lib/supabase";
import {
  ProfileRelationshipsClient,
  ProfileRelationshipsError,
  relationshipPerson,
  type AccountPrivacy,
  type RelationshipEntry,
  type SafeProfileCard,
} from "@shared/profile_relationships";

type Props = { session: Session };
type RelationshipLists = {
  incoming: RelationshipEntry[];
  following: RelationshipEntry[];
  outgoing: RelationshipEntry[];
  blocked: RelationshipEntry[];
  muted: RelationshipEntry[];
};

function safeError(error: unknown, fallback: string) {
  if (error instanceof ProfileRelationshipsError) {
    if (error.code === "profile_not_found") return "No visible profile card was returned. A private or blocked profile stays hidden.";
    if (error.code === "relationship_blocked") return "That relationship action is unavailable because of a block.";
    if (error.code === "test_account_only") return "This control is limited to active staging test accounts.";
    if (error.status === 0) return "The privacy and relationship service could not be reached. No change was made.";
  }
  return fallback;
}

const emptyLists: RelationshipLists = { incoming: [], following: [], outgoing: [], blocked: [], muted: [] };

export default function ProfileRelationshipsPanel({ session }: Props) {
  const api = useMemo(() => new ProfileRelationshipsClient({
    apiBase: FAITHSCROLL_API,
    publishableKey: SUPABASE_PUBLISHABLE_KEY,
    accessToken: session.access_token,
  }), [session.access_token]);
  const [privacy, setPrivacy] = useState<AccountPrivacy | null>(null);
  const [lists, setLists] = useState<RelationshipLists>(emptyLists);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [usernameInput, setUsernameInput] = useState("");
  const [profile, setProfile] = useState<SafeProfileCard | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [privacyResult, incoming, following, outgoing, blocked, muted] = await Promise.all([
        api.getPrivacy(), api.getIncomingRequests(), api.getFollowing(), api.getOutgoingRequests(), api.getBlocked(), api.getMuted(),
      ]);
      setPrivacy(privacyResult.privacy);
      setLists({ incoming: incoming.requests, following: following.following, outgoing: outgoing.requests, blocked: blocked.blocked, muted: muted.muted });
      setLoaded(true);
    } catch (cause) {
      setLoaded(false);
      setError(safeError(cause, "Privacy and relationship information could not be loaded. Retry before changing anything."));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function changePrivacy(value: boolean) {
    setBusy(true); setError(""); setSuccess("");
    try {
      const response = await api.setPrivacy(value);
      setPrivacy(response.privacy);
      setSuccess(response.privacy.is_private ? "Your account is private. Only accepted followers can view the protected profile and content." : "Your account is public.");
    } catch (cause) {
      setError(safeError(cause, "Privacy setting was not changed. The server did not confirm the update."));
    } finally { setBusy(false); }
  }

  async function lookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setProfile(null); setError(""); setSuccess("");
    const username = usernameInput.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(username)) { setError("Enter a handle containing 3–20 lowercase letters, numbers, or underscores."); return; }
    setProfileLoading(true);
    try {
      const result = await api.getProfile(username);
      setProfile(result.profile);
    } catch (cause) {
      setError(safeError(cause, "That profile is unavailable. Protected profile details are not disclosed."));
    } finally { setProfileLoading(false); }
  }

  async function act(username: string, action: Parameters<typeof api.act>[1], feedback?: string) {
    setBusy(true); setError(""); setSuccess("");
    try {
      const result = await api.act(username, action);
      const label = feedback ?? `Relationship updated: ${result.relationship.state.replaceAll("_", " ")}.`;
      setSuccess(label);
      if (["block", "unblock", "unfollow"].includes(action)) setProfile(null);
      await refresh();
    } catch (cause) {
      setError(safeError(cause, "The server did not confirm this relationship action. No success state was assumed."));
    } finally { setBusy(false); }
  }

  const followState = profile
    ? lists.following.some((row) => relationshipPerson(row.followed)?.username === profile.username)
      ? "following"
      : lists.outgoing.some((row) => relationshipPerson(row.target)?.username === profile.username) ? "requested" : "none"
    : "none";
  const hiddenHandle = usernameInput.trim().toLowerCase();

  return <section className="fs-relationships" aria-labelledby="privacy-relationships-heading">
    <div className="fs-rel-heading"><h3 id="privacy-relationships-heading">Privacy and relationships</h3><p>Changes are submitted to the staging API and shown only after server confirmation.</p></div>
    {loading ? <p className="muted" role="status">Loading privacy settings and relationship lists…</p> : !loaded ? <div className="fs-rel-state"><p className="notice notice-error" role="alert">{error || "Privacy and relationship data are unavailable."}</p><Button type="button" variant="outline" disabled={busy} onClick={() => void refresh()}>Retry loading</Button></div> : <>
      {error && <p className="notice notice-error" role="alert">{error}</p>}
      {success && <p className="notice notice-success" role="status">{success}</p>}
      {privacy && <div className="fs-privacy-toggle">
        <div><strong>Private account</strong><p className="muted">When enabled, new followers must be approved before they can view your profile or eligible Home posts.</p></div>
        <label className="fs-switch"><input type="checkbox" role="switch" aria-label="Private account" checked={privacy.is_private} disabled={busy || !loaded} onChange={(event) => void changePrivacy(event.target.checked)} /><span>{privacy.is_private ? "Private" : "Public"}</span></label>
      </div>}
      <form className="fs-profile-lookup" onSubmit={(event) => void lookup(event)}>
        <label className="auth-field"><span>Find a staging profile by exact username</span><input value={usernameInput} onChange={(event) => { setUsernameInput(event.target.value); setProfile(null); setError(""); setSuccess(""); }} maxLength={20} autoCapitalize="none" autoCorrect="off" autoComplete="off" placeholder="username" /></label>
        <Button type="submit" variant="outline" disabled={busy || !loaded || profileLoading || !usernameInput.trim()}>{profileLoading ? "Looking up…" : "Look up profile"}</Button>
      </form>
      {profile && <div className="fs-profile-card" aria-label="Visible profile">
        <div><strong>{profile.display_name}</strong><span>@{profile.username} · {profile.is_private ? "private" : "public"}</span></div>
        <div className="fs-rel-actions">
          <Button type="button" disabled={busy || !loaded} onClick={() => void act(profile.username, followState === "following" || followState === "requested" ? "unfollow" : "follow", followState === "following" ? "You unfollowed this account." : followState === "requested" ? `Canceled your request to @${profile.username}.` : undefined)}>
            {followState === "following" ? "Unfollow" : followState === "requested" ? "Cancel request" : "Follow / request"}
          </Button>
          <Button type="button" variant="outline" disabled={busy || !loaded} onClick={() => void act(profile.username, lists.blocked.some((row) => relationshipPerson(row.blocked)?.username === profile.username) ? "unblock" : "block")}>
            {lists.blocked.some((row) => relationshipPerson(row.blocked)?.username === profile.username) ? "Unblock" : "Block"}
          </Button>
          <Button type="button" variant="outline" disabled={busy || !loaded} onClick={() => void act(profile.username, lists.muted.some((row) => relationshipPerson(row.muted)?.username === profile.username) ? "unmute" : "mute")}>
            {lists.muted.some((row) => relationshipPerson(row.muted)?.username === profile.username) ? "Unmute" : "Mute"}
          </Button>
        </div>
      </div>}
      {!profile && hiddenHandle && !profileLoading && <div className="fs-rel-state">
        <p className="muted">No profile card is available for this handle. Private or blocked profile details remain hidden. If you know the exact handle, you may still follow or send a private-account request.</p>
        <Button type="button" variant="outline" disabled={busy || !loaded || !/^[a-z0-9_]{3,20}$/.test(hiddenHandle)} onClick={() => void act(hiddenHandle, "follow")}>
          Follow / request exact handle
        </Button>
      </div>}
      <div className="fs-rel-lists">
        <RelationshipList title="Follow requests to review" rows={lists.incoming} personKey="requester" empty="No pending requests." renderAction={(person) => <>
          <Button type="button" disabled={busy || !loaded} onClick={() => void act(person.username, "accept", `Accepted @${person.username}'s request.`)}>Approve</Button>
          <Button type="button" variant="outline" disabled={busy || !loaded} onClick={() => void act(person.username, "reject", `Rejected @${person.username}'s request.`)}>Reject</Button>
        </>} />
        <RelationshipList title="Your following" rows={lists.following} personKey="followed" empty="You are not following any accounts." renderAction={(person) => <Button type="button" variant="outline" disabled={busy || !loaded} onClick={() => void act(person.username, "unfollow", `Unfollowed @${person.username}.`)}>Unfollow</Button>} />
        <RelationshipList title="Requests you sent" rows={lists.outgoing} personKey="target" empty="No pending outgoing requests." renderAction={(person) => <Button type="button" variant="outline" disabled={busy || !loaded} onClick={() => void act(person.username, "unfollow", `Canceled your request to @${person.username}.`)}>Cancel</Button>} />
        <RelationshipList title="Blocked accounts" rows={lists.blocked} personKey="blocked" empty="No blocked accounts." renderAction={(person) => <Button type="button" variant="outline" disabled={busy || !loaded} onClick={() => void act(person.username, "unblock", `Unblocked @${person.username}.`)}>Unblock</Button>} />
        <RelationshipList title="Muted accounts" rows={lists.muted} personKey="muted" empty="No muted accounts." renderAction={(person) => <Button type="button" variant="outline" disabled={busy || !loaded} onClick={() => void act(person.username, "unmute", `Unmuted @${person.username}.`)}>Unmute</Button>} />
      </div>
    </>}
  </section>;
}

function RelationshipList({ title, rows, personKey, empty, renderAction }: {
  title: string; rows: RelationshipEntry[]; personKey: "requester" | "followed" | "target" | "blocked" | "muted"; empty: string;
  renderAction: (person: { username: string; display_name: string }) => ReactNode;
}) {
  return <section className="fs-rel-list" aria-label={title}>
    <h4>{title}</h4>
    {rows.length === 0 ? <p className="muted">{empty}</p> : <ul>{rows.map((row, index) => {
      const person = relationshipPerson(row[personKey]);
      if (!person) return null;
      return <li key={`${person.username}-${row.id ?? index}`}><span><strong>{person.display_name}</strong><small>@{person.username}</small></span><div className="fs-rel-actions">{renderAction(person)}</div></li>;
    })}</ul>}
  </section>;
}
