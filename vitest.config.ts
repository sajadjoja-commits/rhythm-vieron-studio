import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react-swc";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    // APK artifact checks run separately after an Android build.
    exclude: ["src/services/packaging/__tests__/packagingVerification.test.ts"],
  },
  resolve: {
    alias: {
      "@/integrations/supabase/client": path.resolve(__dirname, "./src/lib/cloudClient.ts"),
      "../supabase/client": path.resolve(__dirname, "./src/lib/cloudClient.ts"),
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
