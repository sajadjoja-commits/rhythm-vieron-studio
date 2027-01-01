/**
 * Types for the on-device local chat LLM (Phase 1 of the Local AI Director V2).
 *
 * Everything here is local: weights are downloaded once from an official
 * source after explicit consent, verified per file (size + SHA-256), and then
 * loaded offline from IndexedDB into a dedicated Web Worker. No cloud API is
 * ever contacted for inference.
 */

export interface LocalLlmFileSpec {
  /** Relative path inside the model repository, e.g. `onnx/model_quantized.onnx`. */
  path: string;
  /** Official HTTPS download URL. */
  url: string;
  sizeBytes: number;
  sha256: string;
}

export type LocalLlmRuntime = "transformers.js-wasm";
export type LocalLlmTask = "chat";

export interface LocalLlmModelSpec {
  id: string;
  name: string;
  nameAr: string;
  version: string;
  task: LocalLlmTask;
  format: "onnx-transformers";
  runtime: LocalLlmRuntime;
  /** Hugging Face repo id used by transformers.js as the model id. */
  remoteId: string;
  revision: string;
  files: LocalLlmFileSpec[];
  /** Total download size across all files. */
  sizeBytes: number;
  license: string;
  sourceUrl: string;
  minRamMB: number;
  recommendedRamMB: number;
  minFreeStorageMB: number;
  contextTokens: number;
  descriptionAr: string;
  descriptionEn: string;
}

export type LocalLlmMetaStatus = "installed" | "ready" | "corrupt";

export interface LocalLlmMeta {
  id: string;
  specVersion: string;
  status: LocalLlmMetaStatus;
  installedAt: number;
  verifiedAt?: number;
  inferenceVerifiedAt?: number;
  /** Short real output from the mandatory post-install inference check. */
  verificationSample?: string;
  loadMs?: number;
  inferenceMs?: number;
  lastError?: string;
  totalBytes: number;
  files: Array<{ path: string; sizeBytes: number; sha256: string }>;
}

export type LocalLlmStage =
  | "not_installed"
  | "downloading"
  | "verifying_files"
  | "installing"
  | "verifying_inference"
  | "installed_unverified"
  | "ready"
  | "loading"
  | "generating"
  | "corrupt"
  | "error";

export interface LocalLlmStatus {
  modelId: string;
  stage: LocalLlmStage;
  consent: boolean;
  installed: boolean;
  /** True only after the real load + inference verification passed. */
  ready: boolean;
  /** True when the worker currently holds the loaded model in memory. */
  loaded: boolean;
  meta: LocalLlmMeta | null;
  lastError?: string;
}

export type LocalLlmProgressStage =
  | "downloading"
  | "verifying_files"
  | "installing"
  | "verifying_inference"
  | "loading"
  | "generating";

export interface LocalLlmProgress {
  modelId: string;
  stage: LocalLlmProgressStage;
  filePath?: string;
  fileIndex?: number;
  fileCount?: number;
  receivedBytes: number;
  totalBytes: number;
  percent: number;
  speedMBps?: number;
  etaSeconds?: number;
  message?: string;
}

export interface LocalLlmChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LocalLlmGenerateOptions {
  maxNewTokens?: number;
  temperature?: number;
  topP?: number;
  doSample?: boolean;
  repetitionPenalty?: number;
  signal?: AbortSignal;
  onToken?: (token: string) => void;
  onProgress?: (progress: LocalLlmProgress) => void;
}

export interface LocalLlmGenerateResult {
  text: string;
  /** Number of tokens the model reported generating when available. */
  tokens?: number;
  durationMs: number;
  modelId: string;
}

export interface LocalLlmInferenceVerification {
  ok: boolean;
  sample: string;
  loadMs: number;
  inferenceMs: number;
  error?: string;
}

export interface LocalLlmDeviceAssessment {
  eligible: boolean;
  runtimeSupported: boolean;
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
    | "no_worker"
    | "unknown_memory"
    | "unknown_storage"
  >;
}

export type LocalLlmErrorCode =
  | "LLM_CONSENT_REQUIRED"
  | "LLM_MODEL_NOT_FOUND"
  | "LLM_DEVICE_MEMORY_INSUFFICIENT"
  | "LLM_DEVICE_STORAGE_INSUFFICIENT"
  | "LLM_DEVICE_UNSUPPORTED"
  | "LLM_DOWNLOAD_FAILED"
  | "LLM_SIZE_MISMATCH"
  | "LLM_CHECKSUM_MISMATCH"
  | "LLM_VERIFICATION_FAILED"
  | "LLM_INFERENCE_VERIFICATION_FAILED"
  | "LLM_NOT_READY"
  | "LLM_LOAD_FAILED"
  | "LLM_GENERATION_FAILED"
  | "LLM_CANCELLED"
  | "LLM_STORAGE_UNAVAILABLE";

export class LocalLlmError extends Error {
  public readonly code: LocalLlmErrorCode;
  public readonly cause?: unknown;

  constructor(code: LocalLlmErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = "LocalLlmError";
    this.code = code;
    this.cause = cause;
  }
}

export const LOCAL_LLM_CONSENT_KEY = "vireon:local_llm:consent_v1";
export const LOCAL_LLM_EVENT = "vireon_local_llm_changed";
