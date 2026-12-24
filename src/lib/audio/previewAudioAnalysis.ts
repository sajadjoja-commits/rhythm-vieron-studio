/**
 * Local preview audio analysis shared by the editor preview.
 *
 * Decodes each used audio source on-device (no network), caches RMS loudness
 * and speech-only intervals, and feeds the same mix-plan helpers used by export
 * so preview auto-gain and music ducking track the exported mix.
 */

import { useEffect, useState } from "react";
import { getAudioContext } from "@/lib/audioAnalysis";
import { fetchMediaArrayBuffer, type MediaInput } from "@/lib/mediaInput";
import { measureLoudnessLUFS } from "./loudness";
import {
  computeNormalizedGain,
  detectSpeechIntervals,
  measureBufferRmsDb,
  MAX_TRACK_BOOST_DB,
  type TimeInterval,
} from "./mixPlan";

export interface PreviewAudioInfo {
  url: string;
  duration: number;
  sampleRate: number;
  channels: number;
  rmsDb: number;
  lufs: number;
  /** Speech-active ranges in source-media seconds. */
  speechSourceIntervals: TimeInterval[];
}

const infoCache = new Map<string, Promise<PreviewAudioInfo | null>>();

export function clearPreviewAudioCache(): void {
  infoCache.clear();
}

/**
 * Decodes and analyzes one source URL. Any failure resolves to null so the
 * preview simply keeps unity gain instead of blocking or fabricating levels.
 */
export function getPreviewAudioInfo(input: MediaInput): Promise<PreviewAudioInfo | null> {
  const key =
    typeof input === "string"
      ? input
      : input && typeof input === "object" && "url" in (input as any)
      ? (input as any).url
      : null;
  if (!key || typeof key !== "string") return Promise.resolve(null);
  const cached = infoCache.get(key);
  if (cached) return cached;

  const task = (async (): Promise<PreviewAudioInfo | null> => {
    try {
      const ctx = getAudioContext();
      if (!ctx) return null;
      const raw = await fetchMediaArrayBuffer(key);
      if (!raw || raw.byteLength === 0) return null;
      const buffer = await ctx.decodeAudioData(raw.slice(0));
      if (!buffer || buffer.numberOfChannels <= 0 || buffer.length <= 0) return null;
      const rmsDb = measureBufferRmsDb(buffer);
      if (!Number.isFinite(rmsDb)) return null;
      const lufs = measureLoudnessLUFS(
        Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)),
        buffer.sampleRate
      );
      const speechSourceIntervals = detectSpeechIntervals(buffer, 0, buffer.duration, 0, 1);
      return {
        url: key,
        duration: buffer.duration,
        sampleRate: buffer.sampleRate,
        channels: buffer.numberOfChannels,
        rmsDb,
        lufs,
        speechSourceIntervals,
      };
    } catch {
      return null;
    }
  })();

  infoCache.set(key, task);
  return task;
}

export function getPreviewAutoGain(
  info: PreviewAudioInfo | null | undefined,
  targetRmsDb: number = -20,
  maxCutDb: number = -7.5
): number {
  if (!info || !Number.isFinite(info.rmsDb)) return 1;
  return computeNormalizedGain(info.rmsDb, targetRmsDb, MAX_TRACK_BOOST_DB, maxCutDb);
}

/** Loads preview analysis for every URL in the list (deduplicated, cached). */
export function usePreviewAudioInfos(
  urls: Array<string | null | undefined>
): Record<string, PreviewAudioInfo | null> {
  const unique = Array.from(new Set(urls.filter((u): u is string => typeof u === "string" && u.length > 0)));
  const key = unique.join("|");
  const [infos, setInfos] = useState<Record<string, PreviewAudioInfo | null>>(() => {
    const initial: Record<string, PreviewAudioInfo | null> = {};
    return initial;
  });

  useEffect(() => {
    let cancelled = false;
    if (unique.length === 0) return;
    for (const url of unique) {
      getPreviewAudioInfo(url).then((info) => {
        if (cancelled || !info) return;
        setInfos((prev) => (prev[url] === info ? prev : { ...prev, [url]: info }));
      });
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return infos;
}

export function usePreviewAudioInfo(url: string | null | undefined): PreviewAudioInfo | null {
  const infos = usePreviewAudioInfos(url ? [url] : []);
  return url ? infos[url] ?? null : null;
}
