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

/* ------------------------------------------------------------------ *
 * Variable speed ("speed curve") support
 * ------------------------------------------------------------------ *
 * `speedCurve` points describe the playback speed over the *source*
 * progress of the clip. The timeline length is the integral of
 * 1 / speed over the source range, and a timeline position maps back to a
 * source position through the same integral. Everything below is pure and
 * deterministic so preview and export agree pixel-for-pixel.
 */

export interface SpeedCurveSample {
  /** Normalised position inside the source range, 0..1. */
  p: number;
  /** Playback speed at that position (clamped to a sane range). */
  v: number;
}

const CURVE_SAMPLES = 160;
const CURVE_CACHE_LIMIT = 256;
const curveCache = new Map<string, CurveMap>();

interface CurveMap {
  /** Source seconds covered by the clip. */
  sourceSpan: number;
  /** Timeline seconds the clip occupies. */
  duration: number;
  /** Normalised source positions, ascending. */
  xs: Float64Array;
  /** Cumulative timeline seconds at each position, ascending from 0. */
  ts: Float64Array;
  /** Normalised curve control points. */
  pts: SpeedCurveSample[];
}

function normaliseCurve(curve: readonly { timePct: number; value: number }[]): SpeedCurveSample[] | null {
  const pts: SpeedCurveSample[] = [];
  for (const raw of curve) {
    if (!raw || !Number.isFinite(raw.timePct) || !Number.isFinite(raw.value)) continue;
    pts.push({
      p: Math.min(1, Math.max(0, raw.timePct / 100)),
      v: Math.min(8, Math.max(0.05, raw.value)),
    });
  }
  if (pts.length === 0) return null;
  pts.sort((a, b) => a.p - b.p);
  const out: SpeedCurveSample[] = [];
  if (pts[0].p > 0) out.push({ p: 0, v: pts[0].v });
  for (const p of pts) {
    if (out.length > 0 && Math.abs(out[out.length - 1].p - p.p) < 1e-6) out[out.length - 1] = p;
    else out.push(p);
  }
  if (out[out.length - 1].p < 1) out.push({ p: 1, v: out[out.length - 1].v });
  return out;
}

/** Piecewise-linear speed at a normalised source position. */
function speedAtPosition(pts: SpeedCurveSample[], x: number): number {
  if (pts.length === 0) return 1;
  if (x <= pts[0].p) return pts[0].v;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (x <= b.p) {
      const span = b.p - a.p;
      if (span <= 1e-9) return b.v;
      const t = (x - a.p) / span;
      return a.v + (b.v - a.v) * t;
    }
  }
  return pts[pts.length - 1].v;
}

/**
 * True when the clip's curve actually varies (a speed ramp / hero moment).
 * A flat curve is still honoured as a constant speed by the timeline maths,
 * but callers that only care about "this clip ramps" should use this.
 */
export function hasSpeedCurve(
  c: Pick<Clip, "speedCurve">,
  tolerance = 0.01
): boolean {
  const values = normaliseCurve(c.speedCurve || [])?.map((p) => p.v);
  if (!values || values.length < 2) return false;
  return Math.max(...values) - Math.min(...values) > tolerance;
}

function getCurveMap(c: Pick<Clip, "in" | "out" | "speed" | "speedCurve">): CurveMap | null {
  const pts = normaliseCurve(c.speedCurve || []);
  if (!pts) return null;
  const sourceSpan = Math.max(0, c.out - c.in);
  if (sourceSpan <= 0) return null;
  const key = `${c.in.toFixed(3)}|${c.out.toFixed(3)}|${pts.map((p) => `${p.p.toFixed(4)}=${p.v}`).join(",")}`;
  const cached = curveCache.get(key);
  if (cached) return cached;

  const xs = new Float64Array(CURVE_SAMPLES + 1);
  const ts = new Float64Array(CURVE_SAMPLES + 1);
  const step = 1 / CURVE_SAMPLES;
  let acc = 0;
  xs[0] = 0;
  ts[0] = 0;
  for (let i = 0; i < CURVE_SAMPLES; i++) {
    const x0 = i * step;
    const mid = x0 + step / 2;
    const v = speedAtPosition(pts, mid);
    acc += (step * sourceSpan) / v;
    xs[i + 1] = (i + 1) * step;
    ts[i + 1] = acc;
  }

  const map: CurveMap = { sourceSpan, duration: acc, xs, ts, pts };
  if (curveCache.size >= CURVE_CACHE_LIMIT) {
    const oldest = curveCache.keys().next().value;
    if (oldest !== undefined) curveCache.delete(oldest);
  }
  curveCache.set(key, map);
  return map;
}

