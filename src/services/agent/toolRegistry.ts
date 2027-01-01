/**
 * Local Director Tool Registry.
 *
 * Every director step maps to a real, inspectable tool that already exists in
 * the app (bundled music library, smart templates, caption templates, shared
 * motion/shape renderer, local montage engine, local Whisper captions, etc.).
 * The registry is the single source of truth for which tools exist, which of
 * them mutate the user's timeline (and therefore need explicit consent), and
 * which ids are real library entries. Nothing is invented here.
 */

import type { FilterType } from "@/context/MediaContext";
import { SMART_TEMPLATES } from "@/lib/smartTemplates";
import { TEXT_TEMPLATES } from "@/lib/textTemplatesLibrary";
import { BUILTIN_TRACKS } from "@/lib/builtinMusic";
import { MOTION_PRESETS, getMotionPreset } from "@/lib/motionGraphics";
import type { AgentStepId } from "./types";
import { COLOR_PRESETS, GEOMETRIC_PRESETS, LINE_PRESETS } from "./directorEffects";

export type AgentToolEffect =
  | "analysis"
  | "timeline"
  | "look"
  | "overlay"
  | "audio"
  | "captions"
  | "ui";

export interface AgentToolDescriptor {
  id: AgentStepId;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  effect: AgentToolEffect;
  /** True when the tool removes, replaces or restructures the user's timeline. */
  destructive: boolean;
  /** Destructive tools need explicit user request or explicit plan approval. */
  requiresExplicitConsent: boolean;
  /** Real library ids/templates the tool consumes, when any. */
  library?: "smart-templates" | "caption-templates" | "music-library" | "motion-presets" | "shape-presets" | "filters";
  /** Real local engine that executes the tool. */
  engineAr: string;
  engineEn: string;
}

