/**
 * Shared media input resolution for offline audio analysis / transcription.
 *
 * Android's zero-RAM MediaPicker hands the web layer a synthetic File whose
 * reported size is real but whose bytes are empty; the actual media lives at
 * `nativePath` / `nativeUri` (webPath). Prefer a fetchable local URL for those
 * handles and for MediaItem objects, and only read inline bytes when the File
 * is a genuine in-memory browser File/Blob.
 */

import { Capacitor } from "@/lib/native";

export interface MediaSourceLike {
  file?: File | Blob | null;
  url?: string | null;
  nativePath?: string | null;
  nativeUri?: string | null;
  processedUrl?: string | null;
  originalUrl?: string | null;
}

export type MediaInput = File | Blob | string | MediaSourceLike | null | undefined;

function isNativePlatform(): boolean {
  try {
    return Boolean(Capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

function convertNativePath(raw: string): string {
  try {
    if (isNativePlatform() && typeof Capacitor.convertFileSrc === "function") {
      return Capacitor.convertFileSrc(raw);
    }
  } catch {
    // ignore conversion failures and fall back to the raw path
  }
  return raw;
}

function isFetchableUrl(value: string): boolean {
  return /^(https?:|blob:|data:|capacitor:|content:)/i.test(value);
}

function resolveNativeHandle(source: { nativePath?: string | null; nativeUri?: string | null }): string | null {
  const uri = source.nativeUri || (source as any).webPath;
  if (typeof uri === "string" && uri.trim()) {
    if (isFetchableUrl(uri)) return uri;
    // A raw path stored in nativeUri still needs conversion.
    return convertNativePath(uri);
  }
  const path = source.nativePath;
  if (typeof path === "string" && path.trim()) {
    return convertNativePath(path);
  }
  return null;
}

/**
 * Resolve any supported media descriptor to either a genuine inline Blob/File
 * or a fetchable local URL string.
 */
export function resolveMediaSource(input: MediaInput): Blob | string | null {
  if (!input) return null;

  if (typeof input === "string") {
    const value = input.trim();
    if (!value) return null;
    if (isFetchableUrl(value)) return value;
    // Absolute file paths on native need Capacitor's local file server.
    if (value.startsWith("/") || value.startsWith("file://")) {
      return convertNativePath(value.replace(/^file:\/\//, ""));
    }
    return value;
  }

  const anyInput = input as any;
  // File/Blob-like objects (including test doubles) expose arrayBuffer() or
  // inherit from Blob even in environments where Blob.prototype.arrayBuffer is absent.
  const isBlobLike =
    (typeof Blob !== "undefined" && input instanceof Blob) ||
    typeof anyInput.arrayBuffer === "function";
  if (isBlobLike) {
    if (anyInput.nativePath || anyInput.nativeUri) {
      const nativeUrl = resolveNativeHandle(anyInput);
      if (nativeUrl) return nativeUrl;
    }
    return input as unknown as Blob;
  }

  // MediaItem-like descriptor
  const obj = input as MediaSourceLike;
  const file = obj.file;
  if (file instanceof Blob || (file && typeof (file as any).arrayBuffer === "function")) {
    const anyFile = file as any;
    if (anyFile.nativePath || anyFile.nativeUri) {
      const nativeUrl = resolveNativeHandle(anyFile);
      if (nativeUrl) return nativeUrl;
    }
    // On native, MediaItem.url is already a converted local URL; prefer it so
    // synthetic zero-RAM handles never get read as an empty blob.
    if (isNativePlatform() && typeof obj.url === "string" && obj.url.trim()) {
      return obj.url;
    }
    // Browser exports sometimes set a synthetic zero-size File alongside url.
    if (anyFile.size === undefined || anyFile.size > 0) return file as Blob;
    if (typeof obj.url === "string" && obj.url.trim()) return obj.url;
  }

  const nativeUrl = resolveNativeHandle(obj);
  if (nativeUrl) return nativeUrl;

  for (const candidate of [obj.url, obj.processedUrl, obj.originalUrl]) {
    if (typeof candidate === "string" && candidate.trim()) {
      const value = candidate.trim();
      if (isFetchableUrl(value)) return value;
      if (value.startsWith("/") || value.startsWith("file://")) {
        return convertNativePath(value.replace(/^file:\/\//, ""));
      }
      return value;
    }
  }

  return null;
}

async function readBlobArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  const anyBlob = blob as any;
  if (typeof anyBlob.arrayBuffer === "function") {
    return anyBlob.arrayBuffer();
  }
  if (typeof FileReader !== "undefined") {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error || new Error("Could not read the media file."));
      reader.readAsArrayBuffer(blob);
    });
  }
  if (typeof Response !== "undefined") {
    return new Response(blob).arrayBuffer();
  }
  throw new Error("This environment cannot read the media file.");
}

/**
 * Fetch/read bytes for a media descriptor. Throws descriptive errors instead of
 * silently returning an empty buffer so callers can surface an honest failure.
 */
export async function fetchMediaArrayBuffer(input: MediaInput): Promise<ArrayBuffer> {
  const source = resolveMediaSource(input);
  if (!source) {
    throw Object.assign(new Error("No readable media source was found."), {
      code: "no_source",
    });
  }

  if (typeof source !== "string") {
    const blob = source as Blob;
    if (blob.size === 0) {
      throw Object.assign(new Error("The media file is empty."), { code: "empty_media" });
    }
    const buffer = await readBlobArrayBuffer(blob);
    if (!buffer || buffer.byteLength === 0) {
      throw Object.assign(new Error("The media file is empty."), { code: "empty_media" });
    }
    return buffer;
  }

  let response: Response;
  try {
    response = await fetch(source);
  } catch (err: any) {
    throw Object.assign(
      new Error(`Could not read the media file: ${err?.message || "read failed"}`),
      { code: "fetch_failed" }
    );
  }
  if (!response.ok) {
    throw Object.assign(new Error(`Could not read the media file (HTTP ${response.status}).`), {
      code: "fetch_failed",
    });
  }
  const buffer = await response.arrayBuffer();
  if (!buffer || buffer.byteLength === 0) {
    throw Object.assign(new Error("The media file is empty."), { code: "empty_media" });
  }
  return buffer;
}
