export type CompleteMediaResult =
  | { ok: true; width?: number; height?: number; durationSeconds: number; container: "mp4" | "quicktime" | "webm" | "wav" | "mp3" | "aac" }
  | { ok: false; code: "file_signature_invalid" | "media_duration_invalid" | "media_tracks_invalid" };

type Box = { type: string; start: number; dataStart: number; end: number };
const text = (bytes: Uint8Array, start: number, length: number) => String.fromCharCode(...bytes.subarray(start, start + length));
const invalid = (): CompleteMediaResult => ({ ok: false, code: "file_signature_invalid" });

function mp4Boxes(bytes: Uint8Array, start: number, end: number): Box[] | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxes: Box[] = [];
  let offset = start;
  while (offset < end) {
    if (end - offset < 8) return null;
    let size = view.getUint32(offset, false);
    const type = text(bytes, offset + 4, 4);
    let header = 8;
    if (size === 1) {
      if (end - offset < 16) return null;
      const large = view.getBigUint64(offset + 8, false);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      size = Number(large);
      header = 16;
    } else if (size === 0) size = end - offset;
    if (size < header || size > end - offset) return null;
    const boxEnd = offset + size;
    boxes.push({ type, start: offset, dataStart: offset + header, end: boxEnd });
    offset = boxEnd;
    if (size === 0) break;
  }
  return offset === end ? boxes : null;
}
function findBox(bytes: Uint8Array, box: Box, name: string): Box | null {
  const children = mp4Boxes(bytes, box.dataStart, box.end);
  return children?.find((child) => child.type === name) ?? null;
}
function mp4Duration(bytes: Uint8Array, box: Box): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = bytes[box.dataStart];
  if (version === 0) {
    if (box.end - box.dataStart < 20) return null;
    const scale = view.getUint32(box.dataStart + 12, false);
    const duration = view.getUint32(box.dataStart + 16, false);
    return scale > 0 && duration > 0 && duration !== 0xffffffff ? duration / scale : null;
  }
  if (version === 1) {
    if (box.end - box.dataStart < 32) return null;
    const scale = view.getUint32(box.dataStart + 20, false);
    const duration = view.getBigUint64(box.dataStart + 24, false);
    return scale > 0 && duration > 0n && duration !== 0xffffffffffffffffn ? Number(duration) / scale : null;
  }
  return null;
}
function mp4Handler(bytes: Uint8Array, mdia: Box): string | null {
  const hdlr = findBox(bytes, mdia, "hdlr");
  if (!hdlr || hdlr.end - hdlr.dataStart < 12) return null;
  return text(bytes, hdlr.dataStart + 8, 4);
}
function mp4SampleEntries(bytes: Uint8Array, trak: Box): string[] | null {
  const mdia = findBox(bytes, trak, "mdia");
  const minf = mdia && findBox(bytes, mdia, "minf");
  const stbl = minf && findBox(bytes, minf, "stbl");
  const stsd = stbl && findBox(bytes, stbl, "stsd");
  if (!stsd || stsd.end - stsd.dataStart < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(stsd.dataStart + 4, false);
  if (count < 1 || count > 64) return null;
  const entries = mp4Boxes(bytes, stsd.dataStart + 8, stsd.end);
  return entries && entries.length === count ? entries.map((entry) => entry.type) : null;
}
function mp4TrackDuration(bytes: Uint8Array, trak: Box): number | null {
  const mdia = findBox(bytes, trak, "mdia");
  const mdhd = mdia && findBox(bytes, mdia, "mdhd");
  return mdhd ? mp4Duration(bytes, mdhd) : null;
}
function mp4TrackDimensions(bytes: Uint8Array, trak: Box): [number, number] | null {
  const tkhd = findBox(bytes, trak, "tkhd");
  if (!tkhd || tkhd.end - tkhd.dataStart < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(tkhd.end - 8, false) / 65_536;
  const height = view.getUint32(tkhd.end - 4, false) / 65_536;
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && width <= 16_384 && height <= 16_384 && width * height <= 100_000_000
    ? [width, height] : null;
}
function validDuration(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 31_536_000;
}
function validateMp4(bytes: Uint8Array, mimeType: "video/mp4" | "video/quicktime" | "audio/mp4"): CompleteMediaResult {
  if (bytes.length < 32) return invalid();
  const top = mp4Boxes(bytes, 0, bytes.length);
  if (!top || top[0]?.type !== "ftyp") return invalid();
  const ftyp = top[0];
  if (ftyp.end - ftyp.dataStart < 8 || (ftyp.end - ftyp.dataStart - 8) % 4 !== 0) return invalid();
  const brands = [text(bytes, ftyp.dataStart, 4)];
  for (let offset = ftyp.dataStart + 8; offset + 4 <= ftyp.end; offset += 4) brands.push(text(bytes, offset, 4));
  if (mimeType === "video/quicktime" && !brands.includes("qt  ")) return invalid();
  const moov = top.find((box) => box.type === "moov");
  const mdat = top.find((box) => box.type === "mdat");
  if (!moov || !mdat || mdat.end - mdat.dataStart < 1) return invalid();
  const moovChildren = mp4Boxes(bytes, moov.dataStart, moov.end);
  if (!moovChildren) return invalid();
  const mvhd = moovChildren.find((box) => box.type === "mvhd");
  const movieDuration = mvhd ? mp4Duration(bytes, mvhd) : null;
  const tracks = moovChildren.filter((box) => box.type === "trak");
  if (!tracks.length || tracks.length > 64) return invalid();
  let video: { duration: number; width: number; height: number } | null = null;
  let audioDuration: number | null = null;
  for (const track of tracks) {
    const mdia = findBox(bytes, track, "mdia");
    if (!mdia) return invalid();
    const handler = mp4Handler(bytes, mdia);
    const entries = mp4SampleEntries(bytes, track);
    const duration = mp4TrackDuration(bytes, track);
    if (!handler || !entries || !validDuration(duration)) return { ok: false, code: "media_tracks_invalid" };
    if (handler === "vide") {
      const supported = mimeType === "video/quicktime"
        ? ["avc1", "avc3", "hvc1", "hev1", "mp4v"]
        : ["avc1", "avc3", "hvc1", "hev1", "vp09", "av01", "mp4v"];
      if (!entries.some((codec) => supported.includes(codec))) return { ok: false, code: "media_tracks_invalid" };
      const dimensions = mp4TrackDimensions(bytes, track);
      if (!dimensions) return { ok: false, code: "media_tracks_invalid" };
      video = { duration, width: dimensions[0], height: dimensions[1] };
    } else if (handler === "soun") {
      if (!entries.some((codec) => ["mp4a", "alac", "Opus"].includes(codec))) return { ok: false, code: "media_tracks_invalid" };
      audioDuration = duration;
    } else return { ok: false, code: "media_tracks_invalid" };
  }
  if ((mimeType === "video/mp4" || mimeType === "video/quicktime") && !video) return { ok: false, code: "media_tracks_invalid" };
  if (mimeType === "audio/mp4" && video) return { ok: false, code: "media_tracks_invalid" };
  const duration = video?.duration ?? audioDuration ?? movieDuration;
  if (!validDuration(duration) || (movieDuration !== null && !validDuration(movieDuration))) return { ok: false, code: "media_duration_invalid" };
  return {
    ok: true,
    ...(video ? { width: video.width, height: video.height } : {}),
    durationSeconds: duration,
    container: mimeType === "video/quicktime" ? "quicktime" : "mp4",
  };
}

function ebmlVint(bytes: Uint8Array, offset: number, id: boolean): { value: number; length: number; unknown: boolean } | null {
  if (offset >= bytes.length) return null;
  const first = bytes[offset];
  let mask = 0x80, length = 1;
  while (length <= 8 && (first & mask) === 0) { mask >>= 1; length++; }
  if (length > 8 || offset + length > bytes.length) return null;
  let value = id ? first : first & (mask - 1);
  for (let i = 1; i < length; i++) value = value * 256 + bytes[offset + i];
  const unknown = !id && value === 2 ** (7 * length) - 1;
  return { value, length, unknown };
}
type EbmlElement = { id: number; start: number; dataStart: number; end: number };
function ebmlElements(bytes: Uint8Array, start: number, end: number): EbmlElement[] | null {
  const elements: EbmlElement[] = [];
  let offset = start;
  while (offset < end) {
    const id = ebmlVint(bytes, offset, true);
    if (!id) return null;
    const size = ebmlVint(bytes, offset + id.length, false);
    if (!size) return null;
    const dataStart = offset + id.length + size.length;
    const elementEnd = size.unknown ? end : dataStart + size.value;
    if (elementEnd > end || elementEnd < dataStart) return null;
    elements.push({ id: id.value, start: offset, dataStart, end: elementEnd });
    offset = elementEnd;
    if (size.unknown) break;
  }
  return offset === end ? elements : null;
}
function ebmlUnsigned(bytes: Uint8Array, element: EbmlElement): number | null {
  const length = element.end - element.dataStart;
  if (length < 1 || length > 8) return null;
  let value = 0;
  for (let i = element.dataStart; i < element.end; i++) value = value * 256 + bytes[i];
  return Number.isSafeInteger(value) ? value : null;
}
function validateWebm(bytes: Uint8Array): CompleteMediaResult {
  if (bytes.length < 64) return invalid();
  const doc = ebmlElements(bytes, 0, bytes.length);
  const header = doc?.find((element) => element.id === 0x1a45dfa3);
  const segment = doc?.find((element) => element.id === 0x18538067);
  if (!header || !segment) return invalid();
  const headerElements = ebmlElements(bytes, header.dataStart, header.end);
  const docType = headerElements?.find((element) => element.id === 0x4282);
  if (!docType || text(bytes, docType.dataStart, docType.end - docType.dataStart) !== "webm") return invalid();
  const children = ebmlElements(bytes, segment.dataStart, segment.end);
  if (!children?.some((element) => element.id === 0x1f43b675)) return invalid();
  const info = children.find((element) => element.id === 0x1549a966);
  const tracksElement = children.find((element) => element.id === 0x1654ae6b);
  if (!info || !tracksElement) return { ok: false, code: "media_tracks_invalid" };
  const infoChildren = ebmlElements(bytes, info.dataStart, info.end);
  const scaleElement = infoChildren?.find((element) => element.id === 0x2ad7b1);
  const durationElement = infoChildren?.find((element) => element.id === 0x4489);
  const timecodeScale = scaleElement ? ebmlUnsigned(bytes, scaleElement) : 1_000_000;
  if (!durationElement || !timecodeScale) return { ok: false, code: "media_duration_invalid" };
  const floatBytes = durationElement.end - durationElement.dataStart;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const units = floatBytes === 4 ? view.getFloat32(durationElement.dataStart, false)
    : floatBytes === 8 ? view.getFloat64(durationElement.dataStart, false) : NaN;
  const durationSeconds = units * timecodeScale / 1_000_000_000;
  if (!validDuration(durationSeconds)) return { ok: false, code: "media_duration_invalid" };
  const trackEntries = ebmlElements(bytes, tracksElement.dataStart, tracksElement.end)?.filter((element) => element.id === 0xae) ?? [];
  let dimensions: [number, number] | null = null;
  for (const entry of trackEntries) {
    const fields = ebmlElements(bytes, entry.dataStart, entry.end);
    if (!fields) return { ok: false, code: "media_tracks_invalid" };
    const type = fields?.find((field) => field.id === 0x83);
    const codec = fields?.find((field) => field.id === 0x86);
    if (!type || !codec) return { ok: false, code: "media_tracks_invalid" };
    const trackType = ebmlUnsigned(bytes, type);
    const codecId = text(bytes, codec.dataStart, codec.end - codec.dataStart);
    if (trackType === 1) {
      if (!["V_VP8", "V_VP9", "V_AV1"].includes(codecId)) return { ok: false, code: "media_tracks_invalid" };
      const video = fields.find((field) => field.id === 0xe0);
      const videoFields = video && ebmlElements(bytes, video.dataStart, video.end);
      const width = videoFields?.find((field) => field.id === 0xb0);
      const height = videoFields?.find((field) => field.id === 0xba);
      const w = width && ebmlUnsigned(bytes, width), h = height && ebmlUnsigned(bytes, height);
      if (!w || !h || w > 16_384 || h > 16_384 || w * h > 100_000_000) return { ok: false, code: "media_tracks_invalid" };
      dimensions = [w, h];
      break;
    }
  }
  return dimensions
    ? { ok: true, width: dimensions[0], height: dimensions[1], durationSeconds, container: "webm" }
    : { ok: false, code: "media_tracks_invalid" };
}

function validateWav(bytes: Uint8Array): CompleteMediaResult {
  if (bytes.length < 44 || text(bytes, 0, 4) !== "RIFF" || text(bytes, 8, 4) !== "WAVE") return invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) + 8 !== bytes.length) return invalid();
  let offset = 12, format: { channels: number; sampleRate: number; byteRate: number; encoding: number } | null = null;
  let dataSize = 0;
  while (offset + 8 <= bytes.length) {
    const chunk = text(bytes, offset, 4), size = view.getUint32(offset + 4, true), start = offset + 8;
    if (start + size > bytes.length) return invalid();
    if (chunk === "fmt ") {
      if (size < 16 || format) return invalid();
      format = { encoding: view.getUint16(start, true), channels: view.getUint16(start + 2, true), sampleRate: view.getUint32(start + 4, true), byteRate: view.getUint32(start + 8, true) };
      const bitsPerSample = view.getUint16(start + 14, true);
      if (![1, 3].includes(format.encoding) || format.channels < 1 || format.channels > 8 || format.sampleRate < 8_000 || format.sampleRate > 384_000 || format.byteRate < 1 || bitsPerSample < 8 || bitsPerSample > 64) return invalid();
    } else if (chunk === "data") dataSize = size;
    offset = start + size + (size & 1);
  }
  if (offset !== bytes.length || !format || dataSize < 1) return invalid();
  const durationSeconds = dataSize / format.byteRate;
  return validDuration(durationSeconds) ? { ok: true, durationSeconds, container: "wav" } : { ok: false, code: "media_duration_invalid" };
}

