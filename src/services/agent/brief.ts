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
  AgentPlanOverrides,
  AgentStepId,
  AgentStyle,
} from "./types";
import { hasArabic, includesAny, normalizeArabic, tokenize } from "./text";
import { getMotionPreset } from "../../lib/motionGraphics";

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
  "سويلي",
  "سويله",
  "سويه",
  "سو لي",
  "سوي لي",
  "دير",
  "ديرلي",
  "انطي",
  "عطني",
  "اعطني",
  "خليني",
  "ابي",
  "اريد",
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
const SPEED_WORDS = [
  "سلو موشن",
  "تصوير بطيء",
  "تسريع",
  "سرع",
  "بطيء",
  "speed ramp",
  "slow motion",
  "slowmo",
  "speed",
];
const COLOR_WORDS = [
  "تصحيح الالوان",
  "تدريج لوني",
  "تدريج الالوان",
  "تدرج لوني",
  "تلوين",
  "الوان",
  "color grade",
  "colour grade",
  "grading",
  "colors",
  "colours",
  "color",
  "colour",
];
const MOTION_GRAPHICS_WORDS = [
  "موشن جرافيك",
  "موشن كرافيك",
  "موشن جرافيكس",
  "موشن كرافيكس",
  "موشن",
  "جرافيك",
  "انيميشن",
  "انيمشن",
  "عناصر متحركه",
  "حركات نصيه",
  "حركه نصيه",
  "motion graphics",
  "motion graphic",
  "motion-graphics",
  "motion text",
  "animated text",
  "animated overlay",
  "kinetic typography",
];
const SHAPE_WORDS = [
  "اشكال هندسيه",
  "اشكال",
  "شكل هندسي",
  "مثلث",
  "اطار مربع",
  "دائره",
  "دوائر",
  "سداسي",
  "geometric shapes",
  "geometric shape",
  "geometric",
  "shapes",
  "shape overlay",
  "triangle",
  "square frame",
  "circle",
  "hexagon",
];
const LINE_WORDS = [
  "خطوط",
  "خط متحرك",
  "خطوط متحركه",
  "خطوط هندسيه",
  "لينز",
  "lines",
  "line art",
  "line-art",
  "line sweep",
  "lines overlay",
  "outline",
  "underline",
];
const ZOOM_WORDS = [
  "زوم",
  "زووم",
  "تكبير",
  "تصغير",
  "زوم ان",
  "زوم اوت",
  "zoom",
  "zoom in",
  "zoom out",
  "zoomin",
  "zoomout",
  "ken burns",
  "kenburns",
  "push in",
  "pull out",
];
const KEYFRAME_WORDS = [
  "كيم فريم",
  "كيمفريم",
  "كيفريم",
  "كي فريم",
  "كفرام",
  "مفاتيح الحركه",
  "مفتاح الحركه",
  "مفاتيح حركه",
  "keyframe",
  "keyframes",
  "key frame",
  "key frames",
  "animate",
  "animated",
  "animation",
];
const EXPORT_WORDS = ["صدر", "تصدير", "احفظ", "نزل", "export", "render", "save video"];
const TRANSITION_WORDS = [
  "انتقال",
  "انتقالات",
  "بين اللقطات",
  "كروس",
  "ديسولف",
  "تلاشي",
  "ترانزيشن",
  "transition",
  "transitions",
  "crossfade",
  "cross fade",
  "dissolve",
  "whip pan",
];
const FILTER_WORDS = [
  "فلتر",
  "فلاتر",
  "فلتره",
  "تدريج لوني",
  "تدريج الالوان",
  "تصحيح الالوان",
  "ابيض واسود",
  "نوار",
  "دافي",
  "بارد",
  "مشبع",
  "filter",
  "filters",
  "lut",
  "color grade",
  "colour grade",
  "black and white",
  "noir",
  "film look",
];
const TITLE_WORDS = [
  "عنوان",
  "تايتل",
  "نص علي الفيديو",
  "اكتب",
  "هوك",
  "title",
  "titles",
  "intro text",
  "on screen text",
  "headline",
  "hook",
];

