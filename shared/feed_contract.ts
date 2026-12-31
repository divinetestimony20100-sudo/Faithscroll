export type FeedKind = "home" | "following" | "friends";

const FEED_ENDPOINTS: Record<FeedKind, string> = {
  home: "/v1/feeds/home",
  following: "/v1/feeds/following",
  friends: "/v1/feeds/friends",
};

export function feedRequestPath(feed: FeedKind, cursor: string | null = null): string {
  const endpoint = FEED_ENDPOINTS[feed];
  return cursor ? `${endpoint}?cursor=${encodeURIComponent(cursor)}` : endpoint;
}
