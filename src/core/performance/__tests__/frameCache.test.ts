import { describe, it, expect } from "vitest";
import {
  FrameCache,
  frameIndexToTime,
  frameKey,
  mapFrameToSource,
  timeToFrameIndex,
} from "../frameCache";

describe("FrameCache", () => {
  it("evicts least-recently-used entries to stay inside the byte budget", () => {
    const cache = new FrameCache<string>(300);
    cache.set("a", "A", 100);
    cache.set("b", "B", 100);
    cache.set("c", "C", 100);
    expect(cache.stats().entries).toBe(3);

    // Access "a" so "b" becomes the cold entry.
    expect(cache.get("a")).toBe("A");
    cache.set("d", "D", 100);

    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe("A");
    expect(cache.get("c")).toBe("C");
    expect(cache.get("d")).toBe("D");
    expect(cache.stats().evictions).toBeGreaterThanOrEqual(1);
  });

  it("rejects an entry larger than the whole budget", () => {
    const cache = new FrameCache<string>(64);
    expect(cache.set("huge", "x", 128)).toBe(false);
    expect(cache.stats().entries).toBe(0);
  });

  it("replacing a key updates bytes without double counting", () => {
    const cache = new FrameCache<string>(1000);
    cache.set("a", "first", 200);
    cache.set("a", "second", 300);
    expect(cache.stats().entries).toBe(1);
    expect(cache.stats().bytes).toBe(300);
    expect(cache.get("a")).toBe("second");
  });

  it("caps retained bytes at the budget under pressure", () => {
    const budget = 1024 * 1024;
    const frameBytes = 64 * 1024;
    const cache = new FrameCache<number>(budget);
    for (let i = 0; i < 200; i++) cache.set(`f-${i}`, i, frameBytes);
    const stats = cache.stats();
    expect(stats.bytes).toBeLessThanOrEqual(budget);
    expect(stats.entries).toBeLessThanOrEqual(budget / frameBytes);
    // 200 frames attempted (12.5 MB) but at most 16 are retained (1 MB).
    expect(stats.evictions).toBeGreaterThan(0);
  });

  it("tracks hit rate and supports resize/clear", () => {
    const cache = new FrameCache<number>(1000);
    cache.set("a", 1, 100);
    cache.get("a");
    cache.get("missing");
    const stats = cache.stats();
    expect(stats.hits).toBe(1);
    expect(stats.misses).toBe(1);
    expect(stats.hitRate).toBe(0.5);

    cache.resize(50);
    expect(cache.stats().entries).toBe(0);
    cache.set("b", 2, 10);
    cache.clear();
    expect(cache.stats().entries).toBe(0);
  });
});

describe("frame maths", () => {
  it("builds stable keys and converts time/index", () => {
    expect(frameKey("media-1", 29.9)).toBe("media-1:29");
    expect(timeToFrameIndex(1.5, 30)).toBe(45);
    expect(timeToFrameIndex(-2, 30)).toBe(0);
    expect(frameIndexToTime(45, 30)).toBeCloseTo(1.5, 6);
  });

  it("snaps a requested time to the nearest source frame", () => {
    const snapped = mapFrameToSource(1.02, 30);
    expect(snapped.index).toBe(31); // 1.02 * 30 = 30.6 -> 31
    expect(snapped.snappedTime).toBeCloseTo(31 / 30, 6);
    expect(mapFrameToSource(1, 0)).toEqual({ index: 0, snappedTime: 1 });
  });
});
