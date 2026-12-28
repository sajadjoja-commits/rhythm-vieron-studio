/**
 * Local video understanding for the Vireon director.
 *
 * Before the director picks tools it samples bounded, aspect-ratio-preserving
 * frames from the real source videos (on-device <video> + canvas), delegates
 * visual scoring to the existing video-analysis worker, measures neural faces
 * with bundled MediaPipe assets when available, and summarises measured scenes.
 * Nothing here invents numbers: when a source cannot be decoded we return
 * `analyzed: false` with an honest reason, and when face models are unavailable
 * we report that instead of claiming skin-colour heuristics are faces.
 */

import type { Clip, MediaItem } from "@/context/MediaContext";
import { clipTimelineLen } from "@/core/media/timeline";
import { computeSampleDimensions } from "@/lib/frameSizing";
import { LOCAL_VISION_ASSETS, localVisionAssetAvailable } from "@/lib/localVisionAssets";
import { robustSeekVideo } from "@/lib/videoSeeking";
import { VideoAnalysisWorkerManager } from "@/lib/videoAnalysisWorkerManager";
import type { FrameBufferData } from "@/lib/workers/videoAnalysis.worker";
import {
  runOptionalLocalVision,
  type LocalVisionInferenceFrame,
  type OptionalVisionRunResult,
} from "@/services/ai/localVisionModel";
import type {
  AgentEnergyPoint,
  AgentFaceObservation,
  AgentSceneObservation,
  DirectorUnderstanding,
} from "./types";

const MAX_TOTAL_FRAMES = 64;
const MAX_FRAMES_PER_TARGET = 12;
const MAX_TARGETS = 8;
const EVEN_SAMPLE_MAX_STEP_SEC = 1.45;
const BURST_SPACING_SEC = 0.4;
const MAX_FACE_FRAMES = 8;
const FACE_MODEL_INIT_TIMEOUT_MS = 7000;
const SCENE_CUT_THRESHOLD = 0.42;

