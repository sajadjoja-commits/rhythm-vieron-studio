/**
 * Real, local editing tools the director uses after understanding the footage:
 *   - procedural motion-graphic overlays (shared canvas renderer)
 *   - geometric shapes / lines / colour bars (also shared canvas renderer)
 *   - clip zoom-in / zoom-out keyframes (rendered by preview + export)
 *   - overlay + filter keyframe animation
 *
 * Pure and deterministic so every builder is testable and the planned step
 * preview matches what the executor really applies.
 */

import type { Clip, FilterItem, Keyframe, OverlayItem } from "@/context/MediaContext";
import { clipTimelineLen } from "@/core/media/timeline";
import { getMotionPreset } from "@/lib/motionGraphics";
import { directMotion, type DirectorStyle, type EnergyPoint } from "@/lib/motionDirector";
import {
  buildTopicMotionOverlays,
  planTopicMotionGraphics,
  type MotionStoryboard,
} from "@/lib/motionPlanner";
import {
  facesNearTime,
  isUsableFootageMoment,
  pickFaceSafePosition,
  scoreFootageMoment,
  SHAPE_OVERLAY_BOX,
  TEXT_OVERLAY_BOX,
} from "@/lib/motionPlacement";
import type { AgentStyle, AgentZoomDirection, DirectorUnderstanding } from "./types";

export interface DirectorPalette {
  accent: string;
  secondary: string;
}

const STYLE_PALETTE: Record<AgentStyle, DirectorPalette> = {
  auto: { accent: "#ff3d71", secondary: "#ffd400" },
  cinematic: { accent: "#e8c27a", secondary: "#a855f7" },
  energetic: { accent: "#ff3d71", secondary: "#ffd400" },
  vlog: { accent: "#f59e0b", secondary: "#00c2ff" },
  tutorial: { accent: "#38bdf8", secondary: "#a78bfa" },
  food: { accent: "#f97316", secondary: "#facc15" },
  travel: { accent: "#10b981", secondary: "#38bdf8" },
  sports: { accent: "#06b6d4", secondary: "#fde047" },
  retro: { accent: "#a855f7", secondary: "#fbbf24" },
  luxury: { accent: "#d4af37", secondary: "#f5e6c8" },
  podcast: { accent: "#f472b6", secondary: "#38bdf8" },
  product: { accent: "#6366f1", secondary: "#22d3ee" },
  gaming: { accent: "#22d3ee", secondary: "#f43f5e" },
};

/** Palette adapts to measured brightness / colour / motion when style is auto. */
export function paletteForStyle(style: AgentStyle, understanding?: DirectorUnderstanding): DirectorPalette {
  const base = STYLE_PALETTE[style] ?? STYLE_PALETTE.auto;
  if (style !== "auto" || !understanding?.analyzed) return { ...base };
  const brightness = understanding.avgBrightness ?? 0.5;
  const colour = understanding.avgColorfulness ?? 0.5;
  const motion = understanding.avgMotion ?? 0.3;
  if (brightness < 0.34) return { accent: "#ffe066", secondary: "#ff8fab" };
  if (colour < 0.22) return { accent: "#ff3d71", secondary: "#00e5ff" };
  if (motion > 0.45) return { accent: "#ff3d71", secondary: "#ffd400" };
  return { accent: "#e8c27a", secondary: "#a855f7" };
}

export function directorMotionStyle(style: AgentStyle): DirectorStyle {
  if (style === "energetic" || style === "gaming" || style === "sports" || style === "product") return "energetic";
  if (style === "cinematic" || style === "luxury" || style === "retro" || style === "podcast") return "cinematic";
  if (style === "tutorial") return "minimal";
  return "auto";
}

export const LINE_PRESETS = ["geo-lines", "geo-wave-lines", "line-sweep", "burst-lines"] as const;
export const GEOMETRIC_PRESETS = [
  "geo-triangle",
  "geo-square-frame",
  "geo-hex",
  "pulse-circle",
  "spin-ring",
  "orbit-sphere",
  "cube-3d",
] as const;
export const COLOR_PRESETS = ["color-bars", "wave-dots", "confetti"] as const;

