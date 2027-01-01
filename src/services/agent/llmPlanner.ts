/**
 * Local LLM-assisted planning layer for the Vireon Director (Phase 2).
 *
 * The on-device model only ever produces a strict JSON planning object. Every
 * field is schema-validated and checked against explicit user negations before
 * it can become `AgentPlanOverrides`; it never touches editor state, never runs
 * code, and never bypasses the deterministic parser or the tool executor.
 * When the model is not installed/ready, fails, cancels or returns invalid
 * JSON, planning falls back to the deterministic parser with an honest reason.
 */

import type { MediaItem } from "@/context/MediaContext";
import {
  composeConversationPrompt,
  detectChatIntent,
  mergeFollowUpOverrides,
  type AgentChatContext,
  type AgentChatIntent,
  type AgentChatMessage,
} from "./chat";
import { parseBrief, parseFollowUpEdits, requestsExplicitSpeedChange } from "./brief";
import { applyPlanOverrides, planAgent, summarizeMedia } from "./plan";
import { validateDirectorPlan } from "./planValidator";
import type {
  AgentAspectChoice,
  AgentFilterIntent,
  AgentMusicMood,
  AgentPlanOverrides,
  AgentSpeedMode,
  AgentStyle,
  AgentTransitionType,
  AgentZoomDirection,
  DirectorUnderstanding,
} from "./types";
import { describeUnderstanding } from "./videoUnderstanding";
import {
  getLocalAgentDeviceProfile,
  getLocalAgentPlannerBudget,
  type LocalAgentDeviceProfile,
  type LocalAgentPlannerBudget,
} from "./localAgentProfile";
import type { LocalLlmProvider } from "./llmProvider";
import type { LocalLlmChatMessage, LocalLlmProgress } from "@/services/ai/localLlm/types";

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export const LOCAL_LLM_PLAN_SCHEMA_VERSION = 1;

export interface LocalLlmPlanObject {
  schemaVersion: 1;
  intent?: AgentChatIntent;
  overrides: AgentPlanOverrides;
  explanation?: string;
}

export type LocalLlmPlanParseResult =
  | { ok: true; plan: LocalLlmPlanObject }
  | { ok: false; reason: string };

const BOOLEAN_OVERRIDE_KEYS: Array<keyof AgentPlanOverrides> = [
  "montage",
  "captions",
  "music",
  "broll",
  "silence",
  "transition",
  "motion",
  "shapes",
  "lines",
  "zoom",
  "keyframes",
  "filter",
  "title",
  "export",
];

const ASPECT_VALUES: readonly AgentAspectChoice[] = ["16_9", "9_16", "1_1", "4_5", "keep"];
const STYLE_VALUES: readonly AgentStyle[] = [
  "auto",
  "cinematic",
  "energetic",
  "vlog",
  "tutorial",
  "food",
  "travel",
  "sports",
  "retro",
  "luxury",
  "podcast",
  "product",
  "gaming",
];
const MOOD_VALUES: readonly AgentMusicMood[] = [
  "auto",
  "chill",
  "upbeat",
  "cinematic",
  "acoustic",
  "electronic",
  "arabic",
];
const SPEED_VALUES: readonly AgentSpeedMode[] = ["none", "slow", "fast", "ramp"];
const TRANSITION_VALUES: readonly AgentTransitionType[] = [
  "fade",
  "dissolve",
  "slide",
  "zoom",
  "blur",
  "wipe",
  "glitch",
  "whip-pan",
];
const ZOOM_DIRECTION_VALUES: readonly AgentZoomDirection[] = ["in", "out", "both", "auto"];
const FILTER_INTENT_VALUES: readonly AgentFilterIntent[] = [
  "auto",
  "warm",
  "cool",
  "vintage",
  "noir",
  "mono",
  "neon",
  "cinematic",
  "bright",
];
const INTENT_VALUES: readonly AgentChatIntent[] = ["edit", "followup"];

