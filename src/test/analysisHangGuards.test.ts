import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { analyzePcm } from "@/lib/beatDetector";
import { scanVideoInterest, type InterestScanDecoderLike } from "@/lib/videoInterestScan";

beforeAll(() => {
  // Minimal 2D context so scanVideoInterest can create its offscreen surfaces.
  HTMLCanvasElement.prototype.getContext = vi.fn().mockImplementation(() => ({
    drawImage: vi.fn(),
    getImageData: vi.fn().mockReturnValue({
      data: new Uint8ClampedArray(96 * 96 * 4),
    }),
  })) as any;
});

function makeClickTrackPcm(durationSec: number, sampleRate = 22050, bpm = 120): Float32Array {
  const samples = Math.floor(durationSec * sampleRate);
  const pcm = new Float32Array(samples);
  const beatInterval = 60 / bpm;
  for (let i = 0; i < samples; i++) {
    const t = i / sampleRate;
    // Soft pad so there is a signal, plus a sharp kick every beat.
    pcm[i] = Math.sin(2 * Math.PI * 220 * t) * 0.05;
  }
  for (let t = 0.1; t < durationSec - 0.05; t += beatInterval) {
    const start = Math.floor(t * sampleRate);
    const clickLen = Math.min(samples - start, Math.floor(sampleRate * 0.03));
    for (let j = 0; j < clickLen; j++) {
      const decay = Math.exp(-j / (sampleRate * 0.006));
      pcm[start + j] += Math.sin(2 * Math.PI * 70 * (j / sampleRate)) * decay * 0.9;
    }
  }
  return pcm;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("analysis hang guards", () => {
  it("analyzePcm reports monotonic progress through the 40% region to 100%", async () => {
    const pcm = makeClickTrackPcm(6);
    const progress: number[] = [];
    const result = await analyzePcm(
      { pcm, sampleRate: 22050, duration: 6 },
      { onProgress: (p) => progress.push(p) }
    );

    expect(result.beats.length).toBeGreaterThan(0);
    expect(progress.length).toBeGreaterThan(5);
    expect(progress[0]).toBe(1);
    expect(progress[progress.length - 1]).toBe(100);
    for (let i = 1; i < progress.length; i++) {
      expect(progress[i]).toBeGreaterThanOrEqual(progress[i - 1]);
    }
    // The old stall point at 40/41 must be crossed (first pass caps at 45).
    const idx45 = progress.indexOf(45);
    expect(idx45).toBeGreaterThanOrEqual(0);
    expect(progress.some((p) => p > 45)).toBe(true);
    expect(progress.some((p) => p >= 50 && p <= 68)).toBe(true);
    expect(progress.some((p) => p >= 70 && p <= 90)).toBe(true);
  });

  it("beat worker manager times out a silent worker, disposes it, and keeps the caller buffer usable for fallback", async () => {
    class SilentWorker {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      onmessageerror: ((event: MessageEvent) => void) | null = null;
      terminated = false;
      posted: any[] = [];
      postMessage(message: any) {
        this.posted.push(message);
      }
      terminate() {
        this.terminated = true;
      }
    }

    vi.stubGlobal("Worker", SilentWorker as any);
    vi.resetModules();
    const mod = await import("@/lib/beatAnalysisWorkerManager");
    const mgr = mod.BeatAnalysisWorkerManager.getInstance();
    expect(mgr.isAvailable()).toBe(true);

    const pcm = makeClickTrackPcm(0.5);
    await expect(
      mgr.analyze({ pcm, sampleRate: 22050, duration: 0.5 }, { timeoutMs: 25 })
    ).rejects.toThrow(/timed out/i);

    expect(mgr.isAvailable()).toBe(false);
    // The caller's PCM buffer must NOT have been detached by the attempt.
    expect(pcm.length).toBeGreaterThan(0);
    expect(pcm.some((v) => v !== 0)).toBe(true);

    // A subsequent call fails fast (so analyzeAudioBuffer can fall back to main thread DSP).
    await expect(mgr.analyze({ pcm, sampleRate: 22050, duration: 0.5 })).rejects.toThrow(/unavailable/i);
  });

  it("scanVideoInterest stops and closes the decoder when getNextFrame never resolves", async () => {
    let closed = false;
    const factory = (): InterestScanDecoderLike => ({
      prepare: async () => ({
        width: 1280,
        height: 720,
        durationSeconds: 12,
        fps: 10,
        totalFrames: 120,
        codec: "avc1.42E01E",
      }),
      getNextFrame: () => new Promise(() => {}),
      close: () => {
        closed = true;
      },
    });

    const startedAt = Date.now();
    const result = await scanVideoInterest("blob:hanging-frames", 12, {
      maxScanMs: 180,
      decoderFactory: factory,
    });
    const elapsed = Date.now() - startedAt;

    expect(elapsed).toBeLessThan(2000);
    expect(closed).toBe(true);
    expect(result === null || result.partial === true).toBe(true);
  });

  it("scanVideoInterest stops and closes the decoder when prepare hangs", async () => {
    let closed = false;
    const factory = (): InterestScanDecoderLike => ({
      prepare: () => new Promise(() => {}),
      getNextFrame: async () => null,
      close: () => {
        closed = true;
      },
    });

    const startedAt = Date.now();
    const result = await scanVideoInterest("blob:hanging-prepare", 12, {
      maxScanMs: 180,
      decoderFactory: factory,
    });
    const elapsed = Date.now() - startedAt;

    expect(elapsed).toBeLessThan(2500);
    expect(closed).toBe(true);
    expect(result).toBeNull();
  });
});
