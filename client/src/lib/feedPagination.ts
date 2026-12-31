export type FeedPage<T> = { posts: T[]; next_cursor: string | null };

export type FeedPageLoadResult<T> = {
  posts: T[];
  cursor: string | null;
  error: string | null;
};

export async function loadMoreFeedPage<T extends { id: string }>(
  currentPosts: T[],
  cursor: string | null,
  fetchPage: (cursor: string) => Promise<FeedPage<T>>,
  setLoading: (loading: boolean) => void,
): Promise<FeedPageLoadResult<T>> {
  if (!cursor) return { posts: currentPosts, cursor, error: null };

  setLoading(true);
  try {
    const page = await fetchPage(cursor);
    const seenIds = new Set(currentPosts.map((post) => post.id));
    const appended = page.posts.filter((post) => {
      if (seenIds.has(post.id)) return false;
      seenIds.add(post.id);
      return true;
    });
    return { posts: [...currentPosts, ...appended], cursor: page.next_cursor, error: null };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Content services could not be reached.";
    return { posts: currentPosts, cursor, error: message };
  } finally {
    setLoading(false);
  }
}
