/**
 * Topic-aware motion-graphics planner (100% on-device, procedural).
 *
 * Reads the user's topic/request, detects what the video is about (Arabic or
 * English), and turns it into a short storyboard of professional motion-graphic
 * scenes rendered by the shared canvas engine (`motionGraphics.ts`). No remote
 * service, no downloaded templates: every graphic is drawn procedurally so the
 * preview and export stay identical offline.
 */
import type { OverlayItem } from "@/context/MediaContext";
import { getMotionPreset } from "./motionGraphics";
import type { EnergyPoint } from "./motionDirector";
import {
  facesNearTime,
  pickFaceSafePosition,
  TEXT_OVERLAY_BOX,
  SHAPE_OVERLAY_BOX,
  type FaceBoxLike,
} from "./motionPlacement";

export type MotionTopicId =
  | "tech"
  | "food"
  | "travel"
  | "fitness"
  | "finance"
  | "education"
  | "celebration"
  | "news"
  | "fashion"
  | "gaming"
  | "realestate"
  | "health"
  | "sports"
  | "business"
  | "general";

export interface MotionStoryboardScene {
  preset: string;
  text: string;
  subText?: string;
  /** Relative start inside the timeline (0..1). */
  startRatio: number;
  /** Relative duration inside the timeline (0..1). */
  spanRatio: number;
  role: "topic" | "headline" | "data" | "steps" | "closing";
}

export interface MotionStoryboard {
  topic: MotionTopicId;
  topicLabelAr: string;
  topicLabelEn: string;
  headline: string;
  accent: string;
  secondary: string;
  scenes: MotionStoryboardScene[];
}

interface TopicRule {
  id: MotionTopicId;
  labelAr: string;
  labelEn: string;
  icon: string;
  accent: string;
  secondary: string;
  keywords: string[];
  headlineAr: string;
  headlineEn: string;
  stepsAr: string[];
  stepsEn: string[];
  mid:
    | { preset: "step-flow" | "checklist" | "timeline-milestones" | "bar-chart" | "location-route" | "comparison-split"; kind: string }
    | null;
}

