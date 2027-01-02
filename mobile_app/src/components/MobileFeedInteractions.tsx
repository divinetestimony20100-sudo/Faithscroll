import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { Session } from "@supabase/supabase-js";
import { FAITHSCROLL_API, SUPABASE_PUBLISHABLE_KEY } from "../lib/supabase";

type ReactionKind = "like" | "amen";
type InteractionState = {
  enabled: boolean;
  comments_enabled?: boolean;
  comment_count?: number;
  reactions?: { like: number; amen: number };
  my_reaction?: ReactionKind | null;
  is_post_author?: boolean;
};
type MobileComment = {
  id: string;
  parent_id: string | null;
  body: string;
  created_at: string;
  author: { username: string; display_name: string };
  is_mine: boolean;
  is_post_author: boolean;
  is_pinned: boolean;
};
type CommentPage = { comments: MobileComment[]; next_cursor: string | null };

function makeIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto)
    return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, character => {
    const value = Math.floor(Math.random() * 16);
    return (character === "x" ? value : (value & 0x3) | 0x8).toString(16);
  });
}

async function request<T>(
  path: string,
  session: Session,
  init: RequestInit = {}
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${FAITHSCROLL_API}${path}`, {
      ...init,
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${session.access_token}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new Error("network");
  }
  if (!response.ok) throw new Error("request");
  return (await response.json()) as T;
}

export function MobileFeedInteractions({
  postId,
  session,
  accountKind,
}: {
  postId: string;
  session: Session;
  accountKind: string;
}) {
  const viewerKey = `${postId}:${session.user.id}:${session.access_token}:${accountKind}`;
  const viewerRef = useRef(viewerKey);
  viewerRef.current = viewerKey;
  const mountedKey = useRef("");
  const interactionController = useRef<AbortController | null>(null);
  const commentsController = useRef<AbortController | null>(null);
  const pendingCommentKey = useRef<{ fingerprint: string; key: string } | null>(
    null
  );
  const [interactions, setInteractions] = useState<InteractionState | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [comments, setComments] = useState<MobileComment[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [commentsLoaded, setCommentsLoaded] = useState(false);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [error, setError] = useState("");
  const [commentError, setCommentError] = useState("");
  const [body, setBody] = useState("");
  const [replyTo, setReplyTo] = useState<MobileComment | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const isCurrent = useCallback((key: string) => viewerRef.current === key, []);

  const refreshInteractions = useCallback(async () => {
    const key = viewerKey;
    setLoading(true);
    setError("");
    const controller = new AbortController();
    interactionController.current?.abort();
    interactionController.current = controller;
    try {
      const result = await request<InteractionState>(
        `/v1/content/posts/${encodeURIComponent(postId)}/interactions`,
        session,
        { signal: controller.signal }
      );
      if (isCurrent(key) && mountedKey.current === key) setInteractions(result);
    } catch {
      if (isCurrent(key) && mountedKey.current === key)
        setError("Interactions are unavailable. Retry when ready.");
    } finally {
      if (isCurrent(key) && mountedKey.current === key) setLoading(false);
    }
  }, [isCurrent, postId, session, viewerKey]);

  useEffect(() => {
    const key = viewerKey;
    const controller = new AbortController();
    interactionController.current?.abort();
    interactionController.current = controller;
    mountedKey.current = key;
    commentsController.current?.abort();
    setInteractions(null);
    setLoading(true);
    setExpanded(false);
    setComments([]);
    setCursor(null);
    setCommentsLoaded(false);
    setCommentsLoading(false);
    setError("");
    setCommentError("");
    setBody("");
    setReplyTo(null);
    pendingCommentKey.current = null;
    setBusy(false);
    setNotice("");
    if (accountKind !== "test") {
      setLoading(false);
      return () => controller.abort();
    }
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
          setError("Interactions are unavailable. Retry when ready.");
      })
      .finally(() => {
        if (
          !controller.signal.aborted &&
          isCurrent(key) &&
          mountedKey.current === key
        )
          setLoading(false);
      });
    return () => {
      controller.abort();
      commentsController.current?.abort();
      interactionController.current?.abort();
    };
  }, [accountKind, isCurrent, postId, session, viewerKey]);

  const loadComments = useCallback(
    async (next: string | null, append: boolean) => {
      const key = viewerKey;
      if (!isCurrent(key) || commentsLoading) return;
      commentsController.current?.abort();
      const controller = new AbortController();
      commentsController.current = controller;
      setCommentsLoading(true);
      setCommentError("");
      const query = new URLSearchParams({ limit: "20" });
      if (next) query.set("cursor", next);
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
          setCursor(page.next_cursor);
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

  async function submitComment() {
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
      prior?.fingerprint === fingerprint ? prior.key : makeIdempotencyKey();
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
        const serverStatus = result.comment.status
          .replace(/[^a-z0-9_-]/giu, " ")
          .slice(0, 40);
        setBody("");
        setReplyTo(null);
        setNotice(
          result.comment.status === "pending_review"
            ? "Submitted. Server status: pending review; it is not counted or shown as published."
            : `Submitted. Server status: ${serverStatus || "received"}; it is not counted or shown as published.`
        );
      }
    } catch {
      if (isCurrent(key) && mountedKey.current === key)
        setError("The comment was not confirmed. Check before trying again.");
    } finally {
      if (isCurrent(key) && mountedKey.current === key) setBusy(false);
    }
  }

  async function deleteComment(comment: MobileComment) {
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
        const latest = await request<InteractionState>(
          `/v1/content/posts/${encodeURIComponent(postId)}/interactions`,
          session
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

  async function togglePin(comment: MobileComment) {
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

  if (accountKind !== "test") return null;
  if (loading)
    return (
      <View style={styles.section}>
        <ActivityIndicator color="#14624d" />
        <Text style={styles.muted}>Loading interactions…</Text>
      </View>
    );
  if (!interactions?.enabled)
    return error ? (
      <View style={styles.section}>
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Retry loading interactions"
          onPress={() => void refreshInteractions()}
          style={styles.smallButton}
        >
          <Text style={styles.buttonText}>Retry</Text>
        </Pressable>
      </View>
    ) : null;

  return (
    <View style={styles.section}>
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            typeof interactions.reactions?.like === "number"
              ? `Like, ${interactions.reactions.like}`
              : "Like, count unavailable"
          }
          accessibilityState={{
            selected: interactions.my_reaction === "like",
            disabled: busy,
          }}
          disabled={busy}
          onPress={() => void changeReaction("like")}
          style={[
            styles.smallButton,
            interactions.my_reaction === "like" && styles.selected,
          ]}
        >
          <Text
            style={[
              styles.buttonText,
              interactions.my_reaction === "like" && styles.selectedText,
            ]}
          >
            Like ·{" "}
            {typeof interactions.reactions?.like === "number"
              ? interactions.reactions.like
              : "—"}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            typeof interactions.reactions?.amen === "number"
              ? `Amen, ${interactions.reactions.amen}`
              : "Amen, count unavailable"
          }
          accessibilityState={{
            selected: interactions.my_reaction === "amen",
            disabled: busy,
          }}
          disabled={busy}
          onPress={() => void changeReaction("amen")}
          style={[
            styles.smallButton,
            interactions.my_reaction === "amen" && styles.selected,
          ]}
        >
          <Text
            style={[
              styles.buttonText,
              interactions.my_reaction === "amen" && styles.selectedText,
            ]}
          >
            Amen ·{" "}
            {typeof interactions.reactions?.amen === "number"
              ? interactions.reactions.amen
              : "—"}
          </Text>
        </Pressable>
        {interactions.comments_enabled && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              expanded
                ? "Hide comments"
                : `Show comments${typeof interactions.comment_count === "number" ? `, ${interactions.comment_count}` : ""}`
            }
            accessibilityState={{ expanded }}
            onPress={() => {
              const open = !expanded;
              setExpanded(open);
              if (open && !commentsLoaded) void loadComments(null, false);
            }}
            style={styles.smallButton}
          >
            <Text style={styles.buttonText}>
              {expanded
                ? "Hide comments"
                : `Comments${typeof interactions.comment_count === "number" ? ` · ${interactions.comment_count}` : ""}`}
            </Text>
          </Pressable>
        )}
      </View>
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      {!!notice && (
        <Text
          accessibilityRole="text"
          accessibilityLiveRegion="polite"
          style={styles.notice}
        >
          {notice}
        </Text>
      )}
      {expanded && interactions.comments_enabled && (
        <View style={styles.commentArea}>
          {commentsLoading && !commentsLoaded && (
            <View style={styles.inline}>
              <ActivityIndicator color="#14624d" />
              <Text style={styles.muted}>Loading comments…</Text>
            </View>
          )}
          {!!commentError && (
            <View>
              <Text accessibilityRole="alert" style={styles.error}>
                {commentError}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => void loadComments(null, false)}
                style={styles.smallButton}
              >
                <Text style={styles.buttonText}>Retry comments</Text>
              </Pressable>
            </View>
          )}
          {commentsLoaded && comments.length === 0 && (
            <Text style={styles.muted}>
              No visible comments. New comments remain pending review.
            </Text>
          )}
          {comments.map(comment => (
            <View key={comment.id} style={styles.comment}>
              <View style={styles.commentHeader}>
                <Text style={styles.commentAuthor}>
                  {comment.author.display_name}{" "}
                  <Text style={styles.handle}>@{comment.author.username}</Text>
                </Text>
                {comment.is_pinned && <Text style={styles.pinned}>Pinned</Text>}
                {comment.is_post_author && (
                  <Text style={styles.pinned}>Creator</Text>
                )}
              </View>
              <Text style={styles.commentBody}>{comment.body}</Text>
              <View style={styles.commentActions}>
                {!comment.parent_id && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Reply to ${comment.author.display_name}`}
                    disabled={busy}
                    onPress={() => setReplyTo(comment)}
                    style={styles.textButton}
                  >
                    <Text style={styles.link}>Reply</Text>
                  </Pressable>
                )}
                {comment.is_mine && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Delete my comment"
                    disabled={busy}
                    onPress={() => void deleteComment(comment)}
                    style={styles.textButton}
                  >
                    <Text style={styles.link}>Delete</Text>
                  </Pressable>
                )}
                {interactions.is_post_author && !comment.parent_id && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      comment.is_pinned ? "Unpin comment" : "Pin comment"
                    }
                    disabled={busy}
                    onPress={() => void togglePin(comment)}
                    style={styles.textButton}
                  >
                    <Text style={styles.link}>
                      {comment.is_pinned ? "Unpin" : "Pin"}
                    </Text>
                  </Pressable>
                )}
              </View>
            </View>
          ))}
          {!!cursor && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Load more comments"
              accessibilityState={{ disabled: commentsLoading }}
              disabled={commentsLoading}
              onPress={() => void loadComments(cursor, true)}
              style={styles.smallButton}
            >
              <Text style={styles.buttonText}>
                {commentsLoading ? "Loading…" : "Load more comments"}
              </Text>
            </Pressable>
          )}
          <View style={styles.composer}>
            {replyTo && (
              <View style={styles.replyRow}>
                <Text accessibilityLiveRegion="polite" style={styles.muted}>
                  Replying to @{replyTo.author.username}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Cancel reply"
                  onPress={() => setReplyTo(null)}
                  style={styles.textButton}
                >
                  <Text style={styles.link}>Cancel</Text>
                </Pressable>
              </View>
            )}
            <TextInput
              accessibilityLabel={
                replyTo
                  ? "Write a plain text reply"
                  : "Write a plain text comment"
              }
              accessibilityHint="Maximum 500 characters. Comments are pending review."
              value={body}
              onChangeText={text => setBody(text.slice(0, 500))}
              multiline
              maxLength={500}
              editable={!busy}
              placeholder={replyTo ? "Write a reply…" : "Add a comment…"}
              style={styles.input}
            />
            <View style={styles.submitRow}>
              <Text style={styles.counter}>
                {body.length}/500 · Plain text only
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={replyTo ? "Submit reply" : "Submit comment"}
                accessibilityState={{ disabled: busy || !body.trim() }}
                disabled={busy || !body.trim()}
                onPress={() => void submitComment()}
                style={[
                  styles.submit,
                  (busy || !body.trim()) && styles.disabled,
                ]}
              >
                <Text style={styles.submitText}>
                  {busy
                    ? "Submitting…"
                    : replyTo
                      ? "Submit reply"
                      : "Submit comment"}
                </Text>
              </Pressable>
            </View>
            <Text style={styles.muted}>
              Comments are pending review before publication.
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    borderTopWidth: 1,
    borderColor: "#e6eae4",
    paddingTop: 10,
    gap: 8,
  },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  smallButton: {
    alignSelf: "flex-start",
    borderWidth: 1,
    borderColor: "#b9c9be",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  buttonText: { color: "#245944", fontWeight: "700", fontSize: 13 },
  selected: { backgroundColor: "#14624d", borderColor: "#14624d" },
  selectedText: { color: "#fff" },
  muted: { color: "#606960", lineHeight: 19, fontSize: 13 },
  error: {
    color: "#922f2f",
    backgroundColor: "#fae9e6",
    padding: 9,
    borderRadius: 7,
  },
  notice: {
    color: "#245944",
    backgroundColor: "#edf4ed",
    padding: 9,
    borderRadius: 7,
  },
  commentArea: { gap: 9 },
  inline: { flexDirection: "row", alignItems: "center", gap: 8 },
  comment: {
    borderWidth: 1,
    borderColor: "#e2e8df",
    borderRadius: 8,
    padding: 10,
    gap: 7,
  },
  commentHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  commentAuthor: { color: "#20392e", fontWeight: "700", flexShrink: 1 },
  handle: { color: "#71786f", fontWeight: "400" },
  pinned: {
    color: "#245944",
    backgroundColor: "#edf4ed",
    borderRadius: 10,
    overflow: "hidden",
    paddingHorizontal: 8,
    paddingVertical: 3,
    fontSize: 12,
  },
  commentBody: { color: "#202923", lineHeight: 21 },
  commentActions: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
  textButton: { paddingVertical: 4, paddingRight: 4 },
  link: { color: "#14624d", fontWeight: "700" },
  composer: { gap: 7, paddingTop: 4 },
  replyRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  input: {
    minHeight: 84,
    maxHeight: 180,
    borderWidth: 1,
    borderColor: "#b9c9be",
    borderRadius: 8,
    padding: 10,
    color: "#202923",
    textAlignVertical: "top",
  },
  submitRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  counter: { color: "#606960", fontSize: 12, flex: 1 },
  submit: {
    backgroundColor: "#14624d",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  submitText: { color: "#fff", fontWeight: "700" },
  disabled: { opacity: 0.55 },
});
