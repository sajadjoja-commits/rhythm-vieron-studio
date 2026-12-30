/**
 * Placement helper for the timeline's add-media (+) button.
 *
 * The button belongs at the end of the clip strip, right after the last clip,
 * so it stays in one predictable place instead of jumping around the playhead.
 */
export interface AddButtonAtTrackEndInput {
  /** Width of the clips track in pixels. */
  totalPx: number;
  /** Gap between the last clip and the button (default 12px). */
  gapPx?: number;
  /** Button width (default 44px). */
  buttonWidth?: number;
}

export interface AddButtonAtTrackEndPlacement {
  left: number;
  width: number;
  /** Distance from the end of the last clip to the button's left edge. */
  gapFromTrackEnd: number;
}

export function placeAddButtonAtTrackEnd(input: AddButtonAtTrackEndInput): AddButtonAtTrackEndPlacement {
  const { totalPx, gapPx = 12, buttonWidth = 44 } = input;
  const safeTrackEnd = Number.isFinite(totalPx) ? Math.max(0, totalPx) : 0;
  const safeGap = Number.isFinite(gapPx) ? Math.max(0, gapPx) : 12;
  const safeWidth = Number.isFinite(buttonWidth) ? Math.max(1, buttonWidth) : 44;
  return {
    left: safeTrackEnd + safeGap,
    width: safeWidth,
    gapFromTrackEnd: safeGap,
  };
}
