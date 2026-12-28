// Web Worker for Non-blocking Frame Quality Analysis, Sharpness, Exposure & Multi-Signal Rhythm Sync
import { pickNearestFrameIndex } from "../frameMatching";

export interface FrameBufferData {
  time: number;
  width: number;
  height: number;
  buffer: ArrayBuffer;
  /** Optional source identifier; consecutive frames with different sources are never compared. */
  sourceIndex?: number;
}

export interface WorkerFrameAnalysis {
  time: number;
  brightness: number;
  contrast: number;
  sharpness: number;
  blurPenalty: number;
  exposurePenalty: number;
  colorfulness: number;
  /** Legacy skin-tone heuristic kept for compatibility; not a neural face detection result. */
  skinRatio: number;
  skinCenter: { x: number; y: number } | null;
  /** Legacy skin-tone heuristic kept for compatibility; do not present as a neural detection. */
  faceScore: number;
  handScore: number;
  isTransition: boolean;
  /** Continuous histogram-change score in 0..1 for the transition from the previous sampled frame. */
  sceneCutScore: number;
  /** Global motion jitter estimated from consecutive small frame shifts (0..1). */
  shakeScore: number;
  /** True when the current frame is virtually identical to the previous sampled frame. */
  isFrozen: boolean;
  isBlackFrame: boolean;
  isOverexposed: boolean;
}

export interface WorkerSegmentResult {
  in: number;
  out: number;
  motion: number;
  sharpness: number;
  blurPenalty: number;
  exposureQuality: number;
  actionIntensity: number;
  temporalStability: number;
  /** Legacy skin-tone heuristic; neural face detection is supplied separately by visionAnalyzer. */
  faceScore: number;
  handScore: number;
  handVelocityScore: number;
  brightness: number;
  colorfulness: number;
  containsTransition: boolean;
  overallQuality: number;
  /** Strongest histogram-change score among the segment's sampled frames (0..1). */
  sceneCutScore: number;
  /** Average global jitter among the segment's sampled frames (0..1). */
  shakeScore: number;
  /** Share of sampled frames that are near-duplicates of the preceding frame (0..1). */
  frozenRatio: number;
  /** Share of sampled frames that are effectively black (0..1). */
  blackRatio: number;
  /** Share of sampled frames that are blown-out / washed out (0..1). */
  overexposedRatio: number;
}

const MAX_CONSECUTIVE_FRAME_DELTA_SEC = 1.5;
const SHAKE_MAX_DELTA_SEC = 0.75;
const SCENE_CUT_HISTOGRAM_THRESHOLD = 0.42;
const FROZEN_MOTION_THRESHOLD = 0.012;
const SHIFT_SEARCH_MAX = 3;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function sameSource(a: FrameBufferData, b: FrameBufferData): boolean {
  return a.sourceIndex === undefined || b.sourceIndex === undefined || a.sourceIndex === b.sourceIndex;
}

/**
 * Estimates a coarse global translation between two consecutive luminance
 * frames by searching small integer shifts on a downsampled grid. Returns the
 * best shift only when it explains the change better than no shift; otherwise
 * the scene is treated as static. This is a measured proxy, not a full optical
 * flow or camera-stabilisation estimate.
 */
