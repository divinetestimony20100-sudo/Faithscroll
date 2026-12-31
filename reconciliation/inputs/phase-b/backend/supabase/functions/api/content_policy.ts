export const CONTENT_FORMATS = ["video", "image", "carousel", "audio"] as const;
export type ContentFormat = (typeof CONTENT_FORMATS)[number];
export type Audience = "public" | "friends" | "only_me";
export type MediaRole = "primary" | "image" | "artwork" | "poster";

export const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
export const MAX_CAROUSEL_IMAGES = 10;
export const SIGNED_READ_SECONDS = 300;
export const SIGNED_UPLOAD_SECONDS = 2 * 60 * 60;

const MIME_BY_FORMAT: Record<ContentFormat, readonly string[]> = {
  video: ["video/mp4", "video/quicktime", "video/webm"],
  image: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  carousel: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  audio: ["audio/mpeg", "audio/mp4", "audio/aac", "audio/wav"],
};

export type DraftInput = {
  format: ContentFormat;
  caption: string;
  audience: Audience;
  title: string | null;
  altText: string | null;
};

export function parseDraftInput(value: unknown): DraftInput | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (!CONTENT_FORMATS.includes(body.format as ContentFormat)) return null;
  if (!(body.audience === "public" || body.audience === "friends" || body.audience === "only_me")) return null;
  if (typeof body.caption !== "string" || body.caption.length > 5000) return null;
  const title = body.title == null ? null : typeof body.title === "string" ? body.title.trim() : undefined;
  const altText = body.alt_text == null ? null : typeof body.alt_text === "string" ? body.alt_text.trim() : undefined;
  if (title === undefined || altText === undefined || (title?.length ?? 0) > 160 || (altText?.length ?? 0) > 500) return null;
  if (body.format === "audio" && !title) return null;
  if ((body.format === "image" || body.format === "carousel") && !altText) return null;
  return { format: body.format as ContentFormat, caption: body.caption.trim(), audience: body.audience, title, altText };
}

export function validateMediaDescriptor(format: ContentFormat, role: MediaRole, mimeType: unknown, sizeBytes: unknown): string | null {
  const imageCompanion = (format === "video" && role === "poster") || (format === "audio" && role === "artwork");
  const allowedMimeTypes = imageCompanion ? MIME_BY_FORMAT.image : MIME_BY_FORMAT[format];
  if (typeof mimeType !== "string" || !allowedMimeTypes.includes(mimeType)) return "media_type_not_allowed";
  if (!Number.isSafeInteger(sizeBytes) || (sizeBytes as number) < 1 || (sizeBytes as number) > MAX_MEDIA_BYTES) return "media_size_invalid";
  if (format === "image" && role !== "image") return "media_role_invalid";
  if (format === "carousel" && role !== "image") return "media_role_invalid";
  if (format === "video" && role !== "primary" && role !== "poster") return "media_role_invalid";
  if (format === "audio" && role !== "primary" && role !== "artwork") return "media_role_invalid";
  if ((role === "poster" || role === "artwork") && !String(mimeType).startsWith("image/")) return "media_role_invalid";
  return null;
}

export function validateMediaSet(format: ContentFormat, assets: Array<{ role: string; media_kind: string; status: string }>): string | null {
  const primary = assets.filter((asset) => asset.role === "primary" || asset.role === "image");
  const extras = assets.filter((asset) => asset.role === "poster" || asset.role === "artwork");
  if (format === "image" && (primary.length !== 1 || primary[0]?.media_kind !== "image" || extras.length > 0)) return "media_set_invalid";
  if (format === "carousel" && (primary.length < 2 || primary.length > MAX_CAROUSEL_IMAGES || primary.some((asset) => asset.media_kind !== "image") || extras.length > 0)) return "media_set_invalid";
  if (format === "video" && (primary.length !== 1 || primary[0]?.role !== "primary" || primary[0]?.media_kind !== "video" || extras.length > 1)) return "media_set_invalid";
  if (format === "audio" && (primary.length !== 1 || primary[0]?.role !== "primary" || primary[0]?.media_kind !== "audio" || extras.length > 1)) return "media_set_invalid";
  if (assets.some((asset) => asset.status !== "ready")) return "media_processing";
  return null;
}

export type VisibilityCandidate = {
  post_status: string;
  audience: Audience;
  moderation_status: string;
  author_id: string;
  author_kind: string;
  author_status: string;
};

