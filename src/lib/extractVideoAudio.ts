// Extract the audio track of a video file as a WAV blob with the same length.
// (Mono, original sample rate). Returns a File so the rest of the app can treat
// it as a normal audio source.
//
// Accepts any media descriptor supported by mediaInput.ts (File/Blob, blob URL,
// native zero-byte File handle with nativePath/nativeUri, MediaItem, ...). This
// is important on Android where the picked video is a zero-RAM synthetic File
// whose real bytes live at the native path/URL.

import { fetchMediaArrayBuffer, type MediaInput } from "@/lib/mediaInput";

export type VideoAudioExtractErrorCode =
  | "no_source"
  | "read_failed"
  | "empty_media"
  | "decode_failed"
  | "no_audio"
  | "unsupported";

export class VideoAudioExtractError extends Error {
  code: VideoAudioExtractErrorCode;

  constructor(code: VideoAudioExtractErrorCode, message: string) {
    super(message);
    this.name = "VideoAudioExtractError";
    this.code = code;
  }
}

export interface ExtractVideoAudioOptions {
  /** Optional encoding progress callback (0-100). */
  onProgress?: (progress: number) => void;
  /** Samples processed per main-thread chunk while encoding the WAV. */
  chunkSize?: number;
}

/**
 * Decode the audio track from any supported video source and return a mono
 * 16-bit WAV File. Throws a VideoAudioExtractError with an honest reason when
 * the source cannot be read, has no audio track, or uses an unsupported codec.
 */
export async function extractVideoAudioFile(
  videoSource: MediaInput,
  name = "video-audio.wav",
  options: ExtractVideoAudioOptions = {}
): Promise<File> {
  let arrayBuffer: ArrayBuffer;
  try {
    arrayBuffer = await fetchMediaArrayBuffer(videoSource);
  } catch (err: any) {
    const code = err?.code === "no_source" ? "no_source" : err?.code === "empty_media" ? "empty_media" : "read_failed";
    throw new VideoAudioExtractError(code, err?.message || "Could not read the video file.");
  }

  const AudioCtx: typeof AudioContext | undefined =
    (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!AudioCtx) {
    throw new VideoAudioExtractError("unsupported", "Audio decoding is not supported on this device.");
  }

  let ctx: AudioContext | null = null;
  let buffer: AudioBuffer;
  try {
    ctx = new AudioCtx();
    buffer = await new Promise<AudioBuffer>((resolve, reject) => {
      // Modern browsers return a Promise; older WebViews only use callbacks.
      // Passing the buffer directly avoids an extra full-file copy.
      let settled = false;
      const ok = (decoded: AudioBuffer) => {
        if (settled) return;
        settled = true;
        resolve(decoded);
      };
      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      try {
        const maybePromise = ctx!.decodeAudioData(arrayBuffer, ok, fail);
        if (maybePromise && typeof (maybePromise as any).then === "function") {
          (maybePromise as Promise<AudioBuffer>).then(ok, fail);
        }
      } catch (err) {
        fail(err);
      }
    });
  } catch (err) {
    throw new VideoAudioExtractError(
      "decode_failed",
      "Could not decode the video's audio track (unsupported codec or damaged file)."
    );
  } finally {
    try {
      await ctx?.close?.();
    } catch {
      // ignore close failures
    }
  }

  if (!buffer || buffer.length === 0) {
    throw new VideoAudioExtractError("no_audio", "This video has no audio track.");
  }

  const blob = await audioBufferToWavBlobAsync(buffer, options.onProgress, options.chunkSize);
  if (blob.size <= 44) {
    throw new VideoAudioExtractError("no_audio", "This video has no audio track.");
  }
  return new File([blob], name, { type: "audio/wav" });
}

function writeMono16WavHeader(view: DataView, sampleRate: number, dataSize: number): void {
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
}

