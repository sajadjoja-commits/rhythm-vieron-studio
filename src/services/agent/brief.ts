/**
 * Local prompt understanding for the Vireon director.
 *
 * This is deliberately a deterministic parser rather than a hosted model:
 * it runs in a few microseconds, needs no download, works first try offline,
 * and its decisions can be shown to and corrected by the user. Every flag it
 * produces maps to something the editor can really do.
 */

import type {
  AgentAspectChoice,
  AgentBrief,
  AgentLanguage,
  AgentMusicMood,
  AgentStyle,
} from "./types";
import { hasArabic, includesAny, normalizeArabic, tokenize } from "./text";

const FULL_REQUEST_VERBS = [
  "مونتاج",
  "مونتاح",
  "انتج",
  "انتاج",
  "اصنع",
  "اعمل",
  "سوي",
  "سو لي",
  "جهز",
  "ركب",
  "طلع",
  "اخرج",
  "ابدع",
  "فيديو كامل",
  "فيديو كامله",
  "montage",
  "make",
  "create",
  "edit",
  "produce",
  "build",
];

const CAPTION_WORDS = ["كابشن", "كابشنات", "ترجمه", "سبتايتل", "caption", "captions", "subtitle", "subtitles"];
const MUSIC_WORDS = ["موسيقي", "موسيقى", "اغنيه", "اغنيه", "مقطع صوت", "خلفيه صوتيه", "music", "soundtrack", "bgm"];
const BROLL_WORDS = ["b roll", "broll", "b-roll", "برول", "بي رول", "برو رول", "لقطات اضافيه", "مشاهد مسانده", "b roll clips"];
const SILENCE_WORDS = ["صمت", "سكوت", "صامت", "فراغات", "وقفات", "silence", "silent", "dead air"];
const DENOISE_WORDS = ["ضوضاء", "ضجيج", "تشويش", "نويز", "تنقيه", "نظف الصوت", "تحسين الصوت", "نقي", "noise", "noisy", "denoise", "clean audio", "hiss"];
const SPEED_WORDS = ["سلو موشن", "تصوير بطيء", "تسريع", "بطيء", "speed ramp", "slow motion", "slowmo", "speed"];
const COLOR_WORDS = ["تصحيح الالوان", "تدريج لوني", "تدريج الالوان", "الوان", "color grade", "colour grade", "grading"];
const EXPORT_WORDS = ["صد ر", "صدر", "تصدير", "احفظ", "نزل", "export", "render", "save video"];

const NEGATION_PREFIXES = ["بدون", "بلا", "من غير", "دون", "no", "without", "remove", "احذف", "شيل", "الغ"];