const RULES: TopicRule[] = [
  {
    id: "tech", labelAr: "تقنية", labelEn: "Tech", icon: "tech", accent: "#22d3ee", secondary: "#8b5cf6",
    keywords: ["تقنية", "تكنولوجيا", "برمجة", "كود", "تطبيق", "تطبيقات", "ذكاء اصطناعي", "حاسوب", "هاتف", "جوال", "موقع", "tech", "technology", "software", "app", "code", "programming", "ai", "gadget", "startup"],
    headlineAr: "التقنية تصنع الفرق", headlineEn: "Tech in Motion",
    stepsAr: ["الفكرة", "البناء", "الإطلاق"], stepsEn: ["Idea", "Build", "Launch"],
    mid: { preset: "step-flow", kind: "steps" },
  },
  {
    id: "food", labelAr: "طعام", labelEn: "Food", icon: "food", accent: "#f97316", secondary: "#facc15",
    keywords: ["قهوة", "قهوه", "طعام", "طبخ", "وصفة", "وصفات", "مطعم", "مقهى", "حلوى", "حلويات", "بيتزا", "شاورما", "food", "recipe", "coffee", "restaurant", "cooking", "cafe", "dessert", "pizza"],
    headlineAr: "نكهة تستحق التجربة", headlineEn: "Made to Savour",
    stepsAr: ["المكونات", "التحضير", "التقديم"], stepsEn: ["Ingredients", "Method", "Serve"],
    mid: { preset: "checklist", kind: "steps" },
  },
  {
    id: "travel", labelAr: "سفر", labelEn: "Travel", icon: "travel", accent: "#10b981", secondary: "#38bdf8",
    keywords: ["سفر", "رحلة", "رحلة", "سياحة", "طيران", "شاطئ", "جبل", "جمال", "مغامرة", "travel", "trip", "tour", "flight", "beach", "mountain", "adventure", "destination"],
    headlineAr: "الرحلة تبدأ الآن", headlineEn: "The Journey Starts",
    stepsAr: ["الانطلاق", "الطريق", "الوصول"], stepsEn: ["Depart", "Explore", "Arrive"],
    mid: { preset: "location-route", kind: "route" },
  },
  {
    id: "fitness", labelAr: "لياقة", labelEn: "Fitness", icon: "fitness", accent: "#ef4444", secondary: "#f59e0b",
    keywords: ["رياضة", "تمارين", "تمرين", "جيم", "لياقة", "عضلات", "دايت", "تخسيس", "fitness", "workout", "gym", "training", "muscle", "diet", "exercise"],
    headlineAr: "قوة تبدأ بخطوة", headlineEn: "Stronger Every Day",
    stepsAr: ["الإحماء", "التمرين", "الاستشفاء"], stepsEn: ["Warm Up", "Train", "Recover"],
    mid: { preset: "checklist", kind: "steps" },
  },
  {
    id: "finance", labelAr: "مال", labelEn: "Finance", icon: "finance", accent: "#10b981", secondary: "#facc15",
    keywords: ["مال", "استثمار", "تداول", "عملة", "عملات", "ربح", "ميزانية", "توفير", "دخل", "محفظة", "finance", "money", "invest", "investing", "crypto", "trading", "budget", "saving", "salary"],
    headlineAr: "قرارات مالية أذكى", headlineEn: "Smarter Money Moves",
    stepsAr: ["الدخل", "التوفير", "الاستثمار"], stepsEn: ["Earn", "Save", "Invest"],
    mid: { preset: "bar-chart", kind: "steps" },
  },
  {
    id: "education", labelAr: "تعليم", labelEn: "Education", icon: "education", accent: "#38bdf8", secondary: "#a78bfa",
    keywords: ["تعليم", "درس", "شرح", "دورة", "دراسة", "مدرسة", "جامعة", "تعلم", "امتحان", "مراجعة", "education", "tutorial", "lesson", "course", "learn", "study", "exam", "school", "university"],
    headlineAr: "تعلّم بطريقة أوضح", headlineEn: "Learn the Clear Way",
    stepsAr: ["الفكرة", "التطبيق", "المراجعة"], stepsEn: ["Concept", "Practice", "Review"],
    mid: { preset: "step-flow", kind: "steps" },
  },
  {
    id: "celebration", labelAr: "احتفال", labelEn: "Celebration", icon: "celebration", accent: "#f472b6", secondary: "#fbbf24",
    keywords: ["عيد", "حفل", "زفاف", "نجاح", "تخرج", "احتفال", "ميلاد", "ذكرى", "مناسبة", "عرس", "party", "wedding", "birthday", "celebration", "success", "anniversary"],
    headlineAr: "لحظة تستحق الاحتفال", headlineEn: "A Moment to Celebrate",
    stepsAr: ["البداية", "اللحظة", "الذكرى"], stepsEn: ["Start", "Moment", "Memory"],
    mid: { preset: "timeline-milestones", kind: "steps" },
  },
  {
    id: "news", labelAr: "أخبار", labelEn: "News", icon: "news", accent: "#ef4444", secondary: "#f8fafc",
    keywords: ["خبر", "أخبار", "أخبار", "عاجل", "تقرير", "تحليل", "حدث", "news", "breaking", "report", "update", "headline"],
    headlineAr: "الخبر في دقيقة", headlineEn: "News in a Minute",
    stepsAr: ["الحدث", "التفاصيل", "الأثر"], stepsEn: ["Event", "Details", "Impact"],
    mid: { preset: "timeline-milestones", kind: "steps" },
  },
  {
    id: "fashion", labelAr: "أزياء", labelEn: "Fashion", icon: "fashion", accent: "#e879f9", secondary: "#fb7185",
    keywords: ["موضة", "ملابس", "أزياء", "ازياء", "ستايل", "إطلالة", "اطلالة", "جمال", "مكياج", "fashion", "outfit", "style", "clothing", "beauty", "makeup"],
    headlineAr: "إطلالة بتفاصيلها", headlineEn: "Style in the Details",
    stepsAr: ["التنسيق", "الإطلالة", "اللمسة"], stepsEn: ["Match", "Look", "Finish"],
    mid: { preset: "checklist", kind: "steps" },
  },
  {
    id: "gaming", labelAr: "ألعاب", labelEn: "Gaming", icon: "gaming", accent: "#22d3ee", secondary: "#f43f5e",
    keywords: ["لعبة", "ألعاب", "العاب", "جيمنج", "بلايستيشن", "قيمر", "esports", "gaming", "game", "gameplay", "playstation", "xbox", "valorant", "fortnite"],
    headlineAr: "استعد للجولة القادمة", headlineEn: "Next Level Play",
    stepsAr: ["ابدأ", "اربح", "ارتقِ"], stepsEn: ["Start", "Win", "Rank Up"],
    mid: { preset: "step-flow", kind: "steps" },
  },
  {
    id: "realestate", labelAr: "عقارات", labelEn: "Real Estate", icon: "realestate", accent: "#f59e0b", secondary: "#0ea5e9",
    keywords: ["عقار", "عقارات", "شقة", "بيت", "منزل", "إيجار", "ايجار", "أرض", "فيلا", "realestate", "property", "apartment", "house", "villa", "rent"],
    headlineAr: "منزل يناسب حياتك", headlineEn: "Find Your Space",
    stepsAr: ["الموقع", "المساحة", "التفاصيل"], stepsEn: ["Location", "Space", "Details"],
    mid: { preset: "checklist", kind: "steps" },
  },
  {
    id: "health", labelAr: "صحة", labelEn: "Health", icon: "health", accent: "#14b8a6", secondary: "#60a5fa",
    keywords: ["صحة", "طبي", "دواء", "مرض", "عافية", "نوم", "تغذية", "طبيب", "wellness", "health", "medical", "doctor", "sleep", "nutrition"],
    headlineAr: "صحة أفضل كل يوم", headlineEn: "Better Health Daily",
    stepsAr: ["افهم", "طبّق", "تابع"], stepsEn: ["Understand", "Apply", "Track"],
    mid: { preset: "checklist", kind: "steps" },
  },
  {
    id: "sports", labelAr: "رياضة", labelEn: "Sports", icon: "sports", accent: "#06b6d4", secondary: "#fde047",
    keywords: ["مباراة", "كرة", "هدف", "بطولة", "فريق", "لاعب", "ملعب", "دوري", "sports", "football", "soccer", "match", "goal", "league", "team"],
    headlineAr: "اللعب على أعلى مستوى", headlineEn: "Game Day Energy",
    stepsAr: ["الإحماء", "اللعب", "الفوز"], stepsEn: ["Warm Up", "Play", "Win"],
    mid: { preset: "step-flow", kind: "steps" },
  },
  {
    id: "business", labelAr: "أعمال", labelEn: "Business", icon: "business", accent: "#6366f1", secondary: "#22d3ee",
    keywords: ["مشروع", "شركة", "ريادة", "تسويق", "مبيعات", "عمل", "علامة", "منتج", "خدمة", "الزبائن", "business", "marketing", "sales", "company", "brand", "product", "startup", "service"],
    headlineAr: "فكرة تتحول إلى نمو", headlineEn: "From Idea to Growth",
    stepsAr: ["الفكرة", "السوق", "النمو"], stepsEn: ["Idea", "Market", "Growth"],
    mid: { preset: "bar-chart", kind: "steps" },
  },
];