function abortError(): Error {
  const error = new Error("Analysis cancelled");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw abortError();
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function mean(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export { computeSampleDimensions };

/**
 * Distributes a bounded frame budget across sources: each source gets a small
 * baseline and longer sources receive the remaining frames up to the per-source
 * cap. Deterministic and always bounded by maxTotal.
 */
export function planTargetFrameBudget(
  lengths: number[],
  maxTotal: number = MAX_TOTAL_FRAMES,
  maxPerTarget: number = MAX_FRAMES_PER_TARGET
): number[] {
  if (lengths.length === 0) return [];
  const cap = Math.max(1, Math.floor(maxPerTarget));
  const totalCap = Math.max(0, Math.floor(maxTotal));
  const safeLengths = lengths.map((len) => (Number.isFinite(len) && len > 0 ? len : 1));
  // Dense enough to measure motion (~0.8s per sample), bounded per source.
  const budgets = safeLengths.map((len) => Math.min(cap, Math.max(1, Math.ceil(len / 0.8))));

  let used = budgets.reduce((a, b) => a + b, 0);
  while (used > totalCap) {
    let bestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < budgets.length; i++) {
      if (budgets[i] <= 1) continue;
      const score = safeLengths[i] / budgets[i];
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    budgets[bestIdx]--;
    used--;
  }
  // Pathological callers with more targets than the total budget: trim to zero
  // from the end, still bounded.
  for (let i = budgets.length - 1; i >= 0 && used > totalCap; i--) {
    if (budgets[i] > 0) {
      budgets[i]--;
      used--;
    }
  }
  return budgets;
}

/**
 * Builds sample times (in timeline-local seconds) for one source. Short clips
 * use even sampling; long clips use small bursts of nearby frames separated by
 * larger gaps so the worker can still measure real motion and scene cuts
 * instead of neutralising frames that are too far apart in time.
 */
export function planTargetSampleTimes(length: number, frameCount: number): number[] {
  const len = Number.isFinite(length) && length > 0 ? length : 0.2;
  const count = Math.max(1, Math.floor(frameCount));
  const safeEnd = Math.max(0, len - 0.02);

  if (count === 1) {
    return [Number(Math.min(safeEnd, len * 0.5).toFixed(3))];
  }

  const evenStep = len / count;
  if (evenStep <= EVEN_SAMPLE_MAX_STEP_SEC) {
    const times: number[] = [];
    for (let i = 0; i < count; i++) {
      const local = Math.max(0, Math.min(safeEnd, (i + 0.5) * evenStep));
      const rounded = Number(local.toFixed(3));
      if (times.length === 0 || rounded > times[times.length - 1]) times.push(rounded);
    }
    return times;
  }

  const burstSize = count >= 6 ? 3 : 2;
  const anchorCount = Math.max(1, Math.floor(count / burstSize));
  const halfSpan = ((burstSize - 1) * BURST_SPACING_SEC) / 2;
  const times: number[] = [];
  for (let a = 0; a < anchorCount; a++) {
    const center = ((a + 0.5) / anchorCount) * len;
    const safeCenter =
      len > halfSpan * 2 ? Math.max(halfSpan, Math.min(len - halfSpan, center)) : len / 2;
    for (let b = 0; b < burstSize; b++) {
      const offset = (b - (burstSize - 1) / 2) * BURST_SPACING_SEC;
      const local = Math.max(0, Math.min(safeEnd, safeCenter + offset));
      const rounded = Number(local.toFixed(3));
      if (times.length === 0 || rounded > times[times.length - 1]) times.push(rounded);
    }
  }
  return times;
}

/**
 * Converts per-frame measured points into contiguous scenes split at detected
 * cuts and aggregates measured quality. Works on the already clamped values;
 * it never creates metrics that were not measured.
 */
export function buildSceneAnalysis(
  points: AgentEnergyPoint[],
  cutThreshold: number = SCENE_CUT_THRESHOLD
): {
  scenes: AgentSceneObservation[];
  sceneCutTimes: number[];
  hookTime?: number;
  avgShakeScore?: number;
  frozenRatio?: number;
  blackRatio?: number;
  overexposedRatio?: number;
} {
  const sorted = [...points].sort((a, b) => a.time - b.time);
  if (sorted.length === 0) return { scenes: [], sceneCutTimes: [] };

  const diffs: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const d = sorted[i].time - sorted[i - 1].time;
    if (Number.isFinite(d) && d > 0) diffs.push(d);
  }
  diffs.sort((a, b) => a - b);
  const fallbackStep = diffs.length > 0 ? diffs[Math.floor(diffs.length / 2)] : 1;

  const groups: AgentEnergyPoint[][] = [[sorted[0]]];
  const sceneCutTimes: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const p = sorted[i];
    if ((p.sceneCutScore ?? 0) >= cutThreshold) {
      sceneCutTimes.push(p.time);
      groups.push([p]);
    } else {
      groups[groups.length - 1].push(p);
    }
  }

  const avg = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
  const scenes: AgentSceneObservation[] = groups.map((group, groupIdx) => {
    const start = group[0].time;
    const nextStart = groupIdx + 1 < groups.length ? groups[groupIdx + 1][0].time : undefined;
    const end = nextStart ?? group[group.length - 1].time + Math.max(0.05, fallbackStep);
    const count = group.length;
    const avgMotion = avg(group.map((p) => clamp01(p.motion)));
    const avgBrightness = avg(group.map((p) => clamp01(p.brightness)));
    const avgSharpness = avg(group.map((p) => clamp01(p.sharpness ?? 0)));
    const avgColorfulness = avg(group.map((p) => clamp01(p.colorfulness ?? 0)));
    const avgShakeScore = avg(group.map((p) => clamp01(p.shakeScore ?? 0)));
    const frozenRatio = group.filter((p) => p.frozen).length / count;
    const blackRatio = group.filter((p) => p.blackFrame).length / count;
    const overexposedRatio = group.filter((p) => p.overexposed).length / count;
    const faceFrameCount = group.filter((p) => (p.faceScore ?? 0) > 0).length;
    const faceAvg = avg(group.map((p) => clamp01(p.faceScore ?? 0)));
    const qualityScore = clamp01(
      avgSharpness * 0.35 +
        avgMotion * 0.2 +
        (1 - avgShakeScore) * 0.15 +
        avgColorfulness * 0.1 +
        faceAvg * 0.2 -
        frozenRatio * 0.35 -
        blackRatio * 0.5 -
        overexposedRatio * 0.4
    );
    return {
      start: Number(start.toFixed(3)),
      end: Number(Math.max(start, end).toFixed(3)),
      sampleCount: count,
      avgMotion: Number(avgMotion.toFixed(4)),
      avgBrightness: Number(avgBrightness.toFixed(4)),
      avgSharpness: Number(avgSharpness.toFixed(4)),
      avgColorfulness: Number(avgColorfulness.toFixed(4)),
      avgShakeScore: Number(avgShakeScore.toFixed(4)),
      frozenRatio: Number(frozenRatio.toFixed(4)),
      blackRatio: Number(blackRatio.toFixed(4)),
      overexposedRatio: Number(overexposedRatio.toFixed(4)),
      faceFrameCount,
      qualityScore: Number(qualityScore.toFixed(4)),
    };
  });

  let bestPoint: AgentEnergyPoint | null = null;
  let bestScore = 0;
  for (const p of sorted) {
    if (p.blackFrame || p.frozen) continue;
    const score =
      clamp01(p.motion) * 0.45 +
      clamp01(p.sharpness ?? 0) * 0.3 +
      clamp01(p.faceScore ?? 0) * 0.25 +
      clamp01(p.colorfulness ?? 0) * 0.1 -
      clamp01(p.shakeScore ?? 0) * 0.3;
    if (score > bestScore) {
      bestScore = score;
      bestPoint = p;
    }
  }

  return {
    scenes,
    sceneCutTimes,
    hookTime: bestPoint && bestScore >= 0.05 ? Number(bestPoint.time.toFixed(3)) : undefined,
    avgShakeScore: mean(sorted.map((p) => clamp01(p.shakeScore ?? 0))),
    frozenRatio: sorted.filter((p) => p.frozen).length / sorted.length,
    blackRatio: sorted.filter((p) => p.blackFrame).length / sorted.length,
    overexposedRatio: sorted.filter((p) => p.overexposed).length / sorted.length,
  };
}

