export type MobilePrivacy = { is_private: boolean };
export type MobileProfileCard = { username: string; display_name: string; is_private: boolean };
export type MobilePerson = { username: string; display_name: string };
export type MobileEntry = {
  id?: string;
  created_at: string;
  requester?: MobilePerson | MobilePerson[];
  target?: MobilePerson | MobilePerson[];
  followed?: MobilePerson | MobilePerson[];
  blocked?: MobilePerson | MobilePerson[];
  muted?: MobilePerson | MobilePerson[];
};
export type MobileAction = "follow" | "unfollow" | "accept" | "reject" | "block" | "unblock" | "mute" | "unmute";

export class MobileProfileApiError extends Error {
  constructor(public readonly status: number, public readonly code: string) {
    super(code || "profile_api_error");
    this.name = "MobileProfileApiError";
  }
}

export function relationshipPerson(value: MobilePerson | MobilePerson[] | undefined): MobilePerson | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export function createMobileProfileClient(options: {
  apiBase: string; publishableKey: string; accessToken: string; fetcher?: typeof fetch;
}) {
  const base = options.apiBase.replace(/\/+$/, "");
  const fetcher = options.fetcher ?? fetch;
  async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetcher(`${base}${path}`, {
        method,
        headers: {
          apikey: options.publishableKey,
          Authorization: `Bearer ${options.accessToken}`,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new MobileProfileApiError(0, "network_error");
    }
    const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (!response.ok) {
      const apiError = payload?.error as Record<string, unknown> | undefined;
      throw new MobileProfileApiError(response.status, String(apiError?.code ?? "request_failed"));
    }
    return payload as T;
  }
  return {
    getPrivacy: () => request<{ privacy: MobilePrivacy }>("/v1/me/privacy"),
    setPrivacy: (isPrivate: boolean) => request<{ privacy: MobilePrivacy }>("/v1/me/privacy", "PATCH", { is_private: isPrivate }),
    getProfile: (username: string) => request<{ profile: MobileProfileCard }>(`/v1/profiles/${encodeURIComponent(username)}`),
    getIncoming: () => request<{ requests: MobileEntry[] }>("/v1/me/relationships/requests"),
    getFollowing: () => request<{ following: MobileEntry[] }>("/v1/me/relationships/following"),
    getOutgoing: () => request<{ requests: MobileEntry[] }>("/v1/me/relationships/outgoing-requests"),
    getBlocked: () => request<{ blocked: MobileEntry[] }>("/v1/me/relationships/blocked"),
    getMuted: () => request<{ muted: MobileEntry[] }>("/v1/me/relationships/muted"),
    act: (username: string, action: MobileAction) => request<{ relationship: { state: string } }>(
      `/v1/relationships/${encodeURIComponent(username)}/${action}`, "POST", {},
    ),
  };
}
