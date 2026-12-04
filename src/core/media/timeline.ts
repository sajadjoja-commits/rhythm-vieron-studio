/**
 * Vireon Shared Core — Timeline maths
 * ===================================
 *
 * Pure, framework-free timeline logic shared by the Web UI and the Android UI.
 * Nothing here touches the DOM, React, IndexedDB or the native bridge, which
 * makes it safe to run in a Kotlin-rendered editor, in a worker or in tests.
 */

import type { Clip, Keyframe, TimelineAudioTrack } from "./types";

/**
 * Interpolate a numeric property from a clip/caption/overlay keyframe list.
 * Kept byte-compatible with the previous implementation in MediaContext.
 */
export function interpolateKeyframes(
  item: { keyframes?: Keyframe[] },
  property: string,
  time: number,
  defaultValue: number
): number {
  if (!item.keyframes || item.keyframes.length === 0) return defaultValue;

  const kfs = item.keyframes
    .filter((k) => k.property === property)
    .sort((a, b) => a.time - b.time);

  if (kfs.length === 0) return defaultValue;

  if (time <= kfs[0].time) return kfs[0].value;

  if (time >= kfs[kfs.length - 1].time) return kfs[kfs.length - 1].value;

  let k1 = kfs[0];
  let k2 = kfs[0];
  for (let i = 0; i < kfs.length - 1; i++) {
    if (time >= kfs[i].time && time <= kfs[i + 1].time) {
      k1 = kfs[i];
      k2 = kfs[i + 1];
      break;
    }
  }

  const duration = k2.time - k1.time;
  if (duration <= 0) return k2.value;

  let t = (time - k1.time) / duration;

  const easing = k2.easing || "linear";
  if (easing === "easeIn") {
    t = t * t * t;
  } else if (easing === "easeOut") {
    const f = t - 1;
    t = f * f * f + 1;
  } else if (easing === "easeInOut") {
    t = t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1;
  }

  return k1.value + (k2.value - k1.value) * t;
}

/** Effective speed of a clip (guards against 0 / negative speeds). */
export const clipSpeed = (c: Pick<Clip, "speed">): number =>
  c.speed && c.speed > 0 ? c.speed : 1;

/** Length a clip occupies on the master timeline, in seconds. */
export const clipTimelineLen = (c: Pick<Clip, "in" | "out" | "speed">): number =>
  Math.max(0, c.out - c.in) / clipSpeed(c);

/** Sum of every clip's timeline length. */
export function clipsTimelineDuration(clips: Clip[]): number {
  return clips.reduce((acc, c) => acc + clipTimelineLen(c), 0);
}

/** Total project duration: the longer of the video track and the audio track. */
export function totalTimelineDuration(
  clips: Clip[],
  audioTracks: TimelineAudioTrack[] = []
): number {
  const clipsLen = clipsTimelineDuration(clips);
  const audioLen = audioTracks.reduce(
    (acc, t) => Math.max(acc, t.start + t.duration),
    0
  );
  return Math.max(clipsLen, audioLen);
}

export interface TimelineHit {
  clip: Clip;
  clipIndex: number;
  /** Time inside the source media (seconds). */
  mediaTime: number;
  /** Timeline offset where this clip starts (seconds). */
  clipStart: number;
}

/**
 * Map a master-timeline time to the clip and source-media time that should be
 * playing. Returns `null` when the playhead is past the end of the video track.
 */
export function resolveTimelineTime(
  clips: Clip[],
  timelineTime: number
): TimelineHit | null {
  const clipsLen = clipsTimelineDuration(clips);
  if (timelineTime > clipsLen) return null;

  let acc = 0;
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const sp = clipSpeed(c);
    const len = clipTimelineLen(c);
    if (timelineTime < acc + len || i === clips.length - 1) {
      const localT = Math.min(Math.max(0, timelineTime - acc), len);
      return {
        clip: c,
        clipIndex: i,
        mediaTime: c.in + localT * sp,
        clipStart: acc,
      };
    }
    acc += len;
  }
  return null;
}