export function canViewPublishedPost(post: VisibilityCandidate, viewerId: string, viewerKind: string, viewerStatus: string): boolean {
  if (viewerKind !== "test" || viewerStatus !== "active") return false;
  if (post.author_kind !== "test" || post.author_status !== "active") return false;
  if (post.author_id === viewerId) return post.post_status !== "removed";
  return post.post_status === "published" && post.audience === "public" && post.moderation_status === "approved";
}

export function isHomeFeedCandidate(post: VisibilityCandidate): boolean {
  return post.post_status === "published" && post.audience === "public" && post.moderation_status === "approved"
    && post.author_kind === "test" && post.author_status === "active";
}

export type SignatureCheck = { ok: true; width?: number; height?: number } | { ok: false; code: string };

function starts(bytes: Uint8Array, expected: number[], offset = 0): boolean {
  return expected.every((value, index) => bytes[offset + index] === value);
}
function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.slice(offset, offset + length));
}
function dimensionsValid(width: number, height: number): boolean {
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
    && width <= 16_384 && height <= 16_384 && width * height <= 100_000_000;
}
function imageResult(width: number, height: number): SignatureCheck {
  return dimensionsValid(width, height) ? { ok: true, width, height } : { ok: false, code: "image_dimensions_invalid" };
}

const CRC32_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let value = n;
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  CRC32_TABLE[n] = value >>> 0;
}

function pngDimensions(bytes: Uint8Array): [number, number] | null {
  if (!starts(bytes, [0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0, height = 0, sawHeader = false, sawData = false;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const typeOffset = offset + 4;
    const dataOffset = offset + 8;
    const crcOffset = dataOffset + length;
    if (crcOffset + 4 > bytes.length) return null;
    const type = ascii(bytes, typeOffset, 4);
    if (!/^[A-Za-z]{4}$/.test(type)) return null;
    if (!sawHeader) {
      if (type !== "IHDR" || length !== 13) return null;
      width = view.getUint32(dataOffset, false);
      height = view.getUint32(dataOffset + 4, false);
      const bitDepth = bytes[dataOffset + 8], colorType = bytes[dataOffset + 9];
      if (![1,2,4,8,16].includes(bitDepth) || ![0,2,3,4,6].includes(colorType)
        || bytes[dataOffset + 10] !== 0 || bytes[dataOffset + 11] !== 0 || bytes[dataOffset + 12] > 1) return null;
      sawHeader = true;
    } else if (type === "IHDR") return null;
    if (type === "IDAT") sawData = true;
    const crc = crc32Range(bytes, typeOffset, crcOffset);
    if (view.getUint32(crcOffset, false) !== crc) return null;
    offset = crcOffset + 4;
    if (type === "IEND") return length === 0 && sawData && offset === bytes.length ? [width, height] : null;
  }
  return null;
}

function crc32Range(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function jpegDimensions(bytes: Uint8Array): [number, number] | null {
  if (!starts(bytes, [0xff, 0xd8, 0xff]) || bytes.length < 12 || !starts(bytes, [0xff, 0xd9], bytes.length - 2)) return null;
  let offset = 2;
  let dimensions: [number, number] | null = null;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) { offset++; continue; }
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 1 >= bytes.length) break;
    const length = (bytes[offset] << 8) | bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) break;
    if (marker === 0xda) return dimensions;
    if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) {
      dimensions = [(bytes[offset + 5] << 8) | bytes[offset + 6], (bytes[offset + 3] << 8) | bytes[offset + 4]];
    }
    offset += length;
  }
  return null;
}

function webpDimensions(bytes: Uint8Array): [number, number] | null {
  if (bytes.length < 30 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 4) !== "WEBP") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== bytes.length - 8) return null;
  let offset = 12, hasImageChunk = false;
  while (offset + 8 <= bytes.length) {
    const chunkType = ascii(bytes, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const paddedSize = chunkSize + (chunkSize & 1);
    if (offset + 8 + paddedSize > bytes.length) return null;
    if (chunkType === "VP8 " || chunkType === "VP8L" || chunkType === "ANMF") hasImageChunk = true;
    offset += 8 + paddedSize;
  }
  if (offset !== bytes.length || !hasImageChunk) return null;
  const chunk = ascii(bytes, 12, 4);
  if (chunk === "VP8X") {
    const width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16);
    const height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16);
    return [width, height];
  }
  if (chunk === "VP8 " && starts(bytes, [0x9d, 0x01, 0x2a], 23)) {
    return [((bytes[26] | (bytes[27] << 8)) & 0x3fff), ((bytes[28] | (bytes[29] << 8)) & 0x3fff)];
  }
  if (chunk === "VP8L" && bytes[20] === 0x2f) {
    const b1 = bytes[21], b2 = bytes[22], b3 = bytes[23], b4 = bytes[24];
    return [1 + (((b2 & 0x3f) << 8) | b1), 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6))];
  }
  return null;
}

