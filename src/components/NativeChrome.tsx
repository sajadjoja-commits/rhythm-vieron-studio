import { useEffect } from "react";
import { watchAndroidSystemBars } from "@/lib/native/androidChrome";

/**
 * Android-only chrome controller. Mounted once at the app root; renders
 * nothing. Keeping it separate from the Web UI means the Android shell can
 * evolve (edge-to-edge, dynamic bars, native navigation) without touching the
 * shared screens.
 */
export default function NativeChrome() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    return watchAndroidSystemBars();
  }, []);
  return null;
}
