/**
 * The local director's runner.
 *
 * It takes a plain snapshot of the editor state and a sentence from the user,
 * then produces the complete next state: new clips, filters, VFX, overlays,
 * captions, caption style, music and canvas ratio. Nothing is committed here —
 * the panel previews the plan, then applies the result through the normal
 * MediaContext setters (which means the whole edit is a single undo step).
 *
 * Every step is a real local engine:
 *   montage  → runAutoMontage / runSmartBeatMontage (on-device analysis)
 *   b-roll   → real media from the user's library, retimed to keep the grid
 *   silence  → decodeAudioBuffer RMS scan, then real clip surgery
 *   music    → bundled, offline tracks from builtinMusic
 *   captions → local Whisper + TEXT_TEMPLATES (no network)
 */

import type {
  AudioTrackItem,
  Caption,
  Clip,
  FilterItem,
  MediaItem,
  OverlayItem,
} from "@/context/MediaContext";
import type { MontageResult } from "@/lib/autoMontage";
import type { BuiltinTrack } from "@/lib/builtinMusic";
import { TEXT_TEMPLATES } from "@/lib/textTemplatesLibrary";
import type { TextTemplate } from "@/types/textTemplate";
import type {
  AgentAspect,
  AgentBrief,
  AgentMusicResult,
  AgentOutput,
  AgentPlanOverrides,
  AgentProgress,
  AgentRunCallbacks,
  AgentRunnerDeps,
  AgentStepId,
} from "./types";
import { detectLanguage, parseBrief } from "./brief";
import {
  applyPlanOverrides,
  chooseBrollMedia,
  chooseCaptionTemplateId,
  findMusicTrack,
  findTemplate,
  planAgent,
  summarizeMedia,
} from "./plan";
import {
  animateClipsWithKeyframes,
  animateOverlaysWithKeyframes,
  applyZoomToClips,
  buildFilterKeyframes,
  buildMotionOverlays,
  buildShapeOverlays,
  countKeyframedItems,
} from "./directorEffects";
import { analyzeDirectorVideo, describeUnderstanding } from "./videoUnderstanding";
import { assertValidDirectorPlan } from "./planValidator";
import type { DirectorUnderstanding } from "./types";
import {
  buildCaptions,
  insertBrollCutaways,
  mapSourceRangeToTimeline,
  remapAudioTracks,
  remapTimedItems,
  removeSilentRanges,
  usedMediaIds,
  type RemovalRange,
} from "./timelineOps";
import { clipTimelineLen } from "@/core/media/timeline";

export interface DirectorInput {
  prompt: string;
  media: MediaItem[];
  clips: Clip[];
  captions?: Caption[];
  overlays?: OverlayItem[];
  audioTracks?: AudioTrackItem[];
  /** Edits / follow-up instructions applied on top of the parsed request. */
  planOverrides?: AgentPlanOverrides;
  deps?: AgentRunnerDeps;
  callbacks?: AgentRunCallbacks;
}

export interface DirectorRunResult {
  output: AgentOutput;
  plan: ReturnType<typeof planAgent>;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const error = new Error("Agent run aborted");
    error.name = "AbortError";
    throw error;
  }
}

function emit(
  callbacks: AgentRunCallbacks | undefined,
  step: AgentStepId,
  status: AgentProgress["status"],
  message: string,
  percent?: number
) {
  callbacks?.onProgress?.({ step, status, message, percent });
}

