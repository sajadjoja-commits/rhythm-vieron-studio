/**
 * Vireon Shared Core — AI runtime selection
 * ========================================
 *
 * Picks the AI execution backend from capabilities instead of hard-coding
 * provider classes. Vision tasks prefer a registered native MediaPipe runtime;
 * everything else falls back to the ONNX / WASM providers in the WebView.
 */

import {
  createDefaultCapabilities,
  type NativeCapabilities,
} from "@/core/platform/capabilities";

export type AITask =
  | "caption"
  | "transcription"
  | "segmentation"
  | "face-detection"
  | "image-generation"
  | "upscale"
  | "object-removal";

export type AIRuntimeId =
  | "native-mlkit"
  | "native-mediapipe"
  | "native-onnx"
  | "native-whisper"
  | "web-onnx"
  | "web-wasm"
  | "unavailable";

export type AIAccelerator = "nnapi" | "gpu" | "cpu" | "wasm" | "none";

export interface AIRuntimeSelection {
  runtime: AIRuntimeId;
  /** Where the model actually executes. */
  engine: "native" | "web" | "none";
  reason: string;
  accelerator: AIAccelerator;
  /** True when the model/asset may need downloading before first use. */
  requiresDownload: boolean;
}

/** Tasks that a native MediaPipe/MLKit runtime handles best. */
const MLKIT_TASKS: AITask[] = ["segmentation", "face-detection"];
/** Tasks backed by ONNX Runtime on both native and web. */
const ONNX_TASKS: AITask[] = ["image-generation", "upscale", "object-removal"];

export function selectAIRuntime(
  task: AITask,
  capabilities: NativeCapabilities = createDefaultCapabilities()
): AIRuntimeSelection {
  // 1. Transcription / captions: prefer a native Whisper build if present.
  if (task === "transcription" || task === "caption") {
    if (capabilities.platform === "android" && capabilities.ai.nativeRuntime && capabilities.ai.whisperCpp) {
      return {
        runtime: "native-whisper",
        engine: "native",
        reason: "Native Whisper runtime is registered",
        accelerator: "cpu",
        requiresDownload: true,
      };
    }
    if (capabilities.ai.webFallback) {
      return {
        runtime: "web-wasm",
        engine: "web",
        reason: "Using the bundled Whisper WASM caption provider",
        accelerator: "wasm",
        requiresDownload: true,
      };
    }
    return unavailable("No caption/transcription runtime is available");
  }

  // 2. Vision tasks: prefer a registered native runtime.
  if (MLKIT_TASKS.includes(task)) {
    if (capabilities.platform === "android" && capabilities.ai.nativeRuntime && capabilities.ai.mediapipe) {
      return {
        runtime: "native-mediapipe",
        engine: "native",
        reason: "Native MediaPipe Tasks runtime is registered",
        accelerator: "cpu",
        requiresDownload: false,
      };
    }
    if (capabilities.platform === "android" && capabilities.ai.nativeRuntime && capabilities.ai.mlkit) {
      return {
        runtime: "native-mlkit",
        engine: "native",
        reason: "MLKit vision runtime is registered",
        accelerator: "nnapi",
        requiresDownload: true,
      };
    }
    if (capabilities.ai.webFallback || capabilities.ai.onnx) {
      return {
        runtime: capabilities.ai.onnx ? "web-onnx" : "web-wasm",
        engine: "web",
        reason: "Using the bundled web vision pipeline (MediaPipe/ONNX)",
        accelerator: capabilities.ai.onnx ? "cpu" : "wasm",
        requiresDownload: true,
      };
    }
    return unavailable("No vision runtime is available");
  }

  // 3. Generative / restoration tasks: ONNX Runtime.
  if (ONNX_TASKS.includes(task)) {
    if (capabilities.platform === "android" && capabilities.ai.nativeRuntime && capabilities.ai.onnx) {
      return {
        runtime: "native-onnx",
        engine: "native",
        reason: "Native ONNX Runtime is registered",
        accelerator: "nnapi",
        requiresDownload: true,
      };
    }
    if (capabilities.ai.onnx) {
      return {
        runtime: "web-onnx",
        engine: "web",
        reason: "Using the bundled ONNX Runtime Web backend",
        accelerator: "cpu",
        requiresDownload: true,
      };
    }
    if (capabilities.ai.webFallback) {
      return {
        runtime: "web-wasm",
        engine: "web",
        reason: "Using the bundled WASM fallback pipeline",
        accelerator: "wasm",
        requiresDownload: true,
      };
    }
    return unavailable("No generative runtime is available");
  }

  return unavailable(`No runtime is mapped for task "${task}"`);
}

function unavailable(reason: string): AIRuntimeSelection {
  return {
    runtime: "unavailable",
    engine: "none",
    reason,
    accelerator: "none",
    requiresDownload: false,
  };
}

/**
 * The AI runtime is allowed to consume more memory on high-tier devices.
 * Returns a soft ceiling in MB that callers use before loading a model.
 */
export function aiMemoryBudgetMB(capabilities: NativeCapabilities): number {
  if (!capabilities.native) return 1024;
  switch (capabilities.device.performanceTier) {
    case "flagship":
      return 2048;
    case "high":
      return 1024;
    case "medium":
      return 512;
    case "low":
      return 256;
    default:
      return Math.max(256, capabilities.device.memoryClassMB);
  }
}
