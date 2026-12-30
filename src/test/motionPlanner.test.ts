import { describe, expect, it } from "vitest";
import {
  buildTopicMotionOverlays,
  detectMotionTopic,
  extractPromptStat,
  planTopicMotionGraphics,
} from "@/lib/motionPlanner";
import { getMotionPreset, MOTION_PRESETS } from "@/lib/motionGraphics";
import { buildMotionOverlays } from "@/services/agent/directorEffects";
import { planAgent, summarizeMedia } from "@/services/agent/plan";
import type { MediaItem } from "@/context/MediaContext";

const library: MediaItem[] = [
  {
    id: "m1",
    name: "coffee.mp4",
    type: "video",
    url: "blob:coffee",
    duration: 14,
    size: 1000,
    width: 1920,
    height: 1080,
  } as MediaItem,
];

describe("topic-aware motion graphics planner", () => {
  it("detects Arabic and English video topics locally", () => {
    expect(detectMotionTopic("فيديو عن القهوة المختصة وطريقة تحضيرها")).toBe("food");
    expect(detectMotionTopic("A travel video about a beach destination")).toBe("travel");
    expect(detectMotionTopic("شرح درس رياضيات للطلاب")).toBe("education");
    expect(detectMotionTopic("أخبار عاجلة وتقرير خاص")).toBe("news");
    expect(detectMotionTopic("فيديو عادي بدون موضوع")).toBe("general");
  });

  it("builds a coherent storyboard using only real shared canvas presets", () => {
    const storyboard = planTopicMotionGraphics({
      prompt: "سوي موشن جرافيك عن القهوة المختصة 75% أسرع",
      duration: 20,
      language: "ar",
    });
    expect(storyboard.topic).toBe("food");
    expect(storyboard.headline.length).toBeGreaterThan(0);
    expect(storyboard.scenes.length).toBeGreaterThanOrEqual(4);
    const ids = new Set(MOTION_PRESETS.map((preset) => preset.id));
    for (const scene of storyboard.scenes) {
      expect(ids.has(scene.preset), scene.preset).toBe(true);
      expect(scene.startRatio).toBeGreaterThanOrEqual(0);
      expect(scene.startRatio).toBeLessThanOrEqual(1);
      expect(scene.spanRatio).toBeGreaterThan(0);
    }
    expect(storyboard.scenes.map((scene) => scene.preset)).toEqual(
      expect.arrayContaining(["icon-badge", "kinetic-headline", "stat-counter", "cta-card"])
    );
    expect(storyboard.scenes.find((scene) => scene.preset === "stat-counter")?.text).toBe("75%");
  });

  it("ignores duration numbers when extracting a stat", () => {
    expect(extractPromptStat("فيديو 20 ثانية عن القهوة")).toBeUndefined();
    expect(extractPromptStat("فيديو 16:9 عن 120 عميل")).toEqual({ text: "120", label: "عميل" });
  });

  it("uses topic steps when no real number is in the request", () => {
    const storyboard = planTopicMotionGraphics({
      prompt: "موشن جرافيك عن رحلة سفر",
      duration: 18,
      language: "ar",
    });
    expect(storyboard.topic).toBe("travel");
    expect(storyboard.scenes.some((scene) => scene.preset === "location-route")).toBe(true);
    expect(storyboard.scenes.some((scene) => scene.preset === "stat-counter")).toBe(false);
  });

  it("places overlays safely, avoids measured bad moments and never fabricates layers", () => {
    const storyboard = planTopicMotionGraphics({
      prompt: "motion graphics about tech startup launch",
      duration: 16,
      language: "en",
    });
    const layers = buildTopicMotionOverlays({
      duration: 16,
      storyboard,
      palette: { accent: "#22d3ee", secondary: "#8b5cf6" },
      faces: [{ time: 2, x: 0.1, y: 0.1, width: 0.35, height: 0.35, confidence: 0.9 }],
      idPrefix: "test",
      language: "en",
    });
    expect(layers.length).toBeGreaterThanOrEqual(3);
    for (const layer of layers) {
      expect(layer.type).toBe("motion");
      expect(getMotionPreset(layer.motion?.preset)).toBeTruthy();
      expect(layer.start).toBeGreaterThanOrEqual(0);
      expect(layer.end).toBeLessThanOrEqual(16);
      expect(layer.end).toBeGreaterThan(layer.start);
      expect(layer.x).toBeGreaterThanOrEqual(0);
      expect(layer.x).toBeLessThanOrEqual(100);
      expect(["#22d3ee", "#8b5cf6"]).toContain(layer.motion?.accent);
    }

    const allBad = buildTopicMotionOverlays({
      duration: 16,
      storyboard,
      palette: { accent: "#22d3ee", secondary: "#8b5cf6" },
      energy: [
        { time: 1, motion: 0.9, brightness: 0.5, blackFrame: true },
        { time: 2, motion: 0.8, brightness: 0.5, frozen: true },
        { time: 3, motion: 0.7, brightness: 0.5, overexposed: true },
        { time: 4, motion: 0.9, brightness: 0.5, shakeScore: 0.9 },
      ],
    });
    expect(allBad).toEqual([]);
  });

  it("wires topic storyboards through the chat planner and executor builder", () => {
    const plan = planAgent(library, "سوي موشن جرافيك احترافي عن القهوة المختصة", undefined);
    expect(plan.motionTopic).toBe("food");
    expect(plan.motionStoryboard?.scenes.length).toBeGreaterThanOrEqual(4);
    expect(plan.motionPresetIds).toEqual(
      expect.arrayContaining(["icon-badge", "kinetic-headline", "cta-card"])
    );
    expect(plan.steps.find((step) => step.id === "motion")?.enabled).toBe(true);
    expect(plan.steps.find((step) => step.id === "motion")?.detailAr).toContain("طعام");

    const layers = buildMotionOverlays({
      duration: 18,
      palette: { accent: plan.accentColor, secondary: plan.secondaryColor },
      style: plan.brief.style,
      prompt: "سوي موشن جرافيك احترافي عن القهوة المختصة",
      topicStoryboard: plan.motionStoryboard,
      language: "ar",
    });
    expect(layers.length).toBeGreaterThanOrEqual(3);
    expect(layers.some((layer) => layer.motion?.preset === "icon-badge")).toBe(true);
    expect(layers.some((layer) => layer.motion?.preset === "checklist")).toBe(true);

    // Explicit preset hints keep priority over the automatic storyboard.
    const hinted = buildMotionOverlays({
      duration: 18,
      palette: { accent: "#ff3d71", secondary: "#ffd400" },
      style: "auto",
      prompt: "موشن جرافيك عن القهوة مع قلوب",
      topicStoryboard: plan.motionStoryboard,
      presetHints: ["st-heart"],
      language: "ar",
    });
    expect(hinted.some((layer) => layer.motion?.preset === "st-heart")).toBe(true);
  });

  it("does not attach a topic storyboard when the prompt has no topic", () => {
    const plan = planAgent(library, "ضيف موشن جرافيك على الفيديو", undefined);
    expect(plan.motionStoryboard).toBeUndefined();
    expect(plan.motionPresetIds.length).toBeGreaterThan(0);
    expect(summarizeMedia(library).videoCount).toBe(1);
  });
});
