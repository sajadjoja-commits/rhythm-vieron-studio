/** Add-media stays in viewport coordinates beside the fixed playhead. */
export interface AddButtonPlacementInput {
  viewportWidth: number;
  /** Button width (default 44px). */
  buttonWidth?: number;
  /** Gap from playhead to nearest button edge (default 74px). */
  gapPx?: number;
  /** Minimum padding from the viewport edge. */
  edgePadPx?: number;
}

export interface AddButtonPlacement {
  left: number;
  side: "left" | "right";
  gapToPlayhead: number;
}

export function getFixedAddButtonPlacement(input: AddButtonPlacementInput): AddButtonPlacement {
  const viewport = Math.max(0, input.viewportWidth);
  const playhead = viewport / 2;
  const left = Math.max(0, Math.min(playhead + (input.gapPx ?? 74), viewport - (input.buttonWidth ?? 44) - (input.edgePadPx ?? 14)));
  return { left, side: "right", gapToPlayhead: Math.max(0, left - playhead) };
}
