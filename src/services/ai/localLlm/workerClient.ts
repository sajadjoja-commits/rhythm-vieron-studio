/**
 * Main-thread bridge to the dedicated local LLM Web Worker.
 *
 * The worker only receives messages; all heavy lifting (WASM runtime, ONNX
 * weights, tokenizer) stays off the UI thread. Cancellation terminates the
 * worker so an in-progress WASM generation really stops and its memory is
 * released; the next request transparently spawns a fresh worker.
 */

import type {
  LocalLlmChatMessage,
  LocalLlmErrorCode,
  LocalLlmGenerateOptions,
  LocalLlmGenerateResult,
  LocalLlmInferenceVerification,
  LocalLlmModelSpec,
} from "./types";
import { LocalLlmError } from "./types";
import type { LocalLlmWorkerRequest, LocalLlmWorkerResponse } from "./workerProtocol";

export interface LocalLlmWorkerClient {
  isLoaded(modelId: string): boolean;
  loadedModelId(): string | null;
  load(model: LocalLlmModelSpec, signal?: AbortSignal): Promise<{ loadMs: number }>;
  generate(
    modelId: string,
    messages: LocalLlmChatMessage[],
    options?: LocalLlmGenerateOptions
  ): Promise<LocalLlmGenerateResult>;
  verify(
    model: LocalLlmModelSpec,
    signal?: AbortSignal
  ): Promise<LocalLlmInferenceVerification>;
  unload(): Promise<void>;
  /** Terminates the worker immediately, aborting any in-flight work. */
  cancel(): void;
}

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (reason: any) => void;
  onToken?: (token: string) => void;
  onProgress?: (progress: any) => void;
  signal?: AbortSignal;
  abortListener?: () => void;
}

function cancelledError(): LocalLlmError {
  return new LocalLlmError("LLM_CANCELLED", "Local model operation was cancelled");
}

export class BrowserLocalLlmWorkerClient implements LocalLlmWorkerClient {
  private worker: Worker | null = null;
  private pending = new Map<string, PendingRequest>();
  private loaded: string | null = null;
  private counter = 0;

  isLoaded(modelId: string): boolean {
    return this.loaded === modelId;
  }

