import { describe, expect, it } from "vitest";
import { requireSupabasePublishableKey, resolveSupabaseUrl } from "../shared/supabaseUrl";

describe("Supabase endpoint configuration", () => {
  it("requires an explicit endpoint instead of using an implicit project fallback", () => {
    expect(() => resolveSupabaseUrl(undefined, false)).toThrow(/required/);
    expect(() => resolveSupabaseUrl("  ", false)).toThrow(/required/);
  });

  it.each(["http://127.0.0.1:54321", "http://localhost:54321", "http://[::1]:54321"]) (
    "accepts loopback endpoint %s in local-only mode",
    (url) => {
      expect(resolveSupabaseUrl(url, true)).toBe(url);
    },
  );

  it("rejects hosted endpoints in local-only mode", () => {
    expect(() => resolveSupabaseUrl("https://example.supabase.co", true)).toThrow(/Local-only testing requires/);
    expect(() => resolveSupabaseUrl("http://192.168.1.10:54321", true)).toThrow(/Local-only testing requires/);
  });

  it("allows explicitly configured HTTPS endpoints outside local-only mode", () => {
    expect(resolveSupabaseUrl("https://example.supabase.co/", false)).toBe("https://example.supabase.co");
  });

  it.each([
    "https://user:password@example.supabase.co",
    "https://example.supabase.co/path",
    "https://example.supabase.co?key=value",
    "https://example.supabase.co#fragment",
    "file:///tmp/database",
  ])("rejects malformed or credential-bearing endpoint %s", (url) => {
    expect(() => resolveSupabaseUrl(url, false)).toThrow();
  });

  it("requires an explicit publishable key without echoing its value", () => {
    expect(() => requireSupabasePublishableKey(undefined)).toThrow(/required/);
    expect(requireSupabasePublishableKey("  sb_publishable_local  ")).toBe("sb_publishable_local");
  });
});
