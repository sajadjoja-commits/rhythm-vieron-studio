import { describe, it, expect } from "vitest";
import {
  clipTimelineLen,
  clipsTimelineDuration,
  interpolateKeyframes,
  resolveTimelineTime,
  totalTimelineDuration,
} from "../timeline";
import type { Clip } from "../types";

const clip = (patch: Partial<Clip> = {}): Clip => ({
  id: patch.id || "c1",
  mediaId: "m1",
  in: 0,
  out: 4,
  ...patch,
});

describe("shared core timeline", () => {
  it("interpolates linearly between keyframes", () => {
    const value = interpolateKeyframes(
      { keyframes: [
        { id: "a", time: 0, property: "opacity", value: 0 },
        { id: "b", time: 2, property: "opacity", value: 1 },
      ] },
      "opacity",
      1,
      -1
    );
    expect(value).toBeCloseTo(0.5);
  });

  it("clamps to the first and last keyframe", () => {
    const item = {
      keyframes: [
        { id: "a", time: 1, property: "x", value: 10 },
        { id: "b", time: 3, property: "x", value: 20 },
      ],
    };
    expect(interpolateKeyframes(item, "x", 0, 99)).toBe(10);
    expect(interpolateKeyframes(item, "x", 5, 99)).toBe(20);
  });

  it("applies easeIn easing", () => {
    const item = {
      keyframes: [
        { id: "a", time: 0, property: "x", value: 0 },
        { id: "b", time: 2, property: "x", value: 1, easing: "easeIn" },
      ],
    };
    expect(interpolateKeyframes(item, "x", 1, 0)).toBeCloseTo(0.125);
  });

  it("returns the default when the property has no keyframes", () => {
    expect(interpolateKeyframes({ keyframes: [] }, "x", 1, 7)).toBe(7);
  });

  it("computes clip length with speed", () => {
    expect(clipTimelineLen(clip({ in: 2, out: 8 }))).toBe(6);
    expect(clipTimelineLen(clip({ in: 2, out: 8, speed: 2 }))).toBe(3);
    expect(clipTimelineLen(clip({ in: 2, out: 8, speed: 0 }))).toBe(6);
  });

  it("sums clips and picks the longer audio track", () => {
    const clips = [clip({ id: "a", in: 0, out: 4 }), clip({ id: "b", in: 0, out: 2 })];
    expect(clipsTimelineDuration(clips)).toBe(6);
    expect(totalTimelineDuration(clips, [{ start: 5, duration: 4 }])).toBe(9);
    expect(totalTimelineDuration(clips, [{ start: 0, duration: 2 }])).toBe(6);
  });

  it("maps timeline time to clip + source time (including speed)", () => {
    const clips = [
      clip({ id: "a", in: 2, out: 6 }),
      clip({ id: "b", in: 10, out: 14, speed: 2 }),
    ];
    expect(resolveTimelineTime(clips, 1)).toMatchObject({
      clipIndex: 0,
      mediaTime: 3,
      clipStart: 0,
    });
    // Second clip starts at t=4 and plays 2x, so t=5 -> source 12.
    const second = resolveTimelineTime(clips, 5);
    expect(second).toMatchObject({ clipIndex: 1, mediaTime: 12, clipStart: 4 });
  });

  it("returns null past the end of the video track", () => {
    expect(resolveTimelineTime([clip({ in: 0, out: 4 })], 10)).toBeNull();
  });
});