  loadedModelId(): string | null {
    return this.loaded;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("../../../lib/workers/localLlm.worker.ts", import.meta.url), {
      type: "module",
      name: "vieron-local-llm",
    });
    worker.onmessage = (event: MessageEvent<LocalLlmWorkerResponse>) => {
      const msg = event.data;
      if (!msg || typeof msg.id !== "string") return;
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      if (msg.type === "progress") {
        pending.onProgress?.(msg.progress);
        return;
      }
      if (msg.type === "token") {
        pending.onToken?.(msg.token);
        return;
      }
      this.settle(msg.id);
      if (msg.type === "result") {
        pending.resolve(msg.result);
      } else if (msg.type === "error") {
        pending.reject(new LocalLlmError(msg.code, msg.message));
      }
    };
    worker.onerror = (event) => {
      const message = event?.message || "Local LLM worker crashed";
      this.failAll(new LocalLlmError("LLM_GENERATION_FAILED", message));
    };
    worker.onmessageerror = () => {
      this.failAll(new LocalLlmError("LLM_GENERATION_FAILED", "Local LLM worker message error"));
    };
    this.worker = worker;
    return worker;
  }

  private settle(id: string): PendingRequest | undefined {
    const pending = this.pending.get(id);
    if (!pending) return undefined;
    this.pending.delete(id);
    if (pending.signal && pending.abortListener) {
      pending.signal.removeEventListener("abort", pending.abortListener);
    }
    return pending;
  }

  private failAll(error: Error): void {
    const entries = Array.from(this.pending.values());
    this.pending.clear();
    for (const pending of entries) {
      if (pending.signal && pending.abortListener) {
        pending.signal.removeEventListener("abort", pending.abortListener);
      }
      pending.reject(error);
    }
    this.disposeWorker();
    this.loaded = null;
  }

  private disposeWorker(): void {
    if (!this.worker) return;
    try {
      this.worker.terminate();
    } catch {
      /* ignore */
    }
    this.worker = null;
  }

  private request<T>(
    payload:
      | { type: "load"; model: LocalLlmModelSpec }
      | {
          type: "generate";
          modelId: string;
          messages: LocalLlmChatMessage[];
          options: {
            maxNewTokens?: number;
            temperature?: number;
            topP?: number;
            doSample?: boolean;
            repetitionPenalty?: number;
          };
        }
      | { type: "verify"; model: LocalLlmModelSpec }
      | { type: "unload" },
    signal?: AbortSignal,
    onToken?: (token: string) => void,
    onProgress?: (progress: any) => void
  ): Promise<T> {
    if (signal?.aborted) return Promise.reject(cancelledError());
    const worker = this.ensureWorker();
    const id = `llm-${++this.counter}`;
    return new Promise<T>((resolve, reject) => {
      const pending: PendingRequest = { resolve, reject, onToken, onProgress, signal };
      if (signal) {
        pending.abortListener = () => {
          const entry = this.settle(id);
          if (entry) entry.reject(cancelledError());
          this.cancel();
        };
        signal.addEventListener("abort", pending.abortListener, { once: true });
      }
      this.pending.set(id, pending);
      const request: LocalLlmWorkerRequest = { id, ...payload } as LocalLlmWorkerRequest;
      try {
        worker.postMessage(request);
      } catch (error) {
        const entry = this.settle(id);
        entry?.reject(error);
      }
    });
  }

  async load(model: LocalLlmModelSpec, signal?: AbortSignal): Promise<{ loadMs: number }> {
    const result = (await this.request<{ kind: "load"; loadMs: number }>(
      { type: "load", model },
      signal
    )) as { kind: "load"; loadMs: number };
    this.loaded = model.id;
    return { loadMs: result.loadMs };
  }

  async generate(
    modelId: string,
    messages: LocalLlmChatMessage[],
    options: LocalLlmGenerateOptions = {}
  ): Promise<LocalLlmGenerateResult> {
    const { signal, onToken, onProgress, ...rest } = options;
    const result = (await this.request<{
      kind: "generate";
      text: string;
      tokens?: number;
      durationMs: number;
      modelId: string;
    }>(
      {
        type: "generate",
        modelId,
        messages,
        options: {
          maxNewTokens: rest.maxNewTokens,
          temperature: rest.temperature,
          topP: rest.topP,
          doSample: rest.doSample,
          repetitionPenalty: rest.repetitionPenalty,
        },
      },
      signal,
      onToken,
      onProgress
    )) as { kind: "generate"; text: string; tokens?: number; durationMs: number; modelId: string };
    return {
      text: result.text,
      tokens: result.tokens,
      durationMs: result.durationMs,
      modelId: result.modelId,
    };
  }

  async verify(
    model: LocalLlmModelSpec,
    signal?: AbortSignal
  ): Promise<LocalLlmInferenceVerification> {
    const result = (await this.request<{
      kind: "verify";
      verification: LocalLlmInferenceVerification;
    }>({ type: "verify", model }, signal)) as {
      kind: "verify";
      verification: LocalLlmInferenceVerification;
    };
    return result.verification;
  }

  async unload(): Promise<void> {
    if (!this.worker) {
      this.loaded = null;
      return;
    }
    try {
      await this.request({ type: "unload" });
    } catch {
      /* fall through to terminate */
    }
    this.disposeWorker();
    this.loaded = null;
  }

  cancel(): void {
    this.failAll(cancelledError());
  }
}

export function createBrowserLocalLlmWorkerClient(): LocalLlmWorkerClient {
  return new BrowserLocalLlmWorkerClient();
}
