export type CreatorRecoveryFormat = "video" | "image" | "carousel" | "audio";

export type CreatorDraftRecovery = {
  format: CreatorRecoveryFormat;
  title: string;
  caption: string;
  altText: string;
  topics: string;
  /** A server draft ID, if the composer was already linked to one. */
  postId: string | null;
  savedAt: number;
};

type RecoveryStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const FORMATS = new Set<CreatorRecoveryFormat>(["video", "image", "carousel", "audio"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STORAGE_PREFIX = "faithscroll.creator-studio.recovery.v1.";

export function getCreatorRecoveryStorage(): RecoveryStorage | null {
  try { return window.sessionStorage; } catch { return null; }
}

function keyFor(userId: string): string | null {
  return userId && userId.length <= 128 ? `${STORAGE_PREFIX}${encodeURIComponent(userId)}` : null;
}

function validRecovery(value: unknown): value is CreatorDraftRecovery {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.format === "string" && FORMATS.has(item.format as CreatorRecoveryFormat)
    && typeof item.title === "string" && item.title.length <= 160
    && typeof item.caption === "string" && item.caption.length <= 5000
    && typeof item.altText === "string" && item.altText.length <= 500
    && typeof item.topics === "string" && item.topics.length <= 420
    && (item.postId === null || (typeof item.postId === "string" && UUID.test(item.postId)))
    && typeof item.savedAt === "number" && Number.isSafeInteger(item.savedAt) && item.savedAt >= 0;
}

/**
 * Store only small editor fields in tab-scoped browser storage. Media File objects,
 * access tokens, email addresses and profile fields are deliberately excluded.
 */
export function saveCreatorDraftRecovery(
  storage: RecoveryStorage,
  userId: string,
  value: Omit<CreatorDraftRecovery, "savedAt">,
  now = Date.now(),
): boolean {
  const key = keyFor(userId);
  if (!key) return false;
  if (!value.postId && !value.title.trim() && !value.caption.trim() && !value.altText.trim() && !value.topics.trim()) {
    try { storage.removeItem(key); } catch { /* Storage may be unavailable; server drafts remain authoritative. */ }
    return false;
  }
  const candidate: CreatorDraftRecovery = {
    format: value.format,
    title: value.title,
    caption: value.caption,
    altText: value.altText,
    topics: value.topics,
    postId: value.postId,
    savedAt: now,
  };
  if (!validRecovery(candidate)) return false;
  try { storage.setItem(key, JSON.stringify(candidate)); return true; }
  catch { return false; }
}

export function readCreatorDraftRecovery(storage: RecoveryStorage, userId: string): CreatorDraftRecovery | null {
  const key = keyFor(userId);
  if (!key) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch { return null; /* Storage may be blocked. */ }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)
      && !Object.prototype.hasOwnProperty.call(parsed, "topics")) {
      (parsed as Record<string, unknown>).topics = "";
    }
    if (validRecovery(parsed)) return parsed;
  } catch { /* Malformed JSON is cleared below. */ }
  try { storage.removeItem(key); } catch { /* Best-effort cleanup. */ }
  return null;
}

export function clearCreatorDraftRecovery(storage: RecoveryStorage, userId: string): void {
  const key = keyFor(userId);
  if (!key) return;
  try { storage.removeItem(key); } catch { /* Best-effort local cleanup; do not affect server data. */ }
}
