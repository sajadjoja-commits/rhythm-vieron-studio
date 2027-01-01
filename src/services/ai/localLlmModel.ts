/**
 * On-device chat LLM lifecycle (Phase 1 of the Local AI Director V2).
 *
 * - Explicit user consent is required before any download.
 * - Every file is downloaded sequentially, resumably (OPFS when available),
 *   size-checked and SHA-256 verified before being staged.
 * - Staged files are re-verified, then committed atomically to IndexedDB.
 * - A model is only marked `ready` after the dedicated worker really loads the
 *   weights and produces a non-empty greedy completion. Until then it stays
 *   `installed_unverified`, and hash/size corruption flips it to `corrupt`.
 * - Inference is strictly offline from IndexedDB through a custom cache in the
 *   worker; no network fallback exists.
 */

import { Capacitor, getNativeInfo } from "@/lib/native";
import { getVireonAIPlugin } from "./AndroidNativeAIProvider";
import {
  openResumableDownload,
  type ResumableDownload,
} from "./modelDownloadStorage";
import {
  getLocalLlmFileStore,
  hashBlobSha256,
  type LocalLlmFileStore,
  type StoredLlmFileRecord,
} from "./localLlm/fileStore";
import { DEFAULT_LOCAL_LLM_MODEL, getLocalLlmSpec } from "./localLlm/spec";
import {
  LOCAL_LLM_CONSENT_KEY,
  LOCAL_LLM_EVENT,
  LocalLlmError,
  type LocalLlmChatMessage,
  type LocalLlmDeviceAssessment,
  type LocalLlmGenerateOptions,
  type LocalLlmGenerateResult,
  type LocalLlmInferenceVerification,
  type LocalLlmMeta,
  type LocalLlmModelSpec,
  type LocalLlmProgress,
  type LocalLlmProgressStage,
  type LocalLlmStage,
  type LocalLlmStatus,
} from "./localLlm/types";
import {
  createBrowserLocalLlmWorkerClient,
  type LocalLlmWorkerClient,
} from "./localLlm/workerClient";

export interface LocalLlmManagerDeps {
  fileStore?: LocalLlmFileStore;
  worker?: LocalLlmWorkerClient;
  fetchImpl?: typeof fetch;
  assessDevice?: (spec: LocalLlmModelSpec) => Promise<LocalLlmDeviceAssessment>;
  openResumable?: (
    key: string,
    options?: { discardExisting?: boolean }
  ) => Promise<ResumableDownload | null>;
  now?: () => number;
  getConsent?: () => boolean;
}

const MB = 1024 * 1024;

export function hasLocalLlmConsent(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(LOCAL_LLM_CONSENT_KEY) === "1";
  } catch {
    return false;
  }
}

export function setLocalLlmConsent(granted: boolean): void {
  try {
    if (typeof localStorage !== "undefined") {
      if (granted) localStorage.setItem(LOCAL_LLM_CONSENT_KEY, "1");
      else localStorage.removeItem(LOCAL_LLM_CONSENT_KEY);
    }
  } catch {
    /* storage unavailable */
  }
  emitLocalLlmEvent(DEFAULT_LOCAL_LLM_MODEL.id);
}

function emitLocalLlmEvent(modelId: string): void {
  try {
    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
      window.dispatchEvent(new CustomEvent(LOCAL_LLM_EVENT, { detail: { modelId } }));
    }
  } catch {
    /* ignore */
  }
}

function isAbortLike(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  return name === "AbortError" || name === "TimeoutError";
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new LocalLlmError("LLM_CANCELLED", "Local model operation was cancelled");
  }
}

/**
 * Reads a stream chunk but rejects as soon as the signal aborts, even if the
 * underlying reader ignores the abort signal. Cancels the stream so no late
 * bytes are appended after cancellation.
 */
