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
  if (/(سلو موشن|slow motion|slowmo|بالسلو|بطيء|بطيئه|بطيئة|slow down)/.test(text)) return "slow";
  if (/(سرع(?=\s|$)|تسريع|مسرع|سريع|fast forward|timelapse|تايم لابس|speed up|fast)/.test(text)) {
    return "fast";
  }
  if (/(سرعه|speed)/.test(text)) return "ramp";
  return "none";
}

/** Which direction the requested clip zoom should move. */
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
  if (negatedCaptions) negations.push(language === "ar" ? "كابشن" : "captions");
  if (negatedMusic) negations.push(language === "ar" ? "موسيقى" : "music");
  if (negatedBroll) negations.push(language === "ar" ? "b-roll" : "b-roll");
  if (negatedSpeed) negations.push(language === "ar" ? "سلو موشن" : "slow motion");
  if (negatedColor) negations.push(language === "ar" ? "تصحيح ألوان" : "colour grade");
  if (negatedTransition) negations.push(language === "ar" ? "انتقالات" : "transitions");
  if (negatedFilter) negations.push(language === "ar" ? "فلاتر" : "filters");
  if (negatedMotion) negations.push(language === "ar" ? "موشن جرافيك" : "motion graphics");
  if (negatedShapes) negations.push(language === "ar" ? "أشكال هندسية" : "geometric shapes");
  if (negatedLines) negations.push(language === "ar" ? "خطوط" : "lines");
  if (negatedZoom) negations.push(language === "ar" ? "زوم" : "zoom");
  if (negatedKeyframes) negations.push(language === "ar" ? "كيم فريم" : "keyframes");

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
  const transitionType = parseTransitionType(text);
  const titleText = explicitTitle ? parseTitleText(raw) : undefined;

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
    wantTitle: explicitTitle,
    ...(titleText ? { titleText } : {}),
    musicMood: parseMusicMood(text),
    captionStyleHint: parseCaptionHint(text),
    topicKeywords: extractTopicKeywords(text),
    negations,
  };
}
