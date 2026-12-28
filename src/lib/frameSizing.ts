/**
 * Shared, bounded, aspect-ratio-preserving frame sizing for local video
 * understanding and motion analysis. Never upscales small sources; keeps the
 * long side at or below `maxSide` so phones never allocate large buffers.
 */

export const DIRECTOR_SAMPLE_MAX_SIDE = 160;

export function computeSampleDimensions(
  videoWidth: number,
  videoHeight: number,
  maxSide: number = DIRECTOR_SAMPLE_MAX_SIDE
): { width: number; height: number } {
  const safeW = Number.isFinite(videoWidth) && videoWidth > 0 ? videoWidth : 16;
  const safeH = Number.isFinite(videoHeight) && videoHeight > 0 ? videoHeight : 9;
  const safeMax = Math.max(2, maxSide);
  const scale = Math.min(1, safeMax / Math.max(safeW, safeH));
  return {
    width: Math.max(2, Math.round(safeW * scale)),
    height: Math.max(2, Math.round(safeH * scale)),
  };
}
