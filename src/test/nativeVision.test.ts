import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

function read(relative: string): string {
  return readFileSync(resolve(root, relative), "utf8");
}

describe("Native Android vision runtime", () => {
  const engine = read("android/app/src/main/java/com/vireon/ai/NativeVision.kt");
  const bridge = read("android/app/src/main/java/com/vireon/ai/VireonBridge.kt");
  const protocol = read("android/app/src/main/java/com/vireon/ai/BridgeProtocol.kt");
  const gradle = read("android/app/build.gradle");
  const provider = read("src/services/ai/AndroidNativeAIProvider.ts");

  it("bundles MediaPipe Tasks and loads the models from the APK assets", () => {
    expect(gradle).toContain("com.google.mediapipe:tasks-vision");
    expect(gradle).toContain('abiFilters "arm64-v8a", "armeabi-v7a"');
    for (const path of [
      "public/models/mediapipe/selfie_segmenter.tflite",
      "public/models/mediapipe/deeplab_v3.tflite",
      "public/models/mediapipe/blaze_face_short_range.tflite",
    ]) {
      expect(engine, path).toContain(path);
      const bytes = readFileSync(resolve(root, path));
      expect(bytes.byteLength, path).toBeGreaterThan(100_000);
    }
  });

  it("registers the VireonAI plugin and dispatches every advertised method", () => {
    expect(protocol).toContain('"VireonAI"');
    expect(bridge).toContain('"VireonAI" -> handleAI(method, args, operationId)');
    for (const method of [
      "getAICapabilities",
      "getAIModelStatus",
      "removeBackground",
      "detectFaces",
      "cancelAI",
    ]) {
      expect(bridge, method).toContain(`"${method}"`);
    }
  });

  it("reports MediaPipe as native and never claims ML Kit or whisper.cpp", () => {
    expect(protocol).toContain('val armRuntime = Build.SUPPORTED_ABIS.any {');
    expect(protocol).toContain('.put("mediapipe", armRuntime && PLUGINS.contains("VireonAI"))');
    expect(protocol).toContain('.put("nativeRuntime", armRuntime && PLUGINS.contains("VireonAI"))');
    expect(protocol).toContain('.put("mlkit", false)');
    expect(protocol).toContain('.put("whisperCpp", false)');
    expect(engine).toContain('.put("whisperCpp", false)');
    expect(engine).toContain('.put("mlkitSubjectSegmentation", false)');
    // The engine must gate on the real ABI, not just plugin presence.
    expect(engine).toContain('it == "arm64-v8a" || it == "armeabi-v7a"');
  });

  it("runs segmentation with real alpha compositing", () => {
    // Inference happens on the bridge executor, and the output is a PNG with a
    // real alpha channel produced by DST_IN compositing — not a placeholder.
    expect(engine).toContain("PorterDuff.Mode.DST_IN");
    expect(engine).toContain("Bitmap.CompressFormat.PNG");
    expect(engine).toContain("segmenter.segment(image)");
    expect(engine).not.toContain("TODO");
  });

  it("keeps the TypeScript provider honest: no fabricated native capabilities", () => {
    expect(provider).not.toContain("Google ML Kit");
    expect(provider).not.toContain("whisperCpp: true,");
    expect(provider).not.toContain("mlkitSubjectSegmentation: true,");
    expect(provider).toContain("isVisionAvailable");
    expect(provider).toContain("isSttAvailable");
  });
});
