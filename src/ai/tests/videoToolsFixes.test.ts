import { describe, it, expect, vi, afterEach } from "vitest";
import { detectVideoContainer, isWebCodecsDecodeContainer, requiresLocalFfmpegEncoder } from "../video/videoContainer";
import { EnhancementDspState, processEnhanceFrameShared } from "../video/enhancementDsp";
import { VideoEnhancementEngine } from "../video/VideoEnhancementEngine";
import { VideoDecoderTimeoutError, WebCodecsVideoDecoder } from "../video/WebCodecsVideoDecoder";
import { VideoProcessingEngine } from "../video/VideoProcessingEngine";
import { VideoJobManager } from "../video/VideoJobManager";
import { VideoEnhancementPlugin } from "../plugins/VideoEnhancementPlugin";

function makeFile(bytes: number[], name: string, type: string): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

function mp4Header(): number[] {
  // size (4) + 'ftyp' + major brand 'isom'
  return [0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d];
}

function webmHeader(): number[] {
  return [0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01];
}

function makeNoisyScene(width = 48, height = 36, noiseSeed = 12345): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  let seed = noiseSeed >>> 0;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      let r = 60 + (x / width) * 60;
      let g = 90 + (y / height) * 60;
      let b = 180 + ((x + y) / (width + height)) * 40;
      if (x >= width * 0.4 && x < width * 0.65 && y >= height * 0.3 && y < height * 0.75) {
        r = 240;
        g = 150;
        b = 40;
      }
      const n = (rand() - 0.5) * 40;
      out[i] = Math.max(0, Math.min(255, Math.round(r + n)));
      out[i + 1] = Math.max(0, Math.min(255, Math.round(g + n)));
      out[i + 2] = Math.max(0, Math.min(255, Math.round(b + n)));
      out[i + 3] = 255;
    }
  }
  return out;
}

function meanAbsDiff(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

function channelMeans(data: Uint8ClampedArray): { r: number; g: number; b: number } {
  let r = 0;
  let g = 0;
  let b = 0;
  const pixels = data.length / 4;
  for (let i = 0; i < data.length; i += 4) {
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
  }
  return { r: r / pixels, g: g / pixels, b: b / pixels };
}

function lumaRoughness(data: Uint8ClampedArray, width: number, height: number): number {
  const lum = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  };
  let sum = 0;
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x + 1 < width) {
        sum += Math.abs(lum(x, y) - lum(x + 1, y));
        count++;
      }
      if (y + 1 < height) {
        sum += Math.abs(lum(x, y) - lum(x, y + 1));
        count++;
      }
    }
  }
  return sum / count;
}

describe("Video container format gate", () => {
  it("classifies ISO BMFF (MP4/MOV) headers for WebCodecs decoding", async () => {
    const mp4 = makeFile(mp4Header(), "clip.mp4", "video/mp4");
    expect(await detectVideoContainer(mp4)).toBe("mp4");
    expect(isWebCodecsDecodeContainer("mp4")).toBe(true);
    expect(requiresLocalFfmpegEncoder("mp4")).toBe(false);
  });

  it("classifies EBML (WebM/MKV) headers for local FFmpeg normalization", async () => {
    const webm = makeFile(webmHeader(), "clip.webm", "video/webm");
    expect(await detectVideoContainer(webm)).toBe("webm");
    expect(isWebCodecsDecodeContainer("webm")).toBe(false);
    expect(requiresLocalFfmpegEncoder("webm")).toBe(true);
  });

  it("falls back to MIME/extension hints and reports unknown for ambiguous inputs", async () => {
    const byMime = new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], { type: "video/webm" });
    expect(await detectVideoContainer(byMime)).toBe("webm");
    const byName = new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], "clip.MOV", { type: "" });
    expect(await detectVideoContainer(byName)).toBe("mp4");
    const unknown = new Blob([new Uint8Array([9, 9, 9, 9, 9, 9, 9, 9])], { type: "application/octet-stream" });
    expect(await detectVideoContainer(unknown)).toBe("unknown");
    expect(requiresLocalFfmpegEncoder("unknown")).toBe(true);
  });

  it("sniffs data URLs without decoding the whole payload", async () => {
    const header = mp4Header();
    const b64 = btoa(String.fromCharCode(...header));
    expect(await detectVideoContainer(`data:video/mp4;base64,${b64}`)).toBe("mp4");
  });
});