const STYLE_TOPIC: Partial<Record<string, MotionTopicId>> = {
  food: "food",
  travel: "travel",
  sports: "sports",
  gaming: "gaming",
  tutorial: "education",
  luxury: "fashion",
  product: "business",
  podcast: "business",
  vlog: "travel",
};

const GENERAL_RULE: TopicRule = {
  id: "general", labelAr: "عام", labelEn: "General", icon: "general", accent: "#e8c27a", secondary: "#a855f7",
  keywords: [], headlineAr: "فكرة في صورة", headlineEn: "Story in Motion",
  stepsAr: ["البداية", "الرحلة", "الهدف"], stepsEn: ["Start", "Journey", "Goal"],
  mid: { preset: "timeline-milestones", kind: "steps" },
};

const TOPIC_BY_ID = new Map<MotionTopicId, TopicRule>([
  ...RULES.map((rule) => [rule.id, rule] as const),
  ["general", GENERAL_RULE],
]);

function normalizeText(input: string): string {
  return (input || "")
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[ؤئ]/g, "ء")
    .replace(/\s+/g, " ")
    .trim();
}

function containsKeyword(normalized: string, keyword: string): boolean {
  const k = normalizeText(keyword);
  if (!k) return false;
  if (k.includes(" ") || k.length >= 4 || /[\u0600-\u06FF]/.test(k)) return normalized.includes(k);
  return new RegExp(`(^|\\s)${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`).test(normalized);
}

/** Detect the video topic from the request/script using local keyword scoring. */
export function detectMotionTopic(text: string, style?: string): MotionTopicId {
  const normalized = normalizeText(text);
  let best: MotionTopicId = "general";
  let bestScore = 0;
  for (const rule of RULES) {
    let score = 0;
    for (const keyword of rule.keywords) {
      if (containsKeyword(normalized, keyword)) score += keyword.includes(" ") ? 2 : 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = rule.id;
    }
  }
  if (bestScore === 0 && style && STYLE_TOPIC[style]) return STYLE_TOPIC[style]!;
  return best;
}