const NEGATION_PREFIXES = [
  "بدون",
  "بلا",
  "من غير",
  "من دون",
  "دون",
  "no",
  "without",
  "remove",
  "احذف",
  "شيل",
  "الغ",
  "لا تريد",
  "لا اريد",
  "ما اريد",
  "ما ابي",
  "ما نبي",
  "مو اريد",
  "لا تضيف",
  "لا تحط",
  "لا تسوي",
  "ما تسوي",
];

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
  if (/ربع\s+دقيقه/.test(text)) return 15;
  if (/دقيقتين|دقيقتان/.test(text)) return 120;
  if (/(دقيقه|دقيقة)\s+ونص/.test(text)) return 90;

  // Iraqi/Gulf spoken numbers before a unit: "عشر ثواني", "خمس ثواني", "ثلاث دقايق".
  const wordNumbers: Array<[RegExp, number]> = [
    [/عشر\s+ثواني|عشر\s+ثانيه/, 10],
    [/خمس\s+ثواني|خمس\s+ثانيه/, 5],
    [/نص\s+ثانيه|نصف\s+ثانيه/, 0.5],
    [/ثلاث\s+دقايق|ثلاث\s+دقائق|ثلاث\s+دقيقه/, 180],
    [/اربع\s+دقايق|اربع\s+دقائق|اربع\s+دقيقه/, 240],
    [/خمس\s+دقايق|خمس\s+دقائق|خمس\s+دقيقه/, 300],
  ];
  for (const [re, seconds] of wordNumbers) {
    if (re.test(text) && seconds >= 3) return seconds;
  }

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
  if (/(فيديو|فديو|ريلز|شورت|مونتاج|reel|short|video|montage)/.test(text)) {
    const bare = text.match(/(?:^|\s)(\d{1,3})(?:\s|$)/);
    if (bare) {
      const value = Number(bare[1]);
      if (value >= 5 && value <= 180) return value;
    }
  }
  return undefined;
}

