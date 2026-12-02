/**
 * Android system chrome
 * =====================
 *
 * Native-only UI polish that cannot be expressed in CSS inside a WebView:
 * status/navigation bar colours and icon contrast follow the app theme.
 *
 * On the web every function is a no-op, so the same React tree runs everywhere.
 */

import { Capacitor, callNative } from "@/lib/native";

function isLightTheme(): boolean {
  if (typeof document === "undefined") return false;
  const root = document.documentElement;
  if (root.classList.contains("light")) return true;
  if (root.classList.contains("dark")) return false;
  return typeof window !== "undefined"
    ? !window.matchMedia?.("(prefers-color-scheme: dark)").matches
    : false;
}

function themeColors(): { background: string; lightIcons: boolean } {
  const lightIcons = isLightTheme();
  let background = lightIcons ? "#ffffff" : "#000000";
  try {
    const computed = getComputedStyle(document.body).backgroundColor;
    if (computed && computed !== "rgba(0, 0, 0, 0)" && computed !== "transparent") {
      background = computed;
    }
  } catch {
    /* ignore */
  }
  return { background, lightIcons };
}

/** Push the current theme to the Android system bars. No-op on the web. */
export async function applyAndroidSystemBars(): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || !Capacitor.isPluginAvailable("VireonSystem")) {
    return false;
  }
  const { background, lightIcons } = themeColors();
  try {
    await callNative(
      "VireonSystem",
      "setSystemBars",
      {
        statusBarColor: background,
        navigationBarColor: background,
        lightIcons,
      },
      { timeoutMs: 4_000 }
    );
    return true;
  } catch (err) {
    console.warn("[AndroidChrome] setSystemBars failed:", err);
    return false;
  }
}

/**
 * Keep the system bars in sync with runtime theme changes (manual toggle or
 * `prefers-color-scheme`). Returns a cleanup function.
 */
export function watchAndroidSystemBars(): () => void {
  if (!Capacitor.isNativePlatform() || typeof MutationObserver === "undefined") {
    return () => {};
  }

  let lastLight = isLightTheme();
  let scheduled = false;

  const sync = () => {
    if (scheduled) return;
    scheduled = true;
    // Coalesce multiple class mutations into one bridge call per frame.
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (cb: () => void) => setTimeout(cb, 16) as unknown as number;
    raf(() => {
      scheduled = false;
      const light = isLightTheme();
      if (light === lastLight) return;
      lastLight = light;
      void applyAndroidSystemBars();
    });
  };

  const observer = new MutationObserver(sync);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

  const media = typeof window !== "undefined" ? window.matchMedia?.("(prefers-color-scheme: dark)") : null;
  const onMediaChange = () => sync();
  media?.addEventListener?.("change", onMediaChange);

  void applyAndroidSystemBars();

  return () => {
    observer.disconnect();
    media?.removeEventListener?.("change", onMediaChange);
  };
}