function stripDurationMentions(text: string): string {
  return text
    .replace(/\b\d+(?:[.,]\d+)?\s*[:：]\s*\d+\b/g, " ")
    .replace(/\b\d{3,4}\s*[pP]\b/g, " ")
    .replace(/\d+(?:[.,]\d+)?\s*(?:ثانية|ثواني|ثوان|ث|دقيقة|دقائق|دقيقه|د|ثانيه|s|sec|secs|seconds|second|min|mins|minute|minutes)(?![A-Za-z\u0600-\u06FF])/gi, " ")
    .replace(/[0-9]+(?:\.[0-9]+)?[×x][0-9]+(?:\.[0-9]+)?/g, " ");
}

/** Pull a real number explicitly written in the request for a stat counter. */
export function extractPromptStat(text: string): { text: string; label: string } | undefined {
  const cleaned = stripDurationMentions(text || "");
  const match = cleaned.match(/(-?\d+(?:[.,]\d+)?)\s*(%|٪|×|x)?/);
  if (!match) return undefined;
  const raw = match[1].replace(",", ".");
  const value = Number(raw);
  if (!Number.isFinite(value) || Math.abs(value) > 1_000_000) return undefined;
  const suffix = match[2] === "٪" ? "%" : match[2] || "";
  const tail = cleaned.slice((match.index ?? 0) + match[0].length).trim().split(/\s+/).slice(0, 3).join(" ");
  return { text: `${raw}${suffix}`, label: tail || "" };
}

function extractHeadline(text: string, fallback: string): string {
  const about = (text || "").match(/(?:عن|حول|about)\s+([^,.!؟\n]{2,42})/i);
  if (about) {
    const phrase = about[1].trim();
    if (phrase.length >= 3 && !/^(?:ال)?(?:فيديو|موشن|مونتاج|ريلز)/.test(phrase)) return phrase;
  }
  return fallback;
}