async function readChunkWithAbort(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal?: AbortSignal
): Promise<ReadableStreamReadResult<Uint8Array>> {
  if (!signal) return await reader.read();
  if (signal.aborted) {
    try {
      await reader.cancel();
    } catch {
      /* ignore */
    }
    throw new LocalLlmError("LLM_CANCELLED", "Local model download was cancelled");
  }
  return await new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
    const onAbort = () => {
      try {
        void reader.cancel().catch(() => undefined);
      } catch {
        /* ignore */
      }
      reject(new LocalLlmError("LLM_CANCELLED", "Local model download was cancelled"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    reader.read().then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
}

async function detectMemoryMB(): Promise<number | null> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
    try {
      const plugin = getVireonAIPlugin();
      if (plugin) {
        const caps = await plugin.getAICapabilities();
        const value =
          caps?.memory?.totalMB ?? caps?.totalMemoryMB ?? caps?.availableMemoryMB;
        if (typeof value === "number" && Number.isFinite(value) && value > 0) {
          return Math.round(value);
        }
      }
    } catch {
      /* fall through */
    }
  }
  const hint =
    typeof navigator !== "undefined" ? (navigator as unknown as { deviceMemory?: number }).deviceMemory : undefined;
  if (typeof hint === "number" && Number.isFinite(hint) && hint > 0) {
    return Math.round(hint * 1024);
  }
  return null;
}

/** Assesses real device resources before allowing a model download. */
export async function assessLocalLlmDevice(
  spec: LocalLlmModelSpec = DEFAULT_LOCAL_LLM_MODEL
): Promise<LocalLlmDeviceAssessment> {
  const memoryMB = await detectMemoryMB();
  const memoryKnown = memoryMB !== null;

  let freeStorageMB: number | null = null;
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
    try {
      const info = getNativeInfo();
      if (info && typeof info.freeStorageBytes === "number" && info.freeStorageBytes > 0) {
        freeStorageMB = info.freeStorageBytes / MB;
      }
    } catch {
      freeStorageMB = null;
    }
  }
  if (freeStorageMB === null) {
    try {
      const storage =
        typeof navigator !== "undefined"
          ? (navigator as unknown as { storage?: { estimate?: () => Promise<{ quota?: number; usage?: number }> } }).storage
          : undefined;
      if (storage && typeof storage.estimate === "function") {
        const estimate = await storage.estimate();
        if (
          estimate &&
          typeof estimate.quota === "number" &&
          typeof estimate.usage === "number" &&
          Number.isFinite(estimate.quota) &&
          Number.isFinite(estimate.usage)
        ) {
          freeStorageMB = Math.max(0, (estimate.quota - estimate.usage) / MB);
        }
      }
    } catch {
      freeStorageMB = null;
    }
  }
  const storageKnown = freeStorageMB !== null;

  const runtimeSupported = typeof WebAssembly !== "undefined";
  const workerSupported = typeof Worker !== "undefined";
  const reasons: LocalLlmDeviceAssessment["reasons"] = [];
  if (!runtimeSupported) reasons.push("no_wasm");
  if (!workerSupported) reasons.push("no_worker");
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
    (reason) =>
      reason === "no_wasm" ||
      reason === "no_worker" ||
      reason === "low_memory" ||
      reason === "low_storage"
  );
  return {
    eligible: !blocking,
    runtimeSupported,
    memoryMB,
    memoryKnown,
    freeStorageMB: freeStorageMB === null ? null : Math.round(freeStorageMB),
    storageKnown,
    requiredMemoryMB: spec.minRamMB,
    requiredStorageMB: spec.minFreeStorageMB,
    reasons,
  };
}

function deviceError(assessment: LocalLlmDeviceAssessment, spec: LocalLlmModelSpec): LocalLlmError {
  if (assessment.reasons.includes("low_memory")) {
    return new LocalLlmError(
      "LLM_DEVICE_MEMORY_INSUFFICIENT",
      `Device memory is below the ${spec.minRamMB} MB minimum required to run ${spec.name}`
    );
  }
  if (assessment.reasons.includes("low_storage")) {
    return new LocalLlmError(
      "LLM_DEVICE_STORAGE_INSUFFICIENT",
      `Free storage is below the ${spec.minFreeStorageMB} MB minimum required to install ${spec.name}`
    );
  }
  return new LocalLlmError(
    "LLM_DEVICE_UNSUPPORTED",
    "This device does not support local WebAssembly/Worker model inference"
  );
}

interface DownloadProgressInput {
  spec: LocalLlmModelSpec;
  filePath: string;
  fileIndex: number;
  fileCount: number;
  completedBefore: number;
  inFileBytes: number;
  sessionStart: number;
  sessionBaseline: number;
  onProgress?: (progress: LocalLlmProgress) => void;
  now: number;
}

function reportDownloadProgress(input: DownloadProgressInput): void {
  const { spec, completedBefore, inFileBytes, sessionBaseline, sessionStart, onProgress, now } = input;
  if (!onProgress) return;
  const receivedBytes = Math.min(spec.sizeBytes, completedBefore + inFileBytes);
  const elapsedSec = Math.max(0, (now - sessionStart) / 1000);
  const sessionBytes = Math.max(0, receivedBytes - sessionBaseline);
  const speedMBps = elapsedSec > 0.4 && sessionBytes > 0 ? sessionBytes / MB / elapsedSec : undefined;
  const remaining = Math.max(0, spec.sizeBytes - receivedBytes);
  const etaSeconds =
    speedMBps && speedMBps > 0 ? Math.max(0, Math.round(remaining / MB / speedMBps)) : undefined;
  onProgress({
    modelId: spec.id,
    stage: "downloading",
    filePath: input.filePath,
    fileIndex: input.fileIndex,
    fileCount: input.fileCount,
    receivedBytes,
    totalBytes: spec.sizeBytes,
    percent: Math.min(100, Math.floor((receivedBytes / Math.max(1, spec.sizeBytes)) * 100)),
    speedMBps,
    etaSeconds,
  });
}

