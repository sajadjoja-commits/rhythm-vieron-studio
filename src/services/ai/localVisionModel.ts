/**
 * Stage 3: Optional on-device local vision model.
 *
 * - Explicit user consent is required before download or inference.
 * - Device memory and free-storage requirements are checked before download.
 * - Weights are SHA-256 verified before being stored locally.
 * - Inference runs in a dedicated Web Worker with bundled WASM runtime and a
 *   locally stored model only; there is no cloud fallback or remote inference.
 * - Failures are reported honestly as `unavailable` without invented labels.
 */

import { createSHA256 } from "hash-wasm";
import { openDB } from "idb";
import { Capacitor, getNativeInfo } from "@/lib/native";
import { getVireonAIPlugin } from "./AndroidNativeAIProvider";
import { LOCAL_VISION_LABELS } from "./localVisionLabels";

export interface LocalVisionModelSpec {
  id: string;
  nameAr: string;
  nameEn: string;
  version: string;
  runtime: "onnxruntime-web";
  downloadUrl: string;
  sourceUrl: string;
  license: string;
  sizeBytes: number;
  sha256: string;
  minRamMB: number;
  minFreeStorageMB: number;
  inputSize: number;
  labelsCount: number;
}

export const LOCAL_VISION_MODEL: LocalVisionModelSpec = {
  id: "local-vision-mobilenet",
  nameAr: "نموذج الرؤية المحلي (MobileNet V2)",
  nameEn: "Local Vision Model (MobileNet V2)",
  version: "1.0.0",
  runtime: "onnxruntime-web",
  downloadUrl:
    "https://github.com/onnx/models/raw/main/validated/vision/classification/mobilenet/model/mobilenetv2-7.onnx",
  sourceUrl: "https://github.com/onnx/models/tree/main/validated/vision/classification/mobilenet",
  license: "Apache-2.0",
  sizeBytes: 14246826,
  sha256: "c1c513582d56afceff8516c73804e484c81c6a830712ab6d682253f4a3cd042f",
  minRamMB: 1024,
  minFreeStorageMB: 40,
  inputSize: 224,
  labelsCount: 1000,
};

export const LOCAL_VISION_CONSENT_KEY = "vireon:vision_model:consent_v1";
export const LOCAL_VISION_META_KEY = "vireon:vision_model:meta_v1";
export const LOCAL_VISION_EVENT = "vireon_vision_model_changed";

const DB_NAME = "vieron_optional_vision_v1";
const STORE_NAME = "files";
const MODEL_FILE_KEY = "mobilenetv2-7.onnx";

export type LocalVisionErrorCode =
  | "VISION_CONSENT_REQUIRED"
  | "VISION_DEVICE_MEMORY_INSUFFICIENT"
  | "VISION_DEVICE_STORAGE_INSUFFICIENT"
  | "VISION_DEVICE_UNSUPPORTED"
  | "VISION_DOWNLOAD_FAILED"
  | "VISION_SIZE_MISMATCH"
  | "VISION_CHECKSUM_MISMATCH"
  | "VISION_SCHEMA_MISMATCH"
  | "VISION_UNSUPPORTED";

export class LocalVisionError extends Error {
  public readonly code: LocalVisionErrorCode;
  constructor(code: LocalVisionErrorCode, message: string) {
    super(message);
    this.name = "LocalVisionError";
    this.code = code;
  }
}

export interface LocalVisionMeta {
  id: string;
  version: string;
  sha256: string;
  sizeBytes: number;
  installedAt: number;
  verifiedAt: number;
  persistent: boolean;
}

export interface LocalVisionDeviceAssessment {
  eligible: boolean;
  memoryMB: number | null;
  memoryKnown: boolean;
  freeStorageMB: number | null;
  storageKnown: boolean;
  requiredMemoryMB: number;
  requiredStorageMB: number;
  reasons: Array<
    | "low_memory"
    | "low_storage"
    | "no_wasm"
    | "unknown_memory"
    | "unknown_storage"
  >;
}

export interface LocalVisionProgress {
  stage: "downloading" | "verifying" | "installing" | "installed";
  receivedBytes: number;
  totalBytes: number;
  percent: number;
}

