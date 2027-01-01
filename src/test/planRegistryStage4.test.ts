import { describe, expect, it, vi } from "vitest";
import type { Clip, MediaItem } from "@/context/MediaContext";
import {
  AGENT_TOOL_REGISTRY,
  BUNDLED_FONT_FAMILIES,
  getAgentTool,
  isBundledFont,
  isKnownCaptionTemplateId,
  isKnownFilterType,
  isKnownMotionPresetId,
  isKnownMusicTrackId,
  isKnownShapePresetId,
  isKnownSmartTemplateId,
  listAgentTools,
} from "@/services/agent/toolRegistry";
import { COLOR_PRESETS, GEOMETRIC_PRESETS, LINE_PRESETS } from "@/services/agent/directorEffects";
import {
  PlanValidationError,
  assertValidDirectorPlan,
  validateDirectorPlan,
} from "@/services/agent/planValidator";
import { planAgent } from "@/services/agent/plan";
import { checkOverrideSafeguards, resolveLocalLlmPlan } from "@/services/agent/llmPlanner";
import { SMART_TEMPLATES } from "@/lib/smartTemplates";
import { TEXT_TEMPLATES } from "@/lib/textTemplatesLibrary";
import { BUILTIN_TRACKS } from "@/lib/builtinMusic";
import { MOTION_PRESETS } from "@/lib/motionGraphics";
import type { AgentPlan, AgentStepId } from "@/services/agent/types";
import type { LocalLlmProvider } from "@/services/agent/llmProvider";

const file = (name: string) => new File(["x"], name, { type: "video/mp4" });

const media = [
  {
    id: "v1",
    name: "street.mp4",
    type: "video",
    url: "blob:v1",
    size: 1000,
    duration: 12,
    width: 1920,
    height: 1080,
    file: file("street.mp4"),
  },
  {
    id: "v2",
    name: "city.mp4",
    type: "video",
    url: "blob:v2",
    size: 1000,
    duration: 8,
    width: 1080,
    height: 1920,
    file: file("city.mp4"),
  },
] as unknown as MediaItem[];

const clips: Clip[] = media.map((item, index) => ({
  id: `c${index}`,
  mediaId: item.id,
  in: 0,
  out: item.duration,
  start: index === 0 ? 0 : 12,
  track: 0,
  type: "video",
  speed: 1,
  volume: 1,
} as unknown as Clip));

function clonePlan(plan: AgentPlan): AgentPlan {
  return JSON.parse(JSON.stringify(plan)) as AgentPlan;
}

function setStepEnabled(plan: AgentPlan, id: AgentStepId, enabled: boolean): void {
  const step = plan.steps.find((s) => s.id === id);
  if (step) step.enabled = enabled;
}

function fakeProvider(reply: string): LocalLlmProvider {
  return {
    id: "qwen2.5-0.5b-instruct-onnx-q8",
    kind: "local-worker-llm",
    isAvailable: async () => true,
    cancel: async () => {},
    generate: vi.fn(async () => ({
      text: reply,
      modelId: "qwen2.5-0.5b-instruct-onnx-q8",
      durationMs: 12,
    })),
  };
}

describe("Tool Registry and real library ids", () => {
  it("registers every director step with a real engine and flags timeline-destructive tools", () => {
    const stepIds: AgentStepId[] = [
      "analyze",
      "montage",
      "speed",
      "transition",
      "broll",
      "silence",
      "motion",
      "shapes",
      "zoom",
      "keyframes",
      "filter",
      "title",
      "music",
      "captions",
      "finish",
      "export",
    ];
    expect(listAgentTools()).toHaveLength(stepIds.length);
    for (const id of stepIds) {
      const tool = getAgentTool(id);
      expect(tool, id).toBeTruthy();
      expect(tool!.engineEn.length).toBeGreaterThan(3);
      expect(tool!.engineAr.length).toBeGreaterThan(3);
      expect(tool!.descriptionEn.length).toBeGreaterThan(3);
    }
    for (const id of ["montage", "broll", "silence", "speed"] as AgentStepId[]) {
      expect(AGENT_TOOL_REGISTRY[id].destructive).toBe(true);
      expect(AGENT_TOOL_REGISTRY[id].requiresExplicitConsent).toBe(true);
    }
    for (const id of ["motion", "shapes", "filter", "captions", "music"] as AgentStepId[]) {
      expect(AGENT_TOOL_REGISTRY[id].destructive).toBe(false);
    }
  });

  it("only accepts ids from the real app libraries", () => {
    expect(isKnownSmartTemplateId(SMART_TEMPLATES[0].id)).toBe(true);
    expect(isKnownSmartTemplateId("made-up-template")).toBe(false);
    expect(isKnownCaptionTemplateId(TEXT_TEMPLATES[0].id)).toBe(true);
    expect(isKnownCaptionTemplateId("fake-caption")).toBe(false);
    expect(isKnownMusicTrackId(BUILTIN_TRACKS[0].id)).toBe(true);
    expect(isKnownMusicTrackId("builtinMusic.ts-missing")).toBe(false);
    expect(isKnownMotionPresetId(MOTION_PRESETS[0].id)).toBe(true);
    expect(isKnownMotionPresetId("no-such-preset")).toBe(false);
    expect(isKnownShapePresetId(LINE_PRESETS[0])).toBe(true);
    expect(isKnownShapePresetId(GEOMETRIC_PRESETS[0])).toBe(true);
    expect(isKnownShapePresetId(COLOR_PRESETS[0])).toBe(true);
    expect(isKnownShapePresetId("hexagon-unknown")).toBe(false);
    expect(isKnownFilterType("warm")).toBe(true);
    expect(isKnownFilterType("film-grain-9000")).toBe(false);
    expect(isBundledFont("Cairo")).toBe(true);
    expect(isBundledFont("IBM Plex Sans Arabic")).toBe(true);
    expect(isBundledFont("Comic Sans MS")).toBe(false);
    expect(BUNDLED_FONT_FAMILIES).toContain("Cairo");
  });
});

