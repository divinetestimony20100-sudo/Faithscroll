import { describe, expect, it, vi } from "vitest";
import { feedRequestPath } from "../shared/feed_contract";
import { FeedRequestError, getMobileFeedPage } from "../mobile_app/src/lib/feeds";

describe("shared feed routes and Expo request contract", () => {
  it("uses matching endpoint names and URL-encodes the continuation cursor", () => {
    expect(feedRequestPath("home")).toBe("/v1/feeds/home");
    expect(feedRequestPath("following")).toBe("/v1/feeds/following");
    expect(feedRequestPath("friends")).toBe("/v1/feeds/friends");
    expect(feedRequestPath("friends", "abc+/==")).toBe("/v1/feeds/friends?cursor=abc%2B%2F%3D%3D");
  });

  it("sends only the publishable key and the authenticated bearer token to the route", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ posts: [], next_cursor: null }), { status: 200 }));
    const result = await getMobileFeedPage({
      apiBase: "https://candidate.invalid/functions/v1/api",
      publishableKey: "public-test-key",
      accessToken: "synthetic-session-token",
      feed: "following",
      cursor: "safe+cursor",
      fetcher: fetcher as typeof fetch,
    });
    expect(result).toEqual({ posts: [], next_cursor: null });
    expect(fetcher).toHaveBeenCalledWith(
      "https://candidate.invalid/functions/v1/api/v1/feeds/following?cursor=safe%2Bcursor",
      { headers: { apikey: "public-test-key", Authorization: "Bearer synthetic-session-token" } },
    );
  });

  it("returns a typed error for rejected requests without exposing response bodies", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ error: { code: "private_internal_detail", message: "sensitive" } }), { status: 403 }));
    await expect(getMobileFeedPage({
      apiBase: "https://candidate.invalid/functions/v1/api", publishableKey: "public-test-key",
      accessToken: "synthetic-session-token", feed: "friends", fetcher: fetcher as typeof fetch,
    })).rejects.toMatchObject({ name: "FeedRequestError", status: 403, code: "private_internal_detail" });
    try {
      await getMobileFeedPage({
        apiBase: "https://candidate.invalid/functions/v1/api", publishableKey: "public-test-key",
        accessToken: "synthetic-session-token", feed: "friends", fetcher: (async () => new Response("{}", { status: 403 })) as typeof fetch,
      });
    } catch (error) {
      expect((error as Error).message).not.toContain("sensitive");
      expect(error).toBeInstanceOf(FeedRequestError);
    }
  });
});
