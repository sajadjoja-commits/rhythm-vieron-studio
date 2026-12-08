import { describe, it, expect } from "vitest";
import { aiMemoryBudgetMB, selectAIRuntime } from "../runtime";
import {
  createDefaultCapabilities,
  mergeCapabilities,
  normalizeCapabilities,
} from "@/core/platform/capabilities";

const android = createDefaultCapabilities("android");
const nativeAI = mergeCapabilities(android, {
  ai: {
    ...android.ai,
    nativeRuntime: true,
    mediapipe: true,
    mlkit: true,
    whisperCpp: true,
    onnx: true,
  },
});

describe("shared core AI runtime selection", () => {
  it("keeps captions on the bundled web WASM provider until native is registered", () => {
    const selection = selectAIRuntime("caption", android);
    expect(selection.runtime).toBe("web-wasm");
    expect(selection.engine).toBe("web");
  });

  it("routes vision to the native MediaPipe runtime when it is registered", () => {
    expect(selectAIRuntime("segmentation", android).runtime).toBe("web-onnx");
    expect(selectAIRuntime("segmentation", nativeAI).runtime).toBe("native-mediapipe");
    // ML Kit remains a separate, future runtime: it must never be inferred
    // from the MediaPipe registration.
    const mlkitOnly = mergeCapabilities(android, {
      ai: { ...android.ai, nativeRuntime: true, mediapipe: false, mlkit: true },
    });
    expect(selectAIRuntime("segmentation", mlkitOnly).runtime).toBe("native-mlkit");
  });

  it("routes transcription to native Whisper when available", () => {
    expect(selectAIRuntime("transcription", nativeAI).runtime).toBe("native-whisper");
  });

  it("reports unavailable instead of pretending when nothing can run", () => {
    const caps = mergeCapabilities(android, {
      ai: { nativeRuntime: false, onnx: false, mlkit: false, mediapipe: false, whisperCpp: false, webFallback: false },
    });
    const selection = selectAIRuntime("image-generation", caps);
    expect(selection.runtime).toBe("unavailable");
    expect(selection.engine).toBe("none");
  });

  it("sizes the AI memory budget from the performance tier", () => {
    const caps = mergeCapabilities(android, {
      device: { ...android.device, performanceTier: "low" },
    });
    expect(aiMemoryBudgetMB(caps)).toBe(256);
  });

  it("normalises a v2 capability payload and falls back safely for v1", () => {
    const v2 = normalizeCapabilities(
      {
        native: true,
        platform: "android",
        protocolVersion: 2,
        bridgeVersion: "2.0",
        plugins: ["VireonNative", "VireonMedia", "VireonSystem"],
        capabilities: {
          device: { abis: ["arm64-v8a"], cpuCores: 8, totalMemoryMB: 12000, performanceTier: "flagship" },
          storage: { freeBytes: 1024, totalBytes: 2048, mediaStore: true },
          media: { nativeFastPathExport: true, nativeEncode: false, webRender: true },
          ai: { nativeRuntime: false, onnx: true, mlkit: false, mediapipe: false, whisperCpp: false, webFallback: true },
          system: { edgeToEdge: true, systemBars: true, deepLinks: true },
        },
      },
      android
    );
    expect(v2.protocolVersion).toBe(2);
    expect(v2.device.performanceTier).toBe("flagship");
    expect(v2.device.abis).toEqual(["arm64-v8a"]);
    expect(v2.media.nativeFastPathExport).toBe(true);
    expect(v2.ai.nativeRuntime).toBe(false);

    const v1 = normalizeCapabilities(
      { native: true, platform: "android", plugins: ["VireonMedia"] },
      android
    );
    expect(v1.protocolVersion).toBe(1);
    expect(v1.media.nativeFastPathExport).toBe(true);
    expect(v1.storage.mediaStore).toBe(true);
  });
});