export interface LocalVisionStatus {
  consent: boolean;
  installed: boolean;
  verified: boolean;
  meta: LocalVisionMeta | null;
}

export interface LocalVisionInferenceFrame {
  time: number;
  width: number;
  height: number;
  /** RGBA pixels. */
  buffer: ArrayBuffer;
}

export interface LocalVisionLabel {
  label: string;
  confidence: number;
  time?: number;
}

export type OptionalVisionRunStatus = "neural" | "unavailable" | "not_run";

export interface OptionalVisionRunResult {
  status: OptionalVisionRunStatus;
  labels: LocalVisionLabel[];
  reason?: string;
  modelId?: string;
  frameCount: number;
}

interface LocalVisionWorkerResponse {
  type: "LOCAL_VISION_SUCCESS" | "LOCAL_VISION_ERROR";
  id: string;
  results?: Array<{
    time: number;
    labels: Array<{ label: string; confidence: number }>;
  }>;
  code?: string;
  error?: string;
}

let memoryModelBuffer: ArrayBuffer | null = null;

function readLocal(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: string | null): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // storage unavailable / full — in-memory status still works for this session
  }
}

function emitChange(): void {
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(LOCAL_VISION_EVENT));
  } catch {
    // ignore
  }
}

export function hasLocalVisionConsent(): boolean {
  return readLocal(LOCAL_VISION_CONSENT_KEY) === "granted";
}

/** Explicit opt-in. Nothing is downloaded until this has been called. */
export function grantLocalVisionConsent(): void {
  writeLocal(LOCAL_VISION_CONSENT_KEY, "granted");
  emitChange();
}

export function revokeLocalVisionConsent(): void {
  writeLocal(LOCAL_VISION_CONSENT_KEY, "denied");
  emitChange();
}

function readMeta(): LocalVisionMeta | null {
  const raw = readLocal(LOCAL_VISION_META_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LocalVisionMeta>;
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.id !== "string" || typeof parsed.sha256 !== "string") return null;
    return {
      id: parsed.id,
      version: typeof parsed.version === "string" ? parsed.version : "1.0.0",
      sha256: parsed.sha256,
      sizeBytes: typeof parsed.sizeBytes === "number" ? parsed.sizeBytes : 0,
      installedAt: typeof parsed.installedAt === "number" ? parsed.installedAt : Date.now(),
      verifiedAt: typeof parsed.verifiedAt === "number" ? parsed.verifiedAt : Date.now(),
      persistent: parsed.persistent === true,
    };
  } catch {
    return null;
  }
}

function writeMeta(meta: LocalVisionMeta | null): void {
  writeLocal(LOCAL_VISION_META_KEY, meta ? JSON.stringify(meta) : null);
}

async function getDb() {
  if (typeof indexedDB === "undefined") return null;
  try {
    return await openDB(DB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      },
    });
  } catch {
    return null;
  }
}

async function storeBuffer(buffer: ArrayBuffer): Promise<boolean> {
  memoryModelBuffer = buffer;
  const db = await getDb();
  if (!db) return false;
  try {
    await db.put(STORE_NAME, buffer, MODEL_FILE_KEY);
    return true;
  } catch {
    return false;
  }
}

async function readStoredBuffer(): Promise<ArrayBuffer | null> {
  if (memoryModelBuffer) return memoryModelBuffer;
  const db = await getDb();
  if (!db) return null;
  try {
    const value = await db.get(STORE_NAME, MODEL_FILE_KEY);
    if (value instanceof ArrayBuffer) {
      memoryModelBuffer = value;
      return value;
    }
    if (ArrayBuffer.isView(value)) {
      const view = value as ArrayBufferView;
      const copy = new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice().buffer as ArrayBuffer;
      memoryModelBuffer = copy;
      return copy;
    }
    return null;
  } catch {
    return null;
  }
}

