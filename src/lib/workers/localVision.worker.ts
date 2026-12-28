/**
 * Optional on-device vision model worker (MobileNetV2 via onnxruntime-web).
 *
 * Runs strictly against local WASM assets and the locally verified model
 * buffer. It never fetches weights, labels or runtimes from a CDN and never
 * attempts a cloud fallback: any missing asset or failed inference is reported
 * as an explicit error so the caller can mark the model unavailable.
 */

import * as ort from "onnxruntime-web";

const MODEL_INPUT_SIZE = 224;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

export interface LocalVisionWorkerFrame {
  time: number;
  width: number;
  height: number;
  /** RGBA pixels (width * height * 4). */
  buffer: ArrayBuffer;
}

export interface LocalVisionWorkerLabel {
  label: string;
  confidence: number;
}

export interface LocalVisionWorkerResult {
  time: number;
  labels: LocalVisionWorkerLabel[];
}

export interface LocalVisionWorkerRequest {
  id: string;
  modelBuffer: ArrayBuffer;
  frames: LocalVisionWorkerFrame[];
  labels: string[];
  topK?: number;
}

function configureOrt(): void {
  ort.env.wasm.wasmPaths = "/wasm/ort-1.27/";
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.simd = true;
  ort.env.wasm.proxy = false;
}

/**
 * Converts an RGBA frame into a normalised NCHW Float32 tensor.
 * Center-crops to a square, bilinear-resamples to 224x224 and applies the
 * standard ImageNet normalization used by the bundled MobileNetV2 model.
 */
export function frameToModelInput(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Float32Array {
  const size = MODEL_INPUT_SIZE;
  const out = new Float32Array(3 * size * size);
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return out;
  }
  const side = Math.min(width, height);
  const cropX = (width - side) / 2;
  const cropY = (height - side) / 2;
  const plane = size * size;

  for (let y = 0; y < size; y++) {
    const srcY = cropY + ((y + 0.5) / size) * side - 0.5;
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(srcY)));
    const y1 = Math.max(0, Math.min(height - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, srcY - y0));
    for (let x = 0; x < size; x++) {
      const srcX = cropX + ((x + 0.5) / size) * side - 0.5;
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(srcX)));
      const x1 = Math.max(0, Math.min(width - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, srcX - x0));

      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const dst = y * size + x;
      for (let c = 0; c < 3; c++) {
        const value =
          rgba[i00 + c] * w00 +
          rgba[i10 + c] * w10 +
          rgba[i01 + c] * w01 +
          rgba[i11 + c] * w11;
        const normalized = (value / 255 - MEAN[c]) / STD[c];
        out[c * plane + dst] = normalized;
      }
    }
  }
  return out;
}

/** Numerically stable softmax top-K over raw logits. */
export function topKFromLogits(
  logits: Float32Array | number[],
  labels: string[],
  topK = 5
): LocalVisionWorkerLabel[] {
  const count = Math.min(logits.length, labels.length);
  if (count <= 0) return [];
  let max = -Infinity;
  for (let i = 0; i < count; i++) {
    const v = Number(logits[i]);
    if (Number.isFinite(v) && v > max) max = v;
  }
  if (!Number.isFinite(max)) return [];
  const exps = new Float64Array(count);
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const v = Number(logits[i]);
    const e = Number.isFinite(v) ? Math.exp(v - max) : 0;
    exps[i] = e;
    sum += e;
  }
  if (sum <= 0) return [];
  const ranked: Array<{ index: number; prob: number }> = [];
  for (let i = 0; i < count; i++) {
    ranked.push({ index: i, prob: exps[i] / sum });
  }
  ranked.sort((a, b) => b.prob - a.prob);
  return ranked.slice(0, Math.max(1, topK)).map((entry) => ({
    label: labels[entry.index],
    confidence: Number(entry.prob.toFixed(4)),
  }));
}

async function handleRequest(request: LocalVisionWorkerRequest): Promise<void> {
  const scope = self as any;
  let session: ort.InferenceSession | null = null;
  try {
    configureOrt();
    session = await ort.InferenceSession.create(new Uint8Array(request.modelBuffer), {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    });
    const inputName = session.inputNames?.[0] || "input";
    const outputName = session.outputNames?.[0] || "output";
    const results: LocalVisionWorkerResult[] = [];
    const topK = request.topK ?? 5;

    for (const frame of request.frames) {
      const rgba = new Uint8ClampedArray(frame.buffer);
      const input = frameToModelInput(rgba, frame.width, frame.height);
      const tensor = new ort.Tensor("float32", input, [1, 3, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE]);
      const output = await session.run({ [inputName]: tensor });
      const resultTensor = output[outputName] || Object.values(output)[0];
      if (!resultTensor) throw new Error("Vision model returned no output tensor");
      const data = resultTensor.data as Float32Array | number[];
      results.push({
        time: frame.time,
        labels: topKFromLogits(data, request.labels, topK),
      });
    }

    scope.postMessage({
      type: "LOCAL_VISION_SUCCESS",
      id: request.id,
      results,
    });
  } catch (error: any) {
    scope.postMessage({
      type: "LOCAL_VISION_ERROR",
      id: request.id,
      code: "VISION_INFERENCE_FAILED",
      error: String(error?.message || error || "Vision inference failed"),
    });
  } finally {
    try {
      await (session as any)?.release?.();
    } catch {
      // ignore release failure
    }
  }
}

if (typeof self !== "undefined" && typeof (self as any).postMessage === "function") {
  (self as any).onmessage = (event: MessageEvent<LocalVisionWorkerRequest>) => {
    const data = event.data;
    if (!data || !data.id) return;
    if ((data as any).type && (data as any).type !== "ANALYZE_LOCAL_VISION") return;
    void handleRequest(data);
  };
}
