import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const updateMock = vi.hoisted(() => ({
  isNative: vi.fn(),
  check: vi.fn(),
  download: vi.fn(),
  install: vi.fn(),
  openInstallSettings: vi.fn(),
}));

const systemNotifyMock = vi.hoisted(() => ({
  requestSystemNotificationPermission: vi.fn(async () => "granted"),
  showSystemNotification: vi.fn(async () => ({ shown: true })),
}));

vi.mock("@/services/ota/ApkUpdateService", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return { ...actual, AppUpdateService: updateMock };
});
vi.mock("@/lib/systemNotifications", () => systemNotifyMock);

import SettingsScreen from "@/components/SettingsScreen";
import {
  __resetUpdateDeliveryForTests,
  getUpdateDeliveryState,
} from "@/services/ota/updateDelivery";

const manifest = {
  available: true,
  supportedSdk: true,
  currentVersionName: "1.1.15",
  currentVersionCode: 25,
  versionName: "1.2.0",
  versionCode: 30,
  apkUrl: "https://example.com/VIERON-1.2.0.apk",
  sha256: "b".repeat(64),
  sizeBytes: 20 * 1024 * 1024,
  minSdk: 24,
  critical: false,
  publishedAt: "2026-12-27T00:00:00.000Z",
  notesAr: "تحسينات الإصدار",
  notesEn: "Release improvements",
  packageName: "com.vireon.ai",
};

describe("Settings update controls", () => {
  beforeEach(() => {
    cleanup();
    __resetUpdateDeliveryForTests();
    localStorage.clear();
    localStorage.setItem("vireon:lang", "ar");
    vi.clearAllMocks();
    updateMock.isNative.mockReturnValue(true);
    updateMock.check.mockResolvedValue(manifest);
    updateMock.download.mockResolvedValue({
      success: true,
      path: "/cache/vireon-updates/VIERON-1.2.0.apk",
      bytes: 100,
      sha256: manifest.sha256,
      versionName: "1.2.0",
    });
    updateMock.install.mockResolvedValue({ started: true, needsPermission: false });
    updateMock.openInstallSettings.mockResolvedValue({ opened: true });
    systemNotifyMock.showSystemNotification.mockResolvedValue({ shown: true });
  });

  it("toggles automatic updates and walks check -> download -> install through the button", async () => {
    render(<SettingsScreen />);

    const toggle = screen.getByTestId("auto-update-toggle");
    expect(localStorage.getItem("vireon:auto_update")).toBeNull();
    expect(toggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(toggle);
    expect(localStorage.getItem("vireon:auto_update")).toBe("0");
    expect(toggle).toHaveAttribute("aria-checked", "false");

    // Manual check with auto-update off: finds the release and offers download.
    const action = screen.getByTestId("update-action-button");
    fireEvent.click(action);
    await waitFor(() => expect(screen.getByText(/الإصدار 1\.2\.0 متاح/)).toBeInTheDocument());
    expect(updateMock.check).toHaveBeenCalledTimes(1);
    expect(updateMock.download).not.toHaveBeenCalled();
    expect(action.textContent).toContain("تنزيل");
    expect(screen.getByText("تحسينات الإصدار")).toBeInTheDocument();

    // Download via the same button, then install.
    fireEvent.click(action);
    await waitFor(() => expect(updateMock.download).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(getUpdateDeliveryState().phase).toBe("ready"));
    expect(action.textContent).toContain("تثبيت");
    expect(screen.getByText(/تم التنزيل والتحقق/)).toBeInTheDocument();

    fireEvent.click(action);
    await waitFor(() => expect(updateMock.install).toHaveBeenCalledWith("/cache/vireon-updates/VIERON-1.2.0.apk"));
    await waitFor(() => expect(screen.getByText(/نافذة النظام/)).toBeInTheDocument());
    expect(getUpdateDeliveryState().phase).toBe("installing");
  });

  it("requests notification permission when notifications are switched on", async () => {
    localStorage.setItem("vireon:notifications", "0");
    render(<SettingsScreen />);
    const toggle = screen.getByText("الإشعارات").closest("button")!;
    fireEvent.click(toggle);
    expect(localStorage.getItem("vireon:notifications")).toBe("1");
    expect(systemNotifyMock.requestSystemNotificationPermission).toHaveBeenCalledTimes(1);
  });

  it("sends a test notification from Settings and reports the result", async () => {
    render(<SettingsScreen />);
    const button = screen.getByTestId("test-notification-button");
    fireEvent.click(button);
    await waitFor(() =>
      expect(screen.getByTestId("test-notification-status").textContent).toContain(
        "تم إرسال الإشعار التجريبي"
      )
    );
    expect(systemNotifyMock.showSystemNotification).toHaveBeenCalledWith(
      expect.objectContaining({ title: "VIERON", tag: "vireon-test" })
    );
  });

  it("explains that notifications must be enabled before testing", async () => {
    localStorage.setItem("vireon:notifications", "0");
    render(<SettingsScreen />);
    fireEvent.click(screen.getByTestId("test-notification-button"));
    expect(screen.getByTestId("test-notification-status").textContent).toContain(
      "فعّل الإشعارات أولاً"
    );
    expect(systemNotifyMock.showSystemNotification).not.toHaveBeenCalled();
  });
});