async function deleteStoredBuffer(): Promise<void> {
  memoryModelBuffer = null;
  const db = await getDb();
  if (!db) return;
  try {
    await db.delete(STORE_NAME, MODEL_FILE_KEY);
  } catch {
    // ignore
  }
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hasher = await createSHA256();
  hasher.init();
  hasher.update(new Uint8Array(buffer));
  return hasher.digest("hex");
}

async function detectMemoryMB(): Promise<number | null> {
  // Native Android reports real device memory through the shared bridge.
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
    try {
      const plugin = getVireonAIPlugin();
      if (plugin) {
        const caps = await plugin.getAICapabilities();
        const value =
          caps?.memory?.totalMB ??
          caps?.totalMemoryMB ??
          caps?.availableMemoryMB;
        if (typeof value === "number" && Number.isFinite(value) && value > 0) {
          return Math.round(value);
        }
      }
    } catch {
      // fall through to browser hint
    }
  }
  const hint = typeof navigator !== "undefined" ? (navigator as any).deviceMemory : undefined;
  if (typeof hint === "number" && Number.isFinite(hint) && hint > 0) {
    return Math.round(hint * 1024);
  }
  return null;
}

/**
 * Checks the real device capabilities before allowing the optional model to be
 * downloaded or run. Unknown measurements are surfaced as warnings; known
 * insufficient memory/storage blocks the download.
 */
export async function assessLocalVisionDevice(
  spec: LocalVisionModelSpec = LOCAL_VISION_MODEL
): Promise<LocalVisionDeviceAssessment> {
  const memoryMB = await detectMemoryMB();
  const memoryKnown = memoryMB !== null;

  let freeStorageMB: number | null = null;
  // Android reports real free bytes through the shared native bridge.
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
    try {
      const info = getNativeInfo();
      if (info && typeof info.freeStorageBytes === "number" && info.freeStorageBytes > 0) {
        freeStorageMB = info.freeStorageBytes / (1024 * 1024);
      }
    } catch {
      freeStorageMB = null;
    }
  }
  if (freeStorageMB === null) {
    try {
      const storage = typeof navigator !== "undefined" ? (navigator as any).storage : undefined;
      if (storage && typeof storage.estimate === "function") {
        const estimate = await storage.estimate();
        if (
          estimate &&
          typeof estimate.quota === "number" &&
          typeof estimate.usage === "number" &&
          Number.isFinite(estimate.quota) &&
          Number.isFinite(estimate.usage)
        ) {
          freeStorageMB = Math.max(0, (estimate.quota - estimate.usage) / (1024 * 1024));
        }
      }
    } catch {
      freeStorageMB = null;
    }
  }
  const storageKnown = freeStorageMB !== null;

  const reasons: LocalVisionDeviceAssessment["reasons"] = [];
  if (typeof WebAssembly === "undefined") reasons.push("no_wasm");
  if (!memoryKnown) {
    reasons.push("unknown_memory");
  } else if ((memoryMB as number) < spec.minRamMB) {
    reasons.push("low_memory");
  }
  if (!storageKnown) {
    reasons.push("unknown_storage");
  } else if ((freeStorageMB as number) < spec.minFreeStorageMB) {
    reasons.push("low_storage");
  }

  const blocking = reasons.some(
    (reason) => reason === "no_wasm" || reason === "low_memory" || reason === "low_storage"
  );
  return {
    eligible: !blocking,
    memoryMB,
    memoryKnown,
    freeStorageMB: freeStorageMB === null ? null : Math.round(freeStorageMB),
    storageKnown,
    requiredMemoryMB: spec.minRamMB,
    requiredStorageMB: spec.minFreeStorageMB,
    reasons,
  };
}

export async function getLocalVisionModelStatus(
  spec: LocalVisionModelSpec = LOCAL_VISION_MODEL
): Promise<LocalVisionStatus> {
  const meta = readMeta();
  const matchingMeta =
    meta && meta.id === spec.id && meta.version === spec.version && meta.sha256 === spec.sha256
      ? meta
      : null;
  let installed = false;
  let verified = false;
  if (matchingMeta) {
    const buffer = await readStoredBuffer();
    if (buffer && buffer.byteLength === spec.sizeBytes) {
      installed = true;
      if (matchingMeta.persistent) {
        try {
          const computed = (await sha256Hex(buffer)).toLowerCase();
          verified = computed === spec.sha256.toLowerCase();
        } catch {
          verified = false;
        }
      } else {
        verified = true;
      }
    }
  }
  return {
    consent: hasLocalVisionConsent(),
    installed,
    verified,
    meta: matchingMeta,
  };
}

