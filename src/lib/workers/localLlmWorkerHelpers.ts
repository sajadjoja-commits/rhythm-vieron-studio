/**
 * Small pure helpers kept outside the heavy worker module so they can be
 * imported by lightweight tests without loading transformers.js.
 */

/** Normalises model output: preserves real text, strips NULs, trims edges. */
export function normalizeLlmOutput(text: string): string {
  if (!text) return "";
  return String(text).split("\u0000").join("").trim();
}
