import { beforeEach, describe, expect, it, vi } from "vitest";

const analyzeFramesMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/videoAnalysisWorkerManager", () => ({
  VideoAnalysisWorkerManager: {
    getInstance: () => ({ analyzeFrames: analyzeFramesMock }),
  },
}));

import {
  analyzeFramesInBatches,
  buildCoverageReport,
  buildUnderstandingCacheKey,
  clearUnderstandingCache,
  describeCoverage,
  loadCachedUnderstanding,
  planTargetSampleTimes,
  saveCachedUnderstanding,
  DIRECTOR_UNDERSTANDING_VERSION,
} from "@/services/agent/videoUnderstanding";
import type { DirectorUnderstanding } from "@/services/agent/types";

function makeUnderstanding(): DirectorUnderstanding {
  return {
    analyzed: true,
    sampleCount: 4,
    sourceCount: 1,
    avgMotion: 0.4,
    avgBrightness: 0.5,
    energyPoints: [
      { time: 0.5, motion: 0.4, brightness: 0.5 },
      { time: 5, motion: 0.5, brightness: 0.4 },
    ],
    scenes: [
      {
        start: 0,
        end: 5,
        sampleCount: 2,
        avgMotion: 0.4,
        avgBrightness: 0.5,
        avgSharpness: 0.6,
        avgColorfulness: 0.4,
        avgShakeScore: 0.1,
        frozenRatio: 0,
        blackRatio: 0,
        overexposedRatio: 0,
        faceFrameCount: 0,
        qualityScore: 0.6,
      },
    ],
    sceneCount: 1,
    sceneCutTimes: [],
    coverage: {
      requestedDurationSec: 30,
      sampledSpanSec: 29,
      coverageRatio: 0.97,
      sampleCount: 10,
      targetCount: 1,
      analyzedTargets: 1,
      gaps: [{ sourceIndex: 0, start: 0, end: 3, durationSec: 3 }],
      totalGapCount: 2,
      maxGapSec: 4.2,
      sampling: "adaptive",
    },
    provenance: {
      method: "local-frame-sampling",
      modelVersion: DIRECTOR_UNDERSTANDING_VERSION,
      analyzedAt: 1234,
      fromCache: false,
    },
  };
}

const media = [
  {
    id: "v1",
    name: "long.mp4",
    type: "video",
    url: "blob:v1",
    size: 1000,
    duration: 30,
    width: 1920,
    height: 1080,
  },
] as any[];
const clips = [{ id: "c1", mediaId: "v1", in: 0, out: 30, speed: 1 }] as any[];

beforeEach(() => {
  localStorage.clear();
  analyzeFramesMock.mockReset();
});

describe("full-duration adaptive sampling & coverage", () => {
  it("spans the full duration for long clips in bounded bursts", () => {
    const long = planTargetSampleTimes(300, 12);
    expect(long.length).toBeGreaterThanOrEqual(6);
    expect(long[0]).toBeLessThan(2);
    expect(long[long.length - 1]).toBeGreaterThan(297);
    expect(long.every((t, i) => i === 0 || t > long[i - 1])).toBe(true);
    const gaps = long.slice(1).map((t, i) => t - long[i]);
    expect(Math.max(...gaps)).toBeGreaterThan(2);
    expect(gaps.some((g) => g <= 1.5)).toBe(true);
  });

  it("reports coverage and every gap honestly", () => {
    const report = buildCoverageReport([
      { durationSec: 100, sampleTimes: [1, 40, 42, 99] },
      { durationSec: 20, sampleTimes: [] },
    ]);
    expect(report.requestedDurationSec).toBe(120);
    expect(report.coverageRatio).toBeGreaterThan(0.8);
    expect(report.sampleCount).toBe(4);
    expect(report.analyzedTargets).toBe(1);
    expect(report.totalGapCount).toBeGreaterThanOrEqual(3);
    expect(report.gaps.some((g) => g.sourceIndex === 1 && g.durationSec === 20)).toBe(true);
    expect(report.gaps.some((g) => g.sourceIndex === 0 && g.start === 42 && g.end === 99)).toBe(true);
    expect(report.maxGapSec).toBe(57);
    expect(report.sampling).toBe("adaptive");

    const denseSpan = buildCoverageReport([{ durationSec: 10, sampleTimes: [0.5, 4.5, 9.5] }], {
      gapThresholdSec: 6,
    });
    expect(denseSpan.totalGapCount).toBe(0);
    expect(denseSpan.gaps).toEqual([]);
  });

  it("does not invent coverage for empty or invalid targets", () => {
    const report = buildCoverageReport([{ durationSec: 0, sampleTimes: [] }]);
    expect(report.coverageRatio).toBe(0);
    expect(report.requestedDurationSec).toBe(0);
    expect(report.gaps).toEqual([]);
  });

  it("describes coverage, audio and cache state in both languages", () => {
    const understanding = {
      ...makeUnderstanding(),
      audio: { status: "analyzed" as const, durationSec: 30, silenceRatio: 0.25, silenceSegments: 2 },
      provenance: { ...makeUnderstanding().provenance!, fromCache: true },
    };
    const ar = describeCoverage(understanding, "ar");
    const en = describeCoverage(understanding, "en");
    expect(ar).toContain("97%");
    expect(ar).toContain("2 فجوة");
    expect(ar).toContain("25%");
    expect(ar).toContain("الذاكرة المؤقتة");
    expect(en).toContain("97%");
    expect(en).toContain("25%");
    expect(en).toContain("cache");
    expect(describeCoverage(undefined, "en")).toBeNull();
  });

  it("reports the large-file audio limitation honestly", () => {
    const understanding = {
      ...makeUnderstanding(),
      audio: { status: "too_large" as const, reason: "file_exceeds_local_audio_analysis_limit" },
    };
    expect(describeCoverage(understanding, "en")).toContain("too large");
    expect(describeCoverage(understanding, "ar")).toContain("كبير");
  });
});

