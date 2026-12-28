import { describe, expect, it } from "vitest";
import {
  analyzeFramesInWorker,
  estimateGlobalShift,
  type FrameBufferData,
  type WorkerSegmentResult,
} from "@/lib/workers/videoAnalysis.worker";
import {
  buildSceneAnalysis,
  computeSampleDimensions,
  describeUnderstanding,
  planTargetFrameBudget,
  planTargetSampleTimes,
  suggestFromUnderstanding,
} from "@/services/agent/videoUnderstanding";
import type { AgentEnergyPoint, DirectorUnderstanding } from "@/services/agent/types";

function solidFrame(
  time: number,
  r: number,
  g: number,
  b: number,
  width = 16,
  height = 16,
  sourceIndex?: number
): FrameBufferData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < data.length; p += 4) {
    data[p] = r;
    data[p + 1] = g;
    data[p + 2] = b;
    data[p + 3] = 255;
  }
  return { time, width, height, buffer: data.buffer, sourceIndex };
}

function tinySegment(time: number) {
  return { in: time - 0.001, out: time + 0.001 };
}

function noiseValueAt(x: number, y: number, width: number): number {
  const wrapped = ((x % width) + width) % width;
  return ((((wrapped * 73 + y * 131 + ((wrapped * y) % 37)) % 251) / 250) * 0.8) + 0.1;
}

function shiftedTextureFrame(shift: number, time: number, width = 32, height = 18): FrameBufferData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Positive shift moves the unique texture right: value(x) = base(x - shift).
      const value = Math.round(noiseValueAt(x - shift, y, width) * 255);
      const p = (y * width + x) * 4;
      data[p] = value;
      data[p + 1] = value;
      data[p + 2] = value;
      data[p + 3] = 255;
    }
  }
  return { time, width, height, buffer: data.buffer, sourceIndex: 0 };
}

describe("stage 1 worker measurements", () => {
  it("keeps per-frame segments separate and never compares across different sources", () => {
    const frames = [
      solidFrame(0, 220, 220, 220, 16, 16, 0),
      solidFrame(0.8, 220, 220, 220, 16, 16, 0),
      solidFrame(1.0, 10, 10, 10, 16, 16, 1),
      solidFrame(1.8, 10, 10, 10, 16, 16, 1),
    ];
    const segments = frames.map((f) => tinySegment(f.time));
    const results = analyzeFramesInWorker(frames, segments);
    expect(results).toHaveLength(4);
    expect(results[0].brightness).toBeGreaterThan(0.8);
    expect(results[1].brightness).toBeGreaterThan(0.8);
    expect(results[2].brightness).toBeLessThan(0.1);
    expect(results[3].brightness).toBeLessThan(0.1);

    // Source boundary: opposite colours at close timestamps must not create a cut.
    expect(results[2].containsTransition).toBe(false);
    expect(results[2].sceneCutScore).toBe(0);
    expect(results[2].motion).toBeCloseTo(0.5, 3);
    expect(results[2].frozenRatio).toBe(0);
    expect(results[2].shakeScore).toBe(0);
    // Same-source identical frames are detected as frozen instead.
    expect(results[1].frozenRatio).toBe(1);
    expect(results[3].frozenRatio).toBe(1);
  });

  it("detects real histogram scene cuts, black frames and blown-out frames", () => {
    const frames = [
      solidFrame(0, 8, 8, 8, 16, 16, 0),
      solidFrame(0.5, 250, 250, 250, 16, 16, 0),
    ];
    const results = analyzeFramesInWorker(frames, frames.map((f) => tinySegment(f.time)));
    expect(results[0].blackRatio).toBe(1);
    expect(results[0].overexposedRatio).toBe(0);
    expect(results[1].overexposedRatio).toBe(1);
    expect(results[1].blackRatio).toBe(0);
    expect(results[1].sceneCutScore).toBeGreaterThan(0.42);
    expect(results[1].containsTransition).toBe(true);
    expect(results[0].containsTransition).toBe(false);
  });

  it("measures global shift and distinguishes alternating jitter from a steady pan", () => {
    const steady = [0, 1, 2, 3].map((shift, i) => shiftedTextureFrame(shift, i * 0.2));
    const steadyRes = analyzeFramesInWorker(steady, steady.map((f) => tinySegment(f.time)));

    const jitter = [0, 1, 0, 1].map((shift, i) => shiftedTextureFrame(shift, i * 0.2));
    const jitterRes = analyzeFramesInWorker(jitter, jitter.map((f) => tinySegment(f.time)));

    const meanShake = (res: WorkerSegmentResult[]) =>
      res.reduce((sum, r) => sum + r.shakeScore, 0) / res.length;

    expect(meanShake(steadyRes)).toBeLessThan(0.05);
    expect(meanShake(jitterRes)).toBeGreaterThan(meanShake(steadyRes) + 0.05);

    // Direct unit check of the coarse shift estimator on a 1-pixel translation.
    const prev = new Float32Array(32 * 18);
    const curr = new Float32Array(32 * 18);
    for (let y = 0; y < 18; y++) {
      for (let x = 0; x < 32; x++) {
        prev[y * 32 + x] = noiseValueAt(x, y, 32);
        curr[y * 32 + x] = noiseValueAt(x - 1, y, 32);
      }
    }
    const shift = estimateGlobalShift(prev, curr, 32, 18);
    expect(Math.abs(shift.dx)).toBe(1);
    expect(shift.dy).toBe(0);
    expect(shift.confidence).toBeGreaterThan(0.5);
  });
});

