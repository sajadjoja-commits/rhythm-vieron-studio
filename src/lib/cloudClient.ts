import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { safeStorage } from "./safeStorage";
import { resolveCloudConfiguration } from "./cloudConfiguration";

// Resolved for both public and generated imports through the build/test aliases.
// A complete env pair wins; otherwise the app's public managed-Cloud pair is
// used so a missing local `.env` can never throw during module evaluation and
// blank the whole app.
const configuration = resolveCloudConfiguration(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);
export const SUPABASE_URL = configuration.url;
export const SUPABASE_PUBLISHABLE_KEY = configuration.publishableKey;
export const supabase = createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    storage: safeStorage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: "pkce",
  },
});
