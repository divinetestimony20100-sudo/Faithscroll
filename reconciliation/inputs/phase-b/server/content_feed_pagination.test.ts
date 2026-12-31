import { describe, expect, it, vi } from "vitest";
import { loadMoreFeedPage } from "../client/src/lib/feedPagination";
import { refreshFeedSnapshot } from "../client/src/lib/feedRefresh";

type Post = { id: string; caption: string };
const originalPosts: Post[] = [
  { id: "post-1", caption: "First page one" },
  { id: "post-2", caption: "First page two" },
];

function makeLoadingRecorder() {
  const states: boolean[] = [];
  return { states, setLoading: (loading: boolean) => states.push(loading) };
}

describe("feed continuation pagination", () => {
  it("retains loaded posts and the continuation cursor after a page request fails", async () => {
    const loading = makeLoadingRecorder();
    const fetchPage = vi.fn(async () => { throw new Error("temporary page failure"); });

    const result = await loadMoreFeedPage(originalPosts, "cursor-page-2", fetchPage, loading.setLoading);

    expect(result.posts).toBe(originalPosts);
    expect(result.posts).toEqual(originalPosts);
    expect(result.cursor).toBe("cursor-page-2");
    expect(result.error).toBe("temporary page failure");
    expect(loading.states).toEqual([true, false]);
    expect(fetchPage).toHaveBeenCalledExactlyOnceWith("cursor-page-2");
  });

  it("retries with the preserved cursor and appends successful results without duplicate ids", async () => {
    const loading = makeLoadingRecorder();
    const fetchPage = vi.fn()
      .mockRejectedValueOnce(new Error("temporary page failure"))
      .mockResolvedValueOnce({
        posts: [
          { id: "post-2", caption: "overlap must not replace existing" },
          { id: "post-3", caption: "new page post" },
          { id: "post-3", caption: "duplicate within returned page" },
        ],
        next_cursor: "cursor-page-3",
      });

    const failed = await loadMoreFeedPage(originalPosts, "cursor-page-2", fetchPage, loading.setLoading);
    const retried = await loadMoreFeedPage(failed.posts, failed.cursor, fetchPage, loading.setLoading);

    expect(fetchPage.mock.calls.map(([cursor]) => cursor)).toEqual(["cursor-page-2", "cursor-page-2"]);
    expect(retried.posts).toEqual([
      ...originalPosts,
      { id: "post-3", caption: "new page post" },
    ]);
    expect(retried.cursor).toBe("cursor-page-3");
    expect(retried.error).toBeNull();
    expect(loading.states).toEqual([true, false, true, false]);
  });

  it("clears the prior error and returns to not-loading after a successful retry", async () => {
    const loading = makeLoadingRecorder();
    const fetchPage = vi.fn()
      .mockRejectedValueOnce(new Error("first attempt failed"))
      .mockResolvedValueOnce({ posts: [{ id: "post-3", caption: "recovered" }], next_cursor: null });

    const failed = await loadMoreFeedPage(originalPosts, "cursor-page-2", fetchPage, loading.setLoading);
    expect(failed.error).toBe("first attempt failed");

    const recovered = await loadMoreFeedPage(failed.posts, failed.cursor, fetchPage, loading.setLoading);

    expect(recovered.error).toBeNull();
    expect(recovered.posts.map((post) => post.id)).toEqual(["post-1", "post-2", "post-3"]);
    expect(recovered.cursor).toBeNull();
    expect(loading.states).toEqual([true, false, true, false]);
  });
});

type Draft = { id: string; status: string };
const loadedDrafts: Draft[] = [{ id: "draft-1", status: "review" }];

describe("feed refresh resilience", () => {
  const current = {
    posts: originalPosts,
    drafts: loadedDrafts,
    cursor: "cursor-page-2",
    apiAvailable: true,
    error: "",
  };

  it("preserves posts, drafts, availability, and cursor when refresh fails", async () => {
    const fetchSnapshot = vi.fn(async () => { throw new Error("temporary refresh failure"); });
    const result = await refreshFeedSnapshot(current, fetchSnapshot);

    expect(fetchSnapshot).toHaveBeenCalledOnce();
    expect(result).toEqual({ ...current, error: "temporary refresh failure" });
    expect(result.posts).toBe(originalPosts);
    expect(result.drafts).toBe(loadedDrafts);
    expect(result.cursor).toBe("cursor-page-2");
  });

  it("replaces the snapshot and clears an earlier error when refresh succeeds", async () => {
    const updatedPosts = [{ id: "post-new", caption: "Fresh snapshot" }];
    const updatedDrafts = [{ id: "draft-new", status: "draft" }];
    const fetchSnapshot = vi.fn(async () => ({ posts: updatedPosts, drafts: updatedDrafts, cursor: "cursor-next" }));
    const result = await refreshFeedSnapshot({ ...current, error: "stale error" }, fetchSnapshot);

    expect(result).toEqual({ posts: updatedPosts, drafts: updatedDrafts, cursor: "cursor-next", apiAvailable: true, error: "" });
  });
});
