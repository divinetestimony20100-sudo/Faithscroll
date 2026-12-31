export const CREATOR_STATUS_FILTERS = [
  "all",
  "draft",
  "uploading",
  "processing",
  "pending_review",
  "published",
  "failed",
  "removed",
] as const;

export type CreatorStatusFilter = (typeof CREATOR_STATUS_FILTERS)[number];

export type CreatorRecordStatus = {
  status: string;
  moderation_status: string;
};

export function filterCreatorRecords<T extends CreatorRecordStatus>(
  records: T[],
  filter: CreatorStatusFilter,
): T[] {
  return filter === "all" ? records : records.filter((record) => record.status === filter);
}

export function summarizeLoadedCreatorRecords(records: CreatorRecordStatus[]) {
  return records.reduce((summary, record) => {
    summary.loadedRecords += 1;
    if (record.status === "published") summary.published += 1;
    if (record.status === "pending_review") summary.awaitingReview += 1;
    if (["draft", "uploading", "processing"].includes(record.status)) summary.inProgress += 1;
    if (record.status === "failed" || record.status === "removed" || record.moderation_status === "rejected") {
      summary.needsAttention += 1;
    }
    return summary;
  }, { loadedRecords: 0, published: 0, awaitingReview: 0, inProgress: 0, needsAttention: 0 });
}
