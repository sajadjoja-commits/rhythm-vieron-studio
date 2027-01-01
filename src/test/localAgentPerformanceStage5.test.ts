import { describe, expect, it, vi } from "vitest";
import type { MediaItem } from "@/context/MediaContext";
import {
  getLocalAgentDeviceProfile,
  getLocalAgentPlannerBudget,
  type LocalAgentDeviceProfile,
} from "@/services/agent/localAgentProfile";
import { buildLlmPlanMessages, resolveLocalLlmPlan } from "@/services/agent/llmPlanner";
import type { LocalLlmProvider } from "@/services/agent/llmProvider";

const file = (name: string) => new File(["x"], name, { type: "video/mp4" });

const media = [
  {
    id: "v1",
    name: "a.mp4",
    type: "video",
    url: "blob:a",
    size: 1000,
    duration: 14,
    width: 1920,
    height: 1080,
    file: file("a.mp4"),
  },
  {
    id: "v2",
    name: "b.mp4",
    type: "video",
    url: "blob:b",
    size: 1000,
    duration: 9,
    width: 1080,
    height: 1920,
    file: file("b.mp4"),
  },
] as unknown as MediaItem[];

function fakeProvider(capture?: (options: unknown) => void): LocalLlmProvider {
  return {
    id: "qwen2.5-0.5b-instruct-onnx-q8",
    kind: "local-worker-llm",
    isAvailable: async () => true,
    cancel: async () => {},
    generate: vi.fn(async (_messages, options) => {
      capture?.(options);
      return {
        text: "",
        modelId: "qwen2.5-0.5b-instruct-onnx-q8",
        durationMs: 37,
      };
    }),
  };
}

const highProfile: LocalAgentDeviceProfile = {
  tier: "high",
  deviceMemoryGB: 8,
  hardwareConcurrency: 8,
  singleThread: false,
  reasonAr: "x",
  reasonEn: "x",
};

const lowProfile: LocalAgentDeviceProfile = {
  tier: "low",
  deviceMemoryGB: 2,
  hardwareConcurrency: 2,
  singleThread: true,
  reasonAr: "x",
  reasonEn: "x",
};

