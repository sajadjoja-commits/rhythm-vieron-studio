import { Capacitor, callNative } from "@/lib/native";

/**
 * OS-level notifications (Android NotificationManager / browser Notification).
 *
 * Everything is best-effort and respects the in-app notifications setting:
 * a missing permission never breaks the app, the in-app notification center
 * still records the event. No push service or cloud account is involved.
 */

export type NotificationPermissionOutcome =
  | "granted"
  | "denied"
  | "prompted"
  | "unsupported";

export interface SystemNotificationPayload {
  title: string;
  body: string;
  tag?: string;
}

export function notificationsEnabledByUser(): boolean {
  try {
    return localStorage.getItem("vireon:notifications") !== "0";
  } catch {
    return true;
  }
}

/** Ask the OS/browser for notification permission. Never throws. */
export async function requestSystemNotificationPermission(): Promise<NotificationPermissionOutcome> {
  if (Capacitor.isNativePlatform()) {
    try {
      const result = await callNative(
        "VireonSystem",
        "requestNotificationPermission",
        {},
        { timeoutMs: 5_000 }
      );
      if (result?.granted === true) return "granted";
      if (result?.requested === true) return "prompted";
      return "denied";
    } catch {
      return "unsupported";
    }
  }

  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  try {
    if (Notification.permission === "granted") return "granted";
    if (Notification.permission === "denied") return "denied";
    const result = await Notification.requestPermission();
    return result === "granted" ? "granted" : result === "denied" ? "denied" : "prompted";
  } catch {
    return "unsupported";
  }
}

/** Show a system notification if the user enabled notifications and granted permission. */
export async function showSystemNotification(
  payload: SystemNotificationPayload
): Promise<{ shown: boolean; needsPermission?: boolean }> {
  if (!notificationsEnabledByUser()) return { shown: false };

  if (Capacitor.isNativePlatform()) {
    try {
      const result = await callNative(
        "VireonUpdate",
        "notify",
        {
          title: payload.title,
          body: payload.body,
          tag: payload.tag || "vireon-update",
        },
        { timeoutMs: 5_000 }
      );
      return {
        shown: result?.shown === true,
        needsPermission: result?.needsPermission === true,
      };
    } catch {
      return { shown: false };
    }
  }

  if (typeof window === "undefined" || !("Notification" in window)) {
    return { shown: false };
  }
  try {
    if (Notification.permission !== "granted") {
      return { shown: false, needsPermission: Notification.permission === "default" };
    }
    const notification = new Notification(payload.title, {
      body: payload.body,
      tag: payload.tag,
      icon: "/icon-192.png",
    });
    notification.onclick = () => {
      try {
        window.focus();
        notification.close();
      } catch {
        /* ignore */
      }
    };
    return { shown: true };
  } catch {
    return { shown: false };
  }
}
