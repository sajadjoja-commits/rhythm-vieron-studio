/**
 * Turns a parsed brief + the user's media library into an explicit, inspectable
 * editing plan. Nothing is executed here, which keeps the plan testable and
 * lets the UI show exactly what the director is about to do.
 */

import type { MediaItem } from "@/context/MediaContext";
import { SMART_TEMPLATES, type SmartTemplate } from "@/lib/smartTemplates";
import { BUILTIN_TRACKS, type BuiltinTrack } from "@/lib/builtinMusic";
import { TEXT_TEMPLATES } from "@/lib/textTemplatesLibrary";
import type {
  AgentAspectChoice,
  AgentBrief,
  AgentFilterIntent,
  AgentMediaSummary,
  AgentMusicMood,
  AgentPlan,
  AgentStep,
  AgentStepId,
  AgentStyle,
  AgentZoomDirection,
  DirectorUnderstanding,
} from "./types";
import { parseBrief } from "./brief";
import { normalizeArabic } from "./text";
import { describeUnderstanding } from "./videoUnderstanding";
import {
  computeFilterAdjustments,
  overlayCountForDuration,
  paletteForStyle,
  selectMotionPresetPool,
  selectShapePresetPool,
} from "./directorEffects";

const DEFAULT_DURATION: Record<AgentStyle, number> = {
  auto: 25,
  cinematic: 30,
  energetic: 20,
  vlog: 45,
  tutorial: 40,
  food: 25,
  travel: 35,
  sports: 20,
  retro: 30,
  luxury: 30,
  podcast: 60,
  product: 20,
  gaming: 20,
};

const STYLE_MUSIC: Record<AgentStyle, string> = {
  auto: "original-bright-vlog",
  cinematic: "original-documentary-bed",
  energetic: "original-neon-drive",
  vlog: "original-bright-vlog",
  tutorial: "original-warm-piano",
  food: "local-upbeat",
  travel: "original-bright-vlog",
  sports: "original-neon-drive",
  retro: "original-midnight-lofi",
  luxury: "original-documentary-bed",
  podcast: "original-warm-piano",
  product: "local-upbeat",
  gaming: "original-neon-drive",
};

const MOOD_MUSIC: Record<Exclude<AgentMusicMood, "auto">, string> = {
  chill: "original-midnight-lofi",
  upbeat: "local-upbeat",
  cinematic: "original-documentary-bed",
  acoustic: "original-warm-piano",
  electronic: "original-neon-drive",
  arabic: "original-desert-pulse",
};

const STYLE_CAPTION: Record<AgentStyle, string> = {
  auto: "capcut-karaoke",
  cinematic: "cinematic-title",
  energetic: "capcut-karaoke",
  vlog: "clean-fade",
  tutorial: "swiss-clean",
  food: "viral-pop",
  travel: "instagram-creator",
  sports: "sports-score-bar",
  retro: "retro-vhs-80s",
  luxury: "golden-luxury",
  podcast: "podcast-clean",
  product: "high-hook",
  gaming: "gaming-impact",
};

/** Real FilterType entries that exist in the renderer, per editing style. */
const STYLE_FILTER: Record<AgentStyle, import("@/context/MediaContext").FilterType> = {
  auto: "warm",
  cinematic: "cinematic-2383",
  energetic: "dramatic",
  vlog: "warm",
  tutorial: "soft-peach-skin",
  food: "golden-hour",
  travel: "fuji-velvia",
  sports: "dramatic",
  retro: "vintage",
  luxury: "golden-hour",
  podcast: "cinematic-2383",
  product: "brightness",
  gaming: "cyberpunk-teal-orange",
};

const INTENT_FILTER: Record<
  Exclude<AgentFilterIntent, "auto">,
  import("@/context/MediaContext").FilterType
> = {
  warm: "warm",
  cool: "cool",
  vintage: "vintage",
  noir: "noir",
  mono: "grayscale",
  neon: "neon",
  cinematic: "cinematic-2383",
  bright: "brightness",
};

/** Which real filter the director will render, or undefined to keep the cut's own look. */
export function chooseFilterType(brief: AgentBrief): import("@/context/MediaContext").FilterType | undefined {
  if (!brief.wantColorGrade) return undefined;
  if (brief.filterIntent !== "auto") return INTENT_FILTER[brief.filterIntent];
  return STYLE_FILTER[brief.style] ?? STYLE_FILTER.auto;
}

