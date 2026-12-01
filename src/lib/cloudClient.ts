import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { safeStorage } from "./safeStorage";

// Resolved for both public and generated imports through the build/test aliases.
// Build-time env wins; otherwise fall back to the committed public project so a
// missing local `.env` can never throw during module evaluation and blank the
// whole app. A module-level throw here used to prevent React from mounting.
const FALLBACK_URL = "https://zehsxvunlwezknxdmmyn.supabase.co";
const FALLBACK_PUBLISHABLE_KEY = "sb_publishable_lvElEzgvqlL5cXdwkUQAoA_BnxtdNdD";

export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || FALLBACK_URL;
export const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || FALLBACK_PUBLISHABLE_KEY;

export const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    storage: safeStorage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: "pkce",
  },
});