const ALLOWED_OVERRIDE_KEYS = new Set<string>([
  ...BOOLEAN_OVERRIDE_KEYS,
  "targetDuration",
  "aspect",
  "style",
  "musicMood",
  "speedMode",
  "transitionType",
  "zoomDirection",
  "filterIntent",
  "titleText",
  "motionText",
]);
const ALLOWED_TOP_LEVEL_KEYS = new Set([
  "schemaVersion",
  "intent",
  "overrides",
  "explanation",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Replaces control characters with spaces without a control-char regex. */
function stripControlCharacters(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    out += code < 32 || code === 127 ? " " : value[i];
  }
  return out;
}

type JsonObjectExtraction =
  | { ok: true; text: string }
  | { ok: false; reason: string };

/**
 * Finds the first complete JSON object in a model reply. Extra prose before or
 * after it is tolerated, but the object itself must be balanced; a truncated
 * object is rejected instead of being guessed/closed, and a second object
 * after it is rejected as ambiguous.
 */
function extractJsonObject(raw: string): JsonObjectExtraction {
  const text = raw.split("\u0000").join("").trim();
  const start = text.indexOf("{");
  if (start === -1) return { ok: false, reason: "response_not_json_object" };

  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  let end = -1;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      stack.push("}");
    } else if (ch === "[") {
      stack.push("]");
    } else if (ch === "}" || ch === "]") {
      if (stack.length === 0 || stack[stack.length - 1] !== ch) {
        return { ok: false, reason: "invalid_json" };
      }
      stack.pop();
      if (stack.length === 0) {
        end = i;
        break;
      }
    }
  }

  if (end === -1 || stack.length > 0 || inString) {
    return { ok: false, reason: "truncated_json" };
  }
  const tail = text.slice(end + 1);
  if (tail.includes("{")) return { ok: false, reason: "multiple_json_objects" };
  return { ok: true, text: text.slice(start, end + 1) };
}

function coerceBooleanValue(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  return null;
}

/**
 * Strictly validate a model response. Extra prose around one JSON object and
 * textual booleans ("true"/"false") are normalized, but unknown keys, wrong
 * types, invalid enum values, truncated responses and out-of-range durations
 * reject the whole object so a partially malformed answer can never leak into
 * the plan.
 */
export function parseLlmPlanResponse(raw: string): LocalLlmPlanParseResult {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, reason: "empty_response" };
  }
  const extracted = extractJsonObject(raw);
  if ("reason" in extracted) return { ok: false, reason: extracted.reason };
  let parsed: unknown;
  try {
    parsed = JSON.parse(extracted.text);
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
  if (!isPlainObject(parsed)) return { ok: false, reason: "response_not_object" };
  for (const key of Object.keys(parsed)) {
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      return { ok: false, reason: `unknown_top_level_key:${key}` };
    }
  }
  if (parsed.schemaVersion !== LOCAL_LLM_PLAN_SCHEMA_VERSION) {
    return { ok: false, reason: "unsupported_schema_version" };
  }
  if (!isPlainObject(parsed.overrides)) {
    return { ok: false, reason: "missing_overrides_object" };
  }
  let intent: AgentChatIntent | undefined;
  if (parsed.intent !== undefined) {
    if (typeof parsed.intent !== "string" || !INTENT_VALUES.includes(parsed.intent as AgentChatIntent)) {
      return { ok: false, reason: "invalid_intent" };
    }
    intent = parsed.intent as AgentChatIntent;
  }
  let explanation: string | undefined;
  if (parsed.explanation !== undefined) {
    if (typeof parsed.explanation !== "string") {
      return { ok: false, reason: "invalid_explanation" };
    }
    const clean = stripControlCharacters(parsed.explanation).trim();
    if (clean.length > 600) return { ok: false, reason: "explanation_too_long" };
    if (clean) explanation = clean;
  }

  const overrides: AgentPlanOverrides = {};
  for (const [key, value] of Object.entries(parsed.overrides)) {
    if (!ALLOWED_OVERRIDE_KEYS.has(key)) {
      return { ok: false, reason: `unknown_override_key:${key}` };
    }
    if (BOOLEAN_OVERRIDE_KEYS.includes(key as keyof AgentPlanOverrides)) {
      const booleanValue = coerceBooleanValue(value);
      if (booleanValue === null) return { ok: false, reason: `invalid_boolean:${key}` };
      (overrides as Record<string, unknown>)[key] = booleanValue;
      continue;
    }
    switch (key) {
      case "targetDuration": {
        if (
          typeof value !== "number" ||
          !Number.isFinite(value) ||
          !Number.isInteger(value) ||
          value < 3 ||
          value > 300
        ) {
          return { ok: false, reason: "invalid_targetDuration" };
        }
        overrides.targetDuration = value;
        break;
      }
      case "aspect": {
        if (typeof value !== "string" || !ASPECT_VALUES.includes(value as AgentAspectChoice)) {
          return { ok: false, reason: "invalid_aspect" };
        }
        overrides.aspect = value as AgentAspectChoice;
        break;
      }
      case "style": {
        if (typeof value !== "string" || !STYLE_VALUES.includes(value as AgentStyle)) {
          return { ok: false, reason: "invalid_style" };
        }
        overrides.style = value as AgentStyle;
        break;
      }
      case "musicMood": {
        if (typeof value !== "string" || !MOOD_VALUES.includes(value as AgentMusicMood)) {
          return { ok: false, reason: "invalid_musicMood" };
        }
        overrides.musicMood = value as AgentMusicMood;
        break;
      }
      case "speedMode": {
        if (typeof value !== "string" || !SPEED_VALUES.includes(value as AgentSpeedMode)) {
          return { ok: false, reason: "invalid_speedMode" };
        }
        overrides.speedMode = value as AgentSpeedMode;
        break;
      }
      case "transitionType": {
        if (
          typeof value !== "string" ||
          !TRANSITION_VALUES.includes(value as AgentTransitionType)
        ) {
          return { ok: false, reason: "invalid_transitionType" };
        }
        overrides.transitionType = value as AgentTransitionType;
        break;
      }
      case "zoomDirection": {
        if (
          typeof value !== "string" ||
          !ZOOM_DIRECTION_VALUES.includes(value as AgentZoomDirection)
        ) {
          return { ok: false, reason: "invalid_zoomDirection" };
        }
        overrides.zoomDirection = value as AgentZoomDirection;
        break;
      }
      case "filterIntent": {
        if (
          typeof value !== "string" ||
          !FILTER_INTENT_VALUES.includes(value as AgentFilterIntent)
        ) {
          return { ok: false, reason: "invalid_filterIntent" };
        }
        overrides.filterIntent = value as AgentFilterIntent;
        break;
      }
      case "titleText":
      case "motionText": {
        if (typeof value !== "string") return { ok: false, reason: `invalid_${key}` };
        const clean = stripControlCharacters(value).trim();
        if (!clean || clean.length > 160) return { ok: false, reason: `invalid_${key}` };
        overrides[key] = clean;
        break;
      }
      default:
        return { ok: false, reason: `unknown_override_key:${key}` };
    }
  }

  return {
    ok: true,
    plan: {
      schemaVersion: 1,
      ...(intent ? { intent } : {}),
      overrides,
      ...(explanation ? { explanation } : {}),
    },
  };
}

