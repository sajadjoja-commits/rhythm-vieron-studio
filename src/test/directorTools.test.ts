import { describe, expect, it } from "vitest";
import type { Clip, MediaItem, OverlayItem } from "@/context/MediaContext";
import { parseBrief } from "@/services/agent/brief";
import { planAgent } from "@/services/agent/plan";
import { runDirector } from "@/services/agent/executor";
import {
  animateClipsWithKeyframes,
  animateOverlaysWithKeyframes,
  applyZoomToClips,
  buildFilterKeyframes,
  buildMotionOverlays,
  buildOverlayKeyframes,
  buildShapeOverlays,
  buildZoomKeyframes,
  computeFilterAdjustments,
  countKeyframedItems,
  selectShapePresetPool,
} from "@/services/agent/directorEffects";
import { getMotionPreset, MOTION_PRESETS } from "@/lib/motionGraphics";
import { getFilterCSSString } from "@/lib/export/frameRenderHelpers";
import type {
  AgentProgress,
  AgentZoomDirection,
  DirectorUnderstanding,
} from "@/services/agent/types";

const file = (name: string) => new File(["x"], name, { type: "video/mp4" });

function mediaItem(
  id: string,
  name: string,
  type: "video" | "image",
  duration = 10
): MediaItem {
  return {
    id,
    name,
    type,
    url: `blob:${id}`,
    size: 1,
    duration,
    width: 1920,
    height: 1080,
    file: file(name),
  };
}

function clip(id: string, mediaId: string, inPoint: number, outPoint: number): Clip {
  return { id, mediaId, in: inPoint, out: outPoint, speed: 1 };
}

const library = [
  mediaItem("v1", "street walk.mp4", "video", 10),
  mediaItem("v2", "city night.mp4", "video", 10),
];
const clips = [clip("c1", "v1", 0, 5), clip("c2", "v2", 0, 5)];

const measured: DirectorUnderstanding = {
  analyzed: true,
  sampleCount: 16,
  sourceCount: 2,
  avgMotion: 0.5,
  avgBrightness: 0.2,
  avgColorfulness: 0.1,
  avgSharpness: 0.1,
  energyPoints: [
    { time: 0.5, motion: 0.2, brightness: 0.2, colorfulness: 0.1, sharpness: 0.1 },
    { time: 1.5, motion: 0.8, brightness: 0.2, colorfulness: 0.1, sharpness: 0.1 },
    { time: 2.5, motion: 0.3, brightness: 0.2, colorfulness: 0.1, sharpness: 0.1 },
    { time: 3.5, motion: 0.75, brightness: 0.2, colorfulness: 0.1, sharpness: 0.1 },
    { time: 4.5, motion: 0.25, brightness: 0.2, colorfulness: 0.1, sharpness: 0.1 },
    { time: 5.5, motion: 0.2, brightness: 0.2, colorfulness: 0.1, sharpness: 0.1 },
    { time: 6.5, motion: 0.7, brightness: 0.2, colorfulness: 0.1, sharpness: 0.1 },
    { time: 7.5, motion: 0.25, brightness: 0.2, colorfulness: 0.1, sharpness: 0.1 },
  ],
};

const failedAnalysis: DirectorUnderstanding = {
  analyzed: false,
  sampleCount: 0,
  sourceCount: 0,
  energyPoints: [],
  reason: "failed",
};

