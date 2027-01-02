import { afterEach, describe, expect, it, vi } from "vitest";
import { searchMobile, SearchRequestError } from "../mobile_app/src/lib/search";

afterEach(() => vi.unstubAllGlobals());

describe("mobile search client cancellation", () => {
  it("forwards the viewer-scoped AbortSignal and returns only allowlisted result fields", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ results: [
      { kind: "user", username: "synthetic_user", display_name: "Synthetic User", email: "omit@example.invalid" },
    ] }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(searchMobile({
      apiBase: "http://127.0.0.1:25583",
      publishableKey: "synthetic-publishable-key",
      accessToken: "synthetic-user-token",
      query: "synthetic search",
      type: "users",
      signal: controller.signal,
    })).resolves.toEqual({ results: [{ kind: "user", username: "synthetic_user", display_name: "Synthetic User" }] });

    expect(fetchMock).toHaveBeenCalledWith("http://127.0.0.1:25583/v1/search", expect.objectContaining({ signal: controller.signal }));
  });

  it("surfaces an aborted request as a safe transport error for stale-result suppression", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    }));
    vi.stubGlobal("fetch", fetchMock);

    const pending = searchMobile({
      apiBase: "http://127.0.0.1:25583",
      publishableKey: "synthetic-publishable-key",
      accessToken: "synthetic-user-token",
      query: "synthetic search",
      type: "users",
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ status: 0, name: "SearchRequestError" } satisfies Partial<SearchRequestError>);
  });
});
