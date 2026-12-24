/**
 * 100% offline, on-device speech recognition Web Worker.
 * Strictly executes bundled local ONNX models without remote calls or external fallbacks.
 *
 * - Zero external network calls (env.allowRemoteModels = false)
 * - Zero remote fallbacks
 * - Bundled ONNX runtime execution
 * - Word-level timing extraction (falls back to segment timing without fabrication)
 * - Clean user messages (no library or vendor names exposed)
 */

import { pipeline, env } from "@huggingface/transformers";
import { resolveCaptionProfile } from "./modelProfiles";

// 1. Strict offline environment configuration
env.allowLocalModels = true;
env.allowRemoteModels = false;
env.useBrowserCache = true;

// Direct WASM binaries strictly to local app assets
const origin =
  typeof self !== "undefined" && self.location && self.location.origin && self.location.origin !== "null"
    ? self.location.origin
    : "";

const wasm = env.backends.onnx.wasm;
if (!wasm) throw new Error("Speech transcription is currently unavailable");
wasm.wasmPaths = "/wasm/transformers/";

// ORT's multi-threaded WASM binary requires SharedArrayBuffer (cross-origin
// isolation). Mobile WebViews usually don't provide it, and requesting >1
// thread there can hang model loading. Use a single thread unless fully
// isolated and SharedArrayBuffer is available.
const hasSharedArrayBuffer =
  typeof SharedArrayBuffer !== "undefined" &&
  typeof crossOriginIsolated !== "undefined" &&
  crossOriginIsolated === true;
wasm.numThreads = hasSharedArrayBuffer ? 2 : 1;
wasm.proxy = false;

env.localModelPath = "/models/";

// Single cached pipeline; switching profile reloads weights to keep mobile memory bounded.
let cachedTranscriber: any = null;
let cachedModelId = "";

export interface WhisperWorkerWord {
  word: string;
  start: number;
  end: number;
}

export interface WhisperWorkerRequest {
  id: string;
  audioData: Float32Array;
  language?: string;
  preferredModel?: string;
}

export interface WhisperWorkerProgress {
  type: "progress";
  id: string;
  phase: "loading-model" | "transcribing" | "post-processing";
  progress: number;
  message: string;
}

export interface WhisperWorkerComplete {
  type: "complete";
  id: string;
  segments: Array<{
    start: number;
    end: number;
    text: string;
    words?: WhisperWorkerWord[];
  }>;
  /** Word-level timings when the model produced them. */
  words?: WhisperWorkerWord[];
  modelUsed: string;
  isLocal: boolean;
}

export interface WhisperWorkerError {
  type: "error";
  id: string;
  error: string;
  code?: "model_missing" | "model_invalid" | "inference_failed" | "no_audio";
  technicalDetails?: string;
}

export type WhisperWorkerResponse =
  | WhisperWorkerProgress
  | WhisperWorkerComplete
  | WhisperWorkerError;

/**
 * Verify that a local model folder exists and contains valid config JSON.
 */
async function verifyLocalModelDir(
  modelDir: string
): Promise<{ valid: boolean; basePath: string; error?: string }> {
  const candidateBases = ["/models/", origin ? `${origin}/models/` : "", "models/"].filter(Boolean);

  for (const base of candidateBases) {
    try {
      const configUrl = `${base}${modelDir}/config.json`;
      const res = await fetch(configUrl, { method: "GET", cache: "no-store" });
      const contentType = (res.headers.get("content-type") || "").toLowerCase();

      // Guard against SPA fallback serving index.html
      if (res.ok && !contentType.includes("text/html")) {
        const text = await res.text();
        if (text.trim().startsWith("{")) {
          const json = JSON.parse(text);
          if (json && (json.model_type || json._name_or_path || json.architectures)) {
            return { valid: true, basePath: base.startsWith("http") ? "/models/" : base };
          }
        }
      }
    } catch {
      // Continue checking next candidate base path
    }
  }

  return { valid: false, basePath: "/models/", error: `Local model '${modelDir}' not found on device.` };
}

/**
 * Initialize or retrieve the local pipeline instance without any remote download.
 */
