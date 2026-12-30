/**
 * Pure timeline surgery used by the local director:
 *  - real B-roll cutaways (no fabricated footage)
 *  - silence removal that keeps every remaining clip's speed curve intact
 *  - caption chunking and source→timeline mapping
 *
 * All functions are deterministic and take plain data, so they are covered by
 * tests without a DOM.
 */

import type {
  Caption,
  CaptionStyle,
  Clip,
  FilterItem,
  MediaItem,
  OverlayItem,
  VfxItem,
} from "@/context/MediaContext";
import {
  clipSourceOffsetAtTimeline,
  clipTimelineLen,
  clipTimelineOffsetAtSource,
  remapSpeedCurve,
} from "@/core/media/timeline";
import { applyTemplateToCaption } from "@/lib/textTemplatesLibrary";
import type { TextTemplate } from "@/types/textTemplate";
import type { SilenceSegment } from "@/lib/videoUtils";
import type { AgentTranscriptSegment } from "./types";

const uid = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

/* ------------------------------------------------------------------ *
 * B-roll cutaways
 * ------------------------------------------------------------------ */

export interface BrollOptions {
  /** First clip index eligible for replacement (keeps the hook intact). */
  startAt?: number;
  /** Replace one clip out of every N. */
  every?: number;
}

export interface BrollResult {
  clips: Clip[];
  inserted: number;
  usedMediaIds: string[];
}

/**
 * Replace some montage slots with real library media. Each replacement keeps
 * its slot's timeline length (images fill the slot, videos are retimed) so the
 * music grid built by the montage never shifts.
 */
export function insertBrollCutaways(
  clips: Clip[],
  pool: MediaItem[],
  options: BrollOptions = {}
): BrollResult {
  if (pool.length === 0 || clips.length === 0) {
    return { clips: [...clips], inserted: 0, usedMediaIds: [] };
  }
  const startAt = Math.max(0, options.startAt ?? 2);
  const every = Math.max(1, options.every ?? 3);
  const used = new Set(clips.map((c) => c.mediaId));
  // Prefer pool items that the montage did not already use.
  const fresh = pool.filter((m) => !used.has(m.id));
  const candidates = fresh.length > 0 ? fresh : pool;
  const next: Clip[] = [];
  const usedMediaIds: string[] = [];
  let pick = 0;
  let inserted = 0;

  clips.forEach((clip, index) => {
    const eligible = index >= startAt && (index - startAt) % every === 0 && clipTimelineLen(clip) > 0.35;
    if (!eligible) {
      next.push(clip);
      return;
    }
    const media = candidates[pick % candidates.length];
    pick++;
    const slotLen = clipTimelineLen(clip);
    let inPoint = 0;
    let outPoint = slotLen;
    let speed = 1;

    if (media.type === "video") {
      const sourceDuration = Number.isFinite(media.duration) && media.duration > 0 ? media.duration : slotLen;
      const span = Math.min(sourceDuration, slotLen);
      inPoint = Math.max(0, (sourceDuration - span) / 2);
      outPoint = inPoint + span;
      speed = span > 0 ? span / slotLen : 1;
      if (!Number.isFinite(speed) || speed <= 0) speed = 1;
    }

    next.push({
      id: uid("broll"),
      mediaId: media.id,
      in: inPoint,
      out: outPoint,
      speed: Math.abs(speed - 1) > 0.001 ? speed : undefined,
      volume: clip.volume,
      muteOriginalAudio: true,
      mediaRevision: media.mediaRevision,
      // The cutaway inherits the slot's entrance so the rhythm reads the same.
      transitionIn: clip.transitionIn,
      transitionOut: clip.transitionOut,
    });
    usedMediaIds.push(media.id);
    inserted++;
  });

  return { clips: next, inserted, usedMediaIds };
}

/* ------------------------------------------------------------------ *
 * Silence removal
 * ------------------------------------------------------------------ */

export interface RemovalRange {
  start: number;
  end: number;
}

export interface SilenceRemovalResult {
  clips: Clip[];
  removals: RemovalRange[];
  removedRanges: number;
}

