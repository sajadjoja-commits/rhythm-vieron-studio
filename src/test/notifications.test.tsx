import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const nativeMock = vi.hoisted(() => ({
  isNative: vi.fn(() => false),
  callNative: vi.fn(async (_plugin: string, _method: string, _args?: any) => ({}) as any),
}));

vi.mock("@/lib/native", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/native")>();
  return {
    ...actual,
    Capacitor: {
      ...(actual as any).Capacitor,
      isNativePlatform: nativeMock.isNative,
    },
    callNative: nativeMock.callNative,
  };
});

import {
  addDynamicNotification,
  clearReadNotifications,
  dismissNotification,
  getNotifications,
  isUnread,
  markAllRead,
  markRead,
  unreadCount,
} from "@/lib/notifications";
import {
  ensureNotificationChannel,
  getNotificationPermissionState,
  initNotifications,
  notifyLocalEvent,
  requestNotificationPermission,
  sendTestNotification,
} from "@/lib/notificationBootstrap";
import NotificationsBell from "@/components/NotificationsBell";

describe("notification center store", () => {
  beforeEach(() => {
    localStorage.clear();
    nativeMock.isNative.mockReturnValue(false);
    nativeMock.callNative.mockReset();
    nativeMock.callNative.mockResolvedValue({});
  });

  it("tracks read state, dismissals and dynamic notifications", () => {
    const initial = getNotifications();
    expect(initial.length).toBeGreaterThan(0);
    expect(unreadCount()).toBe(initial.length);

    markRead(initial[0].id);
    expect(isUnread(initial[0].id)).toBe(false);
    expect(unreadCount()).toBe(initial.length - 1);

    addDynamicNotification({
      id: "dyn-1",
      title: "حدث جديد",
      body: "تفاصيل",
      date: "2026-12-29",
      emoji: "✨",
      tag: "جديد",
    });
    expect(getNotifications()[0].id).toBe("dyn-1");
    expect(unreadCount()).toBe(initial.length);

    dismissNotification("dyn-1");
    expect(getNotifications().some((n) => n.id === "dyn-1")).toBe(false);

    markAllRead();
    expect(unreadCount()).toBe(0);

    // A dismissed static notification stays gone after reloads.
    const staticId = initial[1].id;
    dismissNotification(staticId);
    expect(getNotifications().some((n) => n.id === staticId)).toBe(false);

    // clearReadNotifications removes everything already read.
    clearReadNotifications();
    expect(getNotifications()).toHaveLength(0);
  });
});

describe("notification bootstrap", () => {
  beforeEach(() => {
    localStorage.clear();
    nativeMock.isNative.mockReturnValue(false);
    nativeMock.callNative.mockReset();
    nativeMock.callNative.mockResolvedValue({});
  });

  it("does nothing at startup when notifications are disabled", async () => {
    localStorage.setItem("vireon:notifications", "0");
    nativeMock.isNative.mockReturnValue(true);
    const stop = initNotifications();
    await Promise.resolve();
    expect(nativeMock.callNative).not.toHaveBeenCalled();
    stop();
  });

  it("creates the Android channel on startup for native builds", async () => {
    nativeMock.isNative.mockReturnValue(true);
    nativeMock.callNative.mockImplementation(async (plugin: string, method: string) => {
      if (plugin === "VireonUpdate" && method === "ensureChannel") return { success: true, created: true };
      return {};
    });
    const stop = initNotifications();
    await Promise.resolve();
    expect(nativeMock.callNative).toHaveBeenCalledWith(
      "VireonUpdate",
      "ensureChannel",
      {},
      expect.any(Object)
    );
    expect(await ensureNotificationChannel()).toBe(true);
    stop();
  });

  it("persists and broadcasts the permission outcome on request", async () => {
    nativeMock.isNative.mockReturnValue(true);
    nativeMock.callNative.mockResolvedValue({ granted: true });
    const listener = vi.fn();
    window.addEventListener("vireon_notification_permission_changed", listener);
    try {
      expect(getNotificationPermissionState()).toBe("prompt");
      const outcome = await requestNotificationPermission("startup");
      expect(outcome).toBe("granted");
      expect(nativeMock.callNative).toHaveBeenCalledWith(
        "VireonSystem",
        "requestNotificationPermission",
        {},
        expect.any(Object)
      );
      expect(localStorage.getItem("vireon:notifications_permission_v1")).toBe("granted");
      expect(localStorage.getItem("vireon:notifications_auto_prompted_v1")).toBe("1");
      expect(listener).toHaveBeenCalledTimes(1);
      expect(getNotificationPermissionState()).toBe("granted");
    } finally {
      window.removeEventListener("vireon_notification_permission_changed", listener);
    }
  });

  it("records local events in-app and mirrors them to the OS notification", async () => {
    nativeMock.isNative.mockReturnValue(true);
    nativeMock.callNative.mockImplementation(async (_plugin: string, method: string) => {
      if (method === "notify") return { shown: true };
      return {};
    });
    notifyLocalEvent({ id: "evt-1", title: "اكتمل التصدير", body: "الفيديو جاهز", emoji: "🎬" });
    expect(getNotifications()[0].id).toBe("evt-1");
    await Promise.resolve();
    expect(nativeMock.callNative).toHaveBeenCalledWith(
      "VireonUpdate",
      "notify",
      expect.objectContaining({ title: "اكتمل التصدير", body: "الفيديو جاهز", tag: "evt-1" }),
      expect.any(Object)
    );
  });

  it("sendTestNotification adds an in-app entry and reports the OS result", async () => {
    nativeMock.isNative.mockReturnValue(true);
    nativeMock.callNative.mockImplementation(async (_plugin: string, method: string) => {
      if (method === "notify") return { shown: true };
      return {};
    });
    const result = await sendTestNotification();
    expect(result).toEqual({ shown: true, inApp: true });
    expect(getNotifications()[0].title).toBe("VIERON");
  });
});

describe("NotificationsBell", () => {
  beforeEach(() => {
    localStorage.clear();
    nativeMock.isNative.mockReturnValue(false);
    nativeMock.callNative.mockReset();
    nativeMock.callNative.mockResolvedValue({});
  });

  afterEach(() => {
    cleanup();
  });

  it("shows the unread badge, marks all read on open and allows dismissing items", () => {
    addDynamicNotification({
      id: "bell-1",
      title: "إشعار تجريبي",
      body: "نص الإشعار",
      date: "2026-12-29",
      emoji: "🔔",
      tag: "جديد",
    });
    render(<NotificationsBell />);
    const bell = screen.getByRole("button", { name: "الإشعارات" });
    expect(bell.textContent).not.toBe("");

    fireEvent.click(bell);
    expect(screen.getByText("إشعار تجريبي")).toBeInTheDocument();
    expect(unreadCount()).toBe(0);

    fireEvent.click(screen.getAllByRole("button", { name: "حذف الإشعار" })[0]);
    expect(screen.queryByText("إشعار تجريبي")).not.toBeInTheDocument();
  });

  it("shows the denied-permission notice inside the bell", () => {
    localStorage.setItem("vireon:notifications_permission_v1", "denied");
    nativeMock.isNative.mockReturnValue(true);
    render(<NotificationsBell />);
    fireEvent.click(screen.getByRole("button", { name: "الإشعارات" }));
    expect(screen.getByText(/إشعارات النظام مرفوضة/)).toBeInTheDocument();
  });
});