function deviceErrorFor(assessment: LocalVisionDeviceAssessment, spec: LocalVisionModelSpec): LocalVisionError {
  if (assessment.reasons.includes("low_memory")) {
    return new LocalVisionError(
      "VISION_DEVICE_MEMORY_INSUFFICIENT",
      `Device memory is below the ${spec.minRamMB} MB minimum for ${spec.nameEn}`
    );
  }
  if (assessment.reasons.includes("low_storage")) {
    return new LocalVisionError(
      "VISION_DEVICE_STORAGE_INSUFFICIENT",
      `Free storage is below the ${spec.minFreeStorageMB} MB minimum for ${spec.nameEn}`
    );
  }
  return new LocalVisionError(
    "VISION_DEVICE_UNSUPPORTED",
    "This device does not support local WebAssembly inference"
  );
}

export async function installLocalVisionModel(options?: {
  model?: LocalVisionModelSpec;
  signal?: AbortSignal;
  onProgress?: (progress: LocalVisionProgress) => void;
}): Promise<LocalVisionMeta> {
  const spec = options?.model ?? LOCAL_VISION_MODEL;
  const signal = options?.signal;
  const onProgress = options?.onProgress;

  if (!hasLocalVisionConsent()) {
    throw new LocalVisionError(
      "VISION_CONSENT_REQUIRED",
      "Explicit user consent is required before downloading the optional vision model"
    );
  }

  const assessment = await assessLocalVisionDevice(spec);
  if (!assessment.eligible) {
    throw deviceErrorFor(assessment, spec);
  }

  const existingMeta = readMeta();
  const existingBuffer = await readStoredBuffer();
  if (
    existingMeta &&
    existingMeta.id === spec.id &&
    existingMeta.version === spec.version &&
    existingMeta.sha256 === spec.sha256 &&
    existingBuffer &&
    existingBuffer.byteLength === spec.sizeBytes
  ) {
    return existingMeta;
  }

  if (typeof fetch !== "function") {
    throw new LocalVisionError("VISION_DOWNLOAD_FAILED", "Network download is unavailable");
  }

  onProgress?.({
    stage: "downloading",
    receivedBytes: 0,
    totalBytes: spec.sizeBytes,
    percent: 0,
  });

  let response: Response;
  try {
    response = await fetch(spec.downloadUrl, {
      signal,
      cache: "no-store",
    });
  } catch (error: any) {
    if (signal?.aborted || error?.name === "AbortError") {
      throw error;
    }
    throw new LocalVisionError(
      "VISION_DOWNLOAD_FAILED",
      `Failed to download local vision model: ${String(error?.message || error)}`
    );
  }
  if (!response.ok) {
    throw new LocalVisionError(
      "VISION_DOWNLOAD_FAILED",
      `HTTP ${response.status} ${response.statusText || ""} downloading local vision model`.trim()
    );
  }

  const contentLengthHeader = response.headers?.get?.("content-length");
  const declaredLength = contentLengthHeader ? parseInt(contentLengthHeader, 10) : NaN;
  const totalBytes =
    Number.isFinite(declaredLength) && declaredLength > 0 ? declaredLength : spec.sizeBytes;

  let buffer: ArrayBuffer;
  try {
    if (!response.body) {
      buffer = await response.arrayBuffer();
      onProgress?.({
        stage: "downloading",
        receivedBytes: buffer.byteLength,
        totalBytes: Math.max(totalBytes, buffer.byteLength),
        percent: 95,
      });
    } else {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      while (true) {
        if (signal?.aborted) {
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          throw new DOMException("Aborted", "AbortError");
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          onProgress?.({
            stage: "downloading",
            receivedBytes: received,
            totalBytes: Math.max(totalBytes, received),
            percent: Math.min(95, Math.round((received / Math.max(1, totalBytes)) * 95)),
          });
        }
      }
      const combined = new Uint8Array(received);
      let offset = 0;
      for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
      }
      buffer = combined.buffer;
    }
  } catch (error: any) {
    if (signal?.aborted || error?.name === "AbortError") throw error;
    throw new LocalVisionError(
      "VISION_DOWNLOAD_FAILED",
      `Failed while reading local vision model: ${String(error?.message || error)}`
    );
  }

  onProgress?.({
    stage: "verifying",
    receivedBytes: buffer.byteLength,
    totalBytes,
    percent: 96,
  });

  if (spec.sizeBytes > 0 && buffer.byteLength !== spec.sizeBytes) {
    throw new LocalVisionError(
      "VISION_SIZE_MISMATCH",
      `Expected ${spec.sizeBytes} bytes for ${spec.nameEn}, received ${buffer.byteLength}`
    );
  }

  const computedHash = (await sha256Hex(buffer)).toLowerCase();
  if (computedHash !== spec.sha256.toLowerCase()) {
    throw new LocalVisionError(
      "VISION_CHECKSUM_MISMATCH",
      `SHA-256 mismatch for ${spec.nameEn}: expected ${spec.sha256}, received ${computedHash}`
    );
  }

  onProgress?.({
    stage: "installing",
    receivedBytes: buffer.byteLength,
    totalBytes,
    percent: 98,
  });

  const persistent = await storeBuffer(buffer);
  const meta: LocalVisionMeta = {
    id: spec.id,
    version: spec.version,
    sha256: spec.sha256,
    sizeBytes: spec.sizeBytes,
    installedAt: Date.now(),
    verifiedAt: Date.now(),
    persistent,
  };
  writeMeta(meta);
  onProgress?.({
    stage: "installed",
    receivedBytes: buffer.byteLength,
    totalBytes,
    percent: 100,
  });
  emitChange();
  return meta;
}

