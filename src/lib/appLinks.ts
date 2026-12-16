/**
 * Public web build of VIERON AI Studio.
 *
 * The Android app is the offline-first product; this URL is the browser build
 * of the same UI, published so people can try it without installing anything.
 * Keep it in one place so Settings, the share sheet and the docs never drift.
 */
export const WEB_APP_URL = "https://rhythm-vieron-studio.lovable.app";

/** True when the current page is the hosted web build (not the bundled APK). */
export function isHostedWebBuild(): boolean {
  try {
    return typeof window !== "undefined" && window.location.origin.includes("rhythm-vieron-studio.lovable.app");
  } catch {
    return false;
  }
}

/** Copy text to the clipboard with a legacy fallback for older WebViews. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the textarea trick */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}