export function parseAspect(text: string): AgentAspectChoice {
  if (/(9\s*[:/]\s*16|9 16|ريلز|ريل|تيك توك|تكتوك|شورت|شورتس|ستوري|سناب|stories|story|vertical|عمودي|طولي)/.test(text)) {
    return "9_16";
  }
  if (/(16\s*[:/]\s*9|16 9|يوتيوب|youtube|افقي|عريض|landscape|widescreen|تلفزيون|tv)/.test(text)) {
    return "16_9";
  }
  if (/(4\s*[:/]\s*5|4 5|بورتريه|portrait|انستقرام|انستا|instagram)/.test(text)) {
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
  { style: "cinematic", words: ["سينمائي", "درامي", "ملحمي", "فيلم", "سينما", "cinematic", "dramatic", "epic", "movie", "film"] },
  { style: "energetic", words: ["حماس", "طاقه", "اكشن", "متحرك", "سريع", "انرژي", "حماسي", "energetic", "action", "hype", "fast"] },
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
  if (
    /(كلم(?:ه|ة)\s*بكلم(?:ه|ة)|كلم(?:ه|ة)\s*كلم(?:ه|ة)|كلم(?:ه|ة)\s*واحده|word\s*by\s*word|one\s+word\s+at\s+a\s+time)/.test(text)
  ) {
    return "words";
  }
  if (
    /(كلم(?:ه|ة|ات)?\s*(?:ال)?مهم(?:ه|ة|ات)?\s*(?:ال)?كب(?:ي|ى)?ر(?:ه|ة)?|كلم(?:ه|ة|ات)?\s*(?:ال)?كب(?:ي|ى)?ر(?:ه|ة)?|(?:خلي|اجعل|كبر|كبّر)\s+(?:ال)?كلمات.*كب|كب(?:ي|ى)?ر(?:ه|ة)?\s*(?:و|مع)\s*صغ(?:ي|ى)?ر|big\s+key\s*words?|bigger\s+key\s*words?|large\s+key\s*words?|big\s+words?|key\s*words?\s+big|important\s+words?\s+(?:big|large)|(?:big|large)\s+important\s+words?)/.test(
      text
    )
  ) {
    return "big-keywords";
  }
  if (
    /(كلم(?:ه|ة|ات)?\s*(?:ال)?مهم(?:ه|ة|ات)?|تلوين\s*(?:ال)?كلمات|كلم(?:ه|ة|ات)?\s*مفتاح(?:ي|يه|ية|ه|ة)?|تلوين\s*ذكي|key\s*words?|important\s+words?|highlight\s+words?|smart\s+(?:key\s*words?|captions?|subtitles?))/.test(
      text
    )
  ) {
    return "keywords";
  }
  if (/(كاريوكي|karaoke)/.test(text)) return "karaoke";
  if (/(عريض|خط عريض|bold|thick)/.test(text)) return "bold";
  if (/(بسيط|نظيف|minimal|clean|subtle)/.test(text)) return "minimal";
  if (/(نيون|neon|glow|متوهج)/.test(text)) return "neon";
  return "auto";
}

/** Which real colour filter the user asked for (or the style default). */
export function parseFilterIntent(text: string): AgentBrief["filterIntent"] {
  if (/(ابيض واسود|بلاك اند وايت|black and white|monochrome|مونوكروم|جراي سكيل|grayscale)/.test(text)) {
    return "mono";
  }
  if (/(نوار|noir|فيلم نوار)/.test(text)) return "noir";
  if (/(نيون|neon|سايبر|cyber)/.test(text)) return "neon";
  if (/(سينمائي|سينما|cinematic|film look|فيلمي|هوليوود)/.test(text)) return "cinematic";
  if (/(قديم|ريترو|فينتاج|vintage|retro|سبعينات|ثمانينات|تسعينات)/.test(text)) return "vintage";
  if (/(دافي|دافئ|warm|برتقالي)/.test(text)) return "warm";
  if (/(بارد|cool|ازرق|blue|تلجي)/.test(text)) return "cool";
  if (/(ساطع|مشرق|bright|واضح)/.test(text)) return "bright";
  return "auto";
}

export function parseTransitionType(text: string): AgentBrief["transitionType"] {
  if (/(ديسولف|dissolve)/.test(text)) return "dissolve";
  if (/(سحب|انزلاق|slide|دحرجه)/.test(text)) return "slide";
  if (/(تكبير|زوم|zoom)/.test(text)) return "zoom";
  if (/(بلور|ضبابي|blur)/.test(text)) return "blur";
  if (/(مسح|wipe|كنس)/.test(text)) return "wipe";
  if (/(جليتش|glitch|تشويش)/.test(text)) return "glitch";
  if (/(whip|خفقان)/.test(text)) return "whip-pan";
  return "fade";
}

export function parseSpeedMode(text: string): AgentBrief["speedMode"] {
  if (/(منحني|منحنى|ramp|تدريج السرعه|تغيير السرعه)/.test(text)) return "ramp";
  if (/(سلو موشن|slow motion|slowmo|slow-mo|بالسلو|بطيء|بطيئه|بطيئة|slow down)/.test(text)) return "slow";
  // Explicit speed-up verbs only: bare "سريع"/"fast" describe the edit rhythm
  // (fast montage) and must never change a clip's playback speed.
  if (
    /(سرع(?=\s|$)|تسريع|مسرع|fast forward|fast-forward|timelapse|تايم لابس|speed up|sped up|double speed|2x speed)/.test(
      text
    )
  ) {
    return "fast";
  }
  if (/(سرعه|speed)/.test(text)) return "ramp";
  return "none";
}

const ARABIC_ORDINALS: Record<string, number> = {
  الاولي: 1,
  الاولى: 1,
  الاول: 1,
  الثانيه: 2,
  الثاني: 2,
  الثالثه: 3,
  الثالث: 3,
  الرابعه: 4,
  الرابع: 4,
  الخامسه: 5,
  الخامس: 5,
  السادسه: 6,
  السادس: 6,
  السابعه: 7,
  السابع: 7,
  الثامنه: 8,
  الثامن: 8,
};
const ENGLISH_ORDINALS: Record<string, number> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  last: -1,
};

/**
 * Extract an explicit speed-change target from the request. Speed edits are
 * only allowed when the user names the clip(s) to change; a missing target
 * returns undefined so we never speed/slow every clip by default.
 */
