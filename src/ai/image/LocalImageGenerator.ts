import { localImageDeviceFailure, type LocalImageRequest, type LocalImageOutput, type LocalImageWorkerMessage } from "./localGenerationPolicy";

export async function generateLocalImages(request: LocalImageRequest, signal: AbortSignal, onProgress: (message: Extract<LocalImageWorkerMessage, { type: "progress" }>) => void): Promise<LocalImageOutput[]> {
  if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: { has(feature: string): boolean } } | null> }; deviceMemory?: number });
  const adapter = await gpu.gpu?.requestAdapter();
  const estimate = await navigator.storage?.estimate?.();
  const freeBytes = estimate?.quota ? estimate.quota - (estimate.usage ?? 0) : undefined;
  const failure = localImageDeviceFailure(Boolean(adapter), gpu.deviceMemory, freeBytes, adapter?.features.has("shader-f16") ?? false);
  if (failure) throw new Error(failure === "gpu" ? "LOCAL_GPU_UNSUPPORTED" : failure === "memory" ? "LOCAL_MEMORY_INSUFFICIENT" : "LOCAL_STORAGE_INSUFFICIENT");
  if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./localImageGeneration.worker.ts", import.meta.url), { type: "module" });
    const cleanup = () => { signal.removeEventListener("abort", cancel); worker.terminate(); };
    const cancel = () => { cleanup(); reject(new DOMException("Cancelled", "AbortError")); };
    signal.addEventListener("abort", cancel, { once: true });
    worker.onerror = () => { cleanup(); reject(new Error("LOCAL_WORKER_FAILED")); };
    worker.onmessage = (event: MessageEvent<LocalImageWorkerMessage>) => {
      const message = event.data;
      if (message.type === "progress") onProgress(message);
      else { cleanup(); if (message.type === "complete") resolve(message.images); else reject(new Error(message.message)); }
    };
    worker.postMessage(request);
  });
}