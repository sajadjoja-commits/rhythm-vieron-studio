import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Clip, MediaItem } from "@/context/MediaContext";
import { computeSegmentScore, type Segment } from "@/lib/autoMontage";
import { computeSampleDimensions } from "@/lib/frameSizing";
import {
  facesNearTime,
  isUsableFootageMoment,
  pickFaceSafePosition,
  scoreFootageMoment,
  SHAPE_OVERLAY_BOX,
  TEXT_OVERLAY_BOX,
} from "@/lib/motionPlacement";
import { directMotion, type EnergyPoint } from "@/lib/motionDirector";
import { getMotionPreset } from "@/lib/motionGraphics";
import {
  buildMotionOverlays,
  buildShapeOverlays,
  pickOverlayTimes,
} from "@/services/agent/directorEffects";
import { parseBrief, parseMotionPresetHints, parseMotionStyleHint } from "@/services/agent/brief";
import { normalizeArabic } from "@/services/agent/text";
import { planAgent } from "@/services/agent/plan";
import { runDirector } from "@/services/agent/executor";
import {
  describeFaceStatus,
  describeUnderstanding,
} from "@/services/agent/videoUnderstanding";
import type {
  AgentEnergyPoint,
  AgentFaceObservation,
  DirectorUnderstanding,
} from "@/services/agent/types";

const file = (name: string) => new File(["x"], name, { type: "video/mp4" });

function mediaItem(id: string, name: string, type: "video" | "image", duration = 10): MediaItem {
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
  mediaItem("v1", "street.mp4", "video", 10),
  mediaItem("v2", "night.mp4", "video", 10),
];
const clips = [clip("c1", "v1", 0, 5), clip("c2", "v2", 0, 5)];

const measuredPoints: AgentEnergyPoint[] = [
  { time: 0.5, motion: 0.2, brightness: 0.5, colorfulness: 0.4, sharpness: 0.6 },
  { time: 1.5, motion: 0.3, brightness: 0.5, colorfulness: 0.4, sharpness: 0.6 },
  { time: 2.5, motion: 0.85, brightness: 0.5, colorfulness: 0.5, sharpness: 0.7, sceneCutScore: 0.9 },
  { time: 3.5, motion: 0.75, brightness: 0.5, colorfulness: 0.5, sharpness: 0.7, sceneCutScore: 0.2 },
  { time: 4.5, motion: 0.3, brightness: 0.5, colorfulness: 0.4, sharpness: 0.6 },
  { time: 5.5, motion: 0.6, brightness: 0.5, colorfulness: 0.4, sharpness: 0.6 },
  { time: 6.5, motion: 0.7, brightness: 0.5, colorfulness: 0.4, sharpness: 0.6 },
  { time: 7.5, motion: 0.25, brightness: 0.5, colorfulness: 0.4, sharpness: 0.6 },
];

const measured: DirectorUnderstanding = {
  analyzed: true,
  sampleCount: 8,
  sourceCount: 2,
  avgMotion: 0.5,
  avgBrightness: 0.5,
  avgColorfulness: 0.45,
  avgSharpness: 0.65,
  energyPoints: measuredPoints,
  sceneCount: 2,
  sceneCutTimes: [2.5],
  hookTime: 3.5,
  faceDetectionStatus: "neural",
  faces: [],
};

