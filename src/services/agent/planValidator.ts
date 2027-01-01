/**
 * Plan Validator for the Vireon Director.
 *
 * The local LLM (or any conversational follow-up) only ever proposes overrides.
 * Before anything can execute, the resulting typed `AgentPlan` is validated
 * against the real app libraries and safety rules:
 *  - every enabled step maps to a registered real tool;
 *  - template / caption / music / motion / shape / filter ids really exist;
 *  - speed changes are targeted and explicitly requested;
 *  - user negations are respected;
 *  - destructive timeline operations have explicit user consent.
 */

import type { MediaItem } from "@/context/MediaContext";
import type { BuiltinTrack } from "@/lib/builtinMusic";
import { BUILTIN_TRACKS } from "@/lib/builtinMusic";
import { SMART_TEMPLATES } from "@/lib/smartTemplates";
import { TEXT_TEMPLATES } from "@/lib/textTemplatesLibrary";
import { parseBrief, requestsExplicitSpeedChange } from "./brief";
import type { AgentPlan, AgentStepId } from "./types";
import {
  getAgentTool,
  isBundledFont,
  isKnownCaptionTemplateId,
  isKnownFilterType,
  isKnownMotionPresetId,
  isKnownMusicTrackId,
  isKnownShapePresetId,
  isKnownSmartTemplateId,
  type AgentToolDescriptor,
} from "./toolRegistry";

export type PlanValidationSeverity = "error" | "warning";

export interface PlanValidationIssue {
  code: string;
  severity: PlanValidationSeverity;
  message: string;
  messageEn: string;
  stepId?: AgentStepId;
}

export interface PlanValidationContext {
  media?: MediaItem[];
  /** Override bundled music library when a caller injects one. */
  musicLibrary?: BuiltinTrack[];
  /** Original user request (or composed conversation prompt) for consent/negation checks. */
  userText?: string;
  /** Steps the user explicitly approved in the UI plan preview. */
  approvedStepIds?: AgentStepId[];
  /** Known speakable-source availability when media is not passed. */
  hasSpeakableSource?: boolean;
}

export interface PlanValidationResult {
  ok: boolean;
  errors: PlanValidationIssue[];
  warnings: PlanValidationIssue[];
  issues: PlanValidationIssue[];
}

const ASPECTS = new Set(["16_9", "9_16", "1_1", "4_5", "keep"]);
const TRANSITIONS = new Set(["fade", "dissolve", "slide", "zoom", "blur", "wipe", "glitch", "whip-pan"]);
const SPEED_MODES = new Set(["none", "slow", "fast", "ramp"]);
const SPEED_SCOPES = new Set(["all", "first", "last", "indexes"]);
const MOTION_STYLES = new Set(["auto", "energetic", "cinematic", "minimal"]);
const ZOOM_DIRECTIONS = new Set(["in", "out", "both", "auto"]);

export class PlanValidationError extends Error {
  readonly code = "PLAN_VALIDATION_FAILED";
  readonly issues: PlanValidationIssue[];
  constructor(issues: PlanValidationIssue[]) {
    super(
      `Plan validation failed: ${issues
        .slice(0, 3)
        .map((issue) => issue.code)
        .join(", ")}`
    );
    this.name = "PlanValidationError";
    this.issues = issues;
  }
}

function makeIssue(
  code: string,
  message: string,
  messageEn: string,
  severity: PlanValidationSeverity = "error",
  stepId?: AgentStepId
): PlanValidationIssue {
  return { code, severity, message, messageEn, ...(stepId ? { stepId } : {}) };
}

function musicIds(library?: BuiltinTrack[]): ReadonlySet<string> {
  const source = library && library.length > 0 ? library : BUILTIN_TRACKS;
  return new Set(source.map((track) => track.id));
}

function isDestructiveRequested(stepId: AgentStepId, userText: string): boolean {
  const parsed = parseBrief(userText);
  switch (stepId) {
    case "montage":
      return parsed.wantMontage;
    case "broll":
      return parsed.wantBroll;
    case "silence":
      return parsed.wantSilenceCut;
    case "speed":
      return requestsExplicitSpeedChange(userText) && Boolean(parsed.speedTargetScope);
    default:
      return true;
  }
}

