import { describe, expect, it, vi } from "vitest";
import type { Clip, MediaItem } from "@/context/MediaContext";
import { parseBrief, parseFollowUpEdits } from "@/services/agent/brief";
import { applyPlanOverrides, planAgent, summarizeMedia } from "@/services/agent/plan";
import { runDirector } from "@/services/agent/executor";
import {
  AGENT_CHAT_STORAGE_KEY,
  appendAgentChatMessage,
  applyClarificationAnswer,
  buildClarifyingQuestions,
  buildFollowUpSuggestions,
  buildFootageAnswer,
  buildHelpAnswer,
  clearAgentChatSession,
  composeConversationPrompt,
  createAgentChatMessage,
  createAgentChatSession,
  detectChatIntent,
  explainPlanDecisions,
  loadAgentChatSession,
  resolveAgentTurn,
  saveAgentChatSession,
} from "@/services/agent/chat";
import type { DirectorUnderstanding } from "@/services/agent/types";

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
  mediaItem("v1", "street walk.mp4", "video", 12),
  mediaItem("v2", "city night.mp4", "video", 10),
  mediaItem("img1", "poster.jpg", "image", 5),
];
const clips = [clip("c1", "v1", 0, 5), clip("c2", "v2", 0, 5)];

const measured: DirectorUnderstanding = {
  analyzed: true,
  sampleCount: 16,
  sourceCount: 2,
  avgMotion: 0.55,
  avgBrightness: 0.42,
  avgColorfulness: 0.31,
  avgSharpness: 0.4,
  energyPoints: [
    { time: 0.5, motion: 0.5, brightness: 0.42, colorfulness: 0.31, sharpness: 0.4 },
    { time: 1.5, motion: 0.8, brightness: 0.42, colorfulness: 0.31, sharpness: 0.4 },
  ],
  scenes: [],
  sceneCount: 1,
  sceneCutTimes: [],
  avgShakeScore: 0.1,
  frozenRatio: 0,
  blackRatio: 0,
  overexposedRatio: 0,
  faces: [],
  faceDetectionStatus: "neural",
};

