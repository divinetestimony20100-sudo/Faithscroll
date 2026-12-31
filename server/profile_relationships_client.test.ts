import { describe, expect, it } from "vitest";
import { ProfileRelationshipsClient, ProfileRelationshipsError } from "../shared/profile_relationships";
import { createMobileProfileClient, MobileProfileApiError } from "../mobile_app/src/lib/profileRelationships";

type Call = { url: string; method: string; headers: Headers; body?: string };
function fakeFetch(payload: unknown | ((index: number) => unknown), status = 200, calls: Call[] = []): typeof fetch {
  return async (input, init) => {
    calls.push({
      url: String(input), method: init?.method ?? "GET", headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    const responsePayload = typeof payload === "function" ? payload(calls.length - 1) : payload;
    return new Response(JSON.stringify(responsePayload), { status, headers: { "Content-Type": "application/json" } });
  };
}

const options = { apiBase: "https://local.invalid/functions/v1/api/", publishableKey: "publishable-test-key", accessToken: "synthetic-session-token" };

describe("profile privacy and relationship client contracts", () => {
  it("sends privacy updates with session authorization and only the allowed setting field", async () => {
    const calls: Call[] = [];
    const client = new ProfileRelationshipsClient({ ...options, fetcher: fakeFetch({ privacy: { is_private: true } }, 200, calls) });
    await expect(client.setPrivacy(true)).resolves.toEqual({ privacy: { is_private: true } });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: "https://local.invalid/functions/v1/api/v1/me/privacy", method: "PATCH", body: '{"is_private":true}' });
    expect(calls[0].headers.get("Authorization")).toBe("Bearer synthetic-session-token");
    expect(calls[0].headers.get("apikey")).toBe("publishable-test-key");
    expect(JSON.parse(calls[0].body!)).not.toHaveProperty("user_id");
  });

  it("encodes usernames and sends only an empty action body, never an actor identity", async () => {
    const calls: Call[] = [];
    const client = new ProfileRelationshipsClient({ ...options, fetcher: fakeFetch({ relationship: { state: "requested" } }, 200, calls) });
    await expect(client.act("faith test", "follow")).resolves.toEqual({ relationship: { state: "requested" } });
    expect(calls[0].url).toBe("https://local.invalid/functions/v1/api/v1/relationships/faith%20test/follow");
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toBe("{}");
    expect(calls[0].headers.get("Authorization")).toBe("Bearer synthetic-session-token");
  });

  it("uses the explicit self-scoped routes for inbound/outbound and reversible block/mute lists", async () => {
    const calls: Call[] = [];
    const client = new ProfileRelationshipsClient({ ...options, fetcher: fakeFetch({ requests: [], following: [], blocked: [], muted: [] }, 200, calls) });
    await client.getIncomingRequests(); await client.getFollowing(); await client.getOutgoingRequests(); await client.getBlocked(); await client.getMuted();
    expect(calls.map((call) => call.url)).toEqual([
      "https://local.invalid/functions/v1/api/v1/me/relationships/requests",
      "https://local.invalid/functions/v1/api/v1/me/relationships/following",
      "https://local.invalid/functions/v1/api/v1/me/relationships/outgoing-requests",
      "https://local.invalid/functions/v1/api/v1/me/relationships/blocked",
      "https://local.invalid/functions/v1/api/v1/me/relationships/muted",
    ]);
    expect(calls.every((call) => call.method === "GET" && call.headers.get("Authorization") === "Bearer synthetic-session-token")).toBe(true);
  });

  it("surfaces unauthorized web API responses rather than treating them as success", async () => {
    const client = new ProfileRelationshipsClient({ ...options, fetcher: fakeFetch({ error: { code: "unauthorized" } }, 401) });
    await expect(client.getPrivacy()).rejects.toMatchObject<Partial<ProfileRelationshipsError>>({ status: 401, code: "unauthorized" });
  });

  it("keeps the Expo client on the same auth headers, self routes, and response-only state contract", async () => {
    const calls: Call[] = [];
    const client = createMobileProfileClient({ ...options, fetcher: fakeFetch((index) => index < 2 ? { privacy: { is_private: index === 1 } } : { relationship: { state: "blocked" } }, 200, calls) });
    await expect(client.getPrivacy()).resolves.toEqual({ privacy: { is_private: false } });
    await client.setPrivacy(true);
    await expect(client.act("sample_user", "block")).resolves.toEqual({ relationship: { state: "blocked" } });
    expect(calls.map((call) => call.url)).toEqual([
      "https://local.invalid/functions/v1/api/v1/me/privacy",
      "https://local.invalid/functions/v1/api/v1/me/privacy",
      "https://local.invalid/functions/v1/api/v1/relationships/sample_user/block",
    ]);
    expect(calls[0].headers.get("Authorization")).toBe("Bearer synthetic-session-token");
    expect(calls[1].body).toBe('{"is_private":true}');
    expect(calls[2].body).toBe("{}");
    expect(calls[2].headers.get("apikey")).toBe("publishable-test-key");
  });

  it("surfaces Expo-side authorization failures as failures", async () => {
    const client = createMobileProfileClient({ ...options, fetcher: fakeFetch({ error: { code: "profile_not_found" } }, 404) });
    await expect(client.getProfile("private_user")).rejects.toMatchObject<Partial<MobileProfileApiError>>({ status: 404, code: "profile_not_found" });
  });
});
