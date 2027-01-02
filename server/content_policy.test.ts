import { describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { readFileSync } from "node:fs";
import {
  canViewPublishedPost,
  checkFileSignature,
  isHomeFeedCandidate,
  parseDraftInput,
  validateMediaDescriptor,
  validateMediaSet,
} from "../backend/supabase/functions/api/content_policy";

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < 8 + data.length; i++) {
    crc ^= out[i];
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0, false);
  return out;
}

function validPng1x1(): Uint8Array {
  const signature = Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  const ihdr = Uint8Array.from([0,0,0,1,0,0,0,1,8,6,0,0,0]);
  const chunks = [makeChunk("IHDR", ihdr), makeChunk("IDAT", new Uint8Array(deflateSync(Uint8Array.from([0,0,0,0,0])))), makeChunk("IEND", new Uint8Array())];
  const file = new Uint8Array(signature.length + chunks.reduce((sum, part) => sum + part.length, 0));
  file.set(signature);
  let offset = signature.length;
  for (const chunk of chunks) { file.set(chunk, offset); offset += chunk.length; }
  return file;
}
const png1x1 = validPng1x1();
const testPost = {
  post_status: "published", audience: "public" as const, moderation_status: "approved",
  author_id: "author-1", author_kind: "test", author_status: "active",
};