describe("Distinct video DSP modes (enhance / denoise / autocolor)", () => {
  function runMode(mode: "enhance" | "denoise" | "autocolor", input: Uint8ClampedArray, state: EnhancementDspState) {
    const data = new Uint8ClampedArray(input);
    processEnhanceFrameShared(48, 36, data, { mode }, state);
    return data;
  }

  it("produces three genuinely different outputs from the same frame", () => {
    const original = makeNoisyScene();
    const enhance = runMode("enhance", original, new EnhancementDspState());
    const denoise = runMode("denoise", original, new EnhancementDspState());
    const autocolor = runMode("autocolor", original, new EnhancementDspState());

    expect(meanAbsDiff(original, enhance)).toBeGreaterThan(0.5);
    expect(meanAbsDiff(original, denoise)).toBeGreaterThan(0.5);
    expect(meanAbsDiff(original, autocolor)).toBeGreaterThan(0.5);
    expect(meanAbsDiff(enhance, denoise)).toBeGreaterThan(0.5);
    expect(meanAbsDiff(enhance, autocolor)).toBeGreaterThan(0.5);
    expect(meanAbsDiff(denoise, autocolor)).toBeGreaterThan(0.5);
  });

  it("denoise mode reduces high-frequency grain without shifting luminance like autocolor", () => {
    const original = makeNoisyScene();
    const denoiseState = new EnhancementDspState();
    const denoised = runMode("denoise", original, denoiseState);
    const before = lumaRoughness(original, 48, 36);
    const after = lumaRoughness(denoised, 48, 36);
    expect(after).toBeLessThan(before * 0.92);

    // Temporal frame blend on a repeated noisy frame uses previous output
    // and further lowers grain versus the first denoised frame.
    const denoisedAgain = runMode("denoise", original, denoiseState);
    expect(lumaRoughness(denoisedAgain, 48, 36)).toBeLessThan(after);
    expect(meanAbsDiff(denoised, denoisedAgain)).toBeGreaterThan(0.05);
  });

  it("autocolor mode corrects a blue color cast toward neutral white balance", () => {
    const original = makeNoisyScene();
    const graded = runMode("autocolor", original, new EnhancementDspState());
    const before = channelMeans(original);
    const after = channelMeans(graded);
    const beforeCast = Math.abs(before.b / Math.max(1, before.r) - 1);
    const afterCast = Math.abs(after.b / Math.max(1, after.r) - 1);
    expect(afterCast).toBeLessThan(beforeCast * 0.75);
  });

  it("engine resets temporal state when task mode changes even with previous luminance", () => {
    const engine = VideoEnhancementEngine.getInstance();
    const frame = makeNoisyScene(32, 24, 99);
    const makeImage = (data: Uint8ClampedArray) =>
      ({ width: 32, height: 24, data } as unknown as ImageData);

    engine.resetState();
    const first = new Uint8ClampedArray(frame);
    engine.processFrame(makeImage(first), { processingMode: "enhance" }, null);

    // Switch mode with a non-null previous luminance; engine must reset.
    const auto = new Uint8ClampedArray(frame);
    engine.processFrame(makeImage(auto), { processingMode: "autocolor" }, new Float32Array(32 * 24));
    expect(meanAbsDiff(first, auto)).toBeGreaterThan(0.5);

    const secondEnhance = new Uint8ClampedArray(frame);
    engine.processFrame(makeImage(secondEnhance), { processingMode: "enhance" }, new Float32Array(32 * 24));
    expect(meanAbsDiff(first, secondEnhance)).toBeLessThan(0.0001);
    engine.resetState();
  });
});

