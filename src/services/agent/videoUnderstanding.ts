/**
 * Local video understanding for the Vireon director.
 *
 * Before the director picks tools it samples bounded frames from the real
 * source videos (on-device <video> + canvas), delegates visual scoring to the
 * existing video-analysis worker, and returns measured motion / brightness /
 * colourfulness / sharpness / face scores. Nothing here invents numbers: when
 * a source cannot be decoded we return `analyzed: false` with an honest reason.
 */

import type { Clip, MediaItem } from "@/context/MediaContext";
import { clipTimelineLen } from "@/core/media/timeline";
import { robustSeekVideo } from "@/lib/videoSeeking";
import { VideoAnalysisWorkerManager } from "@/lib/videoAnalysisWorkerManager";
import type { FrameBufferData } from "@/lib/workers/videoAnalysis.worker";
import type { AgentEnergyPoint, DirectorUnderstanding } from "./types";

const MAX_TOTAL_FRAMES = 48;
const FRAMES_PER_TARGET_MAX = 8;
const MAX_TARGETS = 8;
const SAMPLE_W = 48;
const SAMPLE_H = 27;

function abortError(): Error {
  const error = new Error("Analysis cancelled");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError();
}

function mean(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

interface AnalysisTarget {
  media: MediaItem;
  clip: Clip;
}

function buildTargets(media: MediaItem[], clips: Clip[]): AnalysisTarget[] {
  const byId = new Map(media.map((m) => [m.id, m]));
  const fromClips: AnalysisTarget[] = [];
  for (const clip of clips) {
    const item = byId.get(clip.mediaId);
    if (!item || item.type !== "video" || !item.url) continue;
    if (!Number.isFinite(clip.in) || !Number.isFinite(clip.out) || clip.out <= clip.in) continue;
    fromClips.push({ media: item, clip });
    if (fromClips.length >= MAX_TARGETS) break;
  }
  if (fromClips.length > 0) return fromClips;

  // No timeline clips yet: probe the library videos themselves so the director
  // still understands the footage before building the first cut.
  const fromLibrary: AnalysisTarget[] = [];
  for (const item of media) {
    if (item.type !== "video" || !item.url) continue;
    const duration = Number.isFinite(item.duration) && item.duration > 0 ? item.duration : 6;
    const span = Math.min(Math.max(1, duration), 10);
    fromLibrary.push({
      media: item,
      clip: {
        id: `probe_${item.id}`,
        mediaId: item.id,
        in: 0,
        out: span,
        speed: 1,
      },
    });
    if (fromLibrary.length >= MAX_TARGETS) break;
  }
  return fromLibrary;
}

async function loadVideo(url: string, signal?: AbortSignal): Promise<HTMLVideoElement> {
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  video.playsInline = true;
  try {
    await new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        video.onloadeddata = null;
        video.onerror = null;
        signal?.removeEventListener("abort", onAbort);
      };
      const finish = (error?: Error) => {
        cleanup();
        if (error) reject(error);
        else resolve();
      };
      const onAbort = () => finish(abortError());
      timer = setTimeout(() => finish(new Error("Video load timed out")), 8000);
      video.onloadeddata = () => finish();
      video.onerror = () => finish(new Error("Cannot decode video"));
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) {
        finish(abortError());
        return;
      }
      video.src = url;
      video.load();
    });
    return video;
  } catch (error) {
    video.removeAttribute("src");
    video.load();
    throw error;
  }
}

/**
 * Analyse the real footage for the director. Bounded to 48 samples across at
 * most 8 source clips so phones never run out of memory.
 */