/** Pick the SMART_TEMPLATES entry that best matches the requested direction. */
export function chooseTemplateId(brief: AgentBrief): string {
  const available = new Set(SMART_TEMPLATES.map((t) => t.id));
  const pick = (id: string) => (available.has(id) ? id : "ai-dream");

  const styleTemplate: Record<AgentStyle, string> = {
    auto: "ai-dream",
    cinematic: "cinematic",
    energetic: "sport",
    vlog: "vlog",
    tutorial: "vlog",
    food: "food",
    travel: "travel",
    sports: "sport",
    retro: "retro",
    luxury: "cinematic",
    podcast: "vlog",
    product: "ai-dream",
    gaming: "social-reels",
  };

  if (brief.aspect === "9_16" && (brief.style === "auto" || brief.style === "energetic" || brief.style === "gaming")) {
    return pick("social-reels");
  }
  return pick(styleTemplate[brief.style] ?? "ai-dream");
}

export function chooseMusicTrackId(brief: AgentBrief): string {
  if (brief.musicMood !== "auto") return MOOD_MUSIC[brief.musicMood];
  return STYLE_MUSIC[brief.style] ?? STYLE_MUSIC.auto;
}

export function chooseCaptionTemplateId(brief: AgentBrief): string {
  const available = new Set(TEXT_TEMPLATES.map((t) => t.id));
  const pick = (id: string) => (available.has(id) ? id : "capcut-karaoke");
  switch (brief.captionStyleHint) {
    case "words":
      return pick("capcut-word-by-word");
    case "keywords":
      return pick("capcut-smart-keywords");
    case "big-keywords":
      return pick("capcut-keyword-power");
    case "karaoke":
      return pick("capcut-karaoke");
    case "bold":
      return pick("word-punch");
    case "minimal":
      return pick("clean-fade");
    case "neon":
      return pick("neon-pulse");
    default:
      return pick(STYLE_CAPTION[brief.style] ?? STYLE_CAPTION.auto);
  }
}

export function summarizeMedia(media: MediaItem[]): AgentMediaSummary {
  let videoCount = 0;
  let imageCount = 0;
  let audioCount = 0;
  let totalVideoSec = 0;
  let longestVideoSec = 0;
  let shortVideos = 0;
  let lowResolution = 0;
  let portraitSources = 0;

  for (const item of media) {
    if (item.type === "video") {
      videoCount++;
      const duration = Number.isFinite(item.duration) ? Math.max(0, item.duration) : 0;
      totalVideoSec += duration;
      longestVideoSec = Math.max(longestVideoSec, duration);
      if (duration > 0 && duration <= 12) shortVideos++;
      if (item.width && item.height) {
        if (item.width < 1280 && item.height < 1280) lowResolution++;
        if (item.height > item.width) portraitSources++;
      } else {
        lowResolution++;
      }
    } else if (item.type === "image") {
      imageCount++;
    } else if (item.type === "audio") {
      audioCount++;
    }
  }

  return {
    mediaCount: media.length,
    videoCount,
    imageCount,
    audioCount,
    totalVideoSec,
    longestVideoSec,
    shortVideos,
    lowResolution,
    portraitSources,
  };
}

/** Score a media item against the request, for b-roll selection. */
function scoreBrollCandidate(item: MediaItem, brief: AgentBrief): number {
  const name = normalizeArabic(item.name || "");
  let score = 0;
  for (const keyword of brief.topicKeywords) {
    if (name.includes(keyword)) score += 6;
  }
  if (item.type === "image") score += 2;
  if (item.type === "video" && item.duration > 0 && item.duration <= 12) score += 3;
  if (item.type === "video" && item.duration > 120) score -= 2;
  if (brief.raw.includes("صور") || brief.raw.toLowerCase().includes("photo")) {
    if (item.type === "image") score += 3;
  }
  return score;
}

/**
 * Choose real media for b-roll cutaways. We never invent footage: if the
 * library has nothing usable the caller gets an empty list and says so.
 */
