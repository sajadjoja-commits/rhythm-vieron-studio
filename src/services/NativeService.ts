import { Capacitor, callNative } from "@/lib/native";
import { getNativeMediaPlugin } from "./nativeMediaPlugin";

const VireonMedia = getNativeMediaPlugin();

const CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB per bridge message

/**
 * Converts a Blob to a Base64 string in small chunks using ArrayBuffer.
 * Avoids call stack overflow and memory spikes from large FileReader operations.
 */
export async function blobToBase64Optimized(blob: Blob): Promise<string> {
  try {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = "";
    const chunkSize = 32768; // 32KB chunks prevent call stack overflow
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
      binary += String.fromCharCode.apply(null, chunk as any);
    }
    return btoa(binary);
  } catch (err: any) {
    console.warn("[NativeService] Chunked base64 conversion failed, falling back to FileReader:", err);
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = reader.result as string;
        const base64 = result ? result.split(",")[1] : "";
        resolve(base64);
      };
      reader.onerror = (e) => reject(new Error(`FileReader failed: ${e}`));
      reader.readAsDataURL(blob);
    });
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return blobToBase64Optimized(blob);
}

export type SaveTarget = "gallery" | "cache";

export interface StreamSaveOptions {
  fileName: string;
  mimeType?: string;
  target?: SaveTarget;
  subfolder?: string;
  onProgress?: (progress: number) => void;
  isCancelled?: () => boolean;
}

interface SaveSession {
  sessionId: string;
  uri?: string;
}

/**
 * Streams a Blob into native storage (MediaStore gallery collection or the
 * app's private cache) chunk by chunk. The whole file is NEVER converted to a
 * single Base64 string, so multi-gigabyte exports do not blow the JS heap or
 * hit the V8 string length limit.
 */
export async function streamBlobToNative(
  blob: Blob,
  options: StreamSaveOptions
): Promise<{ success: boolean; uri?: string; path?: string; size?: number; verified?: boolean }> {
  const { fileName, mimeType, target = "gallery", subfolder, onProgress, isCancelled } = options;

  if (!Capacitor.isNativePlatform()) {
    throw Object.assign(new Error("Native bridge is not available"), { code: "BRIDGE_UNAVAILABLE" });
  }

  if (!blob || blob.size === 0) {
    throw new Error("Cannot save an empty file (0 bytes)");
  }

  let session: SaveSession | null = null;
  let written = 0;

  try {
    session = await callNative("VireonMedia", "beginSaveFile", {
      fileName,
      mimeType: mimeType || blob.type || "application/octet-stream",
      target,
      subfolder,
    });

    if (!session || !session.sessionId) {
      throw new Error("Native save session could not be created");
    }

    const totalChunks = Math.max(1, Math.ceil(blob.size / CHUNK_SIZE));

    for (let i = 0; i < totalChunks; i++) {
      if (isCancelled && isCancelled()) {
        throw Object.assign(new Error("Save operation cancelled by user."), { cancelled: true });
      }

      const start = i * CHUNK_SIZE;
      const end = Math.min(blob.size, start + CHUNK_SIZE);
      const chunkData = await blobToBase64Optimized(blob.slice(start, end));

      await callNative("VireonMedia", "writeChunk", {
        sessionId: session.sessionId,
        index: i,
        totalChunks,
        data: chunkData,
      });

      written = end;
      onProgress?.(written / blob.size);
    }

    if (isCancelled && isCancelled()) {
      throw Object.assign(new Error("Save operation cancelled by user."), { cancelled: true });
    }

    const result = await callNative("VireonMedia", "finishSaveFile", {
      sessionId: session.sessionId,
      expectedBytes: blob.size,
    });

    session = null;

    if (!result || !result.success) {
      throw new Error(result?.message || "Native save failed during finalisation");
    }

    return {
      success: true,
      uri: result.uri,
      path: result.path,
      size: result.size,
      verified: result.verified !== false,
    };
  } catch (err) {
    if (session?.sessionId) {
      try {
        await callNative("VireonMedia", "cancelSaveFile", { sessionId: session.sessionId });
      } catch {
        /* ignore cleanup failure */
      }
    }
    throw err;
  }
}

/**
 * Writes a Blob to the app's private cache directory and returns a file:// URI.
 * Kept for AI pipelines that need a real file path rather than a MediaStore URI.
 */
export async function writeBlobInChunksToCache(
  blob: Blob,
  finalFileName: string,
  onProgress?: (progress: number) => void,
  isCancelled?: () => boolean
): Promise<string> {
  const result = await streamBlobToNative(blob, {
    fileName: finalFileName,
    mimeType: blob.type || "application/octet-stream",
    target: "cache",
    onProgress,
    isCancelled,
  });
  if (!result.path) {
    throw new Error("Native cache write did not return a path");
  }
  return result.path;
}

/** Copies an existing native file (path or content:// URI) into the gallery. */
async function copyNativeFileToGallery(
  path: string,
  pluginMethod: "saveVideoToGallery" | "saveImageToGallery" | "saveAudioToMusic"
): Promise<{ success: boolean; path?: string; message?: string }> {
  const result = await VireonMedia[pluginMethod]({ path });
  if (result && result.success) {
    return { success: true, path: result.path || path, message: result.message };
  }
  throw new Error(result?.message || "Native gallery save returned an unsuccessful status");
}