describe("stage 1 adaptive sampling and scene summaries", () => {
  it("keeps aspect ratio and bounds sample dimensions without upscaling", () => {
    expect(computeSampleDimensions(1920, 1080)).toEqual({ width: 160, height: 90 });
    expect(computeSampleDimensions(1080, 1920)).toEqual({ width: 90, height: 160 });
    expect(computeSampleDimensions(320, 240)).toEqual({ width: 160, height: 120 });
    expect(computeSampleDimensions(100, 50)).toEqual({ width: 100, height: 50 });
    const invalid = computeSampleDimensions(0, Number.NaN);
    expect(invalid.width).toBeGreaterThan(0);
    expect(invalid.height).toBeGreaterThan(0);
  });

  it("allocates bounded frame budgets proportional to source length", () => {
    const one = planTargetFrameBudget([2]);
    expect(one[0]).toBeGreaterThanOrEqual(1);
    expect(one[0]).toBeLessThanOrEqual(12);

    const mixed = planTargetFrameBudget([30, 5, 0.5]);
    expect(mixed.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(64);
    expect(mixed.every((b) => b >= 1 && b <= 12)).toBe(true);
    expect(mixed[0]).toBeGreaterThan(mixed[1]);
    expect(mixed[1]).toBeGreaterThanOrEqual(mixed[2]);

    const many = planTargetFrameBudget(new Array(10).fill(20));
    expect(many.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(64);
    expect(many.every((b) => b <= 12)).toBe(true);
  });

  it("samples evenly for short clips and in bounded bursts for long clips", () => {
    const short = planTargetSampleTimes(10, 12);
    expect(short).toHaveLength(12);
    expect(short.every((t, i) => i === 0 || t > short[i - 1])).toBe(true);
    expect(short.every((t) => t >= 0 && t <= 10)).toBe(true);
    for (let i = 1; i < short.length; i++) {
      expect(short[i] - short[i - 1]).toBeLessThanOrEqual(1.45);
    }

    const long = planTargetSampleTimes(30, 12);
    expect(long.length).toBeGreaterThanOrEqual(6);
    expect(long.every((t, i) => i === 0 || t > long[i - 1])).toBe(true);
    expect(long.every((t) => t >= 0 && t <= 30)).toBe(true);
    const gaps = long.slice(1).map((t, i) => t - long[i]);
    expect(Math.max(...gaps)).toBeGreaterThan(1.5);
    // At least one local burst has comparable consecutive frames.
    expect(gaps.some((g) => g <= 1.5)).toBe(true);

    expect(planTargetSampleTimes(1, 1)).toEqual([0.5]);
    expect(planTargetSampleTimes(0.1, 4).every((t) => t >= 0 && t <= 0.1)).toBe(true);
  });

  it("splits scenes at measured cuts and aggregates quality honestly", () => {
    const points: AgentEnergyPoint[] = [
      { time: 0, motion: 0.2, brightness: 0.5, sharpness: 0.6, colorfulness: 0.4, faceScore: 0.8, shakeScore: 0.1 },
      { time: 1, motion: 0.3, brightness: 0.5, sharpness: 0.7, colorfulness: 0.4, faceScore: 0.8, shakeScore: 0.1, sceneCutScore: 0.1 },
      { time: 2, motion: 0.9, brightness: 0.6, sharpness: 0.9, colorfulness: 0.6, shakeScore: 0.2, sceneCutScore: 0.9 },
      { time: 3, motion: 0.95, brightness: 0.6, sharpness: 0.9, colorfulness: 0.6, shakeScore: 0.2, sceneCutScore: 0.2 },
    ];
    const result = buildSceneAnalysis(points);
    expect(result.scenes).toHaveLength(2);
    expect(result.sceneCutTimes).toEqual([2]);
    expect(result.scenes[0].start).toBe(0);
    expect(result.scenes[0].end).toBe(2);
    expect(result.scenes[0].sampleCount).toBe(2);
    expect(result.scenes[0].faceFrameCount).toBe(2);
    expect(result.scenes[1].start).toBe(2);
    expect(result.scenes[1].end).toBe(4);
    expect(result.scenes[1].sampleCount).toBe(2);
    expect(result.scenes[1].qualityScore).toBeGreaterThan(result.scenes[0].qualityScore);
    expect(result.avgShakeScore).toBeCloseTo(0.15, 5);
    expect(result.hookTime).toBe(3);

    const filtered = buildSceneAnalysis([
      { time: 0, motion: 0.9, brightness: 0.05, sharpness: 0.9, blackFrame: true },
      { time: 1, motion: 0.9, brightness: 0.5, sharpness: 0.9, frozen: true },
      { time: 2, motion: 0.8, brightness: 0.5, sharpness: 0.9, overexposed: false },
    ]);
    expect(filtered.hookTime).toBe(2);
    expect(filtered.blackRatio).toBeCloseTo(1 / 3, 5);
    expect(filtered.frozenRatio).toBeCloseTo(1 / 3, 5);
    expect(filtered.scenes[0].overexposedRatio).toBe(0);

    expect(buildSceneAnalysis([])).toEqual({ scenes: [], sceneCutTimes: [] });
  });

  it("reports new measured suggestions and never invents faces without neural detection", () => {
    const measured: DirectorUnderstanding = {
      analyzed: true,
      sampleCount: 8,
      sourceCount: 1,
      avgMotion: 0.5,
      avgBrightness: 0.5,
      avgColorfulness: 0.4,
      avgSharpness: 0.6,
      avgShakeScore: 0.5,
      frozenRatio: 0.25,
      blackRatio: 0.2,
      overexposedRatio: 0.2,
      sceneCount: 2,
      sceneCutTimes: [4],
      avgFaceScore: 0.6,
      energyPoints: [{ time: 1, motion: 0.5, brightness: 0.5 }],
    };
    const ids = suggestFromUnderstanding(measured).map((s) => s.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "faces-present",
        "shaky-footage",
        "frozen-frames",
        "black-frames",
        "overexposed-frames",
        "scene-cuts",
        "energetic-cut",
      ])
    );
    const en = describeUnderstanding(measured, "en");
    expect(en).toContain("shake 50%");
    expect(en).toContain("Scenes: 2 (1 cut)");

    const unavailable: DirectorUnderstanding = {
      analyzed: true,
      sampleCount: 4,
      sourceCount: 1,
      avgMotion: 0.3,
      avgBrightness: 0.5,
      avgColorfulness: 0.4,
      energyPoints: [{ time: 0, motion: 0.3, brightness: 0.5 }],
      faceDetectionStatus: "unavailable",
      faces: [],
    };
    expect(suggestFromUnderstanding(unavailable).map((s) => s.id)).not.toContain("faces-present");
    expect(unavailable.avgFaceScore).toBeUndefined();
  });
});