function validateMp3(bytes: Uint8Array): CompleteMediaResult {
  let offset = 0;
  if (text(bytes, 0, 3) === "ID3") {
    if (bytes.length < 10 || (bytes[6] | bytes[7] | bytes[8] | bytes[9]) & 0x80) return invalid();
    const tagSize = (bytes[6] << 21) | (bytes[7] << 14) | (bytes[8] << 7) | bytes[9];
    offset = 10 + tagSize + ((bytes[5] & 0x10) ? 10 : 0);
  }
  if (offset >= bytes.length) return invalid();
  let samples = 0, lastRate = 0, frameCount = 0;
  while (offset + 4 <= bytes.length) {
    if (bytes.length - offset === 128 && text(bytes, offset, 3) === "TAG") break;
    const b0 = bytes[offset], b1 = bytes[offset + 1], b2 = bytes[offset + 2], b3 = bytes[offset + 3];
    if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0 || ((b1 >> 1) & 3) !== 1) return invalid();
    const version = (b1 >> 3) & 3, bitrateIndex = (b2 >> 4) & 15, sampleIndex = (b2 >> 2) & 3;
    if (version === 1 || bitrateIndex === 0 || bitrateIndex === 15 || sampleIndex === 3 || (b3 & 3) === 2) return invalid();
    const mpeg1 = version === 3;
    const bitratesMpeg1 = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320];
    const bitratesMpeg2 = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
    const rates = [44_100, 48_000, 32_000];
    const sampleRate = rates[sampleIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    const bitrate = (mpeg1 ? bitratesMpeg1 : bitratesMpeg2)[bitrateIndex] * 1_000;
    const frameSize = Math.floor((mpeg1 ? 144 : 72) * bitrate / sampleRate) + ((b2 >> 1) & 1);
    if (frameSize < 24 || offset + frameSize > bytes.length) return invalid();
    samples += mpeg1 ? 1_152 : 576;
    lastRate = sampleRate;
    frameCount++;
    offset += frameSize;
  }
  if (frameCount < 1 || (offset < bytes.length && !(bytes.length - offset === 128 && text(bytes, offset, 3) === "TAG"))) return invalid();
  const durationSeconds = samples / lastRate;
  return validDuration(durationSeconds) ? { ok: true, durationSeconds, container: "mp3" } : { ok: false, code: "media_duration_invalid" };
}