/** Playback speed at a timeline offset inside the clip. */
export function clipSpeedAtTimeline(
  c: Pick<Clip, "in" | "out" | "speed" | "speedCurve">,
  localTimelineTime: number
): number {
  const map = getCurveMap(c);
  if (!map) return clipSpeed(c);
  const t = Math.min(map.duration, Math.max(0, localTimelineTime));
  for (let i = 0; i < CURVE_SAMPLES; i++) {
    if (t <= map.ts[i + 1]) {
      const span = map.ts[i + 1] - map.ts[i];
      const ratio = span > 1e-9 ? (t - map.ts[i]) / span : 0;
      const x = map.xs[i] + (map.xs[i + 1] - map.xs[i]) * ratio;
      return speedAtPosition(map.pts, x);
    }
  }
  return speedAtPosition(map.pts, 1);
}

/** Source-media offset (seconds from `clip.in`) at a timeline offset inside the clip. */
export function clipSourceOffsetAtTimeline(
  c: Pick<Clip, "in" | "out" | "speed" | "speedCurve">,
  localTimelineTime: number
): number {
  const map = getCurveMap(c);
  if (!map) {
    return Math.min(Math.max(0, c.out - c.in), Math.max(0, localTimelineTime) * clipSpeed(c));
  }
  const t = Math.min(map.duration, Math.max(0, localTimelineTime));
  for (let i = 0; i < CURVE_SAMPLES; i++) {
    if (t <= map.ts[i + 1]) {
      const span = map.ts[i + 1] - map.ts[i];
      const ratio = span > 1e-9 ? (t - map.ts[i]) / span : 0;
      const x = map.xs[i] + (map.xs[i + 1] - map.xs[i]) * ratio;
      return x * map.sourceSpan;
    }
  }
  return map.sourceSpan;
}

/** Length a clip occupies on the master timeline, in seconds. */
export const clipTimelineLen = (c: Pick<Clip, "in" | "out" | "speed" | "speedCurve">): number => {
  const map = getCurveMap(c);
  if (map) return map.duration;
  return Math.max(0, c.out - c.in) / clipSpeed(c);
};

/**
 * Inverse of `clipSourceOffsetAtTimeline`: how far into the clip's timeline a
 * given source offset lands. Used when trimming the source and needing to know
 * which slice of the timeline disappears.
 */
export function clipTimelineOffsetAtSource(
  c: Pick<Clip, "in" | "out" | "speed" | "speedCurve">,
  sourceOffset: number
): number {
  const span = Math.max(0, c.out - c.in);
  const offset = Math.min(span, Math.max(0, sourceOffset));
  const map = getCurveMap(c);
  if (!map || map.sourceSpan <= 0) return offset / clipSpeed(c);
  const x = offset / map.sourceSpan;
  let i = 0;
  while (i < CURVE_SAMPLES && map.xs[i + 1] < x) i++;
  const xsSpan = map.xs[i + 1] - map.xs[i];
  const ratio = xsSpan > 1e-9 ? (x - map.xs[i]) / xsSpan : 0;
  return map.ts[i] + (map.ts[i + 1] - map.ts[i]) * Math.min(1, Math.max(0, ratio));
}

/**
 * Re-express a parent clip's speed curve over a sub-range of its source.
 * Needed when a clip is split: each half must keep the original ramp so the
 * halves still add up to the parent's timeline length.
 */
export function remapSpeedCurve(
  curve: Clip["speedCurve"],
  parent: { in: number; out: number },
  child: { in: number; out: number }
): Clip["speedCurve"] | undefined {
  const pts = normaliseCurve(curve || []);
  if (!pts) return undefined;
  const span = parent.out - parent.in;
  if (span <= 0 || child.out <= child.in) return undefined;
  const a = Math.min(1, Math.max(0, (child.in - parent.in) / span));
  const b = Math.min(1, Math.max(0, (child.out - parent.in) / span));
  if (b - a <= 1e-9) return undefined;

  const inner = pts
    .filter((p) => p.p > a + 1e-9 && p.p < b - 1e-9)
    .map((p, index) => ({
      id: `p${index}`,
      timePct: ((p.p - a) / (b - a)) * 100,
      value: p.v,
    }));
  return [
    { id: "start", timePct: 0, value: speedAtPosition(pts, a) },
    ...inner,
    { id: "end", timePct: 100, value: speedAtPosition(pts, b) },
  ];
}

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
    const len = clipTimelineLen(c);
    if (timelineTime < acc + len || i === clips.length - 1) {
      const localT = Math.min(Math.max(0, timelineTime - acc), len);
      return {
        clip: c,
        clipIndex: i,
        mediaTime: c.in + clipSourceOffsetAtTimeline(c, localT),
        clipStart: acc,
      };
    }
    acc += len;
  }
  return null;
}