function reportStage(
  spec: LocalLlmModelSpec,
  stage: LocalLlmProgressStage,
  percent: number,
  onProgress?: (progress: LocalLlmProgress) => void,
  extra?: Partial<LocalLlmProgress>
): void {
  onProgress?.({
    modelId: spec.id,
    stage,
    receivedBytes: stage === "downloading" ? extra?.receivedBytes ?? 0 : spec.sizeBytes,
    totalBytes: spec.sizeBytes,
    percent: Math.max(0, Math.min(100, Math.round(percent))),
    ...extra,
  });
}

export class LocalLlmModelManager {
  private readonly deps: LocalLlmManagerDeps;
  private workerInstance: LocalLlmWorkerClient | null = null;

  constructor(deps: LocalLlmManagerDeps = {}) {
    this.deps = deps;
  }

  private get store(): LocalLlmFileStore {
    return this.deps.fileStore ?? getLocalLlmFileStore();
  }

  private get worker(): LocalLlmWorkerClient {
    if (this.deps.worker) return this.deps.worker;
    if (!this.workerInstance) {
      this.workerInstance = createBrowserLocalLlmWorkerClient();
    }
    return this.workerInstance;
  }

  private get fetchImpl(): typeof fetch {
    if (this.deps.fetchImpl) return this.deps.fetchImpl;
    if (typeof fetch !== "function") {
      throw new LocalLlmError("LLM_DOWNLOAD_FAILED", "Network fetch is unavailable");
    }
    return fetch.bind(globalThis);
  }

  private get now(): () => number {
    return this.deps.now ?? (() => Date.now());
  }

  private get consenter(): () => boolean {
    return this.deps.getConsent ?? hasLocalLlmConsent;
  }

  private resolveSpec(modelId?: string): LocalLlmModelSpec {
    const spec = getLocalLlmSpec(modelId ?? DEFAULT_LOCAL_LLM_MODEL.id);
    if (!spec) {
      throw new LocalLlmError("LLM_MODEL_NOT_FOUND", `Unknown local chat model: ${modelId}`);
    }
    return spec;
  }

  private async assess(spec: LocalLlmModelSpec): Promise<LocalLlmDeviceAssessment> {
    if (this.deps.assessDevice) return await this.deps.assessDevice(spec);
    return await assessLocalLlmDevice(spec);
  }

  private async openResumable(
    key: string,
    options?: { discardExisting?: boolean }
  ): Promise<ResumableDownload | null> {
    if (this.deps.openResumable) return await this.deps.openResumable(key, options);
    return await openResumableDownload(key, options);
  }

  private async hasAllInstalledFiles(spec: LocalLlmModelSpec): Promise<boolean> {
    for (const file of spec.files) {
      const record = await this.store.readRecord(spec.id, file.path);
      if (!record || !record.blob) return false;
      if (record.size !== file.sizeBytes || record.blob.size !== file.sizeBytes) return false;
      if (record.sha256.toLowerCase() !== file.sha256.toLowerCase()) return false;
    }
    return true;
  }

  async getStatus(modelId: string = DEFAULT_LOCAL_LLM_MODEL.id): Promise<LocalLlmStatus> {
    const spec = this.resolveSpec(modelId);
    const consent = this.consenter();
    const stored = await this.store.getMeta(spec.id);
    const meta = stored && stored.specVersion === spec.version ? stored : null;
    const loaded = this.worker.isLoaded(spec.id);
    if (!meta) {
      return {
        modelId: spec.id,
        stage: "not_installed",
        consent,
        installed: false,
        ready: false,
        loaded: false,
        meta: null,
      };
    }

    const filesOk = await this.hasAllInstalledFiles(spec);
    let effectiveMeta = meta;
    if (!filesOk && meta.status !== "corrupt") {
      effectiveMeta = {
        ...meta,
        status: "corrupt",
        lastError: "One or more installed model files are missing or have an unexpected size",
      };
      await this.store.putMeta(effectiveMeta);
    }

    const installed = filesOk;
    const ready =
      installed &&
      effectiveMeta.status === "ready" &&
      typeof effectiveMeta.inferenceVerifiedAt === "number" &&
      effectiveMeta.inferenceVerifiedAt > 0;

    let stage: LocalLlmStage;
    if (effectiveMeta.status === "corrupt") stage = "corrupt";
    else if (ready) stage = "ready";
    else if (installed) stage = "installed_unverified";
    else stage = "not_installed";

    return {
      modelId: spec.id,
      stage,
      consent,
      installed,
      ready,
      loaded,
      meta: effectiveMeta,
      lastError: effectiveMeta.lastError,
    };
  }

