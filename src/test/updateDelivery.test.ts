import { beforeEach, describe, expect, it, vi } from "vitest";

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

import buildInfo from "@/build_info.json";
import { getNotifications } from "@/lib/notifications";
import {
  __resetUpdateDeliveryForTests,
  applyWebUpdate,
  checkForAppUpdate,
  describeUpdateStatus,
  downloadAppUpdate,
  getUpdateDeliveryState,
  initUpdateDelivery,
  installDownloadedUpdate,
  isAutoUpdateEnabled,
  recordAppUpdatedNotification,
  setAutoUpdateEnabled,
  subscribeUpdateDelivery,
} from "@/services/ota/updateDelivery";
import type { AppUpdateManifest } from "@/services/ota/ApkUpdateService";

function manifest(patch: Partial<AppUpdateManifest> = {}): AppUpdateManifest {
  return {
    available: true,
    supportedSdk: true,
    currentVersionName: "1.1.15",
    currentVersionCode: 25,
    versionName: "1.2.0",
    versionCode: 30,
    apkUrl: "https://example.com/VIERON-1.2.0.apk",
    sha256: "a".repeat(64),
    sizeBytes: 20 * 1024 * 1024,
    minSdk: 24,
    critical: false,
    publishedAt: "2026-12-27T00:00:00.000Z",
    notesAr: "تحسينات",
    notesEn: "Improvements",
    packageName: "com.vireon.ai",
    ...patch,
  };
}

const updateNotifications = () =>
  getNotifications().filter((n) => n.id.startsWith("app-update"));