function validateAac(bytes: Uint8Array): CompleteMediaResult {
  let offset = 0, samples = 0, frames = 0;
  const rates = [96_000,88_200,64_000,48_000,44_100,32_000,24_000,22_050,16_000,12_000,11_025,8_000,7_350];
  let sampleRate = 0;
  while (offset + 7 <= bytes.length) {
    const b0 = bytes[offset], b1 = bytes[offset + 1];
    if (b0 !== 0xff || (b1 & 0xf6) !== 0xf0) return invalid();
    const frequencyIndex = (bytes[offset + 2] >> 2) & 15;
    const channels = ((bytes[offset + 2] & 1) << 2) | ((bytes[offset + 3] >> 6) & 3);
    const length = ((bytes[offset + 3] & 3) << 11) | (bytes[offset + 4] << 3) | (bytes[offset + 5] >> 5);
    const headerSize = (b1 & 1) === 1 ? 7 : 9;
    if (frequencyIndex >= rates.length || channels === 0 || length < headerSize || offset + length > bytes.length) return invalid();
    sampleRate = rates[frequencyIndex];
    samples += 1_024 * (1 + (bytes[offset + 6] & 3));
    frames++;
    offset += length;
  }
  if (frames < 1 || offset !== bytes.length || !sampleRate) return invalid();
  const durationSeconds = samples / sampleRate;
  return validDuration(durationSeconds) ? { ok: true, durationSeconds, container: "aac" } : { ok: false, code: "media_duration_invalid" };
}

export function validateCompleteMedia(bytes: Uint8Array, mimeType: string): CompleteMediaResult {
  if (!(bytes instanceof Uint8Array) || bytes.length < 1) return invalid();
  if (mimeType === "video/mp4" || mimeType === "video/quicktime" || mimeType === "audio/mp4") return validateMp4(bytes, mimeType);
  if (mimeType === "video/webm") return validateWebm(bytes);
  if (mimeType === "audio/wav") return validateWav(bytes);
  if (mimeType === "audio/mpeg") return validateMp3(bytes);
  if (mimeType === "audio/aac") return validateAac(bytes);
  return invalid();
}