export async function analyzeDirectorVideo(
  media: MediaItem[],
  clips: Clip[],
  signal?: AbortSignal,
  onProgress?: (percent: number) => void
): Promise<DirectorUnderstanding> {
  throwIfAborted(signal);
  if (typeof document === "undefined") {
    return { analyzed: false, sampleCount: 0, sourceCount: 0, energyPoints: [], reason: "no_frames" };
  }
  const targets = buildTargets(media, clips);
  if (targets.length === 0) {
    return { analyzed: false, sampleCount: 0, sourceCount: 0, energyPoints: [], reason: "no_video" };
  }

  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE_W;
  canvas.height = SAMPLE_H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return { analyzed: false, sampleCount: 0, sourceCount: 0, energyPoints: [], reason: "no_frames" };
  }

  const frames: FrameBufferData[] = [];
  const segments: Array<{ in: number; out: number }> = [];
  let timelineBase = 0;
  let sourcesDecoded = 0;
  let lastReason: DirectorUnderstanding["reason"] = "failed";

  try {
    for (const target of targets) {
      throwIfAborted(signal);
      const speed = target.clip.speed && target.clip.speed > 0 ? target.clip.speed : 1;
      const len = Math.max(0.2, clipTimelineLen(target.clip) || (target.clip.out - target.clip.in) / speed);
      const remainingBudget = MAX_TOTAL_FRAMES - frames.length;
      const targetFrames = Math.max(1, Math.min(FRAMES_PER_TARGET_MAX, Math.floor(len) || 1, remainingBudget));
      if (remainingBudget <= 0) break;

      let video: HTMLVideoElement;
      try {
        video = await loadVideo(target.media.url, signal);
      } catch (error) {
        if ((error as Error)?.name === "AbortError") throw error;
        lastReason = "failed";
        timelineBase += len;
        continue;
      }

      let decodedForTarget = 0;
      try {
        const step = len / targetFrames;
        const targetStart = frames.length;
        for (let i = 0; i < targetFrames; i++) {
          throwIfAborted(signal);
          const localTime = Math.min(Math.max(0, (i + 0.5) * step), Math.max(0, len - 0.02));
          const sourceTime = target.clip.in + localTime * speed;
          const ready = await robustSeekVideo(video, sourceTime, {
            timeoutMs: 1500,
            signal,
            fps: 30,
          });
          if (signal?.aborted) throw abortError();
          if (!ready || video.videoWidth <= 0 || video.videoHeight <= 0) continue;
          ctx.drawImage(video, 0, 0, SAMPLE_W, SAMPLE_H);
          const data = ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
          const time = timelineBase + localTime;
          frames.push({
            time,
            width: SAMPLE_W,
            height: SAMPLE_H,
            buffer: data.slice().buffer as ArrayBuffer,
          });
          decodedForTarget++;
          onProgress?.(
            Math.min(0.99, frames.length / Math.max(1, Math.min(MAX_TOTAL_FRAMES, targets.length * FRAMES_PER_TARGET_MAX)))
          );
        }

        const added = frames.length - targetStart;
        for (let i = 0; i < added; i++) {
          const frame = frames[targetStart + i];
          const next = i + 1 < added ? frames[targetStart + i + 1] : null;
          segments.push({
            in: frame.time,
            out: next ? next.time : timelineBase + len,
          });
        }
        if (added > 0) {
          sourcesDecoded++;
          timelineBase += len;
        } else {
          lastReason = "no_frames";
        }
      } catch (error) {
        if ((error as Error)?.name === "AbortError") throw error;
        lastReason = "failed";
      } finally {
        video.removeAttribute("src");
        video.load();
      }
      throwIfAborted(signal);
    }

    throwIfAborted(signal);
    if (frames.length === 0) {
      return {
        analyzed: false,
        sampleCount: 0,
        sourceCount: 0,
        energyPoints: [],
        reason: lastReason,
      };
    }

    let results;
    try {
      results = await VideoAnalysisWorkerManager.getInstance().analyzeFrames(frames, segments);
    } catch (error) {
      if ((error as Error)?.name === "AbortError") throw error;
      // Do not fabricate scores when the analysis worker is unavailable.
      return {
        analyzed: false,
        sampleCount: frames.length,
        sourceCount: sourcesDecoded,
        energyPoints: [],
        reason: "worker_unavailable",
      };
    }
    throwIfAborted(signal);

    const energyPoints: AgentEnergyPoint[] = results
      .map((r) => ({
        time: r.in,
        motion: Number.isFinite(r.motion) ? Math.max(0, Math.min(1, r.motion)) : 0,
        brightness: Number.isFinite(r.brightness) ? Math.max(0, Math.min(1, r.brightness)) : 0,
        colorfulness: Number.isFinite(r.colorfulness) ? Math.max(0, Math.min(1, r.colorfulness)) : 0,
        sharpness: Number.isFinite(r.sharpness) ? Math.max(0, Math.min(1, r.sharpness)) : 0,
        faceScore: Number.isFinite(r.faceScore) ? Math.max(0, Math.min(1, r.faceScore)) : 0,
      }))
      .sort((a, b) => a.time - b.time);

    if (energyPoints.length === 0) {
      return {
        analyzed: false,
        sampleCount: frames.length,
        sourceCount: sourcesDecoded,
        energyPoints: [],
        reason: "no_frames",
      };
    }

    onProgress?.(1);
    return {
      analyzed: true,
      sampleCount: frames.length,
      sourceCount: sourcesDecoded,
      avgMotion: mean(energyPoints.map((p) => p.motion)),
      avgBrightness: mean(energyPoints.map((p) => p.brightness)),
      avgColorfulness: mean(energyPoints.map((p) => p.colorfulness ?? 0)),
      avgSharpness: mean(energyPoints.map((p) => p.sharpness ?? 0)),
      avgFaceScore: mean(energyPoints.map((p) => p.faceScore ?? 0)),
      energyPoints,
    };
  } catch (error) {
    if ((error as Error)?.name === "AbortError") throw error;
    return {
      analyzed: false,
      sampleCount: frames.length,
      sourceCount: sourcesDecoded,
      energyPoints: [],
      reason: "failed",
    };
  }
}

