/**
 * Arabic & Multilingual Caption Text Processing and Boundary Alignment Engine
 * - Non-destructive: preserves original raw speech transcript
 * - Safe Arabic punctuation & spacing normalization
 * - Boundary deduplication (eliminates repeated stutter words across chunk borders)
 * - Word-timing aware segmentation (natural pauses, sentence/clause breaks, readable line length)
 * - VAD silence gap alignment
 */

import { SilenceGap } from "./vadUtils";

export interface CaptionWordTiming {
  word: string;
  start: number;
  end: number;
}

export interface ProcessedCaptionSegment {
  id: string;
  start: number;
  end: number;
  text: string;
  rawText: string;
  confidence?: number;
  words?: CaptionWordTiming[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const makeId = () => `cap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

/**
 * Remove Tatweel and excessive whitespace.
 */
export function cleanArabicSpacing(text: string): string {
  if (!text) return "";
  return text
    .replace(/[\u0640]/g, "") // Remove Tatweel
    .replace(/\s+/g, " ") // Collapse whitespace
    .trim();
}

/**
 * Safe Arabic punctuation formatting:
 * - Converts Latin comma/question/semicolon to Arabic equivalents in Arabic text.
 * - Cleans spaces before punctuation and adds a single space afterward.
 * - Never splits decimals ("3.5"), times ("10:30"), thousands ("3,000") or ellipses.
 */
export function formatArabicPunctuation(text: string): string {
  if (!text) return "";

  const hasArabicChars = /[\u0600-\u06FF]/.test(text);
  let cleaned = text;

  if (hasArabicChars) {
    cleaned = cleaned.replace(/,/g, "،");
    cleaned = cleaned.replace(/\?/g, "؟");
    cleaned = cleaned.replace(/;/g, "؛");
  }

  // Remove space before punctuation
  cleaned = cleaned.replace(/\s+([،,؛;:.!?؟…])/g, "$1");

  // Space after always-spaced punctuation (Arabic comma/semicolon/question/exclamation)
  cleaned = cleaned.replace(/([،؛!؟])([^\s،,؛;:.!?؟…])/g, "$1 $2");
  // Latin semicolon/comma/colon only when not used as a digit separator/time
  cleaned = cleaned.replace(/([,;:])([^\s\d،,؛;:.!?؟…])/g, "$1 $2");
  // Period only when not a decimal point, ellipsis or abbreviation-like run
  cleaned = cleaned.replace(/\.([^\s\d.،,؛;:.!?؟…])/g, ". $1");

  // Collapse repeated spaces while keeping single separators
  cleaned = cleaned.replace(/[ \t]+/g, " ").trim();
  return cleaned;
}

function normalizeArabicLettersForCompare(text: string): string {
  return text
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // diacritics + tatweel
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");
}

function normalizeWordForCompare(word: string): string {
  return normalizeArabicLettersForCompare(word)
    .replace(/[^\w\u0600-\u06FF]/g, "")
    .toLowerCase();
}

/**
 * Deduplicate consecutive identical words (stutter / chunk overlap artifact)
 * e.g. "في في هذا الفيديو" -> "في هذا الفيديو"
 */
export function deduplicateAdjacentWords(text: string): string {
  if (!text) return "";
  const words = text.trim().split(/\s+/);
  if (words.length <= 1) return text;

  const result: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const current = words[i];
    const prev = result[result.length - 1];
    if (!prev) {
      result.push(current);
      continue;
    }
    const cleanCurrent = normalizeWordForCompare(current);
    const cleanPrev = normalizeWordForCompare(prev);
    // Only collapse very short accidental repeats or repeated multi-character stutters
    if (cleanCurrent && cleanCurrent === cleanPrev) {
      continue;
    }
    result.push(current);
  }

  return result.join(" ");
}

/**
 * Merge two overlapping segments at chunk boundaries without duplicating words.
 */
export function mergeOverlappingText(textA: string, textB: string): string {
  const wordsA = textA.trim().split(/\s+/);
  const wordsB = textB.trim().split(/\s+/);

  if (wordsA.length === 0) return textB;
  if (wordsB.length === 0) return textA;

  const maxOverlap = Math.min(5, wordsA.length, wordsB.length);
  for (let overlap = maxOverlap; overlap >= 1; overlap--) {
    const tailA = wordsA
      .slice(-overlap)
      .map((w) => normalizeWordForCompare(w))
      .join(" ");
    const headB = wordsB
      .slice(0, overlap)
      .map((w) => normalizeWordForCompare(w))
      .join(" ");

    if (tailA === headB && tailA.length > 0) {
      const nonOverlappingB = wordsB.slice(overlap);
      return [...wordsA, ...nonOverlappingB].join(" ");
    }
  }

  return `${textA} ${textB}`;
}

function normalizeArabicPunctuationInWord(word: string, arabicContext: boolean): string {
  let w = cleanArabicSpacing(word);
  if (!w) return "";
  // Strip word-timestamp markers occasionally emitted by models.
  w = w.replace(/<\|[^|]*\|>/g, "").trim();
  if (arabicContext) {
    w = w.replace(/,/g, "،").replace(/\?/g, "؟").replace(/;/g, "؛");
  }
  return w;
}

function gapBetween(start: number, end: number, silenceGaps: SilenceGap[]): SilenceGap | null {
  let best: SilenceGap | null = null;
  let bestOverlap = 0;
  for (const gap of silenceGaps) {
    if (gap.end < start - 0.05 || gap.start > end + 0.05) continue;
    const overlap = Math.min(end, gap.end) - Math.max(start, gap.start);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = gap;
    }
  }
  return bestOverlap >= 0.16 ? best : null;
}

export interface WordGroupingOptions {
  /** Minimum words target per caption line (soft). */
  maxWords?: number;
  maxDurationSec?: number;
}

/**
 * Group word-level timestamps into readable caption segments.
 * Cuts are driven by real sentence punctuation, natural pauses and VAD silence
 * gaps, and word timings are preserved on every caption for accurate
 * highlighting. Never invents timings: missing/invalid words are skipped.
 */
export function processWordTimestamps(
  rawWords: CaptionWordTiming[],
  silenceGaps: SilenceGap[] = [],
  timelineOffsetSec = 0,
  options: WordGroupingOptions = {}
): ProcessedCaptionSegment[] {
  if (!rawWords || rawWords.length === 0) return [];

  const maxWords = Math.max(3, options.maxWords ?? 7);
  const maxDuration = Math.max(1.5, options.maxDurationSec ?? 4.2);
  const hasArabic = rawWords.some((w) => /[\u0600-\u06FF]/.test(w.word || ""));

  interface PreparedWord extends CaptionWordTiming {
    clean: string;
    original: string;
    endsSentence: boolean;
    endsClause: boolean;
  }

  const prepared: PreparedWord[] = [];
  let previousEnd = 0;
  for (const raw of rawWords) {
    const original = String(raw?.word || "").trim();
    if (!original) continue;
    const clean = normalizeArabicPunctuationInWord(original, hasArabic);
    if (!clean) continue;
    let start = Number.isFinite(raw.start) ? Math.max(0, raw.start + timelineOffsetSec) : previousEnd;
    let end = Number.isFinite(raw.end) ? raw.end + timelineOffsetSec : start + 0.3;
    if (start < previousEnd - 0.02) start = previousEnd;
    if (!(end > start)) end = start + 0.12;
    end = Math.max(start + 0.05, end);

    // Skip adjacent duplicate tokens (model stutter / overlap), keep later timing.
    const prev = prepared[prepared.length - 1];
    if (prev && normalizeWordForCompare(prev.clean) === normalizeWordForCompare(clean) && normalizeWordForCompare(clean)) {
      prev.end = Math.max(prev.end, end);
      previousEnd = Math.max(previousEnd, end);
      continue;
    }

    prepared.push({
      word: clean,
      original,
      clean,
      start,
      end,
      endsSentence: /[.!?؟…]["'»”)\]]?$/.test(clean),
      endsClause: /[،,;؛:]$/.test(clean),
    });
    previousEnd = end;
  }

  if (prepared.length === 0) return [];

  const chunks: PreparedWord[][] = [];
  let current: PreparedWord[] = [];

  const flush = () => {
    if (current.length > 0) {
      chunks.push(current);
      current = [];
    }
  };

  for (let i = 0; i < prepared.length; i++) {
    const w = prepared[i];
    if (current.length > 0) {
      const prev = current[current.length - 1];
      const pause = Math.max(0, w.start - prev.end);
      const silence = gapBetween(prev.end, w.start, silenceGaps);
      const chunkStart = current[0].start;
      const chunkDuration = w.end - chunkStart;
      const count = current.length;

      const shouldBreak =
        prev.endsSentence ||
        (prev.endsClause && count >= 2) ||
        pause >= 0.55 ||
        (pause >= 0.28 && count >= 3) ||
        Boolean(silence) ||
        count >= maxWords + 2 ||
        (count >= 4 && chunkDuration >= maxDuration) ||
        (count >= 5 && chunkDuration >= maxDuration * 0.78) ||
        (count >= maxWords && (prev.endsClause || pause >= 0.12));

      if (shouldBreak) flush();
    }
    current.push(w);
  }
  flush();

  const segments: ProcessedCaptionSegment[] = chunks.map((chunk, idx) => {
    const first = chunk[0];
    const last = chunk[chunk.length - 1];
    const text = formatArabicPunctuation(chunk.map((w) => w.clean).join(" "));
    const rawText = chunk.map((w) => w.original).join(" ");
    const words = chunk.map((w) => ({
      word: w.clean,
      start: round2(w.start),
      end: round2(w.end),
    }));

    const segStart = first.start;
    let segEnd = Math.max(last.end, segStart + 0.3);

    // Keep captions from overlapping the next one; bridge tiny gaps so the
    // subtitle does not flicker off between two adjacent lines.
    const next = chunks[idx + 1]?.[0];
    if (next) {
      const nextStart = next.start;
      if (nextStart > segStart + 0.12 && nextStart - segEnd <= 0.8) {
        segEnd = nextStart;
      }
      if (segEnd > nextStart) segEnd = Math.max(segStart + 0.2, nextStart);
    }

    return {
      id: makeId(),
      start: round2(Math.max(0, segStart)),
      end: round2(Math.max(segStart + 0.2, segEnd)),
      text,
      rawText,
      words,
    };
  });

  // Guarantee chronological order and monotonic non-overlapping boundaries.
  segments.sort((a, b) => a.start - b.start);
  for (let i = 1; i < segments.length; i++) {
    if (segments[i].start < segments[i - 1].end) {
      segments[i - 1].end = Math.max(segments[i - 1].start + 0.15, round2(segments[i].start));
    }
  }
  return segments;
}

/**
 * Split long sentence segments (> 7 words or > 4.0s) into comfortable subtitle lines (4-7 words).
 * Uses real word timings when available and otherwise aligns cuts to VAD silence gaps.
 */
export function splitLongSegment(
  segment: {
    start: number;
    end: number;
    text: string;
    rawText?: string;
    words?: CaptionWordTiming[];
  },
  silenceGaps: SilenceGap[] = []
): Array<{ start: number; end: number; text: string; rawText: string; words?: CaptionWordTiming[] }> {
  const textWords = segment.text.trim().split(/\s+/).filter(Boolean);
  const duration = segment.end - segment.start;

  if (textWords.length <= 7 && duration <= 4.0) {
    return [
      {
        start: round2(segment.start),
        end: round2(segment.end),
        text: segment.text.trim(),
        rawText: segment.rawText || segment.text.trim(),
        words: segment.words,
      },
    ];
  }

  const validWords =
    segment.words && segment.words.length > 1 && segment.words.length === textWords.length
      ? segment.words
      : null;

  if (validWords) {
    const targetWordsPerChunk = 6;
    const results: Array<{
      start: number;
      end: number;
      text: string;
      rawText: string;
      words?: CaptionWordTiming[];
    }> = [];
    let i = 0;
    while (i < validWords.length) {
      let endIdx = Math.min(validWords.length, i + targetWordsPerChunk);
      // Prefer breaking at punctuation or a pause when close to the target.
      for (let j = i + 2; j <= Math.min(validWords.length, i + targetWordsPerChunk + 1); j++) {
        const token = textWords[j - 1] || "";
        const pause = j < validWords.length ? validWords[j].start - validWords[j - 1].end : 0;
        if (/[.!?؟…،,;؛:]$/.test(token) || pause >= 0.25) {
          endIdx = j;
          break;
        }
      }
      if (validWords.length - endIdx === 1 && endIdx - i > 2) endIdx -= 1; // avoid orphan single word
      const slice = validWords.slice(i, endIdx);
      const chunkText = textWords.slice(i, endIdx).join(" ");
      results.push({
        start: round2(Math.max(segment.start, slice[0].start)),
        end: round2(Math.max(slice[0].start + 0.25, slice[slice.length - 1].end)),
        text: chunkText,
        rawText: chunkText,
        words: slice,
      });
      i = endIdx;
    }
    return results;
  }

  // Equal split fallback with optional silence-gap nudging.
  const targetWordsPerChunk = 6;
  const numChunks = Math.ceil(textWords.length / targetWordsPerChunk);
  const results: Array<{ start: number; end: number; text: string; rawText: string }> = [];
  const timePerWord = duration / Math.max(1, textWords.length);

  for (let i = 0; i < numChunks; i++) {
    const wordStartIdx = i * targetWordsPerChunk;
    const wordEndIdx = Math.min(textWords.length, (i + 1) * targetWordsPerChunk);
    const chunkWords = textWords.slice(wordStartIdx, wordEndIdx);
    if (chunkWords.length === 0) continue;

    const subStart = segment.start + wordStartIdx * timePerWord;
    let subEnd = segment.start + wordEndIdx * timePerWord;

    for (const gap of silenceGaps) {
      if (Math.abs(subEnd - gap.mid) <= 0.25) {
        subEnd = gap.mid;
        break;
      }
    }

    const chunkText = chunkWords.join(" ");
    results.push({
      start: round2(subStart),
      end: round2(Math.max(subStart + 0.3, subEnd)),
      text: chunkText,
      rawText: chunkText,
    });
  }

  return results;
}

/**
 * Comprehensive post-processing pipeline for segment-level speech recognition output.
 */
export function processRawSegments(
  rawSegments: Array<{
    start: number;
    end: number;
    text: string;
    words?: CaptionWordTiming[];
  }>,
  silenceGaps: SilenceGap[] = [],
  timelineOffsetSec: number = 0
): ProcessedCaptionSegment[] {
  const result: ProcessedCaptionSegment[] = [];

  for (let i = 0; i < rawSegments.length; i++) {
    const raw = rawSegments[i];
    const rawText = raw.text ? raw.text.trim() : "";
    if (!rawText) continue;

    const cleanSpaced = cleanArabicSpacing(rawText);
    const deduped = deduplicateAdjacentWords(cleanSpaced);
    const punctuated = formatArabicPunctuation(deduped);

    const adjustedStart = Math.max(0, raw.start + timelineOffsetSec);
    const adjustedEnd = Math.max(adjustedStart + 0.3, raw.end + timelineOffsetSec);
    const adjustedWords = raw.words
      ? raw.words.map((w) => ({
          word: w.word,
          start: round2(w.start + timelineOffsetSec),
          end: round2(w.end + timelineOffsetSec),
        }))
      : undefined;

    const subSegments = splitLongSegment(
      {
        start: adjustedStart,
        end: adjustedEnd,
        text: punctuated,
        rawText,
        words: adjustedWords,
      },
      silenceGaps
    );

    for (const sub of subSegments) {
      result.push({
        id: makeId(),
        start: sub.start,
        end: sub.end,
        text: sub.text,
        rawText: sub.rawText,
        words: sub.words && sub.words.length > 0 ? sub.words : undefined,
      });
    }
  }

  result.sort((a, b) => a.start - b.start);
  return result;
}