export function chooseBrollMedia(media: MediaItem[], brief: AgentBrief): MediaItem[] {
  const usable = media.filter((m) => m.type === "image" || m.type === "video");
  if (usable.length === 0) return [];
  const targetCount = Math.min(8, Math.max(2, Math.round((brief.targetDuration || 25) / 6)));
  return [...usable]
    .map((item) => ({ item, score: scoreBrollCandidate(item, brief) }))
    .sort((a, b) => b.score - a.score || (a.item.duration || 0) - (b.item.duration || 0))
    .slice(0, Math.min(targetCount, usable.length))
    .map((entry) => entry.item);
}

function step(
  id: AgentStepId,
  enabled: boolean,
  language: AgentBrief["language"],
  ar: { title: string; detail: string },
  en: { title: string; detail: string }
): AgentStep {
  return {
    id,
    enabled,
    titleAr: ar.title,
    titleEn: en.title,
    detailAr: ar.detail,
    detailEn: en.detail,
  };
}

export function resolveZoomDirection(
  brief: AgentBrief,
  understanding?: DirectorUnderstanding
): AgentZoomDirection {
  if (!brief.wantZoom) return "auto";
  if (brief.zoomDirection !== "auto") return brief.zoomDirection;
  if (understanding?.analyzed) {
    const motion = understanding.avgMotion ?? 0;
    if (motion > 0.45) return "in";
    if (motion < 0.18) return "out";
  }
  return "both";
}