export { requestsExplicitSpeedChange } from "./brief";

const NEGATION_STEP_BY_OVERRIDE: Partial<Record<keyof AgentPlanOverrides, string>> = {
  captions: "captions",
  music: "music",
  broll: "broll",
  speedMode: "speed",
  transition: "transition",
  filter: "filter",
  motion: "motion",
  shapes: "shapes",
  lines: "lines",
  zoom: "zoom",
  keyframes: "keyframes",
};

/** Returns a rejection reason when overrides contradict explicit user constraints. */
export function checkOverrideSafeguards(
  overrides: AgentPlanOverrides,
  userText: string
): string | null {
  const brief = parseBrief(userText);
  const negated = new Set(brief.negatedSteps ?? []);
  for (const [key, value] of Object.entries(overrides)) {
    const step = NEGATION_STEP_BY_OVERRIDE[key as keyof AgentPlanOverrides];
    if (!step || !negated.has(step as never)) continue;
    const triesToEnable =
      typeof value === "boolean"
        ? value === true
        : key === "speedMode"
          ? value !== "none"
          : false;
    if (triesToEnable) return `override_enables_negated_${step}`;
  }
  if (
    overrides.speedMode !== undefined &&
    overrides.speedMode !== "none" &&
    !requestsExplicitSpeedChange(userText)
  ) {
    return "speed_change_without_explicit_request";
  }
  if (overrides.speedMode !== undefined && overrides.speedMode !== "none" && !brief.speedTargetScope) {
    return "speed_change_without_explicit_target";
  }
  if (overrides.music === true && !brief.wantMusic) {
    return "music_without_explicit_request";
  }
  if (overrides.montage === true && !brief.wantMontage) {
    return "destructive_montage_without_explicit_request";
  }
  if (overrides.broll === true && !brief.wantBroll) {
    return "destructive_broll_without_explicit_request";
  }
  if (overrides.silence === true && !brief.wantSilenceCut) {
    return "destructive_silence_without_explicit_request";
  }
  return null;
}

