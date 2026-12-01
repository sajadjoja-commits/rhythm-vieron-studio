import { describe, it, expect } from "vitest";
import {
  supabase,
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY,
} from "@/integrations/supabase/client";

// Regression guard for the black screen: importing the Supabase client must
// never throw during module evaluation when VITE_SUPABASE_* is absent. The app
// imports this module from MediaContext, Index and AuthScreen, so a module-level
// throw prevented React from mounting anything at all.
describe("Supabase client bootstrap", () => {
  it("creates a usable client without build-time env vars instead of throwing", () => {
    expect(SUPABASE_URL).toMatch(/^https:\/\//);
    expect(SUPABASE_PUBLISHABLE_KEY.length).toBeGreaterThan(10);
    expect(supabase).toBeTruthy();
    expect(typeof supabase.from).toBe("function");
  });
});
