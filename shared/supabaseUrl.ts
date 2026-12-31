const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "localhost"]);

export function resolveSupabaseUrl(value: string | undefined, localOnly: boolean): string {
  if (!value?.trim()) {
    throw new Error("Supabase URL is required. Configure the app-specific Supabase URL environment variable.");
  }

  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("Supabase URL must be a valid absolute URL.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Supabase URL must use HTTP or HTTPS.");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== "/" && parsed.pathname !== "")) {
    throw new Error("Supabase URL must be a project origin without credentials, a path, a query, or a fragment.");
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (localOnly && (parsed.protocol !== "http:" || !LOOPBACK_HOSTS.has(hostname))) {
    throw new Error("Local-only testing requires an HTTP Supabase URL on 127.0.0.1, ::1, or localhost.");
  }

  return parsed.origin;
}

export function requireSupabasePublishableKey(value: string | undefined): string {
  if (!value?.trim()) {
    throw new Error("Supabase publishable key is required. Configure the app-specific Supabase publishable-key environment variable.");
  }
  return value.trim();
}