export function buildLlmPlanMessages(input: {
  userText: string;
  context: AgentChatContext;
  media: MediaItem[];
  understanding?: DirectorUnderstanding;
  history?: AgentChatMessage[];
  budget?: LocalAgentPlannerBudget;
}): LocalLlmChatMessage[] {
  const budget = input.budget ?? getLocalAgentPlannerBudget();
  const summary = summarizeMedia(input.media);
  const fullUnderstanding = describeUnderstanding(input.understanding, "en") ?? "";
  const understandingLine =
    fullUnderstanding.length > budget.understandingChars
      ? `${fullUnderstanding.slice(0, Math.max(0, budget.understandingChars - 1)).trimEnd()}…`
      : fullUnderstanding;
  const recentHistory = (input.history ?? [])
    .slice(-budget.historyMessages)
    .map((message) => `${message.role}: ${message.text.slice(0, budget.historyChars)}`)
    .join("\n");

  // Compact schema-only prompt: a 0.5B on-device model follows a short,
  // explicit instruction block plus one concrete JSON example much better
  // than a long prose specification. Every listed key/enum is validated
  // afterwards; malformed output falls back to the deterministic parser.
  const system = [
    "Return ONLY one JSON object and nothing else. No markdown, no prose.",
    'Output shape: {"schemaVersion":1,"intent":"edit","overrides":{},"explanation":"few words"}',
    'intent is "edit" for a new request, "followup" when changing a previous request.',
    "Allowed keys inside overrides (omit keys you are unsure about):",
    "booleans true/false without quotes: montage, captions, music, broll, silence, transition, motion, shapes, lines, zoom, keyframes, filter, title, export",
    "targetDuration: integer 3-300; aspect: 16_9, 9_16, 1_1, 4_5, keep",
    "style: auto, cinematic, energetic, vlog, tutorial, food, travel, sports, retro, luxury, podcast, product, gaming",
    "musicMood: auto, chill, upbeat, cinematic, acoustic, electronic, arabic",
    "speedMode: none, slow, fast, ramp",
    "transitionType: fade, dissolve, slide, zoom, blur, wipe, glitch, whip-pan",
    "filterIntent: auto, warm, cool, vintage, noir, mono, neon, cinematic, bright",
    "zoomDirection: in, out, both, auto; titleText and motionText: short strings",
    'Rules: negate with false, e.g. "no music" means "music":false. سريع or "fast" about a montage means "style":"energetic", never speedMode. Set speedMode only when the user names a clip to speed up or slow down. Do not invent tools, fonts or effects. explanation in the user language, max 8 words.',
    "Start with { and end with }.",
    'Example: {"schemaVersion":1,"intent":"edit","overrides":{"style":"cinematic","targetDuration":15,"captions":true,"music":false,"filterIntent":"warm"},"explanation":"Short cinematic montage, no music."}',
  ].join("\n");

  const contextBlock = [
    `User message: ${input.userText}`,
    `Project: ${summary.mediaCount} media (${summary.videoCount} video, ${summary.imageCount} image, ${summary.audioCount} audio), total video ${summary.totalVideoSec}s, longest ${summary.longestVideoSec}s.`,
    `User language: ${parseBrief(input.userText).language}`,
    input.context.lastUserPrompt
      ? `Previous request: ${input.context.lastUserPrompt}`
      : "Previous request: none",
    input.context.overrides
      ? `Current overrides: ${JSON.stringify(input.context.overrides)}`
      : "Current overrides: none",
    recentHistory ? `Local chat history:\n${recentHistory}` : "Local chat history: empty",
    understandingLine
      ? `Measured footage understanding: ${understandingLine}`
      : "Measured footage understanding: not analysed yet",
  ].join("\n");

  return [
    { role: "system", content: system },
    { role: "user", content: contextBlock },
  ];
}

export interface LocalLlmPlanTiming {
  /** Device tier used to derive the planning budget. */
  deviceTier: string;
  /** Hard cap for generated tokens in this turn. */
  maxNewTokens: number;
  /** Characters in the planning prompt (system + user). */
  promptChars: number;
  /** Worker-reported generation time, when generation actually ran. */
  generateMs?: number;
  /** End-to-end planning time including availability check + generation. */
  totalMs: number;
}

export interface LocalLlmPlanResult {
  intent: AgentChatIntent;
  effectivePrompt: string;
  overrides: AgentPlanOverrides;
  source: "local-llm" | "deterministic";
  llmUsed: boolean;
  explanation?: string;
  modelId?: string;
  durationMs?: number;
  fallbackReason?: string;
  timing?: LocalLlmPlanTiming;
}