export function planAgent(
  media: MediaItem[],
  prompt: string,
  understanding?: DirectorUnderstanding
): AgentPlan {
  const brief = parseBrief(prompt);
  const summary = summarizeMedia(media);
  const templateId = chooseTemplateId(brief);
  const template = SMART_TEMPLATES.find((t) => t.id === templateId) || SMART_TEMPLATES[0];
  const targetDuration = Math.min(
    300,
    Math.max(5, brief.targetDuration ?? DEFAULT_DURATION[brief.style] ?? 25)
  );
  const warnings: string[] = [];
  const language = brief.language;

  if (summary.mediaCount === 0) {
    warnings.push(
      language === "ar"
        ? "لا توجد وسائط في المشروع — أضف فيديو أو صورًا أولاً."
        : "The project has no media yet — add video or photos first."
    );
  }
  if (summary.mediaCount > 0 && summary.totalVideoSec + summary.imageCount * 3 < targetDuration) {
    warnings.push(
      language === "ar"
        ? "مدة الوسائط المتاحة أقل من المدة المطلوبة؛ سيكون الفيديو أقصر."
        : "Available footage is shorter than the requested cut; the edit will be shorter."
    );
  }
  if (summary.lowResolution > 0) {
    warnings.push(
      language === "ar"
        ? `${summary.lowResolution} مقطعًا بدقة منخفضة؛ سيبقى الحجم كما هو دون تكبير وهمي.`
        : `${summary.lowResolution} source(s) are low resolution; they stay at native size (no fake upscale).`
    );
  }

  const broll = brief.wantBroll ? chooseBrollMedia(media, brief) : [];
  const brollIds = broll.map((m) => m.id);
  const musicTrackId = brief.wantMusic ? chooseMusicTrackId(brief) : undefined;
  const music = musicTrackId ? BUILTIN_TRACKS.find((t) => t.id === musicTrackId) : undefined;

  const hasSpeakableSource = summary.videoCount > 0 || summary.audioCount > 0;
  const captionsEnabled = brief.wantCaptions && hasSpeakableSource;
  if (brief.wantCaptions && !hasSpeakableSource) {
    warnings.push(
      language === "ar"
        ? "لا يوجد فيديو أو صوت لتفريغ الكلام؛ لن تُضاف كابشن."
        : "No video or audio source to transcribe; captions will be skipped."
    );
  }

  const montageEnabled = brief.wantMontage && summary.mediaCount > 0;
  const filterType = chooseFilterType(brief);
  const speedEnabled = brief.speedMode !== "none" && summary.videoCount > 0;
  const palette = paletteForStyle(brief.style, understanding);
  const zoomDirection = resolveZoomDirection(brief, understanding);
  const visualCount = summary.videoCount + summary.imageCount;
  const motionEnabled = brief.wantMotionGraphics && summary.mediaCount > 0;
  const shapesEnabled = (brief.wantShapes || brief.wantLines) && summary.mediaCount > 0;
  const zoomEnabled = brief.wantZoom && visualCount > 0;
  const keyframesEnabled = brief.wantKeyframes && summary.mediaCount > 0;
  const motionPresetIds = brief.wantMotionGraphics
    ? selectMotionPresetPool(brief.style, understanding?.avgMotion).slice(
        0,
        overlayCountForDuration(targetDuration, 5, 7)
      )
    : [];
  const shapePresetIds =
    brief.wantShapes || brief.wantLines
      ? selectShapePresetPool(brief.wantShapes, brief.wantLines).slice(
          0,
          overlayCountForDuration(targetDuration, 7, 6)
        )
      : [];
  const colorAdjustments = filterType ? computeFilterAdjustments(understanding) : undefined;
  const understandingNote = describeUnderstanding(understanding, language);
  if (
    (brief.wantMotionGraphics || brief.wantShapes || brief.wantLines || brief.wantZoom || brief.wantKeyframes) &&
    summary.mediaCount === 0
  ) {
    warnings.push(
      language === "ar"
        ? "لا توجد وسائط في المشروع لتطبيق الموشن جرافيك أو الأشكال أو الزوم أو الكيم فريم."
        : "No project media to apply motion graphics, shapes, zoom or keyframes to."
    );
  }
  if (brief.wantZoom && visualCount === 0 && summary.mediaCount > 0) {
    warnings.push(
      language === "ar"
        ? "الزوم يحتاج فيديو أو صورة؛ لا توجد مصادر مرئية."
        : "Zoom needs video or images; no visual sources exist."
    );
  }
  if (brief.wantDenoise) {
    warnings.push(
      language === "ar"
        ? "تنقية الصوت (إزالة الضوضاء) غير متاحة داخل المخرج بعد — استخدم «تحسين الصوت» في استوديو الذكاء الاصطناعي."
        : "Audio de-noising is not part of the director yet — use “Audio Enhance” in AI Studio."
    );
  }
  if (brief.wantTransition && summary.videoCount < 2 && summary.imageCount === 0) {
    warnings.push(
      language === "ar"
        ? "الانتقالات تحتاج أكثر من لقطة واحدة؛ لن تُضاف."
        : "Transitions need more than one shot, so none were added."
    );
  }

  const steps: AgentStep[] = [
    step(
      "analyze",
      true,
      language,
      {
        title: "تحليل المكتبة وفهم الفيديو",
        detail: understandingNote
          ? `${understandingNote} ${summary.mediaCount} ملفًا: ${summary.videoCount} فيديو، ${summary.imageCount} صورة.`
          : `فحص الحركة والسطوع والألوان من إطارات حقيقية قبل اختيار الأدوات — ${summary.mediaCount} ملفًا: ${summary.videoCount} فيديو، ${summary.imageCount} صورة.`,
      },
      {
        title: "Analyse library & understand footage",
        detail: understandingNote
          ? `${understandingNote} ${summary.mediaCount} file(s): ${summary.videoCount} video, ${summary.imageCount} image.`
          : `Measuring motion, brightness and colour from real frames before picking tools — ${summary.mediaCount} file(s): ${summary.videoCount} video, ${summary.imageCount} image.`,
      }
    ),
    step(
      "montage",
      montageEnabled,
      language,
      {
        title: "بناء المونتاج",
        detail: montageEnabled
          ? `قالب «${template.name}» بمدة ~${targetDuration} ثانية.`
          : "لن يُعاد بناء المونتاج (لم تطلب ذلك أو لا توجد وسائط).",
      },
      {
        title: "Build the cut",
        detail: montageEnabled
          ? `Template “${template.nameEn}”, about ${targetDuration}s.`
          : "The cut stays untouched (not requested or no media).",
      }
    ),
    step(
      "speed",
      speedEnabled,
      language,
      {
        title: "سرعة اللقطات",
        detail:
          brief.speedMode === "slow"
            ? "إبطاء اللقطات فعليًا مع منحنيات سرعة (تشغيل متغير)."
            : brief.speedMode === "fast"
              ? "تسريع اللقطات فعليًا مع الحفاظ على تزامن الصوت."
              : "منحنى سرعة تدريجي (0.6× ← 1.4×) داخل كل لقطة.",
      },
      {
        title: "Clip speed",
        detail:
          brief.speedMode === "slow"
            ? "Real slow motion using per-clip variable-speed curves."
            : brief.speedMode === "fast"
              ? "Real speed-up that keeps audio in sync."
              : "A gradual speed ramp (0.6× → 1.4×) inside each shot.",
      }
    ),
    step(
      "transition",
      brief.wantTransition,
      language,
      {
        title: "انتقالات بين اللقطات",
        detail: brief.wantTransition
          ? `انتقال «${brief.transitionType}» حقيقي بين كل لقطتين.`
          : "لن تُضاف انتقالات إلا إذا طلبتها.",
      },
      {
        title: "Shot transitions",
        detail: brief.wantTransition
          ? `A real “${brief.transitionType}” transition between every pair of shots.`
          : "No transitions unless you ask for them.",
      }
    ),
    step(
      "broll",
      montageEnabled && broll.length > 0,
      language,
      {
        title: "إدراج B-roll",
        detail:
          montageEnabled && broll.length > 0
            ? `${broll.length} وسيطًا حقيقيًا من مكتبتك كقطع إضافية بين اللقطات.`
            : "لا توجد وسائط إضافية مناسبة لـ B-roll.",
      },
      {
        title: "Insert B-roll",
        detail:
          montageEnabled && broll.length > 0
            ? `${broll.length} real item(s) from your library as cutaways.`
            : "No suitable extra media for B-roll.",
      }
    ),
    step(
      "silence",
      brief.wantSilenceCut && summary.videoCount > 0,
      language,
      {
        title: "حذف الصمت",
        detail: "كشف فترات الصمت في صوت المقاطع وحذفها فعليًا من التايم لاين.",
      },
      {
        title: "Remove silence",
        detail: "Detect silent ranges in clip audio and delete them from the timeline.",
      }
    ),
    step(
      "motion",
      motionEnabled,
      language,
      {
        title: "موشن جرافيك",
        detail: motionEnabled
          ? brief.titleText
            ? `موشن جرافيك نصي متحرك للنص «${brief.titleText}» بألوان المشهد (${palette.accent}).`
            : `طبقات موشن جرافيك حقيقية (${motionPresetIds.length} أنماط) على ذروات الحركة المقاسة باللون ${palette.accent}.`
          : "لم يُطلب موشن جرافيك.",
      },
      {
        title: "Motion graphics",
        detail: motionEnabled
          ? brief.titleText
            ? `Animated motion-graphic typography for “${brief.titleText}” in the scene palette (${palette.accent}).`
            : `Real procedural motion-graphic layers (${motionPresetIds.length} presets) on measured motion peaks, accent ${palette.accent}.`
          : "Motion graphics not requested.",
      }
    ),
    step(
      "shapes",
      shapesEnabled,
      language,
      {
        title: "أشكال هندسية وخطوط",
        detail: shapesEnabled
          ? `أشكال وخطوط وأشرطة لونية إجرائية (${shapePresetIds.length} أنماط) موزعة على ذروات الحركة.`
          : "لم تُطلب أشكال أو خطوط.",
      },
      {
        title: "Geometric shapes & lines",
        detail: shapesEnabled
          ? `Procedural shapes, lines and colour bars (${shapePresetIds.length} presets) placed on motion peaks.`
          : "Shapes and lines not requested.",
      }
    ),
    step(
      "zoom",
      zoomEnabled,
      language,
      {
        title: "زوم إن / زوم أوت",
        detail: zoomEnabled
          ? `كيم فريم حقيقي على مقياس كل لقطة (زوم ${zoomDirection === "in" ? "داخل" : zoomDirection === "out" ? "خارج" : zoomDirection === "both" ? "داخل وخارج بالتبادل" : "حسب الحركة المقاسة"}).`
          : "لم يُطلب زوم.",
      },
      {
        title: "Zoom in / out",
        detail: zoomEnabled
          ? `Real per-clip scale/pan keyframes (${zoomDirection === "in" ? "zoom in" : zoomDirection === "out" ? "zoom out" : zoomDirection === "both" ? "alternating in/out" : "driven by measured motion"}).`
          : "Zoom not requested.",
      }
    ),
    step(
      "keyframes",
      keyframesEnabled,
      language,
      {
        title: "كيم فريم",
        detail: keyframesEnabled
          ? "كيم فريم فعلي للطبقات (مقياس/شفافية/دوران) وللقطات وللتدريج اللوني."
          : "لم تُطلب كيم فريم.",
      },
      {
        title: "Keyframes",
        detail: keyframesEnabled
          ? "Real keyframes for layers (scale/opacity/rotation), clips and colour-grade intensity."
          : "Keyframes not requested.",
      }
    ),
    step(
      "filter",
      Boolean(filterType),
      language,
      {
        title: "التدريج اللوني",
        detail: filterType
          ? colorAdjustments
            ? `فلتر «${filterType}» عبر المقطع كله مع ضبط من التحليل: ${Object.entries(colorAdjustments)
                .map(([k, v]) => `${k} ${v}`)
                .join("، ")}.`
            : `فلتر «${filterType}» عبر المقطع كله.`
          : "لن يُضاف فلتر (لم تطلب ذلك).",
      },
      {
        title: "Colour grade",
        detail: filterType
          ? colorAdjustments
            ? `“${filterType}” filter across the whole cut plus analysis-based tuning: ${Object.entries(colorAdjustments)
                .map(([k, v]) => `${k} ${v}`)
                .join(", ")}.`
            : `“${filterType}” filter across the whole cut.`
          : "No filter added (not requested).",
      }
    ),
    step(
      "title",
      brief.wantTitle,
      language,
      {
        title: "عنوان على الشاشة",
        detail: brief.titleText
          ? `نص «${brief.titleText}» في أول ثانيتين.`
          : "أضف النص المقتبس بين علامتي تنصيص لأضعه على الشاشة.",
      },
      {
        title: "On-screen title",
        detail: brief.titleText
          ? `“${brief.titleText}” over the first two seconds.`
          : "Quote the text you want so it can be placed on screen.",
      }
    ),
    step(
      "music",
      Boolean(music),
      language,
      {
        title: "إضافة موسيقى",
        detail: music ? `«${music.title}» من المكتبة المرفقة داخل التطبيق.` : "لم تُطلب موسيقى.",
      },
      {
        title: "Add music",
        detail: music ? `“${music.titleEn}” from the bundled offline library.` : "Music not requested.",
      }
    ),
    step(
      "captions",
      captionsEnabled,
      language,
      {
        title: "كابشن ذكي",
        detail: captionsEnabled
          ? "تفريغ كلام محلي (Whisper على الجهاز) ثم قالب كابشن قصير على غرار CapCut."
          : "لن تُضاف كابشن (لم تطلب ذلك أو لا يوجد مصدر صوت).",
      },
      {
        title: "Smart captions",
        detail: captionsEnabled
          ? "On-device Whisper transcript, then a short CapCut-style caption template."
          : "Captions are skipped (not requested or no audio source).",
      }
    ),
    step(
      "finish",
      true,
      language,
      {
        title: "اللمسات الأخيرة",
        detail:
          brief.aspect === "keep"
            ? "الحفاظ على نسبة العرض الحالية."
            : `ضبط نسبة العرض ${brief.aspect.replace("_", ":")} وستايل الكابشن.`,
      },
      {
        title: "Final touches",
        detail:
          brief.aspect === "keep"
            ? "Keep the current aspect ratio."
            : `Set the canvas to ${brief.aspect.replace("_", ":")} and caption style.`,
      }
    ),
    step(
      "export",
      brief.wantExport,
      language,
      { title: "فتح التصدير", detail: "فتح نافذة التصدير بعد التطبيق." },
      { title: "Open export", detail: "Open the export sheet after applying." }
    ),
  ];

  return {
    brief,
    steps,
    templateId,
    musicTrackId,
    captionTemplateId: chooseCaptionTemplateId(brief),
    brollMediaIds: brollIds,
    ...(filterType ? { filterType } : {}),
    transitionType: brief.transitionType,
    speedMode: brief.speedMode,
    ...(brief.titleText ? { titleText: brief.titleText } : {}),
    aspect: brief.aspect,
    targetDuration,
    language,
    motionPresetIds,
    shapePresetIds,
    zoomDirection,
    accentColor: palette.accent,
    secondaryColor: palette.secondary,
    ...(colorAdjustments ? { colorAdjustments } : {}),
    ...(understanding ? { understanding } : {}),
    warnings,
  };
}

export function findTemplate(plan: AgentPlan): SmartTemplate {
  return SMART_TEMPLATES.find((t) => t.id === plan.templateId) || SMART_TEMPLATES[0];
}

export function findMusicTrack(plan: AgentPlan, library: BuiltinTrack[] = BUILTIN_TRACKS): BuiltinTrack | undefined {
  if (!plan.musicTrackId) return undefined;
  return library.find((t) => t.id === plan.musicTrackId);
}
