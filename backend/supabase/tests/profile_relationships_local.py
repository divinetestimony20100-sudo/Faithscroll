#!/usr/bin/env python3
"""Candidate-local integration tests for migration 0007 and its Edge API.

Only synthetic *.invalid Auth identities on a loopback Supabase stack are allowed.
The script deliberately refuses non-loopback URLs and never uses shared credentials.
"""
from __future__ import annotations
import hashlib
import json
import os
import secrets
import subprocess
import sys
import base64
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[3]
BASE = os.environ["API_URL"].rstrip("/")
ANON = os.environ["ANON_KEY"]
SERVICE = os.environ["SERVICE_ROLE_KEY"]
DB_URL = os.environ["DB_URL"]

for label, value in (("API_URL", BASE), ("DB_URL", DB_URL)):
    parsed = urlparse(value)
    if parsed.hostname not in ("127.0.0.1", "localhost", "::1"):
        raise RuntimeError(f"Refusing non-loopback {label}; this suite is local-only")
if not BASE.startswith("http://") or not DB_URL.startswith("postgresql://"):
    raise RuntimeError("Unexpected local endpoint/credential format")
def claims(token: str) -> dict:
    part = token.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
if claims(ANON).get("iss") != "supabase-demo" or claims(ANON).get("role") != "anon":
    raise RuntimeError("Expected the isolated local anon JWT, not a hosted credential")
if claims(SERVICE).get("iss") != "supabase-demo" or claims(SERVICE).get("role") != "service_role":
    raise RuntimeError("Expected the isolated local service-role JWT, not a hosted credential")

psql_candidates = list((ROOT / ".cache/supabase-home/cache/stack/slim-services/postgres").rglob("bin/psql"))
if not psql_candidates:
    raise RuntimeError("Candidate-local psql binary not found")
PSQL = str(psql_candidates[0])
API = BASE + "/functions/v1/api"
RESULTS: list[str] = []
FAILURES: list[str] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    line = ("PASS" if ok else "FAIL") + ": " + name + (f" ({detail})" if detail else "")
    RESULTS.append(line)
    if not ok:
        FAILURES.append(name)


def http(method: str, url: str, *, key: str, token: str | None = None, body=None):
    headers = {"apikey": key}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            raw = res.read()
            return res.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as err:
        raw = err.read()
        try:
            payload = json.loads(raw)
        except Exception:
            payload = raw.decode(errors="replace")
        return err.code, payload


def rest(method: str, route: str, user=None, body=None):
    key = ANON if user else SERVICE
    token = user["token"] if user else SERVICE
    return http(method, BASE + route, key=key, token=token, body=body)


def api(method: str, route: str, user=None, body=None):
    return http(method, API + route, key=ANON, token=user["token"] if user else None, body=body)