export function selectShapePresetPool(wantShapes: boolean, wantLines: boolean): string[] {
  const pool: string[] = [];
  if (wantLines) pool.push(...LINE_PRESETS);
  if (wantShapes) pool.push(...GEOMETRIC_PRESETS);
  if (wantShapes || wantLines) pool.push(...COLOR_PRESETS);
  // Keep only presets that really exist in the shared canvas engine.
  return pool.filter((id) => Boolean(getMotionPreset(id)));
}

export function selectMotionPresetPool(
  style: AgentStyle,
  avgMotion?: number,
  presetHints?: readonly string[]
): string[] {
  const energetic =
    style === "energetic" ||
    style === "gaming" ||
    style === "sports" ||
    style === "product" ||
    (avgMotion !== undefined && avgMotion > 0.45);
  const calm = style === "cinematic" || style === "luxury" || style === "retro" || style === "podcast";
  const base = energetic
    ? ["burst-lines", "tunnel-3d", "st-boom", "orbit-sphere", "spin-ring"]
    : calm
      ? ["orbit-sphere", "cube-3d", "pulse-circle", "spin-ring", "st-sparkle"]
      : ["pulse-circle", "cube-3d", "spin-ring", "orbit-sphere", "wave-dots"];
  // Explicit preset hints come first, but only if the shared canvas engine
  // really defines them. Unknown ids are rejected rather than guessed.
  const hinted = (presetHints ?? []).filter((id) => Boolean(getMotionPreset(id)));
  return Array.from(new Set([...hinted, ...base])).filter((id) => Boolean(getMotionPreset(id)));
}

export function overlayCountForDuration(duration: number, max = 6, divisor = 6): number {
  if (!Number.isFinite(duration) || duration <= 0.4) return duration > 0 ? 1 : 0;
  return Math.max(1, Math.min(max, Math.round(duration / Math.max(1, divisor))));
}

function findEnergyPeaks(understanding: DirectorUnderstanding | undefined): Array<{ time: number; motion: number }> {
  if (!understanding?.analyzed) return [];
  const pts = understanding.energyPoints;
  if (pts.length < 3) return [];
  const peaks: Array<{ time: number; motion: number }> = [];
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    if (p.motion >= pts[i - 1].motion && p.motion >= pts[i + 1].motion && p.motion > 0.2) {
      peaks.push({ time: p.time, motion: p.motion });
    }
  }
  return peaks.sort((a, b) => b.motion - a.motion);
}