class MemoryStorage {
  data = new Map<string, string>();
  getItem(key: string) {
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}

describe("Task 5 Iraqi/Gulf prompt understanding", () => {
  it("understands Iraqi requests, negations and spoken durations", () => {
    const brief = parseBrief("اريد مونتاج سريع 15 ثانية بدون موسيقى وبدون كابشن");
    expect(brief.language).toBe("ar");
    expect(brief.wantMontage).toBe(true);
    expect(brief.targetDuration).toBe(15);
    expect(brief.wantMusic).toBe(false);
    expect(brief.wantCaptions).toBe(false);
    expect(brief.negations.length).toBeGreaterThanOrEqual(2);
    expect(brief.style).toBe("energetic");

    const spoken = parseBrief("سويلي فيديو ريلز عشر ثواني");
    expect(spoken.wantMontage).toBe(true);
    expect(spoken.aspect).toBe("9_16");
    expect(spoken.targetDuration).toBe(10);

    expect(parseBrief("دير مونتاج دقيقة ونص هادي").targetDuration).toBe(90);
    expect(parseBrief("اريد فيلم قصير ربع دقيقة").targetDuration).toBe(15);
  });

  it("parses follow-ups as explicit plan edits without resetting unrelated fields", () => {
    expect(parseFollowUpEdits("قصّره إلى 15 ثانية")).toMatchObject({ targetDuration: 15 });
    expect(parseFollowUpEdits("بدون موسيقى")).toMatchObject({ music: false });
    expect(parseFollowUpEdits("شيل الكابشن")).toMatchObject({ captions: false });
    expect(parseFollowUpEdits("خلّه ريلز عمودي")).toMatchObject({ aspect: "9_16" });
    expect(parseFollowUpEdits("ضيف موسيقى هادية")).toMatchObject({ music: true, musicMood: "chill" });
    expect(parseFollowUpEdits("ضيف كابشن")).toMatchObject({ captions: true });
    expect(parseFollowUpEdits("خلّه يوتيوب أفقي")).toMatchObject({ aspect: "16_9" });

    const overrides = parseFollowUpEdits("قصّره إلى 15 ثانية بدون موسيقى");
    expect(overrides).toEqual(expect.objectContaining({ targetDuration: 15, music: false }));
    expect(overrides.captions).toBeUndefined();
  });

  it("classifies edit, follow-up, footage question and help intents", () => {
    expect(detectChatIntent("سويلي فيديو ريلز سينمائي 30 ثانية")).toBe("edit");
    expect(detectChatIntent("خلّه عمودي بدون موسيقى", "سويلي فيديو 30 ثانية")).toBe("followup");
    expect(detectChatIntent("حلل الفيديو، شلون الإضاءة؟")).toBe("analyze");
    expect(detectChatIntent("how is the brightness and faces in the video?")).toBe("analyze");
    expect(detectChatIntent("مساعده شنو تقدر تسوي؟")).toBe("help");
    expect(detectChatIntent("بدون موسيقى")).toBe("edit");
  });
});

describe("Task 5 multi-turn chat context and plan overrides", () => {
  it("applies latest follow-up overrides over the base edit prompt", () => {
    const base = "سوي لي فيديو ريلز سينمائي 30 ثانية مع موسيقى وكابشن";
    const context = { lastPrompt: base };
    const resolved = resolveAgentTurn(library, "قصّره إلى 15 ثانية بدون موسيقى", context);

    expect(resolved.intent).toBe("followup");
    expect(resolved.effectivePrompt).toContain(base);
    expect(resolved.overrides).toMatchObject({ targetDuration: 15, music: false });
    expect(resolved.plan?.targetDuration).toBe(15);
    expect(resolved.plan?.steps.find((s) => s.id === "music")?.enabled).toBe(false);
    expect(resolved.plan?.steps.find((s) => s.id === "captions")?.enabled).toBe(true);
    expect(composeConversationPrompt(base, "بدون موسيقى", "followup")).toContain("بدون موسيقى");
    expect(composeConversationPrompt(base, "بدون موسيقى", "followup")).toContain(base);
  });

  it("lets the user toggle a plan step off and re-enable it", () => {
    const plan = planAgent(library, "سوي لي فيديو سينمائي 20 ثانية مع كابشن");
    const captionStep = plan.steps.find((s) => s.id === "captions");
    expect(captionStep?.enabled).toBe(true);

    const disabled = applyPlanOverrides(plan, { disabledStepIds: ["captions"] }, { media: library });
    expect(disabled.steps.find((s) => s.id === "captions")?.enabled).toBe(false);
    expect(disabled.brief.wantCaptions).toBe(false);
    // Original plan is untouched.
    expect(plan.steps.find((s) => s.id === "captions")?.enabled).toBe(true);

    const restored = applyPlanOverrides(disabled, { enabledStepIds: ["captions"] }, { media: library });
    expect(restored.steps.find((s) => s.id === "captions")?.enabled).toBe(true);
    expect(restored.brief.wantCaptions).toBe(true);
  });

  it("executes with plan overrides and keeps disabled steps off in the runner", async () => {
    const transcribe = vi.fn(async () => []);
    const run = await runDirector({
      prompt: "سوي لي فيديو سينمائي 30 ثانية مع كابشن وموسيقى",
      media: library,
      clips,
      planOverrides: {
        targetDuration: 15,
        music: false,
        disabledStepIds: ["captions"],
      },
      deps: {
        analyzeVideo: async () => measured,
        transcribe,
      },
    });
    expect(run.plan.targetDuration).toBe(15);
    expect(run.plan.steps.find((s) => s.id === "music")?.enabled).toBe(false);
    expect(run.plan.steps.find((s) => s.id === "captions")?.enabled).toBe(false);
    expect(transcribe).not.toHaveBeenCalled();
    expect(run.output.music).toBeUndefined();
  });
});

describe("Task 5 clarifications, explanations and grounded answers", () => {
  it("asks clarifying questions only for missing basics and appends answers as prompt fragments", () => {
    const vague = parseBrief("سوي لي مونتاج");
    const questions = buildClarifyingQuestions(vague, summarizeMedia(library));
    expect(questions.map((q) => q.id)).toEqual(expect.arrayContaining(["aspect", "duration", "style"]));

    const complete = parseBrief("Make a 30s cinematic vertical reel");
    expect(buildClarifyingQuestions(complete, summarizeMedia(library))).toEqual([]);
    expect(buildClarifyingQuestions(parseBrief("سوي لي مونتاج"), summarizeMedia([]))).toEqual([]);

    const durationQ = questions.find((q) => q.id === "duration")!;
    const option = durationQ.options.find((o) => o.id === "15")!;
    const updated = applyClarificationAnswer("سوي لي مونتاج", option, "ar");
    expect(updated).toContain("15 ثانية");
    expect(parseBrief(updated).targetDuration).toBe(15);
  });

  it("explains decisions from the real plan and negations without inventing measurements", () => {
    const plan = planAgent(library, "سوي لي مونتاج سينمائي 20 ثانية بدون موسيقى");
    const lines = explainPlanDecisions(plan, "ar").join(" ");
    expect(lines).toContain("استثنيت");
    expect(lines).toContain("موسيقى");
    expect(lines).not.toContain("الحركة");

    const measuredPlan = planAgent(library, "سوي لي مونتاج سينمائي 20 ثانية بدون موسيقى", measured);
    const measuredLines = explainPlanDecisions(measuredPlan, "en").join(" ");
    expect(measuredLines).toContain("Used local footage understanding");
    expect(measuredLines).toContain("16 frame");
    expect(measuredLines).toContain("motion 55%");
  });

  it("answers footage questions honestly when analysis failed and from metrics when it ran", () => {
    const failed = buildFootageAnswer(
      { analyzed: false, sampleCount: 0, sourceCount: 0, energyPoints: [], reason: "worker_unavailable" },
      library,
      "ar"
    );
    expect(failed).toContain("ما راح أخترع");
    expect(failed).toContain("غير متاح");
    expect(failed).not.toContain("الحركة");

    const failedEn = buildFootageAnswer(undefined, library, "en");
    expect(failedEn).toContain("No measurements or scores were invented");

    const answered = buildFootageAnswer(measured, library, "en");
    expect(answered).toContain("Analysed 16 frame(s)");
    expect(answered).toContain("MediaPipe");
    expect(answered).toContain("motion 55%");
    expect(answered).toContain("High motion");
  });

  it("suggests follow-ups derived from the current brief", () => {
    const brief = parseBrief("Make a 30s cinematic reel with captions and music");
    const suggestions = buildFollowUpSuggestions(brief, "en");
    expect(suggestions).toContain("without captions");
    expect(suggestions).toContain("without music");
    expect(suggestions).toContain("make it 15 seconds");
    expect(buildFollowUpSuggestions(brief, "ar").some((s) => s.includes("بدون كابشن"))).toBe(true);
    expect(buildHelpAnswer("ar")).toContain("محلي");
  });
});

describe("Task 5 local chat history persistence", () => {
  it("saves bounded history and context locally, reloads and clears it", () => {
    const storage = new MemoryStorage();
    let session = createAgentChatSession();
    session = appendAgentChatMessage(session, createAgentChatMessage("user", "سوي لي مونتاج"));
    session = appendAgentChatMessage(
      session,
      createAgentChatMessage("assistant", "تم التطبيق", {
        status: "applied",
        planSource: "deterministic",
        planFallbackReason: "invalid_llm_plan:truncated_json",
      })
    );
    session = {
      ...session,
      context: { lastPrompt: "سوي لي مونتاج", overrides: { targetDuration: 15 } },
    };
    saveAgentChatSession(session, storage);
    expect(storage.getItem(AGENT_CHAT_STORAGE_KEY)).toContain("سوي لي مونتاج");

    const loaded = loadAgentChatSession(storage);
    expect(loaded.messages).toHaveLength(2);
    expect(loaded.messages[1].status).toBe("applied");
    expect(loaded.messages[1].planSource).toBe("deterministic");
    expect(loaded.messages[1].planFallbackReason).toBe("invalid_llm_plan:truncated_json");
    expect(loaded.context.lastPrompt).toBe("سوي لي مونتاج");
    expect(loaded.context.overrides?.targetDuration).toBe(15);

    clearAgentChatSession(storage);
    expect(loadAgentChatSession(storage).messages).toEqual([]);

    storage.setItem(AGENT_CHAT_STORAGE_KEY, "{broken json");
    expect(loadAgentChatSession(storage).messages).toEqual([]);
  });
});
