import { describe, it, expect } from "vitest";
import { describeUnderstanding, suggestFromUnderstanding } from "@/services/agent/videoUnderstanding";
import { READY_MOTION_ASSETS } from "@/lib/motionAssets";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

describe("pre-montage video understanding explanations", () => {
  const base = {
    analyzed: true,
    sampleCount: 12,
    sourceCount: 2,
    avgMotion: 0.5,
    avgBrightness: 0.5,
    avgColorfulness: 0.4,
    avgSharpness: 0.6,
    avgFaceScore: 0.05,
    energyPoints: [
      { time: 1, motion: 0.2, brightness: 0.5 },
      { time: 4.5, motion: 0.7, brightness: 0.6 },
    ],
  };

  it("describes measured metrics in Arabic and English", () => {
    const ar = describeUnderstanding(base, "ar");
    const en = describeUnderstanding(base, "en");
    expect(ar).toContain("12");
    expect(ar).toContain("50%");
    expect(en).toContain("12");
    expect(en).toContain("motion 50%");
  });

  it("produces suggestions grounded in the measured values", () => {
    const ids = suggestFromUnderstanding(base).map((s) => s.id);
    expect(ids).toContain("energetic-cut");
    expect(ids).toContain("hook-moment");
    expect(ids).not.toContain("calm-cut");
    expect(ids).not.toContain("low-brightness");
  });

  it("suggests longer shots for calm footage and brightness lift for dark footage", () => {
    const ids = suggestFromUnderstanding({
      ...base,
      avgMotion: 0.1,
      avgBrightness: 0.2,
      avgFaceScore: 0.3,
      energyPoints: [{ time: 0.5, motion: 0.1, brightness: 0.2 }],
    }).map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining(["calm-cut", "low-brightness", "faces-present"]));
    expect(ids).not.toContain("hook-moment");
  });

  it("returns nothing when analysis did not run (no fabricated advice)", () => {
    expect(suggestFromUnderstanding(undefined)).toEqual([]);
    expect(
      suggestFromUnderstanding({ analyzed: false, sampleCount: 0, sourceCount: 0, energyPoints: [], reason: "failed" })
    ).toEqual([]);
    expect(describeUnderstanding({ analyzed: false, sampleCount: 0, sourceCount: 0, energyPoints: [] }, "en")).toBeNull();
  });
});

describe("ready-made bundled motion assets", () => {
  it("ships every referenced local asset with a valid SVG file", () => {
    expect(READY_MOTION_ASSETS.length).toBeGreaterThanOrEqual(8);
    for (const asset of READY_MOTION_ASSETS) {
      expect(asset.url.startsWith("/motion/")).toBe(true);
      expect(asset.url.startsWith("http")).toBe(false);
      const file = resolve(process.cwd(), "public", asset.url.replace(/^\//, ""));
      expect(existsSync(file)).toBe(true);
      const svg = readFileSync(file, "utf8");
      expect(svg).toContain("<svg");
      expect(svg).toContain(`width="${asset.width}"`);
      expect(svg).toContain(`height="${asset.height}"`);
      // Only the SVG XML namespace may use a URL; assets must not fetch anything.
      expect(svg.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, "")).not.toMatch(/https?:\/\//i);
    }
  });

  it("has unique ids and local names in both languages", () => {
    const ids = READY_MOTION_ASSETS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const asset of READY_MOTION_ASSETS) {
      expect(asset.name.length).toBeGreaterThan(0);
      expect(asset.nameEn.length).toBeGreaterThan(0);
    }
  });
});