export function parseSpeedTarget(
  text: string
): { scope: import("./types").AgentSpeedTargetScope; indexes?: number[] } | undefined {
  const t = normalizeArabic(text || "");
  if (
    /(كل اللقطات|كل المقاطع|جميع اللقطات|جميع المقاطع|اللقطات كلها|المقاطع كلها|للقطات|للمقاطع|all clips|all shots|every clip|every shot|whole clip|whole video|entire video|whole cut|entire cut)/.test(
      t
    )
  ) {
    return { scope: "all" };
  }
  if (
    /(اللقطه الاولي|اللقطه الاولى|اللقطه الاول|اول لقطه|المقطع الاول|اول مقطع|المقدمه|البدايه|first clip|first shot|opening clip|opening shot|intro clip)/.test(
      t
    )
  ) {
    return { scope: "indexes", indexes: [0] };
  }
  if (
    /(اللقطه الاخيره|اللقطه الاخير|اخر لقطه|المقطع الاخير|اخر مقطع|النهايه|last clip|last shot|final clip|final shot|ending clip)/.test(
      t
    )
  ) {
    return { scope: "last" };
  }
  const digit = t.match(/(?:لقطه|مقطع|clip|shot)\s*(?:رقم\s*)?(\d{1,2})/);
  if (digit) {
    const n = Number(digit[1]);
    if (Number.isFinite(n) && n >= 1) return { scope: "indexes", indexes: [n - 1] };
  }
  const arOrdinal = t.match(/(?:اللقطه|المقطع|لقطه|مقطع)\s+(الاولي|الاولى|الاول|الثانيه|الثاني|الثالثه|الثالث|الرابعه|الرابع|الخامسه|الخامس|السادسه|السادس|السابعه|السابع|الثامنه|الثامن)/);
  if (arOrdinal) {
    const n = ARABIC_ORDINALS[arOrdinal[1]];
    if (n) return { scope: "indexes", indexes: [n - 1] };
  }
  const enOrdinal = t.match(/(first|second|third|fourth|fifth|sixth|seventh|eighth|last)\s+(?:clip|shot)/);
  if (enOrdinal) {
    const n = ENGLISH_ORDINALS[enOrdinal[1]];
    if (n === -1) return { scope: "last" };
    if (n) return { scope: "indexes", indexes: [n - 1] };
  }
  return undefined;
}

/** Which direction the requested clip zoom should move. */
/**
 * Explicit playback-speed request detector. Dynamics like "سريع" inside a
 * montage style request express editing energy, not playback speed, so they are
 * intentionally not matched here.
 */
export function requestsExplicitSpeedChange(raw: string): boolean {
  const text = normalizeArabic(raw || "");
  return /(سلو موشن|تصوير بطيء|بالسلو|بطيء|بطيئه|بطيئة|بطيء السرعه|سرع السرعه|(?:^|\s)سرع(?=\s|$)|تسريع|تسريع الفيديو|مسرع|speed ramp|slow motion|slowmo|slow down|speed up|fast forward|timelapse|تايم لابس|change (the )?speed|playback speed)/.test(
    text
  );
}

export function parseZoomDirection(text: string): AgentBrief["zoomDirection"] {
  const hasIn = /(زوم ان|زووم ان|تكبير|zoom in|zoomin|push in)/.test(text);
  const hasOut = /(زوم اوت|زووم اوت|تصغير|zoom out|zoomout|pull out)/.test(text);
  if (hasIn && hasOut) return "both";
  if (hasOut) return "out";
  if (hasIn) return "in";
  if (/(both|كلاهما|الاتجاهين|ان و اوت|in and out)/.test(text)) return "both";
  return "auto";
}

/**
 * Literal text meant for motion-graphic typography. Quoted text wins; then
 * explicit labels like "نص الموشن: ..." / "motion text: ..." / "مكتوب عليه ...".
 * Never invents copy: returns undefined when the user gave no literal text.
 */
export function parseMotionText(raw: string): string | undefined {
  const quoted = raw.match(/[«"“'‘]([^»"”'’\n]{2,80})[»"”'’]/);
  if (quoted) return quoted[1].trim();
  const labelled = raw.match(
    /(?:نص(?:\s+(?:الموشن|الجرافيك|المتحرك))?|النص|الكتابه|الكتابة|مكتوب\s+عليه|نصه|عنوان(?:\s+(?:ال)?فيديو)?|motion\s*text|on[- ]screen\s*text|text|saying)\s*[:：]\s*([^\n]{1,80})/iu
  );
  if (labelled) return labelled[1].trim();
  const titled = raw.match(/(?:بعنوان|باسم|عنوانه|titled|called)\s+([^\n]{2,60})/iu);
  if (titled) return titled[1].trim();
  const written = raw.match(/(?:مكتوب\s+عليه|اكتب\s+عليه|write\s+on\s+it)\s+([^\n]{2,60})/iu);
  if (written) return written[1].trim();
  return undefined;
}

