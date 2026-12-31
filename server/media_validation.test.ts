import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { checkFileSignature } from "../backend/supabase/functions/api/content_policy";

const fixtures = [
  { file: "short-h264.mp4", mime: "video/mp4", duration: 1.75, video: true },
  { file: "long-h264-90s.mp4", mime: "video/mp4", duration: 90, video: true },
  { file: "synthetic-vp8.webm", mime: "video/webm", duration: 2, video: true },
  { file: "synthetic-tone.wav", mime: "audio/wav", duration: 2 },
  { file: "synthetic-tone.mp3", mime: "audio/mpeg", duration: 2.04 },
  { file: "synthetic-tone.aac", mime: "audio/aac", duration: 2.02 },
  { file: "synthetic-tone.m4a", mime: "audio/mp4", duration: 2 },
] as const;

function bytesFor(filename: string) {
  return new Uint8Array(readFileSync(new URL(`./fixtures/multimedia/${filename}`, import.meta.url)));
}

describe("complete multimedia container validation", () => {
  it("validates actual complete synthetic video and audio containers and derives duration from uploaded bytes", () => {
    for (const fixture of fixtures) {
      const result = checkFileSignature(bytesFor(fixture.file), fixture.mime);
      expect(result, fixture.file).toMatchObject({ ok: true });
      if (!result.ok) continue;
      expect(result.durationSeconds, fixture.file).toBeCloseTo(fixture.duration, 1);
      if ("video" in fixture) expect(result).toMatchObject({ width: 96, height: 64 });
    }
  });

  it("rejects malformed and final-byte-truncated containers for every supported video/audio MIME", () => {
    for (const fixture of fixtures) {
      const valid = bytesFor(fixture.file);
      expect(checkFileSignature(Uint8Array.from([0x01, 0x02, 0x03, 0x04]), fixture.mime), `${fixture.file} malformed`)
        .toMatchObject({ ok: false });
      expect(checkFileSignature(valid.slice(0, -1), fixture.mime), `${fixture.file} truncated`)
        .toMatchObject({ ok: false });
    }
  });

  it("rejects fake MP4/WebM prefixes without complete boxes, tracks, dimensions and duration", () => {
    const fakeMp4 = Uint8Array.from([0,0,0,24,0x66,0x74,0x79,0x70,0x69,0x73,0x6f,0x6d,0,0,0,0,0x69,0x73,0x6f,0x6d]);
    const fakeWebm = Uint8Array.from([0x1a,0x45,0xdf,0xa3]);
    expect(checkFileSignature(fakeMp4, "video/mp4")).toMatchObject({ ok: false });
    expect(checkFileSignature(fakeWebm, "video/webm")).toMatchObject({ ok: false });
  });
});