export interface ResolveLocalLlmPlanInput {
  media: MediaItem[];
  userText: string;
  context: AgentChatContext;
  understanding?: DirectorUnderstanding;
  history?: AgentChatMessage[];
  signal?: AbortSignal;
  onProgress?: (progress: LocalLlmProgress) => void;
}

export interface ResolveLocalLlmPlanOptions {
  /** Injectable provider; defaults to the verified on-device worker model. */
  provider?: LocalLlmProvider;
  /** Override device profile (tests / deterministic budgets). */
  profile?: LocalAgentDeviceProfile;
  /** Override derived planning budget directly. */
  budget?: LocalAgentPlannerBudget;
}

/** Turns an internal fallback code into a short user-facing explanation. */
export function describeLlmPlanFallbackReason(
  reason: string | undefined,
  lang: "ar" | "en"
): string {
  if (!reason) return "";
  const ar = lang === "ar";
  if (reason === "provider_unavailable" || reason === "model_not_ready") {
    return ar
      ? "النموذج المحلي غير جاهز، لذلك استخدمت المحلل الحتمي المحلي."
      : "The local model is not ready, so the local deterministic parser was used.";
  }
  if (reason === "cancelled") {
    return ar
      ? "أُلغي تخطيط النموذج المحلي، لذلك استخدمت المحلل الحتمي المحلي."
      : "Local model planning was cancelled, so the local deterministic parser was used.";
  }
  if (reason.startsWith("generation_failed")) {
    return ar
      ? "فشل توليد النموذج المحلي، لذلك استخدمت المحلل الحتمي المحلي."
      : "Local model generation failed, so the local deterministic parser was used.";
  }
  if (reason.startsWith("safeguard:")) {
    return ar
      ? "رفضت خطة النموذج المحلي لأنها تخالف قيود السلامة أو طلبك، فاستخدمت المحلل الحتمي المحلي."
      : "The local model plan was rejected because it contradicted safety guards or your request, so the local deterministic parser was used.";
  }
  const detail = reason.replace(/^invalid_llm_plan:/, "");
  if (detail === "truncated_json") {
    return ar
      ? "رد النموذج المحلي كان JSON مقطوعًا، فاستخدمت المحلل الحتمي المحلي بدل تنفيذ خطة ناقصة."
      : "The local model returned truncated JSON, so the local deterministic parser was used instead of executing an incomplete plan.";
  }
  if (detail === "multiple_json_objects") {
    return ar
      ? "رد النموذج المحلي احتوى أكثر من كائن JSON، فاستخدمت المحلل الحتمي المحلي."
      : "The local model returned multiple JSON objects, so the local deterministic parser was used.";
  }
  if (
    detail === "empty_response" ||
    detail === "response_not_json_object" ||
    detail === "response_not_object" ||
    detail === "invalid_json"
  ) {
    return ar
      ? "رد النموذج المحلي لم يكن خطة JSON صالحة، لذلك استخدمت المحلل الحتمي المحلي."
      : "The local model reply was not a valid JSON plan, so the local deterministic parser was used.";
  }
  return ar
    ? `لم تُقبل خطة النموذج المحلي (${reason})، لذلك استخدمت المحلل الحتمي المحلي.`
    : `The local model plan was rejected (${reason}), so the local deterministic parser was used.`;
}