function clipHeadline(value: string, max = 42): string {
  const trimmed = value.trim().replace(/[.!؟?]+$/, "");
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function splitSentences(script?: string): string[] {
  return (script || "")
    .split(/(?<=[.!?؟。\n])\s*|\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 2);
}

export interface PlanTopicMotionOptions {
  prompt: string;
  script?: string;
  title?: string;
  language?: "ar" | "en";
  style?: string;
  duration?: number;
  hints?: readonly string[];
}

export function planTopicMotionGraphics(options: PlanTopicMotionOptions): MotionStoryboard {
  const combined = `${options.prompt || ""}\n${options.script || ""}`;
  const styleTopic = STYLE_TOPIC[options.style || ""];
  const detected = detectMotionTopic(combined, options.style);
  const topic = detected === "general" && styleTopic ? styleTopic : detected;
  const rule = TOPIC_BY_ID.get(topic) ?? TOPIC_BY_ID.get("general")!;
  const lang = options.language || (/[\u0600-\u06FF]/.test(combined) ? "ar" : "en");
  const sentences = splitSentences(options.script || options.prompt);
  const cleanedTitle = (options.title || "").trim();
  const headline = clipHeadline(
    cleanedTitle ||
      (options.script && sentences[0] ? sentences[0] : extractHeadline(options.prompt, lang === "ar" ? rule.headlineAr : rule.headlineEn))
  );
  const topicLabel = lang === "ar" ? rule.labelAr : rule.labelEn;
  const steps = lang === "ar" ? rule.stepsAr : rule.stepsEn;
  const stat = extractPromptStat(combined);
  const scenes: MotionStoryboardScene[] = [];

  scenes.push({
    preset: "icon-badge",
    text: rule.icon,
    subText: topicLabel,
    startRatio: 0.01,
    spanRatio: 0.26,
    role: "topic",
  });
  scenes.push({
    preset: "kinetic-headline",
    text: headline,
    startRatio: 0.16,
    spanRatio: 0.3,
    role: "headline",
  });

  const primaryHint = (options.hints || []).find((id) => {
    const preset = getMotionPreset(id);
    return preset && (preset.category === "infographic" || preset.category === "kinetic");
  });
  if (primaryHint && getMotionPreset(primaryHint)) {
    const preset = getMotionPreset(primaryHint)!;
    scenes.push({
      preset: primaryHint,
      text: preset.defaults.text,
      subText: preset.defaults.subText,
      startRatio: 0.38,
      spanRatio: 0.28,
      role: "steps",
    });
  } else if (stat) {
    scenes.push({
      preset: "stat-counter",
      text: stat.text,
      subText: stat.label || topicLabel,
      startRatio: 0.4,
      spanRatio: 0.27,
      role: "data",
    });
  } else if (rule.mid) {
    if (rule.mid.preset === "location-route") {
      scenes.push({
        preset: "location-route",
        text: lang === "ar" ? "الوجهة" : "Destination",
        subText: lang === "ar" ? "المسار" : "Route",
        startRatio: 0.4,
        spanRatio: 0.3,
        role: "steps",
      });
    } else if (rule.mid.preset === "comparison-split") {
      scenes.push({
        preset: "comparison-split",
        text: steps[0] || "قبل",
        subText: steps[2] || "بعد",
        startRatio: 0.4,
        spanRatio: 0.3,
        role: "steps",
      });
    } else if (rule.mid.preset === "bar-chart") {
      scenes.push({
        preset: "bar-chart",
        text: lang === "ar" ? "المؤشرات" : "Highlights",
        subText: steps.join(","),
        startRatio: 0.4,
        spanRatio: 0.3,
        role: "steps",
      });
    } else {
      scenes.push({
        preset: rule.mid.preset,
        text: steps.join(","),
        subText: topicLabel,
        startRatio: 0.4,
        spanRatio: 0.3,
        role: "steps",
      });
    }
  }

  const closingText = sentences.length > 1 ? clipHeadline(sentences[sentences.length - 1], 46) : headline;
  scenes.push({
    preset: "cta-card",
    text: lang === "ar" ? "احفظ الفيديو" : "Save this video",
    subText: topicLabel,
    startRatio: 0.66,
    spanRatio: 0.31,
    role: "closing",
  });

  // For long videos add a quote card using the literal headline so the
  // storyboard has a calm breathing beat instead of repeating the CTA.
  if ((options.duration ?? 20) >= 28) {
    scenes.push({
      preset: "quote-card",
      text: closingText,
      subText: headline,
      startRatio: 0.56,
      spanRatio: 0.24,
      role: "closing",
    });
  }

  return {
    topic,
    topicLabelAr: rule.labelAr,
    topicLabelEn: rule.labelEn,
    headline,
    accent: rule.accent,
    secondary: rule.secondary,
    scenes: scenes.sort((a, b) => a.startRatio - b.startRatio),
  };
}

export function describeMotionStoryboard(storyboard: MotionStoryboard, lang: "ar" | "en" = "ar"): string {
  const label = lang === "ar" ? storyboard.topicLabelAr : storyboard.topicLabelEn;
  const count = storyboard.scenes.length;
  return lang === "ar"
    ? `موضوع «${label}»: ${count} مشاهد موشن (${storyboard.scenes.map((s) => s.preset).join("، ")})`
    : `${label} topic storyboard: ${count} motion scenes (${storyboard.scenes.map((s) => s.preset).join(", ")})`;
}

export interface BuildTopicMotionOptions {
  duration: number;
  storyboard: MotionStoryboard;
  palette: { accent: string; secondary: string };
  faces?: FaceBoxLike[];
  energy?: EnergyPoint[];
  idPrefix?: string;
  language?: "ar" | "en";
}

const PLACEMENT: Record<string, { x: number; y: number; scale: number; box: typeof TEXT_OVERLAY_BOX }> = {
  "icon-badge": { x: 80, y: 28, scale: 1.0, box: SHAPE_OVERLAY_BOX },
  "kinetic-headline": { x: 44, y: 76, scale: 1.25, box: TEXT_OVERLAY_BOX },
  "stat-counter": { x: 25, y: 30, scale: 1.1, box: TEXT_OVERLAY_BOX },
  "step-flow": { x: 50, y: 50, scale: 1.25, box: TEXT_OVERLAY_BOX },
  checklist: { x: 52, y: 48, scale: 1.22, box: TEXT_OVERLAY_BOX },
  "bar-chart": { x: 50, y: 50, scale: 1.22, box: TEXT_OVERLAY_BOX },
  "location-route": { x: 62, y: 48, scale: 1.18, box: TEXT_OVERLAY_BOX },
  "timeline-milestones": { x: 50, y: 50, scale: 1.2, box: TEXT_OVERLAY_BOX },
  "comparison-split": { x: 50, y: 50, scale: 1.2, box: TEXT_OVERLAY_BOX },
  "quote-card": { x: 46, y: 44, scale: 1.18, box: TEXT_OVERLAY_BOX },
  "cta-card": { x: 70, y: 80, scale: 1.05, box: SHAPE_OVERLAY_BOX },
};

function nearestUsable(energy: EnergyPoint[], time: number, window = 0.8): EnergyPoint | undefined {
  let best: EnergyPoint | undefined;
  let bestDist = Infinity;
  for (const point of energy) {
    if (!Number.isFinite(point.time)) continue;
    const usable = !(
      point.blackFrame ||
      point.frozen ||
      point.overexposed ||
      (point.shakeScore ?? 0) > 0.75
    );
    if (!usable) continue;
    const dist = Math.abs(point.time - time);
    if (dist <= window && dist < bestDist) {
      bestDist = dist;
      best = point;
    }
  }
  return best;
}

/**
 * Turn a motion storyboard into real overlay layers placed on the timeline.
 * When measured footage exists, timings snap to usable moments (skipping
 * black/frozen/overexposed/shaky frames) and positions stay off detected faces.
 */
export function buildTopicMotionOverlays(options: BuildTopicMotionOptions): OverlayItem[] {
  const { duration, storyboard, palette, faces = [], energy = [], idPrefix = "topic", language = "ar" } = options;
  if (!Number.isFinite(duration) || duration <= 0.2) return [];
  const measured = energy.filter((point) => point && Number.isFinite(point.time));
  const usable = measured.filter(
    (point) =>
      !(
        point.blackFrame ||
        point.frozen ||
        point.overexposed ||
        (point.shakeScore ?? 0) > 0.75
      )
  );
  if (measured.length > 0 && usable.length === 0) return [];
  const out: OverlayItem[] = [];
  storyboard.scenes.forEach((scene, index) => {
    const preset = getMotionPreset(scene.preset);
    if (!preset) return;
    const minLen = Math.min(1.4, duration * 0.35);
    const maxLen = Math.min(scene.preset === "icon-badge" ? 2.4 : 4.2, duration);
    let start = Math.max(0, Math.min(duration - minLen, scene.startRatio * duration));
    let end = Math.max(start + Math.min(minLen, duration - start), Math.min(duration, start + scene.spanRatio * duration));
    end = Math.min(duration, Math.max(end, start + Math.min(minLen, duration - start)));
    if (end - start > maxLen) end = start + maxLen;
    if (measured.length > 0) {
      const intended = start + Math.min(0.5, (end - start) * 0.3);
      const snapped = nearestUsable(usable, intended, Math.max(0.9, (end - start) * 0.75));
      if (!snapped) return;
      start = Math.max(0, Math.min(duration - Math.min(minLen, duration), snapped.time - Math.min(0.4, (end - start) * 0.2)));
      end = Math.min(duration, Math.max(start + Math.min(minLen, duration - start), start + scene.spanRatio * duration));
      if (end - start > maxLen) end = start + maxLen;
    }
    if (end <= start) return;
    const base = PLACEMENT[scene.preset] ?? PLACEMENT["kinetic-headline"];
    const midTime = start + (end - start) / 2;
    const safe = pickFaceSafePosition(
      { x: base.x, y: base.y },
      facesNearTime(faces, midTime, 0.9),
      base.box
    );
    const accent = index % 2 ? palette.secondary : palette.accent;
    out.push({
      id: `${idPrefix}-${index}`,
      url: "",
      type: "motion",
      name: language === "en" ? preset.nameEn : preset.name,
      motion: {
        preset: preset.id,
        text: scene.text || preset.defaults.text,
        subText: scene.subText ?? "",
        color: "#ffffff",
        accent,
        font: "Cairo",
      },
      start,
      end,
      x: safe.x,
      y: safe.y,
      scale: base.scale,
      opacity: 1,
      rotation: 0,
      blend: "normal",
      brightness: 1,
    });
  });
  return out.sort((a, b) => a.start - b.start);
}

/** Human labels for the topic chips in the Motion panel. */
export const MOTION_TOPICS: Array<{ id: MotionTopicId; labelAr: string; labelEn: string }> = RULES.map((rule) => ({
  id: rule.id,
  labelAr: rule.labelAr,
  labelEn: rule.labelEn,
}));