  /**
   * Downloads, verifies, installs and verifies inference for a model.
   * Existing verified staged files are reused; partial OPFS downloads resume
   * with HTTP Range. The model becomes `ready` only after real inference.
   */
  async install(
    modelId: string = DEFAULT_LOCAL_LLM_MODEL.id,
    options?: {
      signal?: AbortSignal;
      onProgress?: (progress: LocalLlmProgress) => void;
    }
  ): Promise<LocalLlmMeta> {
    const spec = this.resolveSpec(modelId);
    const signal = options?.signal;
    const onProgress = options?.onProgress;

    if (!this.consenter()) {
      throw new LocalLlmError(
        "LLM_CONSENT_REQUIRED",
        "Explicit user consent is required before downloading the local chat model"
      );
    }
    checkAborted(signal);

    const assessment = await this.assess(spec);
    if (!assessment.eligible) throw deviceError(assessment, spec);
    checkAborted(signal);

    const existing = await this.store.getMeta(spec.id);
    if (existing && existing.specVersion === spec.version && existing.status === "ready") {
      if (await this.hasAllInstalledFiles(spec)) {
        emitLocalLlmEvent(spec.id);
        return existing;
      }
      const corrupt: LocalLlmMeta = {
        ...existing,
        status: "corrupt",
        lastError: "Installed model files are missing or corrupted",
      };
      await this.store.putMeta(corrupt);
    }

    const now = this.now;
    const installStarted = now();
    let completedBytes = 0;
    const totalFiles = spec.files.length;

    let reuseInstalledFiles = false;
    let reuseMeta: LocalLlmMeta | null = null;
    if (
      existing &&
      existing.specVersion === spec.version &&
      (existing.status === "installed" || existing.status === "ready") &&
      (await this.hasAllInstalledFiles(spec))
    ) {
      reportStage(spec, "verifying_files", 0, onProgress);
      try {
        reuseMeta = await this.verifyInstalledFiles(spec.id, { signal });
        reuseInstalledFiles = true;
      } catch (error) {
        if (error instanceof LocalLlmError && error.code === "LLM_CANCELLED") throw error;
        reuseInstalledFiles = false;
      }
    }

    let installedMeta: LocalLlmMeta;
    if (reuseInstalledFiles && reuseMeta) {
      installedMeta = reuseMeta;
    } else {
      // Reuse verified staged files from previous attempts; discard stale ones.
      for (const file of spec.files) {
        const staged = await this.store.getStaged(spec.id, file.path);
        if (staged) {
          const valid =
            staged.modelId === spec.id &&
            staged.path === file.path &&
            staged.size === file.sizeBytes &&
            staged.sha256.toLowerCase() === file.sha256.toLowerCase() &&
            staged.blob &&
            staged.blob.size === file.sizeBytes;
          if (valid) {
            completedBytes += file.sizeBytes;
          } else {
            await this.store.deleteStaged(spec.id, file.path);
          }
        }
      }

      for (let index = 0; index < totalFiles; index++) {
        const file = spec.files[index];
        checkAborted(signal);
        const alreadyStaged = await this.store.getStaged(spec.id, file.path);
        if (alreadyStaged && alreadyStaged.size === file.sizeBytes) {
          continue;
        }
        await this.downloadAndStageFile({
          spec,
          file,
          fileIndex: index,
          fileCount: totalFiles,
          completedBefore: completedBytes,
          installStarted,
          signal,
          onProgress,
        });
        completedBytes += file.sizeBytes;
      }

      // Re-verify staged bytes before the atomic commit.
      reportStage(spec, "verifying_files", 0, onProgress);
      for (let index = 0; index < totalFiles; index++) {
        checkAborted(signal);
        const file = spec.files[index];
        const staged = await this.store.getStaged(spec.id, file.path);
        if (!staged || !staged.blob) {
          throw new LocalLlmError(
            "LLM_VERIFICATION_FAILED",
            `Staged file is missing during verification: ${file.path}`
          );
        }
        if (staged.size !== file.sizeBytes || staged.blob.size !== file.sizeBytes) {
          await this.store.deleteStaged(spec.id, file.path);
          throw new LocalLlmError(
            "LLM_SIZE_MISMATCH",
            `Staged file ${file.path} has unexpected size (${staged.blob.size} vs ${file.sizeBytes})`
          );
        }
        const digest = (await hashBlobSha256(staged.blob)).toLowerCase();
        if (digest !== file.sha256.toLowerCase()) {
          await this.store.deleteStaged(spec.id, file.path);
          throw new LocalLlmError(
            "LLM_CHECKSUM_MISMATCH",
            `Staged file ${file.path} failed SHA-256 verification`
          );
        }
        reportStage(spec, "verifying_files", ((index + 1) / totalFiles) * 100, onProgress, {
          filePath: file.path,
          fileIndex: index,
          fileCount: totalFiles,
        });
      }

      reportStage(spec, "installing", 0, onProgress);
      checkAborted(signal);
      try {
        await this.store.commit(
          spec.id,
          spec.files.map((file) => file.path)
        );
      } catch (error) {
        throw new LocalLlmError(
          "LLM_STORAGE_UNAVAILABLE",
          `Failed to install verified model files: ${
            (error as Error | undefined)?.message ?? String(error)
          }`,
          error
        );
      }

      const installedAt = now();
      installedMeta = {
        id: spec.id,
        specVersion: spec.version,
        status: "installed",
        installedAt,
        totalBytes: spec.sizeBytes,
        files: spec.files.map((file) => ({
          path: file.path,
          sizeBytes: file.sizeBytes,
          sha256: file.sha256,
        })),
        lastError: undefined,
      };
      await this.store.putMeta(installedMeta);
      emitLocalLlmEvent(spec.id);
      reportStage(spec, "installing", 100, onProgress);
    }

    // Mandatory real load + inference check before marking ready.
    reportStage(spec, "verifying_inference", 0, onProgress);
    let verification: LocalLlmInferenceVerification;
    try {
      verification = await this.worker.verify(spec, signal);
    } catch (error) {
      if (signal?.aborted || error instanceof LocalLlmError) {
        const code =
          error instanceof LocalLlmError ? error.code : ("LLM_CANCELLED" as const);
        const message =
          error instanceof LocalLlmError
            ? error.message
            : "Local model verification was cancelled";
        if (code !== "LLM_CANCELLED") {
          const failed: LocalLlmMeta = {
            ...installedMeta,
            lastError: message,
          };
          await this.store.putMeta(failed);
          emitLocalLlmEvent(spec.id);
        }
        throw error instanceof LocalLlmError
          ? error
          : new LocalLlmError(code, message, error);
      }
      const failed: LocalLlmMeta = {
        ...installedMeta,
        lastError: String((error as Error | undefined)?.message ?? error),
      };
      await this.store.putMeta(failed);
      emitLocalLlmEvent(spec.id);
      throw new LocalLlmError(
        "LLM_INFERENCE_VERIFICATION_FAILED",
        `Local model failed inference verification: ${failed.lastError}`,
        error
      );
    } finally {
      try {
        await this.worker.unload();
      } catch {
        /* worker already terminated */
      }
    }

    if (signal?.aborted) {
      throw new LocalLlmError("LLM_CANCELLED", "Local model verification was cancelled");
    }

    if (!verification.ok) {
      const failed: LocalLlmMeta = {
        ...installedMeta,
        lastError: verification.error ?? "Model produced no output during verification",
      };
      await this.store.putMeta(failed);
      emitLocalLlmEvent(spec.id);
      throw new LocalLlmError(
        "LLM_INFERENCE_VERIFICATION_FAILED",
        `Local model failed inference verification: ${failed.lastError}`
      );
    }

    const verifiedAt = now();
    const readyMeta: LocalLlmMeta = {
      ...installedMeta,
      status: "ready",
      verifiedAt,
      inferenceVerifiedAt: verifiedAt,
      verificationSample: verification.sample,
      loadMs: verification.loadMs,
      inferenceMs: verification.inferenceMs,
      lastError: undefined,
    };
    await this.store.putMeta(readyMeta);
    emitLocalLlmEvent(spec.id);
    reportStage(spec, "verifying_inference", 100, onProgress, {
      message: `Verified: ${verification.sample.slice(0, 40)}`,
    });
    return readyMeta;
  }

