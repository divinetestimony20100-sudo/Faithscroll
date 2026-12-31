import { createClient } from "@supabase/supabase-js";
import { requireSupabasePublishableKey, resolveSupabaseUrl } from "@shared/supabaseUrl";

const localOnly = import.meta.env.VITE_FAITHSCROLL_LOCAL_ONLY === "1";
export const SUPABASE_URL = resolveSupabaseUrl(import.meta.env.VITE_SUPABASE_URL, localOnly);
export const SUPABASE_PUBLISHABLE_KEY = requireSupabasePublishableKey(import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);
export const FAITHSCROLL_API = `${SUPABASE_URL}/functions/v1/api`;

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
    flowType: "pkce",
  },
});
