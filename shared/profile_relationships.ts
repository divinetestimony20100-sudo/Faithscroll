export type AccountPrivacy = { is_private: boolean };
export type SafeProfileCard = { username: string; display_name: string; is_private: boolean };
export type RelationshipPerson = { username: string; display_name: string };
export type RelationshipEntry = {
  id?: string;
  created_at: string;
  requester?: RelationshipPerson | RelationshipPerson[];
  target?: RelationshipPerson | RelationshipPerson[];
  followed?: RelationshipPerson | RelationshipPerson[];
  blocked?: RelationshipPerson | RelationshipPerson[];
  muted?: RelationshipPerson | RelationshipPerson[];
};
export type RelationshipAction = "follow" | "unfollow" | "accept" | "reject" | "block" | "unblock" | "mute" | "unmute";
export type RelationshipOutcome = "requested" | "following" | "not_following" | "rejected" | "blocked" | "unblocked" | "muted" | "unmuted";

export class ProfileRelationshipsError extends Error {
  constructor(public readonly status: number, public readonly code: string, message?: string) {
    super(message || code || "profile_api_error");
    this.name = "ProfileRelationshipsError";
  }
}

export type ProfileRelationshipsClientOptions = {
  apiBase: string;
  publishableKey: string;
  accessToken: string;
  fetcher?: typeof fetch;
};

export class ProfileRelationshipsClient {
  private readonly base: string;
  private readonly fetcher: typeof fetch;

  constructor(private readonly options: ProfileRelationshipsClientOptions) {
    this.base = options.apiBase.replace(/\/+$/, "");
    this.fetcher = options.fetcher ?? fetch;
  }

  private async request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await this.fetcher(`${this.base}${path}`, {
        method,
        headers: {
          apikey: this.options.publishableKey,
          Authorization: `Bearer ${this.options.accessToken}`,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ProfileRelationshipsError(0, "network_error", "The privacy and relationship service could not be reached.");
    }

    const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (!response.ok) {
      const error = payload?.error as Record<string, unknown> | undefined;
      throw new ProfileRelationshipsError(response.status, String(error?.code ?? "request_failed"),
        typeof error?.message === "string" ? error.message : undefined);
    }
    return payload as T;
  }

  getPrivacy() {
    return this.request<{ privacy: AccountPrivacy }>("/v1/me/privacy");
  }

  setPrivacy(isPrivate: boolean) {
    return this.request<{ privacy: AccountPrivacy }>("/v1/me/privacy", "PATCH", { is_private: isPrivate });
  }

  getProfile(username: string) {
    return this.request<{ profile: SafeProfileCard }>(`/v1/profiles/${encodeURIComponent(username)}`);
  }

  getIncomingRequests() {
    return this.request<{ requests: RelationshipEntry[] }>("/v1/me/relationships/requests");
  }

  getFollowing() {
    return this.request<{ following: RelationshipEntry[] }>("/v1/me/relationships/following");
  }

  getOutgoingRequests() {
    return this.request<{ requests: RelationshipEntry[] }>("/v1/me/relationships/outgoing-requests");
  }

  getBlocked() {
    return this.request<{ blocked: RelationshipEntry[] }>("/v1/me/relationships/blocked");
  }

  getMuted() {
    return this.request<{ muted: RelationshipEntry[] }>("/v1/me/relationships/muted");
  }

  act(username: string, action: RelationshipAction) {
    return this.request<{ relationship: { state: RelationshipOutcome } }>(
      `/v1/relationships/${encodeURIComponent(username)}/${action}`, "POST", {},
    );
  }
}

export function relationshipPerson(value: RelationshipPerson | RelationshipPerson[] | undefined): RelationshipPerson | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}