describe("Stage 2 placement and sizing helpers", () => {
  it("keeps bounded, aspect-ratio-preserving sample dimensions and never upscales", () => {
    expect(computeSampleDimensions(1920, 1080, 160)).toEqual({ width: 160, height: 90 });
    expect(computeSampleDimensions(1080, 1920, 160)).toEqual({ width: 90, height: 160 });
    expect(computeSampleDimensions(64, 36, 160)).toEqual({ width: 64, height: 36 });
    expect(computeSampleDimensions(0, 0, 160).width).toBeGreaterThan(0);
  });

  it("rejects measured bad moments and scores usable cuts higher", () => {
    expect(isUsableFootageMoment({ time: 1, motion: 0.5, brightness: 0.5 })).toBe(true);
    expect(isUsableFootageMoment({ time: 1, motion: 0.5, brightness: 0.5, blackFrame: true })).toBe(false);
    expect(isUsableFootageMoment({ time: 1, motion: 0.5, brightness: 0.5, frozen: true })).toBe(false);
    expect(isUsableFootageMoment({ time: 1, motion: 0.5, brightness: 0.5, overexposed: true })).toBe(false);
    expect(isUsableFootageMoment({ time: 1, motion: 0.5, brightness: 0.5, shakeScore: 0.9 })).toBe(false);
    expect(isUsableFootageMoment({ time: 1, motion: 0.5, brightness: 0.001 })).toBe(false);
    expect(scoreFootageMoment({ time: 1, motion: 0.5, brightness: 0.5, frozen: true })).toBe(-Infinity);
    expect(
      scoreFootageMoment({ time: 1, motion: 0.5, brightness: 0.5, sceneCutScore: 0.9 })
    ).toBeGreaterThan(scoreFootageMoment({ time: 1, motion: 0.5, brightness: 0.5 }));
  });

  it("moves overlays off measured neural face boxes, and leaves placement alone without faces", () => {
    const face: AgentFaceObservation = {
      time: 1.5,
      x: 0.25,
      y: 0.48,
      width: 0.5,
      height: 0.42,
      confidence: 0.92,
    };
    expect(facesNearTime([face], 1.8, 0.9)).toHaveLength(1);
    expect(facesNearTime([face], 4, 0.9)).toHaveLength(0);
    expect(facesNearTime([{ ...face, confidence: 0.05 }], 1.5, 0.9)).toHaveLength(0);

    const noFaces = pickFaceSafePosition({ x: 50, y: 72 }, [], TEXT_OVERLAY_BOX);
    expect(noFaces).toMatchObject({ x: 50, y: 72, avoided: false, overlap: 0 });

    const moved = pickFaceSafePosition({ x: 50, y: 72 }, [face], TEXT_OVERLAY_BOX);
    expect(moved.avoided).toBe(true);
    expect(moved.overlap).toBeLessThan(0.001);
    expect(moved.x !== 50 || moved.y !== 72).toBe(true);
  });
});