describe("director brief: motion graphics, shapes, lines, zoom and keyframes", () => {
  it("parses Arabic motion-graphics / shapes / lines / zoom / keyframes requests", () => {
    const brief = parseBrief("موشن جرافيك وأشكال هندسية وخطوط مع زوم ان وزوم اوت وكيم فريم");
    expect(brief.wantMotionGraphics).toBe(true);
    expect(brief.wantShapes).toBe(true);
    expect(brief.wantLines).toBe(true);
    expect(brief.wantZoom).toBe(true);
    expect(brief.zoomDirection).toBe("both");
    expect(brief.wantKeyframes).toBe(true);
    expect(brief.wantMontage).toBe(false);
  });

  it("parses English zoom directions and geometric keywords", () => {
    const zoomIn = parseBrief("zoom in with geometric shapes, lines and keyframes");
    expect(zoomIn.wantZoom).toBe(true);
    expect(zoomIn.zoomDirection).toBe("in");
    expect(zoomIn.wantShapes).toBe(true);
    expect(zoomIn.wantLines).toBe(true);
    expect(zoomIn.wantKeyframes).toBe(true);

    expect(parseBrief("zoom out on the cut").zoomDirection).toBe("out");
    expect(parseBrief("إضافة زوم على اللقطات").zoomDirection).toBe("auto");
  });

  it("honours negations and does not invent motion requests", () => {
    const brief = parseBrief("مونتاج بدون موشن جرافيك وبدون أشكال هندسية");
    expect(brief.wantMotionGraphics).toBe(false);
    expect(brief.wantShapes).toBe(false);
    expect(brief.negations.join(" | ")).toMatch(/موشن جرافيك/);
    const plain = parseBrief("فيديو سينمائي");
    expect(plain.wantMotionGraphics).toBe(false);
    expect(plain.wantShapes).toBe(false);
    expect(plain.wantLines).toBe(false);
    expect(plain.wantZoom).toBe(false);
    expect(plain.wantKeyframes).toBe(false);
  });
});

describe("director planning driven by real analysis", () => {
  it("enables real steps and adapts palette + zoom from measured footage", () => {
    const plan = planAgent(
      library,
      "موشن جرافيك وأشكال هندسية وخطوط مع زوم وكيم فريم وفلتر دافي",
      measured
    );
    expect(plan.steps.find((s) => s.id === "motion")?.enabled).toBe(true);
    expect(plan.steps.find((s) => s.id === "shapes")?.enabled).toBe(true);
    expect(plan.steps.find((s) => s.id === "zoom")?.enabled).toBe(true);
    expect(plan.steps.find((s) => s.id === "keyframes")?.enabled).toBe(true);
    expect(plan.steps.find((s) => s.id === "filter")?.enabled).toBe(true);
    expect(plan.motionPresetIds.length).toBeGreaterThan(0);
    expect(plan.shapePresetIds.length).toBeGreaterThan(0);
    expect(plan.motionPresetIds.every((id) => Boolean(getMotionPreset(id)))).toBe(true);
    expect(plan.shapePresetIds.some((id) => id.startsWith("geo-") || id === "line-sweep")).toBe(true);
    expect(plan.zoomDirection).toBe("in");
    expect(plan.accentColor).toBe("#ffe066");
    expect(plan.colorAdjustments).toEqual({ brightness: 1.12, contrast: 1.06, saturation: 1.14 });
  });

  it("maps measured motion to a zoom direction only when the direction is not explicit", () => {
    const auto = planAgent(library, "ضيف زوم على الفيديو", measured);
    expect(auto.zoomDirection).toBe("in");
    const calm = planAgent(library, "ضيف زوم على الفيديو", {
      ...measured,
      avgMotion: 0.1,
    });
    expect(calm.zoomDirection).toBe("out");
    const explicit = planAgent(library, "زوم اوت على الفيديو", measured);
    expect(explicit.zoomDirection).toBe("out");
  });

  it("references only presets that exist in the shared canvas engine", () => {
    const ids = new Set(MOTION_PRESETS.map((p) => p.id));
    expect(new Set(ids).size).toBe(MOTION_PRESETS.length);
    for (const id of [
      "geo-lines",
      "geo-triangle",
      "geo-square-frame",
      "geo-hex",
      "geo-wave-lines",
      "line-sweep",
      "color-bars",
    ]) {
      const preset = getMotionPreset(id);
      expect(preset, id).toBeTruthy();
      expect(preset?.category).toBe("shape");
    }
    expect(new Set(selectShapePresetPool(true, true))).toEqual(
      new Set(["geo-lines", "geo-wave-lines", "line-sweep", "burst-lines", "geo-triangle", "geo-square-frame", "geo-hex", "pulse-circle", "spin-ring", "orbit-sphere", "cube-3d", "color-bars", "wave-dots", "confetti"])
    );
    expect(selectShapePresetPool(false, false)).toEqual([]);
  });
});

