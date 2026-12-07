import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOCAL_VISION_ASSETS, localVisionAssetAvailable } from "@/lib/localVisionAssets";
import { unavailableVisionAnalysis, computeVisionSegmentScore } from "@/lib/visionAnalyzer";

afterEach(() => vi.unstubAllGlobals());
describe("Local neural vision", () => {
  it("ships real face, hand and cutout model binaries on local paths", () => {
    for (const path of [LOCAL_VISION_ASSETS.face, LOCAL_VISION_ASSETS.hands, LOCAL_VISION_ASSETS.selfie, LOCAL_VISION_ASSETS.selfieLandscape]) {
      expect(path.startsWith("/models/mediapipe/")).toBe(true);
      const bytes = readFileSync(resolve(process.cwd(), "public", path.slice(1)));
      expect(bytes.byteLength).toBeGreaterThan(100000);
      if (path.endsWith(".tflite")) expect(bytes.subarray(4, 8).toString()).toBe("TFL3");
    }
  });
  it("ships every runtime needed by the on-device AI tools", () => {
    const assets: Array<{ path: string; minBytes: number }> = [
      { path: "wasm/mediapipe/vision_wasm_internal.wasm", minBytes: 1000000 },
      { path: "wasm/ort-1.27/ort-wasm-simd-threaded.wasm", minBytes: 1000000 },
      { path: "wasm/transformers/ort-wasm-simd-threaded.wasm", minBytes: 1000000 },
      { path: "ffmpeg/ffmpeg-core.wasm", minBytes: 1000000 },
      { path: "models/mediapipe/deeplab_v3.tflite", minBytes: 100000 },
      { path: "models/mediapipe/face_landmarker.task", minBytes: 100000 },
      { path: "models/whisper-tiny/onnx/encoder_model_quantized.onnx", minBytes: 1000000 },
      { path: "models/whisper-tiny/onnx/decoder_model_merged_quantized.onnx", minBytes: 1000000 },
    ];
    for (const asset of assets) {
      const bytes = readFileSync(resolve(process.cwd(), "public", asset.path));
      expect(bytes.byteLength, asset.path).toBeGreaterThan(asset.minBytes);
    }
  });
  it("rejects SPA HTML instead of treating a missing model as available", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>", { headers: { "content-type": "text/html" } })));
    expect(await localVisionAssetAvailable(LOCAL_VISION_ASSETS.face)).toBe(false);
  });
  it("does not fabricate face or hand detections if the neural model is unavailable", () => {
    expect(unavailableVisionAnalysis()).toEqual({ faceCount: 0, faceConfidence: 0, hasHands: false, handCount: 0, handPositions: [] });
    expect(computeVisionSegmentScore([unavailableVisionAnalysis()])).toEqual({ faceScore: 0, handScore: 0, handVelocityScore: 0 });
  });
  it("uses actual model confidence to score a detected face", () => {
    expect(computeVisionSegmentScore([{ faceCount: 1, faceConfidence: 0.87, hasHands: false, handCount: 0, handPositions: [] }]).faceScore).toBe(0.87);
  });
});