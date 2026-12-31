import { describe, expect, it } from "vitest";
import { storyPlaybackSource, type StorySlide, type StorySlideType } from "../mobile_app/src/lib/stories";

function slide(type: StorySlideType, status: string, url?: string): StorySlide {
  return {
    id: `synthetic-${type}`,
    type,
    stickers: [],
    asset: { id: `synthetic-asset-${type}`, status, url },
  };
}

describe("Expo Stories signed-media playback contract", () => {
  it.each([
    ["image", "https://storage.invalid/signed/story-image"],
    ["video", "https://storage.invalid/signed/story-video"],
    ["audio", "https://storage.invalid/signed/story-audio"],
  ] as const)("preserves the server-signed %s URL for the native renderer", (kind, uri) => {
    expect(storyPlaybackSource(slide(kind, "ready", uri))).toEqual({ kind, uri });
  });

  it("fails closed for text, pending assets, missing assets, and absent signed URLs", () => {
    expect(storyPlaybackSource({ id: "text", type: "text", stickers: [] })).toBeNull();
    expect(storyPlaybackSource(slide("video", "pending", "https://storage.invalid/pending"))).toBeNull();
    expect(storyPlaybackSource(slide("audio", "ready"))).toBeNull();
    expect(storyPlaybackSource({ id: "image", type: "image", stickers: [], asset: null })).toBeNull();
  });
});