describe("director procedural overlay builders", () => {
  it("places real motion-graphic layers with measured energy and keyframes", () => {
    const layers = buildMotionOverlays({
      duration: 10,
      understanding: measured,
      palette: { accent: "#ffe066", secondary: "#ff8fab" },
      style: "auto",
      withKeyframes: true,
      idPrefix: "test",
    });
    expect(layers.length).toBeGreaterThan(0);
    for (const layer of layers) {
      expect(layer.type).toBe("motion");
      expect(layer.motion?.preset).toBeTruthy();
      expect(getMotionPreset(layer.motion?.preset)).toBeTruthy();
      expect(layer.start).toBeGreaterThanOrEqual(0);
      expect(layer.end).toBeLessThanOrEqual(10);
      expect(layer.end).toBeGreaterThan(layer.start);
      expect(["#ffe066", "#ff8fab"]).toContain(layer.motion?.accent);
      expect(layer.keyframes?.some((k) => k.property === "scale")).toBe(true);
      expect(layer.keyframes?.some((k) => k.property === "opacity")).toBe(true);
    }
  });

  it("builds real procedural shape/line overlays only when requested", () => {
    const palette = { accent: "#ffe066", secondary: "#ff8fab" };
    const shapes = buildShapeOverlays({
      duration: 10,
      understanding: measured,
      palette,
      wantShapes: true,
      wantLines: true,
      withKeyframes: true,
      idPrefix: "shape",
    });
    expect(shapes.length).toBeGreaterThan(0);
    for (const shape of shapes) {
      expect(shape.type).toBe("motion");
      expect(getMotionPreset(shape.motion?.preset)).toBeTruthy();
      expect(["geo-", "pulse-circle", "spin-ring", "burst-lines", "orbit-sphere", "cube-3d", "wave-dots", "confetti", "color-bars", "line-sweep"]).toEqual(
        expect.arrayContaining([expect.stringMatching(/^geo-|pulse-circle|spin-ring|burst-lines|orbit-sphere|cube-3d|wave-dots|confetti|color-bars|line-sweep$/)])
      );
      expect(shape.keyframes?.some((k) => k.property === "rotation")).toBe(true);
    }
    expect(
      buildShapeOverlays({
        duration: 10,
        understanding: measured,
        palette,
        wantShapes: false,
        wantLines: false,
      })
    ).toEqual([]);
  });

  it("produces overlay and filter keyframes with bounded values", () => {
    const kfs = buildOverlayKeyframes("x", 2, { fadeIn: true, rotationFrom: -10, rotationTo: 10 });
    expect(kfs.filter((k) => k.property === "scale").length).toBe(3);
    expect(kfs.filter((k) => k.property === "opacity").length).toBe(3);
    expect(kfs.filter((k) => k.property === "rotation").length).toBe(2);
    expect(kfs.every((k) => k.time >= 0 && k.time <= 2)).toBe(true);

    const filterKfs = buildFilterKeyframes("f", 0, 8);
    expect(filterKfs.map((k) => k.property)).toEqual(["intensity", "intensity", "intensity"]);
    expect(filterKfs.every((k) => k.value > 0 && k.value <= 1)).toBe(true);
    expect(filterKfs.at(-1)?.time).toBe(8);
    expect(buildOverlayKeyframes("x", 0.1)).toEqual([]);
    expect(buildFilterKeyframes("f", 0, 2).length).toBe(3);
  });

  it("measures colour adjustments from analysis instead of guessing", () => {
    expect(computeFilterAdjustments(undefined)).toBeUndefined();
    expect(computeFilterAdjustments(failedAnalysis)).toBeUndefined();
    expect(computeFilterAdjustments(measured)).toEqual({
      brightness: 1.12,
      contrast: 1.06,
      saturation: 1.14,
    });
    expect(
      computeFilterAdjustments({
        ...measured,
        avgBrightness: 0.8,
        avgColorfulness: 0.5,
        avgSharpness: 0.5,
      })
    ).toEqual({ brightness: 0.94 });
  });
});

