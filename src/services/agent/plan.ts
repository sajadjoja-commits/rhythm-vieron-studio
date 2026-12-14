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
  AgentMediaSummary,
  AgentMusicMood,
  AgentPlan,
  AgentStep,
  AgentStepId,
  AgentStyle,
} from "./types";
import { parseBrief } from "./brief";
import { normalizeArabic } from "./text";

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

export function planAgent(media: MediaItem[], prompt: string): AgentPlan {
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
  const steps: AgentStep[] = [
    step(
      "analyze",
      true,
      language,
      {
        title: "تحليل المكتبة",
        detail: `${summary.mediaCount} ملفًا: ${summary.videoCount} فيديو، ${summary.imageCount} صورة.`,
      },
      {
        title: "Analyze library",
        detail: `${summary.mediaCount} file(s): ${summary.videoCount} video, ${summary.imageCount} image.`,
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
    aspect: brief.aspect,
    targetDuration,
    language,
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