function clipSourceSpan(clips: Clip[], mediaId: string): { start: number; end: number } | null {
  let start = Infinity;
  let end = -Infinity;
  for (const clip of clips) {
    if (clip.mediaId !== mediaId) continue;
    start = Math.min(start, clip.in);
    end = Math.max(end, clip.out);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return { start, end };
}

/** Cap the caption job so a long phone shoot cannot freeze the app. */
function captionRange(span: { start: number; end: number }, maxSeconds: number) {
  const start = Math.max(0, span.start - 0.25);
  const end = Math.min(span.end + 0.25, start + maxSeconds);
  return { start, end: Math.max(start + 0.5, end) };
}

function captionTemplate(plan: ReturnType<typeof planAgent>): TextTemplate {
  return (
    TEXT_TEMPLATES.find((t) => t.id === plan.captionTemplateId) ||
    TEXT_TEMPLATES.find((t) => t.id === "anim-karaoke") ||
    TEXT_TEMPLATES[0]
  );
}

function musicStart(track: BuiltinTrack | undefined, output: AgentOutput, plan: ReturnType<typeof planAgent>) {
  if (!track) return undefined;
  const timelineLen = Math.max(1, output.montage?.totalDuration ?? plan.targetDuration);
  const sourceDuration =
    track.duration && track.duration > 0 ? track.duration : timelineLen;
  const duration = Math.min(sourceDuration, timelineLen);
  const captionsStep = plan.steps.find((s) => s.id === "captions");
  const duckDuringSpeech = Boolean(
    plan.musicDuckDuringSpeech ||
      (captionsStep?.enabled && plan.brief.language)
  );
  const result: AgentMusicResult = {
    trackId: track.id,
    title: track.titleEn,
    duration,
    start: 0,
    volume: duckDuringSpeech ? 0.16 : 0.32,
    fadeIn: Number(Math.min(0.8, duration * 0.2).toFixed(2)),
    fadeOut: Number(Math.min(1.5, duration * 0.25).toFixed(2)),
    duckDuringSpeech,
    sourceDuration,
    ...(plan.musicReason ? { reason: plan.musicReason } : {}),
    ...(plan.musicReasonEn ? { reasonEn: plan.musicReasonEn } : {}),
  };
  return result;
}

function summarizeMessages(
  brief: AgentBrief,
  output: AgentOutput,
  plan: ReturnType<typeof planAgent>,
  music: BuiltinTrack | undefined,
  captionsCreated: number,
  titleAsMotion: boolean
): { ar: string; en: string } {
  const ar: string[] = [];
  const en: string[] = [];

  const analysisLine = describeUnderstanding(output.understanding, brief.language);
  if (analysisLine) {
    if (brief.language === "ar") ar.push(analysisLine);
    else en.push(analysisLine);
  } else if (output.understanding && !output.understanding.analyzed && output.summary.videoCount > 0) {
    ar.push("تعذر تحليل الفيديو؛ أكملت بدون قياسات ولم أخترع درجات.");
    en.push("Video analysis could not complete; finished without measured scores rather than inventing them.");
  }

  if (output.montage && output.clips && output.clips.length > 0) {
    ar.push(`بنيت مونتاجًا من ${output.clips.length} لقطة على قالب «${findTemplate(plan).name}».`);
    en.push(`Built a ${output.clips.length}-shot cut with “${findTemplate(plan).nameEn}”.`);
  } else if (output.clips && output.clips.length > 0) {
    ar.push(
      brief.wantMontage
        ? "لم يتوفر محرك المونتاج؛ أبقيت اللقطات الحالية كما هي."
        : "أبقيت المونتاج الحالي ولم أعد بناءه لأنك لم تطلب ذلك."
    );
    en.push(
      brief.wantMontage
        ? "The montage engine was unavailable; the current shots were kept as they are."
        : "The current cut was kept because you did not ask to rebuild it."
    );
  } else if (!brief.wantMontage) {
    ar.push("لم أعد بناء المونتاج لأنك لم تطلب ذلك.");
    en.push("The cut was left untouched because you did not ask for one.");
  }

  if (output.brollInserted > 0) {
    ar.push(`أدرجت ${output.brollInserted} مقطع B-roll من مكتبتك.`);
    en.push(`Inserted ${output.brollInserted} B-roll cutaway(s) from your library.`);
  } else if (brief.wantBroll) {
    ar.push("لم أجد وسائط إضافية مناسبة لـ B-roll، لذلك لم أختلق لقطات.");
    en.push("No extra media was suitable for B-roll, so no footage was invented.");
  }

  if (output.silenceRemoved > 0) {
    ar.push(`حذفت ${output.silenceRemoved} فترة صمت من التايم لاين.`);
    en.push(`Removed ${output.silenceRemoved} silent range(s) from the timeline.`);
  } else if (brief.wantSilenceCut) {
    ar.push("لم أجد صمتًا يتجاوز الحد في صوت المقاطع.");
    en.push("No silence past the threshold was found in the clip audio.");
  }

  if (music) {
    const reasonAr = plan.musicReason ? ` السبب: ${plan.musicReason}` : "";
    const reasonEn = plan.musicReasonEn ? ` Reason: ${plan.musicReasonEn}` : "";
    const duckAr = output.music?.duckDuringSpeech
      ? " خُفّضت أثناء الكلام لتفادي تغطيته."
      : "";
    const duckEn = output.music?.duckDuringSpeech
      ? " It is ducked under speech so captions stay intelligible."
      : "";
    ar.push(`أضفت موسيقى «${findMusicTrack(plan)?.title ?? music.title}» من المكتبة المرفقة.${reasonAr}${duckAr}`);
    en.push(`Added music track “${music.titleEn}” from the bundled library.${reasonEn}${duckEn}`);
  }

  if (output.speedApplied > 0) {
    const mode = plan.speedMode;
    const targetAr = " حسب اللقطات التي حددتها فقط";
    const targetEn = " on the targeted clip(s) you named only";
    ar.push(
      mode === "slow"
        ? `أبطأت ${output.speedApplied} لقطة مع منحنيات سرعة حقيقية${targetAr}.`
        : mode === "fast"
          ? `سرّعت ${output.speedApplied} لقطة مع الحفاظ على التزامن${targetAr}.`
          : `أضفت منحنى سرعة تدريجي داخل ${output.speedApplied} لقطة${targetAr}.`
    );
    en.push(
      mode === "slow"
        ? `Slowed ${output.speedApplied} clip(s) with real variable-speed curves${targetEn}.`
        : mode === "fast"
          ? `Sped up ${output.speedApplied} clip(s) while keeping sync${targetEn}.`
          : `Added a real speed ramp inside ${output.speedApplied} clip(s)${targetEn}.`
    );
  } else if (brief.speedMode !== "none") {
    ar.push("طلبت تغيير السرعة بدون تحديد لقطة، لذلك لم أطبّقها ولم أغيّر كل اللقطات تلقائيًا.");
    en.push("A playback-speed change was requested without naming a clip, so it was not applied to every clip.");
  }

  if (output.transitionsApplied > 0) {
    ar.push(`وضعت انتقال «${plan.transitionType ?? "fade"}» بين ${output.transitionsApplied} لقطة.`);
    en.push(`Added a “${plan.transitionType ?? "fade"}” transition between ${output.transitionsApplied} shot(s).`);
  }

  if (output.filtersApplied > 0) {
    ar.push(`طبّقت تدريجًا لونيًا «${plan.filterType}» على المقطع كله.`);
    en.push(`Applied the “${plan.filterType}” colour grade across the cut.`);
  }

  if (output.titlesCreated > 0) {
    ar.push(
      titleAsMotion
        ? "أضفت العنوان الذي كتبته كموشن جرافيك متحرك."
        : "أضفت العنوان الذي كتبته على أول ثانيتين."
    );
    en.push(
      titleAsMotion
        ? "Added your title as animated motion-graphic typography."
        : "Placed your title text over the first two seconds."
    );
  }

  if (output.motionApplied > 0) {
    const storyboard = plan.motionStoryboard;
    if (storyboard) {
      ar.push(
        `فهمت موضوع «${storyboard.topicLabelAr}» وصممت ${output.motionApplied} طبقة موشن جرافيك احترافية بألوان المشهد.`
      );
      en.push(
        `Understood the “${storyboard.topicLabelEn}” topic and designed ${output.motionApplied} professional motion-graphic layer(s) in the scene palette.`
      );
    } else {
      ar.push(`أضفت ${output.motionApplied} طبقة موشن جرافيك حقيقية بألوان المشهد.`);
      en.push(`Added ${output.motionApplied} real motion-graphic layer(s) in the scene palette.`);
    }
  } else if (brief.wantMotionGraphics) {
    ar.push("لم أتمكن من إضافة موشن جرافيك.");
    en.push("No motion graphics could be added.");
  }

  if (output.shapesApplied > 0) {
    ar.push(`أضفت ${output.shapesApplied} شكلًا/خطًا هندسيًا إجرائيًا على ذروات الحركة.`);
    en.push(`Added ${output.shapesApplied} procedural geometric shape/line overlay(s) on motion peaks.`);
  } else if (brief.wantShapes || brief.wantLines) {
    ar.push("لم أتمكن من إضافة الأشكال أو الخطوط.");
    en.push("No geometric shapes or lines could be added.");
  }

  if (output.zoomApplied > 0) {
    const dir = plan.zoomDirection;
    ar.push(
      `طبّقت زوم ${dir === "in" ? "داخل" : dir === "out" ? "خارج" : "داخل/خارج"} بكيم فريم حقيقي على ${output.zoomApplied} لقطة.`
    );
    en.push(
      `Applied real keyframed zoom ${dir === "in" ? "in" : dir === "out" ? "out" : "in/out"} to ${output.zoomApplied} clip(s).`
    );
  } else if (brief.wantZoom) {
    ar.push("لم أجد لقطات لتطبيق الزوم عليها.");
    en.push("No clips were available to zoom.");
  }

  if (output.keyframesApplied > 0) {
    ar.push(`فعّلت كيم فريم على ${output.keyframesApplied} عنصرًا (طبقات/لقطات/تدريج).`);
    en.push(`Applied keyframes to ${output.keyframesApplied} item(s) (layers/clips/grade).`);
  } else if (brief.wantKeyframes) {
    ar.push("لم أجد عناصر لتحريكها بالكيم فريم.");
    en.push("Nothing was available to animate with keyframes.");
  }

  if (captionsCreated > 0) {
    ar.push(`أنشأت ${captionsCreated} كابشنًا بقوالب قصيرة ومتحركة.`);
    en.push(`Created ${captionsCreated} caption(s) with a short animated caption template.`);
  } else if (brief.wantCaptions) {
    ar.push("لم أستخرج كلامًا واضحًا، لذلك لن أضع كابشنًا وهميًا.");
    en.push("No clear speech was recognised, so no placeholder captions were added.");
  }

  ar.push(
    brief.aspect === "keep"
      ? "أبقيت نسبة العرض الحالية."
      : `ضبطت نسبة العرض ${brief.aspect.replace("_", ":")}.`
  );
  en.push(
    brief.aspect === "keep"
      ? "Kept the current aspect ratio."
      : `Set the canvas to ${brief.aspect.replace("_", ":")}.`
  );

  return { ar: ar.join(" "), en: en.join(" ") };
}

export async function runDirector(input: DirectorInput): Promise<DirectorRunResult> {
  const { prompt, media, clips: originalClips, captions = [], overlays = [], audioTracks = [], planOverrides, deps, callbacks } = input;
  const signal = callbacks?.signal;
  const summary = summarizeMedia(media);

  emit(
    callbacks,
    "analyze",
    "running",
    detectLanguage(prompt) === "ar"
      ? "أقرأ طلبك وأبدأ بفهم الفيديو: أقيس الحركة والسطوع والألوان من إطارات حقيقية…"
      : "Reading the request and understanding the footage: measuring motion, brightness and colour from real frames…",
    5
  );

  const analyze =
    deps?.analyzeVideo ?? (typeof document !== "undefined" ? analyzeDirectorVideo : undefined);
  let understanding: DirectorUnderstanding;
  if (summary.videoCount > 0 && analyze) {
    try {
      const result = await analyze(media, originalClips, signal, (percent) => {
        emit(
          callbacks,
          "analyze",
          "running",
          detectLanguage(prompt) === "ar"
            ? "أفهم الفيديو: أقيس الحركة والسطوع والألوان…"
            : "Understanding footage: measuring motion, brightness and colour…",
          10 + Math.round(Math.min(1, Math.max(0, percent)) * 85)
        );
      });
      throwIfAborted(signal);
      understanding = result;
    } catch (error) {
      if ((error as Error)?.name === "AbortError") throw error;
      understanding = { analyzed: false, sampleCount: 0, sourceCount: 0, energyPoints: [], reason: "failed" };
    }
  } else if (summary.videoCount > 0) {
    understanding = { analyzed: false, sampleCount: 0, sourceCount: 0, energyPoints: [], reason: "worker_unavailable" };
  } else {
    understanding = { analyzed: false, sampleCount: 0, sourceCount: 0, energyPoints: [], reason: "no_video" };
  }

  // Re-plan with the measured understanding so palette, zoom direction and
  // colour tuning come from the real footage, not guesses.
  const plan = applyPlanOverrides(planAgent(media, prompt, understanding), planOverrides, {
    media,
    understanding,
  });
  assertValidDirectorPlan(plan, {
    media,
    userText: prompt,
    musicLibrary: deps?.musicLibrary,
  });
  const brief = plan.brief;
  const language = brief.language;
  const warnings = [...plan.warnings];

  if (summary.videoCount > 0 && !understanding.analyzed) {
    warnings.push(
      language === "ar"
        ? "تعذر تحليل الفيديو؛ أكملت بدون قياسات ولم أخترع درجات."
        : "Video analysis could not complete; continuing without measured scores rather than inventing them."
    );
  }
  const analysisMessage = understanding.analyzed
    ? describeUnderstanding(understanding, language) ||
      (language === "ar" ? "تم فهم الفيديو." : "Footage understood.")
    : summary.videoCount === 0
      ? language === "ar"
        ? "لا يوجد فيديو لتحليله — سأعتمد على الصور/الصوت."
        : "No video to analyse — using images/audio only."
      : language === "ar"
        ? "تعذر تحليل الفيديو؛ سأكمل بدون قياسات."
        : "Video analysis unavailable; continuing without measured scores.";
  emit(callbacks, "analyze", "done", analysisMessage, 100);
  throwIfAborted(signal);

  const output: AgentOutput = {
    summary,
    brollInserted: 0,
    silenceRemoved: 0,
    captionsCreated: 0,
    sourcesTranscribed: 0,
    filtersApplied: 0,
    transitionsApplied: 0,
    speedApplied: 0,
    titlesCreated: 0,
    motionApplied: 0,
    shapesApplied: 0,
    zoomApplied: 0,
    keyframesApplied: 0,
    understanding,
    openExport: brief.wantExport,
    messages: { ar: "", en: "" },
    warnings,
  };

  let workingClips: Clip[] = [...originalClips];
  let workingOverlays: OverlayItem[] = [...overlays];
  let workingAudio: AudioTrackItem[] = [...audioTracks];
  let workingCaptions: Caption[] = [...captions];

  /* ---------------- montage ---------------- */
  const montageStep = plan.steps.find((s) => s.id === "montage");
  const montageEnabled = Boolean(montageStep?.enabled) && summary.mediaCount > 0;
  if (montageEnabled && deps?.runMontage) {
    const template = findTemplate(plan);
    const music = findMusicTrack(plan);
    emit(
      callbacks,
      "montage",
      "running",
      language === "ar" ? "أحلل الحركة والوجوه وأقطع على الإيقاع…" : "Analysing motion and faces, cutting to the beat…",
      5
    );
    try {
      const montage = await deps.runMontage(
        media,
        template,
        originalClips,
        music?.url,
        {
          fastMode: false,
          targetDuration: plan.targetDuration,
          alignToMotion: true,
          ...(signal ? { signal } : {}),
          onProgress: (info) => {
            emit(
              callbacks,
              "montage",
              "running",
              language === "ar" ? info.messageAr : info.messageEn,
              Math.min(96, Math.max(5, info.percent))
            );
          },
        }
      );
      throwIfAborted(signal);
      output.montage = montage;
      workingClips = montage.clips;
      workingCaptions = montage.captions ?? [];
      workingOverlays = montage.overlays ? [...montage.overlays] : [];
      emit(
        callbacks,
        "montage",
        "done",
        language === "ar"
          ? `تم بناء ${montage.clips.length} لقطة بمدة ${montage.totalDuration.toFixed(1)} ثانية.`
          : `Built ${montage.clips.length} shots, ${montage.totalDuration.toFixed(1)}s total.`,
        100
      );
    } catch (error) {
      if ((error as Error)?.name === "AbortError") throw error;
      warnings.push(
        language === "ar"
          ? "تعذر تحليل المقاطع؛ أبقيت التايم لاين كما هو بدلَ تخمين لقطات."
          : "Clip analysis failed; the timeline was kept instead of guessing shots."
      );
      emit(
        callbacks,
        "montage",
        "failed",
        language === "ar" ? "فشل التحليل — لم يتغيّر المونتاج." : "Analysis failed — the cut is unchanged."
      );
    }
  } else if (montageStep) {
    emit(
      callbacks,
      "montage",
      "skipped",
      language === "ar" ? "لن يُعاد بناء المونتاج." : "The cut stays as it is."
    );
  }
  throwIfAborted(signal);

  /* ---------------- b-roll ---------------- */
  const brollStep = plan.steps.find((s) => s.id === "broll");
  if (montageEnabled && brollStep?.enabled && output.montage) {
    emit(callbacks, "broll", "running", language === "ar" ? "أختار لقطات B-roll حقيقية…" : "Choosing real B-roll…", 30);
    const chosen = chooseBrollMedia(media, brief);
    const pool = chosen.length > 0 ? chosen : media.filter((m) => plan.brollMediaIds.includes(m.id));
    const result = insertBrollCutaways(workingClips, pool, { startAt: 2, every: 3 });
    if (result.inserted > 0) {
      workingClips = result.clips;
      output.brollInserted = result.inserted;
      emit(
        callbacks,
        "broll",
        "done",
        language === "ar" ? `أدرجت ${result.inserted} لقطة B-roll.` : `Inserted ${result.inserted} B-roll cutaway(s).`,
        100
      );
    } else {
      emit(callbacks, "broll", "skipped", language === "ar" ? "لا توجد وسائط إضافية." : "No extra media available.");
    }
  } else if (brollStep) {
    emit(callbacks, "broll", "skipped", language === "ar" ? "لم يُطلب B-roll." : "B-roll not requested.");
  }
  throwIfAborted(signal);

  /* ---------------- silence ---------------- */
  const silenceStep = plan.steps.find((s) => s.id === "silence");
  if (silenceStep?.enabled && deps?.detectSilence) {
    emit(callbacks, "silence", "running", language === "ar" ? "أفحص الصوت بحثًا عن الصمت…" : "Scanning audio for silence…", 10);
    const byMedia = new Map<string, Awaited<ReturnType<NonNullable<AgentRunnerDeps["detectSilence"]>>>>();
    const ids = usedMediaIds(workingClips).slice(0, 8);
    let scanned = 0;
    for (const id of ids) {
      throwIfAborted(signal);
      const item = media.find((m) => m.id === id);
      if (!item?.file || item.type !== "video") continue;
      try {
        const segments = await deps.detectSilence(item.file, signal);
        if (segments.length > 0) byMedia.set(id, segments);
        scanned++;
        emit(
          callbacks,
          "silence",
          "running",
          language === "ar" ? `فحصت ${scanned} من ${ids.length} مصادر.` : `Scanned ${scanned} of ${ids.length} source(s).`,
          Math.min(95, (scanned / Math.max(1, ids.length)) * 100)
        );
      } catch (error) {
        if ((error as Error)?.name === "AbortError") throw error;
        // A source without decodable audio simply contributes no cut.
      }
    }

    if (byMedia.size > 0) {
      const result = removeSilentRanges(workingClips, byMedia);
      if (result.removedRanges > 0) {
        workingClips = result.clips;
        const removals: RemovalRange[] = result.removals;
        workingOverlays = remapTimedItems(workingOverlays, removals);
        workingCaptions = remapTimedItems(workingCaptions, removals);
        workingAudio = remapAudioTracks(workingAudio, removals);
        output.silenceRemoved = result.removedRanges;
      }
      emit(
        callbacks,
        "silence",
        "done",
        language === "ar"
          ? `حذفت ${output.silenceRemoved} فترة صمت.`
          : `Removed ${output.silenceRemoved} silent range(s).`,
        100
      );
    } else {
      emit(callbacks, "silence", "done", language === "ar" ? "لا صمت يستحق الحذف." : "No silence worth cutting.", 100);
    }
  } else if (silenceStep) {
    emit(callbacks, "silence", "skipped", language === "ar" ? "لم يُطلب حذف الصمت." : "Silence removal not requested.");
  }
  throwIfAborted(signal);

  /* ---------------- clip speed ---------------- */
  const totalTimelineLen = () =>
    workingClips.reduce((acc, clip) => acc + clipTimelineLen(clip), 0);

  const speedStep = plan.steps.find((s) => s.id === "speed");
  if (speedStep?.enabled) {
    emit(
      callbacks,
      "speed",
      "running",
      language === "ar" ? "أطبّق السرعة على اللقطات…" : "Applying clip speed…",
      40
    );
    const mode = plan.speedMode;
    const targetScope = plan.speedTargetScope;
    const lastIndex = workingClips.length - 1;
    const allowedIndexes = new Set<number>();
    if (targetScope === "all") {
      workingClips.forEach((_, idx) => allowedIndexes.add(idx));
    } else if (targetScope === "first" && lastIndex >= 0) {
      allowedIndexes.add(0);
    } else if (targetScope === "last" && lastIndex >= 0) {
      allowedIndexes.add(lastIndex);
    } else if (targetScope === "indexes") {
      for (const raw of plan.speedTargetIndexes ?? []) {
        if (Number.isInteger(raw) && raw >= 0 && raw <= lastIndex) allowedIndexes.add(raw);
      }
    }
    let changed = 0;
    if (mode !== "none" && allowedIndexes.size > 0) {
      workingClips = workingClips.map((clip, index) => {
        if (!allowedIndexes.has(index)) return clip;
        if (((clip.out ?? 0) - (clip.in ?? 0)) <= 0.2) return clip;
        changed++;
        if (mode === "slow") {
          return { ...clip, speed: 0.55, speedCurve: undefined };
        }
        if (mode === "fast") {
          return { ...clip, speed: 1.7, speedCurve: undefined };
        }
        // A real ramp: the renderer, preview and audio all read these points.
        return {
          ...clip,
          speed: undefined,
          speedCurve: [
            { id: `${clip.id}_ramp0`, timePct: 0, value: 0.7 },
            { id: `${clip.id}_ramp1`, timePct: 50, value: 1 },
            { id: `${clip.id}_ramp2`, timePct: 100, value: 1.4 },
          ],
        };
      });
    }
    output.speedApplied = changed;
    emit(
      callbacks,
      "speed",
      changed > 0 ? "done" : "skipped",
      changed > 0
        ? language === "ar"
          ? `طبّقت ${mode === "slow" ? "سلو موشن" : mode === "fast" ? "تسريع" : "منحنى سرعة"} على ${changed} لقطة محددة.`
          : `Applied ${mode === "slow" ? "slow motion" : mode === "fast" ? "speed-up" : "a speed ramp"} to ${changed} targeted clip(s).`
        : language === "ar"
          ? "لم يتوفر هدف صالح لتغيير السرعة، لذلك لم أغيّر أي لقطة."
          : "No valid speed target was available, so no clips were changed.",
      100
    );
  } else if (speedStep) {
    emit(callbacks, "speed", "skipped", language === "ar" ? "السرعة لم تُطلب." : "Speed was not requested.");
  }
  throwIfAborted(signal);

  /* ---------------- transitions ---------------- */
  const transitionStep = plan.steps.find((s) => s.id === "transition");
  if (transitionStep?.enabled) {
    const type = plan.transitionType ?? "fade";
    let applied = 0;
    workingClips = workingClips.map((clip, index) => {
      if (index === 0) return clip;
      applied++;
      return { ...clip, transitionIn: { type, duration: 0.5 } };
    });
    output.transitionsApplied = applied;
    emit(
      callbacks,
      "transition",
      applied > 0 ? "done" : "skipped",
      applied > 0
        ? language === "ar"
          ? `أضفت انتقال «${type}» بين ${applied} لقطة.`
          : `Added a real “${type}” transition between ${applied} shot(s).`
        : language === "ar"
          ? "لقطة واحدة فقط — لا مجال لانتقال."
          : "Only one shot, so there is nothing to transition into."
    );
  } else if (transitionStep) {
    emit(callbacks, "transition", "skipped", language === "ar" ? "لم تُطلب انتقالات." : "Transitions not requested.");
  }
  throwIfAborted(signal);

  /* ---------------- motion graphics / shapes / zoom / keyframes ---------------- */
  const timelineSpan = totalTimelineLen();
  const palette = { accent: plan.accentColor, secondary: plan.secondaryColor };
  const dirPrefix = `dir_${Date.now().toString(36)}`;
  const motionStep = plan.steps.find((s) => s.id === "motion");
  const shapesStep = plan.steps.find((s) => s.id === "shapes");
  const zoomStep = plan.steps.find((s) => s.id === "zoom");
  const keyframesStep = plan.steps.find((s) => s.id === "keyframes");

  if (zoomStep?.enabled) {
    emit(
      callbacks,
      "zoom",
      "running",
      language === "ar" ? "أطبّق الزوم بكيم فريم حقيقي…" : "Applying real keyframed zoom…",
      30
    );
    if (workingClips.length > 0) {
      const zoomed = applyZoomToClips(workingClips, plan.zoomDirection, { understanding });
      workingClips = zoomed.clips;
      output.zoomApplied = zoomed.changed;
      emit(
        callbacks,
        "zoom",
        zoomed.changed > 0 ? "done" : "skipped",
        zoomed.changed > 0
          ? language === "ar"
            ? `طبّقت زوم ${plan.zoomDirection === "in" ? "داخل" : plan.zoomDirection === "out" ? "خارج" : "داخل/خارج"} على ${zoomed.changed} لقطة.`
            : `Applied zoom ${plan.zoomDirection === "in" ? "in" : plan.zoomDirection === "out" ? "out" : "in/out"} to ${zoomed.changed} clip(s).`
          : language === "ar"
            ? "لا توجد لقطات كافية لتطبيق الزوم."
            : "No clips long enough to zoom.",
        100
      );
    } else {
      emit(callbacks, "zoom", "skipped", language === "ar" ? "لا توجد لقطات لتطبيق الزوم." : "No clips to zoom.", 100);
    }
  } else if (zoomStep) {
    emit(callbacks, "zoom", "skipped", language === "ar" ? "لم يُطلب زوم." : "Zoom not requested.");
  }
  throwIfAborted(signal);

  if (motionStep?.enabled) {
    emit(callbacks, "motion", "running", language === "ar" ? "أنشئ طبقات موشن جرافيك إجرائية…" : "Building procedural motion-graphic layers…", 30);
    const built =
      timelineSpan > 0
        ? buildMotionOverlays({
            duration: timelineSpan,
            understanding,
            palette,
            style: brief.style,
            text: plan.motionText ?? plan.titleText,
            styleHint: plan.motionStyle,
            presetHints: plan.motionPresetHints,
            prompt: brief.raw,
            topicStoryboard: plan.motionStoryboard,
            language,
            idPrefix: `${dirPrefix}-m`,
          })
        : [];
    if (built.length > 0) {
      workingOverlays = [...workingOverlays, ...built];
      output.motionApplied = built.length;
      emit(
        callbacks,
        "motion",
        "done",
        language === "ar"
          ? `أضفت ${built.length} طبقة موشن جرافيك بألوان المشهد.`
          : `Added ${built.length} motion-graphic layer(s) in the scene palette.`,
        100
      );
    } else {
      emit(
        callbacks,
        "motion",
        "skipped",
        language === "ar"
          ? "لا توجد لقطات/مدة تايم لاين لوضع الموشن جرافيك."
          : "No timeline length to place motion graphics on.",
        100
      );
    }
  } else if (motionStep) {
    emit(callbacks, "motion", "skipped", language === "ar" ? "لم يُطلب موشن جرافيك." : "Motion graphics not requested.");
  }
  throwIfAborted(signal);

  if (shapesStep?.enabled) {
    emit(
      callbacks,
      "shapes",
      "running",
      language === "ar" ? "أرسم أشكالًا هندسية وخطوطًا على ذروات الحركة…" : "Drawing geometric shapes and lines on motion peaks…",
      30
    );
    const built =
      timelineSpan > 0
        ? buildShapeOverlays({
            duration: timelineSpan,
            understanding,
            palette,
            wantShapes: brief.wantShapes,
            wantLines: brief.wantLines,
            idPrefix: `${dirPrefix}-s`,
          })
        : [];
    if (built.length > 0) {
      workingOverlays = [...workingOverlays, ...built];
      output.shapesApplied = built.length;
      emit(
        callbacks,
        "shapes",
        "done",
        language === "ar"
          ? `أضفت ${built.length} شكلًا/خطًا هندسيًا.`
          : `Added ${built.length} geometric shape/line overlay(s).`,
        100
      );
    } else {
      emit(
        callbacks,
        "shapes",
        "skipped",
        language === "ar"
          ? "لا توجد لقطات/مدة تايم لاين لوضع الأشكال."
          : "No timeline length to place shapes on.",
        100
      );
    }
  } else if (shapesStep) {
    emit(callbacks, "shapes", "skipped", language === "ar" ? "لم تُطلب أشكال أو خطوط." : "Shapes and lines not requested.");
  }
  throwIfAborted(signal);

  if (keyframesStep?.enabled) {
    emit(callbacks, "keyframes", "running", language === "ar" ? "أضيف كيم فريم للقطات والطبقات…" : "Adding keyframes to clips and layers…", 30);
    const clipsResult = animateClipsWithKeyframes(workingClips);
    workingClips = clipsResult.clips;
    const overlaysResult = animateOverlaysWithKeyframes(workingOverlays, true);
    workingOverlays = overlaysResult.overlays;
    const touched = clipsResult.changed + overlaysResult.changed;
    emit(
      callbacks,
      "keyframes",
      touched > 0 ? "done" : "skipped",
      touched > 0
        ? language === "ar"
          ? `أضفت كيم فريم إلى ${touched} لقطة/طبقة (وسأضيفه للفلتر إن وُجد).`
          : `Keyframed ${touched} clip/layer item(s) (and the filter when present).`
        : language === "ar"
          ? "لا توجد عناصر كافية لتحريكها بالكيم فريم."
          : "Nothing long enough to keyframe.",
      100
    );
  } else if (keyframesStep) {
    emit(callbacks, "keyframes", "skipped", language === "ar" ? "لم تُطلب كيم فريم." : "Keyframes not requested.");
  }
  throwIfAborted(signal);

  /* ---------------- colour filter ---------------- */
  const filterStep = plan.steps.find((s) => s.id === "filter");
  if (filterStep?.enabled && plan.filterType) {
    const span = timelineSpan;
    if (span > 0) {
      const filterId = `agent_filter_${Date.now().toString(36)}`;
      const filter: FilterItem = {
        id: filterId,
        type: plan.filterType,
        start: 0,
        end: span,
        intensity: 1,
      };
      if (plan.colorAdjustments?.brightness !== undefined) filter.brightness = plan.colorAdjustments.brightness;
      if (plan.colorAdjustments?.contrast !== undefined) filter.contrast = plan.colorAdjustments.contrast;
      if (plan.colorAdjustments?.saturation !== undefined) filter.saturation = plan.colorAdjustments.saturation;
      if (brief.wantKeyframes) filter.keyframes = buildFilterKeyframes(filterId, 0, span);
      output.filters = [filter];
      output.filtersApplied = 1;
      emit(
        callbacks,
        "filter",
        "done",
        language === "ar" ? `طبّقت فلتر «${plan.filterType}».` : `Applied the “${plan.filterType}” filter.`,
        100
      );
    } else {
      emit(callbacks, "filter", "skipped", language === "ar" ? "لا لقطات لتلوينها." : "No clips to grade.");
    }
  } else if (filterStep) {
    emit(callbacks, "filter", "skipped", language === "ar" ? "لم يُطلب فلتر." : "No filter requested.");
  }
  throwIfAborted(signal);

  /* ---------------- on-screen title ---------------- */
  const titleStep = plan.steps.find((s) => s.id === "title");
  const titleAsMotion = output.motionApplied > 0 && Boolean(plan.titleText?.trim());
  if (titleStep?.enabled) {
    if (titleAsMotion) {
      emit(
        callbacks,
        "title",
        "done",
        language === "ar"
          ? "عرضت العنوان كموشن جرافيك متحرك بدلًا من نص ثابت مكرر."
          : "Your title is rendered as animated motion-graphic typography instead of a duplicate static title.",
        100
      );
    } else if (!plan.titleText) {
      emit(
        callbacks,
        "title",
        "skipped",
        language === "ar"
          ? "لم أجد النص المطلوب — ضعه بين علامتي تنصيص."
          : "No literal text found — put it in quotes."
      );
    } else {
      const template = captionTemplate(plan);
      const span = totalTimelineLen();
      const end = Math.max(1.2, Math.min(3, span > 0 ? span : 3));
      const title: Caption = {
        id: `agent_title_${Date.now().toString(36)}`,
        start: 0,
        end,
        text: plan.titleText,
        editable: true,
        font: template.typography.fontFamily,
        size: Math.round(template.typography.fontSize * 1.25),
        color: template.fill.color,
        bg: template.background?.enabled ? template.background.color : "rgba(0,0,0,0)",
        animation: template.entrance.animation as Caption["animation"],
        yPercent: 42,
        xPercent: 50,
        strokeColor: template.stroke?.enabled ? template.stroke.color : undefined,
        strokeWidth: template.stroke?.enabled ? template.stroke.width : 0,
        shadowColor: template.shadow?.enabled ? template.shadow.color : undefined,
        shadowBlur: template.shadow?.enabled ? template.shadow.blur : 0,
        letterSpacing: template.typography.letterSpacing,
        textTransform: template.typography.textTransform,
        templateId: template.id,
      };
      workingCaptions = [title, ...workingCaptions].sort((a, b) => a.start - b.start);
      output.titlesCreated = 1;
      emit(
        callbacks,
        "title",
        "done",
        language === "ar" ? "أضفت العنوان على أول ثانيتين." : "Added the title over the first two seconds.",
        100
      );
    }
  } else if (titleStep) {
    emit(callbacks, "title", "skipped", language === "ar" ? "لم يُطلب عنوان." : "No title requested.");
  }
  throwIfAborted(signal);

  /* ---------------- music ---------------- */
  const musicStep = plan.steps.find((s) => s.id === "music");
  const track = musicStep?.enabled ? findMusicTrack(plan) : undefined;
  if (track) {
    const music = musicStart(track, output, plan);
    if (music) {
      output.music = music;
      const totalLen = workingClips.reduce((acc, clip) => acc + clipTimelineLen(clip), 0);
      if (track.duration && track.duration + 0.1 < totalLen) {
        warnings.push(
          language === "ar"
            ? `الموسيقى المرفقة مدتها ${track.duration.toFixed(0)} ثانية فقط بينما المونتاج ${totalLen.toFixed(0)} ثانية، لذلك ستنتهي قبل آخر لقطة.`
            : `The bundled track is ${track.duration.toFixed(0)}s while the cut is ${totalLen.toFixed(0)}s, so it ends before the last shot.`
        );
      }
      if (track.duration && track.duration > totalLen + 0.5) {
        warnings.push(
          language === "ar"
            ? `الموسيقى أطول من المونتاج؛ قصصتها عند ${totalLen.toFixed(0)} ثانية.`
            : `The track is longer than the cut; it is trimmed to ${totalLen.toFixed(0)}s.`
        );
      }
      emit(callbacks, "music", "running", language === "ar" ? "أضيف الموسيقى…" : "Adding music…", 50);
      emit(
        callbacks,
        "music",
        "done",
        language === "ar" ? `موسيقى «${track.title}».` : `Music: “${track.titleEn}”.`,
        100
      );
    }
  } else if (musicStep) {
    emit(callbacks, "music", "skipped", language === "ar" ? "لم تُطلب موسيقى." : "Music not requested.");
  }
  throwIfAborted(signal);

  /* ---------------- captions ---------------- */
  const captionsStep = plan.steps.find((s) => s.id === "captions");
  let captionStyle: Partial<import("@/context/MediaContext").CaptionStyle> | undefined;
  if (captionsStep?.enabled) {
    const template = captionTemplate(plan);
    captionStyle = {
      font: template.typography.fontFamily,
      size: template.typography.fontSize,
      color: template.fill.color,
      bg: template.background?.enabled ? template.background.color : "rgba(0,0,0,0)",
      position: template.layout.position ?? "bottom",
      language,
      animation: template.entrance.animation as import("@/context/MediaContext").CaptionStyle["animation"],
      strokeColor: template.stroke?.enabled ? template.stroke.color : undefined,
      strokeWidth: template.stroke?.enabled ? template.stroke.width : 0,
      shadowColor: template.shadow?.enabled ? template.shadow.color : undefined,
      shadowBlur: template.shadow?.enabled ? template.shadow.blur : 0,
      letterSpacing: template.typography.letterSpacing,
      lineHeight: template.typography.lineHeight,
      textTransform: template.typography.textTransform,
      bgRadius: template.background?.radius,
      bgPadding: template.background?.padding,
      badgeIcon: template.badgeIcon,
      badgePosition: template.badgePosition,
    };

    if (deps?.transcribe) {
      const maxSources = Math.max(1, deps.maxCaptionSources ?? 4);
      const maxSeconds = Math.max(10, deps.maxCaptionSecondsPerSource ?? 90);
      const sources = usedMediaIds(workingClips).slice(0, maxSources);
      let done = 0;
      for (const mediaId of sources) {
        throwIfAborted(signal);
        const item = media.find((m) => m.id === mediaId);
        if (!item?.file) continue;
        const span = clipSourceSpan(workingClips, mediaId);
        if (!span) continue;
        emit(
          callbacks,
          "captions",
          "running",
          language === "ar" ? "أفرّغ الكلام…" : "Transcribing speech…",
          (done / Math.max(1, sources.length)) * 100
        );
        try {
          const range = captionRange(span, maxSeconds);
          const segments = await deps.transcribe(item.file, {
            language,
            startTime: range.start,
            endTime: range.end,
            ...(signal ? { signal } : {}),
            onProgress: (progress) => {
              emit(
                callbacks,
                "captions",
                "running",
                progress.message,
                Math.min(99, ((done + progress.progress / 100) / Math.max(1, sources.length)) * 100)
              );
            },
          });
          if (segments.length > 0) {
            output.sourcesTranscribed++;
            const built = buildCaptions(workingClips, mediaId, segments, template, language);
            workingCaptions = [...workingCaptions, ...built];
          }
        } catch (error) {
          if ((error as Error)?.name === "AbortError") throw error;
          warnings.push(
            language === "ar"
              ? "تعذر تفريغ أحد المصادر؛ لم أضع كابشنًا له بدلَ تخمين الكلام."
              : "One source could not be transcribed, so it got no captions rather than guessed text."
          );
        }
        done++;
      }

      workingCaptions = workingCaptions.sort((a, b) => a.start - b.start);
      output.captionsCreated = workingCaptions.length;
      emit(
        callbacks,
        "captions",
        "done",
        workingCaptions.length > 0
          ? language === "ar"
            ? `أنشأت ${workingCaptions.length} كابشنًا.`
            : `Created ${workingCaptions.length} caption(s).`
          : language === "ar"
            ? "لم يُعثر على كلام واضح."
            : "No clear speech found.",
        100
      );
    } else {
      emit(callbacks, "captions", "skipped", language === "ar" ? "محرك التفريغ غير متاح." : "Transcription engine unavailable.");
    }
  } else if (captionsStep) {
    emit(callbacks, "captions", "skipped", language === "ar" ? "لم تُطلب كابشن." : "Captions not requested.");
  }
  throwIfAborted(signal);

  /* ---------------- finish ---------------- */
  emit(callbacks, "finish", "running", language === "ar" ? "أطبّق اللمسات الأخيرة…" : "Applying the final touches…", 50);
  output.clips = workingClips;
  output.captions = workingCaptions;
  output.overlays = workingOverlays;
  output.audioTracks = workingAudio;
  output.captionStyle = captionStyle;
  if (plan.aspect !== "keep") output.aspect = plan.aspect as AgentAspect;
  if (brief.wantKeyframes) {
    output.keyframesApplied = countKeyframedItems(workingClips, workingOverlays, output.filters ?? []);
  }
  output.messages = summarizeMessages(brief, output, plan, track, output.captionsCreated, titleAsMotion);
  emit(callbacks, "finish", "done", language === "ar" ? "جاهز." : "Ready.", 100);

  if (output.openExport) {
    emit(callbacks, "export", "pending", language === "ar" ? "سأفتح التصدير بعد التطبيق." : "Export opens after applying.");
  }

  return { output, plan };
}

/**
 * Map a source transcript time into the final cut. Exposed for the caption
 * panel and tests; mirrors the mapping used while building captions.
 */
export function locateTranscriptMoment(clips: Clip[], mediaId: string, seconds: number) {
  return mapSourceRangeToTimeline(clips, mediaId, seconds, seconds + 0.01);
}
