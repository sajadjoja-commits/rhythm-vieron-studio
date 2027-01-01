import { describe, expect, it, vi } from "vitest";
import {
  buildLlmPlanMessages,
  checkOverrideSafeguards,
  describeLlmPlanFallbackReason,
  parseLlmPlanResponse,
  requestsExplicitSpeedChange,
  resolveLocalLlmPlan,
  type LocalLlmPlanResult,
} from "@/services/agent/llmPlanner";
import type { LocalLlmProvider } from "@/services/agent/llmProvider";
import { parseBrief } from "@/services/agent/brief";
import { LocalLlmError } from "@/services/ai/localLlm/types";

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
  },
] as any[];

function fakeProvider(opts: {
  available?: boolean;
  reply?: string;
  error?: unknown;
  onCall?: () => void;
}): LocalLlmProvider {
  return {
    id: "qwen2.5-0.5b-instruct-onnx-q8",
    kind: "local-worker-llm",
    isAvailable: vi.fn(async () => opts.available ?? true),
    generate: vi.fn(async () => {
      opts.onCall?.();
      if (opts.error) throw opts.error;
      return {
        text: opts.reply ?? "",
        durationMs: 42,
        modelId: "qwen2.5-0.5b-instruct-onnx-q8",
      };
    }),
    cancel: vi.fn(),
  };
}

const validReply = JSON.stringify({
  schemaVersion: 1,
  intent: "edit",
  overrides: {
    targetDuration: 15,
    aspect: "9_16",
    style: "cinematic",
    captions: true,
    music: false,
    speedMode: "none",
    titleText: "My trip",
    transitionType: "fade",
    filterIntent: "warm",
  },
  explanation: "خطة سينمائية عمودية 15 ثانية بدون موسيقى.",
});