describe("Stage 2 measurement-driven motion placement", () => {
  it("pickOverlayTimes skips measured black/frozen/shaky/overexposed windows and anchors on cuts", () => {
    const points: AgentEnergyPoint[] = [
      { time: 0.5, motion: 0.2, brightness: 0.5 },
      { time: 1.5, motion: 0.9, brightness: 0.5, blackFrame: true },
      { time: 2.5, motion: 0.85, brightness: 0.5, frozen: true },
      { time: 3.5, motion: 0.8, brightness: 0.5, shakeScore: 0.9 },
      { time: 4.5, motion: 0.7, brightness: 0.5, sceneCutScore: 0.95 },
      { time: 5.5, motion: 0.6, brightness: 0.5, overexposed: true },
      { time: 6.5, motion: 0.3, brightness: 0.5 },
    ];
    const understanding: DirectorUnderstanding = {
      analyzed: true,
      sampleCount: points.length,
      sourceCount: 1,
      avgMotion: 0.6,
      avgBrightness: 0.5,
      energyPoints: points,
      sceneCount: 2,
      sceneCutTimes: [4.5],
      hookTime: 4.5,
    };
    const times = pickOverlayTimes(8, 2, understanding);
    expect(times.length).toBeGreaterThan(0);
    expect(times).toContain(4.5);
    for (const bad of [1.5, 2.5, 3.5, 5.5]) expect(times).not.toContain(bad);

    const allBad: DirectorUnderstanding = {
      ...understanding,
      energyPoints: points.filter(
        (p) => p.blackFrame || p.frozen || (p.shakeScore ?? 0) > 0.5 || p.overexposed
      ),
      sceneCutTimes: [],
      hookTime: undefined,
    };
    expect(pickOverlayTimes(8, 2, allBad)).toEqual([]);

    const emptyMeasured: DirectorUnderstanding = { ...understanding, energyPoints: [] };
    expect(pickOverlayTimes(8, 2, emptyMeasured)).toEqual([]);

    // Without measurements (e.g. planning preview) existing even-slot fallback stays.
    expect(pickOverlayTimes(8, 2, undefined)).toEqual([2, 6]);
  });

  it("directMotion skips bad measured windows, prefers cuts/hooks, validates hints and respects faces", () => {
    const energy: EnergyPoint[] = [
      { time: 0.5, motion: 0.9, brightness: 0.5, blackFrame: true },
      { time: 1.5, motion: 0.9, brightness: 0.5, frozen: true },
      { time: 2.5, motion: 0.9, brightness: 0.5, shakeScore: 0.9 },
      { time: 3.5, motion: 0.7, brightness: 0.5, sceneCutScore: 0.85 },
      { time: 4.5, motion: 0.6, brightness: 0.5, sceneCutScore: 0.95 },
      { time: 5.5, motion: 0.5, brightness: 0.5 },
      { time: 6.5, motion: 0.8, brightness: 0.5 },
      { time: 7.5, motion: 0.4, brightness: 0.5 },
    ];
    const layers = directMotion({
      script: "Opening line. Closing line.",
      duration: 8,
      energy,
      hookTime: 6.5,
      style: "auto",
      idPrefix: "stage2",
    });
    expect(layers.length).toBeGreaterThan(0);
    for (const layer of layers) {
      expect(layer.start).toBeGreaterThanOrEqual(3.0);
      expect(layer.end).toBeLessThanOrEqual(8);
      expect(layer.end).toBeGreaterThan(layer.start);
    }
    expect(layers.some((l) => l.motion?.text?.includes("Closing line"))).toBe(true);

    // Every measured moment bad → no overlays fabricated on bad footage.
    expect(
      directMotion({
        script: "Hello",
        duration: 4,
        energy: [{ time: 0.5, motion: 0.8, brightness: 0.5, blackFrame: true }],
      })
    ).toEqual([]);

    // Hook anchor is preferred for the accent layer when no scene cut exists.
    const hookAnchored = directMotion({
      script: "Hello",
      duration: 10,
      style: "auto",
      hookTime: 5,
      energy: [
        { time: 1, motion: 0.4, brightness: 0.5 },
        { time: 2, motion: 0.5, brightness: 0.5 },
        { time: 3, motion: 0.4, brightness: 0.5 },
        { time: 5, motion: 0.55, brightness: 0.5 },
        { time: 7, motion: 0.9, brightness: 0.5 },
        { time: 9, motion: 0.3, brightness: 0.5 },
      ],
    });
    expect(hookAnchored.some((l) => Math.abs(l.start - 4.8) < 0.05)).toBe(true);

    // Valid preset hints are used; unknown ids are ignored.
    const hinted = directMotion({
      script: "First sentence. Second sentence.",
      duration: 6,
      presetHints: ["st-heart", "confetti", "not-a-real-preset"],
    });
    expect(hinted.some((l) => l.motion?.preset === "st-heart")).toBe(true);
    expect(hinted.some((l) => l.motion?.preset === "confetti")).toBe(true);
    expect(hinted.every((l) => Boolean(getMotionPreset(l.motion?.preset)))).toBe(true);

    const textHint = directMotion({
      script: "First sentence. Second sentence.",
      duration: 6,
      presetHints: ["pop-title"],
    });
    expect(
      textHint.find((l) => l.motion?.text?.includes("First sentence"))?.motion?.preset
    ).toBe("pop-title");

    // Face box over the preferred lower-third spot moves the text away.
    const face: AgentFaceObservation = {
      time: 1.5,
      x: 0.25,
      y: 0.48,
      width: 0.5,
      height: 0.42,
      confidence: 0.95,
    };
    const faceLayers = directMotion({
      script: "Face text",
      duration: 4,
      style: "minimal",
      faces: [face],
    });
    const faceText = faceLayers.find((l) => l.motion?.text === "Face text");
    expect(faceText).toBeTruthy();
    const expected = pickFaceSafePosition({ x: 50, y: 72 }, [face], TEXT_OVERLAY_BOX);
    expect(expected.avoided).toBe(true);
    expect({ x: faceText?.x, y: faceText?.y }).toEqual({ x: expected.x, y: expected.y });
  });

  it("builders avoid measured bad moments and face boxes, and report nothing when all footage is unusable", () => {
    const palette = { accent: "#ffe066", secondary: "#ff8fab" };
    const faces: AgentFaceObservation[] = [
      { time: 3.1, x: 0.03, y: 0.08, width: 0.34, height: 0.36, confidence: 0.93 },
    ];
    const withFace: DirectorUnderstanding = { ...measured, faces, faceDetectionStatus: "neural" };

    const baseShapes = buildShapeOverlays({
      duration: 10,
      understanding: measured,
      palette,
      wantShapes: true,
      wantLines: false,
      idPrefix: "s",
    });
    const safeShapes = buildShapeOverlays({
      duration: 10,
      understanding: withFace,
      palette,
      wantShapes: true,
      wantLines: false,
      idPrefix: "s",
    });
    expect(baseShapes.length).toBeGreaterThan(0);
    expect(safeShapes).toHaveLength(baseShapes.length);
    expect(baseShapes[0]).toMatchObject({ x: 18, y: 24 });
    expect(safeShapes[0]).not.toMatchObject({ x: baseShapes[0].x, y: baseShapes[0].y });
    expect(
      safeShapes.some((s, i) => s.x !== baseShapes[i].x || s.y !== baseShapes[i].y)
    ).toBe(true);
    for (const shape of safeShapes) {
      expect(shape.x).toBeGreaterThanOrEqual(0);
      expect(shape.x).toBeLessThanOrEqual(100);
      expect(shape.y).toBeGreaterThanOrEqual(0);
      expect(shape.y).toBeLessThanOrEqual(100);
    }

    const motionWithText = buildMotionOverlays({
      duration: 10,
      understanding: withFace,
      palette,
      style: "auto",
      styleHint: "cinematic",
      presetHints: ["st-heart", "confetti"],
      text: "لحظة النصر",
      idPrefix: "m",
    });
    expect(motionWithText.length).toBeGreaterThan(0);
    expect(motionWithText.some((o) => o.motion?.preset === "st-heart")).toBe(true);
    expect(motionWithText.some((o) => o.motion?.preset === "confetti")).toBe(true);
    for (const overlay of motionWithText) {
      expect(overlay.start).toBeGreaterThanOrEqual(0);
      expect(overlay.end).toBeLessThanOrEqual(10);
      expect(overlay.end).toBeGreaterThan(overlay.start);
    }

    const allBad: DirectorUnderstanding = {
      ...measured,
      energyPoints: [
        { time: 1, motion: 0.9, brightness: 0.5, blackFrame: true },
        { time: 2, motion: 0.8, brightness: 0.5, frozen: true },
        { time: 3, motion: 0.7, brightness: 0.5, overexposed: true },
        { time: 4, motion: 0.9, brightness: 0.5, shakeScore: 0.9 },
      ],
    };
    expect(
      buildShapeOverlays({
        duration: 10,
        understanding: allBad,
        palette,
        wantShapes: true,
        wantLines: true,
      })
    ).toEqual([]);
    expect(
      buildMotionOverlays({ duration: 10, understanding: allBad, palette, style: "auto" })
    ).toEqual([]);
    expect(
      buildMotionOverlays({
        duration: 10,
        understanding: allBad,
        palette,
        style: "auto",
        text: "Hello",
      })
    ).toEqual([]);
  });

  it("builds a shape face-safe box with bounded values", () => {
    const face: AgentFaceObservation = {
      time: 1,
      x: 0.02,
      y: 0.02,
      width: 0.28,
      height: 0.28,
      confidence: 0.9,
    };
    const placed = pickFaceSafePosition({ x: 18, y: 24 }, [face], SHAPE_OVERLAY_BOX);
    expect(placed.x).toBeGreaterThanOrEqual(0);
    expect(placed.x).toBeLessThanOrEqual(100);
    expect(placed.avoided).toBe(true);
  });
});