export async function removeLocalVisionModel(): Promise<void> {
  await deleteStoredBuffer();
  writeMeta(null);
  emitChange();
}

/**
 * Loads the locally verified model buffer. A stored file whose size or hash no
 * longer matches the catalogue is rejected instead of being used silently.
 */
export async function getStoredLocalVisionBuffer(
  spec: LocalVisionModelSpec = LOCAL_VISION_MODEL
): Promise<ArrayBuffer | null> {
  const meta = readMeta();
  if (!meta || meta.id !== spec.id || meta.version !== spec.version || meta.sha256 !== spec.sha256) {
    return null;
  }
  const buffer = await readStoredBuffer();
  if (!buffer) return null;
  if (buffer.byteLength !== spec.sizeBytes) {
    memoryModelBuffer = null;
    return null;
  }
  if (!meta.persistent) return buffer;
  const computed = (await sha256Hex(buffer)).toLowerCase();
  if (computed !== spec.sha256.toLowerCase()) {
    await deleteStoredBuffer();
    writeMeta(null);
    return null;
  }
  return buffer;
}

function aggregateLabels(
  results: Array<{ time: number; labels: Array<{ label: string; confidence: number }> }>
): LocalVisionLabel[] {
  const best = new Map<string, LocalVisionLabel>();
  for (const frame of results) {
    const top = frame.labels?.[0];
    if (!top || !top.label) continue;
    const existing = best.get(top.label);
    if (!existing || top.confidence > existing.confidence) {
      best.set(top.label, {
        label: top.label,
        confidence: Number(
          Math.max(0, Math.min(1, Number.isFinite(top.confidence) ? top.confidence : 0)).toFixed(4)
        ),
        time: Number(frame.time.toFixed(3)),
      });
    }
  }
  return Array.from(best.values())
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 8);
}

/**
 * Runs the optional model on bounded sampled frames. Without consent this is a
 * no-op (`not_run`); without a stored/verified model or worker it reports
 * `unavailable`. It never throws for availability issues and never fabricates
 * labels when inference fails.
 */
