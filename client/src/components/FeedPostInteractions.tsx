import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { Button } from "@/components/ui/button";
import { FAITHSCROLL_API, SUPABASE_PUBLISHABLE_KEY } from "@/lib/supabase";

type ReactionKind = "like" | "amen";
type InteractionState = {
  enabled: boolean;
  comments_enabled?: boolean;
  comment_count?: number;
  reactions?: { like: number; amen: number };
  my_reaction?: ReactionKind | null;
  is_post_author?: boolean;
};
type Comment = {
  id: string;
  parent_id: string | null;
  body: string;
  created_at: string;
  author: { username: string; display_name: string };
  is_mine: boolean;
  is_post_author: boolean;
  is_pinned: boolean;
};
type CommentPage = { comments: Comment[]; next_cursor: string | null };

async function request<T>(
  path: string,
  session: Session,
  init: RequestInit = {}
): Promise<T> {
  const response = await fetch(`${FAITHSCROLL_API}${path}`, {
    ...init,
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${session.access_token}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok)
    throw new Error(
      "The interaction request could not be completed. No change was assumed."
    );
  return (await response.json()) as T;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

export function FeedPostInteractions({
  postId,
  session,
}: {
  postId: string;
  session: Session;
}) {
  const viewerKey = `${postId}:${session.user.id}:${session.access_token}`;
  const viewerRef = useRef(viewerKey);
  viewerRef.current = viewerKey;
  const [interactions, setInteractions] = useState<InteractionState | null>(
    null
  );
  const [interactionLoading, setInteractionLoading] = useState(true);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [comments, setComments] = useState<Comment[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsLoaded, setCommentsLoaded] = useState(false);
  const [commentError, setCommentError] = useState("");
  const [body, setBody] = useState("");
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const interactionController = useRef<AbortController | null>(null);
  const commentsController = useRef<AbortController | null>(null);
  const mountedKey = useRef("");
  const pendingCommentKey = useRef<{ fingerprint: string; key: string } | null>(
    null
  );

  const isCurrent = useCallback((key: string) => viewerRef.current === key, []);

  useEffect(() => {
    const key = viewerKey;
    const controller = new AbortController();
    interactionController.current?.abort();
    interactionController.current = controller;
    mountedKey.current = key;
    commentsController.current?.abort();
    setInteractions(null);
    setInteractionLoading(true);
    setError("");
    setExpanded(false);
    setComments([]);
    setNextCursor(null);
    setCommentsLoaded(false);
    setCommentsLoading(false);
    setCommentError("");
    setBody("");
    setReplyTo(null);
    pendingCommentKey.current = null;
    setNotice("");
    setBusy(false);
    void request<InteractionState>(
      `/v1/content/posts/${encodeURIComponent(postId)}/interactions`,
      session,
      { signal: controller.signal }
    )
      .then(result => {
        if (isCurrent(key) && mountedKey.current === key)
          setInteractions(result);
      })
      .catch(() => {
        if (
          !controller.signal.aborted &&
          isCurrent(key) &&
          mountedKey.current === key
        )
          setError("Interactions are unavailable for this post. Please retry.");
      })
      .finally(() => {
        if (isCurrent(key) && mountedKey.current === key)
          setInteractionLoading(false);
      });
    return () => {
      controller.abort();
      commentsController.current?.abort();
      interactionController.current?.abort();
    };
  }, [postId, session, viewerKey, isCurrent]);

  const loadComments = useCallback(
    async (cursor: string | null, append: boolean) => {
      const key = viewerKey;
      if (!isCurrent(key) || commentsLoading) return;
      commentsController.current?.abort();
      const controller = new AbortController();
      commentsController.current = controller;
      setCommentsLoading(true);
      setCommentError("");
      const query = new URLSearchParams({ limit: "20" });
      if (cursor) query.set("cursor", cursor);
      try {
        const page = await request<CommentPage>(
          `/v1/content/posts/${encodeURIComponent(postId)}/comments?${query.toString()}`,
          session,
          { signal: controller.signal }
        );
        if (
          !controller.signal.aborted &&
          isCurrent(key) &&
          mountedKey.current === key
        ) {
          setComments(current =>
            append
              ? [
                  ...current,
                  ...page.comments.filter(
                    item => !current.some(existing => existing.id === item.id)
                  ),
                ]
              : page.comments
          );
          setNextCursor(page.next_cursor);
          setCommentsLoaded(true);
        }
      } catch {
        if (
          !controller.signal.aborted &&
          isCurrent(key) &&
          mountedKey.current === key
        )
          setCommentError("Comments could not be loaded. Retry when ready.");
      } finally {
        if (
          !controller.signal.aborted &&
          isCurrent(key) &&
          mountedKey.current === key
        )
          setCommentsLoading(false);
      }
    },
    [commentsLoading, isCurrent, postId, session, viewerKey]
  );

  async function changeReaction(kind: ReactionKind) {
    if (!interactions?.enabled || busy) return;
    const key = viewerKey;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result =
        interactions.my_reaction === kind
          ? await request<{
              reactions: { like: number; amen: number };
              my_reaction: ReactionKind | null;
            }>(
              `/v1/content/posts/${encodeURIComponent(postId)}/reaction`,
              session,
              { method: "DELETE" }
            )
          : await request<{
              reactions: { like: number; amen: number };
              my_reaction: ReactionKind | null;
            }>(
              `/v1/content/posts/${encodeURIComponent(postId)}/reaction`,
              session,
              { method: "PUT", body: JSON.stringify({ kind }) }
            );
      if (isCurrent(key) && mountedKey.current === key)
        setInteractions(current =>
          current
            ? {
                ...current,
                reactions: result.reactions,
                my_reaction: result.my_reaction,
              }
            : current
        );
    } catch {
      if (isCurrent(key) && mountedKey.current === key)
        setError("Your reaction was not confirmed by the server.");
    } finally {
      if (isCurrent(key) && mountedKey.current === key) setBusy(false);
    }
  }

  async function submitComment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanBody = body.trim();
    if (
      !interactions?.enabled ||
      !interactions.comments_enabled ||
      !cleanBody ||
      cleanBody.length > 500 ||
      busy
    )
      return;
    const key = viewerKey;
    const fingerprint = JSON.stringify([cleanBody, replyTo?.id ?? null]);
    const prior = pendingCommentKey.current;
    const idempotencyKey =
      prior?.fingerprint === fingerprint ? prior.key : crypto.randomUUID();
    pendingCommentKey.current = { fingerprint, key: idempotencyKey };
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await request<{
        comment: {
          id: string;
          parent_id: string | null;
          body: string;
          status: string;
          created_at: string;
        };
      }>(`/v1/content/posts/${encodeURIComponent(postId)}/comments`, session, {
        method: "POST",
        body: JSON.stringify({
          body: cleanBody,
          ...(replyTo ? { parent_id: replyTo.id } : {}),
          idempotency_key: idempotencyKey,
        }),
      });
      if (isCurrent(key) && mountedKey.current === key) {
        pendingCommentKey.current = null;
        setBody("");
        setReplyTo(null);
        const serverStatus = result.comment.status
          .replace(/[^a-z0-9_-]/giu, " ")
          .slice(0, 40);
        setNotice(
          result.comment.status === "pending_review"
            ? "Submitted. Server status: pending review. It is not being counted or shown as published."
            : `Submitted. Server status: ${serverStatus || "received"}. It is not being counted or shown as published.`
        );
      }
    } catch {
      if (isCurrent(key) && mountedKey.current === key)
        setError("The comment was not confirmed. Check before trying again.");
    } finally {
      if (isCurrent(key) && mountedKey.current === key) setBusy(false);
    }
  }

  async function deleteComment(comment: Comment) {
    if (!comment.is_mine || busy) return;
    const key = viewerKey;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await request<{ deleted: boolean }>(
        `/v1/content/comments/${encodeURIComponent(comment.id)}`,
        session,
        { method: "DELETE" }
      );
      if (!result.deleted) throw new Error("not deleted");
      if (isCurrent(key) && mountedKey.current === key) {
        setComments(current => current.filter(item => item.id !== comment.id));
        setNotice("Comment deletion was confirmed.");
        const controller = new AbortController();
        const latest = await request<InteractionState>(
          `/v1/content/posts/${encodeURIComponent(postId)}/interactions`,
          session,
          { signal: controller.signal }
        );
        if (isCurrent(key) && mountedKey.current === key)
          setInteractions(latest);
      }
    } catch {
      if (isCurrent(key) && mountedKey.current === key)
        setError(
          "Comment deletion could not be confirmed. Refresh before retrying."
        );
    } finally {
      if (isCurrent(key) && mountedKey.current === key) setBusy(false);
    }
  }

  async function togglePin(comment: Comment) {
    if (!interactions?.is_post_author || busy) return;
    const key = viewerKey;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await request<{ pinned: boolean }>(
        `/v1/content/comments/${encodeURIComponent(comment.id)}/pin`,
        session,
        { method: comment.is_pinned ? "DELETE" : "PUT" }
      );
      if (isCurrent(key) && mountedKey.current === key) {
        setComments(current =>
          current.map(item =>
            item.id === comment.id
              ? { ...item, is_pinned: result.pinned }
              : item
          )
        );
        setNotice(result.pinned ? "Comment pinned." : "Comment unpinned.");
      }
    } catch {
      if (isCurrent(key) && mountedKey.current === key)
        setError("The pin change was not confirmed by the server.");
    } finally {
      if (isCurrent(key) && mountedKey.current === key) setBusy(false);
    }
  }

  if (interactionLoading)
    return (
      <div
        className="mt-3 border-t pt-3 text-sm text-muted-foreground"
        role="status"
      >
        Loading post interactions…
      </div>
    );
  if (error && !interactions)
    return (
      <div className="mt-3 border-t pt-3 text-sm" role="alert">
        <p>{error}</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setInteractionLoading(true);
            setError("");
            const key = viewerKey;
            interactionController.current?.abort();
            const controller = new AbortController();
            interactionController.current = controller;
            void request<InteractionState>(
              `/v1/content/posts/${encodeURIComponent(postId)}/interactions`,
              session,
              { signal: controller.signal }
            )
              .then(result => {
                if (
                  !controller.signal.aborted &&
                  isCurrent(key) &&
                  mountedKey.current === key
                )
                  setInteractions(result);
              })
              .catch(() => {
                if (
                  !controller.signal.aborted &&
                  isCurrent(key) &&
                  mountedKey.current === key
                )
                  setError(
                    "Interactions are unavailable for this post. Please retry."
                  );
              })
              .finally(() => {
                if (
                  !controller.signal.aborted &&
                  isCurrent(key) &&
                  mountedKey.current === key
                )
                  setInteractionLoading(false);
              });
          }}
        >
          Retry
        </Button>
      </div>
    );
  if (!interactions?.enabled) return null;

  return (
    <section className="mt-3 border-t pt-3" aria-label="Post interactions">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={interactions.my_reaction === "like" ? "default" : "outline"}
          aria-pressed={interactions.my_reaction === "like"}
          disabled={busy}
          onClick={() => void changeReaction("like")}
        >
          Like{" "}
          <span
            className="ml-1"
            aria-label={
              typeof interactions.reactions?.like === "number"
                ? `${interactions.reactions.like} likes`
                : "Like count unavailable"
            }
          >
            {typeof interactions.reactions?.like === "number"
              ? interactions.reactions.like
              : "—"}
          </span>
        </Button>
        <Button
          type="button"
          size="sm"
          variant={interactions.my_reaction === "amen" ? "default" : "outline"}
          aria-pressed={interactions.my_reaction === "amen"}
          disabled={busy}
          onClick={() => void changeReaction("amen")}
        >
          Amen{" "}
          <span
            className="ml-1"
            aria-label={
              typeof interactions.reactions?.amen === "number"
                ? `${interactions.reactions.amen} amens`
                : "Amen count unavailable"
            }
          >
            {typeof interactions.reactions?.amen === "number"
              ? interactions.reactions.amen
              : "—"}
          </span>
        </Button>
        {interactions.comments_enabled && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-expanded={expanded}
            onClick={() => {
              const open = !expanded;
              setExpanded(open);
              if (open && !commentsLoaded) void loadComments(null, false);
            }}
          >
            {expanded
              ? "Hide comments"
              : `Comments${typeof interactions.comment_count === "number" ? ` (${interactions.comment_count})` : ""}`}
          </Button>
        )}
      </div>
      {error && (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="mt-2 text-sm" role="status">
          {notice}
        </p>
      )}
      {expanded && interactions.comments_enabled && (
        <div className="mt-3 space-y-3">
          {commentsLoading && !commentsLoaded && (
            <p className="text-sm text-muted-foreground" role="status">
              Loading comments…
            </p>
          )}
          {commentError && (
            <div role="alert" className="text-sm">
              <p>{commentError}</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void loadComments(null, false)}
              >
                Retry comments
              </Button>
            </div>
          )}
          {commentsLoaded && comments.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No visible comments. New comments remain pending review.
            </p>
          )}
          {comments.map(comment => (
            <article
              key={comment.id}
              className="rounded-md border p-3"
              aria-label={`Comment by ${comment.author.display_name}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  <strong>{comment.author.display_name}</strong>{" "}
                  <span className="text-muted-foreground">
                    @{comment.author.username}
                  </span>
                  {comment.is_pinned && (
                    <span className="ml-2 rounded bg-muted px-2 py-0.5">
                      Pinned
                    </span>
                  )}
                  {comment.is_post_author && (
                    <span className="ml-2 rounded bg-muted px-2 py-0.5">
                      Creator
                    </span>
                  )}
                </span>
                <time
                  className="text-muted-foreground"
                  dateTime={comment.created_at}
                >
                  {formatDate(comment.created_at)}
                </time>
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words">
                {comment.body}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {!comment.parent_id && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setReplyTo(comment);
                      setExpanded(true);
                    }}
                  >
                    Reply
                  </Button>
                )}
                {comment.is_mine && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void deleteComment(comment)}
                  >
                    Delete
                  </Button>
                )}
                {interactions.is_post_author && !comment.parent_id && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void togglePin(comment)}
                  >
                    {comment.is_pinned ? "Unpin" : "Pin"}
                  </Button>
                )}
              </div>
            </article>
          ))}
          {nextCursor && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={commentsLoading}
              onClick={() => void loadComments(nextCursor, true)}
            >
              {commentsLoading ? "Loading…" : "Load more comments"}
            </Button>
          )}
          <form
            onSubmit={event => void submitComment(event)}
            className="space-y-2"
          >
            {replyTo && (
              <div
                className="flex items-center justify-between gap-2 text-sm"
                role="status"
              >
                <span>Replying to @{replyTo.author.username}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setReplyTo(null)}
                >
                  Cancel reply
                </Button>
              </div>
            )}
            <label className="block text-sm font-medium">
              {replyTo ? "Write a reply" : "Add a comment"}
              <textarea
                className="mt-1 block w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                rows={3}
                maxLength={500}
                value={body}
                onChange={event => setBody(event.target.value)}
                aria-describedby={`comment-limit-${postId}`}
                disabled={busy}
              />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                id={`comment-limit-${postId}`}
                className="text-xs text-muted-foreground"
              >
                {body.length}/500 · Plain text only. Comments are reviewed
                before publication.
              </span>
              <Button
                type="submit"
                size="sm"
                disabled={busy || !body.trim() || body.trim().length > 500}
              >
                {busy
                  ? "Submitting…"
                  : replyTo
                    ? "Submit reply"
                    : "Submit comment"}
              </Button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
