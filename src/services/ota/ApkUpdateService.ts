import { Capacitor, callNative } from "@/lib/native";

/**
 * Free, self-hosted APK updater (Android).
 *
 * The manifest is a static JSON file published next to the signed APK on a
 * public GitHub Release, so there is no OTA subscription, no extra signing
 * server and no third-party service that can disappear.
 *
 * The native side owns every safety decision: HTTPS-only URLs, SHA-256 of the
 * streamed download, package-id match, signer match, then the system installer.
 * This module only orchestrates and reports honest state.
 */

export interface AppUpdateManifest {
  available: boolean;
  supportedSdk: boolean;
  /** "major" = new version/release; "minor" = in-place refresh of the same version. */
  releaseKind?: "major" | "minor" | string;
  /** True when the update is an in-place refresh (same versionCode, new APK hash). */
  inPlace?: boolean;
  currentVersionName: string;
  currentVersionCode: number;
  versionName: string;
  versionCode: number;
  apkUrl: string;
  sha256: string;
  sizeBytes: number;
  minSdk: number;
  critical: boolean;
  publishedAt: string;
  notesAr: string;
  notesEn: string;
  packageName: string;
}

export interface AppUpdateState {
  supported: boolean;
  packageName: string;
  versionName: string;
  versionCode: number;
  canInstallPackages: boolean;
  needsInstallPermission: boolean;
  sdkInt: number;
  pending: Array<{ name: string; path: string; bytes: number }>;
}

export interface AppUpdateDownloadResult {
  success: boolean;
  path: string;
  bytes: number;
  sha256: string;
  versionName: string;
}

export interface AppUpdateProgress {
  ratio: number | null;
  processed: number;
  total: number;
  stage: string;
}

/**
 * Override at build time with `VITE_UPDATE_MANIFEST_URL` to point at your own
 * release host. The default is the project's public GitHub Release asset.
 */
export const DEFAULT_UPDATE_MANIFEST_URL: string =
  (import.meta as any)?.env?.VITE_UPDATE_MANIFEST_URL ||
  "https://github.com/sajadjoja-commits/rhythm-vieron-studio/releases/latest/download/vieron-update.json";

export class AppUpdateService {
  /** True only inside the native Android container. The PWA uses Service Worker updates. */
  public static isNative(): boolean {
    return Capacitor.isNativePlatform();
  }

  public static async getState(): Promise<AppUpdateState> {
    return callNative("VireonUpdate", "getState", {}, { timeoutMs: 15_000 });
  }

  public static async check(manifestUrl: string = DEFAULT_UPDATE_MANIFEST_URL): Promise<AppUpdateManifest> {
    return callNative("VireonUpdate", "check", { manifestUrl }, { timeoutMs: 30_000 });
  }

  /**
   * Downloads and verifies the APK natively. `timeoutMs: 0` disables the bridge
   * timeout because a 180 MB download can legitimately outlive any fixed limit;
   * the caller can still cancel through [cancel].
   */
  public static async download(
    manifest: AppUpdateManifest,
    onProgress?: (progress: AppUpdateProgress) => void,
    operationId: string = `update-download-${Date.now()}`
  ): Promise<AppUpdateDownloadResult> {
    return callNative(
      "VireonUpdate",
      "download",
      {
        apkUrl: manifest.apkUrl,
        sha256: manifest.sha256,
        sizeBytes: manifest.sizeBytes || 0,
        versionName: manifest.versionName,
        operationId,
      },
      {
        operationId,
        timeoutMs: 0,
        onProgress: (progress) =>
          onProgress?.({
            ratio: progress.ratio,
            processed: progress.processed,
            total: progress.total,
            stage: progress.stage,
          }),
      }
    );
  }

  public static async cancel(operationId: string): Promise<boolean> {
    try {
      const result = await callNative("VireonNative", "cancelOperation", { operationId }, { timeoutMs: 5_000 });
      return result?.cancelled === true;
    } catch {
      return false;
    }
  }

  /** Returns `needsPermission=true` when the user must allow installs first. */
  public static async install(path: string): Promise<{ started: boolean; needsPermission: boolean }> {
    return callNative("VireonUpdate", "install", { path }, { timeoutMs: 15_000 });
  }

