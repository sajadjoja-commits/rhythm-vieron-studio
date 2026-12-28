/**
 * Motion Director — local "AI" that turns a script + the uploaded video into a
 * timed list of motion-graphic overlays. Runs fully offline:
 *  - script: sentence split, keyword/emotion classification, word-weighted timing
 *  - video: bounded, aspect-ratio-preserving frame sampling → worker metrics
 *    (motion, brightness, colour, sharpness, scene cuts, shake, frozen/black/
 *    overexposed faces) used to place accents on usable peaks/cuts, skip bad
 *    moments, and keep text away from neural face boxes.
 *  - explicit preset/style hints from the written request are honoured, and
 *    unknown presets are rejected instead of guessed.
 */
import type { OverlayItem } from "@/context/MediaContext";
import { getMotionPreset } from "./motionGraphics";
import { VideoAnalysisWorkerManager } from "./videoAnalysisWorkerManager";
import { robustSeekVideo } from "./videoSeeking";
import type { FrameBufferData } from "./workers/videoAnalysis.worker";
import { computeSampleDimensions } from "./frameSizing";
import {
  facesNearTime,
  isUsableFootageMoment,
  pickFaceSafePosition,
  scoreFootageMoment,
  SHAPE_OVERLAY_BOX,
  STICKER_OVERLAY_BOX,
  TEXT_OVERLAY_BOX,
  type FaceBoxLike,
} from "./motionPlacement";

export interface DirectorClip { url: string; type: "video" | "image"; in: number; out: number; speed?: number; }
export interface EnergyPoint {
  time: number;
  motion: number;
  brightness: number;
  colorfulness?: number;
  sharpness?: number;
  faceScore?: number;
  sceneCutScore?: number;
  shakeScore?: number;
  frozen?: boolean;
  blackFrame?: boolean;
  overexposed?: boolean;
}
export type DirectorStyle = "auto" | "energetic" | "cinematic" | "minimal";

export interface DirectorOptions {
  script: string;
  duration: number;
  energy?: EnergyPoint[];
  accent?: string;
  style?: DirectorStyle;
  idPrefix?: string;
  /** Neural faces measured on-device; used to keep text off faces. */
  faces?: FaceBoxLike[];
  /** Valid motion preset ids explicitly requested (e.g. heart, confetti, countdown). */
  presetHints?: string[];
  /** Measured hook moment from footage understanding, when available. */
  hookTime?: number;
}

const RULES: { re: RegExp; preset: string; tag: string }[] = [
  { re: /(حب|أحب|احب|قلب|love|❤)/i, preset: "st-heart", tag: "love" },
  { re: /(ضحك|هههه|مضحك|funny|lol|haha)/i, preset: "st-laugh", tag: "laugh" },
  { re: /(فلوس|مال|ربح|سعر|دولار|money|price|\$)/i, preset: "st-money", tag: "money" },
  { re: /(نار|قوي|رهيب|fire|hot|lit)/i, preset: "st-fire", tag: "fire" },
  { re: /(صاروخ|سريع|انطلق|launch|fast|rocket)/i, preset: "st-rocket", tag: "fast" },
  { re: /(ملك|الأفضل|الافضل|best|king|top)/i, preset: "st-crown", tag: "best" },
  { re: /(اشترك|تابع|لايك|subscribe|follow|like)/i, preset: "subscribe", tag: "cta" },
  { re: /(مذهل|واو|wow|amazing|صدمة)/i, preset: "st-wow", tag: "wow" },
  { re: /\d+/, preset: "st-100", tag: "number" },
];

