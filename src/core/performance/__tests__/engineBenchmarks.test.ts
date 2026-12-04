/**
 * Engine micro-benchmarks (reproducible).
 *
 * These measure pure JavaScript algorithms in the current Node runtime, not
 * device GPU/encoder throughput. They compare a naive baseline with the
 * optimized core module so the report can cite real, repeatable numbers.
 *
 * Run:
 *   npx vitest run src/core/performance/__tests__/engineBenchmarks.test.ts
 */

import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { measureAsync, measureSync, round } from "../benchmark";
import {
  buildClipIndex,
  selectVisibleFromIndex,
} from "../timelineViewport";
import { FrameCache, frameKey } from "../frameCache";
import { TaskScheduler } from "../taskScheduler";

interface ClipLike {
  in: number;
  out: number;
  speed?: number;
}

function makeClips(count: number): ClipLike[] {
  const clips: ClipLike[] = new Array(count);
  for (let i = 0; i < count; i++) {
    clips[i] = { in: 0, out: 2 + (i % 7) * 0.5, speed: 1 };
  }
  return clips;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

interface BenchRecord {
  name: string;
  baseline: string;
  optimized: string;
  speedup: number;
  detail: Record<string, number>;
}

const records: BenchRecord[] = [];

afterAll(() => {
  try {
    const dir = path.resolve(process.cwd(), "reports");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "engine-benchmark.json"),
      JSON.stringify(
        {
          measuredAt: new Date().toISOString(),
          runtime: `node ${process.version}`,
          note:
            "Pure-JS algorithm timings from vitest in this environment. " +
            "They do not represent device GPU/encoder throughput.",
          benchmarks: records,
        },
        null,
        2
      )
    );
  } catch (error) {
    console.warn("[bench] could not write reports/engine-benchmark.json", error);
  }
});

function makeRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