describe("local LLM plan schema validation", () => {
  it("accepts a strict schema-valid plan and strips code fences", () => {
    const parsed = parseLlmPlanResponse("```json\n" + validReply + "\n```");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.plan.schemaVersion).toBe(1);
    expect(parsed.plan.overrides.targetDuration).toBe(15);
    expect(parsed.plan.overrides.aspect).toBe("9_16");
    expect(parsed.plan.overrides.style).toBe("cinematic");
    expect(parsed.plan.overrides.titleText).toBe("My trip");
    expect(parsed.plan.explanation).toContain("15");
  });

  it("rejects non-JSON, wrong version, unknown keys and invalid values", () => {
    expect(parseLlmPlanResponse("").ok).toBe(false);
    expect(parseLlmPlanResponse("I will make a video for you").ok).toBe(false);
    expect(parseLlmPlanResponse("{not json}").ok).toBe(false);
    expect(
      parseLlmPlanResponse(JSON.stringify({ schemaVersion: 2, overrides: {} })).ok
    ).toBe(false);
    expect(
      parseLlmPlanResponse(
        JSON.stringify({ schemaVersion: 1, overrides: {}, shell: "rm -rf /" })
      ).ok
    ).toBe(false);
    expect(
      parseLlmPlanResponse(
        JSON.stringify({ schemaVersion: 1, overrides: { unknownTool: true } })
      ).ok
    ).toBe(false);
    expect(
      parseLlmPlanResponse(
        JSON.stringify({ schemaVersion: 1, overrides: { targetDuration: 999 } })
      ).ok
    ).toBe(false);
    expect(
      parseLlmPlanResponse(
        JSON.stringify({ schemaVersion: 1, overrides: { targetDuration: "15" } })
      ).ok
    ).toBe(false);
    expect(
      parseLlmPlanResponse(
        JSON.stringify({ schemaVersion: 1, overrides: { aspect: "21_9" } })
      ).ok
    ).toBe(false);
    expect(
      parseLlmPlanResponse(
        JSON.stringify({ schemaVersion: 1, overrides: { captions: "yes" } })
      ).ok
    ).toBe(false);
    expect(
      parseLlmPlanResponse(
        JSON.stringify({ schemaVersion: 1, overrides: { speedMode: "turbo" } })
      ).ok
    ).toBe(false);
    expect(
      parseLlmPlanResponse(
        JSON.stringify({ schemaVersion: 1, intent: "help", overrides: {} })
      ).ok
    ).toBe(false);
    expect(
      parseLlmPlanResponse(
        JSON.stringify({ schemaVersion: 1, overrides: { titleText: "   " } })
      ).ok
    ).toBe(false);
    expect(
      parseLlmPlanResponse(
        JSON.stringify({ schemaVersion: 1, overrides: { disabledStepIds: ["captions"] } })
      ).ok
    ).toBe(false);
  });

  it("tolerates extra prose or fences around one JSON object", () => {
    const wrapped = parseLlmPlanResponse(
      `Sure, here is the plan:\n\`\`\`json\n${validReply}\n\`\`\`\nHope this helps.`
    );
    expect(wrapped.ok).toBe(true);
    if (!wrapped.ok) return;
    expect(wrapped.plan.overrides.targetDuration).toBe(15);
    expect(wrapped.plan.overrides.style).toBe("cinematic");

    const prose = parseLlmPlanResponse(`Plan: ${validReply} Done.`);
    expect(prose.ok).toBe(true);
  });

  it("coerces only textual true/false booleans to real booleans", () => {
    const parsed = parseLlmPlanResponse(
      JSON.stringify({
        schemaVersion: 1,
        intent: "edit",
        overrides: { captions: "TRUE", music: " false ", titleText: "My trip" },
      })
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.plan.overrides.captions).toBe(true);
    expect(parsed.plan.overrides.music).toBe(false);
    expect(typeof parsed.plan.overrides.captions).toBe("boolean");
    expect(typeof parsed.plan.overrides.music).toBe("boolean");

    for (const invalid of ["1", "0", "yes", "no", "", "truee"]) {
      const rejected = parseLlmPlanResponse(
        JSON.stringify({ schemaVersion: 1, overrides: { music: invalid } })
      );
      expect(rejected.ok).toBe(false);
    }
  });

  it("rejects truncated, corrupted and ambiguous JSON without guessing", () => {
    expect(parseLlmPlanResponse(validReply.slice(0, -1))).toMatchObject({
      ok: false,
      reason: "truncated_json",
    });
    expect(
      parseLlmPlanResponse('Sure: {"schemaVersion":1,"overrides":{"captions":true')
    ).toMatchObject({ ok: false, reason: "truncated_json" });
    expect(
      parseLlmPlanResponse('{"schemaVersion":1,"overrides":{"titleText":"abc')
    ).toMatchObject({ ok: false, reason: "truncated_json" });
    expect(parseLlmPlanResponse("{not json}")).toMatchObject({
      ok: false,
      reason: "invalid_json",
    });
    expect(parseLlmPlanResponse(validReply + " " + validReply)).toMatchObject({
      ok: false,
      reason: "multiple_json_objects",
    });
  });
});

describe("local LLM planning fallback and safety after tolerant parsing", () => {
  it("falls back deterministically with an explicit user-facing reason for truncated output", async () => {
    const provider = fakeProvider({ reply: validReply.slice(0, -1) });
    const result = await resolveLocalLlmPlan(
      { media, userText: "أضف كابشن", context: {} },
      { provider }
    );
    expect(result.source).toBe("deterministic");
    expect(result.llmUsed).toBe(false);
    expect(result.fallbackReason).toBe("invalid_llm_plan:truncated_json");
    expect(describeLlmPlanFallbackReason(result.fallbackReason, "ar")).toContain("مقطوع");
    expect(describeLlmPlanFallbackReason(result.fallbackReason, "en")).toContain("truncated JSON");
  });

  it("still applies safeguards after tolerant parsing of extra prose and textual booleans", async () => {
    const provider = fakeProvider({
      reply:
        'Plan: {"schemaVersion":1,"intent":"edit","overrides":{"montage":"true","music":"true"}} Done.',
    });
    const result = await resolveLocalLlmPlan(
      { media, userText: "سويلي مونتاج بدون موسيقى", context: {} },
      { provider }
    );
    expect(result.source).toBe("deterministic");
    expect(result.fallbackReason).toContain("safeguard");
    expect(describeLlmPlanFallbackReason(result.fallbackReason, "ar")).toContain("السلامة");
  });
});