const STOPWORDS = new Set([
  "اريد", "ارغب", "ابغى", "ابغي", "ممكن", "لو", "سمحت", "من", "في", "على", "الي", "عن", "مع", "هذا", "هذه", "هذي",
  "فيديو", "فديو", "مقطع", "مونتاج", "مونتاح", "سوي", "سو", "اصنع", "اعمل", "اعد", "انتج", "انتاج", "جهز", "ركب",
  "طلع", "اخرج", "اضف", "ضيف", "اضافه", "كابشن", "كابشنات", "ترجمه", "سبتايتل", "موسيقي", "موسيقى", "اغنيه",
  "خلفيه", "صوتيه", "صوت", "صمت", "صامت", "فراغات", "ضوضاء", "ضجيج", "تشويش", "نقي", "نظف", "تحسين", "حسن",
  "سرعه", "سلو", "موشن", "سريع", "بطيء", "بدون", "بلا", "غير", "ثانيه", "ثواني", "دقيقه", "دقائق", "دقيقتين",
  "ريلز", "ريل", "تيك", "توك", "شورت", "شورتس", "يوتيوب", "انستقرام", "سينمائي", "فلوق", "طبخ", "سفر", "رياضي",
  "فخم", "بودكاست", "منتج", "العاب", "شرح", "تعليمي", "كامل", "كامله", "جديد", "جديده", "حلو", "حلوه", "شي",
  "the", "a", "an", "my", "our", "this", "that", "with", "and", "for", "of", "to", "please", "make", "create",
  "edit", "video", "montage", "reel", "reels", "tiktok", "shorts", "youtube", "instagram", "cinematic", "vlog",
  "food", "travel", "sports", "luxury", "podcast", "product", "gaming", "tutorial", "add", "captions", "caption",
  "subtitle", "subtitles", "music", "background", "sound", "audio", "silence", "noise", "remove", "denoise",
  "clean", "enhance", "speed", "slow", "fast", "without", "no", "b", "roll", "broll", "clip", "clips", "nice",
  "good", "great", "second", "seconds", "minute", "minutes", "sec", "min",
]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when a negative phrase appears shortly before one of `words`. */
export function isNegated(text: string, words: readonly string[]): boolean {
  for (const word of words) {
    for (const prefix of NEGATION_PREFIXES) {
      const re = new RegExp(
        `${escapeRegex(prefix)}[^.!?]{0,18}${escapeRegex(word)}`,
        "u"
      );
      if (re.test(text)) return true;
    }
  }
  return false;
}

export function detectLanguage(raw: string): AgentLanguage {
  return hasArabic(raw) ? "ar" : "en";
}

function unitSeconds(unit: string): number | null {
  if (/ث/.test(unit) || /^(sec|s|second|seconds)$/.test(unit)) return 1;
  if (/دقيق/.test(unit) || /^(min|m|minute|minutes)$/.test(unit)) return 60;
  return null;
}

export function parseDurationSeconds(text: string): number | undefined {
  if (/(نص|نصف)\s+دقيقه/.test(text)) return 30;
  if (/دقيقتين|دقيقتان/.test(text)) return 120;
  if (/(دقيقه|دقيقة)\s+ونص/.test(text)) return 90;

  const match = text.match(
    /(\d+(?:[.,]\d+)?)\s*(دقيقتين|دقيقتان|دقيقه|دقايق|دقائق|ثانيه|ثواني|ثوان|ثاني|ث|minutes|minute|min|seconds|second|sec|s|m)(?!\p{L})/u
  );
  if (match) {
    const value = Number(match[1].replace(",", "."));
    const unit = unitSeconds(match[2]);
    if (Number.isFinite(value) && unit && value > 0) {
      return Math.min(600, Math.max(3, Math.round(value * unit)));
    }
  }

  // "ريلز 30" — a bare seconds count only when the prompt is clearly a video
  // request, and never for a model number or a year.
  if (/(فيديو|ريلز|شورت|مونتاج|reel|short|video|montage)/.test(text)) {
    const bare = text.match(/(?:^|\s)(\d{1,3})(?:\s|$)/);
    if (bare) {
      const value = Number(bare[1]);
      if (value >= 5 && value <= 180) return value;
    }
  }
  return undefined;
}

export function parseAspect(text: string): AgentAspectChoice {
  if (/(9\s*[:/]\s*16|9 16|ريلز|ريل|تيك توك|تكتوك|شورت|شورتس|ستوري|stories|story|vertical|عمودي|طولي)/.test(text)) {
    return "9_16";
  }
  if (/(16\s*[:/]\s*9|16 9|يوتيوب|youtube|افقي|عريض|landscape|widescreen|تلفزيون|tv)/.test(text)) {
    return "16_9";
  }
  if (/(4\s*[:/]\s*5|4 5|بورتريه|portrait|انستقرام|instagram)/.test(text)) {
    return "4_5";
  }
  if (/(1\s*[:/]\s*1|1 1|مربع|square)/.test(text)) {
    return "1_1";
  }
  return "keep";
}

const STYLE_RULES: { style: AgentStyle; words: string[] }[] = [
  { style: "sports", words: ["رياضه", "رياضي", "كوره", "مباراه", "جيم", "sport", "sports", "football", "workout", "gym"] },
  { style: "food", words: ["طبخ", "طعام", "اكل", "وصفه", "مطعم", "cook", "cooking", "food", "recipe", "restaurant"] },
  { style: "travel", words: ["سفر", "رحله", "مغامره", "طبيعه", "travel", "trip", "adventure", "nature"] },
  { style: "gaming", words: ["العاب", "قيمنق", "جيمنج", "gameplay", "gaming", "game"] },
  { style: "podcast", words: ["بودكاست", "بودكست", "مقابله", "حوار", "podcast", "interview", "talk show"] },
  { style: "product", words: ["منتج", "اعلان", "تسويق", "براند", "product", "promo", "advert", "commercial", "brand"] },
  { style: "tutorial", words: ["تعليمي", "شرح", "درس", "خطوات", "tutorial", "how to", "explainer", "guide"] },
  { style: "retro", words: ["ريترو", "قديم", "ثمانينات", "تسعينات", "vhs", "retro", "80s", "90s"] },
  { style: "luxury", words: ["فخم", "فخامه", "راقي", "برستيج", "luxury", "premium", "elegant"] },
  { style: "cinematic", words: ["سينمائي", "درامي", "ملحمي", "فيلم", "cinematic", "dramatic", "epic", "movie", "film"] },
  { style: "energetic", words: ["حماس", "طاقه", "اكشن", "متحرك", "سريع", "energetic", "action", "hype", "fast"] },
  { style: "vlog", words: ["فلوق", "يوميات", "فلوغ", "vlog", "daily", "routine"] },
];

export function parseStyle(text: string): AgentStyle {
  for (const rule of STYLE_RULES) {
    if (rule.words.some((word) => text.includes(normalizeArabic(word)))) return rule.style;
  }
  return "auto";
}

export function parseMusicMood(text: string): AgentMusicMood {
  const moods: Array<{ mood: AgentMusicMood; words: string[] }> = [
    { mood: "chill", words: ["هادي", "هاديه", "رومانسي", "chill", "calm", "lofi", "lo-fi", "relax"] },
    { mood: "upbeat", words: ["حماس", "حماسي", "سريع", "انرجي", "upbeat", "energetic", "hype"] },
    { mood: "cinematic", words: ["سينمائي", "سينمايي", "درامي", "ملحمي", "cinematic", "dramatic", "epic"] },
    { mood: "acoustic", words: ["بيانو", "اكوستيك", "acoustic", "piano", "soft"] },
    { mood: "electronic", words: ["الكتروني", "تكنو", "electronic", "techno", "edm"] },
    { mood: "arabic", words: ["عربي", "شرقي", "خليجي", "arabic", "oriental"] },
  ];
  for (const { mood, words } of moods) {
    if (words.some((word) => text.includes(normalizeArabic(word)))) return mood;
  }
  return "auto";
}

function parseCaptionHint(text: string): AgentBrief["captionStyleHint"] {
  if (/(كاريوكي|karaoke)/.test(text)) return "karaoke";
  if (/(عريض|خط عريض|bold|thick)/.test(text)) return "bold";
  if (/(بسيط|نظيف|minimal|clean|subtle)/.test(text)) return "minimal";
  if (/(نيون|neon|glow|متوهج)/.test(text)) return "neon";
  return "auto";
}

function extractTopicKeywords(text: string): string[] {
  const seen = new Set<string>();
  for (const token of tokenize(text)) {
    if (token.length < 3) continue;
    if (/^\d+$/.test(token)) continue;
    if (STOPWORDS.has(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
  }
  return [...seen].slice(0, 12);
}

export function parseBrief(rawInput: string): AgentBrief {
  const raw = (rawInput || "").trim();
  const text = normalizeArabic(raw);
  const language = detectLanguage(raw);

  const negatedCaptions = isNegated(text, CAPTION_WORDS);
  const negatedMusic = isNegated(text, MUSIC_WORDS);
  const negatedBroll = isNegated(text, BROLL_WORDS);
  const negatedSpeed = isNegated(text, SPEED_WORDS);
  const negatedColor = isNegated(text, COLOR_WORDS);
  const negations: string[] = [];
  if (negatedCaptions) negations.push(language === "ar" ? "كابشن" : "captions");
  if (negatedMusic) negations.push(language === "ar" ? "موسيقى" : "music");
  if (negatedBroll) negations.push(language === "ar" ? "b-roll" : "b-roll");
  if (negatedSpeed) negations.push(language === "ar" ? "سلو موشن" : "slow motion");
  if (negatedColor) negations.push(language === "ar" ? "تصحيح ألوان" : "colour grade");

  const fullRequest = includesAny(text, FULL_REQUEST_VERBS);
  const explicitCaptions = includesAny(text, CAPTION_WORDS) && !negatedCaptions;
  const explicitMusic = includesAny(text, MUSIC_WORDS) && !negatedMusic;
  const explicitBroll = includesAny(text, BROLL_WORDS) && !negatedBroll;
  const explicitSilence = includesAny(text, SILENCE_WORDS);
  const explicitDenoise = includesAny(text, DENOISE_WORDS);
  const explicitSpeed = includesAny(text, SPEED_WORDS) && !negatedSpeed;
  const explicitColor = includesAny(text, COLOR_WORDS) && !negatedColor;
  const explicitExport = includesAny(text, EXPORT_WORDS);
  const style = parseStyle(text);

  const hasAnyExplicitTask =
    explicitCaptions || explicitMusic || explicitBroll || explicitSilence || explicitDenoise || explicitSpeed || explicitExport;

  // "فيديو كامل" / "سوي مونتاج" / or just a direction like "سينمائي" mean:
  // build me a finished edit with the sensible extras for that style.
  const fullPipeline = fullRequest || (!hasAnyExplicitTask && text.length > 0);

  const wantMontage = fullPipeline;
  const wantCaptions = explicitCaptions || (fullPipeline && !negatedCaptions);
  const wantMusic = explicitMusic || (fullPipeline && !negatedMusic);
  const wantBroll = explicitBroll || (fullPipeline && !negatedBroll);

  return {
    raw,
    language,
    style,
    aspect: parseAspect(text),
    targetDuration: parseDurationSeconds(text),
    wantMontage,
    wantBroll,
    wantCaptions,
    wantMusic,
    wantSilenceCut: explicitSilence,
    wantDenoise: explicitDenoise,
    wantSpeedRamp: explicitSpeed,
    wantColorGrade: explicitColor,
    wantExport: explicitExport,
    musicMood: parseMusicMood(text),
    captionStyleHint: parseCaptionHint(text),
    topicKeywords: extractTopicKeywords(text),
    negations,
  };
}