describe("Automatic update delivery controller", () => {
  beforeEach(() => {
    __resetUpdateDeliveryForTests();
    localStorage.clear();
    localStorage.setItem("vireon:lang", "ar");
    vi.clearAllMocks();
    updateMock.isNative.mockReturnValue(true);
    updateMock.check.mockResolvedValue(manifest({ available: false, versionCode: 25, versionName: "1.1.15" }));
    updateMock.download.mockResolvedValue({
      success: true,
      path: "/cache/vireon-updates/VIERON-1.2.0.apk",
      bytes: 1024,
      sha256: "a".repeat(64),
      versionName: "1.2.0",
    });
    updateMock.install.mockResolvedValue({ started: true, needsPermission: false });
    updateMock.openInstallSettings.mockResolvedValue({ opened: true });
    systemNotifyMock.showSystemNotification.mockResolvedValue({ shown: true });
  });

  it("auto-checks, auto-downloads a verified build, notifies and de-duplicates repeats", async () => {
    updateMock.check.mockResolvedValue(manifest());
    updateMock.download.mockImplementation(async (_manifest, onProgress: any) => {
      onProgress?.({ ratio: 0.5, processed: 50, total: 100, stage: "download" });
      return {
        success: true,
        path: "/cache/vireon-updates/VIERON-1.2.0.apk",
        bytes: 100,
        sha256: "a".repeat(64),
        versionName: "1.2.0",
      };
    });

    const result = await checkForAppUpdate({ auto: true });
    expect(result.available).toBe(true);
    expect(result.downloaded).toBe(true);
    expect(updateMock.download).toHaveBeenCalledTimes(1);

    const state = getUpdateDeliveryState();
    expect(state.phase).toBe("ready");
    expect(state.downloadedPath).toContain("VIERON-1.2.0.apk");
    expect(state.downloadRatio).toBe(1);

    const notifications = updateNotifications();
    expect(notifications.map((n) => n.id)).toContain("app-update-ready-30");
    expect(notifications.find((n) => n.id === "app-update-ready-30")?.body).toContain("1.2.0");
    expect(notifications.some((n) => n.id === "app-update-available-30")).toBe(false);
    expect(systemNotifyMock.showSystemNotification).toHaveBeenCalledTimes(2);

    // A repeated background check for the same version stays quiet and does
    // not re-download the APK that is already verified and staged.
    await checkForAppUpdate({ auto: true });
    expect(updateMock.download).toHaveBeenCalledTimes(1);
    expect(systemNotifyMock.showSystemNotification).toHaveBeenCalledTimes(2);
    expect(updateNotifications()).toHaveLength(1);
  });

  it("offers minor in-place updates for the same version without treating them as new releases", async () => {
    updateMock.check.mockResolvedValue(
      manifest({
        releaseKind: "minor",
        inPlace: true,
        versionName: "1.1.16",
        versionCode: 26,
        currentVersionName: "1.1.16",
        currentVersionCode: 26,
        sha256: "b".repeat(64),
      })
    );
    const result = await checkForAppUpdate({ auto: false });
    expect(result.available).toBe(true);
    const state = getUpdateDeliveryState();
    expect(state.phase).toBe("available");
    expect(describeUpdateStatus(state, "ar")).toContain("تحديث صغير");
    expect(describeUpdateStatus(state, "en").toLowerCase()).toContain("in-place");
    const note = updateNotifications().find((n) => n.id === "app-update-available-26");
    expect(note?.title).toContain("تحديث صغير");
    expect(note?.body).toContain("1.1.16");

    // Downloading a refreshed APK for the same versionCode still replaces a
    // previously staged file because the hash changed.
    await downloadAppUpdate();
    expect(updateMock.download).toHaveBeenCalledTimes(1);
    await checkForAppUpdate({ auto: false });
    expect(getUpdateDeliveryState().phase).toBe("ready");
  });

  it("respects the automatic-updates setting and notifies on availability only", async () => {
    setAutoUpdateEnabled(false);
    expect(isAutoUpdateEnabled()).toBe(false);
    expect(localStorage.getItem("vireon:auto_update")).toBe("0");

    updateMock.check.mockResolvedValue(manifest());
    const result = await checkForAppUpdate({ auto: true });
    expect(result.available).toBe(true);
    expect(updateMock.download).not.toHaveBeenCalled();
    expect(getUpdateDeliveryState().phase).toBe("available");
    expect(updateNotifications().map((n) => n.id)).toContain("app-update-available-30");
    expect(describeUpdateStatus(getUpdateDeliveryState(), "en")).toContain("1.2.0");

    setAutoUpdateEnabled(true);
    expect(isAutoUpdateEnabled()).toBe(true);
  });

  it("reports up-to-date and honest errors without inventing success", async () => {
    updateMock.check.mockResolvedValue(manifest({ available: false, supportedSdk: true }));
    await checkForAppUpdate({ auto: true });
    expect(getUpdateDeliveryState().phase).toBe("uptodate");
    expect(getUpdateDeliveryState().upToDateReason).toBe("latest");
    expect(updateNotifications()).toHaveLength(0);

    updateMock.check.mockRejectedValue(
      Object.assign(new Error("offline"), { code: "UPDATE_MANIFEST_UNAVAILABLE" })
    );
    const failed = await checkForAppUpdate({ auto: true });
    expect(failed.phase).toBe("error");
    expect(getUpdateDeliveryState().errorCode).toBe("UPDATE_MANIFEST_UNAVAILABLE");
    expect(describeUpdateStatus(getUpdateDeliveryState(), "ar")).toContain("ملف التحديث");
    expect(describeUpdateStatus(getUpdateDeliveryState(), "en").toLowerCase()).toContain("manifest");
  });

  it("handles install permission and finish-install state transitions", async () => {
    updateMock.check.mockResolvedValue(manifest());
    await checkForAppUpdate({ auto: false });
    await downloadAppUpdate();
    expect(getUpdateDeliveryState().phase).toBe("ready");

    updateMock.install.mockResolvedValueOnce({ started: false, needsPermission: true });
    const waiting = await installDownloadedUpdate();
    expect(waiting.needsPermission).toBe(true);
    expect(updateMock.openInstallSettings).toHaveBeenCalledTimes(1);
    expect(getUpdateDeliveryState().phase).toBe("ready");
    expect(getUpdateDeliveryState().needsInstallPermission).toBe(true);
    expect(describeUpdateStatus(getUpdateDeliveryState(), "ar")).toContain("غير معروفة");

    updateMock.install.mockResolvedValueOnce({ started: true, needsPermission: false });
    await installDownloadedUpdate();
    expect(updateMock.install).toHaveBeenCalledWith(
      "/cache/vireon-updates/VIERON-1.2.0.apk"
    );
    expect(getUpdateDeliveryState().phase).toBe("installing");
    expect(describeUpdateStatus(getUpdateDeliveryState(), "ar")).toContain("نافذة النظام");
  });

  it("shows an in-app and system notification when the running build changed", () => {
    localStorage.setItem("vireon:last_version_v1", "1.1.14#24");
    const listener = vi.fn();
    const unsubscribe = subscribeUpdateDelivery(listener);
    recordAppUpdatedNotification();

    expect(localStorage.getItem("vireon:last_version_v1")).toBe(
      `${buildInfo.native}#${buildInfo.build}`
    );
    const updated = getNotifications().find((n) => n.id.startsWith("app-updated-"));
    expect(updated).toBeTruthy();
    expect(updated?.title).toContain(buildInfo.native);
    expect(systemNotifyMock.showSystemNotification).toHaveBeenCalledTimes(1);

    recordAppUpdatedNotification();
    expect(getNotifications().filter((n) => n.id.startsWith("app-updated-"))).toHaveLength(1);
    expect(systemNotifyMock.showSystemNotification).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("reacts to PWA service-worker update events and web update checks", async () => {
    updateMock.isNative.mockReturnValue(false);
    const stop = initUpdateDelivery();
    window.dispatchEvent(new Event("vireon_pwa_update_available"));
    expect(getUpdateDeliveryState().phase).toBe("web-ready");
    expect(getNotifications().map((n) => n.id)).toContain("app-update-web");
    expect(systemNotifyMock.showSystemNotification).toHaveBeenCalled();
    stop();

    __resetUpdateDeliveryForTests();
    localStorage.clear();
    localStorage.setItem("vireon:lang", "ar");
    updateMock.isNative.mockReturnValue(false);
    const check = await checkForAppUpdate({ auto: true });
    expect(check.phase).toBe("uptodate");
    expect(getUpdateDeliveryState().upToDateReason).toBe("no_worker");
    expect(describeUpdateStatus(getUpdateDeliveryState(), "en")).toContain("No web update layer");
  });

  it("uses reload as the web apply action", () => {
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...original, reload },
    });
    try {
      applyWebUpdate();
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: original });
    }
  });
});