describe("Stage 2 written-request understanding", () => {
  it("parses Arabic and English motion text, style hints and valid preset hints", () => {
    const ar = parseBrief('موشن جرافيك سينمائي مع قلوب وكونفيتي ونص الموشن: "لحظة النصر"');
    expect(ar.wantMotionGraphics).toBe(true);
    expect(ar.motionText).toBe("لحظة النصر");
    expect(ar.motionStyleHint).toBe("cinematic");
    expect(ar.motionPresetHints).toEqual(expect.arrayContaining(["st-heart", "confetti"]));

    const en = parseBrief("motion graphics minimal with hearts and confetti, motion text: Launch Day");
    expect(en.wantMotionGraphics).toBe(true);
    expect(en.motionText).toBe("Launch Day");
    expect(en.motionStyleHint).toBe("minimal");
    expect(en.motionPresetHints).toEqual(expect.arrayContaining(["st-heart", "confetti"]));

    const energetic = parseBrief("موشن جرافيك حماسي");
    expect(energetic.motionStyleHint).toBe("energetic");

    const negated = parseBrief("موشن جرافيك بدون قلوب");
    expect(negated.motionPresetHints ?? []).not.toContain("st-heart");

    const normalized = normalizeArabic("موشن جرافيك نجوم وشعار");
    expect(parseMotionPresetHints(normalized)).toEqual(
      expect.arrayContaining(["st-star", "logo-reveal"])
    );
    expect(parseMotionStyleHint(normalizeArabic("موشن جرافيك بسيط وهادئ"))).toBe("minimal");
  });

  it("passes explicit motion text, style and preset hints through plan and executor", async () => {
    const prompt = 'موشن جرافيك سينمائي مع قلوب وكونفيتي ونص الموشن: "لحظة النصر"';
    const plan = planAgent(library, prompt, measured);
    expect(plan.motionText).toBe("لحظة النصر");
    expect(plan.motionStyle).toBe("cinematic");
    expect(plan.motionPresetHints).toEqual(expect.arrayContaining(["st-heart", "confetti"]));
    expect(plan.motionPresetIds[0]).toBe("st-heart");
    expect(plan.motionPresetIds.every((id) => Boolean(getMotionPreset(id)))).toBe(true);

    const run = await runDirector({
      prompt,
      media: library,
      clips,
      deps: { analyzeVideo: async () => measured },
    });
    const overlays = run.output.overlays ?? [];
    expect(run.output.motionApplied).toBeGreaterThan(0);
    expect(overlays.some((o) => o.motion?.preset === "st-heart")).toBe(true);
    expect(overlays.some((o) => o.motion?.preset === "confetti")).toBe(true);
    expect(overlays.some((o) => o.motion?.preset === "cinematic-bars")).toBe(true);
    expect(
      overlays.some((o) =>
        `${o.motion?.text ?? ""} ${o.motion?.subText ?? ""}`.includes("لحظة النصر")
      )
    ).toBe(true);
  });

  it("reports neural face status honestly without pretending heuristics are faces", () => {
    const withFaces: DirectorUnderstanding = {
      ...measured,
      faces: [
        { time: 1, x: 0.2, y: 0.2, width: 0.3, height: 0.3, confidence: 0.9 },
        { time: 2, x: 0.5, y: 0.2, width: 0.3, height: 0.3, confidence: 0.8 },
      ],
      faceDetectionStatus: "neural",
    };
    const neuralAr = describeFaceStatus(withFaces, "ar");
    expect(neuralAr).toContain("MediaPipe");
    expect(neuralAr).toContain("2");
    expect(describeFaceStatus({ ...withFaces, faces: [] }, "en")).toMatch(/no faces found/i);

    const unavailable = describeFaceStatus(
      { ...measured, faces: [], faceDetectionStatus: "unavailable" },
      "ar"
    );
    expect(unavailable).toContain("غير متاح");
    expect(unavailable).toContain("لون البشرة");
    expect(
      describeFaceStatus({ ...measured, faces: [], faceDetectionStatus: "not_run" }, "en")
    ).toMatch(/did not run/i);
    expect(describeFaceStatus({ ...measured, analyzed: false }, "en")).toBeNull();

    expect(describeUnderstanding(withFaces, "en")).toContain("Analysed 8 frame");
  });

  it("keeps MotionLibrary and AgentPanel wired to real understanding and honest status", () => {
    const motionLibrary = readFileSync(
      resolve(process.cwd(), "src/components/editor/MotionLibrary.tsx"),
      "utf8"
    );
    expect(motionLibrary).toContain("analyzeDirectorVideo");
    expect(motionLibrary).not.toContain("analyzeTimelineEnergy");
    expect(motionLibrary).toContain("understanding.faces");
    expect(motionLibrary).toContain("presetHints");
    expect(motionLibrary).toContain("hookTime");

    const agentPanel = readFileSync(
      resolve(process.cwd(), "src/components/editor/AgentPanel.tsx"),
      "utf8"
    );
    expect(agentPanel).toContain("describeFaceStatus");
    expect(agentPanel).toContain("describeUnderstanding");
  });
});

