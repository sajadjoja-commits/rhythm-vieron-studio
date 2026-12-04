/**
 * Engine scenario matrix (pure, deterministic).
 *
 * Covers the required test matrix at the algorithm level:
 *   short video, long video, multiple tracks, high resolution, effects + text +
 *   audio, export cancellation, storage full, and app exit during processing.
 *
 * Real device playback/encoding still has to be validated on hardware; these
 * tests prove the decision logic and lifecycle, not GPU throughput.
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  buildClipIndex,
  selectVisibleFromIndex,
} from "../timelineViewport";
import { FrameCache } from "../frameCache";
import { TaskScheduler, TaskAbortedError } from "../taskScheduler";
import {
  _resetProjectCleanupsForTests,
  registerProjectCleanup,
  releaseProjectResources,
} from "../resourceRegistry";
import { chooseExportProfile, estimateExportBytes, canStartExport } from "@/core/export/enginePolicy";
import { verifyExportArtifact } from "@/core/export/verification";
import { totalTimelineDuration } from "@/core/media/timeline";
import { createDefaultCapabilities } from "@/core/platform/capabilities";
import type { Clip, TimelineAudioTrack } from "@/core/media/types";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function clip(index: number, seconds: number, speed = 1): Clip {
  return {
    id: `clip-${index}`,
    mediaId: `media-${index % 7}`,
    in: 0,
    out: seconds,
    speed,
  };
}

function audioTrack(start: number, duration: number): TimelineAudioTrack {
  return { start, duration };
}

const caps = createDefaultCapabilities("android");

describe("engine scenario matrix", () => {
  beforeEach(() => {
    _resetProjectCleanupsForTests();
  });

  it("short video: a single 1.5s clip is always visible", () => {
    const clips = [clip(0, 1.5)];
    const index = buildClipIndex(clips);
    expect(selectVisibleFromIndex(index, 0, 4)).toEqual([0]);
    expect(selectVisibleFromIndex(index, 1.5, 4)).toEqual([0]);
  });

  it("long video: 10 hours of clips only mounts the visible window", () => {
    const clips = Array.from({ length: 12000 }, (_, i) => clip(i, 3));
    const index = buildClipIndex(clips);
    const total = totalTimelineDuration(clips);
    expect(total).toBe(36000);

    const visible = selectVisibleFromIndex(index, 18000, 30);
    expect(visible.length).toBeGreaterThan(10);
    expect(visible.length).toBeLessThan(40);
    expect(visible).toContain(6000);
    expect(visible).not.toContain(0);
    expect(visible).not.toContain(11999);
  });

  it("multiple tracks: project duration follows the longest track", () => {
    const clips = [clip(0, 10), clip(1, 5)];
    const audio = [audioTrack(0, 12), audioTrack(4, 20)];
    expect(totalTimelineDuration(clips, audio)).toBe(24);
  });

  it("high resolution: 4K profile is valid, bitrate bounded and budgeted", () => {
    const profile = chooseExportProfile({ width: 3840, height: 2160, fps: 30 }, caps);
    expect(profile.width).toBe(3840);
    expect(profile.height).toBe(2160);
    expect(profile.bitrate).toBeGreaterThanOrEqual(1_000_000);
    expect(profile.bitrate).toBeLessThanOrEqual(40_000_000);

    const estimate = estimateExportBytes(profile, 60);
    expect(estimate).toBeGreaterThan(0);
    expect(canStartExport(estimate, estimate * 2).ok).toBe(true);
  });

  it("effects + text + audio: verification catches missing audio and holds duration", () => {
    const good = verifyExportArtifact({
      size: 3_000_000,
      mimeType: "video/mp4",
      durationSeconds: 12,
      expectedDurationSeconds: 12,
      width: 1080,
      height: 1920,
      hasVideo: true,
      hasAudio: true,
      expectedAudio: true,
      videoSampleCount: 360,
      audioSampleCount: 520,
    });
    expect(good.ok).toBe(true);

    const missingAudio = verifyExportArtifact({
      size: 3_000_000,
      mimeType: "video/mp4",
      durationSeconds: 12,
      expectedDurationSeconds: 12,
      hasVideo: true,
      hasAudio: false,
      expectedAudio: true,
    });
    expect(missingAudio.ok).toBe(false);
    expect(missingAudio.issues.join(" ")).toContain("audio");
  });

  it("export cancellation rejects active and queued work", async () => {
    const scheduler = new TaskScheduler({ concurrency: 1 });
    const active = scheduler.schedule(() => new Promise(() => {}));
    const queued = scheduler.schedule(async () => "never");
    await sleep(5);
    scheduler.cancelAll("user cancelled export");
    const settled = await Promise.allSettled([active, queued]);
    expect(settled.every((s) => s.status === "rejected")).toBe(true);
    expect(scheduler.stats().cancelled).toBeGreaterThanOrEqual(2);
    if (settled[0].status === "rejected") {
      expect(settled[0].reason).toBeInstanceOf(TaskAbortedError);
    }
  });

  it("storage full: pre-flight blocks the export before encoding", () => {
    const check = canStartExport(50_000_000, 10_000_000);
    expect(check.ok).toBe(false);
    expect(check.requiredBytes).toBe(62_500_000);
    expect(check.reason).toContain("Not enough storage");
  });

  it("app exit during processing: project resources are released deterministically", () => {
    const cache = new FrameCache<number>(1024);
    cache.set("frame-1", 1, 256);
    let released = 0;

    registerProjectCleanup(() => { cache.clear(); released++; });
    registerProjectCleanup(() => { released++; });

    expect(cache.stats().entries).toBe(1);
    expect(releaseProjectResources()).toBe(2);
    expect(released).toBe(2);
    expect(cache.stats().entries).toBe(0);
    expect(cache.stats().bytes).toBe(0);
  });
});
