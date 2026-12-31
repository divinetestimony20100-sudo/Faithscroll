import { createClient } from "@supabase/supabase-js";

// This key is specifically Supabase's browser-safe publishable key (not the anon secret or service-role key).
// It is intentionally public; all access still depends on Supabase Auth and row-level security.
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL ?? "https://yznnkqeceujobzvzasqa.supabase.co";
export const SUPABASE_PUBLISHABLE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_P-BewJYEomwSL3echiXIQg_V2KcewU8";
export const FAITHSCROLL_API = `${SUPABASE_URL}/functions/v1/api`;

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
    flowType: "pkce",
  },
});