describe("local LLM-backed planning with deterministic fallback", () => {
  it("uses the local worker model plan when valid", async () => {
    const provider = fakeProvider({ available: true, reply: validReply });
    const result = await resolveLocalLlmPlan(
      { media, userText: "سوي ريلز سينمائي 15 ثانية بدون موسيقى", context: {} },
      { provider }
    );
    expect(result.source).toBe("local-llm");
    expect(result.llmUsed).toBe(true);
    expect(result.modelId).toBe("qwen2.5-0.5b-instruct-onnx-q8");
    expect(result.durationMs).toBe(42);
    expect(result.overrides.targetDuration).toBe(15);
    expect(result.overrides.captions).toBe(true);
    expect(result.overrides.music).toBe(false);
    expect(result.explanation).toContain("15");
    expect(provider.generate).toHaveBeenCalledTimes(1);
  });

  it("falls back deterministically without calling the model when it is not ready", async () => {
    const provider = fakeProvider({ available: false, reply: validReply });
    const result = await resolveLocalLlmPlan(
      {
        media,
        userText: "بدون موسيقى و15 ثانية",
        context: { lastPrompt: "ريلز سينمائي", overrides: {} },
      },
      { provider }
    );
    expect(result.source).toBe("deterministic");
    expect(result.llmUsed).toBe(false);
    expect(result.fallbackReason).toBe("model_not_ready");
    expect(result.intent).toBe("followup");
    expect(result.overrides.music).toBe(false);
    expect(result.overrides.targetDuration).toBe(15);
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it("falls back on generation errors, cancellation and invalid JSON", async () => {
    const failing = fakeProvider({ error: new Error("boom") });
    const failedResult = await resolveLocalLlmPlan(
      { media, userText: "مونتاج سينمائي", context: {} },
      { provider: failing }
    );
    expect(failedResult.source).toBe("deterministic");
    expect(failedResult.fallbackReason).toContain("generation_failed");

    const cancelledProvider = fakeProvider({
      error: new LocalLlmError("LLM_CANCELLED", "cancelled"),
    });
    const cancelled = await resolveLocalLlmPlan(
      { media, userText: "مونتاج سينمائي", context: {} },
      { provider: cancelledProvider }
    );
    expect(cancelled.source).toBe("deterministic");
    expect(cancelled.fallbackReason).toBe("cancelled");

    const invalid = fakeProvider({ reply: "Sure! I will add captions." });
    const invalidResult = await resolveLocalLlmPlan(
      { media, userText: "مونتاج سينمائي", context: {} },
      { provider: invalid }
    );
    expect(invalidResult.source).toBe("deterministic");
    expect(invalidResult.fallbackReason).toContain("invalid_llm_plan");
  });

  it("does not call the model for already-aborted requests or help/analyze turns", async () => {
    const controller = new AbortController();
    controller.abort();
    const provider = fakeProvider({ available: true, reply: validReply });
    const aborted = await resolveLocalLlmPlan(
      { media, userText: "مونتاج سينمائي", context: {}, signal: controller.signal },
      { provider }
    );
    expect(aborted.source).toBe("deterministic");
    expect(aborted.fallbackReason).toBe("cancelled");
    expect(provider.generate).not.toHaveBeenCalled();

    const help = await resolveLocalLlmPlan(
      { media, userText: "شلون استخدم المخرج؟", context: {} },
      { provider }
    );
    expect(help.intent).toBe("help");
    expect(provide_spy(provider)).toBe(false);
    const analyze = await resolveLocalLlmPlan(
      { media, userText: "حلل الفيديو", context: {} },
      { provider }
    );
    expect(analyze.intent).toBe("analyze");
    expect(provide_spy(provider)).toBe(false);
  });

  it("rejects model output that contradicts explicit negations", async () => {
    const provider = fakeProvider({
      reply: JSON.stringify({
        schemaVersion: 1,
        intent: "edit",
        overrides: { music: true, captions: true },
      }),
    });
    const result = await resolveLocalLlmPlan(
      { media, userText: "مونتاج سينمائي بدون موسيقى", context: {} },
      { provider }
    );
    expect(result.source).toBe("deterministic");
    expect(result.fallbackReason).toContain("safeguard");
    expect(result.overrides.music).toBeUndefined();
    expect(parseBrief("مونتاج سينمائي بدون موسيقى").wantMusic).toBe(false);
  });

  it("never lets 'سريع' in a montage request become a playback speed change", () => {
    expect(requestsExplicitSpeedChange("مونتاج سريع للعبة")).toBe(false);
    expect(requestsExplicitSpeedChange("make a fast energetic montage")).toBe(false);
    expect(requestsExplicitSpeedChange("سلو موشن على اللقطة الأولى")).toBe(true);
    expect(requestsExplicitSpeedChange("speed ramp on the intro clip")).toBe(true);

    const override = checkOverrideSafeguards({ speedMode: "fast" }, "مونتاج سريع");
    expect(override).toBe("speed_change_without_explicit_request");
    expect(checkOverrideSafeguards({ speedMode: "slow" }, "سلو موشن على اللقطة الأولى")).toBeNull();

    expect(parseBrief("مونتاج سريع").speedMode).toBe("none");
  });

  it("rejects override enabling another negated feature", () => {
    expect(
      checkOverrideSafeguards({ captions: true }, "فيديو هادئ بدون كابشن")
    ).toBe("override_enables_negated_captions");
    expect(checkOverrideSafeguards({ captions: false }, "فيديو هادئ بدون كابشن")).toBeNull();
  });

  it("merges LLM follow-up overrides over previous context", async () => {
    const provider = fakeProvider({
      reply: JSON.stringify({
        schemaVersion: 1,
        intent: "followup",
        overrides: { music: true, musicMood: "chill" },
        explanation: "Added calm music.",
      }),
    });
    const result: LocalLlmPlanResult = await resolveLocalLlmPlan(
      {
        media,
        userText: "ضيف موسيقى هادئة",
        context: {
          lastPrompt: "ريلز سينمائي 20 ثانية",
          lastUserPrompt: "ريلز سينمائي 20 ثانية",
          overrides: { captions: false },
        },
      },
      { provider }
    );
    expect(result.source).toBe("local-llm");
    expect(result.intent).toBe("followup");
    expect(result.effectivePrompt).toContain("ريلز سينمائي 20 ثانية");
    expect(result.effectivePrompt).toContain("ضيف موسيقى هادئة");
    expect(result.overrides.captions).toBe(false);
    expect(result.overrides.music).toBe(true);
    expect(result.overrides.musicMood).toBe("chill");
  });

  it("grounds the prompt in local project context, history and measurements only", () => {
    const messages = buildLlmPlanMessages({
      userText: "مونتاج سريع 20 ثانية",
      context: {
        lastPrompt: "ريلز سابق",
        lastUserPrompt: "ريلز سابق",
        overrides: { captions: false },
      },
      history: [
        { id: "m1", role: "user", text: "ريلز سابق", at: 1 },
        { id: "m2", role: "assistant", text: "تم التطبيق", at: 2 },
      ],
      media,
      understanding: {
        analyzed: true,
        sampleCount: 10,
        sourceCount: 2,
        energyPoints: [],
        reason: undefined,
      },
    });
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toContain("Return ONLY one JSON object");
    expect(messages[0].content).toContain("سريع");
    expect(messages[0].content).toContain("speedMode");
    expect(messages[1].content).toContain("2 media (2 video");
    expect(messages[1].content).toContain("Previous request: ريلز سابق");
    expect(messages[1].content).toContain("Local chat history");
    expect(messages[1].content).toContain("Measured footage understanding");
    expect(messages[1].content).toContain("User message: مونتاج سريع 20 ثانية");
  });
});

function provide_spy(provider: LocalLlmProvider): boolean {
  return (provider.generate as unknown as ReturnType<typeof vi.fn>).mock.calls.length > 0;
}
