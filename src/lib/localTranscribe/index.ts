/**
 * Local Speech-to-Text Transcription Engine
 * 100% Offline, on-device execution using bundled local ONNX models.
 *
 * - Zero external API keys or cloud calls
 * - Zero remote downloads (Hugging Face / mirrors strictly disabled)
 * - Safe fingerprint caching with IndexedDB
 * - Non-destructive Arabic processing and boundary alignment
 * - Accurate timeline offset mapping
 */

import { conditionAudioData, extractAudioFromUrlOrBlob } from "@/lib/captionAudioEngine";
import { detectSilenceGaps, SilenceGap } from "@/lib/vadUtils";
import { processRawSegments, processWordTimestamps } from "@/lib/captionTextProcessor";
import { captionQualityCacheTag } from "./modelProfiles";
import {
  computeAudioFingerprint,
  getCachedTranscript,
  setCachedTranscript,
} from "@/lib/captionCache";
import { getLang } from "@/lib/i18n";
import type {
  WhisperWorkerRequest,
  WhisperWorkerResponse,
} from "./whisper-worker";

export interface TranscribedSegment {
  id?: string;
  start: number;
  end: number;
  text: string;
  rawText?: string;
  words?: Array<{ word: string; start: number; end: number }>;
}

export interface LocalTranscribeProgress {
  phase: "preparing-audio" | "loading-model" | "transcribing" | "post-processing";
  progress: number;
  message: string;
}

export interface LocalTranscribeOptions {
  language?: string;
  /** Source-media slice offset in seconds. */
  startTime?: number;
  /** Source-media slice end in seconds. */
  endTime?: number;
  /** Timeline time that the extracted source slice starts at. Defaults to startTime. */
  timelineOffset?: number;
  preferredModel?: string;
  signal?: AbortSignal;
  onProgress?: (progress: LocalTranscribeProgress) => void;
  /** Optional override for the worker watchdog (primarily for tests). */
  requestTimeoutMs?: number;
}

export interface TranscriptionDiagnostics {
  modelId: string;
  durationSec: number;
  rms: number;
  peak: number;
  cached: boolean;
  totalTimeMs: number;
}

const L = (ar: string, en: string) => (getLang() === "ar" ? ar : en);

/** Default watchdog: a model load or inference pass with no progress for this long is treated as stalled. */
export const WORKER_STALL_TIMEOUT_MS = 180_000;

interface PendingRequest {
  resolve: (segments: TranscribedSegment[]) => void;
  reject: (error: Error) => void;
  onProgress?: (progress: LocalTranscribeProgress) => void;
  startTimeOffset: number;
  audioDuration: number;
  audioData: Float32Array;
  silenceGaps: SilenceGap[];
  fingerprint: string;
  language?: string;
  preferredModel?: string;
  timeoutId: ReturnType<typeof setTimeout> | null;
  lastProgress: number;
  abortListener?: () => void;
  signal?: AbortSignal;
}

let workerInstance: Worker | null = null;
const pendingRequests = new Map<string, PendingRequest>();

function clearRequestTimer(req: PendingRequest) {
  if (req.timeoutId !== null) {
    clearTimeout(req.timeoutId);
    req.timeoutId = null;
  }
}

function detachAbortListener(req: PendingRequest) {
  if (req.signal && req.abortListener) {
    req.signal.removeEventListener("abort", req.abortListener);
  }
  req.abortListener = undefined;
}

function settleRequest(id: string, req: PendingRequest) {
  pendingRequests.delete(id);
  clearRequestTimer(req);
  detachAbortListener(req);
}

function rejectAllPending(error: Error, terminate = false) {
  for (const [id, req] of Array.from(pendingRequests.entries())) {
    settleRequest(id, req);
    try {
      req.reject(error);
    } catch {
      // ignore reject errors
    }
  }
  pendingRequests.clear();
  if (terminate && workerInstance) {
    try {
      workerInstance.terminate();
    } catch {
      // ignore
    }
    workerInstance = null;
  }
}

function workerError(message: string, code: string): Error {
  const err = new Error(message) as Error & { code?: string };
  err.code = code;
  return err;
}

function attachWatchdog(id: string, req: PendingRequest, timeoutMs: number) {
  clearRequestTimer(req);
  req.timeoutId = setTimeout(() => {
    const pending = pendingRequests.get(id);
    if (!pending) return;
    console.error(`[LocalTranscribe] Worker stalled for ${timeoutMs}ms; restarting worker.`);
    const err = workerError(
      L(
        "توقف التعرف على الكلام عن الاستجابة. أعد المحاولة مرة أخرى.",
        "Speech recognition stopped responding. Please try again."
      ),
      "transcription_timeout"
    );
    rejectAllPending(err, true);
  }, timeoutMs);
}