describe("local understanding cache", () => {
  it("keys cache entries by media fingerprint, clip range and pipeline version", () => {
    const base = buildUnderstandingCacheKey(media, clips);
    expect(base).toContain("vireon:director:understanding:v2:");
    expect(buildUnderstandingCacheKey(media, clips)).toBe(base);
    expect(
      buildUnderstandingCacheKey([{ ...media[0], duration: 31 }] as any[], clips)
    ).not.toBe(base);
    expect(
      buildUnderstandingCacheKey(media, [{ ...clips[0], out: 12 }] as any[])
    ).not.toBe(base);
    expect(
      buildUnderstandingCacheKey(media, [{ ...clips[0], speed: 2 }] as any[])
    ).not.toBe(base);
    expect(
      buildUnderstandingCacheKey([{ ...media[0], size: 9999 }] as any[], clips)
    ).not.toBe(base);
  });

  it("saves and loads an analysed understanding with provenance", () => {
    const understanding = makeUnderstanding();
    expect(saveCachedUnderstanding(media, clips, understanding)).toBe(true);
    const loaded = loadCachedUnderstanding(media, clips);
    expect(loaded).toBeTruthy();
    expect(loaded!.sampleCount).toBe(4);
    expect(loaded!.provenance?.modelVersion).toBe(DIRECTOR_UNDERSTANDING_VERSION);
    expect(loaded!.provenance?.cacheKey).toBe(buildUnderstandingCacheKey(media, clips));
    expect(loaded!.provenance?.fromCache).toBe(false);
  });

  it("never caches failed analysis and clears only understanding entries", () => {
    const failed: DirectorUnderstanding = {
      analyzed: false,
      sampleCount: 0,
      sourceCount: 0,
      energyPoints: [],
      reason: "failed",
    };
    expect(saveCachedUnderstanding(media, clips, failed)).toBe(false);
    expect(loadCachedUnderstanding(media, clips)).toBeNull();

    localStorage.setItem("vireon:other:key", "keep");
    saveCachedUnderstanding(media, clips, makeUnderstanding());
    clearUnderstandingCache();
    expect(loadCachedUnderstanding(media, clips)).toBeNull();
    expect(localStorage.getItem("vireon:other:key")).toBe("keep");
  });

  it("invalidates entries stored under a different model version", () => {
    saveCachedUnderstanding(media, clips, makeUnderstanding());
    const key = buildUnderstandingCacheKey(media, clips);
    const raw = JSON.parse(localStorage.getItem(key)!);
    raw.provenance.modelVersion = "old-version";
    localStorage.setItem(key, JSON.stringify(raw));
    expect(loadCachedUnderstanding(media, clips)).toBeNull();
  });
});

describe("batched worker analysis with cancellation", () => {
  function frame(time: number) {
    return {
      time,
      width: 2,
      height: 2,
      buffer: new ArrayBuffer(4),
      sourceIndex: 0,
    };
  }

  it("splits frames into bounded batches and aggregates results in order", async () => {
    analyzeFramesMock.mockImplementation(async (frames: any[], segments: any[]) =>
      frames.map((f, i) => ({
        in: segments[i].in,
        out: segments[i].out,
        motion: f.time / 100,
        brightness: 0.5,
        sharpness: 0.6,
        colorfulness: 0.4,
        sceneCutScore: 0,
        shakeScore: 0,
      }))
    );
    const frames = Array.from({ length: 55 }, (_, i) => frame(i + 1));
    const segments = frames.map((f) => ({ in: f.time - 0.001, out: f.time + 0.001 }));
    const progress: number[] = [];
    const results = await analyzeFramesInBatches(frames, segments, {
      batchSize: 24,
      onProgress: (done) => progress.push(done),
    });
    expect(analyzeFramesMock).toHaveBeenCalledTimes(3);
    expect(analyzeFramesMock.mock.calls.map((c) => c[0].length)).toEqual([24, 24, 7]);
    expect(results).toHaveLength(55);
    expect(results[0].in).toBeCloseTo(0.999, 3);
    expect(results[54].out).toBeCloseTo(55.001, 3);
    expect(progress).toEqual([24, 48, 55]);
  });

  it("stops between batches when the request is cancelled", async () => {
    const controller = new AbortController();
    analyzeFramesMock.mockImplementation(async (frames: any[]) => {
      controller.abort();
      return frames.map(() => ({
        in: 0,
        out: 1,
        motion: 0,
        brightness: 0,
        sharpness: 0,
        colorfulness: 0,
        sceneCutScore: 0,
        shakeScore: 0,
      }));
    });
    const frames = Array.from({ length: 10 }, (_, i) => frame(i + 1));
    const segments = frames.map((f) => ({ in: f.time, out: f.time }));
    await expect(
      analyzeFramesInBatches(frames, segments, { batchSize: 4, signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(analyzeFramesMock).toHaveBeenCalledTimes(1);
  });

  it("fails immediately on an already-aborted request", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      analyzeFramesInBatches([frame(1)], [{ in: 0, out: 1 }], {
        batchSize: 4,
        signal: controller.signal,
      })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(analyzeFramesMock).not.toHaveBeenCalled();
  });
});