async function getLocalTranscriber(
  id: string,
  preferredModel?: string
): Promise<{ transcriber: any; modelId: string }> {
  const profile = resolveCaptionProfile(preferredModel);

  if (cachedTranscriber && cachedModelId === profile.modelId) {
    return { transcriber: cachedTranscriber, modelId: cachedModelId };
  }

  const postProgress = (pct: number, msg: string) => {
    self.postMessage({
      type: "progress",
      id,
      phase: "loading-model",
      progress: pct,
      message: msg,
    } as WhisperWorkerProgress);
  };

  postProgress(10, "جارٍ تحضير أداة التعرف على الكلام...");

  // Candidate local model directories bundled inside the application.
  const candidateModels = Array.from(new Set([profile.modelId, "whisper-base", "whisper-tiny"])).filter(
    Boolean
  ) as string[];

  let loadedTranscriber: any = null;
  let activeModelId = "";
  let lastFailureReason = "";

  for (const modelCandidate of candidateModels) {
    const check = await verifyLocalModelDir(modelCandidate);
    if (!check.valid) {
      lastFailureReason = check.error || `Model ${modelCandidate} directory missing`;
      continue;
    }

    try {
      env.allowLocalModels = true;
      env.allowRemoteModels = false;
      env.localModelPath = check.basePath;

      postProgress(25, "جارٍ تحميل وحدة التعرف على الكلام...");

      const transcriber = await pipeline("automatic-speech-recognition", modelCandidate, {
        dtype: "q8",
        device: "wasm",
        progress_callback: (info: any) => {
          if (info.status === "progress" && info.total) {
            const pct = Math.min(95, Math.round(25 + (info.loaded / info.total) * 60));
            postProgress(pct, `جارٍ تحميل وحدة التعرف على الكلام: ${pct}%`);
          }
        },
      });

      loadedTranscriber = transcriber;
      activeModelId = modelCandidate;
      break;
    } catch (err: any) {
      console.warn(`[SpeechWorker] Failed to initialize local model '${modelCandidate}':`, err);
      lastFailureReason = err?.message || String(err);
    }
  }

  if (!loadedTranscriber) {
    const error = new Error("أداة الكابشن غير متاحة حالياً.");
    (error as any).code = "model_missing";
    (error as any).technicalDetails = lastFailureReason || "No valid local speech model found in /models/";
    throw error;
  }

  cachedTranscriber = loadedTranscriber;
  cachedModelId = activeModelId;
  return { transcriber: cachedTranscriber, modelId: cachedModelId };
}

/** Convert raw model chunks into monotonic word timings. */
function extractWords(output: any): WhisperWorkerWord[] {
  const chunks = Array.isArray(output?.chunks) ? output.chunks : [];
  const words: WhisperWorkerWord[] = [];
  let lastEnd = 0;

  for (const c of chunks) {
    const text = String(c?.text || "").trim();
    if (!text) continue;
    const ts = Array.isArray(c.timestamp) ? c.timestamp : [];
    const rawStart = Number(ts[0]);
    const rawEnd = Number(ts[1]);
    let start = Number.isFinite(rawStart) ? Math.max(0, rawStart) : lastEnd;
    let end = Number.isFinite(rawEnd) ? rawEnd : start + 0.4;
    if (start < lastEnd) start = lastEnd;
    if (!(end > start)) end = start + 0.12;
    // Remove word-timestamp markers if a model includes them in text.
    const cleanText = text.replace(/<\|[^|]*\|>/g, "").trim();
    if (!cleanText) continue;
    words.push({
      word: cleanText,
      start: Math.round(start * 100) / 100,
      end: Math.round(end * 100) / 100,
    });
    lastEnd = end;
  }

  return words;
}