  private async downloadAndStageFile(params: {
    spec: LocalLlmModelSpec;
    file: LocalLlmModelSpec["files"][number];
    fileIndex: number;
    fileCount: number;
    completedBefore: number;
    installStarted: number;
    signal?: AbortSignal;
    onProgress?: (progress: LocalLlmProgress) => void;
  }): Promise<void> {
    const { spec, file, fileIndex, fileCount, completedBefore, installStarted, signal, onProgress } = params;
    const now = this.now;
    const sessionBaseline = completedBefore;
    const key = `llm_${spec.id}_${spec.version}_${file.path}`;

    let handle = await this.openResumable(key, { discardExisting: false });
    if (handle && handle.existingBytes > file.sizeBytes) {
      await handle.discard();
      handle = await this.openResumable(key, { discardExisting: true });
    }

    const report = (inFileBytes: number) => {
      reportDownloadProgress({
        spec,
        filePath: file.path,
        fileIndex,
        fileCount,
        completedBefore,
        inFileBytes,
        sessionStart: installStarted,
        sessionBaseline,
        onProgress,
        now: now(),
      });
    };

    const finishBlobFromHandle = async (active: ResumableDownload): Promise<Blob> => {
      await active.close();
      if (active.existingBytes !== file.sizeBytes) {
        await active.discard();
        throw new LocalLlmError(
          "LLM_SIZE_MISMATCH",
          `Expected ${file.sizeBytes} bytes for ${file.path}, got ${active.existingBytes}`
        );
      }
      const rawBlob = active.toBlob ? await active.toBlob() : new Blob([await active.readAll()]);
      // An OPFS-backed File stays tied to the partial file. Storing that File
      // in IndexedDB and then deleting the partial file can leave a dangling
      // blob that fails to read ("Failed to fetch") in the inference worker.
      // Copy its bytes into a standalone Blob so the staged copy no longer
      // depends on the OPFS handle. Environments whose Blob lacks
      // arrayBuffer() (e.g. older jsdom) already produce detached bytes.
      const canCopyFromBlob =
        typeof (rawBlob as { arrayBuffer?: unknown } | null)?.arrayBuffer === "function";
      const blob =
        active.toBlob && canCopyFromBlob
          ? new Blob([await rawBlob.arrayBuffer()], { type: "application/octet-stream" })
          : rawBlob;
      if (blob.size !== file.sizeBytes) {
        await active.discard();
        throw new LocalLlmError(
          "LLM_SIZE_MISMATCH",
          `Expected ${file.sizeBytes} bytes for ${file.path}, got ${blob.size}`
        );
      }
      return blob;
    };

    const verifyStageAndStore = async (blob: Blob, discardHandle?: ResumableDownload): Promise<void> => {
      const digest = (await hashBlobSha256(blob)).toLowerCase();
      if (digest !== file.sha256.toLowerCase()) {
        if (discardHandle) await discardHandle.discard();
        throw new LocalLlmError(
          "LLM_CHECKSUM_MISMATCH",
          `SHA-256 mismatch for ${file.path}`
        );
      }
      const record: StoredLlmFileRecord = {
        key: `${spec.id}/${file.path}`,
        modelId: spec.id,
        path: file.path,
        blob,
        size: blob.size,
        sha256: digest,
      };
      try {
        await this.store.putStaged(record);
      } catch (error) {
        if (discardHandle) await discardHandle.discard();
        throw new LocalLlmError(
          "LLM_STORAGE_UNAVAILABLE",
          `Failed to stage ${file.path}: ${(error as Error | undefined)?.message ?? String(error)}`,
          error
        );
      }
      if (discardHandle) {
        try {
          await discardHandle.discard();
        } catch {
          /* partial cleanup is best effort */
        }
      }
    };

    // A previously completed partial file: verify it directly without network.
    if (handle && handle.existingBytes === file.sizeBytes) {
      report(file.sizeBytes);
      const blob = await finishBlobFromHandle(handle);
      const digest = (await hashBlobSha256(blob)).toLowerCase();
      if (digest === file.sha256.toLowerCase()) {
        await verifyStageAndStore(blob, handle);
        return;
      }
      // Existing complete partial is corrupt: restart this file from scratch.
      await handle.discard();
      handle = await this.openResumable(key, { discardExisting: true });
    }

    let existing = handle ? handle.existingBytes : 0;
    if (existing > 0) report(existing);
    const headers: Record<string, string> = {};
    if (existing > 0) headers.Range = `bytes=${existing}-`;

    let response: Response;
    try {
      checkAborted(signal);
      response = await this.fetchImpl(file.url, {
        method: "GET",
        headers,
        signal,
        cache: "no-store",
      });
    } catch (error) {
      if (handle) {
        try {
          await handle.close();
        } catch {
          /* ignore */
        }
      }
      if (signal?.aborted || isAbortLike(error) || (error instanceof LocalLlmError && error.code === "LLM_CANCELLED")) {
        throw new LocalLlmError("LLM_CANCELLED", "Local model download was cancelled", error);
      }
      throw new LocalLlmError(
        "LLM_DOWNLOAD_FAILED",
        `Failed to download ${file.path}: ${(error as Error | undefined)?.message ?? String(error)}`,
        error
      );
    }

    if (existing > 0 && response.status === 200 && handle) {
      // Server ignored Range: restart this file from byte zero.
      try {
        await response.body?.cancel();
      } catch {
        /* ignore */
      }
      await handle.discard();
      handle = await this.openResumable(key, { discardExisting: true });
      existing = 0;
      try {
        response = await this.fetchImpl(file.url, {
          method: "GET",
          signal,
          cache: "no-store",
        });
      } catch (error) {
        if (signal?.aborted || isAbortLike(error)) {
          throw new LocalLlmError("LLM_CANCELLED", "Local model download was cancelled", error);
        }
        throw new LocalLlmError(
          "LLM_DOWNLOAD_FAILED",
          `Failed to download ${file.path}: ${(error as Error | undefined)?.message ?? String(error)}`,
          error
        );
      }
    }

    if (!response.ok) {
      if (handle) {
        try {
          await handle.close();
        } catch {
          /* ignore */
        }
      }
      if (response.status === 416 && existing >= file.sizeBytes) {
        // Range beyond EOF; discard and let the next attempt start clean.
        if (handle) await handle.discard();
      }
      throw new LocalLlmError(
        "LLM_DOWNLOAD_FAILED",
        `HTTP ${response.status} ${response.statusText || ""} downloading ${file.path}`.trim()
      );
    }

    let receivedInFile = existing;
    const chunks: Uint8Array[] = [];
    try {
      const reader = response.body?.getReader();
      if (!reader) {
        const buffer = new Uint8Array(await response.arrayBuffer());
        checkAborted(signal);
        if (handle) await handle.append(buffer);
        else chunks.push(buffer);
        receivedInFile += buffer.byteLength;
        report(receivedInFile);
      } else {
        while (true) {
          checkAborted(signal);
          const { done, value } = await readChunkWithAbort(reader, signal);
          if (done) break;
          if (value && value.byteLength > 0) {
            if (receivedInFile + value.byteLength > file.sizeBytes) {
              try {
                await reader.cancel();
              } catch {
                /* ignore */
              }
              if (handle) await handle.discard();
              throw new LocalLlmError(
                "LLM_SIZE_MISMATCH",
                `Downloaded more than the expected ${file.sizeBytes} bytes for ${file.path}`
              );
            }
            if (handle) await handle.append(value);
            else chunks.push(value);
            receivedInFile += value.byteLength;
            report(receivedInFile);
          }
        }
      }
    } catch (error) {
      if (handle) {
        try {
          await handle.close();
        } catch {
          /* ignore */
        }
      }
      if (error instanceof LocalLlmError) throw error;
      if (signal?.aborted || isAbortLike(error)) {
        throw new LocalLlmError("LLM_CANCELLED", "Local model download was cancelled", error);
      }
      throw new LocalLlmError(
        "LLM_DOWNLOAD_FAILED",
        `Connection failed while downloading ${file.path}: ${
          (error as Error | undefined)?.message ?? String(error)
        }`,
        error
      );
    }

    if (handle) {
      const blob = await finishBlobFromHandle(handle);
      await verifyStageAndStore(blob, handle);
    } else {
      const blob = new Blob(chunks as BlobPart[], { type: "application/octet-stream" });
      if (blob.size !== file.sizeBytes) {
        throw new LocalLlmError(
          "LLM_SIZE_MISMATCH",
          `Expected ${file.sizeBytes} bytes for ${file.path}, got ${blob.size}`
        );
      }
      await verifyStageAndStore(blob);
    }
  }

