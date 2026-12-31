export type FeedSnapshot<Post, Draft> = {
  posts: Post[];
  drafts: Draft[];
  cursor: string | null;
  draftCursor?: string | null;
  apiAvailable: boolean;
  error: string;
};

export async function refreshFeedSnapshot<Post, Draft>(
  current: FeedSnapshot<Post, Draft>,
  fetchSnapshot: () => Promise<{ posts: Post[]; drafts: Draft[]; cursor: string | null; draftCursor?: string | null }>,
): Promise<FeedSnapshot<Post, Draft>> {
  try {
    const refreshed = await fetchSnapshot();
    return { ...refreshed, apiAvailable: true, error: "" };
  } catch (cause) {
    return {
      ...current,
      error: cause instanceof Error ? cause.message : "Content services could not be reached.",
    };
  }
}
