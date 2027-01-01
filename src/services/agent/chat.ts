/**
 * Local conversational layer for the Vireon Director.
 *
 * Everything here is pure or localStorage-backed: no request leaves the device.
 * It adds multi-turn follow-ups, clarifying questions, explainable plan
 * decisions, video-grounded answers and local chat history on top of the
 * existing brief / plan / executor pipeline.
 */

import type { MediaItem } from "@/context/MediaContext";
import { parseBrief, parseFollowUpEdits } from "./brief";
import { applyPlanOverrides, findMusicTrack, planAgent, summarizeMedia } from "./plan";
import { hasArabic, normalizeArabic } from "./text";
import type {
  AgentBrief,
  AgentLanguage,
  AgentMediaSummary,
  AgentPlan,
  AgentPlanOverrides,
  DirectorUnderstanding,
} from "./types";
import {
  describeCoverage,
  describeFaceStatus,
  describeUnderstanding,
  describeVisionModelStatus,
  suggestFromUnderstanding,
} from "./videoUnderstanding";

export const AGENT_CHAT_STORAGE_KEY = "vireon:agent:chat:v1";
const MAX_CHAT_MESSAGES = 40;

export type AgentChatIntent = "edit" | "followup" | "analyze" | "help";

export interface AgentChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: number;
  status?: "info" | "applied" | "undone" | "error";
  planSummary?: string;
  /** Which planner actually produced the plan for this reply. */
  planSource?: "local-llm" | "deterministic";
  /** Optional planner explanation (validated, model or deterministic). */
  explanation?: string;
  /** Why the deterministic parser was used instead of the local LLM. */
  planFallbackReason?: string;
}

export interface AgentChatContext {
  /** Effective prompt of the active edit thread (base request + follow-ups). */
  lastPrompt?: string;
  /** The last raw user request, for display / reset semantics. */
  lastUserPrompt?: string;
  /** Accumulated follow-up overrides, latest wins. */
  overrides?: AgentPlanOverrides;
  /** Local media ids the user narrowed this thread to (empty = all). */
  attachedMediaIds?: string[];
}

export interface AgentChatSession {
  messages: AgentChatMessage[];
  context: AgentChatContext;
}

export function createAgentChatSession(): AgentChatSession {
  return { messages: [], context: {} };
}

function cloneOverrides(value: unknown): AgentPlanOverrides | undefined {
  if (!value || typeof value !== "object") return undefined;
  try {
    return JSON.parse(JSON.stringify(value)) as AgentPlanOverrides;
  } catch {
    return undefined;
  }
}

/** Validate a stored/unknown session shape, keeping only well-formed records. */
export function normalizeAgentChatSession(value: unknown): AgentChatSession {
  if (!value || typeof value !== "object") return createAgentChatSession();
  const raw = value as Partial<AgentChatSession>;
  const messages = Array.isArray(raw.messages)
    ? raw.messages
        .filter(
          (m): m is AgentChatMessage =>
            Boolean(m) &&
            typeof m === "object" &&
            typeof (m as AgentChatMessage).text === "string" &&
            ((m as AgentChatMessage).role === "user" || (m as AgentChatMessage).role === "assistant")
        )
        .map((m, index) => ({
          id: typeof m.id === "string" && m.id ? m.id : `legacy_${index}`,
          role: m.role,
          text: m.text.slice(0, 4000),
          at: Number.isFinite(m.at) ? m.at : 0,
          ...(m.status ? { status: m.status } : {}),
          ...(typeof m.planSummary === "string" ? { planSummary: m.planSummary.slice(0, 500) } : {}),
          ...(m.planSource === "local-llm" || m.planSource === "deterministic"
            ? { planSource: m.planSource }
            : {}),
          ...(typeof m.explanation === "string" && m.explanation.trim()
            ? { explanation: m.explanation.slice(0, 600) }
            : {}),
          ...(typeof m.planFallbackReason === "string" && m.planFallbackReason.trim()
            ? { planFallbackReason: m.planFallbackReason.slice(0, 300) }
            : {}),
        }))
        .slice(-MAX_CHAT_MESSAGES)
    : [];
  const ctxRaw = raw.context && typeof raw.context === "object" ? raw.context : {};
  const context: AgentChatContext = {
    ...(typeof ctxRaw.lastPrompt === "string" && ctxRaw.lastPrompt.trim()
      ? { lastPrompt: ctxRaw.lastPrompt.slice(0, 4000) }
      : {}),
    ...(typeof ctxRaw.lastUserPrompt === "string" && ctxRaw.lastUserPrompt.trim()
      ? { lastUserPrompt: ctxRaw.lastUserPrompt.slice(0, 1000) }
      : {}),
    ...(ctxRaw.overrides ? { overrides: cloneOverrides(ctxRaw.overrides) } : {}),
    ...(Array.isArray(ctxRaw.attachedMediaIds)
      ? { attachedMediaIds: ctxRaw.attachedMediaIds.filter((id): id is string => typeof id === "string") }
      : {}),
  };
  return { messages, context };
}

