/**
 * Pure placement helpers shared by the local motion director and the editing
 * director's motion/shape builders.
 *
 * - Footage-moment suitability: black, frozen, blown-out or shaky measured
 *   moments are never used for overlays when real measurements exist.
 * - Face-safe placement: when on-device neural face boxes were measured, text
 *   and shapes move away from faces instead of covering them.
 *
 * No fabrication: callers pass only measured values; missing values are treated
 * as unknown (neutral), not as bad moments.
 */

export interface FaceBoxLike {
  time: number;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
}

export interface EnergyPointLike {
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

export interface BoxSizeNorm {
  /** Overlay width as a fraction of the frame width (0..1). */
  w: number;
  /** Overlay height as a fraction of the frame height (0..1). */
  h: number;
}

export interface PlacementPoint {
  x: number;
  y: number;
}

export interface FaceSafePlacement extends PlacementPoint {
  /** True when the chosen spot has less face overlap than the preferred spot. */
  avoided: boolean;
  /** Normalised overlap area left after placement (0 = clear of faces). */
  overlap: number;
}

const MOMENT_SHAKE_LIMIT = 0.55;
const FACE_CONFIDENCE_FLOOR = 0.2;
const DEFAULT_FACE_TOLERANCE_SEC = 0.8;
const FACE_MARGIN_NORM = 0.04;

/**
 * True when a measured moment is usable for an overlay. Unknown optional
 * measurements are treated as usable; measured black/frozen/overexposed or
 * very shaky moments are not.
 */
export function isUsableFootageMoment(point: EnergyPointLike | undefined | null): boolean {
  if (!point) return false;
  if (!Number.isFinite(point.time)) return false;
  if (point.blackFrame || point.frozen || point.overexposed) return false;
  const shake = Number.isFinite(point.shakeScore) ? Math.max(0, Math.min(1, point.shakeScore as number)) : 0;
  if (shake > MOMENT_SHAKE_LIMIT) return false;
  const brightness = Number.isFinite(point.brightness) ? point.brightness : 0.5;
  // Effectively black/white-free frames can still be pinned down by brightness
  // even when the worker did not mark them, but do not reject normal footage.
  if (brightness <= 0.01 || brightness >= 0.995) return false;
  return true;
}

/** Higher is better; returns -Infinity for unusable measured moments. */
export function scoreFootageMoment(point: EnergyPointLike | undefined | null): number {
  if (!isUsableFootageMoment(point)) return -Infinity;
  const p = point as EnergyPointLike;
  const motion = Math.max(0, Math.min(1, Number.isFinite(p.motion) ? p.motion : 0));
  const sharpness = Math.max(0, Math.min(1, Number.isFinite(p.sharpness) ? (p.sharpness as number) : 0.5));
  const color = Math.max(0, Math.min(1, Number.isFinite(p.colorfulness) ? (p.colorfulness as number) : 0.5));
  const shake = Math.max(0, Math.min(1, Number.isFinite(p.shakeScore) ? (p.shakeScore as number) : 0));
  const cut = Math.max(0, Math.min(1, Number.isFinite(p.sceneCutScore) ? (p.sceneCutScore as number) : 0));
  const cutBoost = cut >= 0.42 ? 0.35 : 0;
  return motion * 0.45 + sharpness * 0.2 + color * 0.08 + cutBoost - shake * 0.35;
}

/** Neural face boxes close to a timeline moment, ignoring tiny-confidence boxes. */
export function facesNearTime(
  faces: readonly FaceBoxLike[] | undefined,
  time: number,
  toleranceSec: number = DEFAULT_FACE_TOLERANCE_SEC
): FaceBoxLike[] {
  if (!faces || faces.length === 0 || !Number.isFinite(time)) return [];
  const out: FaceBoxLike[] = [];
  for (const face of faces) {
    if (!Number.isFinite(face.time)) continue;
    if (!(face.confidence > FACE_CONFIDENCE_FLOOR)) continue;
    if (Math.abs(face.time - time) > toleranceSec) continue;
    if (!(face.width > 0) || !(face.height > 0)) continue;
    out.push(face);
  }
  return out;
}

interface RectNorm {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function rectOverlapArea(a: RectNorm, b: RectNorm): number {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

function clampCenter(value: number, half: number): number {
  if (half >= 0.5) return 0.5;
  return Math.max(half, Math.min(1 - half, value));
}

function overlayRect(point: PlacementPoint, box: BoxSizeNorm): RectNorm {
  const halfW = Math.max(0, Math.min(0.49, box.w / 2));
  const halfH = Math.max(0, Math.min(0.49, box.h / 2));
  const cx = clampCenter(point.x / 100, halfW);
  const cy = clampCenter(point.y / 100, halfH);
  return { left: cx - halfW, top: cy - halfH, right: cx + halfW, bottom: cy + halfH };
}

function faceRect(face: FaceBoxLike): RectNorm {
  const x = Math.max(0, Math.min(1, face.x));
  const y = Math.max(0, Math.min(1, face.y));
  const w = Math.max(0, Math.min(1, face.width));
  const h = Math.max(0, Math.min(1, face.height));
  return {
    left: x - FACE_MARGIN_NORM,
    top: y - FACE_MARGIN_NORM,
    right: x + w + FACE_MARGIN_NORM,
    bottom: y + h + FACE_MARGIN_NORM,
  };
}

function totalOverlap(point: PlacementPoint, box: BoxSizeNorm, faces: readonly FaceBoxLike[]): number {
  if (faces.length === 0) return 0;
  const rect = overlayRect(point, box);
  let sum = 0;
  for (const face of faces) sum += rectOverlapArea(rect, faceRect(face));
  return sum;
}

const SAFE_CANDIDATES: readonly PlacementPoint[] = [
  { x: 50, y: 18 },
  { x: 50, y: 84 },
  { x: 24, y: 50 },
  { x: 76, y: 50 },
  { x: 50, y: 50 },
  { x: 18, y: 18 },
  { x: 82, y: 18 },
  { x: 18, y: 82 },
  { x: 82, y: 82 },
  { x: 34, y: 84 },
  { x: 66, y: 84 },
  { x: 34, y: 16 },
  { x: 66, y: 16 },
];

/**
 * Chooses a position close to `preferred` that avoids measured face boxes.
 * When no faces are given (for example when neural detection did not run)
 * the preferred spot is returned unchanged, honestly.
 */
export function pickFaceSafePosition(
  preferred: PlacementPoint,
  faces: readonly FaceBoxLike[] | undefined,
  box: BoxSizeNorm,
  candidates: readonly PlacementPoint[] = SAFE_CANDIDATES
): FaceSafePlacement {
  const safePreferred: PlacementPoint = {
    x: Math.max(0, Math.min(100, Number.isFinite(preferred.x) ? preferred.x : 50)),
    y: Math.max(0, Math.min(100, Number.isFinite(preferred.y) ? preferred.y : 50)),
  };
  if (!faces || faces.length === 0) {
    return { ...safePreferred, avoided: false, overlap: 0 };
  }
  const initialOverlap = totalOverlap(safePreferred, box, faces);
  if (initialOverlap <= 1e-6) {
    return { ...safePreferred, avoided: false, overlap: 0 };
  }

  let bestPoint = safePreferred;
  let bestOverlap = initialOverlap;
  const ordered = candidates
    .map((c) => ({
      c,
      dist: Math.abs(c.x - safePreferred.x) + Math.abs(c.y - safePreferred.y),
    }))
    .sort((a, b) => a.dist - b.dist)
    .map((entry) => entry.c);
  for (const candidate of ordered) {
    const overlap = totalOverlap(candidate, box, faces);
    if (overlap < bestOverlap - 1e-6) {
      bestOverlap = overlap;
      bestPoint = { ...candidate };
      if (bestOverlap <= 1e-6) break;
    }
  }
  return {
    x: bestPoint.x,
    y: bestPoint.y,
    avoided: bestOverlap < initialOverlap - 1e-6,
    overlap: Number(bestOverlap.toFixed(5)),
  };
}

/** Size estimates for face-safe placement of text vs procedural shapes. */
export const TEXT_OVERLAY_BOX: BoxSizeNorm = { w: 0.56, h: 0.18 };
export const SHAPE_OVERLAY_BOX: BoxSizeNorm = { w: 0.24, h: 0.24 };
export const STICKER_OVERLAY_BOX: BoxSizeNorm = { w: 0.16, h: 0.16 };