/** Explicit motion-graphics style requested in the prompt, if any. */
export function parseMotionStyleHint(text: string): NonNullable<AgentBrief["motionStyleHint"]> {
  if (/(بسيط|نظيف|هادي|هاديه|minimal|clean|subtle)/.test(text)) return "minimal";
  if (/(سينمايي|سينما|درامي|ملحمي|cinematic|dramatic|epic)/.test(text)) return "cinematic";
  if (/(حماسي|طاقه|انرجي|سريع|energetic|hype|fast)/.test(text)) return "energetic";
  return "auto";
}

const MOTION_PRESET_HINT_RULES: { preset: string; words: readonly string[] }[] = [
  { preset: "st-heart", words: ["قلب", "قلوب", "حب", "heart", "love"] },
  { preset: "st-laugh", words: ["ضحك", "هههه", "مضحك", "laugh", "lol", "haha", "funny"] },
  { preset: "st-money", words: ["فلوس", "مال", "ربح", "دولار", "money", "price", "cash"] },
  { preset: "st-fire", words: ["نار", "لهب", "fire", "flame", "lit"] },
  { preset: "st-rocket", words: ["صاروخ", "rocket", "launch"] },
  { preset: "st-crown", words: ["تاج", "ملك", "crown", "king"] },
  { preset: "subscribe", words: ["اشترك", "تابع", "لايك", "subscribe", "follow", "like"] },
  { preset: "st-wow", words: ["مذهل", "واو", "wow", "amazing"] },
  { preset: "st-star", words: ["نجمه", "نجوم", "star"] },
  { preset: "st-sparkle", words: ["لمعان", "بريق", "sparkle", "shine"] },
  { preset: "confetti", words: ["قصاصات", "كونفيتي", "احتفال", "confetti", "celebration"] },
  { preset: "countdown", words: ["عد تنازلي", "عداد", "countdown"] },
  { preset: "neon-glow", words: ["نيون", "متوهج", "neon", "glow"] },
  { preset: "typewriter", words: ["اله كاتبه", "آلة كاتبة", "typewriter"] },
  { preset: "lower-third", words: ["شريط تعريفي", "lower third", "lower-third"] },
  { preset: "logo-reveal", words: ["شعار", "لوجو", "logo reveal", "logo"] },
  { preset: "speech-bubble", words: ["فقاعه كلام", "فقاعة كلام", "speech bubble", "speech-bubble"] },
  { preset: "cinematic-bars", words: ["افتتاحيه سينمائيه", "افتتاحية سينمائية", "cinematic bars", "cinematic-bars"] },
];

/**
 * Real motion preset ids explicitly named in the request, e.g. "موشن جرافيك
 * قلوب وكونفيتي". Filtered against the shared canvas engine so an unknown
 * preset can never be planned; negated requests are excluded.
 */
export function parseMotionPresetHints(text: string): string[] {
  const out: string[] = [];
  for (const rule of MOTION_PRESET_HINT_RULES) {
    if (!getMotionPreset(rule.preset)) continue;
    const words = rule.words.map((word) => normalizeArabic(word));
    if (!includesAny(text, words)) continue;
    if (isNegated(text, words)) continue;
    if (!out.includes(rule.preset)) out.push(rule.preset);
  }
  return out;
}

/**
 * The literal on-screen text, when the user quoted it or labelled it
 * ("عنوان: رحلتي" / title: My Trip). We never invent a headline.
 */
