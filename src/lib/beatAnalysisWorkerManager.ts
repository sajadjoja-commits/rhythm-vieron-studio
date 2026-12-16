// Beat-analysis worker manager.
//
// Keeps the beat DSP off the UI thread and degrades gracefully: if workers are
// unavailable, the worker crashes, or the transferable is rejected, callers get
// an exception and fall back to the identical main-thread implementation.
import type { BeatAnalysisResult, PcmAnalysisInput } from "./beatDetector";

interface PendingAnalysis {
  resolve: (result: BeatAnalysisResult) => void;
  reject: (error: Error) => void;
  onProgress?: (percent: number) => void;
}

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

      this.supported = true;
    } catch (error) {
      console.warn("[BeatAnalysisWorkerManager] Worker unavailable, using main-thread DSP:", error);
      this.supported = false;
    }
  }

  private failAll(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error);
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
   * Transfers the prepared PCM to the worker (zero-copy). The caller's buffer is
   * detached afterwards, so a failed analysis must be retried from source data.
   */
  public analyze(
    input: PcmAnalysisInput,
    options?: { signal?: AbortSignal; onProgress?: (pct: number) => void }
  ): Promise<BeatAnalysisResult> {
    if (!this.isAvailable()) {
      return Promise.reject(new Error("Beat analysis worker unavailable"));
    }
    if (options?.signal?.aborted) return Promise.reject(new Error("Analysis aborted"));

    const id = `beat_${Date.now().toString(36)}_${this.sequence++}`;
    return new Promise<BeatAnalysisResult>((resolve, reject) => {
      const onAbort = () => {
        this.pending.delete(id);
        reject(new Error("Analysis aborted"));
      };
      options?.signal?.addEventListener("abort", onAbort, { once: true });

      this.pending.set(id, {
        resolve: (result) => {
          options?.signal?.removeEventListener("abort", onAbort);
          resolve(result);
        },
        reject: (error) => {
          options?.signal?.removeEventListener("abort", onAbort);
          reject(error);
        },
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
        this.pending.delete(id);
        options?.signal?.removeEventListener("abort", onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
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