function nearestUsablePoint<T extends { time: number }>(
  points: T[],
  time: number
): T | undefined {
  let best: T | undefined;
  let bestDist = Infinity;
  for (const p of points) {
    const d = Math.abs(p.time - time);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

/**
 * Pick placement times from measured scene cuts, hook moment and motion peaks,
 * skipping measured black / frozen / overexposed / shaky moments. When no
 * measurements are available it falls back to evenly spaced slots; when
 * measurements exist but every measured moment is unusable it returns none
 * instead of placing overlays on bad footage.
 */
export function pickOverlayTimes(
  duration: number,
  count: number,
  understanding?: DirectorUnderstanding
): number[] {
  if (!Number.isFinite(duration) || duration <= 0 || count <= 0) return [];
  const measured = understanding?.analyzed
    ? (understanding.energyPoints ?? []).filter(
        (p) => Number.isFinite(p.time) && p.time >= 0 && p.time <= duration
      )
    : [];
  // Analysed footage with no usable measured samples must never fall back to
  // blind evenly-spaced placement.
  if (understanding?.analyzed && measured.length === 0) return [];
  const minGap = Math.max(0.3, duration / (count * 3));

  if (understanding?.analyzed && measured.length > 0) {
    const usable = measured.filter((p) => isUsableFootageMoment(p));
    if (usable.length === 0) return [];
    const cutTimes = new Set<number>();
    for (const c of understanding.sceneCutTimes ?? []) {
      if (Number.isFinite(c) && c >= 0 && c <= duration) cutTimes.add(c);
    }
    const anchors: { time: number; score: number }[] = [];
    const seen = new Set<number>();
    const addAnchor = (time: number, motion: number, cut: boolean) => {
      const key = Number(time.toFixed(3));
      if (seen.has(key)) return;
      seen.add(key);
      const hook = typeof understanding.hookTime === "number" && Math.abs(time - understanding.hookTime) <= 0.25;
      anchors.push({ time, score: (cut ? 0.35 : 0) + motion * 0.45 + (hook ? 0.25 : 0) });
    };
    // Explicit measured cut times / per-point cuts and the measured hook.
    for (const p of usable) {
      const cut = cutTimes.has(p.time) || (p.sceneCutScore ?? 0) >= 0.42;
      addAnchor(p.time, p.motion, cut);
    }
    // Motion peaks among usable points.
    for (let i = 1; i < usable.length - 1; i++) {
      const p = usable[i];
      if (p.motion >= usable[i - 1].motion && p.motion >= usable[i + 1].motion && p.motion > 0.2) {
        addAnchor(p.time, p.motion, (p.sceneCutScore ?? 0) >= 0.42);
      }
    }
    anchors.sort((a, b) => b.score - a.score || a.time - b.time);
    const times: number[] = [];
    for (const anchor of anchors) {
      if (times.length >= count) break;
      if (times.some((t) => Math.abs(t - anchor.time) < minGap * 0.5)) continue;
      times.push(anchor.time);
    }
    // Fill remaining slots near usable measured samples, never on a known-bad one.
    for (let i = 0; times.length < count && i < count * 4; i++) {
      const slot = (duration * (i + 0.5)) / count;
      if (times.some((t) => Math.abs(t - slot) < minGap * 0.6)) continue;
      const near = nearestUsablePoint(usable, slot);
      const candidate =
        near && Math.abs(near.time - slot) <= Math.max(0.8, duration / (count * 2))
          ? near.time
          : undefined;
      if (candidate === undefined) continue;
      if (times.some((t) => Math.abs(t - candidate) < minGap * 0.5)) continue;
      times.push(candidate);
    }
    return times.sort((a, b) => a - b).slice(0, count);
  }

  const peaks = findEnergyPeaks(understanding)
    .filter((p) => p.time >= 0 && p.time <= duration)
    .slice(0, count)
    .map((p) => p.time);
  const times = [...peaks].sort((a, b) => a - b);
  for (let i = 0; times.length < count && i < count * 3; i++) {
    const t = (duration * (i + 0.5)) / count;
    if (!times.some((x) => Math.abs(x - t) < minGap)) times.push(t);
  }
  return times.sort((a, b) => a - b).slice(0, count);
}

export interface OverlayKeyframeOptions {
  scaleFrom?: number;
  scaleMid?: number;
  scaleTo?: number;
  rotationFrom?: number;
  rotationTo?: number;
  fadeIn?: boolean;
}

/** Real overlay keyframes (scale / opacity / rotation) in overlay-local seconds. */
export function buildOverlayKeyframes(
  id: string,
  duration: number,
  options: OverlayKeyframeOptions = {}
): Keyframe[] {
  if (!Number.isFinite(duration) || duration <= 0.15) return [];
  const d = Math.max(0.25, duration);
  const tMid = Math.max(0.05, d * 0.35);
  const scaleFrom = options.scaleFrom ?? 0.85;
  const scaleMid = options.scaleMid ?? 1.08;
  const scaleTo = options.scaleTo ?? 1;
  const kfs: Keyframe[] = [
    { id: `${id}:scale0`, time: 0, property: "scale", value: scaleFrom, easing: "linear" },
    { id: `${id}:scale1`, time: tMid, property: "scale", value: scaleMid, easing: "easeOut" },
    { id: `${id}:scale2`, time: d, property: "scale", value: scaleTo, easing: "easeOut" },
    { id: `${id}:op0`, time: 0, property: "opacity", value: options.fadeIn ? 0.15 : 0.9, easing: "linear" },
    { id: `${id}:op1`, time: tMid, property: "opacity", value: 1, easing: "easeOut" },
    { id: `${id}:op2`, time: d, property: "opacity", value: 0.9, easing: "easeInOut" },
  ];
  const rotFrom = options.rotationFrom ?? 0;
  const rotTo = options.rotationTo ?? (rotFrom === 0 ? 24 : rotFrom + 24);
  if (rotFrom !== rotTo) {
    kfs.push(
      { id: `${id}:rot0`, time: 0, property: "rotation", value: rotFrom, easing: "linear" },
      { id: `${id}:rot1`, time: d, property: "rotation", value: rotTo, easing: "easeInOut" }
    );
  }
  return kfs;
}

export interface ShapeOverlayOptions {
  duration: number;
  understanding?: DirectorUnderstanding;
  palette: DirectorPalette;
  wantShapes: boolean;
  wantLines: boolean;
  withKeyframes?: boolean;
  idPrefix?: string;
}

const SHAPE_X = [18, 82, 76, 24, 50, 30, 70];
const SHAPE_Y = [24, 28, 76, 68, 22, 50, 80];

export function buildShapeOverlays(options: ShapeOverlayOptions): OverlayItem[] {
  const { duration, understanding, palette, wantShapes, wantLines, withKeyframes = false, idPrefix = "dir" } = options;
  if (!Number.isFinite(duration) || duration <= 0.2) return [];
  const pool = selectShapePresetPool(wantShapes, wantLines);
  if (pool.length === 0) return [];
  const count = overlayCountForDuration(duration, 7, 6);
  const times = pickOverlayTimes(duration, count, understanding);
  const overlays: OverlayItem[] = [];
  for (let i = 0; i < times.length; i++) {
    const presetId = pool[i % pool.length];
    const preset = getMotionPreset(presetId);
    if (!preset) continue;
    const minLen = Math.min(0.6, duration);
    const maxLen = Math.min(2.8, duration);
    const start = Math.max(0, Math.min(duration - minLen, times[i] - 0.15));
    const end = Math.max(start + Math.min(minLen, 0.25), Math.min(duration, start + maxLen));
    if (end <= start) continue;
    const len = end - start;
    const id = `${idPrefix}-shape-${i}`;
    const accent = i % 2 ? palette.secondary : palette.accent;
    const rotFrom = i % 2 ? 10 : -10;
    const placement = pickFaceSafePosition(
      { x: SHAPE_X[i % SHAPE_X.length], y: SHAPE_Y[i % SHAPE_Y.length] },
      facesNearTime(understanding?.faces, start + len / 2, 0.9),
      SHAPE_OVERLAY_BOX
    );
    const overlay: OverlayItem = {
      id,
      url: "",
      type: "motion",
      name: preset.nameEn,
      motion: { preset: presetId, accent, color: "#ffffff" },
      start,
      end,
      x: placement.x,
      y: placement.y,
      scale: 0.88 + (i % 3) * 0.14,
      opacity: 1,
      rotation: 0,
      blend: "normal",
      brightness: 1,
    };
    if (withKeyframes) {
      overlay.keyframes = buildOverlayKeyframes(id, len, {
        rotationFrom: rotFrom,
        rotationTo: rotFrom + (i % 2 ? -32 : 32),
        fadeIn: true,
      });
    }
    overlays.push(overlay);
  }
  return overlays;
}

export interface MotionOverlayOptions {
  duration: number;
  understanding?: DirectorUnderstanding;
  palette: DirectorPalette;
  style: AgentStyle;
  /** Explicit motion-graphic style requested in the prompt. */
  styleHint?: "auto" | "energetic" | "cinematic" | "minimal";
  /** Valid motion preset ids explicitly requested in the prompt. */
  presetHints?: readonly string[];
  /** Original user request (topic-aware motion storyboard source). */
  prompt?: string;
  /** Topic storyboard planned from the request, when a topic was detected. */
  topicStoryboard?: MotionStoryboard;
  language?: "ar" | "en";
  text?: string;
  withKeyframes?: boolean;
  idPrefix?: string;
}

export function buildMotionOverlays(options: MotionOverlayOptions): OverlayItem[] {
  const {
    duration,
    understanding,
    palette,
    style,
    styleHint,
    presetHints,
    prompt,
    topicStoryboard,
    language = "ar",
    text,
    withKeyframes = false,
    idPrefix = "dir",
  } = options;
  if (!Number.isFinite(duration) || duration <= 0.2) return [];
  const resolvedStyle: DirectorStyle =
    styleHint && styleHint !== "auto" ? styleHint : directorMotionStyle(style);
  const trimmed = text?.trim();
  if (trimmed) {
    const energy: EnergyPoint[] = understanding?.analyzed
      ? (understanding.energyPoints ?? []).map((p) => ({
          time: p.time,
          motion: p.motion,
          brightness: p.brightness,
          ...(p.colorfulness !== undefined ? { colorfulness: p.colorfulness } : {}),
          ...(p.sharpness !== undefined ? { sharpness: p.sharpness } : {}),
          ...(p.faceScore !== undefined ? { faceScore: p.faceScore } : {}),
          ...(p.sceneCutScore !== undefined ? { sceneCutScore: p.sceneCutScore } : {}),
          ...(p.shakeScore !== undefined ? { shakeScore: p.shakeScore } : {}),
          ...(p.frozen !== undefined ? { frozen: p.frozen } : {}),
          ...(p.blackFrame !== undefined ? { blackFrame: p.blackFrame } : {}),
          ...(p.overexposed !== undefined ? { overexposed: p.overexposed } : {}),
        }))
      : [];
    const layers = directMotion({
      script: trimmed,
      duration,
      energy,
      accent: palette.accent,
      style: resolvedStyle,
      faces: understanding?.faces,
      presetHints: presetHints ? [...presetHints] : undefined,
      hookTime: understanding?.hookTime,
      idPrefix: `${idPrefix}-motion`,
    });
    return layers.map((layer, index) => {
      const bounded: OverlayItem = {
        ...layer,
        start: Math.max(0, Math.min(duration, layer.start)),
        end: Math.max(0, Math.min(duration, layer.end)),
      };
      if (withKeyframes && bounded.end > bounded.start) {
        bounded.keyframes = buildOverlayKeyframes(bounded.id, bounded.end - bounded.start, {
          scaleFrom: 0.86,
          scaleMid: 1.04,
          scaleTo: 1,
          rotationFrom: 0,
          rotationTo: index % 2 ? 4 : -4,
          fadeIn: true,
        });
      }
      return bounded;
    });
  }

  // Topic-aware storyboard: when the request describes a real video topic
  // (tech, food, travel, finance…) draw a coherent professional sequence
  // instead of random decorative presets. Explicit preset hints keep priority.
  const hasExplicitHints = Boolean(presetHints && presetHints.length > 0);
  if (!hasExplicitHints) {
    const storyboard =
      topicStoryboard && topicStoryboard.scenes.length > 0
        ? topicStoryboard
        : prompt
          ? planTopicMotionGraphics({
              prompt,
              style,
              duration,
              language,
            })
          : undefined;
    if (storyboard && storyboard.topic !== "general") {
      const layered = buildTopicMotionOverlays({
        duration,
        storyboard,
        palette,
        faces: understanding?.faces,
        energy: understanding?.analyzed ? understanding.energyPoints : undefined,
        idPrefix: `${idPrefix}-topic`,
        language,
      });
      return layered.map((layer, index) => {
        const bounded: OverlayItem = {
          ...layer,
          start: Math.max(0, Math.min(duration, layer.start)),
          end: Math.max(0, Math.min(duration, layer.end)),
        };
        if (withKeyframes && bounded.end > bounded.start) {
          bounded.keyframes = buildOverlayKeyframes(bounded.id, bounded.end - bounded.start, {
            scaleFrom: 0.88,
            scaleMid: 1.04,
            scaleTo: 1,
            rotationFrom: 0,
            rotationTo: index % 2 ? 3 : -3,
            fadeIn: true,
          });
        }
        return bounded;
      });
    }
  }

  const pool = selectMotionPresetPool(style, understanding?.avgMotion, presetHints);
  if (pool.length === 0) return [];
  const count = overlayCountForDuration(duration, 5, 7);
  const times = pickOverlayTimes(duration, count, understanding);
  const overlays: OverlayItem[] = [];
  for (let i = 0; i < times.length; i++) {
    const preset = getMotionPreset(pool[i % pool.length]);
    if (!preset) continue;
    const minLen = Math.min(0.6, duration);
    const maxLen = Math.min(2.4, duration);
    const start = Math.max(0, Math.min(duration - minLen, times[i] - 0.12));
    const end = Math.max(start + Math.min(minLen, 0.2), Math.min(duration, start + maxLen));
    if (end <= start) continue;
    const id = `${idPrefix}-mg-${i}`;
    const accent = i % 2 ? palette.secondary : palette.accent;
    const placement = pickFaceSafePosition(
      { x: SHAPE_X[(i + 2) % SHAPE_X.length], y: SHAPE_Y[(i + 1) % SHAPE_Y.length] },
      facesNearTime(understanding?.faces, start + (end - start) / 2, 0.9),
      SHAPE_OVERLAY_BOX
    );
    const overlay: OverlayItem = {
      id,
      url: "",
      type: "motion",
      name: preset.nameEn,
      motion: { preset: preset.id, accent },
      start,
      end,
      x: placement.x,
      y: placement.y,
      scale: 0.95 + (i % 2) * 0.15,
      opacity: 1,
      rotation: 0,
      blend: "normal",
      brightness: 1,
    };
    if (withKeyframes) {
      overlay.keyframes = buildOverlayKeyframes(id, end - start, {
        scaleFrom: 0.7,
        scaleMid: 1.08,
        scaleTo: 1,
        rotationFrom: i % 2 ? 18 : -18,
        rotationTo: i % 2 ? -18 : 18,
        fadeIn: true,
      });
    }
    overlays.push(overlay);
  }
  return overlays;
}

/** Clip zoom keyframes: real `scale` + small `panX`/`panY` drift. */
export function buildZoomKeyframes(
  clip: Pick<Clip, "id" | "in" | "out" | "speed" | "speedCurve">,
  direction: "in" | "out",
  options: { intensity?: number; seed?: number } = {}
): Keyframe[] {
  const len = clipTimelineLen(clip);
  if (!Number.isFinite(len) || len <= 0.15) return [];
  const target = Math.max(1.04, Math.min(1.35, options.intensity ?? 1.14));
  const seed = options.seed ?? 0;
  const dx = ((seed % 3) - 1) * 6;
  const dy = (((seed + 1) % 3) - 1) * 4;
  const startScale = direction === "in" ? 1 : target;
  const endScale = direction === "in" ? target : 1;
  const startPanX = direction === "in" ? 0 : dx;
  const endPanX = direction === "in" ? dx : 0;
  const startPanY = direction === "in" ? 0 : dy;
  const endPanY = direction === "in" ? dy : 0;
  return [
    { id: `${clip.id}:zoom_s0`, time: 0, property: "scale", value: startScale, easing: "linear" },
    { id: `${clip.id}:zoom_s1`, time: len, property: "scale", value: endScale, easing: "easeInOut" },
    { id: `${clip.id}:zoom_x0`, time: 0, property: "panX", value: startPanX, easing: "linear" },
    { id: `${clip.id}:zoom_x1`, time: len, property: "panX", value: endPanX, easing: "easeInOut" },
    { id: `${clip.id}:zoom_y0`, time: 0, property: "panY", value: startPanY, easing: "linear" },
    { id: `${clip.id}:zoom_y1`, time: len, property: "panY", value: endPanY, easing: "easeInOut" },
  ];
}

export function applyZoomToClips(
  clips: Clip[],
  direction: AgentZoomDirection,
  options: { intensity?: number; understanding?: DirectorUnderstanding } = {}
): { clips: Clip[]; changed: number } {
  let changed = 0;
  const autoIntensity =
    options.intensity ??
    ((options.understanding?.avgMotion ?? 0) > 0.45 ? 1.18 : 1.12);
  const next = clips.map((clip, index) => {
    const len = clipTimelineLen(clip);
    if (!Number.isFinite(len) || len <= 0.25) return clip;
    const resolved: "in" | "out" =
      direction === "in"
        ? "in"
        : direction === "out"
          ? "out"
          : index % 2 === 0
            ? "in"
            : "out";
    const zoomKfs = buildZoomKeyframes(clip, resolved, { intensity: autoIntensity, seed: index });
    if (zoomKfs.length === 0) return clip;
    const keep = (clip.keyframes ?? []).filter(
      (k) => k.property !== "scale" && k.property !== "panX" && k.property !== "panY"
    );
    changed++;
    return { ...clip, keyframes: [...keep, ...zoomKfs] };
  });
  return { clips: next, changed };
}

/** Measure-driven colour tuning, applied through the real FilterItem overrides. */
export function computeFilterAdjustments(
  understanding?: DirectorUnderstanding
): { brightness?: number; contrast?: number; saturation?: number } | undefined {
  if (!understanding?.analyzed) return undefined;
  const adj: { brightness?: number; contrast?: number; saturation?: number } = {};
  const brightness = understanding.avgBrightness;
  const colour = understanding.avgColorfulness;
  const sharpness = understanding.avgSharpness;
  if (brightness !== undefined) {
    if (brightness < 0.33) adj.brightness = 1.12;
    else if (brightness > 0.72) adj.brightness = 0.94;
  }
  if (colour !== undefined && colour < 0.22) adj.saturation = 1.14;
  if (sharpness !== undefined && sharpness < 0.25) adj.contrast = 1.06;
  return Object.keys(adj).length > 0 ? adj : undefined;
}

/** Add real intensity keyframes to a colour filter (interpolated in preview + export). */
export function buildFilterKeyframes(id: string, start: number, end: number): Keyframe[] {
  const len = Math.max(0.4, end - start);
  return [
    { id: `${id}:fi0`, time: 0, property: "intensity", value: 0.78, easing: "linear" },
    { id: `${id}:fi1`, time: len * 0.4, property: "intensity", value: 1, easing: "easeOut" },
    { id: `${id}:fi2`, time: len, property: "intensity", value: 0.9, easing: "easeInOut" },
  ];
}

/** Keyframe every overlay layer that has none yet (scale / opacity / rotation). */
export function animateOverlaysWithKeyframes(
  overlays: OverlayItem[],
  explicitOnly = true
): { overlays: OverlayItem[]; changed: number } {
  let changed = 0;
  const next = overlays.map((overlay, index) => {
    if (explicitOnly && overlay.keyframes && overlay.keyframes.length > 0) return overlay;
    const len = overlay.end - overlay.start;
    const kfs = buildOverlayKeyframes(overlay.id, len, {
      rotationFrom: index % 2 ? 6 : -6,
      rotationTo: index % 2 ? -10 : 10,
      fadeIn: true,
    });
    if (kfs.length === 0) return overlay;
    changed++;
    return { ...overlay, keyframes: kfs };
  });
  return { overlays: next, changed };
}

/** Subtle scale keyframes on clips that do not have any scale animation yet. */
export function animateClipsWithKeyframes(clips: Clip[]): { clips: Clip[]; changed: number } {
  let changed = 0;
  const next = clips.map((clip) => {
    const len = clipTimelineLen(clip);
    if (!Number.isFinite(len) || len <= 0.35) return clip;
    const hasScale = (clip.keyframes ?? []).some((k) => k.property === "scale");
    if (hasScale) return clip;
    const rest = clip.keyframes ?? [];
    changed++;
    return {
      ...clip,
      keyframes: [
        ...rest,
        { id: `${clip.id}:kf_scale0`, time: 0, property: "scale", value: 1, easing: "linear" },
        { id: `${clip.id}:kf_scale1`, time: len * 0.5, property: "scale", value: 1.04, easing: "easeInOut" },
        { id: `${clip.id}:kf_scale2`, time: len, property: "scale", value: 1, easing: "easeInOut" },
      ],
    };
  });
  return { clips: next, changed };
}

export function countKeyframedItems(
  clips: Clip[],
  overlays: OverlayItem[],
  filters: FilterItem[]
): number {
  let count = 0;
  if (clips.some((c) => (c.keyframes?.length ?? 0) > 0)) count += clips.filter((c) => (c.keyframes?.length ?? 0) > 0).length;
  count += overlays.filter((o) => (o.keyframes?.length ?? 0) > 0).length;
  count += filters.filter((f) => (f.keyframes?.length ?? 0) > 0).length;
  return count;
}