  public static async openInstallSettings(): Promise<{ opened: boolean }> {
    return callNative("VireonUpdate", "openInstallSettings", {}, { timeoutMs: 10_000 });
  }

  public static async clear(): Promise<{ removed: number }> {
    return callNative("VireonUpdate", "clear", {}, { timeoutMs: 10_000 });
  }
}

/** Human-readable reason for a native updater error code. */
export function describeUpdateError(code: string | undefined, lang: "ar" | "en"): string {
  const ar: Record<string, string> = {
    UPDATE_BAD_MANIFEST: "ملف التحديث غير صالح. تأكد من نشره بشكل صحيح.",
    UPDATE_INSECURE_MANIFEST: "رابط ملف التحديث يجب أن يكون HTTPS.",
    UPDATE_MANIFEST_UNAVAILABLE: "تعذّر الوصول إلى ملف التحديث. حاول لاحقًا.",
    UPDATE_DOWNLOAD_FAILED: "فشل تنزيل التحديث. أعد المحاولة.",
    UPDATE_CHECKSUM_MISMATCH: "التنزيل تالف (بصمة غير مطابقة). حُذف الملف، أعد المحاولة.",
    UPDATE_NOT_AN_APK: "الملف المنزَّل ليس حزمة أندرويد صالحة.",
    UPDATE_PACKAGE_MISMATCH: "هذه الحزمة لتطبيق آخر، رُفض التثبيت.",
    UPDATE_SIGNATURE_MISMATCH: "الحزمة موقّعة بمفتاح مختلف. ثبّت نسخة من نفس المصدر فقط.",
    UPDATE_UNSIGNED_APK: "الحزمة بلا توقيع يمكن التحقق منه.",
    UPDATE_NO_SPACE: "لا توجد مساحة كافية لتنزيل التحديث.",
    UPDATE_STAGING_FAILED: "تعذّر تجهيز مساحة التنزيل.",
    UPDATE_NOT_DOWNLOADED: "ملف التحديث لم يعد موجودًا. أعد التنزيل.",
    UPDATE_INSTALL_UNAVAILABLE: "لا يوجد مثبّت نظام يقبل هذه الحزمة.",
    UPDATE_BAD_ARGS: "طلب تحديث غير صالح.",
    TIMEOUT: "انتهت مهلة العملية.",
  };
  const en: Record<string, string> = {
    UPDATE_BAD_MANIFEST: "The update manifest is invalid. Check how it was published.",
    UPDATE_INSECURE_MANIFEST: "The manifest URL must use HTTPS.",
    UPDATE_MANIFEST_UNAVAILABLE: "Could not reach the update manifest. Please try again later.",
    UPDATE_DOWNLOAD_FAILED: "The update download failed. Please retry.",
    UPDATE_CHECKSUM_MISMATCH: "The download is corrupt (checksum mismatch). It was deleted, please retry.",
    UPDATE_NOT_AN_APK: "The downloaded file is not a valid Android package.",
    UPDATE_PACKAGE_MISMATCH: "That package belongs to another app and was rejected.",
    UPDATE_SIGNATURE_MISMATCH: "The package is signed with a different key. Only install builds from the same source.",
    UPDATE_UNSIGNED_APK: "The package has no verifiable signature.",
    UPDATE_NO_SPACE: "There is not enough free storage for the update.",
    UPDATE_STAGING_FAILED: "Could not prepare the download area.",
    UPDATE_NOT_DOWNLOADED: "The update file is gone. Please download it again.",
    UPDATE_INSTALL_UNAVAILABLE: "No system installer accepted this package.",
    UPDATE_BAD_ARGS: "Invalid update request.",
    TIMEOUT: "The operation timed out.",
  };
  if (!code) return lang === "ar" ? "حدث خطأ غير متوقع أثناء التحديث." : "An unexpected update error occurred.";
  return (lang === "ar" ? ar : en)[code] || (lang === "ar" ? `خطأ: ${code}` : `Error: ${code}`);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