export function splitScript(script: string): string[] {
  return script
    .split(/(?<=[.!?؟。\n])\s*|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function classifySentence(
  s: string,
  index: number,
  total: number,
  style: DirectorStyle,
  /** Optional explicit text preset (already validated by the caller). */
  mainHint?: string
) {
  const isFirst = index === 0, isLast = index === total - 1 && total > 1;
  const sticker = RULES.find((r) => r.re.test(s));
  let main: string;
  const hinted = index === 0 && mainHint ? getMotionPreset(mainHint) : undefined;
  if (hinted && hinted.category === "text") main = hinted.id;
  else if (isFirst) main = style === "cinematic" ? "cinematic-bars" : style === "minimal" ? "typewriter" : "extrude-text-3d";
  else if (sticker?.tag === "cta") main = "subscribe";
  else if (/[?؟]/.test(s)) main = "speech-bubble";
  else if (/[!！]/.test(s)) main = style === "minimal" ? "pop-title" : "extrude-text-3d";
  else if (s.length > 28) main = style === "cinematic" ? "lower-third" : "typewriter";
  else main = style === "energetic" ? "word-bounce" : style === "cinematic" ? "split-reveal" : index % 2 ? "pop-title" : "neon-glow";
  if (isLast && !sticker && !hinted) main = style === "minimal" ? "typewriter" : "word-bounce";
  return { main, sticker: sticker && sticker.tag !== "cta" ? sticker.preset : undefined };
}

const shorten = (s: string, n = 26) => (s.length > n ? s.slice(0, n - 1) + "…" : s).replace(/[.!؟?]+$/, "");

/** Build motion overlays. Pure + deterministic so it is testable. */
export function directMotion(opts: DirectorOptions): OverlayItem[] {
  const { duration, energy = [], accent = "#ff3d71", idPrefix = "dir", faces = [], hookTime } = opts;
  const sentences = splitScript(opts.script);
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const measured = energy.filter((e) => e && Number.isFinite(e.time));
  const usableEnergy = measured.filter((e) => isUsableFootageMoment(e));
  // Measured footage where every sampled moment is unusable (black/frozen/
  // blown-out or very shaky) gets no overlays at all instead of blind placement.
  if (measured.length > 0 && usableEnergy.length === 0) return [];
  const usableAvgMotion = usableEnergy.length
    ? usableEnergy.reduce((a, e) => a + Math.max(0, Math.min(1, e.motion || 0)), 0) / usableEnergy.length
    : 0.3;
  const style: DirectorStyle = opts.style && opts.style !== "auto" ? opts.style : usableAvgMotion > 0.45 ? "energetic" : usableAvgMotion < 0.15 ? "cinematic" : "auto";
  const out: OverlayItem[] = [];
  let uid = 0;

  // Explicit preset hints: only real presets in the shared canvas engine.
  const hints = (opts.presetHints ?? [])
    .map((id) => getMotionPreset(id))
    .filter((preset): preset is NonNullable<typeof preset> => Boolean(preset));
  const mainHint = hints.find((p) => p.category === "text")?.id;
  const stickerHints = hints.filter((p) => p.category === "sticker").map((p) => p.id);
  const extraHints = hints.filter((p) => p.category !== "text" && p.category !== "sticker");

  const mk = (preset: string, start: number, len: number, extra: Partial<OverlayItem> & { text?: string; subText?: string }): OverlayItem | null => {
    const p = getMotionPreset(preset);
    if (!p) return null;
    const s = Math.max(0, Math.min(duration - 0.3, start));
    const e = Math.min(duration, s + Math.max(0.6, len));
    const { text, subText, ...rest } = extra;
    return {
      id: `${idPrefix}-${uid++}`, url: "", type: "motion", name: p.nameEn,
      motion: { preset, text, subText, accent },
      start: s, end: e, x: 50, y: 50, scale: 1.2, opacity: 1, rotation: 0, blend: "normal", brightness: 1, ...rest,
    };
  };

  /**
   * Chooses a usable measured time near `time` inside [lo, hi]. If the nearest
   * measured sample is usable it keeps the intended time; if it is a
   * known-bad moment (black/frozen/blown-out/shaky) it snaps to the closest
   * usable sample inside the window, or reports not-ok instead of placing on
   * bad footage. With no measurements it keeps `time` (script-driven only).
   */
  const usableMomentAt = (time: number, lo: number, hi: number): { ok: boolean; time: number } => {
    if (measured.length === 0) return { ok: true, time };
    const safeLo = Math.max(0, Math.min(lo, hi));
    const safeHi = Math.min(duration, Math.max(lo, hi));
    const near = nearest(measured, time);
    if (near && Math.abs(near.time - time) <= 0.75) {
      if (isUsableFootageMoment(near)) return { ok: true, time };
      const candidates = usableEnergy.filter(
        (e) => e.time >= safeLo - 0.05 && e.time <= safeHi + 0.05
      );
      const safe = nearest(candidates, time);
      if (!safe) return { ok: false, time };
      return { ok: true, time: Math.max(safeLo, Math.min(safeHi, safe.time)) };
    }
    const candidates = usableEnergy.filter(
      (e) => e.time >= safeLo - 0.05 && e.time <= safeHi + 0.05
    );
    if (candidates.length > 0) {
      const safe = nearest(candidates, time);
      if (safe) return { ok: true, time: Math.max(safeLo, Math.min(safeHi, safe.time)) };
    }
    if (near && isUsableFootageMoment(near)) return { ok: true, time };
    return { ok: false, time };
  };

  // Extra explicitly requested decorative/intro layers (e.g. confetti, countdown).
  if (extraHints.length > 0 && duration > 0) {
    extraHints.slice(0, 2).forEach((preset, i) => {
      const intendedAt =
        i === 0
          ? typeof hookTime === "number" && Number.isFinite(hookTime)
            ? Math.max(0, Math.min(duration - 0.3, hookTime))
            : 0
          : Math.min(duration - 0.3, duration * 0.35);
      const reach = Math.min(1.5, Math.max(0.5, duration * 0.4));
      const spot = usableMomentAt(
        intendedAt,
        Math.max(0, intendedAt - reach),
        Math.min(duration, intendedAt + reach)
      );
      if (!spot.ok) return;
      const at = Math.max(0, Math.min(duration - 0.3, spot.time));
      const safe = pickFaceSafePosition(
        { x: i % 2 ? 76 : 24, y: 28 },
        facesNearTime(faces, at, 0.9),
        preset.category === "shape" ? SHAPE_OVERLAY_BOX : TEXT_OVERLAY_BOX
      );
      const layer = mk(preset.id, at, Math.min(preset.defaultDuration || 2.5, duration), {
        x: safe.x,
        y: safe.y,
        scale: preset.category === "shape" ? 0.95 : 1,
      });
      if (layer) out.push(layer);
    });
  }

  // 1) Script → timed text motion (word-weighted)
  const weights = sentences.map((s) => Math.max(2, s.split(/\s+/).length));
  const totalW = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = 0;
  sentences.forEach((s, i) => {
    const len = (weights[i] / totalW) * duration;
    const { main, sticker } = classifySentence(s, i, sentences.length, style, mainHint);
    const spot = usableMomentAt(
      cursor + Math.min(0.5, len * 0.5),
      cursor,
      Math.min(duration, cursor + len)
    );
    if (spot.ok) {
      const at = Math.max(0, Math.min(duration - 0.3, spot.time));
      const bright = nearest(usableEnergy.length ? usableEnergy : measured, at)?.brightness ?? 0.5;
      const preferredY = main === "lower-third" ? 82 : main === "subscribe" ? 80 : bright > 0.7 ? 28 : 72;
      const preferredX = main === "lower-third" ? 35 : 50;
      const isSub = main === "lower-third" || main === "split-reveal" || main === "cinematic-bars";
      const words = s.split(/\s+/);
      const textPlacement = pickFaceSafePosition(
        { x: preferredX, y: preferredY },
        facesNearTime(faces, at + Math.min(0.5, len * 0.5), 0.9),
        TEXT_OVERLAY_BOX
      );
      const o = mk(main, at, Math.min(len, 5), {
        text: isSub ? words.slice(0, Math.ceil(words.length / 2)).join(" ") : s,
        subText: isSub ? words.slice(Math.ceil(words.length / 2)).join(" ") : undefined,
        x: textPlacement.x, y: textPlacement.y, scale: main === "cinematic-bars" ? 2.2 : 1.2,
      });
      if (o) out.push(o);
      const resolvedSticker = sticker ?? stickerHints[i];
      if (resolvedSticker) {
        const stickerIntended = cursor + Math.min(0.6, len * 0.3);
        const stickerSpot = usableMomentAt(
          stickerIntended,
          cursor,
          Math.min(duration, cursor + len)
        );
        if (stickerSpot.ok) {
          const stickerAt = Math.max(0, Math.min(duration - 0.3, stickerSpot.time));
          const stickerPlacement = pickFaceSafePosition(
            { x: 80, y: Math.max(12, preferredY - 22) },
            facesNearTime(faces, stickerAt, 0.8),
            STICKER_OVERLAY_BOX
          );
          const st = mk(resolvedSticker, stickerAt, Math.min(2.5, len), {
            x: stickerPlacement.x,
            y: stickerPlacement.y,
            scale: 0.9,
          });
          if (st) out.push(st);
        }
      }
    }
    cursor += len;
  });

  // 2) Video energy → accent effects on usable measured peaks, scene cuts and
  // the measured hook (never on monitored bad moments, never on top of
  // text-heavy minimal style).
  if (style !== "minimal" && usableEnergy.length > 2) {
    const peaks = usableEnergy.filter(
      (e, i) =>
        i > 0 &&
        i < usableEnergy.length - 1 &&
        e.motion >= usableEnergy[i - 1].motion &&
        e.motion >= usableEnergy[i + 1].motion &&
        e.motion > Math.max(0.25, usableAvgMotion * 1.5)
    );
    const cuts = usableEnergy.filter((e) => (e.sceneCutScore ?? 0) >= 0.42);
    const anchors: EnergyPoint[] = [];
    const consider = (p: EnergyPoint) => {
      if (anchors.some((a) => Math.abs(a.time - p.time) < 0.35)) return;
      anchors.push(p);
    };
    cuts.sort((a, b) => (b.sceneCutScore ?? 0) - (a.sceneCutScore ?? 0)).forEach(consider);
    if (typeof hookTime === "number" && Number.isFinite(hookTime)) {
      const hookPoint = usableEnergy.find((e) => Math.abs(e.time - hookTime) <= 0.3);
      if (hookPoint) consider(hookPoint);
    }
    peaks.sort((a, b) => b.motion - a.motion).forEach(consider);
    // If neither cuts nor peaks exist, still use the strongest usable moments
    // instead of going blind.
    if (anchors.length === 0) {
      [...usableEnergy]
        .sort((a, b) => scoreFootageMoment(b) - scoreFootageMoment(a))
        .forEach(consider);
    }
    const selected = anchors
      .sort((a, b) => {
        const hookBonus = (p: EnergyPoint) =>
          typeof hookTime === "number" && Number.isFinite(hookTime) && Math.abs(p.time - hookTime) <= 0.3
            ? 0.25
            : 0;
        const score = (p: EnergyPoint) =>
          scoreFootageMoment(p) +
          ((p.sceneCutScore ?? 0) >= 0.42 ? 0.2 : 0) +
          hookBonus(p);
        return score(b) - score(a);
      })
      .slice(0, Math.max(1, Math.round(duration / 8)));
    const fx = style === "energetic" ? ["burst-lines", "st-boom", "tunnel-3d"] : ["pulse-circle", "orbit-sphere", "st-sparkle"];
    selected.forEach((p, i) => {
      if (!isUsableFootageMoment(p)) return;
      const at = Math.max(0, p.time - 0.2);
      const placement = pickFaceSafePosition(
        { x: i % 2 ? 22 : 78, y: 22 },
        facesNearTime(faces, at, 0.8),
        SHAPE_OVERLAY_BOX
      );
      const o = mk(fx[i % fx.length], at, 1.4, {
        x: placement.x,
        y: placement.y,
        scale: 0.9,
      });
      if (o) out.push(o);
    });
  }
  void shorten;
  return out.sort((a, b) => a.start - b.start);
}

function nearest(energy: EnergyPoint[], t: number) {
  let best: EnergyPoint | undefined; let bd = Infinity;
  for (const e of energy) { const d = Math.abs(e.time - t); if (d < bd) { bd = d; best = e; } }
  return best;
}

function abortErr(): Error {
  const error = new Error("Cancelled");
  error.name = "AbortError";
  return error;
}

/**
 * Sample the timeline's video at ~1fps using bounded, aspect-ratio-preserving
 * dimensions (shared policy) and measure motion/brightness/colour/sharpness,
 * scene cuts, shake and frozen/black/blown-out frames through the worker.
 * Image clips carry no measured motion so they contribute no fabricated points.
 */
export async function analyzeTimelineEnergy(clips: DirectorClip[], signal?: AbortSignal, onProgress?: (p: number) => void): Promise<EnergyPoint[]> {
  if (signal?.aborted) throw abortErr();
  const pts: EnergyPoint[] = [];
  const total = clips.reduce((a, c) => a + Math.max(0, c.out - c.in) / (c.speed || 1), 0) || 1;
  let base = 0;
  for (let clipIndex = 0; clipIndex < clips.length; clipIndex++) {
    const c = clips[clipIndex];
    if (signal?.aborted) throw abortErr();
    const speed = c.speed || 1;
    const len = Math.max(0, c.out - c.in) / speed;
    if (c.type !== "video") { base += len; continue; }
    const v = document.createElement("video"); v.muted = true; v.preload = "auto"; v.crossOrigin = "anonymous";
    try {
      await new Promise<void>((res, rej) => {
        const cleanup = () => { clearTimeout(timer); v.onloadeddata = null; v.onerror = null; signal?.removeEventListener("abort", abort); };
        const finish = (error?: Error) => { cleanup(); if (error) rej(error); else res(); };
        const abort = () => finish(abortErr());
        const timer = setTimeout(() => finish(new Error("Video load timed out")), 8000);
        v.onloadeddata = () => finish(); v.onerror = () => finish(new Error("Cannot decode video"));
        signal?.addEventListener("abort", abort, { once: true });
        v.src = c.url; v.load();
      });
      const dims = computeSampleDimensions(v.videoWidth, v.videoHeight);
      const cv = document.createElement("canvas"); cv.width = dims.width; cv.height = dims.height;
      const ctx = cv.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("Video canvas unavailable");
      const frames: FrameBufferData[] = [];
      const step = Math.max(0.5, len / 40);
      for (let t = 0; t < len && frames.length < 48; t += step) {
        if (signal?.aborted) throw abortErr();
        const ready = await robustSeekVideo(v, c.in + t * speed, { signal, timeoutMs: 1500 });
        if (!ready) throw new Error("Video frame could not be decoded");
        ctx.drawImage(v, 0, 0, dims.width, dims.height);
        const d = ctx.getImageData(0, 0, dims.width, dims.height).data;
        frames.push({ time: base + t, width: dims.width, height: dims.height, buffer: d.slice().buffer as ArrayBuffer, sourceIndex: clipIndex });
        onProgress?.(Math.min(0.95, (base + t) / total));
      }
      cv.width = 0;
      cv.height = 0;
      if (frames.length) {
        const results = await VideoAnalysisWorkerManager.getInstance().analyzeFrames(
          frames,
          frames.map((f) => ({ in: Number((f.time - 0.001).toFixed(3)), out: Number((f.time + 0.001).toFixed(3)) }))
        );
        if (signal?.aborted) throw abortErr();
        pts.push(...results.map((r) => ({
          time: Number(((r.in + r.out) / 2).toFixed(3)),
          motion: Number.isFinite(r.motion) ? Math.max(0, Math.min(1, r.motion)) : 0,
          brightness: Number.isFinite(r.brightness) ? Math.max(0, Math.min(1, r.brightness)) : 0,
          colorfulness: Number.isFinite(r.colorfulness) ? Math.max(0, Math.min(1, r.colorfulness)) : 0,
          sharpness: Number.isFinite(r.sharpness) ? Math.max(0, Math.min(1, r.sharpness)) : 0,
          sceneCutScore: Number.isFinite(r.sceneCutScore) ? Math.max(0, Math.min(1, r.sceneCutScore)) : 0,
          shakeScore: Number.isFinite(r.shakeScore) ? Math.max(0, Math.min(1, r.shakeScore)) : 0,
          frozen: (r.frozenRatio ?? 0) > 0.5,
          blackFrame: (r.blackRatio ?? 0) > 0.5,
          overexposed: (r.overexposedRatio ?? 0) > 0.5,
        })));
      }
    } finally { v.removeAttribute("src"); v.load(); }
    base += len;
  }
  onProgress?.(1);
  return pts.sort((a, b) => a.time - b.time);
}
