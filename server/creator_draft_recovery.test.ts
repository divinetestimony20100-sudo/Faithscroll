import { describe, expect, it } from "vitest";
import {
  clearCreatorDraftRecovery,
  readCreatorDraftRecovery,
  saveCreatorDraftRecovery,
} from "../client/src/lib/creatorDraftRecovery";

class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

const draft = {
  format: "image" as const,
  title: "Synthetic title",
  caption: "Synthetic caption",
  altText: "A synthetic test image",
  topics: "encouragement, Bible study",
  postId: null,
};

const keyFor = (id: string) => `faithscroll.creator-studio.recovery.v1.${encodeURIComponent(id)}`;

describe("Creator Studio local draft recovery", () => {
  it("saves and reads bounded editor metadata for the same account only", () => {
    const storage = new MemoryStorage();
    expect(saveCreatorDraftRecovery(storage, "synthetic-user-a", draft, 1234)).toBe(true);
    expect(readCreatorDraftRecovery(storage, "synthetic-user-a")).toEqual({ ...draft, savedAt: 1234 });
    expect(readCreatorDraftRecovery(storage, "synthetic-user-b")).toBeNull();
  });

  it("persists no media bytes, credentials or fields outside the explicit allowlist", () => {
    const storage = new MemoryStorage();
    const extended = { ...draft, accessToken: "never-store", fileBytes: "never-store", email: "never-store" };
    expect(saveCreatorDraftRecovery(storage, "synthetic-user", extended, 5)).toBe(true);
    const stored = storage.getItem(keyFor("synthetic-user"))!;
    expect(stored).not.toContain("never-store");
    expect(JSON.parse(stored)).toEqual({ ...draft, savedAt: 5 });
  });

  it("rejects oversized or malformed data and removes corrupt stored snapshots", () => {
    const storage = new MemoryStorage();
    expect(saveCreatorDraftRecovery(storage, "synthetic-user", { ...draft, caption: "x".repeat(5001) })).toBe(false);
    expect(saveCreatorDraftRecovery(storage, "synthetic-user", { ...draft, topics: "x".repeat(421) })).toBe(false);
    expect(storage.getItem(keyFor("synthetic-user"))).toBeNull();
    storage.setItem(keyFor("synthetic-user"), "{not-json");
    expect(readCreatorDraftRecovery(storage, "synthetic-user")).toBeNull();
    expect(storage.getItem(keyFor("synthetic-user"))).toBeNull();
  });

  it("removes an empty new composer and supports explicit local clear", () => {
    const storage = new MemoryStorage();
    expect(saveCreatorDraftRecovery(storage, "synthetic-user", draft, 1)).toBe(true);
    expect(saveCreatorDraftRecovery(storage, "synthetic-user", { ...draft, title: "", caption: "", altText: "", topics: "" }, 2)).toBe(false);
    expect(readCreatorDraftRecovery(storage, "synthetic-user")).toBeNull();
    expect(saveCreatorDraftRecovery(storage, "synthetic-user", draft, 3)).toBe(true);
    clearCreatorDraftRecovery(storage, "synthetic-user");
    expect(readCreatorDraftRecovery(storage, "synthetic-user")).toBeNull();
  });

  it("restores pre-topic v1 snapshots without discarding other editor text", () => {
    const storage = new MemoryStorage();
    const { topics: _topics, ...legacyDraft } = draft;
    storage.setItem(keyFor("synthetic-user"), JSON.stringify({ ...legacyDraft, savedAt: 77 }));
    expect(readCreatorDraftRecovery(storage, "synthetic-user")).toEqual({ ...draft, topics: "", savedAt: 77 });
  });

  it("fails closed when storage is unavailable and rejects invalid user identifiers", () => {
    const blocked = {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => { throw new Error("blocked"); },
    };
    expect(saveCreatorDraftRecovery(blocked, "synthetic-user", draft, 4)).toBe(false);
    expect(readCreatorDraftRecovery(blocked, "synthetic-user")).toBeNull();
    expect(saveCreatorDraftRecovery(blocked, "", draft, 4)).toBe(false);
    expect(readCreatorDraftRecovery(blocked, "")).toBeNull();
  });
});