export async function runOptionalLocalVision(
  frames: LocalVisionInferenceFrame[],
  signal?: AbortSignal,
  spec: LocalVisionModelSpec = LOCAL_VISION_MODEL
): Promise<OptionalVisionRunResult> {
  if (!hasLocalVisionConsent()) {
    return { status: "not_run", labels: [], reason: "consent_required", frameCount: frames.length };
  }
  if (!frames || frames.length === 0) {
    return { status: "not_run", labels: [], reason: "no_frames", frameCount: 0 };
  }
  if (signal?.aborted) {
    return { status: "not_run", labels: [], reason: "cancelled", frameCount: frames.length };
  }
  if (typeof Worker === "undefined") {
    return {
      status: "unavailable",
      labels: [],
      reason: "worker_unavailable",
      modelId: spec.id,
      frameCount: frames.length,
    };
  }

  const modelBuffer = await getStoredLocalVisionBuffer(spec);
  if (!modelBuffer) {
    return {
      status: "unavailable",
      labels: [],
      reason: "model_unavailable",
      modelId: spec.id,
      frameCount: frames.length,
    };
  }

  const id = `vision-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const modelCopy = modelBuffer.slice(0);
  const workerFrames = frames.map((frame) => ({
    time: frame.time,
    width: frame.width,
    height: frame.height,
    buffer: frame.buffer.slice(0),
  }));

  let worker: Worker | null = null;
  try {
    worker = new Worker(new URL("../../lib/workers/localVision.worker.ts", import.meta.url), {
      type: "module",
    });
    const result = await new Promise<LocalVisionWorkerResponse>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", onAbort);
        if (worker) {
          worker.onmessage = null;
          worker.onerror = null;
          worker.onmessageerror = null;
        }
      };
      const finish = (value: LocalVisionWorkerResponse | null, error?: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else if (value) resolve(value);
      };
      const onAbort = () => finish(null, new DOMException("Aborted", "AbortError"));
      const timeout = setTimeout(
        () => finish(null, new Error("Local vision model timed out")),
        25_000
      );
      signal?.addEventListener("abort", onAbort, { once: true });
      if (!worker) {
        finish(null, new Error("Local vision worker unavailable"));
        return;
      }
      worker.onmessage = (event: MessageEvent<LocalVisionWorkerResponse>) => {
        const data = event.data;
        if (!data || data.id !== id) return;
        if (data.type === "LOCAL_VISION_SUCCESS") finish(data);
        else finish(null, new Error(data.error || data.code || "Vision inference failed"));
      };
      worker.onerror = () => finish(null, new Error("Local vision worker error"));
      worker.onmessageerror = () => finish(null, new Error("Local vision worker message error"));

      const transferables = [modelCopy, ...workerFrames.map((f) => f.buffer)];
      worker.postMessage(
        {
          type: "ANALYZE_LOCAL_VISION",
          id,
          modelBuffer: modelCopy,
          frames: workerFrames,
          labels: LOCAL_VISION_LABELS,
          topK: 5,
        },
        transferables
      );
    });

    if (result.type !== "LOCAL_VISION_SUCCESS" || !Array.isArray(result.results)) {
      return {
        status: "unavailable",
        labels: [],
        reason: result.code || "inference_failed",
        modelId: spec.id,
        frameCount: frames.length,
      };
    }

    const labels = aggregateLabels(result.results);
    return {
      status: "neural",
      labels,
      modelId: spec.id,
      frameCount: result.results.length,
    };
  } catch (error: any) {
    if (signal?.aborted) {
      return { status: "not_run", labels: [], reason: "cancelled", frameCount: frames.length };
    }
    return {
      status: "unavailable",
      labels: [],
      reason: String(error?.message || error || "inference_failed"),
      modelId: spec.id,
      frameCount: frames.length,
    };
  } finally {
    try {
      worker?.terminate();
    } catch {
      // ignore
    }
  }
}

/** Test helper: clears module memory and persisted consent/model metadata. */
export function __resetLocalVisionForTests(): void {
  memoryModelBuffer = null;
  writeLocal(LOCAL_VISION_CONSENT_KEY, null);
  writeLocal(LOCAL_VISION_META_KEY, null);
}