/** Convert an AudioBuffer to a mono 16-bit PCM WAV Blob using typed arrays. */
export function audioBufferToWavBlob(buf: AudioBuffer): Blob {
  const sr = buf.sampleRate;
  const len = buf.length;
  const numCh = Math.max(1, buf.numberOfChannels);
  const dataSize = len * 2;
  const ab = new ArrayBuffer(44 + dataSize);
  const view = new DataView(ab);
  writeMono16WavHeader(view, sr, dataSize);

  const pcm = new Int16Array(ab, 44, len);
  if (numCh === 1) {
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const s = data[i] < -1 ? -1 : data[i] > 1 ? 1 : data[i];
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
  } else {
    const channels: Float32Array[] = [];
    for (let c = 0; c < numCh; c++) channels.push(buf.getChannelData(c));
    const inv = 1 / numCh;
    for (let i = 0; i < len; i++) {
      let sum = 0;
      for (let c = 0; c < numCh; c++) sum += channels[c][i];
      let s = sum * inv;
      s = s < -1 ? -1 : s > 1 ? 1 : s;
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
  }

  return new Blob([ab], { type: "audio/wav" });
}

/**
 * Chunked, yielding variant of `audioBufferToWavBlob`. The PCM conversion is
 * identical, but it yields to the event loop between chunks so long videos
 * (minutes of 48 kHz audio) do not freeze the UI while encoding.
 */
export async function audioBufferToWavBlobAsync(
  buf: AudioBuffer,
  onProgress?: (progress: number) => void,
  chunkSize: number = 131072
): Promise<Blob> {
  const sr = buf.sampleRate;
  const len = buf.length;
  const numCh = Math.max(1, buf.numberOfChannels);
  const dataSize = len * 2;
  const ab = new ArrayBuffer(44 + dataSize);
  const view = new DataView(ab);
  writeMono16WavHeader(view, sr, dataSize);

  const pcm = new Int16Array(ab, 44, len);
  const step = Math.max(1024, Math.floor(chunkSize));
  const data = buf.getChannelData(0);
  const otherChannels: Float32Array[] = [];
  for (let c = 1; c < numCh; c++) otherChannels.push(buf.getChannelData(c));

  let start = 0;
  while (start < len) {
    const end = Math.min(len, start + step);
    if (numCh === 1) {
      for (let i = start; i < end; i++) {
        const s = data[i] < -1 ? -1 : data[i] > 1 ? 1 : data[i];
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
    } else {
      const inv = 1 / numCh;
      for (let i = start; i < end; i++) {
        let sum = data[i];
        for (let c = 0; c < otherChannels.length; c++) sum += otherChannels[c][i];
        let s = sum * inv;
        s = s < -1 ? -1 : s > 1 ? 1 : s;
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
    }
    start = end;
    onProgress?.(len > 0 ? Math.round((start / len) * 100) : 100);
    if (start < len) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  onProgress?.(100);

  return new Blob([ab], { type: "audio/wav" });
}

/** Map extraction errors to short, user-facing bilingual messages. */
export function describeVideoAudioError(err: unknown, en: boolean): string {
  const code = err instanceof VideoAudioExtractError ? err.code : (err as any)?.code;
  switch (code) {
    case "no_source":
    case "read_failed":
      return en
        ? "Could not read the video file. Try picking it again."
        : "تعذر قراءة ملف الفيديو. حاول اختياره مرة أخرى.";
    case "empty_media":
      return en ? "The video file is empty." : "ملف الفيديو فارغ.";
    case "no_audio":
      return en
        ? "This video has no audio track to extract."
        : "هذا الفيديو لا يحتوي على مسار صوتي لاستخراجه.";
    case "decode_failed":
      return en
        ? "Could not decode this video's audio (unsupported audio codec)."
        : "تعذر فك ترميز صوت هذا الفيديو (صيغة الصوت غير مدعومة).";
    case "unsupported":
      return en
        ? "Audio extraction is not supported on this device."
        : "استخراج الصوت غير مدعوم على هذا الجهاز.";
    default:
      return en ? "Failed to extract audio from this video." : "فشل استخراج الصوت من هذا الفيديو.";
  }
}