export function parseTitleText(raw: string): string | undefined {
  const quoted = raw.match(/[«"“'‘]([^»"”'’\n]{2,80})[»"”'’]/);
  if (quoted) return quoted[1].trim();
  const labelled = raw.match(/(?:عنوان|تايتل|title|headline)\s*[:：]\s*([^\n]{2,80})/i);
  if (labelled) return labelled[1].trim();
  const titled = raw.match(/(?:بعنوان|باسم|titled|called)\s+([^\n]{2,60})/i);
  if (titled) return titled[1].trim();
  return undefined;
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
  const negatedTransition = isNegated(text, TRANSITION_WORDS);
  const negatedFilter = isNegated(text, FILTER_WORDS);
  const negatedMotion = isNegated(text, MOTION_GRAPHICS_WORDS);
  const negatedShapes = isNegated(text, SHAPE_WORDS);
  const negatedLines = isNegated(text, LINE_WORDS);
  const negatedZoom = isNegated(text, ZOOM_WORDS);
  const negatedKeyframes = isNegated(text, KEYFRAME_WORDS);
  const negations: string[] = [];
  const negatedSteps: AgentStepId[] = [];
  if (negatedCaptions) { negations.push(language === "ar" ? "كابشن" : "captions"); negatedSteps.push("captions"); }
  if (negatedMusic) { negations.push(language === "ar" ? "موسيقى" : "music"); negatedSteps.push("music"); }
  if (negatedBroll) { negations.push(language === "ar" ? "b-roll" : "b-roll"); negatedSteps.push("broll"); }
  if (negatedSpeed) { negations.push(language === "ar" ? "سلو موشن" : "slow motion"); negatedSteps.push("speed"); }
  if (negatedColor) { negations.push(language === "ar" ? "تصحيح ألوان" : "colour grade"); negatedSteps.push("filter"); }
  if (negatedTransition) { negations.push(language === "ar" ? "انتقالات" : "transitions"); negatedSteps.push("transition"); }
  if (negatedFilter) { negations.push(language === "ar" ? "فلاتر" : "filters"); negatedSteps.push("filter"); }
  if (negatedMotion) { negations.push(language === "ar" ? "موشن جرافيك" : "motion graphics"); negatedSteps.push("motion"); }
  if (negatedShapes) { negations.push(language === "ar" ? "أشكال هندسية" : "geometric shapes"); negatedSteps.push("shapes"); }
  if (negatedLines) { negations.push(language === "ar" ? "خطوط" : "lines"); negatedSteps.push("shapes"); }
  if (negatedZoom) { negations.push(language === "ar" ? "زوم" : "zoom"); negatedSteps.push("zoom"); }
  if (negatedKeyframes) { negations.push(language === "ar" ? "كيم فريم" : "keyframes"); negatedSteps.push("keyframes"); }

  const fullRequest = includesAny(text, FULL_REQUEST_VERBS);
  const explicitCaptions = includesAny(text, CAPTION_WORDS) && !negatedCaptions;
  const explicitMusic = includesAny(text, MUSIC_WORDS) && !negatedMusic;
  const explicitBroll = includesAny(text, BROLL_WORDS) && !negatedBroll;
  const explicitSilence = includesAny(text, SILENCE_WORDS);
  const explicitDenoise = includesAny(text, DENOISE_WORDS);
  const explicitSpeed = includesAny(text, SPEED_WORDS) && !negatedSpeed;
  const explicitColor = includesAny(text, COLOR_WORDS) && !negatedColor;
  const explicitExport = includesAny(text, EXPORT_WORDS);
  const explicitTransition = includesAny(text, TRANSITION_WORDS) && !negatedTransition;
  const explicitFilter = includesAny(text, FILTER_WORDS) && !negatedFilter;
  const explicitTitle = includesAny(text, TITLE_WORDS);
  const bareLine = /(?:^|[\s،,.])خط(?:$|[\s،,.!؟?])|(?:^|\s)lines?(?:\s|$)/u.test(text);
  const explicitMotionGraphics = includesAny(text, MOTION_GRAPHICS_WORDS) && !negatedMotion;
  const explicitShapes = includesAny(text, SHAPE_WORDS) && !negatedShapes;
  const explicitLines = (includesAny(text, LINE_WORDS) || bareLine) && !negatedLines;
  const explicitZoom = includesAny(text, ZOOM_WORDS) && !negatedZoom;
  const explicitKeyframes = includesAny(text, KEYFRAME_WORDS) && !negatedKeyframes;
  const style = parseStyle(text);

  const hasAnyExplicitTask =
    explicitCaptions ||
    explicitMusic ||
    explicitBroll ||
    explicitSilence ||
    explicitDenoise ||
    explicitSpeed ||
    explicitColor ||
    explicitExport ||
    explicitTransition ||
    explicitFilter ||
    explicitTitle ||
    explicitMotionGraphics ||
    explicitShapes ||
    explicitLines ||
    explicitZoom ||
    explicitKeyframes;

  // "فيديو كامل" / "سوي مونتاج" / or just a direction like "سينمائي" mean:
  // build me a finished edit with the sensible extras for that style.
  const fullPipeline = fullRequest || (!hasAnyExplicitTask && text.length > 0);

  const wantMontage = fullPipeline;
  const wantCaptions = explicitCaptions || (fullPipeline && !negatedCaptions);
  const wantMusic = explicitMusic || (fullPipeline && !negatedMusic);
  const wantBroll = explicitBroll || (fullPipeline && !negatedBroll);
  const speedMode = explicitSpeed ? parseSpeedMode(text) : "none";
  const speedTarget = explicitSpeed && speedMode !== "none" ? parseSpeedTarget(text) : undefined;
  const transitionType = parseTransitionType(text);
  const titleText = explicitTitle ? parseTitleText(raw) : undefined;
  const motionText = explicitMotionGraphics ? parseMotionText(raw) : undefined;
  const motionStyleHint = parseMotionStyleHint(text);
  const motionPresetHints = explicitMotionGraphics ? parseMotionPresetHints(text) : [];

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
    wantSpeedRamp: explicitSpeed && speedMode !== "none",
    wantColorGrade: explicitColor || explicitFilter,
    wantExport: explicitExport,
    wantMotionGraphics: explicitMotionGraphics,
    wantShapes: explicitShapes,
    wantLines: explicitLines,
    wantZoom: explicitZoom,
    zoomDirection: explicitZoom ? parseZoomDirection(text) : "auto",
    wantKeyframes: explicitKeyframes,
    filterIntent: explicitFilter || explicitColor ? parseFilterIntent(text) : "auto",
    wantTransition: explicitTransition,
    transitionType,
    speedMode,
    ...(speedTarget
      ? {
          speedTargetScope: speedTarget.scope,
          ...(speedTarget.indexes ? { speedTargetIndexes: speedTarget.indexes } : {}),
        }
      : {}),
    wantTitle: explicitTitle,
    ...(titleText ? { titleText } : {}),
    ...(motionText ? { motionText } : {}),
    motionStyleHint,
    motionPresetHints,
    musicMood: parseMusicMood(text),
    captionStyleHint: parseCaptionHint(text),
    topicKeywords: extractTopicKeywords(text),
    negations,
    negatedSteps: Array.from(new Set(negatedSteps)),
  };
}

