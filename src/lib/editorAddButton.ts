/** Add-media belongs after the last clip, never to the moving playhead. */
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
  const total = Math.max(0, input.totalPx);
  const left = total + Math.max(8, input.edgePadPx ?? 14);
  return { left, side: "right", gapToPlayhead: Math.max(0, left - input.playheadPx) };
}