describe("Stage 2 montage scoring integration", () => {
  const legacy: Segment = {
    mediaId: "seg-1",
    in: 2,
    out: 4,
    score: 0,
    motion: 0.9,
    sharpness: 0.8,
    blurPenalty: 0.95,
    exposureQuality: 0.9,
    actionIntensity: 0.85,
    temporalStability: 0.75,
    audioEnergy: 0.7,
    faceScore: 0.6,
    handScore: 0.2,
    handVelocityScore: 0.3,
    brightness: 0.55,
    colorfulness: 0.3,
    containsTransition: false,
    overallQuality: 0.8,
  };

  it("preserves the legacy score exactly when new measured fields are absent or zero", () => {
    const base = computeSegmentScore(legacy, true);
    const expected =
      (legacy.faceScore * 0.31 +
        legacy.sharpness * 0.22 +
        legacy.motion * 0.16 +
        legacy.actionIntensity * 0.11 +
        legacy.audioEnergy * 0.10 +
        legacy.handVelocityScore * 0.05 +
        legacy.colorfulness * 0.05) *
      legacy.blurPenalty *
      legacy.exposureQuality;
    expect(base).toBeCloseTo(expected, 8);
    expect(
      computeSegmentScore(
        {
          ...legacy,
          sceneCutScore: 0,
          shakeScore: 0,
          frozenRatio: 0,
          blackRatio: 0,
          overexposedRatio: 0,
        },
        true
      )
    ).toBeCloseTo(base, 8);
    expect(
      computeSegmentScore(
        { ...legacy, frozenRatio: Number.NaN, blackRatio: Number.POSITIVE_INFINITY },
        true
      )
    ).toBeCloseTo(base, 8);
  });

  it("penalizes frozen/black/overexposed/shaky measured segments and rewards clean cuts", () => {
    const base = computeSegmentScore(legacy, true);
    const bad = computeSegmentScore(
      { ...legacy, frozenRatio: 1, blackRatio: 1, overexposedRatio: 1, shakeScore: 1 },
      true
    );
    expect(bad).toBeGreaterThan(0);
    expect(bad).toBeLessThan(base * 0.2);

    const frozenOnly = computeSegmentScore({ ...legacy, frozenRatio: 0.5 }, true);
    expect(frozenOnly).toBeLessThan(base);
    expect(frozenOnly).toBeCloseTo(base * (1 - 0.55 * 0.5), 8);

    const cut = computeSegmentScore({ ...legacy, sceneCutScore: 1 }, true);
    expect(cut).toBeCloseTo(base * 1.08, 8);
  });
});