/**
 * Interpret a conversational follow-up ("قصّره 15 ثانية", "بدون موسيقى",
 * "خليه عمودي", "add captions", "make it shorter…") as explicit plan edits.
 * Only fields the follow-up really mentions are returned, so earlier choices
 * survive untouched. Used by the local chat to layer follow-ups over the base
 * request without relying on field order in a long concatenated prompt.
 */
export function parseFollowUpEdits(rawInput: string): AgentPlanOverrides {
  const raw = (rawInput || "").trim();
  const text = normalizeArabic(raw);
  const out: AgentPlanOverrides = {};
  if (!text) return out;

  const flag = (words: readonly string[]): boolean | undefined => {
    if (!includesAny(text, words)) return undefined;
    return !isNegated(text, words);
  };

  const duration = parseDurationSeconds(text);
  if (duration !== undefined) out.targetDuration = duration;

  const aspect = parseAspect(text);
  if (aspect !== "keep") out.aspect = aspect;

  const style = parseStyle(text);
  if (style !== "auto") out.style = style;

  const mood = parseMusicMood(text);
  if (mood !== "auto") out.musicMood = mood;

  const captions = flag(CAPTION_WORDS);
  if (captions !== undefined) out.captions = captions;

  const music = flag(MUSIC_WORDS);
  if (music !== undefined) out.music = music;

  const broll = flag(BROLL_WORDS);
  if (broll !== undefined) out.broll = broll;

  const silence = flag(SILENCE_WORDS);
  if (silence !== undefined) out.silence = silence;

  const speedWordsPresent = includesAny(text, SPEED_WORDS) || /(عادي|طبيعي|normal speed)/.test(text);
  if (speedWordsPresent) {
    if (isNegated(text, SPEED_WORDS) || /(عادي|طبيعي|normal speed)/.test(text)) {
      out.speedMode = "none";
    } else {
      const mode = parseSpeedMode(text);
      if (mode !== "none") {
        out.speedMode = mode;
        const target = parseSpeedTarget(text);
        if (target) {
          out.speedTargetScope = target.scope;
          if (target.indexes) out.speedTargetIndexes = target.indexes;
        }
      }
    }
  }

  const transitionMention = includesAny(text, TRANSITION_WORDS) || /(بدون|شيل|احذف|remove|without)\s*(انتقال|انتقالات|transition)/.test(text);
  if (transitionMention) {
    const enabled = !isNegated(text, TRANSITION_WORDS) && !/(بدون|شيل|احذف|remove|without)\s*(انتقال|انتقالات|transition)/.test(text);
    out.transition = enabled;
    if (enabled) out.transitionType = parseTransitionType(text);
  }

  const colorMention =
    includesAny(text, COLOR_WORDS) ||
    includesAny(text, FILTER_WORDS) ||
    /(بدون|شيل|احذف|remove|without)\s*(فلتر|فلاتر|filter|color|colour)/.test(text);
  if (colorMention) {
    const enabled = !isNegated(text, COLOR_WORDS) && !isNegated(text, FILTER_WORDS) && !/(بدون|شيل|احذف|remove|without)\s*(فلتر|فلاتر|filter|color|colour)/.test(text);
    out.filter = enabled;
    if (enabled) out.filterIntent = parseFilterIntent(text);
  }

  const title = flag(TITLE_WORDS);
  if (title !== undefined) {
    out.title = title;
    if (title) {
      const titleText = parseTitleText(raw);
      if (titleText) out.titleText = titleText;
    }
  }

  const explicitMotionWords = ["موشن جرافيك", "موشن كرافيك", "موشن جرافيكس", "موشن كرافيكس", "جرافيك", "انيميشن", "motion graphics", "motion graphic", "motion-graphics", "animated text", "kinetic typography"];
  const motionMention =
    includesAny(text, explicitMotionWords) ||
    /(بدون|شيل|احذف|remove|without)\s*(موشن|جرافيك|motion)/.test(text);
  if (motionMention) {
    const enabled = !isNegated(text, MOTION_GRAPHICS_WORDS) && !/(بدون|شيل|احذف|remove|without)\s*(موشن|جرافيك|motion)/.test(text);
    out.motion = enabled;
    if (enabled) {
      const motionText = parseMotionText(raw);
      if (motionText) out.motionText = motionText;
    }
  }

  const shapesMention =
    includesAny(text, SHAPE_WORDS) ||
    /(بدون|شيل|احذف|remove|without)\s*(اشكال|شكل|shape)/.test(text);
  if (shapesMention) {
    out.shapes = !isNegated(text, SHAPE_WORDS) && !/(بدون|شيل|احذف|remove|without)\s*(اشكال|شكل|shape)/.test(text);
  }

  const linesMention =
    includesAny(text, LINE_WORDS) ||
    /(بدون|شيل|احذف|remove|without)\s*(خطوط|خط|line)/.test(text);
  if (linesMention) {
    out.lines = !isNegated(text, LINE_WORDS) && !/(بدون|شيل|احذف|remove|without)\s*(خطوط|خط|line)/.test(text);
  }

  const zoomWordsPresent = includesAny(text, ZOOM_WORDS) || /(بدون|شيل|احذف|remove|without)\s*(زوم|zoom)/.test(text);
  if (zoomWordsPresent) {
    const enabled = !isNegated(text, ZOOM_WORDS) && !/(بدون|شيل|احذف|remove|without)\s*(زوم|zoom)/.test(text);
    out.zoom = enabled;
    if (enabled) out.zoomDirection = parseZoomDirection(text);
  }

  const keyframes = flag(KEYFRAME_WORDS);
  if (keyframes !== undefined) out.keyframes = keyframes;

  return out;
}
