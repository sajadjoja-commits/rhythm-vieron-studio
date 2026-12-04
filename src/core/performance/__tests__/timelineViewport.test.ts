import { describe, it, expect } from "vitest";
import {
  buildClipIndex,
  buildClipSpans,
  bucketPlayhead,
  clipTimelineLength,
  diffVisible,
  lowerBound,
  selectVisibleClipIndices,
  selectVisibleFromIndex,
  shouldVirtualize,
} from "../timelineViewport";

describe("timeline viewport virtualization", () => {
  it("computes cumulative spans and respects clip speed", () => {
    const spans = buildClipSpans([
      { in: 0, out: 4, speed: 1 },
      { in: 2, out: 6, speed: 2 },
      { in: 0, out: 3, speed: 1 },
    ]);
    expect(spans[0]).toEqual({ start: 0, end: 4 });
    expect(spans[1]).toEqual({ start: 4, end: 6 });
    expect(spans[2]).toEqual({ start: 6, end: 9 });
    expect(clipTimelineLength({ in: 10, out: 10, speed: 1 })).toBe(0);
    expect(clipTimelineLength({ in: 0, out: 10, speed: 0 })).toBe(10);
  });

  it("returns every index when the window is non-positive", () => {
    const spans = buildClipSpans([
      { in: 0, out: 1 },
      { in: 0, out: 1 },
      { in: 0, out: 1 },
    ]);
    expect(selectVisibleClipIndices(spans, 99, 0)).toEqual([0, 1, 2]);
    expect(selectVisibleClipIndices([], 0, 10)).toEqual([]);
  });

  it("selects only clips intersecting the window", () => {
    const spans = buildClipSpans(
      Array.from({ length: 1000 }, () => ({ in: 0, out: 1 }))
    );
    const visible = selectVisibleClipIndices(spans, 500, 5);
    // 10-second window over 1-second clips -> ~11 clips including the edges.
    expect(visible.length).toBeGreaterThanOrEqual(10);
    expect(visible.length).toBeLessThanOrEqual(12);
    expect(visible).toContain(499);
    expect(visible).toContain(500);
    expect(visible).not.toContain(0);
    expect(visible).not.toContain(999);
    // Sorted and unique.
    for (let i = 1; i < visible.length; i++) {
      expect(visible[i]).toBeGreaterThan(visible[i - 1]);
    }
  });

  it("includes a clip that starts before the window but still overlaps", () => {
    const spans = buildClipSpans([
      { in: 0, out: 10 }, // 0..10
      { in: 0, out: 1 }, // 10..11
    ]);
    expect(selectVisibleClipIndices(spans, 10.5, 0.6)).toEqual([0, 1]);
  });

  it("lowerBound and bucketPlayhead behave deterministically", () => {
    expect(lowerBound([1, 3, 5, 7], 4)).toBe(2);
    expect(lowerBound([1, 3, 5, 7], 0)).toBe(0);
    expect(lowerBound([], 5)).toBe(0);
    expect(bucketPlayhead(1.24, 0.5)).toBe(1.0);
    expect(bucketPlayhead(1.26, 0.5)).toBe(1.5);
    expect(bucketPlayhead(2, 0)).toBe(2);
  });

  it("selects from a prebuilt index identically to the span-only helper", () => {
    const clips = Array.from({ length: 500 }, (_, i) => ({
      in: 0,
      out: 1 + (i % 3) * 0.5,
      speed: i % 5 === 0 ? 2 : 1,
    }));
    const index = buildClipIndex(clips);
    const spans = buildClipSpans(clips);
    for (const playhead of [0, 5, 50, 250, 499]) {
      expect(selectVisibleFromIndex(index, playhead, 6)).toEqual(
        selectVisibleClipIndices(spans, playhead, 6)
      );
    }
    expect(index.starts.length).toBe(clips.length);
    for (let i = 1; i < index.starts.length; i++) {
      expect(index.starts[i]).toBeGreaterThanOrEqual(index.starts[i - 1]);
    }
  });

  it("diffs visible lists", () => {
    const diff = diffVisible([1, 2, 3], [2, 3, 4]);
    expect(diff.added).toEqual([4]);
    expect(diff.removed).toEqual([1]);
    expect(diff.kept).toEqual([2, 3]);
  });

  it("only virtualizes large timelines outside reorder", () => {
    expect(shouldVirtualize(10, false)).toBe(false);
    expect(shouldVirtualize(40, false)).toBe(true);
    expect(shouldVirtualize(100, true)).toBe(false);
  });
});