function extractSegments(output: any, audioData: Float32Array) {
  const segments: Array<{ start: number; end: number; text: string }> = [];
  if (output && Array.isArray(output.chunks) && output.chunks.length > 0) {
    for (const c of output.chunks) {
      const start = Array.isArray(c.timestamp) ? Number(c.timestamp[0]) || 0 : 0;
      const end = Array.isArray(c.timestamp) ? Number(c.timestamp[1]) || start + 2 : start + 2;
      const rawText = String(c.text || "").trim();
      if (rawText.length > 0) {
        segments.push({
          start: Math.round(start * 100) / 100,
          end: Math.round(end * 100) / 100,
          text: rawText,
        });
      }
    }
  } else if (output && typeof output.text === "string" && output.text.trim()) {
    const audioDuration = Math.round((audioData.length / 16000) * 100) / 100;
    segments.push({ start: 0, end: Math.max(0.5, audioDuration), text: output.text.trim() });
  }
  return segments;
}

self.onmessage = async (e: MessageEvent<WhisperWorkerRequest>) => {
  const req = e.data;
  if (!req || !req.id) return;

  const { id, audioData, language, preferredModel } = req;

  try {
    if (!audioData || audioData.length === 0) {
      self.postMessage({
        type: "error",
        id,
        error: "No speech detected in media",
        code: "no_audio",
        technicalDetails: "Audio sample buffer was empty or zero length",
      } as WhisperWorkerError);
      return;
    }

    const profile = resolveCaptionProfile(preferredModel);
    const { transcriber, modelId } = await getLocalTranscriber(id, preferredModel);

    self.postMessage({
      type: "progress",
      id,
      phase: "transcribing",
      progress: 40,
      message: "جارٍ التعرف على الكلام وتحليل التوقيت...",
    } as WhisperWorkerProgress);

    const langCode = !language || language === "auto" ? undefined : language === "arabic" ? "ar" : language;

    const baseOptions: Record<string, any> = {
      chunk_length_s: 30,
      stride_length_s: 5,
      language: langCode,
      task: "transcribe",
    };
    if (profile.numBeams > 1) {
      baseOptions.num_beams = profile.numBeams;
    }

    // 1. Preferred path: word-level timestamps (used for accurate caption splits,
    //    word highlighting and natural pausing).
    let words: WhisperWorkerWord[] = [];
    let segments: Array<{ start: number; end: number; text: string }> = [];
    try {
      const wordOutput = await transcriber(audioData, {
        ...baseOptions,
        return_timestamps: "word",
      });
      words = extractWords(wordOutput);
    } catch (wordErr) {
      console.warn("[SpeechWorker] Word-level timing unavailable, using segment timing:", wordErr);
      words = [];
    }

    // 2. Fallback: segment-level timestamps (still real model output, never fabricated).
    if (words.length === 0) {
      const output = await transcriber(audioData, {
        ...baseOptions,
        return_timestamps: true,
      });
      segments = extractSegments(output, audioData);
    }

    self.postMessage({
      type: "progress",
      id,
      phase: "post-processing",
      progress: 92,
      message: "تنسيق النص وتقسيم الجُمل...",
    } as WhisperWorkerProgress);

    if (words.length === 0 && segments.length === 0) {
      self.postMessage({
        type: "error",
        id,
        error: "لم تتمكن أداة التعرف من تحويل الكلام.",
        code: "inference_failed",
        technicalDetails: "Model produced no timestamps or text",
      } as WhisperWorkerError);
      return;
    }

    self.postMessage({
      type: "complete",
      id,
      segments,
      words,
      modelUsed: modelId,
      isLocal: true,
    } as WhisperWorkerComplete);
  } catch (err: any) {
    console.error("[SpeechWorker] Inference failure:", err);

    const isModelMissing =
      err?.code === "model_missing" ||
      (err?.message &&
        (err.message.includes("Caption model is not available") ||
          err.message.includes("أداة الكابشن غير متاحة"))) ||
      (err?.message && err.message.includes("env.allowRemoteModels=false"));

    const userErrorMessage = isModelMissing
      ? "أداة الكابشن غير متاحة حالياً."
      : "تعذر استخراج الكلام. حاول مرة أخرى أو اختر جودة مختلفة.";

    self.postMessage({
      type: "error",
      id,
      error: userErrorMessage,
      code: isModelMissing ? "model_missing" : "inference_failed",
      technicalDetails: err?.technicalDetails || err?.message || String(err),
    } as WhisperWorkerError);
  }
};