/** Apply detected silence (source seconds) to the final clip list. */
export function removeSilentRanges(
  clips: Clip[],
  silenceByMedia: Map<string, SilenceSegment[]>
): SilenceRemovalResult {
  const out: Clip[] = [];
  const removals: RemovalRange[] = [];
  let timelineCursor = 0;
  let removedRanges = 0;

  for (const clip of clips) {
    const clipStart = timelineCursor;
    const clipLen = clipTimelineLen(clip);
    timelineCursor += clipLen;

    const segments = silenceByMedia.get(clip.mediaId);
    if (!segments || segments.length === 0) {
      out.push(clip);
      continue;
    }

    const kept: Array<[number, number]> = [];
    let cursor = clip.in;
    for (const segment of segments) {
      const a = Math.max(clip.in, segment.start);
      const b = Math.min(clip.out, segment.end);
      if (b <= a + 0.02) continue;
      if (a > cursor) kept.push([cursor, a]);
      cursor = Math.max(cursor, b);
    }
    if (cursor < clip.out) kept.push([cursor, clip.out]);

    const usable = kept.filter(([a, b]) => b - a >= 0.12);
    if (usable.length === 0) {
      out.push(clip);
      continue;
    }

    let complement = clip.in;
    for (const [a, b] of usable) {
      if (a > complement) {
        removals.push({
          start: clipStart + clipTimelineOffsetAtSource(clip, complement - clip.in),
          end: clipStart + clipTimelineOffsetAtSource(clip, a - clip.in),
        });
        removedRanges++;
      }
      complement = b;
    }
    if (complement < clip.out) {
      removals.push({
        start: clipStart + clipTimelineOffsetAtSource(clip, complement - clip.in),
        end: clipStart + clipLen,
      });
      removedRanges++;
    }

    usable.forEach(([a, b], index) => {
      const child: Clip = {
        ...clip,
        id: index === 0 ? clip.id : uid("clip"),
        in: a,
        out: b,
        keyframes: undefined,
        speedCurve: remapSpeedCurve(clip.speedCurve, clip, { in: a, out: b }),
      };
      if (index > 0) delete child.transitionIn;
      if (index < usable.length - 1) delete child.transitionOut;
      out.push(child);
    });
  }

  return { clips: out, removals: mergeRanges(removals), removedRanges };
}

export function mergeRanges(ranges: RemovalRange[]): RemovalRange[] {
  const sorted = ranges
    .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end - r.start > 1e-4)
    .sort((a, b) => a.start - b.start);
  const merged: RemovalRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end + 0.02) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

/** Map an old timeline time to the shortened timeline. */
export function remapTimelineTime(time: number, removals: RemovalRange[]): number {
  let removed = 0;
  for (const range of removals) {
    if (time <= range.start) break;
    removed += Math.min(time, range.end) - range.start;
  }
  return Math.max(0, time - removed);
}

export function remapTimedItems<T extends { start: number; end: number }>(
  items: T[],
  removals: RemovalRange[]
): T[] {
  if (removals.length === 0) return items;
  return items
    .map((item) => {
      const start = remapTimelineTime(item.start, removals);
      const end = remapTimelineTime(item.end, removals);
      if (end - start < 0.05) return null;
      return { ...item, start, end };
    })
    .filter((item): item is T => Boolean(item));
}