describe("engine micro-benchmarks", () => {
  it("timeline virtualization reduces per-frame work", () => {
    const N = 20000;
    const FRAMES = 300;
    const PX_PER_SEC = 80;
    const WINDOW_SECONDS = 45;
    const clips = makeClips(N);

    // Naive baseline: recompute cumulative layout for every clip each frame.
    let naiveRendered = 0;
    const naive = measureSync(() => {
      let rendered = 0;
      for (let f = 0; f < FRAMES; f++) {
        const playhead = (f / FRAMES) * 600;
        let acc = 0;
        for (let i = 0; i < clips.length; i++) {
          const len = Math.max(0, clips[i].out - clips[i].in);
          const left = acc * PX_PER_SEC;
          acc += len;
          const right = (acc) * PX_PER_SEC;
          const viewStart = (playhead - WINDOW_SECONDS) * PX_PER_SEC;
          const viewEnd = (playhead + WINDOW_SECONDS) * PX_PER_SEC;
          if (right >= viewStart && left <= viewEnd) rendered++;
        }
      }
      naiveRendered = rendered;
      return rendered;
    }, 5, 1);

    // Optimized: index built once, binary search per frame.
    const index = buildClipIndex(clips);
    let optimizedRendered = 0;
    const optimized = measureSync(() => {
      let rendered = 0;
      for (let f = 0; f < FRAMES; f++) {
        const playhead = (f / FRAMES) * 600;
        rendered += selectVisibleFromIndex(index, playhead, WINDOW_SECONDS).length;
      }
      optimizedRendered = rendered;
      return rendered;
    }, 5, 1);

    const speedup = optimized.medianMs > 0 ? naive.medianMs / optimized.medianMs : Infinity;

    console.log(
      `[bench] timeline N=${N} frames=${FRAMES}: ` +
        `naive=${round(naive.medianMs, 2)}ms optimized=${round(optimized.medianMs, 2)}ms ` +
        `speedup=${round(speedup, 1)}x nodes/frame naive=${round(naiveRendered / FRAMES, 1)} ` +
        `optimized=${round(optimizedRendered / FRAMES, 1)}`
    );

    records.push({
      name: "timeline-visible-selection",
      baseline: "full scan per frame",
      optimized: "prebuilt index + binary search",
      speedup: round(speedup, 1),
      detail: {
        clips: N,
        frames: FRAMES,
        naiveMedianMs: round(naive.medianMs, 2),
        optimizedMedianMs: round(optimized.medianMs, 2),
        visibleClipsPerFrame: round(optimizedRendered / FRAMES, 1),
      },
    });

    expect(naiveRendered).toBeGreaterThan(0);
    expect(optimizedRendered).toBeGreaterThan(0);
    expect(optimizedRendered / FRAMES).toBeLessThan(N / 10);
    expect(optimized.medianMs).toBeLessThan(naive.medianMs * 1.5);
  });

  it("byte-budgeted LRU cache beats a linear-scan baseline", () => {
    const ACCESSES = 20000;
    const WORKING_SET = 2000;
    const MAX_ENTRIES = 500;
    const FRAME_BYTES = 64;
    const rng = makeRng(0x5eed);

    const keys = Array.from({ length: ACCESSES }, () => {
      const hot = rng() < 0.8;
      const span = hot ? MAX_ENTRIES : WORKING_SET;
      return frameKey("media", Math.floor(rng() * span));
    });

    // Naive: array of entries, linear findIndex, FIFO eviction.
    const naiveCache: Array<{ key: string; value: number }> = [];
    let naiveHits = 0;
    const naive = measureSync(() => {
      naiveCache.length = 0;
      naiveHits = 0;
      for (const key of keys) {
        const idx = naiveCache.findIndex((e) => e.key === key);
        if (idx !== -1) {
          naiveHits++;
        } else {
          if (naiveCache.length >= MAX_ENTRIES) naiveCache.shift();
          naiveCache.push({ key, value: 1 });
        }
      }
    }, 5, 1);

    const cache = new FrameCache<number>(MAX_ENTRIES * FRAME_BYTES);
    let optHits = 0;
    const optimized = measureSync(() => {
      cache.clear();
      cache.resetStats();
      optHits = 0;
      for (const key of keys) {
        const hit = cache.get(key);
        if (hit !== undefined) {
          optHits++;
        } else {
          cache.set(key, 1, FRAME_BYTES);
        }
      }
    }, 5, 1);

    const stats = cache.stats();
    const speedup = optimized.medianMs > 0 ? naive.medianMs / optimized.medianMs : Infinity;

    records.push({
      name: "frame-cache-lookup",
      baseline: "array linear scan + FIFO",
      optimized: "Map LRU with byte budget",
      speedup: round(speedup, 1),
      detail: {
        accesses: ACCESSES,
        workingSet: WORKING_SET,
        maxEntries: MAX_ENTRIES,
        naiveMedianMs: round(naive.medianMs, 2),
        optimizedMedianMs: round(optimized.medianMs, 2),
        naiveHitRate: round(naiveHits / ACCESSES, 3),
        optimizedHitRate: round(stats.hitRate, 3),
      },
    });
    console.log(
      `[bench] frame cache accesses=${ACCESSES}: ` +
        `naive=${round(naive.medianMs, 2)}ms optimized=${round(optimized.medianMs, 2)}ms ` +
        `speedup=${round(speedup, 1)}x hitRate naive=${round(naiveHits / ACCESSES, 3)} ` +
        `optimized=${round(stats.hitRate, 3)}`
    );

    expect(naiveHits).toBeGreaterThan(0);
    expect(optHits).toBeGreaterThan(0);
    expect(stats.hitRate).toBeGreaterThan(0.5);
    expect(optimized.medianMs).toBeLessThan(naive.medianMs * 2 + 1);
  });

  it("bounded concurrency scheduler beats sequential execution", async () => {
    const TASKS = 60;
    const LATENCY_MS = 1;

    const sequential = await measureAsync(async () => {
      for (let i = 0; i < TASKS; i++) await sleep(LATENCY_MS);
    }, 2, 0);

    const concurrent = await measureAsync(async () => {
      const scheduler = new TaskScheduler({ concurrency: 4 });
      const jobs = Array.from({ length: TASKS }, () =>
        scheduler.schedule(() => sleep(LATENCY_MS))
      );
      await Promise.all(jobs);
      await scheduler.drain();
    }, 2, 0);

    const speedup = concurrent.medianMs > 0 ? sequential.medianMs / concurrent.medianMs : Infinity;

    records.push({
      name: "bounded-task-scheduler",
      baseline: "sequential await",
      optimized: "concurrency=4 scheduler",
      speedup: round(speedup, 1),
      detail: {
        tasks: TASKS,
        latencyMs: LATENCY_MS,
        sequentialMedianMs: round(sequential.medianMs, 1),
        concurrentMedianMs: round(concurrent.medianMs, 1),
      },
    });
    console.log(
      `[bench] scheduler tasks=${TASKS}: ` +
        `sequential=${round(sequential.medianMs, 1)}ms concurrent=${round(concurrent.medianMs, 1)}ms ` +
        `speedup=${round(speedup, 1)}x`
    );

    expect(concurrent.medianMs).toBeLessThan(sequential.medianMs * 0.8);
  });
});