/**
 * Get or initialize the persistent Web Worker
 */
function getWorker(): Worker {
  if (!workerInstance) {
    workerInstance = new Worker(
      new URL("./whisper-worker.ts", import.meta.url),
      { type: "module" }
    );

    workerInstance.onmessage = (e: MessageEvent<WhisperWorkerResponse>) => {
      const data = e.data;
      if (!data || !data.id) return;

      const req = pendingRequests.get(data.id);
      if (!req) return;

      // Any message proves the worker is alive: reset its watchdog.
      const timeoutMs = (req as any).timeoutMs || WORKER_STALL_TIMEOUT_MS;
      attachWatchdog(data.id, req, timeoutMs);

      if (data.type === "progress") {
        const progress = Math.max(req.lastProgress, Math.min(100, Number(data.progress) || 0));
        req.lastProgress = progress;
        req.onProgress?.({
          phase: data.phase,
          progress,
          message: data.message,
        });
      } else if (data.type === "complete") {
        settleRequest(data.id, req);

        // Apply safe, non-destructive text post-processing and boundary alignment.
        // Word timings (when the model produced them) drive natural grouping and
        // are preserved for per-word highlighting; otherwise segment timing is used.
        const processed =
          data.words && data.words.length > 0
            ? processWordTimestamps(data.words, req.silenceGaps, req.startTimeOffset)
            : processRawSegments(data.segments, req.silenceGaps, req.startTimeOffset);

        const finalSegments: TranscribedSegment[] = processed.map((p) => ({
          id: p.id,
          start: p.start,
          end: p.end,
          text: p.text,
          rawText: p.rawText,
          ...(p.words && p.words.length > 0 ? { words: p.words } : {}),
        }));

        // Cache the successful transcript securely with multi-dimensional fingerprint
        setCachedTranscript({
          fingerprint: req.fingerprint,
          timestamp: Date.now(),
          audioDuration: req.audioDuration,
          language: req.language,
          modelId: data.modelUsed,
          segments: finalSegments.map((s) => ({
            start: s.start,
            end: s.end,
            text: s.text,
            rawText: s.rawText,
            ...(s.words && s.words.length > 0 ? { words: s.words } : {}),
          })),
        }).catch(() => {});

        req.resolve(finalSegments);
      } else if (data.type === "error") {
        settleRequest(data.id, req);
        const err = new Error(
          data.error ||
            L(
              "فشل التعرف على الكلام. حاول مرة أخرى.",
              "Speech recognition failed. Please try again."
            )
        ) as Error & { code?: string; technicalDetails?: string };
        err.code = data.code;
        err.technicalDetails = data.technicalDetails;
        req.reject(err);
      }
    };

    workerInstance.onerror = (err) => {
      console.error("[LocalTranscribe] Web Worker encountered fatal error:", err);
      rejectAllPending(
        workerError(
          L(
            "توقف التعرف على الكلام بشكل غير متوقع. حاول مرة أخرى.",
            "Speech recognition stopped unexpectedly. Please try again."
          ),
          "worker_error"
        ),
        true
      );
    };

    workerInstance.onmessageerror = (err) => {
      console.error("[LocalTranscribe] Web Worker message could not be decoded:", err);
      rejectAllPending(
        workerError(
          L(
            "تعذر قراءة نتيجة التعرف على الكلام. حاول مرة أخرى.",
            "Could not read the speech recognition result. Please try again."
          ),
          "worker_message_error"
        ),
        true
      );
    };
  }

  return workerInstance;
}

/**
 * Transcribe speech locally using on-device Speech-to-Text
 */
