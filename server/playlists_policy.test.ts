import { describe, expect, it } from "vitest";
import { normalizeVisiblePlaylistItems, playlistPrivacyAllows, postAudienceAllows } from "../backend/supabase/functions/api/playlists_api.ts";

const viewer = "viewer-test";
const owner = "owner-test";

describe("visible playlist item ordering", () => {
  it("does not expose hidden position gaps while preserving owner positions", () => {
    const visible = [{ id: "first", position: 0 }, { id: "third", position: 4 }];
    expect(normalizeVisiblePlaylistItems(visible, false)).toEqual([
      { id: "first", position: 0 }, { id: "third", position: 1 },
    ]);
    expect(normalizeVisiblePlaylistItems(visible, true)).toEqual(visible);
  });
});

describe("playlist privacy policy", () => {
  it("allows an owner to read their own playlist at every privacy setting", () => {
    for (const privacy of ["public", "friends", "only_me"] as const) {
      expect(playlistPrivacyAllows(privacy, owner, owner, true, false)).toBe(true);
    }
  });

  it("requires profile visibility before a public playlist is visible", () => {
    expect(playlistPrivacyAllows("public", viewer, owner, false, true)).toBe(false);
    expect(playlistPrivacyAllows("public", viewer, owner, true, false)).toBe(true);
  });

  it("requires mutual follows for friends playlists and denies only_me to others", () => {
    expect(playlistPrivacyAllows("friends", viewer, owner, true, false)).toBe(false);
    expect(playlistPrivacyAllows("friends", viewer, owner, true, true)).toBe(true);
    expect(playlistPrivacyAllows("only_me", viewer, owner, true, true)).toBe(false);
  });
});

describe("playlist item post audience policy", () => {
  it("applies profile visibility to every audience and preserves owner access", () => {
    expect(postAudienceAllows("public", viewer, owner, false, true)).toBe(false);
    expect(postAudienceAllows("only_me", owner, owner, false, false)).toBe(true);
    expect(postAudienceAllows("only_me", owner, owner, true, false)).toBe(true);
  });

  it("requires mutual follows for friends-only posts and never grants only_me to another viewer", () => {
    expect(postAudienceAllows("friends", viewer, owner, true, false)).toBe(false);
    expect(postAudienceAllows("friends", viewer, owner, true, true)).toBe(true);
    expect(postAudienceAllows("only_me", viewer, owner, true, true)).toBe(false);
  });
});