describe("device-profile-aware performance budgets", () => {
  it("derives conservative tiers from memory, cores and WASM threading", () => {
    expect(
      getLocalAgentDeviceProfile({ deviceMemoryGB: 2, hardwareConcurrency: 2, crossOriginIsolated: false }).tier
    ).toBe("low");
    expect(
      getLocalAgentDeviceProfile({ deviceMemoryGB: 8, hardwareConcurrency: 8, crossOriginIsolated: true }).tier
    ).toBe("high");
    // Single-thread WASM caps high devices to the balanced budget.
    expect(
      getLocalAgentDeviceProfile({ deviceMemoryGB: 8, hardwareConcurrency: 8, crossOriginIsolated: false }).tier
    ).toBe("balanced");
    expect(getLocalAgentDeviceProfile({}).tier).toBe("balanced");
    const profile = getLocalAgentDeviceProfile({ deviceMemoryGB: 8, hardwareConcurrency: 8, crossOriginIsolated: true });
    expect(profile.singleThread).toBe(false);
    expect(profile.reasonEn.length).toBeGreaterThan(5);
  });

  it("bounds planning tokens, history and understanding per tier", () => {
    const low = getLocalAgentPlannerBudget(lowProfile);
    const balanced = getLocalAgentPlannerBudget(getLocalAgentDeviceProfile({}));
    const high = getLocalAgentPlannerBudget(highProfile);
    expect(low.maxNewTokens).toBeLessThan(balanced.maxNewTokens);
    expect(balanced.maxNewTokens).toBeLessThan(high.maxNewTokens);
    expect(high.maxNewTokens).toBeLessThanOrEqual(120);
    expect(low.maxNewTokens).toBeGreaterThanOrEqual(64);
    expect(low.historyMessages).toBeLessThanOrEqual(balanced.historyMessages);
    expect(low.understandingChars).toBeLessThanOrEqual(balanced.understandingChars);
    expect(high.historyMessages).toBeLessThanOrEqual(6);
  });

  it("keeps the planning prompt compact and trims long history/understanding", () => {
    const longHistory = Array.from({ length: 10 }, (_, index) => ({
      id: `m${index}`,
      role: (index % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      text: `history message ${index} ` + "كلمة ".repeat(80),
      at: index,
    }));
    const low = getLocalAgentPlannerBudget(lowProfile);
    const messages = buildLlmPlanMessages({
      userText: "مونتاج سينمائي 20 ثانية",
      context: {
        lastPrompt: "ريلز سابق",
        lastUserPrompt: "ريلز سابق",
        overrides: { captions: false },
      },
      media,
      history: longHistory,
      understanding: {
        analyzed: true,
        sampleCount: 12,
        sourceCount: 2,
        energyPoints: [],
        avgMotion: 0.32,
        avgBrightness: 0.55,
        avgSharpness: 0.7,
        avgColorfulness: 0.4,
        avgShakeScore: 0.1,
        frozenRatio: 0.02,
        blackRatio: 0,
        overexposedRatio: 0,
        faces: [],
      },
      budget: low,
    });
    expect(messages).toHaveLength(2);
    expect(messages[0].content).toContain("Return ONLY one JSON object");
    expect(messages[0].content).toContain("سريع");
    expect(messages[0].content).toContain("speedMode");
    expect(messages[0].content).toContain("Example:");
    expect(messages[1].content).toContain("User message: مونتاج سينمائي 20 ثانية");
    const historyLines = messages[1].content.split("\n").filter((line) => /^(user|assistant): /.test(line));
    expect(historyLines).toHaveLength(low.historyMessages);
    for (const line of historyLines) {
      expect(line.length).toBeLessThanOrEqual(low.historyChars + "assistant: ".length + 1);
    }
    const understandingLine = messages[1].content.split("\n").find((l) => l.startsWith("Measured footage understanding:"))!;
    expect(understandingLine.length).toBeLessThanOrEqual("Measured footage understanding: ".length + low.understandingChars + 1);
    // Compact schema prompt stays well below a conservative mobile prefill budget.
    expect(messages[0].content.length + messages[1].content.length).toBeLessThan(2300);
  });

  it("passes the tier budget to the local provider and records honest timings", async () => {
    let captured: { maxNewTokens?: number } | undefined;
    const provider = fakeProvider((options) => {
      captured = options as { maxNewTokens?: number };
    });
    const lowResult = await resolveLocalLlmPlan(
      { media, userText: "أضف كابشن", context: {} },
      { provider, profile: lowProfile }
    );
    expect(captured?.maxNewTokens).toBe(getLocalAgentPlannerBudget(lowProfile).maxNewTokens);
    expect(lowResult.timing?.deviceTier).toBe("low");
    expect(lowResult.timing?.maxNewTokens).toBe(getLocalAgentPlannerBudget(lowProfile).maxNewTokens);
    expect(lowResult.timing?.promptChars).toBeGreaterThan(100);
    expect(lowResult.timing?.generateMs).toBe(37);
    expect(lowResult.timing?.totalMs).toBeGreaterThanOrEqual(0);
    expect(lowResult.source).toBe("deterministic");
    expect(lowResult.fallbackReason).toContain("invalid_llm_plan");

    let highCaptured: { maxNewTokens?: number } | undefined;
    const highProvider = fakeProvider((options) => {
      highCaptured = options as { maxNewTokens?: number };
    });
    await resolveLocalLlmPlan(
      { media, userText: "أضف كابشن", context: {} },
      { provider: highProvider, profile: highProfile }
    );
    expect(highCaptured?.maxNewTokens).toBe(getLocalAgentPlannerBudget(highProfile).maxNewTokens);
    expect(highCaptured!.maxNewTokens!).toBeGreaterThan(captured!.maxNewTokens!);
  });

  it("records timing even when the model is not ready and never calls it", async () => {
    const provider: LocalLlmProvider = {
      id: "qwen2.5-0.5b-instruct-onnx-q8",
      kind: "local-worker-llm",
      isAvailable: async () => false,
      cancel: async () => {},
      generate: vi.fn(),
    };
    const result = await resolveLocalLlmPlan(
      { media, userText: "أضف كابشن", context: {} },
      { provider, profile: lowProfile }
    );
    expect(result.source).toBe("deterministic");
    expect(result.fallbackReason).toBe("model_not_ready");
    expect(provider.generate).not.toHaveBeenCalled();
    expect(result.timing).toMatchObject({
      deviceTier: "low",
      maxNewTokens: getLocalAgentPlannerBudget(lowProfile).maxNewTokens,
      promptChars: 0,
    });
    expect(result.timing?.generateMs).toBeUndefined();
  });
});
