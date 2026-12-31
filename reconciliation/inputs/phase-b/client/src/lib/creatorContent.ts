export type CreatorContentStatus = {
  status: string;
  moderation_status: string;
  audience: string;
};

export type CreatorContentAction = "submit" | "publish" | null;

export function creatorContentLabel(item: CreatorContentStatus): string {
  if (item.moderation_status === "rejected") return "Rejected by moderation · not visible";
  switch (item.status) {
    case "draft": return "Draft · not submitted";
    case "uploading": return "Upload in progress · not visible";
    case "processing": return "Media checks pending · not visible";
    case "pending_review":
      return item.moderation_status === "approved"
        ? "Approved · ready to publish"
        : "Awaiting moderation · not visible";
    case "published": return "Published to the public staging feed";
    case "removed": return "Removed · not visible";
    case "failed": return "Needs attention · not visible";
    default: return "Status unavailable · not visible";
  }
}

export function creatorContentAction(item: CreatorContentStatus): CreatorContentAction {
  if (item.moderation_status === "rejected" || item.audience !== "public") return null;
  if (["draft", "uploading", "processing", "failed"].includes(item.status)) return "submit";
  if (item.status === "pending_review" && item.moderation_status === "approved") return "publish";
  return null;
}