  /**
   * Recomputes SHA-256 for every installed file. Detects corrupted/missing
   * files and marks the model corrupt; never promotes an unverified install.
   */
  async verifyInstalledFiles(
    modelId: string = DEFAULT_LOCAL_LLM_MODEL.id,
    options?: { signal?: AbortSignal }
  ): Promise<LocalLlmMeta> {
    const spec = this.resolveSpec(modelId);
    const signal = options?.signal;
    const meta = await this.store.getMeta(spec.id);
    if (!meta || meta.specVersion !== spec.version) {
      throw new LocalLlmError("LLM_MODEL_NOT_FOUND", "Local model is not installed");
    }
    for (const file of spec.files) {
      checkAborted(signal);
      const record = await this.store.readRecord(spec.id, file.path);
      if (!record || !record.blob) {
        const corrupt: LocalLlmMeta = {
          ...meta,
          status: "corrupt",
          lastError: `Missing installed file: ${file.path}`,
        };
        await this.store.putMeta(corrupt);
        emitLocalLlmEvent(spec.id);
        throw new LocalLlmError("LLM_VERIFICATION_FAILED", corrupt.lastError!);
      }
      if (record.blob.size !== file.sizeBytes) {
        const corrupt: LocalLlmMeta = {
          ...meta,
          status: "corrupt",
          lastError: `Size mismatch for ${file.path}`,
        };
        await this.store.putMeta(corrupt);
        emitLocalLlmEvent(spec.id);
        throw new LocalLlmError("LLM_SIZE_MISMATCH", corrupt.lastError!);
      }
      const digest = (await hashBlobSha256(record.blob)).toLowerCase();
      if (digest !== file.sha256.toLowerCase()) {
        const corrupt: LocalLlmMeta = {
          ...meta,
          status: "corrupt",
          lastError: `SHA-256 mismatch for ${file.path}`,
        };
        await this.store.putMeta(corrupt);
        emitLocalLlmEvent(spec.id);
        throw new LocalLlmError("LLM_CHECKSUM_MISMATCH", corrupt.lastError!);
      }
    }
    const verifiedAt = this.now();
    const previouslyVerified =
      (meta.status === "ready" || meta.status === "corrupt") &&
      typeof meta.inferenceVerifiedAt === "number" &&
      meta.inferenceVerifiedAt > 0 &&
      typeof meta.verificationSample === "string" &&
      meta.verificationSample.length > 0;
    const updated: LocalLlmMeta = {
      ...meta,
      status: previouslyVerified ? "ready" : "installed",
      verifiedAt,
      lastError: undefined,
    };
    await this.store.putMeta(updated);
    emitLocalLlmEvent(spec.id);
    return updated;
  }