export function estimateGlobalShift(
  prevLum: Float32Array,
  currLum: Float32Array,
  width: number,
  height: number
): { dx: number; dy: number; confidence: number } {
  const gw = Math.max(4, Math.min(32, width));
  const gh = Math.max(4, Math.min(18, height));
  const prev = new Float32Array(gw * gh);
  const curr = new Float32Array(gw * gh);

  for (let gy = 0; gy < gh; gy++) {
    const y0 = Math.min(height - 1, Math.floor((gy * height) / gh));
    const y1 = Math.max(y0 + 1, Math.min(height, Math.floor(((gy + 1) * height) / gh)));
    for (let gx = 0; gx < gw; gx++) {
      const x0 = Math.min(width - 1, Math.floor((gx * width) / gw));
      const x1 = Math.max(x0 + 1, Math.min(width, Math.floor(((gx + 1) * width) / gw)));
      let prevSum = 0;
      let currSum = 0;
      let count = 0;
      for (let y = y0; y < y1; y++) {
        const row = y * width;
        for (let x = x0; x < x1; x++) {
          prevSum += prevLum[row + x];
          currSum += currLum[row + x];
          count++;
        }
      }
      const idx = gy * gw + gx;
      prev[idx] = count ? prevSum / count : 0;
      curr[idx] = count ? currSum / count : 0;
    }
  }

  const shiftLimit = Math.max(1, Math.min(SHIFT_SEARCH_MAX, Math.floor(Math.min(gw, gh) / 6)));

  const sadForShift = (dx: number, dy: number): number => {
    let sum = 0;
    let count = 0;
    const xStart = Math.max(0, -dx);
    const xEnd = Math.min(gw, gw - dx);
    const yStart = Math.max(0, -dy);
    const yEnd = Math.min(gh, gh - dy);
    for (let y = yStart; y < yEnd; y++) {
      const currRow = y * gw;
      const prevRow = (y + dy) * gw;
      for (let x = xStart; x < xEnd; x++) {
        sum += Math.abs(curr[currRow + x] - prev[prevRow + x + dx]);
        count++;
      }
    }
    return count > 0 ? sum / count : Number.POSITIVE_INFINITY;
  };

  const zeroSad = sadForShift(0, 0);
  if (!Number.isFinite(zeroSad) || zeroSad < 0.002) {
    return { dx: 0, dy: 0, confidence: 0 };
  }

  let bestSad = zeroSad;
  let bestDx = 0;
  let bestDy = 0;
  for (let dy = -shiftLimit; dy <= shiftLimit; dy++) {
    for (let dx = -shiftLimit; dx <= shiftLimit; dx++) {
      if (dx === 0 && dy === 0) continue;
      const sad = sadForShift(dx, dy);
      if (sad < bestSad) {
        bestSad = sad;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  // Only accept a non-zero shift when it explains a meaningful part of the change.
  if (bestSad > zeroSad * 0.88) {
    return { dx: 0, dy: 0, confidence: 0 };
  }
  return {
    dx: bestDx,
    dy: bestDy,
    confidence: clamp01((zeroSad - bestSad) / Math.max(zeroSad, 0.0001)),
  };
}

export function analyzeFramesInWorker(
  frames: FrameBufferData[],
  segments: Array<{ in: number; out: number }>
): WorkerSegmentResult[] {
  const analyzedFrames: WorkerFrameAnalysis[] = [];
  const pixelArrays: Uint8ClampedArray[] = [];
  const frameLuminances: Float32Array[] = [];
  const frameHistograms: Float32Array[] = [];
  let lastShift: { dx: number; dy: number } | null = null;
  let lastShiftFrame = -1;

  // 1. Analyze individual frames (Sharpness, Exposure, Histograms, Skin, Scene cuts, Jitter)
  for (let fIdx = 0; fIdx < frames.length; fIdx++) {
    const f = frames[fIdx];
    const data = new Uint8ClampedArray(f.buffer);
    pixelArrays.push(data);

    const w = f.width;
    const h = f.height;
    const lum = new Float32Array(w * h);
    frameLuminances.push(lum);

    let brightnessSum = 0;
    let colorSum = 0;
    let skinPixels = 0;
    let skinXSum = 0;
    let skinYSum = 0;

    // 16-bin luminance histogram for transition detection
    const hist = new Float32Array(16);

    for (let p = 0, pix = 0; p < data.length; p += 4, pix++) {
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];

      // Perceived luminance
      const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      lum[pix] = l;
      brightnessSum += l;

      // Histogram binning
      const bin = Math.min(15, Math.floor(l * 16));
      hist[bin]++;

      // Saturation / colorfulness
      colorSum += (Math.max(r, g, b) - Math.min(r, g, b)) / 255;

      // Fast skin tone detection
      if (r > 60 && g > 35 && b > 20 && r > g && r > b && Math.abs(r - g) > 15) {
        skinPixels++;
        const x = (pix % w) / w;
        const y = Math.floor(pix / w) / h;
        skinXSum += x;
        skinYSum += y;
      }
    }

    const totalPixels = w * h || 1;
    // Normalize histogram
    for (let b = 0; b < 16; b++) {
      hist[b] /= totalPixels;
    }
    frameHistograms.push(hist);

    const brightness = brightnessSum / totalPixels;
    const colorfulness = colorSum / totalPixels;

    // Compute contrast (standard deviation of luminance)
    let lumDiffSqSum = 0;
    for (let pix = 0; pix < totalPixels; pix++) {
      const d = lum[pix] - brightness;
      lumDiffSqSum += d * d;
    }
    const contrast = Math.sqrt(lumDiffSqSum / totalPixels);

    // Compute Sharpness via 2D Discrete Laplacian Variance
    let lapSum = 0;
    let lapSqSum = 0;
    let lapCount = 0;

    for (let y = 1; y < h - 1; y += 2) {
      const row = y * w;
      for (let x = 1; x < w - 1; x += 2) {
        const center = lum[row + x];
        const up = lum[(y - 1) * w + x];
        const down = lum[(y + 1) * w + x];
        const left = lum[row + x - 1];
        const right = lum[row + x + 1];

        const lap = 4 * center - up - down - left - right;
        lapSum += lap;
        lapSqSum += lap * lap;
        lapCount++;
      }
    }

    const lapMean = lapSum / (lapCount || 1);
    const lapVariance = Math.max(0, (lapSqSum / (lapCount || 1)) - (lapMean * lapMean));
    // Normalized sharpness: 0 (blurry) to 1 (sharp edge detail)
    const sharpness = Math.min(1, lapVariance * 45);

    // Penalties:
    // Blurry frames get strong penalty
    const blurPenalty = sharpness < 0.08 ? Math.max(0.05, sharpness / 0.08) : 1.0;

    // Dark or blown-out frames get heavy penalty
    let exposurePenalty = 1.0;
    if (brightness < 0.08) {
      exposurePenalty = Math.max(0.01, brightness / 0.08); // pitch dark
    } else if (brightness > 0.90 && contrast < 0.1) {
      exposurePenalty = Math.max(0.05, (1 - brightness) / 0.1); // washed out
    }

    const skinRatio = skinPixels / totalPixels;
    const skinCenter = skinRatio > 0.03
      ? { x: skinXSum / (skinPixels || 1), y: skinYSum / (skinPixels || 1) }
      : null;

    const faceScore = skinRatio > 0.14 ? Math.min(1, skinRatio * 3.8) : (skinRatio > 0.06 ? skinRatio * 2.2 : 0);
    const handScore = skinRatio > 0.025 && skinRatio <= 0.20 ? Math.min(1, skinRatio * 4.2) : 0;

    // Compare with the previous frame only when it is adjacent in time and from
    // the same source. Otherwise the relation is unknown and stays neutral.
    let isTransition = false;
    let sceneCutScore = 0;
    let shakeScore = 0;
    let isFrozen = false;
    let rawLumDiff = 0;
    let shiftConfidence = 0;
    let shiftDx = 0;
    let shiftDy = 0;
    let shiftMagnitude = 0;
    if (fIdx > 0) {
      const prevFrame = frames[fIdx - 1];
      const dt = Math.abs(f.time - prevFrame.time);
      const comparable = dt <= MAX_CONSECUTIVE_FRAME_DELTA_SEC && sameSource(prevFrame, f);
      if (comparable) {
        const prevHist = frameHistograms[fIdx - 1];
        let histDiff = 0;
        for (let b = 0; b < 16; b++) {
          histDiff += Math.abs(hist[b] - prevHist[b]);
        }
        sceneCutScore = clamp01(histDiff);
        if (histDiff > 0.42) {
          isTransition = true;
        }

        const prevLum = frameLuminances[fIdx - 1];
        if (prevLum.length === lum.length && prevLum.length > 0) {
          let lumDiffSum = 0;
          for (let p = 0; p < lum.length; p++) {
            lumDiffSum += Math.abs(lum[p] - prevLum[p]);
          }
          rawLumDiff = lumDiffSum / lum.length;

          if (dt <= SHAKE_MAX_DELTA_SEC && prevFrame.width === w && prevFrame.height === h) {
            const shift = estimateGlobalShift(prevLum, lum, w, h);
            shiftConfidence = shift.confidence;
            shiftDx = shift.dx;
            shiftDy = shift.dy;
            shiftMagnitude = Math.hypot(shift.dx, shift.dy);
            // Unmodelled change (no translation explains it) plus direction
            // reversals between adjacent accepted shifts are jitter.
            const unmodelled = clamp01(rawLumDiff * 4.5 * (1 - shift.confidence));
            let reversal = 0;
            if (
              lastShift &&
              lastShiftFrame === fIdx - 1 &&
              shiftMagnitude > 0 &&
              (shift.dx * lastShift.dx + shift.dy * lastShift.dy) < 0
            ) {
              const prevMag = Math.hypot(lastShift.dx, lastShift.dy);
              reversal = clamp01(Math.min(1, Math.min(shiftMagnitude, prevMag) / SHIFT_SEARCH_MAX)) * 0.55;
            }
            shakeScore = clamp01(unmodelled + reversal);
            if (shift.confidence >= 0.25 && shiftMagnitude > 0) {
              lastShift = { dx: shift.dx, dy: shift.dy };
              lastShiftFrame = fIdx;
            } else {
              lastShift = null;
            }
          }
        }

        // A frame that barely differs from the previous comparable frame is frozen.
        isFrozen = rawLumDiff < 0.004 && shiftConfidence < 0.05;
      }
    }

    const isBlackFrame = brightness < 0.06 && contrast < 0.06;
    const isOverexposed = brightness > 0.90 && contrast < 0.10;

    analyzedFrames.push({
      time: f.time,
      brightness,
      contrast,
      sharpness,
      blurPenalty,
      exposurePenalty,
      colorfulness,
      skinRatio,
      skinCenter,
      faceScore,
      handScore,
      isTransition,
      sceneCutScore,
      shakeScore,
      isFrozen,
      isBlackFrame,
      isOverexposed,
    });
  }

  // 2. Compute motion deltas (only when consecutive frames are <= 1.5s apart; otherwise neutral 0.5)
  const motionScores: number[] = [];
  for (let i = 0; i < pixelArrays.length; i++) {
    if (i === 0 || pixelArrays.length < 2) {
      motionScores.push(0.5);
      continue;
    }
    const dt = Math.abs(frames[i].time - frames[i - 1].time);
    if (dt > MAX_CONSECUTIVE_FRAME_DELTA_SEC || !sameSource(frames[i], frames[i - 1])) {
      motionScores.push(0.5);
      continue;
    }
    const prev = pixelArrays[i - 1];
    const curr = pixelArrays[i];
    let diffSum = 0;
    const minLen = Math.min(prev.length, curr.length);
    const motionStep = 16;
    for (let p = 0; p < minLen; p += motionStep) {
      diffSum += Math.abs(curr[p] - prev[p]);
    }
    const samples = minLen / motionStep;
    const motion = Math.min(1, (diffSum / (samples * 255)) * 2.8);
    motionScores.push(motion);
  }

  // 3. Group frames into contiguous bursts (consecutive frames within <= 1.5s)
  const bursts: Array<{ indices: number[]; time: number }> = [];
  for (let i = 0; i < analyzedFrames.length; i++) {
    if (
      i === 0 ||
      Math.abs(analyzedFrames[i].time - analyzedFrames[i - 1].time) > MAX_CONSECUTIVE_FRAME_DELTA_SEC ||
      !sameSource(frames[i], frames[i - 1])
    ) {
      bursts.push({ indices: [i], time: analyzedFrames[i].time });
    } else {
      bursts[bursts.length - 1].indices.push(i);
    }
  }
  for (const b of bursts) {
    const sumT = b.indices.reduce((acc, idx) => acc + analyzedFrames[idx].time, 0);
    b.time = sumT / b.indices.length;
  }
  const isBurstSampling = bursts.length > 1 && bursts.some((b) => b.indices.length >= 2);

  // 0. Per-frame segments: used by the local director where every segment maps
  //    to exactly one sampled frame. Skip burst aggregation so each frame keeps
  //    its own measured values (burst groups are for montage windows).
  const isPerFrameSegments =
    segments.length > 0 &&
    segments.length === frames.length &&
    segments.every((seg, idx) => {
      if (seg.out - seg.in > 0.05) return false;
      const mid = (seg.in + seg.out) / 2;
      return Math.abs(frames[idx].time - mid) <= 0.02;
    });

  // 4. Aggregate into target segments
  const segmentResults: WorkerSegmentResult[] = segments.map((seg) => {
    let matchingIndices: number[] = [];
    let activeBurst: { indices: number[]; time: number } | null = null;

    if (isPerFrameSegments) {
      matchingIndices = [pickNearestFrameIndex(analyzedFrames, (seg.in + seg.out) / 2)];
    } else if (isBurstSampling) {
      const midTime = (seg.in + seg.out) / 2;
      const nearestBurstIdx = pickNearestFrameIndex(bursts, midTime);
      activeBurst = bursts[Math.max(0, Math.min(nearestBurstIdx, bursts.length - 1))] || null;
      matchingIndices = activeBurst ? [...activeBurst.indices] : [];
    } else {
      for (let i = 0; i < analyzedFrames.length; i++) {
        const t = analyzedFrames[i].time;
        if (t >= seg.in - 0.15 && t <= seg.out + 0.15) {
          matchingIndices.push(i);
        }
      }
      if (matchingIndices.length === 0 && analyzedFrames.length > 0) {
        const midTime = (seg.in + seg.out) / 2;
        const nearestIdx = pickNearestFrameIndex(analyzedFrames, midTime);
        matchingIndices.push(Math.max(0, Math.min(nearestIdx, analyzedFrames.length - 1)));
      }
    }

    let totalBrightness = 0;
    let totalColor = 0;
    let totalSharpness = 0;
    let minBlurPenalty = 1.0;
    let minExposurePenalty = 1.0;
    let totalFace = 0;
    let totalHand = 0;
    let totalMotion = 0;
    let hasTransition = false;
    let maxSceneCut = 0;
    let totalShake = 0;
    let frozenCount = 0;
    let blackCount = 0;
    let overexposedCount = 0;

    for (const idx of matchingIndices) {
      const af = analyzedFrames[idx];
      totalBrightness += af.brightness;
      totalColor += af.colorfulness;
      totalSharpness += af.sharpness;
      if (af.blurPenalty < minBlurPenalty) minBlurPenalty = af.blurPenalty;
      if (af.exposurePenalty < minExposurePenalty) minExposurePenalty = af.exposurePenalty;
      totalFace += af.faceScore;
      totalHand += af.handScore;
      totalMotion += motionScores[idx] ?? 0.5;
      if (af.isTransition) hasTransition = true;
      if (af.sceneCutScore > maxSceneCut) maxSceneCut = af.sceneCutScore;
      totalShake += af.shakeScore;
      if (af.isFrozen) frozenCount++;
      if (af.isBlackFrame) blackCount++;
      if (af.isOverexposed) overexposedCount++;
    }

    const count = matchingIndices.length || 1;
    let avgMotion: number;
    if (activeBurst && activeBurst.indices.length >= 2) {
      let burstMotionSum = 0;
      const intraIndices = activeBurst.indices.slice(1);
      for (const mIdx of intraIndices) {
        burstMotionSum += motionScores[mIdx] ?? 0.5;
      }
      avgMotion = Math.min(1, burstMotionSum / intraIndices.length);
    } else {
      avgMotion = Math.min(1, totalMotion / count);
    }
    const avgSharpness = totalSharpness / count;
    const avgFace = Math.min(1, totalFace / count);
    const avgHand = Math.min(1, totalHand / count);
    // Do not derive handVelocity from skin-tone center movement (causes false positives on wood/sand/food)
    const handVelocity = 0;
    const exposureQuality = minExposurePenalty;

    // Action intensity: intentional dynamic motion
    const actionIntensity = Math.min(1, avgMotion);

    // Temporal stability: stable camera tracking (penalize chaotic jumpy frames)
    const temporalStability = Math.max(0, 1 - Math.abs(avgMotion - 0.45) * 1.2);

    // Overall quality score
    const baseScore =
      avgSharpness * 0.35 +
      avgMotion * 0.25 +
      avgFace * 0.25 +
      (totalColor / count) * 0.15;

    // Combine with penalties
    const transitionPenalty = hasTransition ? 0.2 : 1.0;
    const overallQuality = baseScore * minBlurPenalty * minExposurePenalty * transitionPenalty;

    return {
      in: seg.in,
      out: seg.out,
      motion: avgMotion,
      sharpness: avgSharpness,
      blurPenalty: minBlurPenalty,
      exposureQuality,
      actionIntensity,
      temporalStability,
      faceScore: avgFace,
      handScore: avgHand,
      handVelocityScore: handVelocity,
      brightness: totalBrightness / count,
      colorfulness: totalColor / count,
      containsTransition: hasTransition,
      overallQuality: Number(overallQuality.toFixed(3)),
      sceneCutScore: Number(maxSceneCut.toFixed(4)),
      shakeScore: Number((totalShake / count).toFixed(4)),
      frozenRatio: Number((frozenCount / count).toFixed(4)),
      blackRatio: Number((blackCount / count).toFixed(4)),
      overexposedRatio: Number((overexposedCount / count).toFixed(4)),
    };
  });

  return segmentResults;
}

self.onmessage = (e: MessageEvent) => {
  const { type, id, payload } = e.data || {};
  if (!id) return;

  try {
    if (type === "ANALYZE_FRAMES") {
      const { frames, segments } = payload as {
        frames: FrameBufferData[];
        segments: Array<{ in: number; out: number }>;
      };

      const segmentResults = analyzeFramesInWorker(frames, segments);

      self.postMessage({
        type: "ANALYZE_FRAMES_SUCCESS",
        id,
        results: segmentResults,
      });
    } else {
      self.postMessage({ type: "ERROR", id, error: `Unknown worker action: ${type}` });
    }
  } catch (err: any) {
    self.postMessage({
      type: "ERROR",
      id,
      error: err?.message || String(err),
    });
  }
};