export async function transcribeLocally(
  source: File | Blob | Float32Array | string | Record<string, any>,
  options: LocalTranscribeOptions = {}
): Promise<TranscribedSegment[]> {
  // Check abort signal
  if (options.signal?.aborted) {
    throw new Error("Transcription was cancelled");
  }

  options.onProgress?.({
    phase: "preparing-audio",
    progress: 10,
    message: L(
      "جاري تجهيز مقطع الصوت للتعرف على الكلام...",
      "Preparing audio for speech recognition..."
    ),
  });

  let audioData: Float32Array;
  let audioDuration = 0;
  let rawSilenceGaps: SilenceGap[] = [];
  const startTimeOffset = options.timelineOffset ?? options.startTime ?? 0;

  if (source instanceof Float32Array) {
    const { conditioned, isSilent } = conditionAudioData(source, 16000);
    if (isSilent || conditioned.length === 0) {
      return [];
    }
    audioData = conditioned;
    audioDuration = audioData.length / 16000;
    rawSilenceGaps = detectSilenceGaps(audioData, 16000);
  } else {
    const result = await extractAudioFromUrlOrBlob(source as any, {
      startSec: options.startTime,
      durationSec:
        options.endTime !== undefined && options.startTime !== undefined
          ? Math.max(0.1, options.endTime - options.startTime)
          : undefined,
    });

    if (!result.hasAudio || result.audioData.length === 0) {
      if (result.reason === "no_source") {
        const err = new Error(
          L(
            "لم يتم العثور على مصدر صوتي للتعرف على الكلام.",
            "No audio source was found for speech recognition."
          )
        ) as Error & { code?: string };
        err.code = "no_source";
        throw err;
      }
      if (result.reason === "decode_error") {
        const err = new Error(
          L(
            "تعذر قراءة الصوت من هذا الملف. قد يكون الملف غير مدعوم أو تالفاً.",
            "Could not read audio from this file. The file may be unsupported or damaged."
          )
        ) as Error & { code?: string; technicalDetails?: string };
        err.code = "decode_error";
        err.technicalDetails = result.errorDetail;
        throw err;
      }
      // Genuine silence: no speech to transcribe.
      return [];
    }

    audioData = result.audioData;
    audioDuration = result.duration;
    rawSilenceGaps = result.silenceGaps || [];
  }

  // Silence gaps are measured from the start of the extracted audio slice; shift
  // them onto the timeline alongside caption timestamps.
  const silenceGaps: SilenceGap[] = rawSilenceGaps.map((g) => ({
    start: Math.round((g.start + startTimeOffset) * 100) / 100,
    end: Math.round((g.end + startTimeOffset) * 100) / 100,
    mid: Math.round((g.mid + startTimeOffset) * 100) / 100,
    duration: g.duration,
  }));

  // 1. Verify Cache
  const fingerprint = computeAudioFingerprint(audioData, audioDuration, {
    startTime: options.startTime,
    endTime: options.endTime,
    timelineOffset: startTimeOffset,
    language: options.language,
    modelId: captionQualityCacheTag(options.preferredModel),
  });

  const cached = await getCachedTranscript(fingerprint);
  if (cached && cached.length > 0) {
    options.onProgress?.({
      phase: "post-processing",
      progress: 100,
      message: L("تم استرجاع الترجمة المحفوظة", "Loaded the saved transcript"),
    });
    return cached.map((c) => ({
      id: `cap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      start: c.start,
      end: c.end,
      text: c.text,
      ...(c.words && c.words.length > 0 ? { words: c.words } : {}),
      rawText: c.rawText,
    }));
  }

  if (options.signal?.aborted) {
    throw new Error("Transcription was cancelled");
  }

  // 2. Dispatch to Local Web Worker
  const id = `transcribe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const worker = getWorker();
  const timeoutMs = Math.max(1, options.requestTimeoutMs ?? WORKER_STALL_TIMEOUT_MS);

  return new Promise<TranscribedSegment[]>((resolve, reject) => {
    const req: PendingRequest = {
      resolve,
      reject,
      onProgress: options.onProgress,
      startTimeOffset,
      audioDuration,
      audioData,
      silenceGaps,
      fingerprint,
      language: options.language,
      preferredModel: options.preferredModel,
      timeoutId: null,
      lastProgress: 10,
      signal: options.signal,
    };
    (req as any).timeoutMs = timeoutMs;

    pendingRequests.set(id, req);

    // Handle cancellation
    if (options.signal) {
      const abortListener = () => {
        const pending = pendingRequests.get(id);
        if (!pending) return;
        settleRequest(id, pending);
        reject(new Error("Transcription was cancelled"));
      };
      req.abortListener = abortListener;
      options.signal.addEventListener("abort", abortListener, { once: true });
    }

    attachWatchdog(id, req, timeoutMs);

    const request: WhisperWorkerRequest = {
      id,
      audioData,
      language: options.language,
      preferredModel: options.preferredModel,
    };

    try {
      // Transfer Float32Array buffer to avoid cloning memory
      worker.postMessage(request, [audioData.buffer]);
    } catch (err: any) {
      settleRequest(id, req);
      reject(
        workerError(
          L(
            "تعذر بدء التعرف على الكلام. حاول مرة أخرى.",
            "Could not start speech recognition. Please try again."
          ),
          "worker_post_failed"
        )
      );
    }
  });
}