describe("WebCodecs decoder timeout semantics", () => {
  it("rejects with VideoDecoderTimeoutError instead of reporting end-of-stream", async () => {
    const decoder = new WebCodecsVideoDecoder();
    await expect(decoder.getNextFrame(5)).rejects.toBeInstanceOf(VideoDecoderTimeoutError);
    expect(new VideoDecoderTimeoutError("x").code).toBe("VIDEO_DECODER_TIMEOUT");
    decoder.close();
  });

  it("supports aborting a pending frame wait", async () => {
    const decoder = new WebCodecsVideoDecoder();
    const controller = new AbortController();
    const pending = decoder.getNextFrame(5000, controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    decoder.close();
  });
});

function mockEngineResult(taskType: string): any {
  return {
    outputUrl: "blob:mock-video-output",
    blob: new Blob(["mock"], { type: "video/mp4" }),
    mimeType: "video/mp4",
    width: 320,
    height: 240,
    durationSeconds: 1,
    fps: 30,
    frameCount: 30,
    sizeMB: 0.01,
    executionTimeMs: 12,
    taskType,
    appliedEngine: "mock-engine",
    verified: true,
  };
}

describe("Video job routing by task type", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("routes each taskType to its distinct engine method and forwards percentage progress", async () => {
    const engine = VideoProcessingEngine.getInstance();
    const spies = {
      enhance: vi.spyOn(engine, "enhanceVideo").mockImplementation(async (_input, opts) => {
        opts?.onProgress?.({
          jobId: opts.jobId || "j",
          taskType: "enhance-video",
          stage: "PROCESSING",
          percentage: 42,
          currentFrame: 5,
          totalFrames: 10,
          sourceFps: 30,
          processingFps: 12,
          fps: 30,
          elapsedMs: 100,
          etaSeconds: 1,
          message: "enhance-progress",
        });
        return mockEngineResult("enhance-video");
      }),
      denoise: vi.spyOn(engine, "denoiseVideo").mockResolvedValue(mockEngineResult("video-denoise")),
      autocolor: vi.spyOn(engine, "autoColorVideo").mockResolvedValue(mockEngineResult("video-autocolor")),
      bg: vi.spyOn(engine, "removeVideoBackground").mockResolvedValue(
        mockEngineResult("remove-video-background")
      ),
    };

    const manager = VideoJobManager.getInstance();
    const progressEvents: any[] = [];
    await manager.startJob({
      taskType: "enhance-video",
      videoInput: "blob:input",
      inputMediaUrl: "blob:input",
      options: { onProgress: (p) => progressEvents.push(p) },
    });
    await manager.startJob({
      taskType: "video-denoise",
      videoInput: "blob:input",
      inputMediaUrl: "blob:input",
    });
    await manager.startJob({
      taskType: "video-autocolor",
      videoInput: "blob:input",
      inputMediaUrl: "blob:input",
    });
    await manager.startJob({
      taskType: "remove-video-background",
      videoInput: "blob:input",
      inputMediaUrl: "blob:input",
    });

    expect(spies.enhance).toHaveBeenCalledTimes(1);
    expect(spies.denoise).toHaveBeenCalledTimes(1);
    expect(spies.autocolor).toHaveBeenCalledTimes(1);
    expect(spies.bg).toHaveBeenCalledTimes(1);
    expect(progressEvents.some((p) => p.percentage === 42 && p.message === "enhance-progress")).toBe(true);
  });
});

describe("VideoEnhancementPlugin action routing", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("routes denoise / autocolor / background / enhance actions to distinct engine methods", async () => {
    const engine = VideoProcessingEngine.getInstance();
    const spies = {
      enhance: vi.spyOn(engine, "enhanceVideo").mockResolvedValue(mockEngineResult("enhance-video")),
      denoise: vi.spyOn(engine, "denoiseVideo").mockResolvedValue(mockEngineResult("video-denoise")),
      autocolor: vi.spyOn(engine, "autoColorVideo").mockResolvedValue(mockEngineResult("video-autocolor")),
      bg: vi.spyOn(engine, "removeVideoBackground").mockResolvedValue(
        mockEngineResult("remove-video-background")
      ),
    };
    const plugin = new VideoEnhancementPlugin();
    const input = "data:video/mp4;base64,AAAA";
    const progress: any[] = [];

    await plugin.execute("video-denoise", { videoBase64OrUrl: input } as any, {
      enableCache: false,
      onProgress: (p) => progress.push(p),
    });
    await plugin.execute("auto-color-enhance", { videoBase64OrUrl: input } as any, { enableCache: false });
    await plugin.execute("composite-video-enhance", { videoBase64OrUrl: input, autoColor: true } as any, {
      enableCache: false,
    });
    await plugin.execute("video-bg-removal", { videoBase64OrUrl: input } as any, { enableCache: false });
    await plugin.execute("composite-video-enhance", { videoBase64OrUrl: input } as any, { enableCache: false });

    expect(spies.denoise).toHaveBeenCalledTimes(1);
    expect(spies.autocolor).toHaveBeenCalledTimes(2);
    expect(spies.bg).toHaveBeenCalledTimes(1);
    expect(spies.enhance).toHaveBeenCalledTimes(1);
    void progress;
  });

  it("preserves original dimensions/fps in plugin quality metrics", async () => {
    const engine = VideoProcessingEngine.getInstance();
    vi.spyOn(engine, "enhanceVideo").mockResolvedValue(
      mockEngineResult("enhance-video")
    );
    const plugin = new VideoEnhancementPlugin();
    const input = "data:video/mp4;base64,AAAA";
    const res = await plugin.execute("enhance-video", { videoBase64OrUrl: input } as any, {
      enableCache: false,
    });
    expect(res.success).toBe(true);
    const data: any = res.data;
    expect(data.qualityMetrics.originalWidth).toBe(320);
    expect(data.qualityMetrics.originalHeight).toBe(240);
    expect(data.qualityMetrics.originalFps).toBe(30);
  });
});
