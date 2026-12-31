import "react-native-url-polyfill/auto";
import { createClient, type SupportedStorage } from "@supabase/supabase-js";
import * as SecureStore from "expo-secure-store";
import { requireSupabasePublishableKey, resolveSupabaseUrl } from "../../../shared/supabaseUrl";

const localOnly = process.env.EXPO_PUBLIC_FAITHSCROLL_LOCAL_ONLY === "1";
export const SUPABASE_URL = resolveSupabaseUrl(process.env.EXPO_PUBLIC_SUPABASE_URL, localOnly);
export const SUPABASE_PUBLISHABLE_KEY = requireSupabasePublishableKey(process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
export const FAITHSCROLL_API = `${SUPABASE_URL}/functions/v1/api`;
const CHUNK_SIZE = 1800;
const storage: SupportedStorage = {
  async getItem(key) {
    const countRaw = await SecureStore.getItemAsync(`${key}.parts`);
    if (!countRaw) return SecureStore.getItemAsync(key);
    const count = Number(countRaw);
    if (!Number.isInteger(count) || count < 1 || count > 32) return null;
    const parts = await Promise.all(Array.from({ length: count }, (_, i) => SecureStore.getItemAsync(`${key}.${i}`)));
    if (parts.some((p) => p === null)) return null;
    return parts.join("");
  },
  async setItem(key, value) {
    await this.removeItem(key);
    if (value.length <= CHUNK_SIZE) return SecureStore.setItemAsync(key, value);
    const parts = Array.from({ length: Math.ceil(value.length / CHUNK_SIZE) }, (_, i) => value.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE));
    for (let i = 0; i < parts.length; i++) await SecureStore.setItemAsync(`${key}.${i}`, parts[i]);
    await SecureStore.setItemAsync(`${key}.parts`, String(parts.length));
  },
  async removeItem(key) {
    const countRaw = await SecureStore.getItemAsync(`${key}.parts`);
    const count = Number(countRaw || 0);
    if (Number.isInteger(count) && count > 0 && count <= 32) {
      await Promise.all(Array.from({ length: count }, (_, i) => SecureStore.deleteItemAsync(`${key}.${i}`)));
    }
    await Promise.all([SecureStore.deleteItemAsync(`${key}.parts`), SecureStore.deleteItemAsync(key)]);
  },
};

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { storage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false, flowType: "pkce" },
});