export const AGENT_TOOL_REGISTRY: Record<AgentStepId, AgentToolDescriptor> = {
  analyze: {
    id: "analyze",
    nameAr: "تحليل وفهم الفيديو",
    nameEn: "Analyse & understand footage",
    descriptionAr: "أخذ عينات إطارات حقيقية عبر كامل المدة وقياس الحركة والسطوع والألوان والمشاهد محليًا.",
    descriptionEn: "Sample real frames across the full duration and measure motion, brightness, colour and scenes locally.",
    effect: "analysis",
    destructive: false,
    requiresExplicitConsent: false,
    engineAr: "مُنشئ عينات الفيديو + عامل تحليل الفيديو المحلي + MediaPipe محلي",
    engineEn: "Local frame sampler + video-analysis worker + on-device MediaPipe",
  },
  montage: {
    id: "montage",
    nameAr: "بناء المونتاج",
    nameEn: "Build the cut",
    descriptionAr: "إعادة بناء التايم لاين من الوسائط المختارة بقالب ذكي حقيقي.",
    descriptionEn: "Rebuild the timeline from selected media using a real smart template.",
    effect: "timeline",
    destructive: true,
    requiresExplicitConsent: true,
    library: "smart-templates",
    engineAr: "محرك المونتاج التلقائي المحلي",
    engineEn: "Local automatic montage engine",
  },
  speed: {
    id: "speed",
    nameAr: "سرعة اللقطات",
    nameEn: "Clip speed",
    descriptionAr: "تعديل سرعة التشغيل للقطات المحددة صراحة فقط (سلو موشن/تسريع/منحنى).",
    descriptionEn: "Change playback speed only on explicitly targeted clips (slow/fast/ramp).",
    effect: "timeline",
    destructive: true,
    requiresExplicitConsent: true,
    engineAr: "محرر اللقطات ومنحنيات السرعة",
    engineEn: "Clip editor & speed-curve engine",
  },
  transition: {
    id: "transition",
    nameAr: "انتقالات بين اللقطات",
    nameEn: "Shot transitions",
    descriptionAr: "إضافة نوع انتقال حقيقي بين اللقطات.",
    descriptionEn: "Insert a real transition between shots.",
    effect: "timeline",
    destructive: false,
    requiresExplicitConsent: false,
    engineAr: "محرك الانتقالات",
    engineEn: "Transition renderer",
  },
  broll: {
    id: "broll",
    nameAr: "إدراج B-roll",
    nameEn: "Insert B-roll",
    descriptionAr: "إدراج وسائط حقيقية من مكتبة المستخدم كقطع إضافية.",
    descriptionEn: "Insert real media from the user's library as extra cutaways.",
    effect: "timeline",
    destructive: true,
    requiresExplicitConsent: true,
    engineAr: "محرر التايم لاين",
    engineEn: "Timeline editor",
  },
  silence: {
    id: "silence",
    nameAr: "حذف الصمت",
    nameEn: "Remove silence",
    descriptionAr: "كشف فترات الصمت من الصوت الفعلي وحذفها من التايم لاين.",
    descriptionEn: "Detect silent ranges from real audio and cut them from the timeline.",
    effect: "timeline",
    destructive: true,
    requiresExplicitConsent: true,
    engineAr: "كاشف الصمت المحلي + محرر التايم لاين",
    engineEn: "Local silence detector + timeline editor",
  },
  motion: {
    id: "motion",
    nameAr: "موشن جرافيك",
    nameEn: "Motion graphics",
    descriptionAr: "طبقات موشن جرافيك إجرائية تُرسم عبر أداة الرسم المشتركة للمعاينة والتصدير.",
    descriptionEn: "Procedural motion-graphic layers drawn through the shared preview/export canvas utility.",
    effect: "overlay",
    destructive: false,
    requiresExplicitConsent: false,
    library: "motion-presets",
    engineAr: "عارض الموشن جرافيك المشترك",
    engineEn: "Shared motion-graphics renderer",
  },
  shapes: {
    id: "shapes",
    nameAr: "أشكال هندسية وخطوط",
    nameEn: "Geometric shapes & lines",
    descriptionAr: "أشكال وخطوط وأشرطة لونية إجرائية عبر نفس أداة الرسم المشتركة.",
    descriptionEn: "Procedural shapes, lines and colour bars through the same shared canvas utility.",
    effect: "overlay",
    destructive: false,
    requiresExplicitConsent: false,
    library: "shape-presets",
    engineAr: "عارض الأشكال المشترك",
    engineEn: "Shared shape overlay renderer",
  },
  zoom: {
    id: "zoom",
    nameAr: "زوم إن / زوم أوت",
    nameEn: "Zoom in / out",
    descriptionAr: "كيم فريم مقياس وتحريك حقيقي لكل لقطة.",
    descriptionEn: "Real per-clip scale/pan keyframes.",
    effect: "look",
    destructive: false,
    requiresExplicitConsent: false,
    engineAr: "محرك الكيم فريم",
    engineEn: "Keyframe engine",
  },
  keyframes: {
    id: "keyframes",
    nameAr: "كيم فريم",
    nameEn: "Keyframes",
    descriptionAr: "كيم فريم للطبقات واللقطات وشدة التدريج اللوني.",
    descriptionEn: "Keyframes for layers, clips and colour-grade intensity.",
    effect: "look",
    destructive: false,
    requiresExplicitConsent: false,
    engineAr: "محرك الكيم فريم",
    engineEn: "Keyframe engine",
  },
  filter: {
    id: "filter",
    nameAr: "التدريج اللوني",
    nameEn: "Colour grade",
    descriptionAr: "تطبيق فلتر حقيقي من فلاتر المحرر.",
    descriptionEn: "Apply a real filter that exists in the editor.",
    effect: "look",
    destructive: false,
    requiresExplicitConsent: false,
    library: "filters",
    engineAr: "محرك الفلاتر",
    engineEn: "Filter renderer",
  },
  title: {
    id: "title",
    nameAr: "عنوان على الشاشة",
    nameEn: "On-screen title",
    descriptionAr: "كتابة النص المطلوب على أول ثانيتين.",
    descriptionEn: "Draw the requested text over the first two seconds.",
    effect: "overlay",
    destructive: false,
    requiresExplicitConsent: false,
    engineAr: "محرر الطبقات النصية",
    engineEn: "Text layer editor",
  },
  music: {
    id: "music",
    nameAr: "إضافة موسيقى",
    nameEn: "Add music",
    descriptionAr: "اختيار مقطع من مكتبة الموسيقى المرفقة وفق البيانات الوصفية الحقيقية.",
    descriptionEn: "Choose a track from the bundled music library by real metadata.",
    effect: "audio",
    destructive: false,
    requiresExplicitConsent: false,
    library: "music-library",
    engineAr: "مكتبة الموسيقى المرفقة",
    engineEn: "Bundled music library",
  },
  captions: {
    id: "captions",
    nameAr: "كابشن ذكي",
    nameEn: "Smart captions",
    descriptionAr: "تفريغ الكلام محليًا بـ Whisper ثم قالب كابشن حقيقي.",
    descriptionEn: "Transcribe speech locally with Whisper, then apply a real caption template.",
    effect: "captions",
    destructive: false,
    requiresExplicitConsent: false,
    library: "caption-templates",
    engineAr: "Whisper المحلي + مكتبة قوالب الكابشن",
    engineEn: "Local Whisper + caption template library",
  },
  finish: {
    id: "finish",
    nameAr: "اللمسات الأخيرة",
    nameEn: "Final touches",
    descriptionAr: "ضبط نسبة العرض وستايل الكابشن.",
    descriptionEn: "Set the canvas aspect ratio and caption style.",
    effect: "look",
    destructive: false,
    requiresExplicitConsent: false,
    engineAr: "إعدادات المشروع",
    engineEn: "Project settings",
  },
  export: {
    id: "export",
    nameAr: "فتح التصدير",
    nameEn: "Open export",
    descriptionAr: "فتح نافذة التصدير بعد التطبيق.",
    descriptionEn: "Open the export sheet after applying.",
    effect: "ui",
    destructive: false,
    requiresExplicitConsent: false,
    engineAr: "نافذة التصدير",
    engineEn: "Export sheet",
  },
};