export function remapAudioTracks<T extends { start: number; duration: number; end?: number }>(
  tracks: T[],
  removals: RemovalRange[]
): T[] {
  if (removals.length === 0) return tracks;
  const out: T[] = [];
  for (const track of tracks) {
    const start = remapTimelineTime(track.start, removals);
    const duration = Math.max(0, remapTimelineTime(track.start + track.duration, removals) - start);
    if (duration < 0.1) continue;
    out.push({
      ...track,
      start,
      duration,
      ...(track.end !== undefined ? { end: remapTimelineTime(track.end, removals) } : {}),
    } as T);
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Captions
 * ------------------------------------------------------------------ */

export interface RawCaptionChunk {
  start: number;
  end: number;
  text: string;
}

const WORD_GAP_LIMIT = 0.9;

/**
 * Group a transcript into short animated caption phrases (2–4 words). Word
 * timings are used when available; otherwise the phrase is distributed across
 * the segment by character count so timing never runs ahead of speech.
 */
export function chunkTranscript(
  segments: AgentTranscriptSegment[],
  options: { maxWords?: number; maxChars?: number } = {}
): RawCaptionChunk[] {
  const maxWords = Math.max(1, options.maxWords ?? 3);
  const maxChars = Math.max(6, options.maxChars ?? 26);
  const chunks: RawCaptionChunk[] = [];

  for (const segment of segments) {
    const text = (segment.text || "").trim();
    if (!text) continue;
    const words = (segment.words || []).filter(
      (w) => w && w.word && Number.isFinite(w.start) && Number.isFinite(w.end)
    );

    if (words.length > 0) {
      let current: typeof words = [];
      const flush = () => {
        if (current.length === 0) return;
        const start = current[0].start;
        const end = Math.max(current[current.length - 1].end, start + 0.2);
        chunks.push({
          start,
          end,
          text: current.map((w) => w.word).join(" ").replace(/\s+/g, " ").trim(),
        });
        current = [];
      };
      for (const word of words) {
        const projectedChars =
          current.reduce((acc, w) => acc + w.word.length + 1, 0) + word.word.length;
        const gap = current.length > 0 ? word.start - current[current.length - 1].end : 0;
        if (current.length >= maxWords || projectedChars > maxChars || gap > WORD_GAP_LIMIT) {
          flush();
        }
        current.push(word);
      }
      flush();
    } else {
      const tokens = text.split(/\s+/).filter(Boolean);
      const totalChars = tokens.reduce((acc, t) => acc + t.length, 0) || 1;
      const duration = Math.max(0.2, segment.end - segment.start);
      let index = 0;
      let cursor = segment.start;
      while (index < tokens.length) {
        const group: string[] = [];
        let groupChars = 0;
        while (index < tokens.length) {
          const next = tokens[index];
          if (group.length > 0 && (group.length >= maxWords || groupChars + next.length > maxChars)) break;
          group.push(next);
          groupChars += next.length;
          index++;
        }
        const share = groupChars / totalChars;
        const span = Math.max(0.2, duration * share);
        chunks.push({
          start: cursor,
          end: Math.min(segment.end, cursor + span),
          text: group.join(" ").trim(),
        });
        cursor += span;
      }
    }
  }

  return chunks.filter((c) => c.text.length > 0 && c.end > c.start);
}

/**
 * Map a source-media timestamp to the final timeline. Returns null when the
 * source moment was cut out (or was never used).
 */
export function mapSourceTimeToTimeline(
  clips: Clip[],
  mediaId: string,
  sourceTime: number
): { start: number; end: number } | null {
  let cursor = 0;
  for (const clip of clips) {
    const len = clipTimelineLen(clip);
    if (clip.mediaId === mediaId && sourceTime >= clip.in && sourceTime <= clip.out) {
      const offset = clipTimelineOffsetAtSource(clip, sourceTime - clip.in);
      return { start: cursor + offset, end: cursor + len };
    }
    cursor += len;
  }
  return null;
}

/** Map a source range, clipping it to the clip that contains most of it. */
export function mapSourceRangeToTimeline(
  clips: Clip[],
  mediaId: string,
  start: number,
  end: number
): { start: number; end: number } | null {
  let cursor = 0;
  let best: { overlap: number; start: number; end: number } | null = null;
  for (const clip of clips) {
    const len = clipTimelineLen(clip);
    if (clip.mediaId === mediaId) {
      const a = Math.max(start, clip.in);
      const b = Math.min(end, clip.out);
      if (b > a) {
        const localStart = clipTimelineOffsetAtSource(clip, a - clip.in);
        const localEnd = clipTimelineOffsetAtSource(clip, b - clip.in);
        const mapped = { overlap: b - a, start: cursor + localStart, end: cursor + localEnd };
        if (!best || mapped.overlap > best.overlap) best = mapped;
      }
    }
    cursor += len;
  }
  if (!best) return null;
  return { start: best.start, end: best.end };
}

/** Style fields for the caption panel, derived from the chosen template. */
export function captionStyleFromTemplate(
  template: TextTemplate,
  language: string
): Partial<CaptionStyle> {
  return {
    font: template.typography.fontFamily,
    size: template.typography.fontSize,
    color: template.fill.color,
    bg: template.background?.enabled ? template.background.color : "rgba(0,0,0,0)",
    position: template.layout.position ?? "bottom",
    language,
    animation: template.entrance.animation as CaptionStyle["animation"],
    strokeColor: template.stroke?.enabled ? template.stroke.color : undefined,
    strokeWidth: template.stroke?.enabled ? template.stroke.width : 0,
    shadowColor: template.shadow?.enabled ? template.shadow.color : undefined,
    shadowBlur: template.shadow?.enabled ? template.shadow.blur : 0,
    letterSpacing: template.typography.letterSpacing,
    lineHeight: template.typography.lineHeight,
    textTransform: template.typography.textTransform,
    bgRadius: template.background?.radius,
    bgPadding: template.background?.padding,
    badgeIcon: template.badgeIcon,
    badgePosition: template.badgePosition,
  };
}

export function buildCaptions(
  clips: Clip[],
  mediaId: string,
  segments: AgentTranscriptSegment[],
  template: TextTemplate,
  language: string
): Caption[] {
  const chunks = chunkTranscript(segments);
  const captions: Caption[] = [];
  for (const chunk of chunks) {
    const mapped = mapSourceRangeToTimeline(clips, mediaId, chunk.start, chunk.end);
    if (!mapped) continue;
    const start = Math.max(0, mapped.start);
    const end = Math.max(start + 0.2, mapped.end);
    const caption = applyTemplateToCaption(
      template,
      { id: uid("cap"), text: chunk.text, start, end },
      Math.max(0.3, end - start)
    );
    captions.push(caption);
  }
  return captions.sort((a, b) => a.start - b.start);
}

/** Distinct media ids used by the final cut, in first-appearance order. */
export function usedMediaIds(clips: Clip[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const clip of clips) {
    if (!seen.has(clip.mediaId)) {
      seen.add(clip.mediaId);
      out.push(clip.mediaId);
    }
  }
  return out;
}

export type { FilterItem, OverlayItem, VfxItem };
export { clipSourceOffsetAtTimeline, clipTimelineLen };