function mapSaveError(err: any, sizeMB: string): Error {
  const raw = err?.message || String(err);
  if (err?.cancelled) return Object.assign(new Error("Save operation cancelled by user."), { cancelled: true });
  let detail = raw;
  if (/permission|denied/i.test(raw)) {
    detail = `Storage permission denied: ${raw}`;
  } else if (/memory|allocate|OOM|RangeError/i.test(raw)) {
    detail = `Out of memory writing ${sizeMB}MB file. Try exporting at 1080p or 720p.`;
  } else if (/space|ENOSPC|No space/i.test(raw)) {
    detail = `Insufficient storage space on device (${sizeMB}MB required).`;
  }
  return new Error(`Native save error: ${detail}`);
}

/**
 * Saves an exported video Blob (or an existing native file path) to the
 * Android gallery using chunked streaming into MediaStore.
 */
export async function saveVideoToGallery(
  blobOrPath: Blob | string,
  fileName: string = "vireon_video.mp4",
  isCancelled?: () => boolean
): Promise<{ success: boolean; path?: string; uri?: string; warning?: string }> {
  if (!Capacitor.isNativePlatform()) {
    console.log("[NativeService] Not running on a native platform, skipping native gallery save.");
    return { success: false, path: "" };
  }

  if (isCancelled && isCancelled()) {
    return { success: false, path: "", warning: "Save operation cancelled by user." };
  }

  // Zero-copy fast path: an existing native path/URI can be copied by Kotlin.
  if (typeof blobOrPath === "string") {
    try {
      const result = await copyNativeFileToGallery(blobOrPath, "saveVideoToGallery");
      return { success: true, path: result.path };
    } catch (err: any) {
      console.error("[NativeService] Direct saveVideoToGallery failed:", err);
      throw mapSaveError(err, "0");
    }
  }

  const blob = blobOrPath;
  const sizeMB = (blob.size / (1024 * 1024)).toFixed(1);
  console.log(`[NativeService] Streaming video to gallery. Size: ${sizeMB} MB, filename: ${fileName}`);

  let sizeWarning: string | undefined;
  if (blob.size > 50 * 1024 * 1024) {
    sizeWarning = `Video size (${sizeMB} MB) is large (>50MB). Saving may take longer on lower-end devices.`;
    console.warn(`[NativeService] ${sizeWarning}`);
  }

  const nativePath = (blob as any)?.nativePath;
  if (nativePath) {
    try {
      const result = await copyNativeFileToGallery(nativePath, "saveVideoToGallery");
      return { success: true, path: result.path, warning: sizeWarning };
    } catch (err: any) {
      console.warn("[NativeService] nativePath fast save failed, falling back to streaming:", err);
    }
  }

  const cleanFileName = fileName.trim().replace(/\s+/g, "_") || "vireon_video";
  const finalFileName = /\.(mp4|webm|mov|mkv)$/i.test(cleanFileName) ? cleanFileName : `${cleanFileName}.mp4`;

  try {
    const result = await streamBlobToNative(blob, {
      fileName: finalFileName,
      mimeType: blob.type || (finalFileName.endsWith(".webm") ? "video/webm" : "video/mp4"),
      target: "gallery",
      isCancelled,
    });
    return { success: true, path: result.path, uri: result.uri, warning: sizeWarning };
  } catch (err: any) {
    if (err?.cancelled || (isCancelled && isCancelled())) {
      return { success: false, path: "", warning: "Save operation cancelled by user." };
    }
    console.error("[NativeService] Streaming video save failed:", err);
    throw mapSaveError(err, sizeMB);
  }
}

/** Saves an exported photo/image Blob or native file path to the device gallery. */
export async function saveImageToGallery(
  blobOrPath: Blob | string,
  fileName: string = "vireon_photo.png"
): Promise<{ success: boolean; path?: string; uri?: string; warning?: string }> {
  if (!Capacitor.isNativePlatform()) {
    return { success: false, path: "" };
  }

  if (typeof blobOrPath === "string") {
    const result = await copyNativeFileToGallery(blobOrPath, "saveImageToGallery");
    return { success: true, path: result.path };
  }

  const blob = blobOrPath;
  const sizeMB = (blob.size / (1024 * 1024)).toFixed(2);
  console.log(`[NativeService] Streaming image to gallery. Size: ${sizeMB} MB, filename: ${fileName}`);

  const nativePath = (blob as any)?.nativePath;
  if (nativePath) {
    const result = await copyNativeFileToGallery(nativePath, "saveImageToGallery");
    return { success: true, path: result.path };
  }

  const cleanFileName = fileName.trim().replace(/\s+/g, "_") || "vireon_photo";
  const finalFileName = /\.(png|jpg|jpeg|webp)$/i.test(cleanFileName) ? cleanFileName : `${cleanFileName}.png`;

  try {
    const result = await streamBlobToNative(blob, {
      fileName: finalFileName,
      mimeType: blob.type || "image/png",
      target: "gallery",
    });
    return { success: true, path: result.path, uri: result.uri };
  } catch (err: any) {
    console.error("[NativeService] Streaming image save failed:", err);
    throw mapSaveError(err, sizeMB);
  }
}

/** Saves an audio Blob to the native music folder. */
export async function saveAudioToGallery(
  blob: Blob,
  fileName: string = "vireon_audio.wav"
): Promise<{ success: boolean; message?: string }> {
  if (!Capacitor.isNativePlatform()) return { success: false };

  try {
    const result = await streamBlobToNative(blob, {
      fileName,
      mimeType: blob.type || "audio/wav",
      target: "gallery",
    });
    return { success: true, message: result.path };
  } catch (err: any) {
    console.error("[NativeService] saveAudioToGallery failed:", err);
    throw new Error(err.message || "Failed to save audio to music folder");
  }
}
