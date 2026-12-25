/**
 * Shared native/browser media picking helpers.
 *
 * Android's MediaPicker copies the picked document into app storage and hands
 * the web layer a zero-RAM synthetic File handle (real size metadata, empty
 * bytes). Every upload surface should use these helpers so native picks never
 * fetch whole media files into the JS heap and cancellation/errors are reported
 * honestly instead of failing silently.
 */

import { Capacitor } from "@/lib/native";
import { getNativeMediaPlugin } from "@/services/nativeMediaPlugin";

export type NativePickKind = "image" | "video" | "audio" | "media";

export interface NativePickedFileInfo {
  path?: string;
  webPath?: string;
  name?: string;
  size?: number;
  mimeType?: string;
}

export type NativePickResult =
  | { status: "picked"; files: File[] }
  | { status: "cancelled" }
  | { status: "error"; message?: string };

const FETCHABLE_URL_RE = /^(https?:|blob:|data:|capacitor:|content:)/i;

export function isNativePlatform(): boolean {
  try {
    return Boolean(Capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

/** Convert a native file path/webPath into a URL usable by media elements. */
export function resolveNativeFileUrl(nativePath?: string | null, nativeUri?: string | null): string | null {
  const uri = (nativeUri || "").trim();
  if (uri) {
    if (FETCHABLE_URL_RE.test(uri)) return uri;
    if (Capacitor.isNativePlatform() && typeof Capacitor.convertFileSrc === "function") {
      try {
        return Capacitor.convertFileSrc(uri);
      } catch {
        // fall through to raw value
      }
    }
    return uri;
  }
  const path = (nativePath || "").trim();
  if (!path) return null;
  if (Capacitor.isNativePlatform() && typeof Capacitor.convertFileSrc === "function") {
    try {
      return Capacitor.convertFileSrc(path);
    } catch {
      return path;
    }
  }
  return path;
}

export function isNativeFileHandle(file: File | Blob | null | undefined): boolean {
  if (!file) return false;
  const anyFile = file as any;
  return Boolean(anyFile.nativePath || anyFile.nativeUri);
}

/**
 * Build a zero-byte File handle carrying the real metadata and native paths,
 * mirroring MediaPicker so callers like MediaContext can persist native paths
 * without copying the file bytes into IndexedDB.
 */
export function createNativeFileHandle(fileInfo: NativePickedFileInfo): File {
  const mimeType = fileInfo.mimeType || "";
  const emptyBlob = new Blob([], { type: mimeType });
  const name = fileInfo.name || "media";
  const file = new File([emptyBlob], name, { type: mimeType });
  try {
    Object.defineProperty(file, "size", { value: fileInfo.size || 0, writable: false });
  } catch {
    // size is best-effort metadata
  }
  if (fileInfo.path) {
    Object.defineProperty(file, "nativePath", { value: fileInfo.path, writable: false });
  }
  if (fileInfo.webPath) {
    Object.defineProperty(file, "nativeUri", { value: fileInfo.webPath, writable: false });
  }
  return file;
}

/** Create a preview/playback URL for a picked file, preferring native handles. */
export function createFileMediaUrl(file: File): { url: string; isBlob: boolean } {
  const anyFile = file as any;
  if (Capacitor.isNativePlatform() && (anyFile.nativePath || anyFile.nativeUri)) {
    const nativeUrl = resolveNativeFileUrl(anyFile.nativePath, anyFile.nativeUri);
    if (nativeUrl) return { url: nativeUrl, isBlob: false };
  }
  const url = URL.createObjectURL(file);
  return { url, isBlob: url.startsWith("blob:") };
}

export async function pickNativeMedia(
  kind: NativePickKind,
  multiple: boolean
): Promise<NativePickResult> {
  const plugin = getNativeMediaPlugin<any>();
  const method =
    kind === "image" ? "pickImage" : kind === "video" ? "pickVideo" : kind === "audio" ? "pickAudio" : "pickMedia";

  let result: any;
  try {
    if (typeof plugin?.[method] !== "function") {
      return { status: "error", message: "PICKER_UNAVAILABLE" };
    }
    result = await plugin[method]({ multiple });
  } catch (err: any) {
    return { status: "error", message: String(err?.message || err || "") };
  }

  if (!result) return { status: "error" };
  if (result.success === false) {
    const msg = String(result.message || "");
    if (msg.toUpperCase().includes("CANCEL")) {
      return { status: "cancelled" };
    }
    return { status: "error", message: msg };
  }

  const list: NativePickedFileInfo[] = Array.isArray(result.files) ? result.files : [];
  if (list.length === 0) return { status: "cancelled" };
  const files = list.map((info) => createNativeFileHandle(info));
  return { status: "picked", files };
}
