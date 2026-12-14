/**
 * Vireon Shared Core — Timeline viewport virtualization
 * =====================================================
 *
 * Pure helpers that decide which clips intersect the visible time window.
 * The timeline keeps absolute positioning, so skipping an off-screen clip
 * never moves an on-screen one: only the number of mounted DOM nodes changes.
 *
 * `buildClipSpans` is O(n) and is meant to be memoized once per clip list.
 * `selectVisibleClipIndices` is O(log n + k) via a binary search over the
 * cumulative start times, so scrubbing a long project stays cheap.
 */

import { clipTimelineLen } from "../media/timeline";

export interface TimelineSpan {
  /** Master-timeline start, seconds. */
  start: number;
  /** Master-timeline end, seconds (exclusive). */
  end: number;
}

export interface ClipLike {
  in: number;
  out: number;
  speed?: number;
  /** Variable-speed points, when the clip carries a ramp. */
  speedCurve?: { id: string; timePct: number; value: number }[];
}

export function clipSpeedSafe(clip: ClipLike): number {
  return clip.speed && clip.speed > 0 ? clip.speed : 1;
}

/** Timeline length of a clip, including any speed curve. */
export function clipTimelineLength(clip: ClipLike): number {
  return clipTimelineLen(clip);
}

/** Cumulative [start, end) spans for a clip list, in timeline order. */
export function buildClipSpans(clips: readonly ClipLike[]): TimelineSpan[] {
  const spans: TimelineSpan[] = new Array(clips.length);
  let acc = 0;
  for (let i = 0; i < clips.length; i++) {
    const len = clipTimelineLength(clips[i]);
    spans[i] = { start: acc, end: acc + len };
    acc += len;
  }
  return spans;
}

/**
 * A reusable search index. Building the `starts` array once (and memoizing it
 * per clip list) removes the O(n) rebuild that made a naive binary search as
 * expensive as a full scan.
 */
export interface TimelineIndex {
  spans: readonly TimelineSpan[];
  /** Sorted span start times, aligned with `spans`. */
  starts: number[];
}

export function buildClipIndex(clips: readonly ClipLike[]): TimelineIndex {
  const spans = buildClipSpans(clips);
  const starts: number[] = new Array(spans.length);
  for (let i = 0; i < spans.length; i++) starts[i] = spans[i].start;
  return { spans, starts };
}

/** Quantizes the playhead so memoized views do not rebuild every frame. */
export function bucketPlayhead(time: number, bucketSeconds = 0.5): number {
  if (!Number.isFinite(time) || bucketSeconds <= 0) return time;
  return Math.round(time / bucketSeconds) * bucketSeconds;
}

/** First index whose value is >= target (classic lower bound). */
export function lowerBound(sorted: readonly number[], target: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Returns the indices of every span that intersects
 * `[playhead - window, playhead + window]` (plus an optional margin).
 *
 * A non-positive window means "everything visible" and returns all indices,
 * which is the safe path for short timelines and drag/reorder mode.
 */
export function selectVisibleClipIndices(
  spans: readonly TimelineSpan[],
  playhead: number,
  windowSeconds: number,
  marginSeconds = 0
): number[] {
  const starts: number[] = new Array(spans.length);
  for (let i = 0; i < spans.length; i++) starts[i] = spans[i].start;
  return selectVisibleFromIndex({ spans, starts }, playhead, windowSeconds, marginSeconds);
}

/**
 * Index-backed visible selection: O(log n + k) per call once the index is
 * built. This is the variant the timeline uses on every playhead bucket.
 */
export function selectVisibleFromIndex(
  index: TimelineIndex,
  playhead: number,
  windowSeconds: number,
  marginSeconds = 0
): number[] {
  const { spans, starts } = index;
  const n = spans.length;
  if (n === 0) return [];
  if (!(windowSeconds > 0)) {
    const all: number[] = new Array(n);
    for (let i = 0; i < n; i++) all[i] = i;
    return all;
  }

  const start = playhead - windowSeconds - marginSeconds;
  const end = playhead + windowSeconds + marginSeconds;

  // A clip that starts before `start` can still overlap, so step back one.
  let i = Math.max(0, lowerBound(starts, start) - 1);
  const result: number[] = [];
  while (i < n && starts[i] <= end) {
    if (spans[i].end >= start) result.push(i);
    i++;
  }
  return result;
}

export interface VisibleDiff {
  added: number[];
  removed: number[];
  kept: number[];
}

/** Diff two sorted index lists so the UI can update only changed clips. */
export function diffVisible(prev: readonly number[], next: readonly number[]): VisibleDiff {
  const prevSet = new Set(prev);
  const nextSet = new Set(next);
  const added: number[] = [];
  const removed: number[] = [];
  const kept: number[] = [];
  for (const idx of next) {
    if (prevSet.has(idx)) kept.push(idx);
    else added.push(idx);
  }
  for (const idx of prev) {
    if (!nextSet.has(idx)) removed.push(idx);
  }
  return { added, removed, kept };
}

/**
 * Conservative policy: only virtualize large timelines and never during
 * reorder, where every clip must stay mounted for the drag animation.
 */
export function shouldVirtualize(
  clipCount: number,
  isReordering: boolean,
  threshold = 40
): boolean {
  return !isReordering && clipCount >= threshold;
}
