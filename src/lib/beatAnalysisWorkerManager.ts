// Beat-analysis worker manager.
//
// Keeps the beat DSP off the UI thread and degrades gracefully: if workers are
// unavailable, the worker crashes, times out, or the transferable is rejected,
// callers get an exception and fall back to the identical main-thread
// implementation.
import type { BeatAnalysisResult, PcmAnalysisInput } from "./beatDetector";

interface PendingAnalysis {
  resolve: (result: BeatAnalysisResult) => void;
  reject: (error: Error) => void;
  onProgress?: (percent: number) => void;
}

const MIN_WORKER_TIMEOUT_MS = 6000;
const MAX_WORKER_TIMEOUT_MS = 20000;

export class BeatAnalysisWorkerManager {
  private static instance: BeatAnalysisWorkerManager | null = null;
  private worker: Worker | null = null;
  private pending = new Map<string, PendingAnalysis>();
  private sequence = 0;
  private supported = false;

  private constructor() {
    this.initWorker();
  }

  public static getInstance(): BeatAnalysisWorkerManager {
    if (!BeatAnalysisWorkerManager.instance) {
      BeatAnalysisWorkerManager.instance = new BeatAnalysisWorkerManager();
    }
    return BeatAnalysisWorkerManager.instance;
  }

  private initWorker(): void {
    if (typeof window === "undefined" || typeof Worker === "undefined") {
      this.supported = false;
      return;
    }
    try {
      this.worker = new Worker(
        new URL("./workers/beatAnalysis.worker.ts", import.meta.url),
        { type: "module" }
      );

      this.worker.onmessage = (event: MessageEvent) => {
        const { type, id, result, error, percent } = event.data || {};
        if (!id) return;

        if (type === "PROGRESS") {
          if (typeof percent === "number") this.pending.get(id)?.onProgress?.(percent);
          return;
        }

        const pending = this.pending.get(id);
        if (!pending) return;
        this.pending.delete(id);

        if (type === "ANALYZE_SUCCESS" && result) {
          pending.resolve(result as BeatAnalysisResult);
        } else {
          pending.reject(new Error(error || "Beat analysis worker failed"));
        }
      };

      this.worker.onerror = (event) => {
        console.warn("[BeatAnalysisWorkerManager] Worker error:", event?.message || event);
        this.failAll(new Error(event?.message || "Beat analysis worker crashed"));
        this.dispose();
      };

      this.worker.onmessageerror = () => {
        console.warn("[BeatAnalysisWorkerManager] Worker message error");
        this.failAll(new Error("Beat analysis worker message error"));
        this.dispose();
      };

      this.supported = true;
    } catch (error) {
      console.warn("[BeatAnalysisWorkerManager] Worker unavailable, using main-thread DSP:", error);
      this.supported = false;
    }
  }

  private failAll(error: Error): void {
    for (const pending of Array.from(this.pending.values())) pending.reject(error);
    this.pending.clear();
  }

  private dispose(): void {
    try {
      this.worker?.terminate();
    } catch {
      /* ignore */
    }
    this.worker = null;
    this.supported = false;
  }

  public isAvailable(): boolean {
    return this.supported && this.worker !== null;
  }

  /**
   * Transfers a copy of the prepared PCM to the worker. The caller's buffer is
   * NOT detached, so a failed or timed-out analysis can be retried directly on
   * the main thread.
   *
   * A hung/silent worker (seen on some Android WebViews where module workers
   * fail to start without firing `error`) must never stall analysis forever, so
   * every request carries a bounded timeout. On timeout the worker is disposed
   * and future calls run the main-thread DSP instead of retrying a broken worker.
   */
  public analyze(
    input: PcmAnalysisInput,
    options?: { signal?: AbortSignal; onProgress?: (pct: number) => void; timeoutMs?: number }
  ): Promise<BeatAnalysisResult> {
    if (!this.isAvailable()) {
      return Promise.reject(new Error("Beat analysis worker unavailable"));
    }
    if (options?.signal?.aborted) return Promise.reject(new Error("Analysis aborted"));

    const id = `beat_${Date.now().toString(36)}_${this.sequence++}`;
    const computedTimeout = Math.min(
      MAX_WORKER_TIMEOUT_MS,
      Math.max(MIN_WORKER_TIMEOUT_MS, input.duration * 500)
    );
    const timeoutMs =
      typeof options?.timeoutMs === "number" && options.timeoutMs > 0
        ? options.timeoutMs
        : computedTimeout;

    return new Promise<BeatAnalysisResult>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const finish = (error: Error | null, result?: BeatAnalysisResult) => {
        if (settled) return;
        settled = true;
        this.pending.delete(id);
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        options?.signal?.removeEventListener("abort", onAbort);
        if (error) reject(error);
        else resolve(result as BeatAnalysisResult);
      };

      const onAbort = () => finish(new Error("Analysis aborted"));
      options?.signal?.addEventListener("abort", onAbort, { once: true });

      timer = setTimeout(() => {
        finish(new Error("Beat analysis worker timed out"));
        // Do not keep a wedged worker around: fall back to main-thread DSP on
        // the next call instead of waiting for the same silence again.
        if (this.pending.size === 0) this.dispose();
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (result) => finish(null, result),
        reject: (error) => finish(error),
        ...(options?.onProgress ? { onProgress: options.onProgress } : {}),
      });

      try {
        const buffer = input.pcm.buffer.slice(
          input.pcm.byteOffset,
          input.pcm.byteOffset + input.pcm.byteLength
        );
        this.worker!.postMessage(
          {
            type: "ANALYZE",
            id,
            pcm: new Float32Array(buffer as ArrayBuffer),
            sampleRate: input.sampleRate,
            duration: input.duration,
          },
          [buffer as ArrayBuffer]
        );
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }
}

/** Returns the singleton, or null when workers cannot be used at all. */
export function getBeatAnalysisWorker(): BeatAnalysisWorkerManager | null {
  try {
    return BeatAnalysisWorkerManager.getInstance();
  } catch {
    return null;
  }
}
