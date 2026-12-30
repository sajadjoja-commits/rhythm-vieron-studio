import buildInfo from "@/build_info.json";
import { getLang } from "@/lib/i18n";
import { addDynamicNotification, removeDynamicNotification } from "@/lib/notifications";
import { showSystemNotification } from "@/lib/systemNotifications";
import {
  AppUpdateService,
  describeUpdateError,
  formatBytes,
  type AppUpdateDownloadResult,
  type AppUpdateManifest,
} from "@/services/ota/ApkUpdateService";

/**
 * Automatic update delivery (Android APK updater + PWA service worker).
 *
 * The controller is shared by the startup bootstrap and the Settings screen so
 * a background check or download started at launch is immediately visible in
 * Settings. It never uploads anything: it only fetches the public manifest /
 * service worker and records notifications locally.
 */

export const AUTO_UPDATE_STORAGE_KEY = "vireon:auto_update";
export const UPDATE_STATE_STORAGE_KEY = "vireon:update:state_v1";
export const LAST_VERSION_STORAGE_KEY = "vireon:last_version_v1";
const NOTIFIED_KEY = "vireon:update:notified_v1";
const CHECK_INTERVAL_MS = 30 * 60 * 1000;
const FOREGROUND_RECHECK_MS = 5 * 60 * 1000;

export type UpdatePhase =
  | "idle"
  | "checking"
  | "uptodate"
  | "available"
  | "downloading"
  | "ready"
  | "installing"
  | "error"
  | "web-ready";

export type UpToDateReason = "latest" | "sdk" | "no_worker" | "no_registration" | null;

export interface UpdateDeliveryState {
  phase: UpdatePhase;
  manifest: AppUpdateManifest | null;
  downloadedPath: string | null;
  downloadRatio: number;
  errorCode: string | null;
  errorMessage: string | null;
  checkedAt: number | null;
  upToDateReason: UpToDateReason;
  needsInstallPermission: boolean;
}

export interface CheckUpdateOptions {
  /** When true and auto-update is enabled, an available APK is downloaded automatically. */
  auto?: boolean;
  manifestUrl?: string;
}

export interface CheckUpdateResult {
  available: boolean;
  supportedSdk?: boolean;
  manifest?: AppUpdateManifest;
  downloaded?: boolean;
  phase: UpdatePhase;
  errorCode?: string | null;
}

const initialState = (): UpdateDeliveryState => ({
  phase: "idle",
  manifest: null,
  downloadedPath: null,
  downloadRatio: 0,
  errorCode: null,
  errorMessage: null,
  checkedAt: null,
  upToDateReason: null,
  needsInstallPermission: false,
});

function readStorage(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch {
    /* storage full / unavailable — state still works in memory */
  }
}

function loadState(): UpdateDeliveryState {
  const raw = readStorage(UPDATE_STATE_STORAGE_KEY);
  if (!raw) return initialState();
  try {
    const parsed = JSON.parse(raw) as Partial<UpdateDeliveryState>;
    if (!parsed || typeof parsed !== "object") return initialState();
    const base = initialState();
    let phase = (parsed.phase as UpdatePhase) || "idle";
    const manifest =
      parsed.manifest && typeof parsed.manifest === "object"
        ? (parsed.manifest as AppUpdateManifest)
        : null;
    const downloadedPath = typeof parsed.downloadedPath === "string" ? parsed.downloadedPath : null;
    // A process killed mid-check/download/install must not stick forever.
    if (phase === "checking" || phase === "downloading") phase = "idle";
    if (phase === "installing") phase = downloadedPath ? "ready" : "idle";
    return {
      ...base,
      phase,
      manifest,
      downloadedPath,
      downloadRatio:
        typeof parsed.downloadRatio === "number" && Number.isFinite(parsed.downloadRatio)
          ? Math.min(1, Math.max(0, parsed.downloadRatio))
          : phase === "ready"
            ? 1
            : 0,
      errorCode: typeof parsed.errorCode === "string" ? parsed.errorCode : null,
      errorMessage: typeof parsed.errorMessage === "string" ? parsed.errorMessage : null,
      checkedAt: typeof parsed.checkedAt === "number" ? parsed.checkedAt : null,
      upToDateReason: (parsed.upToDateReason as UpToDateReason) ?? null,
      needsInstallPermission: parsed.needsInstallPermission === true,
    };
  } catch {
    return initialState();
  }
}

