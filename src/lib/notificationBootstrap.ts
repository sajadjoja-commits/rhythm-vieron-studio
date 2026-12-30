import { Capacitor, callNative } from "@/lib/native";
import { addDynamicNotification, type AppNotification } from "@/lib/notifications";
import {
  notificationsEnabledByUser,
  requestSystemNotificationPermission,
  showSystemNotification,
  type NotificationPermissionOutcome,
} from "@/lib/systemNotifications";

/**
 * Local notification bootstrap.
 *
 * Called once at app startup when notifications are enabled:
 *  - creates the Android notification channel up-front (so the OS shows the
 *    channel in system settings even before the first update arrives);
 *  - asks Android 13+ for POST_NOTIFICATIONS once, remembering the choice;
 *  - never uses push services, cloud accounts or network calls.
 */

const PROMPTED_KEY = "vireon:notifications_auto_prompted_v1";
const PERMISSION_KEY = "vireon:notifications_permission_v1";

export type NotificationPermissionState =
  | NotificationPermissionOutcome
  | "prompt";

export function getNotificationPermissionState(): NotificationPermissionState {
  try {
    if (Capacitor.isNativePlatform()) {
      const stored = localStorage.getItem(PERMISSION_KEY);
      if (stored === "granted" || stored === "denied" || stored === "prompted") return stored;
      return "prompt";
    }
    if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
    if (Notification.permission === "granted") return "granted";
    if (Notification.permission === "denied") return "denied";
    return "prompt";
  } catch {
    return "unsupported";
  }
}

export async function requestNotificationPermission(
  source: "startup" | "settings" = "settings"
): Promise<NotificationPermissionOutcome> {
  const outcome = await requestSystemNotificationPermission();
  try {
    localStorage.setItem(PERMISSION_KEY, outcome);
    if (source === "startup") localStorage.setItem(PROMPTED_KEY, "1");
  } catch {
    /* storage unavailable */
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("vireon_notification_permission_changed", { detail: { outcome } })
    );
  }
  return outcome;
}

export async function ensureNotificationChannel(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const result = await callNative("VireonUpdate", "ensureChannel", {}, { timeoutMs: 3_000 });
    return result?.created === true || result?.success === true;
  } catch {
    return false;
  }
}

export interface LocalEventNotification {
  id: string;
  title: string;
  body: string;
  emoji?: string;
  tag?: AppNotification["tag"];
}

/** Records an event in the in-app center and mirrors it to the OS. */
export function notifyLocalEvent(event: LocalEventNotification): void {
  try {
    const notification: AppNotification = {
      id: event.id,
      title: event.title,
      body: event.body,
      date: new Date().toISOString().slice(0, 10),
      emoji: event.emoji || "🔔",
      tag: event.tag || "تحديث",
    };
    addDynamicNotification(notification);
    void showSystemNotification({
      title: notification.title,
      body: notification.body,
      tag: notification.id,
    });
  } catch {
    /* notifications are best-effort */
  }
}

export async function sendTestNotification(): Promise<{ shown: boolean; inApp: boolean }> {
  const title = "VIERON";
  const body = "الإشعارات تعمل بشكل صحيح 🔔";
  try {
    addDynamicNotification({
      id: `test-notification-${Date.now()}`,
      title,
      body,
      date: new Date().toISOString().slice(0, 10),
      emoji: "🔔",
      tag: "نصيحة",
    });
  } catch {
    /* ignore */
  }
  const result = await showSystemNotification({ title, body, tag: "vireon-test" });
  return { shown: result.shown, inApp: true };
}

/** Startup bootstrap. Returns a cleanup function. */
export function initNotifications(): () => void {
  if (typeof window === "undefined") return () => {};
  if (!notificationsEnabledByUser()) return () => {};

  const cleanups: Array<() => void> = [];

  if (Capacitor.isNativePlatform()) {
    void ensureNotificationChannel();
    const alreadyPrompted = (() => {
      try {
        return localStorage.getItem(PROMPTED_KEY) === "1";
      } catch {
        return true;
      }
    })();
    const isTest =
      typeof process !== "undefined" && (process as any)?.env?.NODE_ENV === "test";
    if (!alreadyPrompted && !isTest) {
      const timer = window.setTimeout(() => {
        void requestNotificationPermission("startup");
      }, 600);
      cleanups.push(() => window.clearTimeout(timer));
    }
  }

  const refreshChannel = () => {
    if (Capacitor.isNativePlatform()) void ensureNotificationChannel();
  };
  window.addEventListener("vireon_notifications_updated", refreshChannel);
  cleanups.push(() => window.removeEventListener("vireon_notifications_updated", refreshChannel));

  return () => {
    for (const cleanup of cleanups) {
      try {
        cleanup();
      } catch {
        /* ignore */
      }
    }
  };
}