describe("PlanValidator", () => {
  it("accepts a valid deterministic plan for every common request", () => {
    const prompts = [
      "سوي ريلز سينمائي 15 ثانية",
      "مونتاج سريع للعبة",
      "فيديو هادئ بدون موسيقى",
      "أضف كابشن",
      "سلو موشن على اللقطة الأولى",
      "أضف موسيقى هادئة",
    ];
    for (const userText of prompts) {
      const plan = planAgent(media, userText);
      const result = validateDirectorPlan(plan, { media, userText });
      expect(
        result.errors.map((e) => `${e.code}:${e.messageEn}`),
        `prompt=${userText}`
      ).toEqual([]);
      expect(result.ok).toBe(true);
    }
  });

  it("rejects ids that do not exist in the real libraries", () => {
    const base = planAgent(media, "مونتاج سينمائي مع موشن وأشكال وفلاتر");
    const plan = clonePlan(base);
    plan.templateId = "ghost-template";
    plan.captionTemplateId = "ghost-captions";
    plan.musicTrackId = "ghost-track";
    plan.musicTrackId = "ghost-track";
    plan.motionPresetIds = ["ghost-motion"];
    plan.shapePresetIds = ["ghost-shape"];
    plan.filterType = "ghost-filter" as never;
    const result = validateDirectorPlan(plan, { media, userText: "مونتاج سينمائي" });
    const codes = result.errors.map((e) => e.code);
    expect(result.ok).toBe(false);
    expect(codes).toContain("unknown_template");
    expect(codes).toContain("unknown_caption_template");
    expect(codes).toContain("unknown_music_track");
    expect(codes).toContain("unknown_motion_preset:ghost-motion");
    expect(codes).toContain("unknown_shape_preset:ghost-shape");
    expect(codes).toContain("unknown_filter");
  });

  it("rejects untargeted speed changes, invalid indexes and disabled-step speed", () => {
    const userText = "سلو موشن على اللقطة الأولى";
    const plan = clonePlan(planAgent(media, userText));
    delete plan.speedTargetScope;
    const missing = validateDirectorPlan(plan, { media, userText });
    expect(missing.errors.map((e) => e.code)).toContain("speed_without_target");

    const indexPlan = clonePlan(planAgent(media, userText));
    indexPlan.speedTargetScope = "indexes";
    indexPlan.speedTargetIndexes = [1.5, -1];
    const badIndexes = validateDirectorPlan(indexPlan, { media, userText });
    expect(badIndexes.errors.map((e) => e.code)).toContain("speed_invalid_indexes");

    const disabled = clonePlan(planAgent(media, "مونتاج سينمائي"));
    setStepEnabled(disabled, "speed", false);
    disabled.speedMode = "fast";
    const off = validateDirectorPlan(disabled, { media, userText: "مونتاج سينمائي" });
    expect(off.errors.map((e) => e.code)).toContain("speed_mode_without_enabled_step");
  });

  it("rejects enabled negated steps", () => {
    const userText = "مونتاج سينمائي بدون موسيقى";
    const plan = clonePlan(planAgent(media, userText));
    setStepEnabled(plan, "music", true);
    plan.musicTrackId = BUILTIN_TRACKS[0].id;
    const result = validateDirectorPlan(plan, { media, userText });
    expect(result.errors.map((e) => e.code)).toContain("enabled_negated_step:music");
  });

  it("requires explicit consent for destructive operations unless approved", () => {
    const userText = "أضف كابشن";
    const plan = clonePlan(planAgent(media, userText));
    setStepEnabled(plan, "montage", true);
    setStepEnabled(plan, "broll", true);
    plan.brollMediaIds = [media[0].id];
    const denied = validateDirectorPlan(plan, { media, userText });
    expect(denied.errors.map((e) => e.code)).toEqual(
      expect.arrayContaining([
        "missing_explicit_consent:montage",
        "missing_explicit_consent:broll",
      ])
    );
    const approved = validateDirectorPlan(plan, {
      media,
      userText,
      approvedStepIds: ["montage", "broll"],
    });
    expect(approved.errors.map((e) => e.code)).not.toContain("missing_explicit_consent:montage");
    expect(approved.errors.map((e) => e.code)).not.toContain("missing_explicit_consent:broll");
  });

  it("validates motion storyboard preset ids and timing within the timeline", () => {
    const userText = "أضف موشن جرافيك";
    const plan = clonePlan(planAgent(media, userText));
    plan.motionStoryboard = {
      topic: "general",
      topicLabelAr: "عام",
      topicLabelEn: "General",
      headline: "Test",
      accent: "#ff0000",
      secondary: "#00ff00",
      scenes: [
        {
          preset: "ghost-preset",
          text: "A",
          startRatio: 0.9,
          spanRatio: 0.5,
          role: "topic",
        },
      ],
    } as never;
    plan.motionPresetIds = ["ghost-preset"];
    const result = validateDirectorPlan(plan, { media, userText });
    const codes = result.errors.map((e) => e.code);
    expect(codes).toContain("unknown_motion_preset:ghost-preset");
    expect(codes).toContain("unknown_storyboard_preset:ghost-preset");
    expect(codes).toContain("invalid_storyboard_timing:0");
  });

  it("assertValidDirectorPlan throws PlanValidationError with the failing codes", () => {
    const broken = clonePlan(planAgent(media, "مونتاج سينمائي"));
    broken.templateId = "ghost-template";
    expect(() => assertValidDirectorPlan(broken, { media, userText: "مونتاج سينمائي" })).toThrow(
      PlanValidationError
    );
    try {
      assertValidDirectorPlan(broken, { media, userText: "مونتاج سينمائي" });
    } catch (error) {
      expect((error as PlanValidationError).issues.map((i) => i.code)).toContain("unknown_template");
    }
  });
});