describe("content policy", () => {
  it("accepts only a bounded, known format and required accessible metadata", () => {
    expect(parseDraftInput({ format: "audio", title: "Sermon test", caption: "synthetic", audience: "public" }))
      .toMatchObject({ format: "audio", title: "Sermon test" });
    expect(parseDraftInput({ format: "image", caption: "test", alt_text: "Test image", audience: "public" })).not.toBeNull();
    expect(parseDraftInput({ format: "image", caption: "test", audience: "public" })).toBeNull();
    expect(parseDraftInput({ format: "video", caption: "x".repeat(5001), audience: "public" })).toBeNull();
    expect(parseDraftInput({ format: "unknown", caption: "test", audience: "public" })).toBeNull();
  });

  it("rejects mismatched, unsupported or oversized upload declarations", () => {
    expect(validateMediaDescriptor("image", "image", "image/png", 1024)).toBeNull();
    expect(validateMediaDescriptor("video", "poster", "image/png", 1024)).toBeNull();
    expect(validateMediaDescriptor("audio", "artwork", "image/webp", 1024)).toBeNull();
    expect(validateMediaDescriptor("video", "primary", "image/png", 1024)).toBe("media_type_not_allowed");
    expect(validateMediaDescriptor("audio", "primary", "audio/mpeg", 50 * 1024 * 1024 + 1)).toBe("media_size_invalid");
    expect(validateMediaDescriptor("carousel", "primary", "image/png", 1024)).toBe("media_role_invalid");
  });

  it("requires exactly one image or audio/video primary and complete ready media before submit", () => {
    expect(validateMediaSet("image", [{ role: "image", media_kind: "image", status: "ready" }])).toBeNull();
    expect(validateMediaSet("image", [])).toBe("media_set_invalid");
    expect(validateMediaSet("carousel", [{ role: "image", media_kind: "image", status: "ready" }])).toBe("media_set_invalid");
    expect(validateMediaSet("carousel", [
      { role: "image", media_kind: "image", status: "ready" },
      { role: "image", media_kind: "image", status: "ready" },
    ])).toBeNull();
    expect(validateMediaSet("video", [{ role: "primary", media_kind: "video", status: "processing" }])).toBe("media_processing");
    expect(validateMediaSet("audio", [{ role: "primary", media_kind: "audio", status: "ready" }])).toBeNull();
  });

  it("checks real signatures and image dimensions rather than trusting MIME declarations", () => {
    expect(checkFileSignature(png1x1, "image/png")).toEqual({ ok: true, width: 1, height: 1 });
    expect(checkFileSignature(png1x1.slice(0, 24), "image/png")).toEqual({ ok: false, code: "file_signature_invalid" });
    const corruptPng = png1x1.slice();
    corruptPng[corruptPng.length - 5] ^= 0xff;
    expect(checkFileSignature(corruptPng, "image/png")).toEqual({ ok: false, code: "file_signature_invalid" });
    expect(checkFileSignature(Uint8Array.from([1,2,3,4]), "image/png")).toEqual({ ok: false, code: "file_signature_invalid" });
    expect(checkFileSignature(Uint8Array.from([0x47,0x49,0x46,0x38,0x39,0x61,1,0,1,0]), "image/gif")).toEqual({ ok: false, code: "file_signature_invalid" });
    const mp4Header = Uint8Array.from([0,0,0,24,0x66,0x74,0x79,0x70,0x69,0x73,0x6f,0x6d]);
    expect(checkFileSignature(mp4Header, "video/mp4")).toEqual({ ok: false, code: "file_signature_invalid" });
    expect(checkFileSignature(mp4Header, "video/webm")).toEqual({ ok: false, code: "file_signature_invalid" });
  });

  it("validates complete JPEG, GIF, and WebP fixture containers and rejects malformed or truncated files", () => {
    const fixtures = [
      ["valid-2x2.jpg", "image/jpeg"],
      ["valid-2x2.gif", "image/gif"],
      ["valid-2x2.webp", "image/webp"],
    ] as const;
    for (const [filename, mimeType] of fixtures) {
      const bytes = new Uint8Array(readFileSync(new URL(`./fixtures/image-validation/${filename}`, import.meta.url)));
      expect(checkFileSignature(bytes, mimeType), filename).toMatchObject({ ok: true, width: 2, height: 2 });
      expect(checkFileSignature(bytes.slice(0, -1), mimeType), `${filename} truncated`).toMatchObject({ ok: false, code: "file_signature_invalid" });
      expect(checkFileSignature(Uint8Array.from([0,1,2,3]), mimeType), `${filename} malformed`).toMatchObject({ ok: false, code: "file_signature_invalid" });
    }
  });

  it("limits Home feed candidates to published public approved posts from active test authors", () => {
    expect(isHomeFeedCandidate(testPost)).toBe(true);
    expect(isHomeFeedCandidate({ ...testPost, audience: "friends" })).toBe(false);
    expect(isHomeFeedCandidate({ ...testPost, moderation_status: "pending" })).toBe(false);
    expect(isHomeFeedCandidate({ ...testPost, author_kind: "member" })).toBe(false);
    expect(isHomeFeedCandidate({ ...testPost, author_status: "suspended" })).toBe(false);
  });

  it("fails closed for non-test viewers and only lets an author read their own non-removed draft", () => {
    expect(canViewPublishedPost(testPost, "viewer-1", "test", "active")).toBe(true);
    expect(canViewPublishedPost(testPost, "viewer-1", "member", "active")).toBe(false);
    expect(canViewPublishedPost({ ...testPost, audience: "friends" }, "viewer-1", "test", "active")).toBe(false);
    expect(canViewPublishedPost({ ...testPost, post_status: "draft" }, "author-1", "test", "active")).toBe(true);
    expect(canViewPublishedPost({ ...testPost, post_status: "removed" }, "author-1", "test", "active")).toBe(false);
  });

  it("normalizes explicit draft topics and rejects invalid topic arrays", () => {
    const base = { format: "video", caption: "synthetic", audience: "public" };
    expect(parseDraftInput({ ...base, topics: ["  Ｂｉｂｌｅ   Study ", "bible study", "Prayer_101"] }))
      .toMatchObject({ topics: ["bible study", "prayer_101"] });
    expect(parseDraftInput({ ...base, topics: Array.from({ length: 11 }, (_, index) => `topic ${index}`) })).toBeNull();
    expect(parseDraftInput({ ...base, topics: ["x"] })).toBeNull();
    expect(parseDraftInput({ ...base, topics: ["x".repeat(41)] })).toBeNull();
    expect(parseDraftInput({ ...base, topics: ["faith & hope"] })).toBeNull();
    expect(parseDraftInput({ ...base, topics: [42] })).toBeNull();
    expect(parseDraftInput({ ...base, topics: "faith" })).toBeNull();
    expect(parseDraftInput(base)).toMatchObject({ topics: [] });
  });
});
