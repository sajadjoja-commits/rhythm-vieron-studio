import { Capacitor } from "@/lib/native";
import { robustSeekVideo } from "@/lib/videoSeeking";
import { thumbnailService } from "@/services/media/ThumbnailService";
import { fetchMediaArrayBuffer, type MediaInput } from "@/lib/mediaInput";

export function getThumbnailTierCount(widthPx: number): number {
  if (widthPx < 100) return 1;
  if (widthPx < 300) return 3;
  if (widthPx < 700) return 6;
  return 12;
}

/**
 * Pure helper to remap previous thumbnails to a new tier count without grey skeleton flash.
 * Each slot i takes the nearest previous thumbnail at index floor(i * prev.length / count).
 */
export function remapThumbnailsToCount(prev: string[], count: number): string[] {
  if (count <= 0) return [];
  if (!prev || prev.length === 0) return Array(count).fill("");
  if (prev.length === count) return [...prev];
  const next = Array<string>(count).fill("");
  for (let i = 0; i < count; i++) {
    const idx = Math.min(prev.length - 1, Math.floor((i * prev.length) / count));
    next[i] = prev[idx] || "";
  }
  return next;
}

export function isCompleteThumbnailArray(arr: string[] | undefined, count: number): boolean {
  return Boolean(
    arr &&
      count > 0 &&
      arr.length === count &&
      arr.every((item) => typeof item === "string" && item.length > 0)
  );
}

// Generate thumbnails along a video — uses robustSeekVideo and caches rendered frames
// Cache key is strictly tied to media identifier, in/out range and stepped tier count (not zoom/pxPerSec/width)
export const MAX_THUMB_CACHE_ENTRIES = 300;
const thumbCache = new Map<string, string[]>();

export function getCachedThumbnails(cacheKey: string, count: number): string[] | undefined {
  const cached = thumbCache.get(cacheKey);
  if (!cached) return undefined;
  if (!isCompleteThumbnailArray(cached, count)) {
    thumbCache.delete(cacheKey);
    return undefined;
  }
  // Refresh LRU order
  thumbCache.delete(cacheKey);
  thumbCache.set(cacheKey, cached);
  return cached;
}

export function setCachedThumbnails(
  cacheKey: string,
  thumbs: string[],
  count: number,
  maxEntries: number = MAX_THUMB_CACHE_ENTRIES
): boolean {
  if (!isCompleteThumbnailArray(thumbs, count)) return false;
  if (thumbCache.has(cacheKey)) {
    thumbCache.delete(cacheKey);
  }
  while (thumbCache.size >= maxEntries && thumbCache.size > 0) {
    const oldestKey = thumbCache.keys().next().value;
    if (oldestKey === undefined) break;
    thumbCache.delete(oldestKey);
  }
  thumbCache.set(cacheKey, [...thumbs]);
  return true;
}

export function clearThumbnailCache(): void {
  thumbCache.clear();
}

export function getThumbnailCacheKeys(): string[] {
  return Array.from(thumbCache.keys());
}

// Small LRU pool of <video> elements (max 2) keyed by videoUrl
const MAX_VIDEO_POOL_SIZE = 2;
interface PooledVideoEntry {
  videoUrl: string;
  video: HTMLVideoElement;
  inUse: boolean;
}
const videoPool = new Map<string, PooledVideoEntry>();

function closeVideoElement(video: HTMLVideoElement): void {
  try {
    video.removeAttribute("src");
    video.src = "";
    video.load();
  } catch {}
}

function createVideoElement(videoUrl: string): HTMLVideoElement {
  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.preload = "auto";
  video.muted = true;
  (video as any).playsInline = true;
  video.src = videoUrl;
  return video;
}

function acquirePooledVideo(videoUrl: string): { video: HTMLVideoElement; pooled: boolean } {
  const existing = videoPool.get(videoUrl);
  if (existing) {
    if (!existing.inUse) {
      existing.inUse = true;
      // Refresh LRU order
      videoPool.delete(videoUrl);
      videoPool.set(videoUrl, existing);
      return { video: existing.video, pooled: true };
    }
    // Never share the same <video> element between two tasks running at the same time
    return { video: createVideoElement(videoUrl), pooled: false };
  }

  if (videoPool.size >= MAX_VIDEO_POOL_SIZE) {
    let evictKey: string | undefined;
    for (const [k, entry] of videoPool.entries()) {
      if (!entry.inUse) {
        evictKey = k;
        break;
      }
    }
    if (evictKey !== undefined) {
      const evicted = videoPool.get(evictKey)!;
      videoPool.delete(evictKey);
      closeVideoElement(evicted.video);
    }
  }

  const video = createVideoElement(videoUrl);
  if (videoPool.size < MAX_VIDEO_POOL_SIZE) {
    videoPool.set(videoUrl, { videoUrl, video, inUse: true });
    return { video, pooled: true };
  }
  return { video, pooled: false };
}