describe("LLM override safeguards for consent and unsolicited tools", () => {
  it("rejects music/destructive overrides the user did not request", () => {
    expect(checkOverrideSafeguards({ music: true }, "أضف كابشن")).toBe(
      "music_without_explicit_request"
    );
    expect(checkOverrideSafeguards({ montage: true }, "أضف كابشن")).toBe(
      "destructive_montage_without_explicit_request"
    );
    expect(checkOverrideSafeguards({ broll: true }, "أضف كابشن")).toBe(
      "destructive_broll_without_explicit_request"
    );
    expect(checkOverrideSafeguards({ silence: true }, "أضف كابشن")).toBe(
      "destructive_silence_without_explicit_request"
    );
  });

  it("rejects speed overrides without a target or explicit request", () => {
    expect(checkOverrideSafeguards({ speedMode: "fast" }, "مونتاج سريع")).toBe(
      "speed_change_without_explicit_request"
    );
    expect(checkOverrideSafeguards({ speedMode: "fast" }, "أضف انتقالات")).toBe(
      "speed_change_without_explicit_request"
    );
    expect(checkOverrideSafeguards({ speedMode: "fast" }, "سلو موشن على اللقطة الأولى")).toBeNull();
    expect(checkOverrideSafeguards({ speedMode: "slow" }, "سلو موشن")).toBe(
      "speed_change_without_explicit_target"
    );
    expect(checkOverrideSafeguards({ speedMode: "slow" }, "سرّع كل اللقطات")).toBeNull();
  });

  it("falls back honestly when the local model proposes unrequested destructive tools", async () => {
    const provider = fakeProvider(
      JSON.stringify({
        schemaVersion: 1,
        intent: "edit",
        overrides: { captions: true, broll: true },
        explanation: "Added b-roll.",
      })
    );
    const result = await resolveLocalLlmPlan(
      { media, userText: "أضف كابشن", context: {} },
      { provider }
    );
    expect(result.source).toBe("deterministic");
    expect(result.llmUsed).toBe(false);
    expect(result.fallbackReason).toContain("safeguard");
  });
});

// Ensure clip fixture is referenced so TS keeps its inferred shape strict.
void clips;