  async load(
    modelId: string = DEFAULT_LOCAL_LLM_MODEL.id,
    options?: { signal?: AbortSignal }
  ): Promise<{ loadMs: number }> {
    const spec = this.resolveSpec(modelId);
    const status = await this.getStatus(spec.id);
    if (!status.ready) {
      throw new LocalLlmError(
        "LLM_NOT_READY",
        "Local chat model is not verified and ready yet"
      );
    }
    try {
      const result = await this.worker.load(spec, options?.signal);
      emitLocalLlmEvent(spec.id);
      return result;
    } catch (error) {
      if (
        options?.signal?.aborted ||
        (error instanceof LocalLlmError && error.code === "LLM_CANCELLED")
      ) {
        throw error instanceof LocalLlmError
          ? error
          : new LocalLlmError("LLM_CANCELLED", "Model load was cancelled", error);
      }
      throw new LocalLlmError(
        "LLM_LOAD_FAILED",
        `Failed to load local model: ${(error as Error | undefined)?.message ?? String(error)}`,
        error
      );
    }
  }

  async generate(
    messages: LocalLlmChatMessage[],
    options: LocalLlmGenerateOptions & { modelId?: string } = {}
  ): Promise<LocalLlmGenerateResult> {
    const modelId = options.modelId ?? DEFAULT_LOCAL_LLM_MODEL.id;
    const spec = this.resolveSpec(modelId);
    const status = await this.getStatus(spec.id);
    if (!status.ready) {
      throw new LocalLlmError("LLM_NOT_READY", "Local chat model is not verified and ready yet");
    }
    if (!this.worker.isLoaded(spec.id)) {
      await this.load(spec.id, { signal: options.signal });
    }
    try {
      return await this.worker.generate(spec.id, messages, options);
    } catch (error) {
      if (
        options.signal?.aborted ||
        (error instanceof LocalLlmError && error.code === "LLM_CANCELLED")
      ) {
        throw new LocalLlmError("LLM_CANCELLED", "Local generation was cancelled", error);
      }
      if (error instanceof LocalLlmError) throw error;
      throw new LocalLlmError(
        "LLM_GENERATION_FAILED",
        `Local generation failed: ${(error as Error | undefined)?.message ?? String(error)}`,
        error
      );
    }
  }

