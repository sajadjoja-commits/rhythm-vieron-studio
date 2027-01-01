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
  AgentPlanOverrides,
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
  planTopicMotionGraphics,
  type MotionStoryboard,
} from "@/lib/motionPlanner";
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

const STYLE_CAPTION: Record<AgentStyle, string> = {
  auto: "anim-karaoke",
  cinematic: "clean-cinema",
  energetic: "anim-word-by-word",
  vlog: "clean-white",
  tutorial: "clean-tech",
  food: "box-yellow",
  travel: "box-pill",
  sports: "emphasis-contrast",
  retro: "box-navy",
  luxury: "clean-cinema",
  podcast: "box-dark",
  product: "emphasis-big-small",
  gaming: "stacked-yellow",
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

const MOOD_GENRES: Record<Exclude<AgentMusicMood, "auto">, Array<BuiltinTrack["genre"]>> = {
  chill: ["lofi", "acoustic", "other"],
  upbeat: ["electronic", "pop", "rock", "hiphop"],
  cinematic: ["cinematic"],
  acoustic: ["acoustic", "lofi"],
  electronic: ["electronic"],
  arabic: ["arabic"],
};

const STYLE_GENRES: Record<AgentStyle, Array<BuiltinTrack["genre"]>> = {
  auto: [],
  cinematic: ["cinematic"],
  energetic: ["electronic", "pop", "rock"],
  vlog: ["pop", "acoustic"],
  tutorial: ["acoustic", "lofi"],
  food: ["pop", "lofi"],
  travel: ["pop", "acoustic", "electronic"],
  sports: ["electronic", "rock", "hiphop"],
  retro: ["lofi", "pop"],
  luxury: ["cinematic", "acoustic"],
  podcast: ["acoustic", "lofi"],
  product: ["pop", "electronic"],
  gaming: ["electronic", "hiphop"],
};

const STYLE_BPM: Record<AgentStyle, [number, number]> = {
  auto: [80, 125],
  cinematic: [75, 112],
  energetic: [110, 145],
  vlog: [95, 125],
  tutorial: [65, 100],
  food: [90, 125],
  travel: [95, 125],
  sports: [110, 145],
  retro: [70, 100],
  luxury: [75, 110],
  podcast: [60, 95],
  product: [100, 130],
  gaming: [110, 145],
};

export interface MusicTrackSelection {
  track: BuiltinTrack;
  reason: string;
  reasonEn: string;
  score: number;
}

/**
 * Choose a real bundled track from its metadata (genre, BPM, duration) for
 * the requested mood/style and target length, avoiding recently used tracks.
 * Never invents a track: only entries from the bundled library can win.
 */
export function selectMusicTrack(
  brief: AgentBrief,
  options: {
    targetDuration?: number;
    excludeTrackIds?: string[];
    library?: BuiltinTrack[];
  } = {}
): MusicTrackSelection | undefined {
  const library = options.library?.length ? options.library : BUILTIN_TRACKS;
  if (library.length === 0) return undefined;
  const targetDuration = options.targetDuration;
  const excluded = new Set(options.excludeTrackIds ?? []);
  const moodGenres = brief.musicMood !== "auto" ? MOOD_GENRES[brief.musicMood] : [];
  const styleGenres = STYLE_GENRES[brief.style] ?? [];
  const [bpmMin, bpmMax] = STYLE_BPM[brief.style] ?? STYLE_BPM.auto;

  let best: { track: BuiltinTrack; score: number; index: number } | null = null;
  library.forEach((track, index) => {
    let score = 0;
    const moodRank = moodGenres.indexOf(track.genre);
    if (moodRank === 0) score += 45;
    else if (moodRank > 0) score += 28 - moodRank * 6;
    else if (moodGenres.length > 0) score -= 12;

    const styleRank = styleGenres.indexOf(track.genre);
    if (styleRank === 0) score += 18;
    else if (styleRank > 0) score += 10 - styleRank * 2;
    else if (styleGenres.length > 0) score -= 4;

    if (track.bpm >= bpmMin && track.bpm <= bpmMax) score += 14;
    else {
      const dist = track.bpm < bpmMin ? bpmMin - track.bpm : track.bpm - bpmMax;
      score += Math.max(0, 14 - dist * 0.6);
    }
    // Prefer tracks with real measured duration metadata.
    if (track.duration && track.duration > 0) score += 4;

    if (targetDuration && Number.isFinite(targetDuration)) {
      if (track.duration && track.duration > 0) {
        const diff = Math.abs(track.duration - targetDuration);
        score += Math.max(0, 12 - diff * 0.5);
        if (track.duration + 0.1 >= targetDuration) score += 4;
        else score -= Math.min(8, (targetDuration - track.duration) * 0.4);
      } else {
        score -= 2;
      }
    }
    if (excluded.has(track.id)) score -= 100;
    if (!best || score > best.score) best = { track, score, index };
  });

  const chosen = best?.track;
  if (!chosen) return undefined;
  const genreLabelAr = MUSIC_GENRE_LABELS_SAFE(chosen.genre).ar;
  const genreLabelEn = MUSIC_GENRE_LABELS_SAFE(chosen.genre).en;
  const moodAr =
    brief.musicMood !== "auto" ? ` ومزاج «${brief.musicMood}»` : "";
  const moodEn = brief.musicMood !== "auto" ? ` and the “${brief.musicMood}” mood` : "";
  const durationAr =
    targetDuration && chosen.duration
      ? `؛ مدته ${chosen.duration.toFixed(0)} ثانية مقابل مونتاج ~${targetDuration} ثانية`
      : "";
  const durationEn =
    targetDuration && chosen.duration
      ? `; its ${chosen.duration.toFixed(0)}s length suits a ~${targetDuration}s cut`
      : "";
  return {
    track: chosen,
    score: best?.score ?? 0,
    reason: `«${chosen.title}» نمط ${genreLabelAr} (${chosen.bpm} BPM) يناسب أسلوب «${brief.style}»${moodAr}${durationAr}.`,
    reasonEn: `“${chosen.titleEn}” is ${genreLabelEn} (${chosen.bpm} BPM), fitting the “${brief.style}” style${moodEn}${durationEn}.`,
  };
}

function MUSIC_GENRE_LABELS_SAFE(genre: BuiltinTrack["genre"]): { ar: string; en: string } {
  const map: Record<string, { ar: string; en: string }> = {
    pop: { ar: "بوب", en: "pop" },
    cinematic: { ar: "سينمائي", en: "cinematic" },
    lofi: { ar: "لوفي", en: "lofi" },
    acoustic: { ar: "أكوستيك", en: "acoustic" },
    electronic: { ar: "إلكتروني", en: "electronic" },
    hiphop: { ar: "هيب هوب", en: "hip-hop" },
    rock: { ar: "روك", en: "rock" },
    arabic: { ar: "شرقي", en: "arabic" },
    other: { ar: "هادئ", en: "ambient" },
  };
  return map[genre] ?? { ar: "متنوع", en: "varied" };
}

export function chooseMusicTrackId(brief: AgentBrief): string {
  return selectMusicTrack(brief)?.track.id ?? "local-chill";
}

export function chooseCaptionTemplateId(brief: AgentBrief): string {
  const available = new Set(TEXT_TEMPLATES.map((t) => t.id));
  const pick = (id: string) => (available.has(id) ? id : "anim-karaoke");
  switch (brief.captionStyleHint) {
    case "words":
      return pick("anim-word-by-word");
    case "keywords":
      return pick("emphasis-keyword-color");
    case "big-keywords":
      return pick("emphasis-big-small");
    case "karaoke":
      return pick("anim-karaoke");
    case "bold":
      return pick("stacked-bold");
    case "minimal":
      return pick("clean-white");
    case "neon":
      return pick("anim-karaoke");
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

/**
 * Topic-aware motion storyboard for prompts that describe a real topic and do
 * not pin explicit literal text or preset hints. Explicit requests keep their
 * exact behavior through the existing typography/preset pipeline.
 */
export function planMotionStoryboard(
  brief: AgentBrief,
  duration: number
): MotionStoryboard | undefined {
  if (!brief.wantMotionGraphics) return undefined;
  if (brief.motionPresetHints?.length || brief.motionText || brief.titleText) return undefined;
  const storyboard = planTopicMotionGraphics({
    prompt: brief.raw,
    title: brief.motionText ?? brief.titleText,
    language: brief.language,
    style: brief.style,
    duration,
  });
  return storyboard.topic !== "general" ? storyboard : undefined;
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
  understanding?: DirectorUnderstanding,
  options: { excludeMusicTrackIds?: string[] } = {}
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
  const hasSpeakableSource = summary.videoCount > 0 || summary.audioCount > 0;
  const captionsEnabled = brief.wantCaptions && hasSpeakableSource;
  const musicSelection = brief.wantMusic
    ? selectMusicTrack(brief, {
        targetDuration,
        excludeTrackIds: options.excludeMusicTrackIds ?? [],
      })
    : undefined;
  const musicTrackId = musicSelection?.track.id;
  const music = musicSelection?.track;
  const musicDuckDuringSpeech = Boolean(music && captionsEnabled);
  if (brief.wantCaptions && !hasSpeakableSource) {
    warnings.push(
      language === "ar"
        ? "لا يوجد فيديو أو صوت لتفريغ الكلام؛ لن تُضاف كابشن."
        : "No video or audio source to transcribe; captions will be skipped."
    );
  }

  const montageEnabled = brief.wantMontage && summary.mediaCount > 0;
  const filterType = chooseFilterType(brief);
  const speedRequested = brief.speedMode !== "none" && summary.videoCount > 0;
  const speedTargetScope = brief.speedTargetScope;
  const speedEnabled = speedRequested && Boolean(speedTargetScope);
  if (speedRequested && !speedTargetScope) {
    warnings.push(
      language === "ar"
        ? "طلبت تغيير سرعة التشغيل لكن لم تحدد أي لقطة؛ لن أطبّق السرعة على كل اللقطات تلقائيًا. حدد مثلًا «اللقطة الأولى» أو «كل اللقطات»."
        : "You asked for a playback-speed change without naming a clip; speed is not applied to every clip by default. Name a target such as “the first clip” or “all clips”."
    );
  }
  const palette = paletteForStyle(brief.style, understanding);
  const zoomDirection = resolveZoomDirection(brief, understanding);
  const visualCount = summary.videoCount + summary.imageCount;
  const motionEnabled = brief.wantMotionGraphics && summary.mediaCount > 0;
  const shapesEnabled = (brief.wantShapes || brief.wantLines) && summary.mediaCount > 0;
  const zoomEnabled = brief.wantZoom && visualCount > 0;
  const keyframesEnabled = brief.wantKeyframes && summary.mediaCount > 0;
  const motionStoryboard = planMotionStoryboard(brief, targetDuration);
  const motionPresetIds = brief.wantMotionGraphics
    ? motionStoryboard
      ? Array.from(new Set(motionStoryboard.scenes.map((scene) => scene.preset)))
      : selectMotionPresetPool(
          brief.style,
          understanding?.avgMotion,
          brief.motionPresetHints
        ).slice(0, overlayCountForDuration(targetDuration, 5, 7))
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
          ? motionStoryboard
            ? `فهمت الموضوع «${motionStoryboard.topicLabelAr}» وأخطط ${motionStoryboard.scenes.length} مشاهد موشن احترافية (${motionStoryboard.scenes.map((scene) => scene.preset).join("، ")}) بألوان المشهد (${palette.accent}).`
            : brief.titleText
              ? `موشن جرافيك نصي متحرك للنص «${brief.titleText}» بألوان المشهد (${palette.accent}).`
              : `طبقات موشن جرافيك حقيقية (${motionPresetIds.length} أنماط) على ذروات الحركة المقاسة باللون ${palette.accent}.`
          : "لم يُطلب موشن جرافيك.",
      },
      {
        title: "Motion graphics",
        detail: motionEnabled
          ? motionStoryboard
            ? `Understood the “${motionStoryboard.topicLabelEn}” topic and planned ${motionStoryboard.scenes.length} professional motion scenes (${motionStoryboard.scenes.map((scene) => scene.preset).join(", ")}) in the scene palette (${palette.accent}).`
            : brief.titleText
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
        detail: music ? `“${music.titleEn}” from the bundled library.` : "Music not requested.",
      }
    ),
    step(
      "captions",
      captionsEnabled,
      language,
      {
        title: "كابشن ذكي",
        detail: captionsEnabled
          ? "تفريغ الكلام تلقائياً ثم قالب كابشن قصير."
          : "لن تُضاف كابشن (لم تطلب ذلك أو لا يوجد مصدر صوت).",
      },
      {
        title: "Smart captions",
        detail: captionsEnabled
          ? "Automatic speech transcription, then a short caption template."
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
    speedMode: speedEnabled ? brief.speedMode : "none",
    ...(speedEnabled && speedTargetScope
      ? {
          speedTargetScope,
          ...(brief.speedTargetIndexes ? { speedTargetIndexes: brief.speedTargetIndexes } : {}),
        }
      : {}),
    ...(musicSelection
      ? {
          musicReason: musicSelection.reason,
          musicReasonEn: musicSelection.reasonEn,
          musicDuckDuringSpeech,
        }
      : {}),
    ...(brief.titleText ? { titleText: brief.titleText } : {}),
    aspect: brief.aspect,
    targetDuration,
    language,
    motionPresetIds,
    ...(brief.motionStyleHint && brief.motionStyleHint !== "auto"
      ? { motionStyle: brief.motionStyleHint }
      : {}),
    ...(brief.motionText ? { motionText: brief.motionText } : {}),
    ...(brief.motionPresetHints?.length ? { motionPresetHints: brief.motionPresetHints } : {}),
    ...(motionStoryboard
      ? { motionTopic: motionStoryboard.topic, motionStoryboard }
      : {}),
    shapePresetIds,
    zoomDirection,
    accentColor: palette.accent,
    secondaryColor: palette.secondary,
    ...(colorAdjustments ? { colorAdjustments } : {}),
    ...(understanding ? { understanding } : {}),
    warnings,
  };
}

export interface ApplyPlanOverridesContext {
  media?: MediaItem[];
  understanding?: DirectorUnderstanding;
}

/**
 * Apply user edits / conversational follow-up adjustments to an existing plan.
 * Pure: the returned plan is a new object, and all derived fields (template,
 * caption template, music id, filter, palette, presets, step flags) stay
 * consistent with the final brief. Disabling a step also clears its brief flag
 * so the executor never performs work the user unchecked.
 */
export function applyPlanOverrides(
  plan: AgentPlan,
  overrides?: AgentPlanOverrides | null,
  context: ApplyPlanOverridesContext = {}
): AgentPlan {
  if (!overrides || Object.keys(overrides).length === 0) return plan;

  const brief: AgentBrief = { ...plan.brief };
  const understanding = context.understanding ?? plan.understanding;
  const summary = context.media ? summarizeMedia(context.media) : undefined;

  if (overrides.targetDuration !== undefined && Number.isFinite(overrides.targetDuration)) {
    brief.targetDuration = Math.min(300, Math.max(3, Math.round(overrides.targetDuration)));
  }
  if (overrides.aspect !== undefined) brief.aspect = overrides.aspect;
  if (overrides.style !== undefined) brief.style = overrides.style;
  if (overrides.musicMood !== undefined) brief.musicMood = overrides.musicMood;

  if (overrides.montage !== undefined) brief.wantMontage = overrides.montage;
  if (overrides.captions !== undefined) brief.wantCaptions = overrides.captions;
  if (overrides.music !== undefined) brief.wantMusic = overrides.music;
  if (overrides.broll !== undefined) brief.wantBroll = overrides.broll;
  if (overrides.silence !== undefined) brief.wantSilenceCut = overrides.silence;
  if (overrides.speedMode !== undefined) {
    brief.speedMode = overrides.speedMode;
    brief.wantSpeedRamp = overrides.speedMode !== "none";
  }
  if (overrides.speedTargetScope !== undefined) {
    brief.speedTargetScope = overrides.speedTargetScope;
    brief.speedTargetIndexes = overrides.speedTargetIndexes;
  }
  if (overrides.transition !== undefined) brief.wantTransition = overrides.transition;
  if (overrides.transitionType !== undefined) brief.transitionType = overrides.transitionType;
  if (overrides.motion !== undefined) brief.wantMotionGraphics = overrides.motion;
  if (overrides.shapes !== undefined) brief.wantShapes = overrides.shapes;
  if (overrides.lines !== undefined) brief.wantLines = overrides.lines;
  if (overrides.zoom !== undefined) brief.wantZoom = overrides.zoom;
  if (overrides.zoomDirection !== undefined) brief.zoomDirection = overrides.zoomDirection;
  if (overrides.keyframes !== undefined) brief.wantKeyframes = overrides.keyframes;
  if (overrides.filter !== undefined) brief.wantColorGrade = overrides.filter;
  if (overrides.filterIntent !== undefined) brief.filterIntent = overrides.filterIntent;
  if (overrides.title !== undefined) brief.wantTitle = overrides.title;
  if (overrides.titleText !== undefined) brief.titleText = overrides.titleText;
  if (overrides.motionText !== undefined) brief.motionText = overrides.motionText;
  if (overrides.export !== undefined) brief.wantExport = overrides.export;

  const targetDuration = Math.min(
    300,
    Math.max(
      5,
      brief.targetDuration ?? (overrides.style ? DEFAULT_DURATION[brief.style] : plan.targetDuration)
    )
  );
  if (overrides.targetDuration !== undefined) brief.targetDuration = targetDuration;
  brief.aspect = brief.aspect ?? plan.brief.aspect;

  const templateId = overrides.style !== undefined ? chooseTemplateId(brief) : plan.templateId;
  const excludeMusicIds =
    plan.musicTrackId && (overrides.music === true || overrides.musicMood !== undefined)
      ? [plan.musicTrackId]
      : [];
  const ducking = Boolean(
    brief.wantCaptions &&
      (summary ? summary.videoCount > 0 || summary.audioCount > 0 : true)
  );
  const musicSelection = brief.wantMusic
    ? selectMusicTrack(brief, { targetDuration, excludeTrackIds: excludeMusicIds })
    : undefined;
  let musicTrackId = musicSelection?.track.id;
  let brollIds = brief.wantBroll
    ? plan.brollMediaIds.length > 0
      ? [...plan.brollMediaIds]
      : context.media
        ? chooseBrollMedia(context.media, brief).map((m) => m.id)
        : []
    : [];
  let filterType = brief.wantColorGrade ? chooseFilterType(brief) : undefined;
  const captionTemplateId = chooseCaptionTemplateId(brief);
  let speedMode: AgentPlan["speedMode"] = "none";
  const transitionType = brief.transitionType;
  let zoomDirection = resolveZoomDirection(brief, understanding);
  let palette = paletteForStyle(brief.style, understanding);
  const visualCount = summary ? summary.videoCount + summary.imageCount : plan.steps.find((s) => s.id === "zoom")?.enabled ? 1 : 1;
  const mediaCount = summary ? summary.mediaCount : plan.steps.find((s) => s.id === "montage")?.enabled || plan.steps.find((s) => s.id === "analyze")?.enabled ? 1 : 0;
  const hasSpeakableSource = summary
    ? summary.videoCount > 0 || summary.audioCount > 0
    : plan.steps.find((s) => s.id === "captions")?.enabled ?? true;

  const montageEnabled = brief.wantMontage && mediaCount > 0;
  const captionsEnabled = brief.wantCaptions && hasSpeakableSource;
  const speedRequested =
    brief.speedMode !== "none" && (summary ? summary.videoCount > 0 : true);
  const speedEnabled = speedRequested && Boolean(brief.speedTargetScope);
  speedMode = speedEnabled ? brief.speedMode : "none";
  const speedWarningAr =
    "طلبت تغيير سرعة التشغيل لكن لم تحدد أي لقطة؛ لن أطبّق السرعة على كل اللقطات تلقائيًا. حدد مثلًا «اللقطة الأولى» أو «كل اللقطات».";
  const speedWarningEn =
    "You asked for a playback-speed change without naming a clip; speed is not applied to every clip by default. Name a target such as “the first clip” or “all clips”.";
  const speedWarning =
    speedRequested && !brief.speedTargetScope
      ? [brief.language === "ar" ? speedWarningAr : speedWarningEn]
      : [];
  const motionEnabled = brief.wantMotionGraphics && mediaCount > 0;
  const shapesEnabled = (brief.wantShapes || brief.wantLines) && mediaCount > 0;
  const zoomEnabled = brief.wantZoom && visualCount > 0;
  const keyframesEnabled = brief.wantKeyframes && mediaCount > 0;

  const motionPresetIds = brief.wantMotionGraphics
    ? selectMotionPresetPool(brief.style, understanding?.avgMotion, brief.motionPresetHints).slice(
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

  const enabledById: Partial<Record<AgentStepId, boolean>> = {
    montage: montageEnabled,
    speed: speedEnabled,
    transition: brief.wantTransition,
    broll: montageEnabled && brollIds.length > 0,
    silence: brief.wantSilenceCut && (summary ? summary.videoCount > 0 : true),
    motion: motionEnabled,
    shapes: shapesEnabled,
    zoom: zoomEnabled,
    keyframes: keyframesEnabled,
    filter: Boolean(filterType),
    title: brief.wantTitle,
    music: Boolean(musicTrackId),
    captions: captionsEnabled,
    export: brief.wantExport,
  };
  const steps: AgentStep[] = plan.steps.map((s) => {
    if (s.id === "broll" && overrides.broll === true && !montageEnabled) {
      return { ...s, enabled: false };
    }
    const next = enabledById[s.id];
    return next === undefined ? { ...s } : { ...s, enabled: next };
  });

  const disabled = new Set(overrides.disabledStepIds ?? []);
  if (disabled.size > 0) {
    for (const id of disabled) {
      if (id === "analyze" || id === "finish") continue;
      const index = steps.findIndex((s) => s.id === id);
      if (index >= 0) steps[index] = { ...steps[index], enabled: false };
      if (id === "montage") {
        brief.wantMontage = false;
        const bIndex = steps.findIndex((s) => s.id === "broll");
        if (bIndex >= 0) steps[bIndex] = { ...steps[bIndex], enabled: false };
      } else if (id === "broll") {
        brief.wantBroll = false;
        brollIds = [];
      } else if (id === "silence") {
        brief.wantSilenceCut = false;
      } else if (id === "speed") {
        brief.speedMode = "none";
        brief.wantSpeedRamp = false;
        brief.speedTargetScope = undefined;
        brief.speedTargetIndexes = undefined;
        speedMode = "none";
      } else if (id === "transition") {
        brief.wantTransition = false;
      } else if (id === "motion") {
        brief.wantMotionGraphics = false;
      } else if (id === "shapes") {
        brief.wantShapes = false;
        brief.wantLines = false;
      } else if (id === "zoom") {
        brief.wantZoom = false;
      } else if (id === "keyframes") {
        brief.wantKeyframes = false;
      } else if (id === "filter") {
        brief.wantColorGrade = false;
      } else if (id === "title") {
        brief.wantTitle = false;
      } else if (id === "music") {
        brief.wantMusic = false;
        musicTrackId = undefined;
      } else if (id === "captions") {
        brief.wantCaptions = false;
      } else if (id === "export") {
        brief.wantExport = false;
      }
    }
    if (brief.wantMotionGraphics) {
      const nextStoryboard = planMotionStoryboard(brief, targetDuration);
      motionPresetIds.splice(
        0,
        motionPresetIds.length,
        ...(nextStoryboard
          ? Array.from(new Set(nextStoryboard.scenes.map((scene) => scene.preset)))
          : selectMotionPresetPool(brief.style, understanding?.avgMotion, brief.motionPresetHints).slice(
              0,
              overlayCountForDuration(targetDuration, 5, 7)
            ))
      );
    } else {
      motionPresetIds.length = 0;
    }
    if (brief.wantShapes || brief.wantLines) {
      shapePresetIds.splice(
        0,
        shapePresetIds.length,
        ...selectShapePresetPool(brief.wantShapes, brief.wantLines).slice(
          0,
          overlayCountForDuration(targetDuration, 7, 6)
        )
      );
    } else {
      shapePresetIds.length = 0;
    }
    if (!brief.wantColorGrade) {
      filterType = undefined;
    }
  }

  const enabled = new Set(overrides.enabledStepIds ?? []);
  if (enabled.size > 0) {
    for (const id of enabled) {
      if (id === "analyze" || id === "finish") continue;
      const index = steps.findIndex((s) => s.id === id);
      if (index < 0) continue;
      if (id === "montage" && mediaCount === 0) continue;
      if (id === "music" && !brief.wantMusic) {
        // Re-enabling a manually disabled music step restores the bundled bed.
        brief.wantMusic = true;
        musicTrackId = selectMusicTrack(brief, {
          targetDuration,
          excludeTrackIds: plan.musicTrackId ? [plan.musicTrackId] : [],
        })?.track.id;
      }
      if (id === "captions" && !brief.wantCaptions) {
        if (!hasSpeakableSource) continue;
        brief.wantCaptions = true;
      }
      if (id === "filter" && !brief.wantColorGrade) {
        brief.wantColorGrade = true;
        brief.filterIntent = brief.filterIntent || "auto";
        filterType = chooseFilterType(brief);
      }
      steps[index] = { ...steps[index], enabled: true };
    }
    palette = paletteForStyle(brief.style, understanding);
    zoomDirection = resolveZoomDirection(brief, understanding);
  }

  const finalStoryboard = planMotionStoryboard(brief, targetDuration);
  if (brief.wantMotionGraphics) {
    motionPresetIds.splice(
      0,
      motionPresetIds.length,
      ...(finalStoryboard
        ? Array.from(new Set(finalStoryboard.scenes.map((scene) => scene.preset)))
        : selectMotionPresetPool(brief.style, understanding?.avgMotion, brief.motionPresetHints).slice(
            0,
            overlayCountForDuration(targetDuration, 5, 7)
          ))
    );
  } else {
    motionPresetIds.length = 0;
  }

  const activeMusicSelection =
    musicTrackId && musicSelection && musicSelection.track.id === musicTrackId
      ? musicSelection
      : undefined;
  return {
    ...plan,
    brief,
    steps,
    templateId,
    musicTrackId,
    captionTemplateId,
    brollMediaIds: brollIds,
    filterType,
    transitionType,
    speedMode,
    ...(speedEnabled && brief.speedTargetScope
      ? {
          speedTargetScope: brief.speedTargetScope,
          ...(brief.speedTargetIndexes ? { speedTargetIndexes: brief.speedTargetIndexes } : {}),
        }
      : { speedTargetScope: undefined, speedTargetIndexes: undefined }),
    ...(activeMusicSelection
      ? {
          musicReason: activeMusicSelection.reason,
          musicReasonEn: activeMusicSelection.reasonEn,
          musicDuckDuringSpeech: ducking,
        }
      : { musicReason: undefined, musicReasonEn: undefined, musicDuckDuringSpeech: undefined }),
    titleText: brief.titleText,
    aspect: brief.aspect,
    targetDuration,
    language: brief.language,
    motionPresetIds,
    ...(finalStoryboard
      ? { motionTopic: finalStoryboard.topic, motionStoryboard: finalStoryboard }
      : { motionStoryboard: undefined, motionTopic: undefined }),
    motionText: brief.motionText,
    shapePresetIds,
    zoomDirection,
    accentColor: palette.accent,
    secondaryColor: palette.secondary,
    colorAdjustments: filterType ? (colorAdjustments ?? computeFilterAdjustments(understanding)) : undefined,
    ...(understanding ? { understanding } : {}),
    warnings: [...plan.warnings, ...speedWarning.filter((w) => !plan.warnings.includes(w))],
  };
}

export function findTemplate(plan: AgentPlan): SmartTemplate {
  return SMART_TEMPLATES.find((t) => t.id === plan.templateId) || SMART_TEMPLATES[0];
}

export function findMusicTrack(plan: AgentPlan, library: BuiltinTrack[] = BUILTIN_TRACKS): BuiltinTrack | undefined {
  if (!plan.musicTrackId) return undefined;
  return library.find((t) => t.id === plan.musicTrackId);
}
