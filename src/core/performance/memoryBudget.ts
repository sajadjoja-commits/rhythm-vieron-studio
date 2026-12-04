/**
 * Vireon Shared Core — Memory budget
 * ==================================
 *
 * Turns a device tier into safe preview/export limits. The numbers are
 * deliberately conservative and are clamped against the reported memory so a
 * "flagship" label on a constrained device cannot allocate more than the
 * process can hold.
 */

import type { PerformanceTier } from "@/core/platform/capabilities";

export type MemoryTier = PerformanceTier;

const TIER_FRAME_CACHE_MB: Record<MemoryTier, number> = {
  low: 32,
  medium: 64,
  high: 128,
  flagship: 192,
  unknown: 48,
};

const TIER_PREVIEW: Record<MemoryTier, { scale: number; maxWidth: number; maxHeight: number }> = {
  low: { scale: 0.5, maxWidth: 960, maxHeight: 960 },
  medium: { scale: 0.75, maxWidth: 1280, maxHeight: 1280 },
  high: { scale: 1, maxWidth: 1920, maxHeight: 1920 },
  flagship: { scale: 1, maxWidth: 2560, maxHeight: 2560 },
  unknown: { scale: 0.5, maxWidth: 960, maxHeight: 960 },
};

/** Bytes of one decoded RGBA frame. */
export function estimateFrameBytes(width: number, height: number, bytesPerPixel = 4): number {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const bpp = Math.max(1, Math.floor(bytesPerPixel));
  return w * h * bpp;
}

export function normalizeTier(tier: PerformanceTier | undefined): MemoryTier {
  if (tier === "low" || tier === "medium" || tier === "high" || tier === "flagship") {
    return tier;
  }
  return "unknown";
}

/**
 * Frame-cache budget in bytes. `totalMemoryMB` is clamped to a fraction of the
 * device's reported RAM; when memory is unknown we only use the tier value.
 */
export function frameCacheBudgetBytes(
  tier: PerformanceTier | undefined,
  totalMemoryMB = 0
): number {
  const normalized = normalizeTier(tier);
  const tierBytes = TIER_FRAME_CACHE_MB[normalized] * 1024 * 1024;
  if (totalMemoryMB > 0) {
    const deviceCap = Math.floor(totalMemoryMB * 1024 * 1024 * 0.1);
    return Math.max(16 * 1024 * 1024, Math.min(tierBytes, deviceCap));
  }
  return tierBytes;
}

/**
 * Preview render scale. If the device memory size is unknown we drop one tier
 * instead of assuming the best case.
 */
export function previewScaleForTier(
  tier: PerformanceTier | undefined,
  memoryKnown: boolean
): { scale: number; maxWidth: number; maxHeight: number } {
  let normalized = normalizeTier(tier);
  if (!memoryKnown) {
    normalized = normalized === "flagship" ? "high" : normalized === "high" ? "medium" : "low";
  }
  return { ...TIER_PREVIEW[normalized] };
}

/** Tracks reserved bytes against a hard limit (e.g. a decode pool). */
export class MemoryLedger {
  private readonly limit: number;
  private used = 0;
  private peak = 0;
  private rejected = 0;

  constructor(limitBytes: number) {
    this.limit = Math.max(0, Math.floor(limitBytes));
  }

  get limitBytes(): number {
    return this.limit;
  }

  get usedBytes(): number {
    return this.used;
  }

  get peakBytes(): number {
    return this.peak;
  }

  get rejectedCount(): number {
    return this.rejected;
  }

  /** Returns false (and records a rejection) when the reservation would overflow. */
  reserve(bytes: number): boolean {
    const size = Math.max(0, Math.ceil(bytes));
    if (this.used + size > this.limit) {
      this.rejected++;
      return false;
    }
    this.used += size;
    if (this.used > this.peak) this.peak = this.used;
    return true;
  }

  release(bytes: number): void {
    const size = Math.max(0, Math.ceil(bytes));
    this.used = Math.max(0, this.used - size);
  }

  reset(): void {
    this.used = 0;
    this.peak = 0;
    this.rejected = 0;
  }

  get utilization(): number {
    return this.limit > 0 ? this.used / this.limit : 0;
  }
}