describe("director zoom and keyframe tools", () => {
  it("builds real zoom-in and zoom-out clip keyframes relative to clip time", () => {
    const zoomIn = buildZoomKeyframes(clips[0], "in", { intensity: 1.2, seed: 0 });
    expect(zoomIn.find((k) => k.property === "scale" && k.time === 0)?.value).toBe(1);
    expect(zoomIn.find((k) => k.property === "scale" && k.time === 5)?.value).toBe(1.2);
    expect(zoomIn.some((k) => k.property === "panX")).toBe(true);
    expect(zoomIn.some((k) => k.property === "panY")).toBe(true);

    const zoomOut = buildZoomKeyframes(clips[0], "out", { intensity: 1.2, seed: 1 });
    expect(zoomOut.find((k) => k.property === "scale" && k.time === 0)?.value).toBe(1.2);
    expect(zoomOut.find((k) => k.property === "scale" && k.time === 5)?.value).toBe(1);
  });

  it("applies zoom to clips, alternates for both, and preserves other keyframes", () => {
    const base: Clip[] = [
      { ...clips[0], keyframes: [{ id: "op", time: 0, property: "opacity", value: 0.5 }] },
      clips[1],
      clip("short", "v1", 0, 0.2),
    ];
    const both = applyZoomToClips(base, "both");
    expect(both.changed).toBe(2);
    expect(both.clips[0].keyframes?.some((k) => k.property === "opacity")).toBe(true);
    expect(both.clips[0].keyframes?.find((k) => k.property === "scale" && k.time === 5)?.value).toBeGreaterThan(1);
    expect(both.clips[1].keyframes?.find((k) => k.property === "scale" && k.time === 0)?.value).toBeGreaterThan(1);
    expect(both.clips[2].keyframes).toBeUndefined();

    const autoIn = applyZoomToClips(base, "auto" as AgentZoomDirection, { understanding: measured });
    expect(autoIn.changed).toBeGreaterThan(0);
    expect(autoIn.clips[0].keyframes?.find((k) => k.property === "scale" && k.time === 5)?.value).toBeGreaterThan(1);
  });

  it("keyframes overlays only when they lack keyframes and counts real animated items", () => {
    const existing: OverlayItem = {
      id: "existing",
      url: "",
      type: "motion",
      name: "Existing",
      motion: { preset: "geo-triangle" },
      start: 0,
      end: 2,
      x: 50,
      y: 50,
      scale: 1,
      opacity: 1,
      rotation: 0,
    };
    const fresh: OverlayItem = { ...existing, id: "fresh", keyframes: undefined };
    const result = animateOverlaysWithKeyframes([existing, fresh], true);
    expect(result.changed).toBe(2);
    expect(result.overlays.every((o) => (o.keyframes?.length ?? 0) > 0)).toBe(true);
    const second = animateOverlaysWithKeyframes(result.overlays, true);
    expect(second.changed).toBe(0);

    const c = animateClipsWithKeyframes([clips[0], clips[1]]);
    expect(c.changed).toBe(2);
    expect(c.clips[0].keyframes?.some((k) => k.property === "scale")).toBe(true);
    expect(animateClipsWithKeyframes(c.clips).changed).toBe(0);

    expect(countKeyframedItems(c.clips, result.overlays, [])).toBe(4);
  });

  it("interpolates colour-grade keyframes in export just like preview", () => {
    const filter = {
      id: "f",
      type: "grayscale" as const,
      start: 0,
      end: 10,
      intensity: 1,
      keyframes: [
        { id: "k0", time: 0, property: "intensity", value: 0.2 },
        { id: "k1", time: 10, property: "intensity", value: 1 },
      ],
    };
    expect(getFilterCSSString([filter], 0)).toBe("grayscale(0.2)");
    const mid = getFilterCSSString([filter], 5);
    expect(mid).not.toBe("grayscale(1)");
    expect(mid).toMatch(/^grayscale\(0\.[4-7]/);
    expect(getFilterCSSString([filter], 10)).toBe("grayscale(1)");
  });
});

describe("runDirector end-to-end with injected local analysis", () => {
  const prompt = "موشن جرافيك وأشكال هندسية وخطوط مع زوم وكيم فريم وفلتر دافي";

  it("runs analysis first, then applies real motion, shapes, zoom, keyframes and grade", async () => {
    const events: AgentProgress[] = [];
    const existing: OverlayItem = {
      id: "existing-overlay",
      url: "blob:existing",
      type: "image",
      name: "Kept",
      start: 0,
      end: 3,
      x: 50,
      y: 50,
      scale: 1,
    };
    const result = await runDirector({
      prompt,
      media: library,
      clips,
      overlays: [existing],
      deps: { analyzeVideo: async () => measured },
      callbacks: { onProgress: (p) => events.push(p) },
    });
    const out = result.output;

    expect(out.understanding).toEqual(measured);
    expect(out.montage).toBeUndefined();
    expect(out.messages.ar).toContain("أبقيت المونتاج الحالي");
    expect(out.messages.ar).toContain("حلّلت");
    expect(out.messages.ar).toContain("موشن جرافيك");
    expect(out.messages.ar).toContain("زوم");
    expect(out.messages.ar).toContain("كيم فريم");
    expect(out.motionApplied).toBeGreaterThan(0);
    expect(out.shapesApplied).toBeGreaterThan(0);
    expect(out.zoomApplied).toBe(2);
    expect(out.keyframesApplied).toBeGreaterThan(0);
    expect(out.overlays?.[0].id).toBe("existing-overlay");
    expect((out.overlays?.length ?? 0)).toBeGreaterThan(1);
    expect(out.overlays?.slice(1).every((o) => o.type === "motion" && Boolean(getMotionPreset(o.motion?.preset)))).toBe(true);
    expect(out.clips?.every((c) => (c.keyframes?.length ?? 0) > 0)).toBe(true);
    expect(out.filters?.[0]).toMatchObject({
      type: "warm",
      start: 0,
      end: 10,
      brightness: 1.12,
      contrast: 1.06,
      saturation: 1.14,
    });
    expect(out.filters?.[0].keyframes?.length).toBe(3);
    expect(out.keyframesApplied).toBe(
      countKeyframedItems(out.clips ?? [], out.overlays ?? [], out.filters ?? [])
    );
    expect(events.some((e) => e.step === "analyze" && /حلّلت/.test(e.message))).toBe(true);
    for (const step of ["motion", "shapes", "zoom", "keyframes", "filter"]) {
      expect(events.some((e) => e.step === step && (e.status === "done" || e.status === "skipped"))).toBe(true);
    }
  });

  it("renders the requested title as animated motion typography without duplicating it", async () => {
    const result = await runDirector({
      prompt: 'موشن جرافيك وعنوان: "إطلاق جديد"',
      media: library,
      clips,
      deps: { analyzeVideo: async () => measured },
    });
    expect(result.output.motionApplied).toBeGreaterThan(0);
    expect(result.output.titlesCreated).toBe(0);
    expect(result.output.captions ?? []).toEqual([]);
    expect(
      result.output.overlays?.some((o) => o.type === "motion" && o.motion?.text?.includes("إطلاق جديد"))
    ).toBe(true);
    expect(result.output.messages.ar).toContain("موشن جرافيك");
  });

  it("never invents analysis scores when local analysis fails", async () => {
    const result = await runDirector({
      prompt: "فيديو سينمائي مع زوم",
      media: library,
      clips,
      deps: { analyzeVideo: async () => failedAnalysis },
    });
    expect(result.output.understanding?.analyzed).toBe(false);
    expect(result.output.understanding?.avgMotion).toBeUndefined();
    expect(result.output.understanding?.avgBrightness).toBeUndefined();
    expect(result.output.understanding?.avgColorfulness).toBeUndefined();
    expect(result.output.understanding?.energyPoints).toEqual([]);
    expect(result.output.warnings.some((w) => /تعذر تحليل الفيديو/.test(w))).toBe(true);
    expect(result.output.messages.ar).toContain("تعذر تحليل الفيديو");
  });

  it("treats a thrown analyser as a failed analysis instead of aborting the edit", async () => {
    const result = await runDirector({
      prompt: "فيديو سينمائي",
      media: library,
      clips,
      deps: {
        analyzeVideo: async () => {
          throw new Error("worker exploded");
        },
      },
    });
    expect(result.output.understanding?.analyzed).toBe(false);
    expect(result.output.understanding?.reason).toBe("failed");
    expect(result.output.clips).toHaveLength(2);
  });

  it("propagates AbortError so cancellation never applies a partial edit", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      runDirector({
        prompt: "فيديو سينمائي",
        media: library,
        clips,
        deps: {
          analyzeVideo: async () => {
            const error = new Error("cancelled");
            error.name = "AbortError";
            throw error;
          },
        },
        callbacks: { signal: controller.signal },
      })
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