function releasePooledVideo(videoUrl: string, video: HTMLVideoElement, hadError = false): void {
  const entry = videoPool.get(videoUrl);
  if (entry && entry.video === video) {
    if (hadError) {
      videoPool.delete(videoUrl);
      closeVideoElement(video);
    } else {
      entry.inUse = false;
      videoPool.delete(videoUrl);
      videoPool.set(videoUrl, entry);
    }
  } else {
    closeVideoElement(video);
  }
}

export function clearVideoElementPool(): void {
  for (const entry of videoPool.values()) {
    closeVideoElement(entry.video);
  }
  videoPool.clear();
}

export function getVideoPoolKeys(): string[] {
  return Array.from(videoPool.keys());
}

// Global concurrency lock to prevent frame seek storms on HTMLVideoElement
let activeThumbnailTasks = 0;
const MAX_CONCURRENT_THUMBNAIL_TASKS = 2;
const thumbnailQueue: Array<() => void> = [];

export function getActiveThumbnailTasksCount(): number {
  return activeThumbnailTasks;
}

async function acquireThumbnailLock(signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  if (activeThumbnailTasks < MAX_CONCURRENT_THUMBNAIL_TASKS) {
    activeThumbnailTasks++;
    return true;
  }
  return new Promise<boolean>((resolve) => {
    let resolved = false;

    const onAbort = () => {
      if (resolved) return;
      resolved = true;
      const idx = thumbnailQueue.indexOf(proceed);
      if (idx !== -1) thumbnailQueue.splice(idx, 1);
      resolve(false);
    };

    const proceed = () => {
      if (resolved) return;
      resolved = true;
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve(true);
    };

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    thumbnailQueue.push(proceed);
  });
}

function releaseThumbnailLock(): void {
  activeThumbnailTasks = Math.max(0, activeThumbnailTasks - 1);
  while (thumbnailQueue.length > 0 && activeThumbnailTasks < MAX_CONCURRENT_THUMBNAIL_TASKS) {
    const next = thumbnailQueue.shift();
    if (next) {
      activeThumbnailTasks++;
      next();
    }
  }
}

export interface GenerateThumbnailsOptions {
  mediaKey?: string;
  signal?: AbortSignal;
}

