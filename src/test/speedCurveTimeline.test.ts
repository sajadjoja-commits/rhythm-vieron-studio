import { describe, it, expect } from "vitest";
import {
  clipTimelineLen,
  clipsTimelineDuration,
  resolveTimelineTime,
  clipSpeedAtTimeline,
  clipSourceOffsetAtTimeline,
  hasSpeedCurve,
  interpolateKeyframes,
} from "@/core/media/timeline";
import type { Clip } from "@/core/media/types";

const makeClip = (overrides: Partial<Clip> = {}): Clip => ({
  id: "clip-1",
  mediaId: "media-1",
  in: 0,
  out: 10,
  speed: 1,
  ...overrides,
});

describe("variable speed curve", () => {
  it("keeps constant-speed clips on the existing maths", () => {
    const clip = makeClip({ speed: 2 });
    expect(hasSpeedCurve(clip)).toBe(false);
    expect(clipTimelineLen(clip)).toBeCloseTo(5, 6);
    expect(clipSourceOffsetAtTimeline(clip, 2)).toBeCloseTo(4, 6);
    expect(clipSpeedAtTimeline(clip, 2)).toBeCloseTo(2, 6);
    expect(resolveTimelineTime([clip], 2)!.mediaTime).toBeCloseTo(4, 6);
  });

  it("treats a flat curve as a constant speed", () => {
    const clip = makeClip({
      speedCurve: [
        { id: "a", timePct: 0, value: 2 },
        { id: "b", timePct: 100, value: 2 },
      ],
    });
    expect(hasSpeedCurve(clip)).toBe(false);
    expect(clipTimelineLen(clip)).toBeCloseTo(5, 6);
  });

  it("integrates 1 / speed over the source range for the timeline length", () => {
    // Speed ramps linearly 1x -> 2x across 10 s of source.
    // dt/dx = 1 / (1 + x) => total = 10 * ln(2) ≈ 6.9315 s
    const clip = makeClip({
      speedCurve: [
        { id: "a", timePct: 0, value: 1 },
        { id: "b", timePct: 100, value: 2 },
      ],
    });
    expect(hasSpeedCurve(clip)).toBe(true);
    expect(clipTimelineLen(clip)).toBeCloseTo(10 * Math.LN2, 2);
  });

  it("maps timeline time to the matching source time and back", () => {
    const clip = makeClip({
      speedCurve: [
        { id: "a", timePct: 0, value: 1 },
        { id: "b", timePct: 100, value: 2 },
      ],
    });
    const duration = clipTimelineLen(clip);
    const mid = duration / 2;
    // Halfway through the timeline the curve is at x where 10*ln(1+x) = mid
    const expectedSource = 10 * (Math.SQRT2 - 1);
    expect(clipSourceOffsetAtTimeline(clip, mid)).toBeCloseTo(expectedSource, 2);
    expect(clipSpeedAtTimeline(clip, mid)).toBeCloseTo(1 + expectedSource / 10, 2);

    const hit = resolveTimelineTime([clip], mid);
    expect(hit).not.toBeNull();
    expect(hit!.clip.id).toBe("clip-1");
    expect(hit!.mediaTime).toBeCloseTo(expectedSource, 2);
  });

  it("starts at the curve's first value and clamps past the end", () => {
    const clip = makeClip({
      speedCurve: [
        { id: "a", timePct: 0, value: 0.5 },
        { id: "b", timePct: 100, value: 4 },
      ],
    });
    expect(clipSpeedAtTimeline(clip, 0)).toBeCloseTo(0.5, 4);
    expect(clipSpeedAtTimeline(clip, -3)).toBeCloseTo(0.5, 4);
    const len = clipTimelineLen(clip);
    expect(clipSpeedAtTimeline(clip, len + 5)).toBeCloseTo(4, 2);
    expect(clipSourceOffsetAtTimeline(clip, len + 5)).toBeCloseTo(10, 4);
  });

  it("handles single-point, out-of-order and duplicate curve points", () => {
    // Single point is not a curve at all.
    expect(hasSpeedCurve(makeClip({ speedCurve: [{ id: "a", timePct: 0, value: 3 }] }))).toBe(false);

    const messy = makeClip({
      speedCurve: [
        { id: "c", timePct: 100, value: 2 },
        { id: "a", timePct: 0, value: 1 },
        { id: "b", timePct: 100, value: 2 },
        { id: "d", timePct: 50, value: 1.5 },
      ],
    });
    expect(hasSpeedCurve(messy)).toBe(true);
    // Same integral as the clean 1x -> 2x ramp.
    expect(clipTimelineLen(messy)).toBeCloseTo(10 * Math.LN2, 2);
  });

  it("keeps following clips on their own absolute timeline positions", () => {
    const curved = makeClip({
      id: "a",
      speedCurve: [
        { id: "x", timePct: 0, value: 1 },
        { id: "y", timePct: 100, value: 2 },
      ],
    });
    const plain = makeClip({ id: "b", in: 4, out: 6, speed: 1 });
    const firstLen = clipTimelineLen(curved);

    expect(clipsTimelineDuration([curved, plain])).toBeCloseTo(firstLen + 2, 4);

    const hit = resolveTimelineTime([curved, plain], firstLen + 1);
    expect(hit!.clip.id).toBe("b");
    expect(hit!.clipStart).toBeCloseTo(firstLen, 4);
    expect(hit!.mediaTime).toBeCloseTo(5, 4);
  });

  it("leaves keyframe interpolation untouched", () => {
    const clip = makeClip({
      keyframes: [
        { id: "k1", property: "scale", time: 0, value: 1 },
        { id: "k2", property: "scale", time: 2, value: 2 },
      ],
    });
    expect(interpolateKeyframes(clip, "scale", 1, 1)).toBeCloseTo(1.5, 6);
  });
});