export function getAgentTool(id: string): AgentToolDescriptor | undefined {
  return (AGENT_TOOL_REGISTRY as Record<string, AgentToolDescriptor | undefined>)[id];
}

export function listAgentTools(): AgentToolDescriptor[] {
  return Object.values(AGENT_TOOL_REGISTRY);
}

export const SMART_TEMPLATE_IDS: ReadonlySet<string> = new Set(SMART_TEMPLATES.map((t) => t.id));
export const CAPTION_TEMPLATE_IDS: ReadonlySet<string> = new Set(TEXT_TEMPLATES.map((t) => t.id));
export const MUSIC_TRACK_IDS: ReadonlySet<string> = new Set(BUILTIN_TRACKS.map((t) => t.id));
export const MOTION_PRESET_IDS: ReadonlySet<string> = new Set(MOTION_PRESETS.map((p) => p.id));
export const SHAPE_PRESET_IDS: ReadonlySet<string> = new Set([
  ...LINE_PRESETS,
  ...GEOMETRIC_PRESETS,
  ...COLOR_PRESETS,
]);

export const REAL_FILTER_TYPES: readonly FilterType[] = [
  "brightness",
  "contrast",
  "saturate",
  "grayscale",
  "sepia",
  "blur",
  "hue-rotate",
  "invert",
  "vintage",
  "warm",
  "cool",
  "dramatic",
  "noir",
  "fade-edge",
  "duotone",
  "dream",
  "neon",
  "sepia-blue",
  "cyberpunk-teal-orange",
  "emerald-forest",
  "golden-hour",
  "vaporwave-pastel",
  "polaroid-matte",
  "monochrome-red",
  "cinematic-2383",
  "fuji-velvia",
  "bleach-bypass",
  "sunset-miami",
  "matrix-cyber-green",
  "soft-peach-skin",
];
export const FILTER_TYPE_IDS: ReadonlySet<string> = new Set(REAL_FILTER_TYPES);

/**
 * Fonts that are actually bundled with the app (see `main.tsx` fontsource
 * imports). The director must never silently substitute a font that is not
 * shipped; validation flags any unknown font instead.
 */
export const BUNDLED_FONT_FAMILIES: readonly string[] = [
  "Cairo",
  "Tajawal",
  "Changa",
  "Amiri",
  "IBM Plex Sans Arabic",
  "Noto Kufi Arabic",
  "Archivo Black",
  "Outfit",
  "Plus Jakarta Sans",
  "Syne",
];
const BUNDLED_FONT_SET = new Set(BUNDLED_FONT_FAMILIES.map((f) => f.toLowerCase()));

export function isKnownSmartTemplateId(id: string | undefined): boolean {
  return Boolean(id && SMART_TEMPLATE_IDS.has(id));
}

export function isKnownCaptionTemplateId(id: string | undefined): boolean {
  return Boolean(id && CAPTION_TEMPLATE_IDS.has(id));
}

export function isKnownMusicTrackId(id: string | undefined, libraryIds?: ReadonlySet<string>): boolean {
  if (!id) return false;
  if (libraryIds) return libraryIds.has(id);
  return MUSIC_TRACK_IDS.has(id);
}

export function isKnownMotionPresetId(id: string | undefined): boolean {
  return Boolean(id && MOTION_PRESET_IDS.has(id) && getMotionPreset(id));
}

export function isKnownShapePresetId(id: string | undefined): boolean {
  return Boolean(id && SHAPE_PRESET_IDS.has(id));
}

export function isKnownFilterType(id: string | undefined): boolean {
  return Boolean(id && FILTER_TYPE_IDS.has(id));
}

export function isBundledFont(font: string | undefined): boolean {
  return Boolean(font && BUNDLED_FONT_SET.has(font.trim().toLowerCase()));
}
