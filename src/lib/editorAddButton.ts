/**
 * Placement helper for the timeline's square add-media (+) button.
 *
 * The button must not sit on/next to the playhead ("cursor"). It is placed on
 * the opposite side of the playhead with a clear gap; only when there is not
 * enough room on that side does it flip to the other side, still keeping the
 * wider gap.
 */
export interface AddButtonPlacementInput {
  /** Playhead position in timeline pixels. */
  playheadPx: number;
  /** Width of the timeline content in pixels. */
  totalPx: number;
  /** Button width (default 44px). */
  buttonWidth?: number;
  /** Gap from playhead to nearest button edge (default 74px). */
  gapPx?: number;
  /** Minimum left padding inside timeline when possible. */
  edgePadPx?: number;
  /** Maximum left coordinate allowed for the button. */
  maxLeftPx?: number;
}

export interface AddButtonPlacement {
  left: number;
  side: "left" | "right";
  gapToPlayhead: number;
}

export function placeAddButtonOppositePlayhead(input: AddButtonPlacementInput): AddButtonPlacement {
  const {
    playheadPx,
    totalPx,
    buttonWidth = 44,
    gapPx = 74,
    edgePadPx = 8,
    maxLeftPx,
  } = input;
  const safeWidth = Math.max(1, buttonWidth);
  const safeGap = Math.max(0, gapPx);
  const maxLeft = Math.max(edgePadPx, maxLeftPx ?? totalPx + 14 - safeWidth);

  // Preferred side: left of the playhead (opposite the direction the playhead advances).
  const leftCandidate = playheadPx - safeGap - safeWidth;
  if (leftCandidate >= edgePadPx) {
    const left = Math.min(maxLeft, leftCandidate);
    return {
      left,
      side: "left",
      gapToPlayhead: Math.max(0, playheadPx - (left + safeWidth)),
    };
  }

  // No room on the left: place it to the right with the same wider gap.
  const rightCandidate = Math.min(maxLeft, Math.max(edgePadPx, playheadPx + safeGap));
  return {
    left: rightCandidate,
    side: "right",
    gapToPlayhead: Math.max(0, rightCandidate - playheadPx),
  };
}