export function validateDirectorPlan(
  plan: AgentPlan,
  ctx: PlanValidationContext = {}
): PlanValidationResult {
  const issues: PlanValidationIssue[] = [];
  const add = (
    code: string,
    ar: string,
    en: string,
    severity: PlanValidationSeverity = "error",
    stepId?: AgentStepId
  ) => {
    issues.push(makeIssue(code, ar, en, severity, stepId));
  };

  const steps = Array.isArray(plan.steps) ? plan.steps : [];
  const stepById = new Map<AgentStepId, boolean>();
  const seen = new Set<string>();
  for (const step of steps) {
    if (seen.has(step.id)) {
      add(`duplicate_step:${step.id}`, "الخطة تحتوي خطوة مكررة.", `Plan contains a duplicate step: ${step.id}`, "error");
    }
    seen.add(step.id);
    stepById.set(step.id, Boolean(step.enabled));
    const tool = getAgentTool(step.id);
    if (!tool) {
      add(
        `unknown_tool:${step.id}`,
        "الخطة تشير إلى أداة غير مسجلة في سجل الأدوات.",
        `Plan references an unregistered tool: ${step.id}`,
        "error",
        step.id
      );
    }
  }
  const enabled = (id: AgentStepId) => stepById.get(id) === true;

  /* ---------------- duration / enums ---------------- */
  if (
    typeof plan.targetDuration !== "number" ||
    !Number.isFinite(plan.targetDuration) ||
    plan.targetDuration < 3 ||
    plan.targetDuration > 300
  ) {
    add(
      "invalid_target_duration",
      "مدة الهدف يجب أن تكون بين 3 و300 ثانية.",
      "Target duration must be between 3 and 300 seconds."
    );
  }
  if (!ASPECTS.has(plan.aspect)) {
    add("invalid_aspect", "نسبة العرض غير معروفة.", `Unknown aspect ratio: ${plan.aspect}`);
  }
  if (plan.transitionType !== undefined && !TRANSITIONS.has(plan.transitionType)) {
    add(
      "invalid_transition_type",
      "نوع الانتقال غير موجود في المحرر.",
      `Unknown transition type: ${plan.transitionType}`,
      "error",
      "transition"
    );
  }
  if (enabled("transition") && !plan.transitionType) {
    add(
      "transition_missing_type",
      "خطوة الانتقالات مفعّلة بدون نوع انتقال.",
      "Transition step is enabled without a transition type.",
      "error",
      "transition"
    );
  }
  if (plan.motionStyle !== undefined && !MOTION_STYLES.has(plan.motionStyle)) {
    add(
      "invalid_motion_style",
      "ستايل الموشن جرافيك غير معروف.",
      `Unknown motion style: ${plan.motionStyle}`,
      "error",
      "motion"
    );
  }
  if (!ZOOM_DIRECTIONS.has(plan.zoomDirection)) {
    add("invalid_zoom_direction", "اتجاه الزوم غير معروف.", `Unknown zoom direction: ${plan.zoomDirection}`, "error", "zoom");
  }
  if (!/^#[0-9a-fA-F]{3,8}$/.test(plan.accentColor || "")) {
    add(
      "invalid_accent_color",
      "لون التمييز غير صالح.",
      `Invalid accent colour: ${plan.accentColor}`,
      "warning"
    );
  }

  /* ---------------- real library ids ---------------- */
  if (!isKnownSmartTemplateId(plan.templateId) || !SMART_TEMPLATES.some((t) => t.id === plan.templateId)) {
    add(
      "unknown_template",
      "قالب المونتاج غير موجود في المكتبة الحقيقية.",
      `Unknown smart template id: ${plan.templateId}`,
      "error",
      "montage"
    );
  }
  if (!isKnownCaptionTemplateId(plan.captionTemplateId) || !TEXT_TEMPLATES.some((t) => t.id === plan.captionTemplateId)) {
    add(
      "unknown_caption_template",
      "قالب الكابشن غير موجود في المكتبة الحقيقية.",
      `Unknown caption template id: ${plan.captionTemplateId}`,
      "error",
      "captions"
    );
  }
  const knownMusic = musicIds(ctx.musicLibrary);
  if (plan.musicTrackId !== undefined && !isKnownMusicTrackId(plan.musicTrackId, knownMusic)) {
    add(
      "unknown_music_track",
      "المقطع الموسيقي غير موجود في المكتبة المرفقة.",
      `Unknown bundled music track id: ${plan.musicTrackId}`,
      "error",
      "music"
    );
  }
  if (enabled("music") && !plan.musicTrackId) {
    add(
      "music_missing_track",
      "خطوة الموسيقى مفعّلة بدون مقطع حقيقي من المكتبة.",
      "Music step is enabled without a real bundled track.",
      "error",
      "music"
    );
  }
  if (plan.filterType !== undefined && !isKnownFilterType(plan.filterType)) {
    add(
      "unknown_filter",
      "الفلتر غير موجود في محرك الفلاتر.",
      `Unknown filter type: ${plan.filterType}`,
      "error",
      "filter"
    );
  }
  if (enabled("filter") && !plan.filterType) {
    add(
      "filter_missing_type",
      "خطوة التدريج اللوني مفعّلة بدون فلتر حقيقي.",
      "Colour-grade step is enabled without a real filter.",
      "error",
      "filter"
    );
  }

  /* ---------------- motion presets & timing ---------------- */
  for (const id of plan.motionPresetIds ?? []) {
    if (!isKnownMotionPresetId(id)) {
      add(
        `unknown_motion_preset:${id}`,
        "نمط الموشن جرافيك غير موجود.",
        `Unknown motion preset id: ${id}`,
        "error",
        "motion"
      );
    }
  }
  for (const id of plan.motionPresetHints ?? []) {
    if (!isKnownMotionPresetId(id)) {
      add(
        `unknown_motion_hint:${id}`,
        "تلميح الموشن جرافيك غير موجود.",
        `Unknown motion preset hint: ${id}`,
        "error",
        "motion"
      );
    }
  }
  if (enabled("motion") && (plan.motionPresetIds ?? []).length === 0) {
    add(
      "motion_missing_presets",
      "خطوة الموشن جرافيك مفعّلة بدون أنماط حقيقية.",
      "Motion step is enabled without any real preset.",
      "error",
      "motion"
    );
  }
  if (plan.motionStoryboard) {
    const storyboard = plan.motionStoryboard;
    if (!Array.isArray(storyboard.scenes) || storyboard.scenes.length === 0) {
      add(
        "motion_storyboard_empty",
        "قصة الموشن جرافيك بلا مشاهد.",
        "Motion storyboard has no scenes.",
        "error",
        "motion"
      );
    } else {
      storyboard.scenes.forEach((scene, index) => {
        if (!isKnownMotionPresetId(scene.preset)) {
          add(
            `unknown_storyboard_preset:${scene.preset}`,
            "مشهد الموشن جرافيك يستخدم نمطًا غير موجود.",
            `Storyboard scene ${index + 1} uses unknown preset: ${scene.preset}`,
            "error",
            "motion"
          );
        }
        const { startRatio, spanRatio } = scene;
        const validTiming =
          Number.isFinite(startRatio) &&
          Number.isFinite(spanRatio) &&
          startRatio >= 0 &&
          startRatio <= 1 &&
          spanRatio > 0 &&
          startRatio + spanRatio <= 1.001;
        if (!validTiming) {
          add(
            `invalid_storyboard_timing:${index}`,
            "توقيت مشهد الموشن جرافيك خارج حدود الفيديو.",
            `Storyboard scene ${index + 1} timing is outside the timeline (${startRatio}+${spanRatio}).`,
            "error",
            "motion"
          );
        }
        if (scene.preset && !isKnownMotionPresetId(scene.preset)) {
          return;
        }
        // Storyboard presets render with the bundled Cairo family; flag any
        // future explicit font override that is not actually bundled.
        const explicitFont = (scene as { font?: string }).font;
        if (explicitFont && !isBundledFont(explicitFont)) {
          add(
            `unbundled_font:${explicitFont}`,
            "الخط المطلوب لطبقة الموشن غير مرفق بالتطبيق.",
            `Motion layer requests a font that is not bundled: ${explicitFont}`,
            "error",
            "motion"
          );
        }
      });
    }
  }

  /* ---------------- shape presets ---------------- */
  for (const id of plan.shapePresetIds ?? []) {
    if (!isKnownShapePresetId(id)) {
      add(
        `unknown_shape_preset:${id}`,
        "نمط الأشكال الهندسية غير موجود.",
        `Unknown shape preset id: ${id}`,
        "error",
        "shapes"
      );
    }
  }
  if (enabled("shapes") && (plan.shapePresetIds ?? []).length === 0) {
    add(
      "shapes_missing_presets",
      "خطوة الأشكال مفعّلة بدون أنماط حقيقية.",
      "Shapes step is enabled without any real preset.",
      "error",
      "shapes"
    );
  }

  /* ---------------- media-dependent checks ---------------- */
  const media = ctx.media;
  const videoCount = media ? media.filter((m) => m.type === "video").length : undefined;
  const imageCount = media ? media.filter((m) => m.type === "image").length : undefined;
  const audioCount = media ? media.filter((m) => (m.type as string) === "audio").length : undefined;
  const speakable =
    ctx.hasSpeakableSource !== undefined
      ? ctx.hasSpeakableSource
      : media
        ? (videoCount ?? 0) + (audioCount ?? 0) > 0
        : undefined;

  if (media && media.length === 0) {
    for (const id of ["montage", "motion", "shapes", "zoom", "keyframes", "broll"] as AgentStepId[]) {
      if (enabled(id)) {
        add(
          `step_without_media:${id}`,
          "خطوة تحتاج وسائط بينما المشروع فارغ.",
          `Step ${id} needs project media but the project is empty.`,
          "error",
          id
        );
      }
    }
  }
  if (enabled("captions") && speakable === false) {
    add(
      "captions_without_audio_source",
      "لا يوجد مصدر صوت لتفريغ الكلام.",
      "Captions need an audio or video source but none exists.",
      "error",
      "captions"
    );
  }
  if (enabled("silence") && media && (videoCount ?? 0) === 0) {
    add(
      "silence_without_video",
      "حذف الصمت يحتاج فيديو بصوت.",
      "Silence removal needs video with audio.",
      "error",
      "silence"
    );
  }
  if (enabled("broll")) {
    if (!enabled("montage")) {
      add(
        "broll_requires_montage",
        "إدراج B-roll يتم أثناء بناء المونتاج فقط.",
        "B-roll insertion requires the montage step to be enabled.",
        "error",
        "broll"
      );
    }
    const ids = plan.brollMediaIds ?? [];
    if (ids.length === 0) {
      add(
        "broll_missing_media",
        "خطوة B-roll مفعّلة بدون وسائط حقيقية.",
        "B-roll step is enabled without any real media.",
        "error",
        "broll"
      );
    }
    if (media) {
      const mediaIds = new Set(media.map((item) => item.id));
      for (const id of ids) {
        if (!mediaIds.has(id)) {
          add(
            `broll_unknown_media:${id}`,
            "B-roll يشير إلى وسائط غير موجودة في المكتبة.",
            `B-roll references media not in the library: ${id}`,
            "error",
            "broll"
          );
        }
      }
    }
  }
  if (enabled("title") && !(plan.titleText ?? "").trim()) {
    add(
      "title_missing_text",
      "خطوة العنوان مفعّلة بدون نص.",
      "Title step is enabled without any text.",
      "error",
      "title"
    );
  }
  if (enabled("transition") && media && (videoCount ?? 0) + (imageCount ?? 0) < 2) {
    add(
      "transition_needs_two_shots",
      "الانتقالات تحتاج أكثر من لقطة واحدة.",
      "Transitions need more than one visual source.",
      "warning",
      "transition"
    );
  }

  /* ---------------- speed safety ---------------- */
  if (!SPEED_MODES.has(plan.speedMode)) {
    add("invalid_speed_mode", "نمط السرعة غير معروف.", `Unknown speed mode: ${plan.speedMode}`, "error", "speed");
  }
  if (enabled("speed")) {
    if (plan.speedMode === "none") {
      add(
        "speed_step_without_mode",
        "خطوة السرعة مفعّلة بدون نمط سرعة.",
        "Speed step is enabled without a speed mode.",
        "error",
        "speed"
      );
    }
    if (!plan.speedTargetScope || !SPEED_SCOPES.has(plan.speedTargetScope)) {
      add(
        "speed_without_target",
        "تغيير السرعة يحتاج لقطة محددة صراحة؛ لن تُطبَّق على كل اللقطات تلقائيًا.",
        "A speed change needs an explicitly targeted clip; it is never defaulted to all clips.",
        "error",
        "speed"
      );
    } else if (plan.speedTargetScope === "indexes") {
      const indexes = plan.speedTargetIndexes ?? [];
      if (indexes.length === 0 || indexes.some((idx) => !Number.isInteger(idx) || idx < 0)) {
        add(
          "speed_invalid_indexes",
          "فهارس اللقطات المحددة للسرعة غير صالحة.",
          "Speed target indexes are empty or invalid.",
          "error",
          "speed"
        );
      }
    }
  } else if (plan.speedMode !== "none") {
    add(
      "speed_mode_without_enabled_step",
      "نمط السرعة محدد بينما خطوة السرعة غير مفعّلة.",
      "A speed mode is set while the speed step is disabled.",
      "error",
      "speed"
    );
  }
  if (plan.speedMode !== "none" && ctx.userText !== undefined && !requestsExplicitSpeedChange(ctx.userText)) {
    add(
      "speed_without_explicit_request",
      "تغيير سرعة التشغيل يحتاج طلبًا صريحًا من المستخدم.",
      "A playback speed change needs an explicit user request.",
      "error",
      "speed"
    );
  }

  /* ---------------- user negations ---------------- */
  const negated = new Set<AgentStepId>(plan.brief?.negatedSteps ?? []);
  for (const step of steps) {
    if (step.enabled && negated.has(step.id)) {
      add(
        `enabled_negated_step:${step.id}`,
        "الخطة تفعّل خطوة طلب المستخدم استبعادها.",
        `Plan enables a step the user explicitly excluded: ${step.id}`,
        "error",
        step.id
      );
    }
  }

  /* ---------------- destructive consent ---------------- */
  const consentCheckable = ctx.userText !== undefined || ctx.approvedStepIds !== undefined;
  if (consentCheckable) {
    const approved = new Set(ctx.approvedStepIds ?? []);
    for (const step of steps) {
      if (!step.enabled) continue;
      const tool: AgentToolDescriptor | undefined = getAgentTool(step.id);
      if (!tool?.requiresExplicitConsent) continue;
      if (approved.has(step.id)) continue;
      const requested = ctx.userText !== undefined && isDestructiveRequested(step.id, ctx.userText);
      if (!requested) {
        add(
          `missing_explicit_consent:${step.id}`,
          "العملية الحساسة تحتاج طلبًا صريحًا من المستخدم أو موافقة على الخطة.",
          `Destructive operation needs explicit user request or plan approval: ${step.id}`,
          "error",
          step.id
        );
      }
    }
  }

  // Deduplicate identical issues while keeping order.
  const deduped: PlanValidationIssue[] = [];
  const keys = new Set<string>();
  for (const issue of issues) {
    const key = `${issue.severity}|${issue.code}|${issue.stepId ?? ""}`;
    if (keys.has(key)) continue;
    keys.add(key);
    deduped.push(issue);
  }
  const errors = deduped.filter((issue) => issue.severity === "error");
  const warnings = deduped.filter((issue) => issue.severity === "warning");
  return { ok: errors.length === 0, errors, warnings, issues: deduped };
}

/** Throws `PlanValidationError` when the plan has any validation error. */
export function assertValidDirectorPlan(plan: AgentPlan, ctx: PlanValidationContext = {}): void {
  const result = validateDirectorPlan(plan, ctx);
  if (!result.ok) throw new PlanValidationError(result.errors);
}