  cancel(): void {
    this.worker.cancel();
    emitLocalLlmEvent(DEFAULT_LOCAL_LLM_MODEL.id);
  }

  async unload(modelId: string = DEFAULT_LOCAL_LLM_MODEL.id): Promise<void> {
    try {
      await this.worker.unload();
    } catch {
      /* worker terminated */
    }
    emitLocalLlmEvent(modelId);
  }

  async deleteModel(modelId: string = DEFAULT_LOCAL_LLM_MODEL.id): Promise<void> {
    const spec = this.resolveSpec(modelId);
    try {
      await this.worker.unload();
    } catch {
      /* ignore */
    }
    // Best-effort removal of resumable partial downloads.
    for (const file of spec.files) {
      const key = `llm_${spec.id}_${spec.version}_${file.path}`;
      try {
        const handle = await this.openResumable(key);
        if (handle) await handle.discard();
      } catch {
        /* ignore */
      }
    }
    await this.store.deleteModel(spec.id);
    await this.store.deleteMeta(spec.id);
    emitLocalLlmEvent(spec.id);
  }
}

export const localLlmManager = new LocalLlmModelManager();

/** Convenience wrappers used by UI and the chat provider. */
export async function getLocalLlmStatus(modelId?: string): Promise<LocalLlmStatus> {
  return await localLlmManager.getStatus(modelId);
}

export async function installLocalLlmModel(
  modelId?: string,
  options?: { signal?: AbortSignal; onProgress?: (progress: LocalLlmProgress) => void }
): Promise<LocalLlmMeta> {
  return await localLlmManager.install(modelId, options);
}

export async function loadLocalLlmModel(
  modelId?: string,
  options?: { signal?: AbortSignal }
): Promise<{ loadMs: number }> {
  return await localLlmManager.load(modelId, options);
}

export async function unloadLocalLlmModel(modelId?: string): Promise<void> {
  return await localLlmManager.unload(modelId);
}

export async function deleteLocalLlmModel(modelId?: string): Promise<void> {
  return await localLlmManager.deleteModel(modelId);
}

export async function generateLocalLlm(
  messages: LocalLlmChatMessage[],
  options?: LocalLlmGenerateOptions & { modelId?: string }
): Promise<LocalLlmGenerateResult> {
  return await localLlmManager.generate(messages, options);
}

export async function verifyLocalLlmInstalledFiles(
  modelId?: string,
  options?: { signal?: AbortSignal }
): Promise<LocalLlmMeta> {
  return await localLlmManager.verifyInstalledFiles(modelId, options);
}

export async function assessLocalLlmDeviceForSpec(
  spec: LocalLlmModelSpec = DEFAULT_LOCAL_LLM_MODEL
): Promise<LocalLlmDeviceAssessment> {
  return await assessLocalLlmDevice(spec);
}