/** Human-readable, measured readout of the analysis (no generic filler). */
export function describeUnderstanding(
  understanding: DirectorUnderstanding | undefined,
  language: "ar" | "en"
): string | null {
  if (!understanding?.analyzed) return null;
  const pct = (value?: number) => `${Math.round((value ?? 0) * 100)}%`;
  if (language === "ar") {
    return `حلّلت ${understanding.sampleCount} إطارًا من ${understanding.sourceCount} مصدر: الحركة ${pct(understanding.avgMotion)}، السطوع ${pct(understanding.avgBrightness)}، الألوان ${pct(understanding.avgColorfulness)}.`;
  }
  return `Analysed ${understanding.sampleCount} frame(s) from ${understanding.sourceCount} source(s): motion ${pct(understanding.avgMotion)}, brightness ${pct(understanding.avgBrightness)}, colour ${pct(understanding.avgColorfulness)}.`;
}

export interface UnderstandingSuggestion {
  id: string;
  ar: string;
  en: string;
}

/**
 * Turn measured footage metrics into concrete, honest editing suggestions for
 * the pre-montage step. Every suggestion cites a measured value; nothing is
 * suggested when analysis did not run.
 */
export function suggestFromUnderstanding(
  understanding: DirectorUnderstanding | undefined
): UnderstandingSuggestion[] {
  if (!understanding?.analyzed) return [];
  const out: UnderstandingSuggestion[] = [];
  const motion = understanding.avgMotion;
  const brightness = understanding.avgBrightness;
  const colour = understanding.avgColorfulness;
  const face = understanding.avgFaceScore;

  if (typeof motion === "number") {
    if (motion >= 0.42) {
      out.push({
        id: "energetic-cut",
        ar: "الحركة عالية: القص على كل ضربة أو كل ضربتين يعطي إيقاعاً حماسياً.",
        en: "High motion: cutting on every beat or every second beat suits an energetic rhythm.",
      });
    } else if (motion <= 0.18) {
      out.push({
        id: "calm-cut",
        ar: "الحركة هادئة: لقطات أطول (كل 4 ضربات) وأسلوب سينمائي أنسب من القص السريع.",
        en: "Calm motion: longer shots (every 4th beat) and a cinematic style fit better than rapid cuts.",
      });
    }
  }
  if (typeof brightness === "number" && brightness <= 0.34) {
    out.push({
      id: "low-brightness",
      ar: "الإضاءة منخفضة: ارفع السطوع قليلاً قبل التصدير لوضوح المشاهد.",
      en: "Low brightness: raise brightness slightly before export for clearer shots.",
    });
  }
  if (typeof colour === "number" && colour >= 0.58) {
    out.push({
      id: "vivid-colour",
      ar: "الألوان غنية: حافظ على التشبع الحالي وتجنّب فلاتر باهتة.",
      en: "Vivid colour: keep the current saturation and avoid washed-out filters.",
    });
  }
  if (typeof face === "number" && face >= 0.18) {
    out.push({
      id: "faces-present",
      ar: "تظهر وجوه في الإطارات: اختر لقطات قريبة منها وثبّت النص بعيداً عن الوجه.",
      en: "Faces appear in the frames: prefer close shots of them and keep text off the face area.",
    });
  }
  const peak = understanding.energyPoints.reduce<AgentEnergyPoint | null>(
    (best, p) => (!best || p.motion > best.motion ? p : best),
    null
  );
  if (peak && peak.motion >= 0.25) {
    out.push({
      id: "hook-moment",
      ar: `أقوى لحظة حركة عند ${peak.time.toFixed(1)} ثانية: ابدأ بها أو اجعلها ذروة المونتاج.`,
      en: `Strongest motion moment at ${peak.time.toFixed(1)}s: open with it or use it as the montage peak.`,
    });
  }
  return out;
}