export async function generateThumbnails(
  videoUrl: string,
  count: number,
  inSec: number,
  outSec: number,
  width = 96,
  onProgress?: (thumbs: string[]) => void,
  options: GenerateThumbnailsOptions = {}
): Promise<string[]> {
  const { mediaKey, signal } = options;
  if (count <= 0 || signal?.aborted) return [];

  const cacheKey = `${mediaKey || videoUrl}|${inSec.toFixed(2)}|${outSec.toFixed(2)}|${count}`;
  const cached = getCachedThumbnails(cacheKey, count);
  if (cached) {
    if (onProgress) onProgress([...cached]);
    return [...cached];
  }

  // Native Android Fast Path via MediaMetadataRetriever (wrapped in concurrency lock)
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
    const acquiredNative = await acquireThumbnailLock(signal);
    if (!acquiredNative) return [];
    let nativeResult: string[] | null = null;
    try {
      if (signal?.aborted) {
        return [];
      }
      const dur = Math.max(0.05, outSec - inSec);
      const nativeThumbs: string[] = Array(count).fill("");
      let hasAny = false;
      for (let i = 0; i < count; i++) {
        if (signal?.aborted) break;
        const t = inSec + (dur * (i + 0.5)) / count;
        const res = await thumbnailService.getThumbnail(videoUrl, {
          timestampSeconds: t,
          width,
          height: Math.max(24, Math.round(width / (16 / 9))),
        });
        if (signal?.aborted) break;
        if (res && res.success && res.webPath) {
          nativeThumbs[i] = res.webPath;
          hasAny = true;
          if (onProgress && !signal?.aborted) {
            onProgress([...nativeThumbs]);
          }
        }
      }
      if (signal?.aborted) {
        nativeResult = nativeThumbs;
      } else if (hasAny) {
        if (isCompleteThumbnailArray(nativeThumbs, count)) {
          setCachedThumbnails(cacheKey, nativeThumbs, count);
        }
        nativeResult = nativeThumbs;
      }
    } catch (e) {
      console.warn("[videoUtils] Native thumbnail extraction failed, falling back to Web canvas:", e);
    } finally {
      releaseThumbnailLock();
    }
    if (nativeResult !== null) {
      return nativeResult;
    }
  }

  const acquired = await acquireThumbnailLock(signal);
  if (!acquired) {
    return [];
  }
  if (signal?.aborted) {
    releaseThumbnailLock();
    return [];
  }

  return new Promise((resolve) => {
    const thumbs: string[] = Array(count).fill("");
    let settled = false;
    let hadVideoError = false;
    let video: HTMLVideoElement | null = null;

    const cleanup = () => {
      if (signal) {
        signal.removeEventListener("abort", onAbort);
      }
      if (video) {
        video.removeEventListener("loadeddata", onReady);
        video.removeEventListener("error", onError);
        releasePooledVideo(videoUrl, video, hadVideoError);
        video = null;
      }
      releaseThumbnailLock();
    };

    const finish = (arr: string[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      cleanup();
      if (!signal?.aborted && isCompleteThumbnailArray(arr, count)) {
        setCachedThumbnails(cacheKey, arr, count);
      }
      resolve(arr);
    };

    const onAbort = () => {
      finish(thumbs);
    };

    const onError = () => {
      hadVideoError = true;
      finish(thumbs);
    };

    const timeoutId = window.setTimeout(() => finish(thumbs), 12000);

    const onReady = async () => {
      if (settled || signal?.aborted || !video) {
        finish(thumbs);
        return;
      }
      const activeVideo = video;
      try {
        const dur = Math.max(0.05, outSec - inSec);
        const ratio = activeVideo.videoHeight ? activeVideo.videoWidth / activeVideo.videoHeight : 16 / 9;
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = Math.max(24, Math.round(width / ratio));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          return;
        }

        for (let i = 0; i < count; i++) {
          if (settled || signal?.aborted) break;

          // Time-slicing delay to yield control back to the browser/WebView main thread
          await new Promise<void>((r) => {
            if (typeof window !== "undefined" && "requestIdleCallback" in window) {
              (window as any).requestIdleCallback(() => r());
            } else {
              setTimeout(r, 16);
            }
          });

          if (settled || signal?.aborted) break;

          const t = inSec + (dur * (i + 0.5)) / count;
          const seekOk = await robustSeekVideo(activeVideo, t, {
            signal,
            timeoutMs: 1200,
            toleranceSec: 0.04,
          });

          if (settled || signal?.aborted) break;

          if (seekOk) {
            try {
              ctx.drawImage(activeVideo, 0, 0, canvas.width, canvas.height);
              const dataUrl = canvas.toDataURL("image/jpeg", 0.75);
              if (dataUrl) {
                thumbs[i] = dataUrl;
                if (onProgress && !signal?.aborted) {
                  onProgress([...thumbs]);
                }
              }
            } catch {}
          }
        }
      } catch {
        // Ensure lock is always released in finally
      } finally {
        finish(thumbs);
      }
    };

    try {
      if (signal) {
        if (signal.aborted) {
          finish(thumbs);
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }

      const acquiredVideo = acquirePooledVideo(videoUrl);
      video = acquiredVideo.video;

      if (video.readyState >= 2) {
        void onReady();
      } else {
        video.addEventListener("loadeddata", onReady, { once: true });
        video.addEventListener("error", onError, { once: true });
      }
    } catch {
      hadVideoError = true;
      finish(thumbs);
    }
  });
}

// Detect silence segments → returns real silent ranges inside the media duration.
export interface SilenceOptions {
  thresholdDb?: number; // e.g. -45
  minSilenceMs?: number; // e.g. 400
  /** Kept at each interior edge so word tails and breath onsets are not clipped. */
  paddingMs?: number;
}

export interface SilenceSegment {
  start: number;
  end: number;
}

