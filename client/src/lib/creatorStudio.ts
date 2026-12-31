export const CREATOR_STATUS_FILTERS = [
  "all",
  "draft",
  "uploading",
  "processing",
  "pending_review",
  "approved",
  "rejected",
  "published",
  "failed",
  "removed",
] as const;

export type CreatorStatusFilter = (typeof CREATOR_STATUS_FILTERS)[number];

export type CreatorRecordStatus = {
  status: string;
  moderation_status: string;
};

export type CreatorContentIdentity = CreatorRecordStatus & { id: string; is_official?: boolean };

export function appendCreatorPage<T extends CreatorContentIdentity>(existing: T[], incoming: T[]): T[] {
  const seen = new Set(existing.map((record) => record.id));
  const appended: T[] = [];
  for (const record of incoming) {
    if (seen.has(record.id)) continue;
    seen.add(record.id);
    appended.push(record);
  }
  return [...existing, ...appended];
}

export async function loadNextCreatorPage<T extends CreatorContentIdentity>(
  existing: T[],
  cursor: string | null,
  fetchPage: (cursor: string) => Promise<{ posts: T[]; next_cursor: string | null }>,
  onLoadingChange: (loading: boolean) => void = () => {},
): Promise<{ records: T[]; cursor: string | null; error: string }> {
  if (!cursor) return { records: existing, cursor, error: "" };
  onLoadingChange(true);
  try {
    const page = await fetchPage(cursor);
    return { records: appendCreatorPage(existing, page.posts), cursor: page.next_cursor, error: "" };
  } catch (cause) {
    return {
      records: existing,
      cursor,
      error: cause instanceof Error ? cause.message : "More creator records could not be loaded. Retry without losing the current page.",
    };
  } finally {
    onLoadingChange(false);
  }
}

export function canRemoveCreatorContent(record: CreatorContentIdentity): boolean {
  return record.is_official !== true && record.moderation_status !== "rejected"
    && ["draft", "uploading", "failed", "removed"].includes(record.status);
}

export function filterCreatorRecords<T extends CreatorRecordStatus>(
  records: T[],
  filter: CreatorStatusFilter,
): T[] {
  if (filter === "all") return records;
  if (filter === "approved") return records.filter((record) => record.status === "pending_review" && record.moderation_status === "approved");
  if (filter === "rejected") return records.filter((record) => record.moderation_status === "rejected");
  if (filter === "pending_review") return records.filter((record) => record.status === filter && record.moderation_status !== "approved" && record.moderation_status !== "rejected");
  if (filter === "failed") return records.filter((record) => record.status === filter && record.moderation_status !== "rejected");
  return records.filter((record) => record.status === filter);
}

export function summarizeLoadedCreatorRecords(records: CreatorRecordStatus[]) {
  return records.reduce((summary, record) => {
    summary.loadedRecords += 1;
    if (record.status === "published") summary.published += 1;
    if (record.status === "pending_review" && record.moderation_status === "approved") summary.approvedToPublish += 1;
    else if (record.status === "pending_review" && record.moderation_status !== "rejected") summary.awaitingReview += 1;
    if (["draft", "uploading", "processing"].includes(record.status)) summary.inProgress += 1;
    if (record.status === "failed" || record.status === "removed" || record.moderation_status === "rejected") {
      summary.needsAttention += 1;
    }
    return summary;
  }, { loadedRecords: 0, published: 0, inProgress: 0, awaitingReview: 0, approvedToPublish: 0, needsAttention: 0 });
}
