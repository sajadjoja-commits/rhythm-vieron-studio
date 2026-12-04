import { describe, it, expect } from "vitest";
import {
  MemoryLedger,
  estimateFrameBytes,
  frameCacheBudgetBytes,
  normalizeTier,
  previewScaleForTier,
} from "../memoryBudget";

const MB = 1024 * 1024;

describe("memory budget", () => {
  it("estimates RGBA frame bytes", () => {
    expect(estimateFrameBytes(1920, 1080)).toBe(1920 * 1080 * 4);
    expect(estimateFrameBytes(0, 0)).toBe(4);
  });

  it("returns conservative tier budgets and clamps against device RAM", () => {
    expect(normalizeTier("flagship")).toBe("flagship");
    expect(normalizeTier(undefined)).toBe("unknown");

    expect(frameCacheBudgetBytes("low")).toBe(32 * MB);
    expect(frameCacheBudgetBytes("high", 4000)).toBe(128 * MB); // 10% of 4GB = 400MB
    // 2GB device: 10% = 200MB > tier budget, so the tier wins.
    expect(frameCacheBudgetBytes("high", 2048)).toBe(128 * MB);
    // 1GB device: 10% = 100MB, still above the low tier.
    expect(frameCacheBudgetBytes("low", 1024)).toBe(32 * MB);
    // Very small device: 10% of 100MB = 10MB -> floor at 16MB.
    expect(frameCacheBudgetBytes("high", 100)).toBe(16 * MB);
  });

  it("drops a tier when memory size is unknown", () => {
    expect(previewScaleForTier("flagship", true).maxWidth).toBe(2560);
    expect(previewScaleForTier("flagship", false).maxWidth).toBe(1920);
    expect(previewScaleForTier("high", false).maxWidth).toBe(1280);
    expect(previewScaleForTier("low", false).maxWidth).toBe(960);
  });

  it("tracks reservations and rejects over-budget requests", () => {
    const ledger = new MemoryLedger(1000);
    expect(ledger.reserve(400)).toBe(true);
    expect(ledger.reserve(400)).toBe(true);
    expect(ledger.reserve(400)).toBe(false);
    expect(ledger.usedBytes).toBe(800);
    expect(ledger.peakBytes).toBe(800);
    expect(ledger.rejectedCount).toBe(1);
    ledger.release(300);
    expect(ledger.usedBytes).toBe(500);
    expect(ledger.utilization).toBeCloseTo(0.5, 6);
    ledger.reset();
    expect(ledger.usedBytes).toBe(0);
  });
});