def upload_synthetic_object(path: str) -> int:
    url = BASE + "/storage/v1/object/media/" + urllib.parse.quote(path, safe="/")
    request = urllib.request.Request(url, data=b"x", headers={
        "apikey": SERVICE, "Authorization": f"Bearer {SERVICE}", "Content-Type": "image/png",
    }, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            response.read()
            return response.status
    except urllib.error.HTTPError as error:
        error.read()
        return error.code


def sql(query: str) -> str:
    res = subprocess.run([PSQL, "-X", DB_URL, "-v", "ON_ERROR_STOP=1", "-Atqc", query], capture_output=True, text=True)
    if res.returncode:
        raise RuntimeError("candidate-local SQL failed: " + res.stderr[-600:])
    return res.stdout.strip()


def create_user(label: str) -> dict:
    tag = secrets.token_hex(5)
    email = f"fs-privacy-{label}-{tag}@example.invalid"
    password = "Local!Test-" + secrets.token_urlsafe(18)
    status, created = http("POST", BASE + "/auth/v1/signup", key=ANON, body={"email": email, "password": password})
    user = created.get("user") if isinstance(created, dict) else None
    if status not in (200, 201) or not user or not user.get("id"):
        raise RuntimeError(f"local synthetic Auth signup failed ({label}), HTTP {status}")
    status, session = http("POST", BASE + "/auth/v1/token?grant_type=password", key=ANON, body={"email": email, "password": password})
    if status != 200 or not session or not session.get("access_token"):
        raise RuntimeError(f"local synthetic sign-in failed ({label}), HTTP {status}")
    return {"id": str(uuid.UUID(user["id"])), "token": session["access_token"]}


def main() -> int:
    a, b, c, d = create_user("viewer"), create_user("private"), create_user("third"), create_user("oneway")
    invite_hash = hashlib.sha256(("synthetic-privacy-test-" + secrets.token_hex(18)).encode()).hexdigest()
    invite_id = sql("""insert into public.staging_invites(code_hash,kind,label,max_uses,uses,expires_at)
      values ('""" + invite_hash + "'::text,'test','local privacy tests',4,4,now()+interval '1 hour') returning id")
    invite_id = str(uuid.UUID(invite_id))
    sql("insert into public.staging_invite_uses(invite_id,user_id) values " + ",".join(
        f"('{invite_id}','{u['id']}')" for u in (a, b, c, d)))
    handles = {u["id"]: f"local_{label}_{secrets.token_hex(3)}" for u, label in ((a, "viewer"), (b, "private"), (c, "third"), (d, "oneway"))}
    sql("insert into public.profiles(id,username,display_name,account_kind,status,is_18_plus_declared) values " + ",".join(
        f"('{u['id']}','{handles[u['id']]}','Synthetic {label}','test','active',true)"
        for u, label in ((a, "Viewer"), (b, "Private"), (c, "Third"), (d, "One-way"))))
    post_id = sql(f"""insert into public.content_posts(author_id,format,caption,alt_text,audience,status,moderation_status,idempotency_key,published_at)
      values ('{b['id']}','image','synthetic feed record','synthetic image','public','published','approved',gen_random_uuid(),now()) returning id""")
    asset_id = str(uuid.uuid4())
    storage_path = f"staging/{b['id']}/{post_id}/{asset_id}.png"
    sql(f"""insert into public.post_media_assets(id,post_id,owner_id,media_kind,role,display_order,storage_path,
      expected_mime_type,expected_size_bytes,actual_mime_type,actual_size_bytes,signature_verified,status,upload_expires_at)
      values ('{asset_id}','{post_id}','{b['id']}','image','image',0,'{storage_path}','image/png',1,'image/png',1,true,'ready',now()+interval '1 day')""")
    object_status = upload_synthetic_object(storage_path)
    if object_status not in (200, 201):
        raise RuntimeError(f"candidate-local synthetic object upload failed, HTTP {object_status}")
    check("four synthetic Auth identities and invite-backed test profiles created locally", True)

    # An authenticated caller cannot query or mutate server-owned social graph tables or RPCs.
    status, payload = http("GET", BASE + "/rest/v1/follows?select=*", key=ANON, token=a["token"])
    check("authenticated direct follows-table access is denied", status in (401, 403), f"HTTP {status}")
    status, payload = http("POST", BASE + "/rest/v1/rpc/svc_relationship_action", key=ANON, token=a["token"], body={
        "p_actor_id": a["id"], "p_target_id": b["id"], "p_action": "follow"})
    check("authenticated user cannot call service-only relationship RPC", status in (401, 403), f"HTTP {status}")
    status, payload = api("GET", "/v1/me/privacy")
    check("unauthenticated profile privacy API call is rejected", status == 401, f"HTTP {status}")
    for route, key in (("/v1/me/relationships/requests", "requests"), ("/v1/me/relationships/following", "following"),
                       ("/v1/me/relationships/outgoing-requests", "requests"), ("/v1/me/relationships/blocked", "blocked"),
                       ("/v1/me/relationships/muted", "muted")):
        status, _ = api("GET", route)
        check(f"unauthenticated {key} list is rejected", status == 401, f"HTTP {status}")
    status, payload = http("POST", BASE + "/rest/v1/rpc/svc_get_profile_card", key=ANON, token=a["token"], body={
        "p_viewer_id": a["id"], "p_username": handles[b["id"]]})
    check("authenticated user cannot call service-only profile-card RPC", status in (401, 403), f"HTTP {status}")

    # The public test profile card is an allow-list and does not disclose internal or sensitive fields.
    status, card = api("GET", "/v1/profiles/" + handles[a["id"]], a)
    check("active public synthetic profile is visible to authenticated test viewer", status == 200, f"HTTP {status}")
    safe = card.get("profile", {}) if isinstance(card, dict) else {}
    check("profile card exposes only username/display_name/is_private", set(safe) == {"username", "display_name", "is_private"})

    # Private profile: pending requests do not create a follow or reveal the card.
    status, result = api("PATCH", "/v1/me/privacy", b, {"is_private": True})
    check("profile owner can make own account private", status == 200 and result.get("privacy", {}).get("is_private") is True, f"HTTP {status}")
    status, feed = api("GET", "/v1/feeds/home", a)
    check("private profile content is excluded from Home before follow approval", status == 200 and post_id not in {p.get("id") for p in feed.get("posts", [])}, f"HTTP {status}")
    status, outgoing = api("GET", "/v1/me/relationships/outgoing-requests", a)
    check("outgoing request list starts scoped to caller A", status == 200 and outgoing.get("requests") == [], f"HTTP {status}")
    status, incoming = api("GET", "/v1/me/relationships/requests", b)
    check("inbound request list starts scoped to caller B", status == 200 and incoming.get("requests") == [], f"HTTP {status}")
    status, result = api("POST", f"/v1/relationships/{handles[b['id']]}/follow", a, {})
    check("follow of private account creates a pending request", status == 200 and result.get("relationship", {}).get("state") == "requested", f"HTTP {status}")
    status, outgoing = api("GET", "/v1/me/relationships/outgoing-requests", a)
    check("caller A sees only its pending outgoing request to B", status == 200 and len(outgoing.get("requests", [])) == 1 and outgoing["requests"][0].get("target", {}).get("username") == handles[b["id"]], f"HTTP {status}")
    status, unrelated_outgoing = api("GET", "/v1/me/relationships/outgoing-requests", c)
    check("caller C cannot see caller A's outgoing request", status == 200 and unrelated_outgoing.get("requests") == [], f"HTTP {status}")
    status, media = api("GET", f"/v1/content/assets/{asset_id}/url", a)
    check("pending requester cannot obtain a signed URL for private creator media", status == 403 and isinstance(media, dict) and media.get("error", {}).get("code") == "media_access_denied", f"HTTP {status}")
    check("pending request does not create an accepted follow", sql(f"select count(*) from public.follows where follower_id='{a['id']}' and followed_id='{b['id']}'") == "0")
    check("pending requester cannot view private profile", api("GET", "/v1/profiles/" + handles[b["id"]], a)[0] == 404)
    status, requests = api("GET", "/v1/me/relationships/requests", b)
    check("private profile owner sees inbound pending request", status == 200 and len(requests.get("requests", [])) == 1, f"HTTP {status}")
    status, unrelated_incoming = api("GET", "/v1/me/relationships/requests", c)
    check("caller C cannot see caller B's inbound request", status == 200 and unrelated_incoming.get("requests") == [], f"HTTP {status}")
    status, result = api("POST", f"/v1/relationships/{handles[a['id']]}/accept", b, {})
    check("only target account can approve pending request", status == 200 and result.get("relationship", {}).get("state") == "following", f"HTTP {status}")
    status, following = api("GET", "/v1/me/relationships/following", a)
    check("caller A sees accepted follow to B", status == 200 and len(following.get("following", [])) == 1 and following["following"][0].get("followed", {}).get("username") == handles[b["id"]], f"HTTP {status}")
    status, unrelated_following = api("GET", "/v1/me/relationships/following", b)
    check("caller B does not see caller A's following list", status == 200 and unrelated_following.get("following") == [], f"HTTP {status}")
    status, outgoing_after_accept = api("GET", "/v1/me/relationships/outgoing-requests", a)
    check("accepted request is removed from caller A's outgoing pending list", status == 200 and outgoing_after_accept.get("requests") == [], f"HTTP {status}")
    status, card = api("GET", "/v1/profiles/" + handles[b["id"]], a)
    check("approved follower can view private profile card", status == 200 and card.get("profile", {}).get("username") == handles[b["id"]], f"HTTP {status}")
    status, feed = api("GET", "/v1/feeds/home", a)
    check("approved follower can see eligible public post from private creator", status == 200 and post_id in {p.get("id") for p in feed.get("posts", [])}, f"HTTP {status}")
    status, media = api("GET", f"/v1/content/assets/{asset_id}/url", a)
    check("approved follower can obtain an authorized private-creator media URL", status == 200 and bool(media.get("url")), f"HTTP {status}")

    # Following uses accepted outgoing edges; Friends requires mutual accepted edges.
    status, result = api("POST", f"/v1/relationships/{handles[d['id']]}/follow", a, {})
    check("viewer accepts one-way follow to synthetic creator", status == 200 and result.get("relationship", {}).get("state") == "following", f"HTTP {status}")
    status, result = api("PATCH", "/v1/me/privacy", c, {"is_private": True})
    check("pending-only creator is private", status == 200 and result.get("privacy", {}).get("is_private") is True, f"HTTP {status}")
    status, result = api("POST", f"/v1/relationships/{handles[c['id']]}/follow", a, {})
    check("viewer has only a pending request to third account", status == 200 and result.get("relationship", {}).get("state") == "requested", f"HTTP {status}")
    status, result = api("POST", f"/v1/relationships/{handles[a['id']]}/follow", b, {})
    check("private creator follows viewer back, establishing mutual relationship", status == 200 and result.get("relationship", {}).get("state") == "following", f"HTTP {status}")
    b_friends_post = sql(f"""insert into public.content_posts(author_id,format,caption,alt_text,audience,status,moderation_status,idempotency_key,published_at)
      values ('{b['id']}','image','mutual friends-only synthetic post','synthetic','friends','published','approved',gen_random_uuid(),now()-interval '1 minute') returning id""")
    b_only_post = sql(f"""insert into public.content_posts(author_id,format,caption,alt_text,audience,status,moderation_status,idempotency_key,published_at)
      values ('{b['id']}','image','owner-only synthetic post','synthetic','only_me','published','approved',gen_random_uuid(),now()-interval '2 minutes') returning id""")
    c_pending_post = sql(f"""insert into public.content_posts(author_id,format,caption,alt_text,audience,status,moderation_status,idempotency_key,published_at)
      values ('{c['id']}','image','pending-only synthetic post','synthetic','public','published','approved',gen_random_uuid(),now()-interval '3 minutes') returning id""")
    d_oneway_post = sql(f"""insert into public.content_posts(author_id,format,caption,alt_text,audience,status,moderation_status,idempotency_key,published_at)
      values ('{d['id']}','image','one-way synthetic post','synthetic','public','published','approved',gen_random_uuid(),now()-interval '4 minutes') returning id""")
    status, following_feed = api("GET", "/v1/feeds/following", a)
    following_ids = {p.get("id") for p in following_feed.get("posts", [])} if isinstance(following_feed, dict) else set()
    check("Following includes accepted-follow public and mutual friends posts", status == 200 and {post_id, b_friends_post, d_oneway_post}.issubset(following_ids), f"HTTP {status}")
    check("Following excludes pending-only and only_me posts", c_pending_post not in following_ids and b_only_post not in following_ids, f"HTTP {status}")
    media_in_following = [media for post in following_feed.get("posts", []) for media in post.get("media", [])]
    check("Following returns signed media only for its authorized published post", status == 200 and any(item.get("url") for item in media_in_following))
    status, friends_feed = api("GET", "/v1/feeds/friends", a)
    friends_ids = {p.get("id") for p in friends_feed.get("posts", [])} if isinstance(friends_feed, dict) else set()
    check("Friends includes public and friends-audience posts from the mutual account", status == 200 and {post_id, b_friends_post}.issubset(friends_ids), f"HTTP {status}")
    check("Friends excludes one-way, pending-only, and only_me posts", d_oneway_post not in friends_ids and c_pending_post not in friends_ids and b_only_post not in friends_ids, f"HTTP {status}")

    # Third party request is rejected; no follow edge is created.
    status, result = api("POST", f"/v1/relationships/{handles[b['id']]}/follow", c, {})
    check("third-party request to private account remains pending", status == 200 and result.get("relationship", {}).get("state") == "requested", f"HTTP {status}")
    status, result = api("POST", f"/v1/relationships/{handles[c['id']]}/accept", a, {})
    check("non-target account cannot approve another user's request", status == 404 and isinstance(result, dict) and result.get("error", {}).get("code") == "follow_request_not_found", f"HTTP {status}")
    status, result = api("POST", f"/v1/relationships/{handles[c['id']]}/reject", b, {})
    check("target can reject pending request", status == 200 and result.get("relationship", {}).get("state") == "rejected", f"HTTP {status}")
    check("rejected request creates no follow edge", sql(f"select count(*) from public.follows where follower_id='{c['id']}' and followed_id='{b['id']}'") == "0")

    # Blocking revokes both follow directions and pending access; unblocking never restores follows.
    status, result = api("POST", f"/v1/relationships/{handles[b['id']]}/block", a, {})
    check("block succeeds and is actor-scoped", status == 200 and result.get("relationship", {}).get("state") == "blocked", f"HTTP {status}")
    status, blocked = api("GET", "/v1/me/relationships/blocked", a)
    check("caller A sees account B in its own blocked list", status == 200 and len(blocked.get("blocked", [])) == 1 and blocked["blocked"][0].get("blocked", {}).get("username") == handles[b["id"]], f"HTTP {status}")
    status, unrelated_blocked = api("GET", "/v1/me/relationships/blocked", b)
    check("caller B cannot see caller A's blocked list", status == 200 and unrelated_blocked.get("blocked") == [], f"HTTP {status}")
    check("block removes accepted follow edge", sql(f"select count(*) from public.follows where (follower_id='{a['id']}' and followed_id='{b['id']}') or (follower_id='{b['id']}' and followed_id='{a['id']}')") == "0")
    check("block prevents profile visibility in both directions", api("GET", "/v1/profiles/" + handles[b["id"]], a)[0] == 404 and api("GET", "/v1/profiles/" + handles[a["id"]], b)[0] == 404)
    status, feed = api("GET", "/v1/feeds/home", a)
    check("blocked creator content is excluded from Home", status == 200 and post_id not in {p.get("id") for p in feed.get("posts", [])}, f"HTTP {status}")
    status, following_after_block = api("GET", "/v1/feeds/following", a)
    blocked_following_ids = {p.get("id") for p in following_after_block.get("posts", [])} if isinstance(following_after_block, dict) else set()
    check("blocked creator is excluded from Following after accepted edges are revoked", status == 200 and post_id not in blocked_following_ids and b_friends_post not in blocked_following_ids, f"HTTP {status}")
    status, friends_after_block = api("GET", "/v1/feeds/friends", a)
    blocked_friends_ids = {p.get("id") for p in friends_after_block.get("posts", [])} if isinstance(friends_after_block, dict) else set()
    check("blocked creator is excluded from Friends", status == 200 and post_id not in blocked_friends_ids and b_friends_post not in blocked_friends_ids, f"HTTP {status}")
    status, media = api("GET", f"/v1/content/assets/{asset_id}/url", a)
    check("blocked viewer cannot obtain a signed URL for creator media", status == 403 and isinstance(media, dict) and media.get("error", {}).get("code") == "media_access_denied", f"HTTP {status}")
    status, result = api("POST", f"/v1/relationships/{handles[b['id']]}/unblock", a, {})
    check("unblock removes block but does not restore a follow", status == 200 and sql(f"select count(*) from public.follows where follower_id='{a['id']}' and followed_id='{b['id']}'") == "0")
    check("unblock removes caller A's blocked-list entry", api("GET", "/v1/me/relationships/blocked", a)[1].get("blocked") == [])

    # Mute is one-way and never grants access; unmute is idempotent.
    status, result = api("PATCH", "/v1/me/privacy", b, {"is_private": False})
    check("profile owner can return own account to public", status == 200)
    status, result = api("POST", f"/v1/relationships/{handles[b['id']]}/mute", a, {})
    check("mute stores one-way actor-to-target preference", status == 200 and sql(f"select count(*) from public.user_mutes where muter_id='{a['id']}' and muted_id='{b['id']}'") == "1")
    status, muted = api("GET", "/v1/me/relationships/muted", a)
    check("caller A sees account B in its own muted list", status == 200 and len(muted.get("muted", [])) == 1 and muted["muted"][0].get("muted", {}).get("username") == handles[b["id"]], f"HTTP {status}")
    status, unrelated_muted = api("GET", "/v1/me/relationships/muted", b)
    check("caller B cannot see caller A's muted list", status == 200 and unrelated_muted.get("muted") == [], f"HTTP {status}")
    check("mute does not prevent public profile access", api("GET", "/v1/profiles/" + handles[b["id"]], a)[0] == 200)
    status, feed = api("GET", "/v1/feeds/home", a)
    check("muted creator content is excluded from Home", status == 200 and post_id not in {p.get("id") for p in feed.get("posts", [])}, f"HTTP {status}")
    status, media = api("GET", f"/v1/content/assets/{asset_id}/url", a)
    check("muted viewer cannot obtain a signed URL for creator media", status == 403 and isinstance(media, dict) and media.get("error", {}).get("code") == "media_access_denied", f"HTTP {status}")
    status, result = api("POST", f"/v1/relationships/{handles[b['id']]}/unmute", a, {})
    check("unmute removes only actor-scoped mute", status == 200 and sql(f"select count(*) from public.user_mutes where muter_id='{a['id']}' and muted_id='{b['id']}'") == "0")
    check("unmute removes caller A's muted-list entry", api("GET", "/v1/me/relationships/muted", a)[1].get("muted") == [])
    mute_status, result = api("POST", f"/v1/relationships/{handles[d['id']]}/mute", a, {})
    status, following_after_mute = api("GET", "/v1/feeds/following", a)
    muted_following_ids = {p.get("id") for p in following_after_mute.get("posts", [])} if isinstance(following_after_mute, dict) else set()
    check("mute suppresses a followed one-way creator from Following", mute_status == 200 and status == 200 and d_oneway_post not in muted_following_ids, f"HTTP action={mute_status}; feed={status}")
    status, friends_after_mute = api("GET", "/v1/feeds/friends", a)
    muted_friends_ids = {p.get("id") for p in friends_after_mute.get("posts", [])} if isinstance(friends_after_mute, dict) else set()
    check("mute suppresses a one-way creator from Friends as well", status == 200 and d_oneway_post not in muted_friends_ids, f"HTTP {status}")
    api("POST", f"/v1/relationships/{handles[d['id']]}/unmute", a, {})

    # Invalid or overbroad input is rejected without changing privacy state.
    status, _ = api("PATCH", "/v1/me/privacy", b, {"is_private": True, "account_kind": "owner_staff"})
    check("privacy endpoint rejects extra protected fields", status == 400)
    status, _ = api("POST", f"/v1/relationships/{handles[a['id']]}/follow", a, {})
    check("self-follow is rejected", status == 400)
    check("legal hold remains unchanged", sql("select legal_status::text from public.launch_control where id=1") == "hold")

    print("\n".join(RESULTS))
    print(f"SUMMARY: {len(RESULTS)-len(FAILURES)} passed; {len(FAILURES)} failed")
    if FAILURES:
        print("FAILED: " + "; ".join(FAILURES))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