interface DirectorFaceDetector {
  detect: (canvas: HTMLCanvasElement) => AgentFaceObservation[];
  close: () => void;
}

async function createLocalFaceDetector(signal?: AbortSignal): Promise<DirectorFaceDetector | null> {
  try {
    const wasmProbe = `${LOCAL_VISION_ASSETS.wasm.replace(/\/+$/, "")}/vision_wasm_internal.wasm`;
    const [wasmOk, faceOk] = await Promise.all([
      localVisionAssetAvailable(wasmProbe),
      localVisionAssetAvailable(LOCAL_VISION_ASSETS.face),
    ]);
    if (!wasmOk || !faceOk || signal?.aborted) return null;

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const initPromise = (async (): Promise<DirectorFaceDetector | null> => {
      try {
        const { FilesetResolver, FaceDetector } = await import("@mediapipe/tasks-vision");
        const vision = await FilesetResolver.forVisionTasks(LOCAL_VISION_ASSETS.wasm);
        const delegates: Array<"CPU" | "GPU"> = ["CPU", "GPU"];
        for (const delegate of delegates) {
          try {
            const detector = await FaceDetector.createFromOptions(vision, {
              baseOptions: { modelAssetPath: LOCAL_VISION_ASSETS.face, delegate },
              runningMode: "IMAGE",
              minDetectionConfidence: 0.4,
            });
            return {
              detect: (canvas: HTMLCanvasElement) => {
                const result = detector.detect(canvas);
                const w = canvas.width || 1;
                const h = canvas.height || 1;
                const faces: AgentFaceObservation[] = [];
                for (const det of result?.detections || []) {
                  const box = det.boundingBox;
                  if (!box || box.width <= 0 || box.height <= 0) continue;
                  const score = det.categories?.[0]?.score;
                  faces.push({
                    time: 0,
                    x: clamp01(box.originX / w),
                    y: clamp01(box.originY / h),
                    width: clamp01(box.width / w),
                    height: clamp01(box.height / h),
                    confidence: Number.isFinite(score) ? clamp01(score as number) : 0,
                  });
                }
                return faces;
              },
              close: () => {
                try {
                  detector.close?.();
                } catch {
                  // ignore close failure
                }
              },
            };
          } catch {
            // try next delegate
          }
        }
      } catch {
        return null;
      }
      return null;
    })();

    const timeoutPromise = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        settled = true;
        resolve(null);
      }, FACE_MODEL_INIT_TIMEOUT_MS);
    });
    const result = await Promise.race([
      initPromise.then((detector) => {
        if (settled) {
          detector?.close();
          return null;
        }
        return detector;
      }),
      timeoutPromise,
    ]);
    if (timer) clearTimeout(timer);
    return result;
  } catch {
    return null;
  }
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
 * Analyse the real footage for the director. Bounded to 64 samples across at
 * most 8 source clips, aspect-ratio preserving and memory capped so phones
 * never run out of memory.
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
  let ctx: CanvasRenderingContext2D | null = null;
  const frames: FrameBufferData[] = [];
  const segments: Array<{ in: number; out: number }> = [];
  const faces: AgentFaceObservation[] = [];
  const faceFrameConfidences: number[] = [];
  const faceConfidenceByTime = new Map<number, number>();
  let faceDetectionAttempted = false;
  let faceDetectionRan = false;
  let faceDetectorUnavailable = false;
  let faceDetector: DirectorFaceDetector | null = null;
  let disposed = false;

  let timelineBase = 0;
  let sourcesDecoded = 0;
  let lastReason: DirectorUnderstanding["reason"] = "failed";
  let faceDetectorResolved = false;

  const targetLengths = targets.map((target) => {
    const speed = target.clip.speed && target.clip.speed > 0 ? target.clip.speed : 1;
    return Math.max(0.2, clipTimelineLen(target.clip) || (target.clip.out - target.clip.in) / speed);
  });
  const budgets = planTargetFrameBudget(targetLengths);
  const totalPlannedFrames = Math.max(1, budgets.reduce((a, b) => a + b, 0));
  const faceStride = Math.max(1, Math.ceil(totalPlannedFrames / MAX_FACE_FRAMES));
  let faceCallCount = 0;

  const faceDetectorPromise = createLocalFaceDetector(signal)
    .then((detector) => {
      if (disposed) {
        detector?.close();
        return null;
      }
      return detector;
    })
    .catch(() => null);

  try {
    for (let targetIdx = 0; targetIdx < targets.length; targetIdx++) {
      throwIfAborted(signal);
      const target = targets[targetIdx];
      const speed = target.clip.speed && target.clip.speed > 0 ? target.clip.speed : 1;
      const len = targetLengths[targetIdx];
      const targetFrameBudget = budgets[targetIdx] ?? 0;
      const sampleTimes = planTargetSampleTimes(len, targetFrameBudget);
      if (sampleTimes.length === 0) continue;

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
        for (let i = 0; i < sampleTimes.length; i++) {
          throwIfAborted(signal);
          const localTime = sampleTimes[i];
          const sourceTime = target.clip.in + localTime * speed;
          const ready = await robustSeekVideo(video, sourceTime, {
            timeoutMs: 1500,
            signal,
            fps: 30,
          });
          if (signal?.aborted) throw abortError();
          if (!ready || video.videoWidth <= 0 || video.videoHeight <= 0) continue;

          const dims = computeSampleDimensions(video.videoWidth, video.videoHeight);
          if (canvas.width !== dims.width || canvas.height !== dims.height) {
            canvas.width = dims.width;
            canvas.height = dims.height;
          }
          ctx = ctx || canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) return { analyzed: false, sampleCount: 0, sourceCount: 0, energyPoints: [], reason: "no_frames" };
          ctx.drawImage(video, 0, 0, dims.width, dims.height);

          // Neural face detection runs on a bounded, evenly-spread subset of
          // sampled frames using bundled MediaPipe assets only.
          const globalDecodedIndex = frames.length;
          if (
            !faceDetectorUnavailable &&
            globalDecodedIndex % faceStride === 0 &&
            faceCallCount < MAX_FACE_FRAMES
          ) {
            faceCallCount++;
            faceDetectionAttempted = true;
            if (!faceDetectorResolved) {
              faceDetector = await faceDetectorPromise;
              faceDetectorResolved = true;
              if (disposed) faceDetector = null;
              if (!faceDetector) faceDetectorUnavailable = true;
            }
            throwIfAborted(signal);
            if (faceDetector) {
              try {
                const frameTime = Number((timelineBase + localTime).toFixed(3));
                const detected = faceDetector.detect(canvas);
                faceDetectionRan = true;
                let maxConfidence = 0;
                for (const face of detected) {
                  const observation = { ...face, time: frameTime };
                  faces.push(observation);
                  if (observation.confidence > maxConfidence) maxConfidence = observation.confidence;
                }
                faceFrameConfidences.push(maxConfidence);
                faceConfidenceByTime.set(frameTime, maxConfidence);
              } catch {
                // Fail this face pass honestly; keep the visual analysis.
                faceDetector?.close();
                faceDetector = null;
                faceDetectorUnavailable = true;
              }
            }
          }

          const data = ctx.getImageData(0, 0, dims.width, dims.height).data;
          const time = Number((timelineBase + localTime).toFixed(3));
          frames.push({
            time,
            width: dims.width,
            height: dims.height,
            buffer: data.slice().buffer as ArrayBuffer,
            sourceIndex: targetIdx,
          });
          segments.push({ in: time - 0.001, out: time + 0.001 });
          decodedForTarget++;
          onProgress?.(Math.min(0.99, frames.length / totalPlannedFrames));
        }

        if (decodedForTarget > 0) {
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

    // Optional Stage 3 local vision model: only runs when the user explicitly
    // consented and the verified model is stored locally. Bounded to at most
    // four sampled frames; any failure keeps the measured analysis intact and
    // reports the model status honestly (no fabricated labels, no cloud call).
    let visionRun: OptionalVisionRunResult | null = null;
    try {
      const visionFrameCount = Math.min(4, frames.length);
      const visionSamples: LocalVisionInferenceFrame[] = [];
      for (let i = 0; i < visionFrameCount; i++) {
        const idx =
          visionFrameCount === 1
            ? Math.floor(frames.length / 2)
            : Math.round((i * (frames.length - 1)) / (visionFrameCount - 1));
        const frame = frames[Math.max(0, Math.min(frames.length - 1, idx))];
        if (!frame) continue;
        visionSamples.push({
          time: frame.time,
          width: frame.width,
          height: frame.height,
          buffer: new Uint8Array(frame.buffer).slice().buffer as ArrayBuffer,
        });
      }
      if (visionSamples.length > 0) {
        visionRun = await runOptionalLocalVision(visionSamples, signal);
      }
    } catch {
      visionRun = {
        status: "unavailable",
        labels: [],
        reason: "vision_model_failed",
        frameCount: 0,
      };
    }

    const faceTimes = Array.from(faceConfidenceByTime.keys());
    const faceScoreForTime = (time: number): number | undefined => {
      let bestKey: number | null = null;
      let bestDist = Infinity;
      for (const key of faceTimes) {
        const dist = Math.abs(key - time);
        if (dist < bestDist) {
          bestDist = dist;
          bestKey = key;
        }
      }
      if (bestKey !== null && bestDist <= 0.02) return faceConfidenceByTime.get(bestKey) ?? 0;
      return undefined;
    };

    const energyPoints: AgentEnergyPoint[] = results
      .map((r) => {
        const time = Number(((r.in + r.out) / 2).toFixed(3));
        const faceScore = faceScoreForTime(time);
        return {
          time,
          motion: Number.isFinite(r.motion) ? clamp01(r.motion) : 0,
          brightness: Number.isFinite(r.brightness) ? clamp01(r.brightness) : 0,
          colorfulness: Number.isFinite(r.colorfulness) ? clamp01(r.colorfulness) : 0,
          sharpness: Number.isFinite(r.sharpness) ? clamp01(r.sharpness) : 0,
          ...(faceScore !== undefined ? { faceScore } : {}),
          sceneCutScore: Number.isFinite(r.sceneCutScore) ? clamp01(r.sceneCutScore) : 0,
          shakeScore: Number.isFinite(r.shakeScore) ? clamp01(r.shakeScore) : 0,
          frozen: (r.frozenRatio ?? 0) > 0.5,
          blackFrame: (r.blackRatio ?? 0) > 0.5,
          overexposed: (r.overexposedRatio ?? 0) > 0.5,
        };
      })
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

    const sceneAnalysis = buildSceneAnalysis(energyPoints);
    const faceDetectionStatus: DirectorUnderstanding["faceDetectionStatus"] = faceDetectionRan
      ? "neural"
      : faceDetectionAttempted
        ? "unavailable"
        : "not_run";

    onProgress?.(1);
    return {
      analyzed: true,
      sampleCount: frames.length,
      sourceCount: sourcesDecoded,
      avgMotion: mean(energyPoints.map((p) => p.motion)),
      avgBrightness: mean(energyPoints.map((p) => p.brightness)),
      avgColorfulness: mean(energyPoints.map((p) => p.colorfulness ?? 0)),
      avgSharpness: mean(energyPoints.map((p) => p.sharpness ?? 0)),
      ...(faceDetectionRan
        ? { avgFaceScore: mean(faceFrameConfidences) ?? 0 }
        : {}),
      energyPoints,
      scenes: sceneAnalysis.scenes,
      sceneCount: sceneAnalysis.scenes.length,
      sceneCutTimes: sceneAnalysis.sceneCutTimes,
      avgShakeScore: sceneAnalysis.avgShakeScore,
      frozenRatio: sceneAnalysis.frozenRatio,
      blackRatio: sceneAnalysis.blackRatio,
      overexposedRatio: sceneAnalysis.overexposedRatio,
      hookTime: sceneAnalysis.hookTime,
      faces,
      faceDetectionStatus,
      visionModelStatus: visionRun?.status ?? "not_run",
      ...(visionRun?.status === "neural"
        ? { visionLabels: visionRun.labels, visionModelId: visionRun.modelId }
        : {}),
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
  } finally {
    disposed = true;
    faceDetector?.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Human-readable, measured readout of the analysis (no generic filler). */
export function describeUnderstanding(
  understanding: DirectorUnderstanding | undefined,
  language: "ar" | "en"
): string | null {
  if (!understanding?.analyzed) return null;
  const pct = (value?: number) => `${Math.round((value ?? 0) * 100)}%`;
  const sceneCount = understanding.sceneCount ?? understanding.scenes?.length ?? 0;
  const cuts = understanding.sceneCutTimes?.length ?? 0;
  const shakeSuffixAr =
    typeof understanding.avgShakeScore === "number"
      ? `، الاهتزاز ${pct(understanding.avgShakeScore)}`
      : "";
  const shakeSuffixEn =
    typeof understanding.avgShakeScore === "number"
      ? `, shake ${pct(understanding.avgShakeScore)}`
      : "";
  const sceneSuffixAr = sceneCount > 1 ? ` المشاهد: ${sceneCount}${cuts > 0 ? ` (${cuts} قطع)` : ""}.` : "";
  const sceneSuffixEn = sceneCount > 1 ? ` Scenes: ${sceneCount}${cuts > 0 ? ` (${cuts} cut${cuts > 1 ? "s" : ""})` : ""}.` : "";
  if (language === "ar") {
    return `حلّلت ${understanding.sampleCount} إطارًا من ${understanding.sourceCount} مصدر: الحركة ${pct(understanding.avgMotion)}، السطوع ${pct(understanding.avgBrightness)}، الألوان ${pct(understanding.avgColorfulness)}${shakeSuffixAr}.${sceneSuffixAr}`;
  }
  return `Analysed ${understanding.sampleCount} frame(s) from ${understanding.sourceCount} source(s): motion ${pct(understanding.avgMotion)}, brightness ${pct(understanding.avgBrightness)}, colour ${pct(understanding.avgColorfulness)}${shakeSuffixEn}.${sceneSuffixEn}`;
}

/** Honest, user-visible face-detection readout — never claims neural results when unavailable. */
export function describeFaceStatus(
  understanding: DirectorUnderstanding | undefined,
  language: "ar" | "en"
): string | null {
  if (!understanding?.analyzed) return null;
  const faces = understanding.faces ?? [];
  const faceFrames = new Set(faces.map((f) => f.time)).size;
  if (understanding.faceDetectionStatus === "neural") {
    if (language === "ar") {
      return faces.length > 0
        ? `كشف الوجوه على الجهاز (MediaPipe): ${faces.length} وجهًا في ${faceFrames} إطارًا مفحوصًا.`
        : "كشف الوجوه على الجهاز (MediaPipe): لم تُكتشف وجوه في الإطارات المفحوصة.";
    }
    return faces.length > 0
      ? `On-device face detection (MediaPipe): ${faces.length} face(s) across ${faceFrames} sampled frame(s).`
      : "On-device face detection (MediaPipe): no faces found in the sampled frames.";
  }
  if (understanding.faceDetectionStatus === "unavailable") {
    return language === "ar"
      ? "كشف الوجوه غير متاح على هذا الجهاز — لم تُستخدم تقديرات لون البشرة كوجوه."
      : "Face detection is unavailable on this device — skin-tone estimates were not treated as faces.";
  }
  return language === "ar"
    ? "لم يُشغَّل كشف الوجوه على هذه اللقطات."
    : "Face detection did not run for this footage.";
}

/** Honest, user-visible readout for the optional Stage 3 local vision model. */
export function describeVisionModelStatus(
  understanding: DirectorUnderstanding | undefined,
  language: "ar" | "en"
): string | null {
  if (!understanding?.analyzed) return null;
  if (understanding.visionModelStatus === "neural") {
    const labels = (understanding.visionLabels ?? []).slice(0, 3);
    if (labels.length === 0) {
      return language === "ar"
        ? "نموذج الرؤية المحلي (اختياري): عمل على الإطارات لكنه لم يُرجع تسميات واثقة."
        : "Optional local vision model: ran on the sampled frames but returned no confident labels.";
    }
    const list = labels
      .map((entry) => `${entry.label} (${Math.round(entry.confidence * 100)}%)`)
      .join(", ");
    return language === "ar"
      ? `نموذج الرؤية المحلي (اختياري): ${list}.`
      : `Optional local vision model: ${list}.`;
  }
  if (understanding.visionModelStatus === "unavailable") {
    return language === "ar"
      ? "نموذج الرؤية المحلي الاختياري غير متاح الآن — لم تُستخدم تسميات مُختلقة."
      : "The optional local vision model is unavailable right now — no labels were invented.";
  }
  return null;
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
  const pct = (value?: number) => `${Math.round((value ?? 0) * 100)}%`;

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
  if (typeof understanding.avgShakeScore === "number" && understanding.avgShakeScore >= 0.35) {
    out.push({
      id: "shaky-footage",
      ar: `الاهتزاز مرتفع (${pct(understanding.avgShakeScore)}): فضّل اللقطات الثابتة أو قصّ الأجزاء المهتزة قبل التصدير.`,
      en: `Shake is high (${pct(understanding.avgShakeScore)}): prefer steady shots or cut shaky stretches before export.`,
    });
  }
  if (typeof understanding.frozenRatio === "number" && understanding.frozenRatio >= 0.2) {
    out.push({
      id: "frozen-frames",
      ar: `توجد إطارات شبه مكررة (${pct(understanding.frozenRatio)}): احذف الأجزاء الساكنة أو قصّرها للحفاظ على الإيقاع.`,
      en: `Near-duplicate frames found (${pct(understanding.frozenRatio)}): trim or remove static stretches to keep the pace.`,
    });
  }
  if (typeof understanding.blackRatio === "number" && understanding.blackRatio >= 0.15) {
    out.push({
      id: "black-frames",
      ar: `توجد إطارات سوداء (${pct(understanding.blackRatio)}): استبعدها من المونتاج أو ابدأ بعدها.`,
      en: `Black frames found (${pct(understanding.blackRatio)}): exclude them from the montage or start after them.`,
    });
  }
  if (typeof understanding.overexposedRatio === "number" && understanding.overexposedRatio >= 0.15) {
    out.push({
      id: "overexposed-frames",
      ar: `توجد إطارات محروقة الإضاءة (${pct(understanding.overexposedRatio)}): اخفض السطوع أو تجنّبها.`,
      en: `Blown-out frames found (${pct(understanding.overexposedRatio)}): lower brightness or avoid them.`,
    });
  }
  const cuts = understanding.sceneCutTimes?.length ?? 0;
  if ((understanding.sceneCount ?? 0) > 1 && cuts > 0) {
    out.push({
      id: "scene-cuts",
      ar: `اكتُشفت ${cuts} نقاط قطع بين ${understanding.sceneCount} مشاهد: وزّع القصاصات على المشاهد لتفادي قطع منتصف اللقطة.`,
      en: `${cuts} scene cut(s) across ${understanding.sceneCount} scenes: place cuts at scene boundaries to avoid cutting mid-shot.`,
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