let state: UpdateDeliveryState = loadState();
const listeners = new Set<() => void>();
let checkInFlight: Promise<CheckUpdateResult> | null = null;
let downloadInFlight: Promise<AppUpdateDownloadResult> | null = null;

function persistState(): void {
  try {
    writeStorage(UPDATE_STATE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

function setState(patch: Partial<UpdateDeliveryState>): void {
  state = { ...state, ...patch };
  persistState();
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* a broken subscriber must not break update delivery */
    }
  }
}

export function getUpdateDeliveryState(): UpdateDeliveryState {
  return state;
}

export function subscribeUpdateDelivery(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isAutoUpdateEnabled(): boolean {
  return readStorage(AUTO_UPDATE_STORAGE_KEY) !== "0";
}

export function setAutoUpdateEnabled(enabled: boolean): void {
  writeStorage(AUTO_UPDATE_STORAGE_KEY, enabled ? "1" : "0");
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("vireon_auto_update_changed", { detail: { enabled } }));
  }
}

function langIsEn(): boolean {
  try {
    return getLang() === "en";
  } catch {
    return false;
  }
}

function bi(ar: string, en: string): string {
  return langIsEn() ? en : ar;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function readNotified(): string[] {
  const raw = readStorage(NOTIFIED_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

/** Returns true only the first time the key is seen, so updates don't spam. */
function markNotifiedOnce(key: string): boolean {
  const list = readNotified();
  if (list.includes(key)) return false;
  list.push(key);
  writeStorage(NOTIFIED_KEY, JSON.stringify(list.slice(-80)));
  return true;
}

function notifyUpdate(
  key: string,
  notificationId: string,
  title: string,
  body: string,
  emoji: string,
  removeNotificationId?: string
): void {
  try {
    if (!markNotifiedOnce(key)) return;
    if (removeNotificationId) removeDynamicNotification(removeNotificationId);
    addDynamicNotification({
      id: notificationId,
      title,
      body,
      date: today(),
      emoji,
      tag: "تحديث",
    });
    void showSystemNotification({ title, body, tag: notificationId });
  } catch {
    /* notifications are best-effort */
  }
}

function clearErrorPatch(): Partial<UpdateDeliveryState> {
  return { errorCode: null, errorMessage: null };
}

function errorPatch(err: any): Partial<UpdateDeliveryState> {
  const code = typeof err?.code === "string" ? err.code : null;
  return {
    errorCode: code,
    errorMessage: err?.message ? String(err.message) : null,
  };
}

function markWebUpdateReady(): void {
  const key = `web:${(buildInfo as any).fingerprint || (buildInfo as any).web || "unknown"}`;
  setState({
    phase: "web-ready",
    manifest: null,
    checkedAt: Date.now(),
    errorCode: null,
    errorMessage: null,
    upToDateReason: null,
  });
  notifyUpdate(
    key,
    "app-update-web",
    bi("تحديث جديد جاهز", "A new update is ready"),
    bi(
      "نسخة جديدة من VIERON جاهزة. افتح الإعدادات واضغط «إعادة تحميل» لتطبيقها.",
      "A new VIERON build is ready. Open Settings and tap “Reload” to apply it."
    ),
    "🔄"
  );
}

async function doCheck(options: CheckUpdateOptions): Promise<CheckUpdateResult> {
  const previous = state;
  if (previous.phase === "downloading") {
    return { available: true, manifest: previous.manifest ?? undefined, phase: previous.phase };
  }
  setState({
    phase: "checking",
    ...clearErrorPatch(),
    needsInstallPermission: false,
  });

  try {
    if (AppUpdateService.isNative()) {
      const manifest = await AppUpdateService.check(options.manifestUrl);

      if (!manifest.available) {
        setState({
          phase: "uptodate",
          manifest: null,
          downloadedPath: null,
          downloadRatio: 0,
          checkedAt: Date.now(),
          upToDateReason: manifest.supportedSdk ? "latest" : "sdk",
        });
        return {
          available: false,
          supportedSdk: manifest.supportedSdk,
          manifest,
          phase: "uptodate",
        };
      }

      const alreadyReady =
        previous.phase === "ready" &&
        previous.manifest?.versionCode === manifest.versionCode &&
        previous.manifest?.sha256 === manifest.sha256 &&
        Boolean(previous.downloadedPath);
      setState({
        phase: alreadyReady ? "ready" : "available",
        manifest,
        downloadedPath: alreadyReady ? previous.downloadedPath : null,
        downloadRatio: alreadyReady ? 1 : 0,
        checkedAt: Date.now(),
        upToDateReason: null,
        needsInstallPermission: false,
      });

      const isInPlace = manifest.releaseKind === "minor" || manifest.inPlace === true;
      notifyUpdate(
        `available:${manifest.versionCode}:${manifest.sha256}`,
        `app-update-available-${manifest.versionCode}`,
        isInPlace
          ? bi(`تحديث صغير متاح (${manifest.versionName})`, `Minor update available (${manifest.versionName})`)
          : bi(`تحديث جديد متاح (${manifest.versionName})`, `New update available (${manifest.versionName})`),
        isInPlace
          ? bi(
              `تم تحديث الإصدار ${manifest.versionName} في مكانه (${formatBytes(manifest.sizeBytes)}). افتح الإعدادات لتثبيت التحديث.`,
              `Version ${manifest.versionName} was refreshed in place (${formatBytes(manifest.sizeBytes)}). Open Settings to install it.`
            )
          : bi(
              `الإصدار ${manifest.versionName} نزل (${formatBytes(manifest.sizeBytes)}). افتح الإعدادات للتحديث.`,
              `Version ${manifest.versionName} is out (${formatBytes(manifest.sizeBytes)}). Open Settings to update.`
            ),
        "⬆️"
      );

      if (options.auto && isAutoUpdateEnabled() && !alreadyReady) {
        try {
          const downloaded = await downloadAppUpdate();
          return {
            available: true,
            supportedSdk: manifest.supportedSdk,
            manifest,
            downloaded: Boolean(downloaded),
            phase: getUpdateDeliveryState().phase,
          };
        } catch (err) {
          return {
            available: true,
            supportedSdk: manifest.supportedSdk,
            manifest,
            downloaded: false,
            phase: "error",
            errorCode: typeof (err as any)?.code === "string" ? (err as any).code : null,
          };
        }
      }

      return {
        available: true,
        supportedSdk: manifest.supportedSdk,
        manifest,
        phase: getUpdateDeliveryState().phase,
      };
    }

    // Web / PWA: ask the registered Service Worker whether a new build is waiting.
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      setState({
        phase: "uptodate",
        manifest: null,
        checkedAt: Date.now(),
        upToDateReason: "no_worker",
      });
      return { available: false, phase: "uptodate" };
    }

    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) {
      setState({
        phase: "uptodate",
        manifest: null,
        checkedAt: Date.now(),
        upToDateReason: "no_registration",
      });
      return { available: false, phase: "uptodate" };
    }

    await registration.update();
    if (registration.waiting || registration.installing) {
      markWebUpdateReady();
      return { available: true, phase: "web-ready" };
    }

    setState({
      phase: "uptodate",
      manifest: null,
      checkedAt: Date.now(),
      upToDateReason: "latest",
    });
    return { available: false, phase: "uptodate" };
  } catch (err: any) {
    setState({
      phase: "error",
      ...errorPatch(err),
      checkedAt: Date.now(),
    });
    return {
      available: false,
      phase: "error",
      errorCode: typeof err?.code === "string" ? err.code : null,
    };
  }
}

export function checkForAppUpdate(options: CheckUpdateOptions = {}): Promise<CheckUpdateResult> {
  if (checkInFlight) return checkInFlight;
  checkInFlight = doCheck(options).finally(() => {
    checkInFlight = null;
  });
  return checkInFlight;
}

export function downloadAppUpdate(): Promise<AppUpdateDownloadResult> {
  if (downloadInFlight) return downloadInFlight;
  const manifest = state.manifest;
  if (!manifest || !AppUpdateService.isNative()) {
    return Promise.reject(
      Object.assign(new Error("No Android update manifest to download"), { code: "UPDATE_BAD_ARGS" })
    );
  }

  setState({
    phase: "downloading",
    downloadRatio: 0,
    needsInstallPermission: false,
    ...clearErrorPatch(),
  });

  downloadInFlight = (async () => {
    try {
      const result = await AppUpdateService.download(manifest, (progress) => {
        if (typeof progress.ratio === "number" && Number.isFinite(progress.ratio)) {
          setState({ downloadRatio: Math.min(1, Math.max(0, progress.ratio)) });
        }
      });
      setState({
        phase: "ready",
        downloadedPath: result.path,
        downloadRatio: 1,
        ...clearErrorPatch(),
      });
      notifyUpdate(
        `ready:${manifest.versionCode}:${manifest.sha256}`,
        `app-update-ready-${manifest.versionCode}`,
        bi("التحديث جاهز للتثبيت", "Update ready to install"),
        bi(
          `تم تنزيل ${manifest.versionName} والتحقق من بصمته. اضغط «تثبيت» لإكمال التحديث.`,
          `${manifest.versionName} was downloaded and verified. Tap “Install” to finish updating.`
        ),
        "✅",
        `app-update-available-${manifest.versionCode}`
      );
      return result;
    } catch (err: any) {
      setState({
        phase: "error",
        ...errorPatch(err),
      });
      throw err;
    } finally {
      downloadInFlight = null;
    }
  })();
  return downloadInFlight;
}

export async function installDownloadedUpdate(): Promise<{
  started: boolean;
  needsPermission: boolean;
}> {
  const path = state.downloadedPath;
  if (!path) {
    const err = Object.assign(new Error("The update file is gone"), {
      code: "UPDATE_NOT_DOWNLOADED",
    });
    setState({ phase: "error", ...errorPatch(err) });
    throw err;
  }

  try {
    const result = await AppUpdateService.install(path);
    if (result.needsPermission) {
      try {
        await AppUpdateService.openInstallSettings();
      } catch {
        /* the settings screen is optional; the message still explains the step */
      }
      setState({
        phase: "ready",
        needsInstallPermission: true,
        ...clearErrorPatch(),
      });
      return result;
    }
    setState({
      phase: "installing",
      needsInstallPermission: false,
      ...clearErrorPatch(),
    });
    return result;
  } catch (err: any) {
    setState({
      phase: "error",
      ...errorPatch(err),
    });
    throw err;
  }
}

export function applyWebUpdate(): void {
  if (typeof window !== "undefined") window.location.reload();
}

/** Returns the localized status line for the Settings update card. */
export function describeUpdateStatus(
  snapshot: UpdateDeliveryState,
  lang: "ar" | "en"
): string | null {
  const ar = lang !== "en";
  if (snapshot.phase === "error") {
    if (snapshot.errorCode) return describeUpdateError(snapshot.errorCode, lang);
    if (snapshot.errorMessage) return snapshot.errorMessage;
    return describeUpdateError(undefined, lang);
  }
  switch (snapshot.phase) {
    case "checking":
      return ar ? "جاري فحص التحديثات…" : "Checking for updates…";
    case "uptodate":
      if (snapshot.upToDateReason === "sdk") {
        return ar
          ? "أحدث إصدار يتطلب نسخة أندرويد أحدث"
          : "The latest build needs a newer Android version";
      }
      if (snapshot.upToDateReason === "no_worker") {
        return ar ? "لا يوجد تحديث ويب مفعّل في هذا المتصفح" : "No web update layer in this browser";
      }
      if (snapshot.upToDateReason === "no_registration") {
        return ar ? "لا يوجد Service Worker مسجّل" : "No service worker registered";
      }
      return AppUpdateService.isNative()
        ? ar
          ? `أنت على أحدث إصدار (${buildInfo.native})`
          : `You are on the latest build (${buildInfo.native})`
        : ar
          ? "أنت على أحدث نسخة ويب"
          : "You are on the latest web build";
    case "available":
      if (!snapshot.manifest) return null;
      if (snapshot.manifest.releaseKind === "minor" || snapshot.manifest.inPlace === true) {
        return ar
          ? `تحديث صغير داخل الإصدار ${snapshot.manifest.versionName} متاح (${formatBytes(snapshot.manifest.sizeBytes)})`
          : `Minor in-place update for ${snapshot.manifest.versionName} is available (${formatBytes(snapshot.manifest.sizeBytes)})`;
      }
      return ar
        ? `الإصدار ${snapshot.manifest.versionName} متاح (${formatBytes(snapshot.manifest.sizeBytes)})`
        : `Version ${snapshot.manifest.versionName} is available (${formatBytes(snapshot.manifest.sizeBytes)})`;
    case "downloading":
      return ar
        ? `جاري تنزيل التحديث والتحقق من البصمة… ${Math.round(snapshot.downloadRatio * 100)}%`
        : `Downloading and verifying the update… ${Math.round(snapshot.downloadRatio * 100)}%`;
    case "ready":
      if (snapshot.needsInstallPermission) {
        return ar
          ? "اسمح بـ«تثبيت تطبيقات غير معروفة» لهذا التطبيق ثم اضغط تثبيت مرة أخرى"
          : 'Allow "install unknown apps" for VIERON, then tap install again';
      }
      return ar
        ? `تم التنزيل والتحقق${snapshot.manifest ? ` (${snapshot.manifest.versionName})` : ""}. اضغط تثبيت.`
        : `Downloaded and verified${snapshot.manifest ? ` (${snapshot.manifest.versionName})` : ""}. Tap install.`;
    case "installing":
      return ar ? "أكمل التثبيت من نافذة النظام" : "Finish the install in the system dialog";
    case "web-ready":
      return ar
        ? "نسخة جديدة جاهزة — أعد تحميل الصفحة لتطبيقها"
        : "A new build is ready — reload to apply it";
    default:
      return null;
  }
}

/** Records a notification the first time the app runs on a different build. */
export function recordAppUpdatedNotification(): void {
  const currentVersion = `${(buildInfo as any).native || "web"}#${(buildInfo as any).build || "0"}`;
  const previous = readStorage(LAST_VERSION_STORAGE_KEY);
  writeStorage(LAST_VERSION_STORAGE_KEY, currentVersion);
  if (!previous || previous === currentVersion) return;

  const versionName = (buildInfo as any).native || currentVersion;
  const title = bi(`تم تحديث VIERON إلى ${versionName}`, `VIERON updated to ${versionName}`);
  const body = bi("تم تثبيت الإصدار الجديد بنجاح. تصفح «الجديد» لمعرفة التحسينات.", "The new build is installed. Open the bell to see what's new.");
  addDynamicNotification({
    id: `app-updated-${versionName}-${(buildInfo as any).build || "0"}`,
    title,
    body,
    date: today(),
    emoji: "🎉",
    tag: "تحديث",
  });
  void showSystemNotification({ title, body, tag: `app-updated-${versionName}` });
}

/**
 * Called once at app startup. Registers automatic checks (launch, foreground,
 * periodic, network reconnect, service-worker update events) and records an
 * "app updated" notification when the running build changed.
 */
export function initUpdateDelivery(): () => void {
  if (typeof window === "undefined") return () => {};
  try {
    recordAppUpdatedNotification();
  } catch {
    /* ignore */
  }

  const cleanups: Array<() => void> = [];

  const onWebUpdate = () => {
    try {
      markWebUpdateReady();
    } catch {
      /* ignore */
    }
  };
  window.addEventListener("vireon_pwa_update_available", onWebUpdate);
  cleanups.push(() => window.removeEventListener("vireon_pwa_update_available", onWebUpdate));

  const runAutoCheck = () => {
    if (!isAutoUpdateEnabled()) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    void checkForAppUpdate({ auto: true });
  };

  const isTest =
    typeof process !== "undefined" && (process as any)?.env?.NODE_ENV === "test";
  if (!isTest) {
    const initialTimer = window.setTimeout(runAutoCheck, 2500);
    cleanups.push(() => window.clearTimeout(initialTimer));
    const interval = window.setInterval(runAutoCheck, CHECK_INTERVAL_MS);
    cleanups.push(() => window.clearInterval(interval));
  }

  const onVisibility = () => {
    if (typeof document === "undefined" || document.visibilityState !== "visible") return;
    const last = getUpdateDeliveryState().checkedAt ?? 0;
    if (Date.now() - last >= FOREGROUND_RECHECK_MS) runAutoCheck();
  };
  document.addEventListener("visibilitychange", onVisibility);
  cleanups.push(() => document.removeEventListener("visibilitychange", onVisibility));

  const onOnline = () => runAutoCheck();
  window.addEventListener("online", onOnline);
  cleanups.push(() => window.removeEventListener("online", onOnline));

  const onAutoUpdateChanged = () => {
    if (isAutoUpdateEnabled()) runAutoCheck();
  };
  window.addEventListener("vireon_auto_update_changed", onAutoUpdateChanged);
  cleanups.push(() =>
    window.removeEventListener("vireon_auto_update_changed", onAutoUpdateChanged)
  );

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

/** Test helper: reset module memory + persisted update state. */
export function __resetUpdateDeliveryForTests(): void {
  state = initialState();
  checkInFlight = null;
  downloadInFlight = null;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(UPDATE_STATE_STORAGE_KEY);
      localStorage.removeItem(NOTIFIED_KEY);
      localStorage.removeItem(LAST_VERSION_STORAGE_KEY);
      localStorage.removeItem(AUTO_UPDATE_STORAGE_KEY);
    }
  } catch {
    /* ignore */
  }
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* ignore */
    }
  }
}
