export const LOCAL_IMAGE_MODEL_BYTES = 2398 * 1024 * 1024;
export const LOCAL_IMAGE_SIZE = 512;
export type LocalImageFailure = "gpu" | "memory" | "storage";

export function localImageDeviceFailure(gpuAvailable: boolean, memoryGB?: number, freeBytes?: number, shaderF16 = false): LocalImageFailure | null {
  // SD-Turbo's bundled ONNX weights require native half-precision shaders.
  if (!gpuAvailable || !shaderF16) return "gpu";
  if (memoryGB !== undefined && memoryGB < 4) return "memory";
  if (freeBytes !== undefined && freeBytes < LOCAL_IMAGE_MODEL_BYTES + 256 * 1024 * 1024) return "storage";
  return null;
}

/** Native generation is square; other ratios are a center crop, never a stretch/upscale. */
export function localImageCrop(ratio: string) {
  const [w, h] = ratio.split(":").map(Number);
  const aspect = Number.isFinite(w / h) && w > 0 && h > 0 ? w / h : 1;
  const width = Math.min(LOCAL_IMAGE_SIZE, Math.max(1, Math.round(LOCAL_IMAGE_SIZE * aspect)));
  const height = Math.min(LOCAL_IMAGE_SIZE, Math.max(1, Math.round(LOCAL_IMAGE_SIZE / aspect)));
  return { width, height, x: (LOCAL_IMAGE_SIZE - width) / 2, y: (LOCAL_IMAGE_SIZE - height) / 2 };
}

export interface LocalImageRequest {
  prompt: string;
  styleSuffix: string;
  aspectRatio: string;
  outputFormat: "png" | "jpeg" | "webp";
  seed: number;
  count: number;
}
export interface LocalImageOutput { blob: Blob; width: number; height: number; seed: number; timeMs: number; }
export type LocalImageWorkerMessage =
  | { type: "progress"; percent: number; stage: "loading" | "translation" | "generation" | "verification" }
  | { type: "complete"; images: LocalImageOutput[] }
  | { type: "error"; message: string };