function deterministicResult(
  userText: string,
  context: AgentChatContext,
  fallbackReason?: string
): LocalLlmPlanResult {
  const intent = detectChatIntent(userText, context.lastPrompt);
  const effectivePrompt = composeConversationPrompt(context.lastPrompt, userText, intent);
  const overrides =
    intent === "followup"
      ? mergeFollowUpOverrides(context.overrides, parseFollowUpEdits(userText))
      : {};
  return {
    intent,
    effectivePrompt,
    overrides,
    source: "deterministic",
    llmUsed: false,
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}

/**
 * Resolves a turn with the on-device model when available, falling back to the
 * deterministic parser on any failure. Never throws for model/parse problems.
 */
export async function resolveLocalLlmPlan(
  input: ResolveLocalLlmPlanInput,
  options: ResolveLocalLlmPlanOptions = {}
): Promise<LocalLlmPlanResult> {
  const started = nowMs();
  const profile = options.profile ?? getLocalAgentDeviceProfile();
  const budget = options.budget ?? getLocalAgentPlannerBudget(profile);
  const timing: LocalLlmPlanTiming = {
    deviceTier: profile.tier,
    maxNewTokens: budget.maxNewTokens,
    promptChars: 0,
    totalMs: 0,
  };
  const finish = (result: LocalLlmPlanResult, extra?: Partial<LocalLlmPlanTiming>): LocalLlmPlanResult => ({
    ...result,
    timing: {
      ...timing,
      ...extra,
      totalMs: Math.round(nowMs() - started),
    },
  });

  const deterministic = deterministicResult(input.userText, input.context);
  if (deterministic.intent === "analyze" || deterministic.intent === "help") {
    return finish(deterministic);
  }
  const provider = options.provider;
  if (!provider) {
    return finish(deterministicResult(input.userText, input.context, "provider_unavailable"));
  }
  let available = false;
  try {
    available = await provider.isAvailable();
  } catch {
    available = false;
  }
  if (!available) {
    return finish(deterministicResult(input.userText, input.context, "model_not_ready"));
  }
  if (input.signal?.aborted) {
    return finish(deterministicResult(input.userText, input.context, "cancelled"));
  }

  const messages = buildLlmPlanMessages({
    userText: input.userText,
    context: input.context,
    media: input.media,
    understanding: input.understanding,
    history: input.history,
    budget,
  });
  timing.promptChars = messages.reduce((sum, message) => sum + message.content.length, 0);

  let raw = "";
  let modelId: string | undefined;
  let durationMs: number | undefined;
  try {
    const result = await provider.generate(messages, {
      maxNewTokens: budget.maxNewTokens,
      doSample: false,
      temperature: 0.2,
      topP: 0.9,
      repetitionPenalty: 1.08,
      signal: input.signal,
      onToken: undefined,
    });
    raw = result.text ?? "";
    modelId = result.modelId;
    durationMs = result.durationMs;
  } catch (error) {
    const aborted =
      input.signal?.aborted ||
      (error as { code?: string } | null)?.code === "LLM_CANCELLED";
    return finish(
      deterministicResult(
        input.userText,
        input.context,
        aborted ? "cancelled" : `generation_failed:${(error as Error)?.message ?? String(error)}`
      )
    );
  }
  if (input.signal?.aborted) {
    return finish(deterministicResult(input.userText, input.context, "cancelled"), {
      ...(durationMs !== undefined ? { generateMs: durationMs } : {}),
    });
  }

  const parsed = parseLlmPlanResponse(raw);
  if (!("plan" in parsed)) {
    return finish(
      deterministicResult(input.userText, input.context, `invalid_llm_plan:${parsed.reason}`),
      durationMs !== undefined ? { generateMs: durationMs } : undefined
    );
  }
  const safeguard = checkOverrideSafeguards(parsed.plan.overrides, input.userText);
  if (safeguard) {
    return finish(
      deterministicResult(input.userText, input.context, `safeguard:${safeguard}`),
      durationMs !== undefined ? { generateMs: durationMs } : undefined
    );
  }

  const intent: AgentChatIntent = parsed.plan.intent ?? deterministic.intent;
  const effectivePrompt = composeConversationPrompt(input.context.lastPrompt, input.userText, intent);
  const followUpBase =
    intent === "followup"
      ? mergeFollowUpOverrides(input.context.overrides, parseFollowUpEdits(input.userText))
      : {};
  const overrides: AgentPlanOverrides = {
    ...followUpBase,
    ...parsed.plan.overrides,
  };

  // Validate the candidate plan through the same PlanValidator the executor
  // uses. Invalid library ids, untargeted speed, negations or missing consent
  // reject the LLM proposal and fall back honestly to the deterministic parser.
  const candidatePlan = applyPlanOverrides(
    planAgent(input.media, effectivePrompt, input.understanding),
    overrides,
    { media: input.media, understanding: input.understanding }
  );
  const validation = validateDirectorPlan(candidatePlan, {
    media: input.media,
    userText: effectivePrompt,
  });
  if (!validation.ok) {
    const code = validation.errors[0]?.code ?? "invalid_plan";
    return finish(
      deterministicResult(input.userText, input.context, `invalid_llm_plan:${code}`),
      durationMs !== undefined ? { generateMs: durationMs } : undefined
    );
  }

  return finish(
    {
      intent,
      effectivePrompt,
      overrides,
      source: "local-llm",
      llmUsed: true,
      explanation: parsed.plan.explanation,
      modelId,
      durationMs,
    },
    durationMs !== undefined ? { generateMs: durationMs } : undefined
  );
}
