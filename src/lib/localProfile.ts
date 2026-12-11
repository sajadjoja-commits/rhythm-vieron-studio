/**
 * Local creator profile.
 *
 * Vireon has no accounts or sign-in. Everything runs on the device, so the
 * only identity we need is a display name used on published templates and in
 * the account sheet. It lives in localStorage (synchronous, tiny, always
 * available before the first frame).
 */

const PROFILE_KEY = "vireon:local-profile";

export interface LocalProfile {
  name: string;
  /** Optional data-URL avatar chosen from the device. */
  avatar?: string;
}

const DEFAULT_PROFILE: LocalProfile = { name: "" };

export function getLocalProfile(): LocalProfile {
  if (typeof localStorage === "undefined") return { ...DEFAULT_PROFILE };
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return { ...DEFAULT_PROFILE };
    const parsed = JSON.parse(raw);
    return {
      name: typeof parsed?.name === "string" ? parsed.name : "",
      avatar: typeof parsed?.avatar === "string" ? parsed.avatar : undefined,
    };
  } catch {
    return { ...DEFAULT_PROFILE };
  }
}

export function saveLocalProfile(profile: LocalProfile): LocalProfile {
  const next: LocalProfile = {
    name: profile.name.trim().slice(0, 60),
    avatar: profile.avatar,
  };
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(next));
  } catch {
    // Storage can be full or blocked; the caller still gets the new value.
  }
  return next;
}

export function getLocalCreatorName(fallback = "Vireon Creator"): string {
  const name = getLocalProfile().name;
  return name || fallback;
}