function gifDimensions(bytes: Uint8Array): [number, number] | null {
  const header = ascii(bytes, 0, 6);
  if ((header !== "GIF87a" && header !== "GIF89a") || bytes.length < 14) return null;
  const width = bytes[6] | (bytes[7] << 8), height = bytes[8] | (bytes[9] << 8);
  const packed = bytes[10];
  let offset = 13;
  if (packed & 0x80) offset += 3 * (1 << ((packed & 7) + 1));
  if (offset > bytes.length) return null;
  let sawImage = false;
  const skipSubBlocks = (): boolean => {
    while (offset < bytes.length) {
      const length = bytes[offset++];
      if (length === 0) return true;
      if (offset + length > bytes.length) return false;
      offset += length;
    }
    return false;
  };
  while (offset < bytes.length) {
    const marker = bytes[offset++];
    if (marker === 0x3b) return sawImage && offset === bytes.length ? [width, height] : null;
    if (marker === 0x21) {
      if (offset >= bytes.length) return null;
      offset++;
      if (!skipSubBlocks()) return null;
      continue;
    }
    if (marker !== 0x2c || offset + 9 > bytes.length) return null;
    const imagePacked = bytes[offset + 8];
    offset += 9;
    if (imagePacked & 0x80) offset += 3 * (1 << ((imagePacked & 7) + 1));
    if (offset >= bytes.length) return null;
    offset++;
    if (!skipSubBlocks()) return null;
    sawImage = true;
  }
  return null;
}

export function checkFileSignature(bytes: Uint8Array, mimeType: string): SignatureCheck {
  if (mimeType === "image/png") {
    const dimensions = pngDimensions(bytes);
    return dimensions ? imageResult(dimensions[0], dimensions[1]) : { ok: false, code: "file_signature_invalid" };
  }
  if (mimeType === "image/jpeg") {
    const dimensions = jpegDimensions(bytes);
    return dimensions ? imageResult(dimensions[0], dimensions[1]) : { ok: false, code: "file_signature_invalid" };
  }
  if (mimeType === "image/gif") {
    const dimensions = gifDimensions(bytes);
    return dimensions ? imageResult(dimensions[0], dimensions[1]) : { ok: false, code: "file_signature_invalid" };
  }
  if (mimeType === "image/webp") {
    const dimensions = webpDimensions(bytes);
    return dimensions ? imageResult(dimensions[0], dimensions[1]) : { ok: false, code: "file_signature_invalid" };
  }
  if (mimeType === "video/mp4" || mimeType === "audio/mp4") {
    return bytes.length >= 12 && ascii(bytes, 4, 4) === "ftyp" ? { ok: true } : { ok: false, code: "file_signature_invalid" };
  }
  if (mimeType === "video/quicktime") {
    return bytes.length >= 12 && ascii(bytes, 4, 4) === "ftyp" && ascii(bytes, 8, 4) === "qt  " ? { ok: true } : { ok: false, code: "file_signature_invalid" };
  }
  if (mimeType === "video/webm") {
    return starts(bytes, [0x1a,0x45,0xdf,0xa3]) ? { ok: true } : { ok: false, code: "file_signature_invalid" };
  }
  if (mimeType === "audio/wav") {
    return bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WAVE" ? { ok: true } : { ok: false, code: "file_signature_invalid" };
  }
  if (mimeType === "audio/aac") {
    return bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0 ? { ok: true } : { ok: false, code: "file_signature_invalid" };
  }
  if (mimeType === "audio/mpeg") {
    const id3 = ascii(bytes, 0, 3) === "ID3";
    const frameSync = bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
    return id3 || frameSync ? { ok: true } : { ok: false, code: "file_signature_invalid" };
  }
  return { ok: false, code: "media_type_not_allowed" };
}