async function decodeAudioBuffer(source: MediaInput): Promise<AudioBuffer> {
  const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!Ctx) {
    throw Object.assign(new Error("Audio decoding is not available on this device."), {
      code: "audio_unavailable",
    });
  }
  const arrayBuffer = await fetchMediaArrayBuffer(source);
  const tmpCtx = new Ctx();
  try {
    return await new Promise<AudioBuffer>((resolve, reject) => {
      let settled = false;
      const ok = (buffer: AudioBuffer) => {
        if (settled) return;
        settled = true;
        resolve(buffer);
      };
      const fail = (err: any) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      try {
        const maybePromise = tmpCtx.decodeAudioData(arrayBuffer.slice(0), ok, fail);
        if (maybePromise && typeof maybePromise.catch === "function") {
          maybePromise.catch(fail);
        }
      } catch (err) {
        fail(err);
      }
    });
  } catch (err: any) {
    const error = new Error(
      err?.message
        ? `Could not decode audio from this media: ${err.message}`
        : "Could not decode audio from this media."
    ) as Error & { code?: string };
    error.code = err?.code || "decode_failed";
    throw error;
  } finally {
    try {
      await Promise.resolve(tmpCtx.close?.()).catch(() => {});
    } catch {
      // ignore
    }
  }
}

/**
 * Scans every channel in 20 ms windows and reports silent runs that are at
 * least `minSilenceMs` long. Interior edges are padded so cutting a run does
 * not clip the tail of the previous word or the onset of the next one.
 *
 * Throws when the media cannot be read or decoded instead of returning an
 * empty list, so callers never mistake a decode failure for "no silence".
 */
export async function detectSilenceSegments(
  source: MediaInput,
  opts: SilenceOptions = {},
): Promise<SilenceSegment[]> {
  const { thresholdDb = -42, minSilenceMs = 450, paddingMs = 70 } = opts;
  const audioBuffer = await decodeAudioBuffer(source);
  if (!audioBuffer || audioBuffer.length === 0) return [];

  const sampleRate = audioBuffer.sampleRate;
  const totalDuration = audioBuffer.length / sampleRate;
  const windowSize = Math.max(1, Math.floor(sampleRate * 0.02)); // 20ms
  const minSilentWindows = Math.max(1, Math.ceil(minSilenceMs / 20));
  const threshold = Math.pow(10, thresholdDb / 20);

  const channels: Float32Array[] = [];
  for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
    channels.push(audioBuffer.getChannelData(c));
  }

  // Per-window RMS across all channels (a mono-only scan misses audio that
  // sits on the right channel of a stereo/camera track).
  const frameCount = Math.ceil(audioBuffer.length / windowSize);
  const rmsByWindow = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    const start = f * windowSize;
    const end = Math.min(start + windowSize, audioBuffer.length);
    const len = end - start;
    let energy = 0;
    for (const ch of channels) {
      for (let j = start; j < end; j++) {
        const v = ch[j];
        energy += v * v;
      }
    }
    rmsByWindow[f] = Math.sqrt(energy / Math.max(1, len * channels.length));
  }

  const segments: SilenceSegment[] = [];
  let inSilence = false;
  let runStartFrame = 0;

  const pushRun = (startFrame: number, endFrameExclusive: number) => {
    if (endFrameExclusive - startFrame < minSilentWindows) return;
    const rawStart = (startFrame * windowSize) / sampleRate;
    const rawEnd = Math.min(totalDuration, (endFrameExclusive * windowSize) / sampleRate);
    const pad = Math.max(0, paddingMs) / 1000;
    const isLead = rawStart <= 0.001;
    const isTail = rawEnd >= totalDuration - 0.001;
    const start = rawStart + (isLead ? 0 : pad);
    const end = rawEnd - (isTail ? 0 : pad);
    if (end - start >= 0.04) segments.push({ start, end });
  };

  for (let f = 0; f < frameCount; f++) {
    const silent = rmsByWindow[f] < threshold;
    if (silent) {
      if (!inSilence) {
        inSilence = true;
        runStartFrame = f;
      }
    } else if (inSilence) {
      pushRun(runStartFrame, f);
      inSilence = false;
    }
    // Let the UI breathe on long files without giving up the scan.
    if (f > 0 && f % 4000 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  if (inSilence) pushRun(runStartFrame, frameCount);

  return segments;
}

// Backwards-compatible cut points: midpoint of every detected silent range.
export async function detectSilenceCutPoints(
  source: MediaInput,
  opts: SilenceOptions = {},
): Promise<number[]> {
  const segments = await detectSilenceSegments(source, opts);
  return segments
    .map((s) => (s.start + s.end) / 2)
    .sort((a, b) => a - b);
}