export function loadAgentChatSession(
  storage?: Pick<Storage, "getItem">
): AgentChatSession {
  try {
    const store =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
    if (!store) return createAgentChatSession();
    const raw = store.getItem(AGENT_CHAT_STORAGE_KEY);
    if (!raw) return createAgentChatSession();
    return normalizeAgentChatSession(JSON.parse(raw));
  } catch {
    return createAgentChatSession();
  }
}

export function saveAgentChatSession(
  session: AgentChatSession,
  storage?: Pick<Storage, "setItem">
): AgentChatSession {
  const bounded: AgentChatSession = {
    messages: session.messages.slice(-MAX_CHAT_MESSAGES),
    context: session.context,
  };
  try {
    const store =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
    store?.setItem(AGENT_CHAT_STORAGE_KEY, JSON.stringify(bounded));
  } catch {
    /* storage full or unavailable — chat still works in memory */
  }
  return bounded;
}

export function clearAgentChatSession(storage?: Pick<Storage, "removeItem">): void {
  try {
    const store =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : undefined);
    store?.removeItem(AGENT_CHAT_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export function createAgentChatMessage(
  role: AgentChatMessage["role"],
  text: string,
  extra: Partial<
    Pick<AgentChatMessage, "status" | "planSummary" | "planSource" | "explanation" | "planFallbackReason">
  > = {}
): AgentChatMessage {
  return {
    id: `msg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    role,
    text,
    at: Date.now(),
    ...extra,
  };
}

export function appendAgentChatMessage(
  session: AgentChatSession,
  message: AgentChatMessage
): AgentChatSession {
  return {
    ...session,
    messages: [...session.messages, message].slice(-MAX_CHAT_MESSAGES),
  };
}

/**
 * Classify a user turn. Questions about the footage are answered from real
 * local analysis, follow-ups edit the active thread, and everything else is a
 * fresh edit request.
 */
export function detectChatIntent(raw: string, lastPrompt?: string): AgentChatIntent {
  const text = normalizeArabic(raw || "");
  if (!text) return "help";

  if (
    /(مساعده|ساعدني|شلون استخدم|كيف استخدم|شنو تقدر|وش تقدر|شنو تسوي|help|what can you do|how do i use)/.test(
      text
    )
  ) {
    return "help";
  }

  const analysisTopic =
    /(حلل|تحليل|وصف|اشرح|شنو بالفيديو|شنو بالفديو|شنو موجود|شلون جوده|جوده الفيديو|جوده اللقطه|الاضاءه|الاهتزاز|الحركه|الوجوه|هل الفيديو|شكد طول|كم مده|كم طول|analy[sz]e|describe.*(video|footage)|what.*(in|about).*(video|footage)|how (long|shaky|bright)|video quality|footage quality|faces? (in|on)|brightness|shaky)/;
  const question = /[?؟]/.test(raw || "") || /(شنو|شلون|شكد|كم|هل|ليش|what|how|why|is |are |does |do )/.test(text);
  if (analysisTopic.test(text) && (question || /(حلل|تحليل|analy[sz]e|describe|وصف|اشرح)/.test(text))) {
    return "analyze";
  }

  if (lastPrompt) {
    const hasFullRequestVerb =
      /(^|\s)(سوي|سويلي|سويله|سويه|دير|اصنع|اعمل|انطي|عطني|اعطني|خليني اسوي|ابي فيديو|اريد فيديو|فيديو كامل|montage|make|create|build|produce)(\s|$)/.test(
        text
      );
    const followUpCue =
      /(بدون|بلا|من دون|شيل|احذف|اضف|ضيف|حط|خليه|خليها|خله|خلي|قصره|قصّره|قصّر|طوله|طوّله|غير|غيّر|بدله|عمودي|افقي|مربع|مده|ثانيه|ثواني|دقيقه|دقايق|بدون ما|بس|بدلها|without|remove|\badd\b|make it|shorter|longer|change|turn it|vertical|horizontal|seconds?|minutes?)/.test(
        text
      );
    if (followUpCue && !hasFullRequestVerb) return "followup";
  }

  return "edit";
}

/** Build the effective prompt for a follow-up while keeping base context. */
export function composeConversationPrompt(
  previousPrompt: string | undefined,
  userText: string,
  intent: AgentChatIntent
): string {
  if (intent === "followup" && previousPrompt?.trim()) {
    return `${previousPrompt.trim()}\n${userText.trim()}`.slice(-4000);
  }
  return userText.trim();
}

export function mergeFollowUpOverrides(
  previous: AgentPlanOverrides | undefined,
  next: AgentPlanOverrides
): AgentPlanOverrides {
  return { ...(previous ?? {}), ...next };
}

export interface ResolvedAgentTurn {
  intent: AgentChatIntent;
  effectivePrompt: string;
  overrides: AgentPlanOverrides;
  plan: AgentPlan | null;
}

/**
 * Resolve one turn against an existing chat context and local media. Shared by
 * the panel preview and tests so what the user sees matches what executes.
 */
export function resolveAgentTurn(
  media: MediaItem[],
  userText: string,
  context: AgentChatContext,
  understanding?: DirectorUnderstanding
): ResolvedAgentTurn {
  const intent = detectChatIntent(userText, context.lastPrompt);
  const effectivePrompt = composeConversationPrompt(context.lastPrompt, userText, intent);
  if (intent === "analyze" || intent === "help") {
    return { intent, effectivePrompt, overrides: {}, plan: null };
  }
  const followUpOverrides = intent === "followup" ? parseFollowUpEdits(userText) : {};
  const overrides =
    intent === "followup"
      ? mergeFollowUpOverrides(context.overrides, followUpOverrides)
      : ({} as AgentPlanOverrides);
  const plan = applyPlanOverrides(
    planAgent(media, effectivePrompt, understanding),
    overrides,
    { media, understanding }
  );
  return { intent, effectivePrompt, overrides, plan };
}

export interface ClarifyingOption {
  id: string;
  labelAr: string;
  labelEn: string;
  fragmentAr: string;
  fragmentEn: string;
}

export interface ClarifyingQuestion {
  id: "aspect" | "duration" | "style";
  questionAr: string;
  questionEn: string;
  options: ClarifyingOption[];
}

/**
 * Ask only for genuinely missing basics on a montage request. Never blocks
 * execution — the user can ignore the chips and run with current defaults.
 */
export function buildClarifyingQuestions(
  brief: AgentBrief,
  summary: AgentMediaSummary
): ClarifyingQuestion[] {
  if (summary.mediaCount === 0 || !brief.wantMontage) return [];
  const out: ClarifyingQuestion[] = [];

  if (brief.aspect === "keep") {
    out.push({
      id: "aspect",
      questionAr: "شنو نسبة العرض المناسبة؟",
      questionEn: "Which aspect ratio do you want?",
      options: [
        { id: "9_16", labelAr: "ريلز عمودي 9:16", labelEn: "Vertical reel 9:16", fragmentAr: "ريلز عمودي", fragmentEn: "vertical reel" },
        { id: "16_9", labelAr: "يوتيوب أفقي 16:9", labelEn: "Horizontal 16:9", fragmentAr: "يوتيوب أفقي", fragmentEn: "horizontal 16:9" },
        { id: "1_1", labelAr: "مربع 1:1", labelEn: "Square 1:1", fragmentAr: "مربع", fragmentEn: "square 1:1" },
      ],
    });
  }

  if (brief.targetDuration === undefined) {
    out.push({
      id: "duration",
      questionAr: "شكد تريد مدة الفيديو؟",
      questionEn: "How long should the cut be?",
      options: [
        { id: "15", labelAr: "15 ثانية", labelEn: "15 seconds", fragmentAr: "15 ثانية", fragmentEn: "15 seconds" },
        { id: "30", labelAr: "30 ثانية", labelEn: "30 seconds", fragmentAr: "30 ثانية", fragmentEn: "30 seconds" },
        { id: "60", labelAr: "60 ثانية", labelEn: "60 seconds", fragmentAr: "60 ثانية", fragmentEn: "60 seconds" },
      ],
    });
  }

  if (brief.style === "auto") {
    out.push({
      id: "style",
      questionAr: "شنو الأسلوب الأقرب؟",
      questionEn: "Which style fits best?",
      options: [
        { id: "cinematic", labelAr: "سينمائي", labelEn: "Cinematic", fragmentAr: "سينمائي", fragmentEn: "cinematic" },
        { id: "energetic", labelAr: "حماسي", labelEn: "Energetic", fragmentAr: "حماسي", fragmentEn: "energetic" },
        { id: "vlog", labelAr: "فلوق", labelEn: "Vlog", fragmentAr: "فلوق", fragmentEn: "vlog" },
      ],
    });
  }

  return out.slice(0, 3);
}

export function applyClarificationAnswer(
  prompt: string,
  option: ClarifyingOption,
  language: AgentLanguage
): string {
  const fragment = language === "ar" ? option.fragmentAr : option.fragmentEn;
  const base = prompt.trim();
  if (!base) return fragment;
  const separator = hasArabic(base) ? "، " : ", ";
  return `${base}${separator}${fragment}`;
}

/** Suggested next conversational edits derived from the current brief. */
export function buildFollowUpSuggestions(
  brief: AgentBrief,
  language: AgentLanguage
): string[] {
  const ar = language === "ar";
  const out: string[] = [];
  if (brief.wantCaptions) out.push(ar ? "بدون كابشن" : "without captions");
  else out.push(ar ? "ضيف كابشن" : "add captions");

  if (brief.wantMusic) out.push(ar ? "بدون موسيقى" : "without music");
  else out.push(ar ? "أضف موسيقى هادئة" : "add calm music");

  if ((brief.targetDuration ?? 25) > 15) {
    out.push(ar ? "قصّره إلى 15 ثانية" : "make it 15 seconds");
  } else {
    out.push(ar ? "خلّه 30 ثانية" : "make it 30 seconds");
  }

  if (brief.aspect !== "9_16") out.push(ar ? "خلّه ريلز عمودي" : "make it a vertical reel");
  else out.push(ar ? "خلّه يوتيوب أفقي" : "make it horizontal 16:9");

  if (brief.style !== "cinematic") out.push(ar ? "خلّه سينمائي" : "make it cinematic");
  return Array.from(new Set(out)).slice(0, 4);
}

/** Explain why the plan chose each real tool — never invents measurements. */
export function explainPlanDecisions(plan: AgentPlan, language: AgentLanguage): string[] {
  const ar = language === "ar";
  const brief = plan.brief;
  const out: string[] = [];

  if (plan.steps.find((s) => s.id === "montage")?.enabled) {
    out.push(
      ar
        ? `اخترت قالب «${plan.templateId}» وأعدت بناء المونتاج لأن الطلب يحدد أسلوب «${brief.style}» ومدة ~${plan.targetDuration} ثانية.`
        : `Chose template “${plan.templateId}” and rebuilt the cut because the request asks for “${brief.style}” at about ${plan.targetDuration}s.`
    );
  }
  if (plan.aspect === "keep") {
    out.push(ar ? "أبقيت نسبة العرض الحالية لأن الطلب لم يحدد نسبة." : "Kept the current aspect ratio because no ratio was requested.");
  } else {
    out.push(ar ? `ضبطت نسبة العرض ${plan.aspect.replace("_", ":")} حسب طلبك.` : `Set the canvas to ${plan.aspect.replace("_", ":")} as requested.`);
  }
  if (brief.negations.length > 0) {
    out.push(
      ar
        ? `استثنيت ${brief.negations.join("، ")} لأنك طلبت بدونها.`
        : `Excluded ${brief.negations.join(", ")} because you asked without them.`
    );
  }
  if (plan.filterType) {
    out.push(
      ar
        ? `اخترت فلتر «${plan.filterType}»${plan.colorAdjustments ? " وعدّلت السطوع/التباين/التشبع من القياس الفعلي للإطارات." : " حسب الأسلوب المطلوب."}`
        : `Chose the “${plan.filterType}” filter${plan.colorAdjustments ? " and tuned brightness/contrast/saturation from real frame measurements." : " from the requested style."}`
    );
  }
  const musicStep = plan.steps.find((s) => s.id === "music");
  if (musicStep?.enabled && plan.musicTrackId) {
    const track = findMusicTrack(plan);
    const reason = ar ? plan.musicReason : plan.musicReasonEn;
    const title = track ? (ar ? track.title : track.titleEn) : plan.musicTrackId;
    out.push(
      ar
        ? `أضيف موسيقى «${title}» من المكتبة المرفقة محليًا${reason ? ` — ${reason}` : "."}${plan.musicDuckDuringSpeech ? " وسأخفضها أثناء الكلام (ducking)." : ""}`
        : `Adds local bundled track “${title}”${reason ? ` — ${reason}` : "."}${plan.musicDuckDuringSpeech ? " Ducking under speech is on." : ""}`
    );
  }
  if (plan.speedMode !== "none" && plan.speedTargetScope) {
    const targetAr =
      plan.speedTargetScope === "all"
        ? "كل اللقطات"
        : plan.speedTargetScope === "first" || (plan.speedTargetScope === "indexes" && plan.speedTargetIndexes?.[0] === 0)
          ? "اللقطة الأولى"
          : plan.speedTargetScope === "last"
            ? "اللقطة الأخيرة"
            : `اللقطة ${(plan.speedTargetIndexes?.[0] ?? 0) + 1}`;
    out.push(
      ar
        ? `سأغيّر سرعة التشغيل (${plan.speedMode === "slow" ? "إبطاء" : plan.speedMode === "fast" ? "تسريع" : "منحنى"}) على ${targetAr} فقط.`
        : `Playback speed (${plan.speedMode}) applies only to ${plan.speedTargetScope === "all" ? "all clips" : plan.speedTargetScope === "last" ? "the last clip" : `clip ${(plan.speedTargetIndexes?.[0] ?? 0) + 1}`}.`
    );
  }
  if (plan.steps.find((s) => s.id === "captions")?.enabled) {
    out.push(ar ? "شغّلت الكابشن عبر تفريغ الكلام المحلي (Whisper) بدون رفع أي ملف." : "Enabled captions through local on-device speech transcription (Whisper), with no upload.");
  }
  const understandingLine = describeUnderstanding(plan.understanding, language);
  if (understandingLine) {
    out.push(
      ar
        ? `اعتمدت على فهم الفيديو المحلي: ${understandingLine}`
        : `Used local footage understanding: ${understandingLine}`
    );
  }
  return out;
}

/**
 * Answer a question about the footage using only measured local analysis.
 * When analysis did not run, says so plainly rather than inventing scores.
 */
export function buildFootageAnswer(
  understanding: DirectorUnderstanding | undefined | null,
  media: MediaItem[],
  language: AgentLanguage
): string {
  const ar = language === "ar";
  const summary = summarizeMedia(media);
  if (!understanding?.analyzed) {
    const reason = understanding?.reason ?? "not_run";
    const reasonAr: Record<string, string> = {
      no_video: "ما يوجد فيديو ضمن الوسائط",
      no_frames: "ما قدرت أستخرج إطارات من الفيديو",
      worker_unavailable: "محرك تحليل الفيديو المحلي غير متاح",
      cancelled: "التحليل توقف قبل الاكتمال",
      failed: "فشل فك ترميز الفيديو",
      not_run: "التحليل لم يُشغّل بعد",
    };
    const reasonEn: Record<string, string> = {
      no_video: "there is no video in the media",
      no_frames: "no frames could be decoded from the video",
      worker_unavailable: "the local video-analysis worker is unavailable",
      cancelled: "analysis stopped before completing",
      failed: "video decoding failed",
      not_run: "analysis has not run yet",
    };
    const extraAr =
      summary.mediaCount > 0
        ? ` عندك ${summary.mediaCount} ملف في المشروع (${summary.videoCount} فيديو، ${summary.imageCount} صورة، ${summary.audioCount} صوت).`
        : "";
    const extraEn =
      summary.mediaCount > 0
        ? ` The project has ${summary.mediaCount} file(s) (${summary.videoCount} video, ${summary.imageCount} image, ${summary.audioCount} audio).`
        : "";
    return ar
      ? `ما أكدر أعطيك قراءة موثوقة للفيديو: ${reasonAr[reason] ?? reasonAr.failed}. ما راح أخترع قياسات أو درجات.${extraAr}`
      : `I can't give a reliable footage reading: ${reasonEn[reason] ?? reasonEn.failed}. No measurements or scores were invented.${extraEn}`;
  }

  const parts: string[] = [];
  const measured = describeUnderstanding(understanding, language);
  if (measured) parts.push(measured);
  const faces = describeFaceStatus(understanding, language);
  if (faces) parts.push(faces);
  const vision = describeVisionModelStatus(understanding, language);
  if (vision) parts.push(vision);
  const coverage = describeCoverage(understanding, language);
  if (coverage) parts.push(coverage);
  const scenes = (understanding.scenes ?? []).slice(0, 4);
  if (scenes.length > 0) {
    parts.push(
      ar
        ? `المشاهد المقاسة: ${scenes
            .map(
              (s, i) =>
                `${i + 1}) ${s.start.toFixed(1)}–${s.end.toFixed(1)} ث حركة ${Math.round(s.avgMotion * 100)}% جودة ${Math.round(s.qualityScore * 100)}%`
            )
            .join("، ")}`
        : `Measured scenes: ${scenes
            .map(
              (s, i) =>
                `${i + 1}) ${s.start.toFixed(1)}–${s.end.toFixed(1)}s motion ${Math.round(s.avgMotion * 100)}% quality ${Math.round(s.qualityScore * 100)}%`
            )
            .join(", ")}`
    );
  }
  const suggestions = suggestFromUnderstanding(understanding)
    .slice(0, 3)
    .map((s) => (ar ? s.ar : s.en));
  if (suggestions.length > 0) {
    parts.push(
      ar
        ? `اقتراحات مبنية على القياس: ${suggestions.join(" ")}`
        : `Measured suggestions: ${suggestions.join(" ")}`
    );
  }
  return parts.join("\n");
}

export function buildHelpAnswer(language: AgentLanguage): string {
  return language === "ar"
    ? "أنا المخرج المحلي داخل الجهاز: اكتب طلب مونتاج (مثل «ريلز سينمائي 30 ثانية مع كابشن وموسيقى»)، وبعدها تقدر تعدّل الخطة قبل التنفيذ أو ترسل متابعة مثل «بدون موسيقى» و«قصّره 15 ثانية» و«خلّه عمودي». وإذا سألت «حلل الفيديو» أو «شلون الإضاءة؟» أعطيك قراءة من القياسات الفعلية فقط. كل شي محلي وبدون رفع ملفات."
    : "I'm the on-device local director: describe the edit (e.g. “30s cinematic reel with captions and music”), edit the plan before running, or send follow-ups like “without music”, “make it 15 seconds” and “make it a vertical reel”. Ask “analyse the video” or “how is the brightness?” to get an answer from real local measurements only. Everything runs locally with no uploads.";
}

export { parseBrief };
