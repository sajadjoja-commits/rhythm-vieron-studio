import { describe, it, expect, vi, afterEach } from "vitest";
import { ImageEnhancementPlugin } from "../ImageEnhancementPlugin";
import { imageAIEngine } from "../../image/ImageAIEngine";

const input = "data:image/png;base64,QUFBQUFBQUFBQUFB";
const outA = "data:image/png;base64,QkJCQkJCQkJCQkJC";
const outB = "data:image/png;base64,Q0NDQ0NDQ0NDQ0ND";

function mockAiResult(overrides: Record<string, any> = {}): any {
  return {
    success: true,
    outputDataUrl: outA,
    mimeType: "image/png",
    width: 100,
    height: 50,
    originalWidth: 100,
    originalHeight: 50,
    taskType: "upscale",
    engineName: "Classical Sub-Pixel Enhancer",
    executionProvider: "wasm",
    executionTimeMs: 12,
    timings: { modelLoadMs: 0, preprocessMs: 1, inferenceMs: 8, postprocessMs: 2, totalMs: 11 },
    metrics: { deviceTier: "high", isLocal: true, hasAlphaChannel: false },
    ...overrides,
  };
}

describe("ImageEnhancementPlugin audit fixes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("registers an upscale capability alongside the other honest capabilities", () => {
    const plugin = new ImageEnhancementPlugin();
    expect(plugin.capabilities.some((c) => c.id === "ai-image-upscale")).toBe(true);
    expect(plugin.supportedActions).toContain("upscale");
  });

  it("routes upscale through imageAIEngine with a 2/4 factor and maps progress to percent", async () => {
    const spy = vi.spyOn(imageAIEngine, "upscaleImage").mockImplementation(async (_src, scale, opts) => {
      opts?.onProgress?.({
        taskId: "up",
        taskType: "upscale",
        stage: "inference",
        progress: 0.5,
        message: "halfway",
      });
      return mockAiResult({ width: 100 * scale, height: 50 * scale, originalWidth: 100, originalHeight: 50 });
    });
    const plugin = new ImageEnhancementPlugin();
    const progress: any[] = [];
    const res = await plugin.execute(
      "upscale",
      { imageBase64OrUrl: input, upscaleFactor: 4 } as any,
      { enableCache: false, onProgress: (p) => progress.push(p) }
    );

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0]).toBe(input);
    expect(spy.mock.calls[0][1]).toBe(4);
    expect(res.success).toBe(true);
    const data: any = res.data;
    expect(data.processingType).toBe("upscale");
    expect(data.width).toBe(400);
    expect(data.height).toBe(200);
    expect(data.qualityMetrics.scaleFactor).toBe(4);
    expect(data.qualityMetrics.originalWidth).toBe(100);
    expect(data.qualityMetrics.originalHeight).toBe(50);
    expect(progress.some((p) => p.percentage === 50)).toBe(true);
  });

  it("clamps unsupported upscale factors to a real 2x upscale", async () => {
    const spy = vi
      .spyOn(imageAIEngine, "upscaleImage")
      .mockResolvedValue(mockAiResult({ width: 200, height: 100 }));
    const plugin = new ImageEnhancementPlugin();
    await plugin.execute(
      "upscale",
      { imageBase64OrUrl: input, upscaleFactor: 3 } as any,
      { enableCache: false }
    );
    expect(spy.mock.calls[0][1]).toBe(2);
  });

  it("sends pure denoise parameters without contrast or sharpening changes", async () => {
    const spy = vi
      .spyOn(imageAIEngine, "enhanceImage")
      .mockResolvedValue(mockAiResult({ outputDataUrl: outB }));
    const plugin = new ImageEnhancementPlugin();
    const res = await plugin.execute(
      "denoise",
      { imageBase64OrUrl: input, denoiseIntensity: 0.4 } as any,
      { enableCache: false }
    );

    expect(res.success).toBe(true);
    expect(spy).toHaveBeenCalledWith(
      input,
      expect.objectContaining({
        denoiseIntensity: 0.4,
        contrastBoost: 0,
        detailSharpen: 0,
      })
    );
  });

  it("refuses object removal without a user mask instead of guessing the object", async () => {
    const spy = vi.spyOn(imageAIEngine, "removeObject");
    const plugin = new ImageEnhancementPlugin();
    const res = await plugin.execute(
      "object-remove",
      { imageBase64OrUrl: input } as any,
      { enableCache: false }
    );

    expect(res.success).toBe(false);
    expect(res.error?.message).toMatch(/OBJECT_REMOVE_MASK_REQUIRED/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("preserves original dimensions and a truthful pipeline name in composite enhance", async () => {
    const enhanceSpy = vi
      .spyOn(imageAIEngine, "enhanceImage")
      .mockResolvedValueOnce(
        mockAiResult({
          outputDataUrl: outA,
          width: 100,
          height: 50,
          originalWidth: 640,
          originalHeight: 480,
        })
      )
      .mockResolvedValueOnce(
        mockAiResult({
          outputDataUrl: outB,
          width: 100,
          height: 50,
          originalWidth: 100,
          originalHeight: 50,
        })
      );
    vi.spyOn(imageAIEngine, "enhanceFace").mockRejectedValue(new Error("no face detected"));

    const plugin = new ImageEnhancementPlugin();
    const res = await plugin.execute(
      "composite-enhance",
      { imageBase64OrUrl: input } as any,
      { enableCache: false }
    );

    expect(res.success).toBe(true);
    expect(enhanceSpy).toHaveBeenCalledTimes(2);
    const data: any = res.data;
    expect(data.qualityMetrics.originalWidth).toBe(640);
    expect(data.qualityMetrics.originalHeight).toBe(480);
    expect(data.appliedEngine).not.toMatch(/Face Restore/);
    expect(typeof data.executionTimeMs).toBe("number");
  });

  it("rejects unsupported actions instead of silently running a different pipeline", async () => {
    const plugin = new ImageEnhancementPlugin();
    const res = await plugin.execute(
      "transcribe" as any,
      { imageBase64OrUrl: input } as any,
      { enableCache: false }
    );
    expect(res.success).toBe(false);
    expect(res.error?.code).toBe("UNSUPPORTED_ACTION");
  });
});
