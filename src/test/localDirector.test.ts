import { describe, expect, it } from "vitest";
import type { Clip, MediaItem } from "@/context/MediaContext";
import { parseBrief } from "@/services/agent/brief";
import { chooseMusicTrackId, planAgent, summarizeMedia } from "@/services/agent/plan";
import {
  buildCaptions,
  chunkTranscript,
  insertBrollCutaways,
  mapSourceRangeToTimeline,
  removeSilentRanges,
} from "@/services/agent/timelineOps";
import { TEXT_TEMPLATES, applyTemplateToCaption } from "@/lib/textTemplatesLibrary";
import { SMART_TEMPLATES } from "@/lib/smartTemplates";
import { BUILTIN_TRACKS } from "@/lib/builtinMusic";
import { clipTimelineLen } from "@/core/media/timeline";

const file = (name: string) => new File(["x"], name, { type: "video/mp4" });

function mediaItem(
  id: string,
  name: string,
  type: "video" | "image",
  duration = 10,
  width = 1920,
  height = 1080
): MediaItem {
  return {
    id,
    name,
    type,
    url: `blob:${id}`,
    size: 1,
    duration,
    width,
    height,
    file: file(name),
  };
}

function clip(id: string, mediaId: string, inPoint: number, outPoint: number): Clip {
  return { id, mediaId, in: inPoint, out: outPoint, speed: 1 };
}

describe("agent brief parsing", () => {
  it("understands a full Arabic reel request", () => {
    const brief = parseBrief("سوي لي فيديو ريلز سينمائي 30 ثانية مع كابشن وموسيقى");
    expect(brief.language).toBe("ar");
    expect(brief.wantMontage).toBe(true);
    expect(brief.wantCaptions).toBe(true);
    expect(brief.wantMusic).toBe(true);
    expect(brief.wantBroll).toBe(true);
    expect(brief.aspect).toBe("9_16");
    expect(brief.style).toBe("cinematic");
    expect(brief.targetDuration).toBe(30);
  });

  it("honours negations instead of applying everything", () => {
    const brief = parseBrief("مونتاج حماسي بدون كابشن وبدون موسيقى");
    expect(brief.wantMontage).toBe(true);
    expect(brief.wantCaptions).toBe(false);
    expect(brief.wantMusic).toBe(false);
    expect(brief.negations.length).toBeGreaterThanOrEqual(2);
  });

  it("parses durations, aspects and English briefs", () => {
    expect(parseBrief("دقيقة ونص سفر").targetDuration).toBe(90);
    expect(parseBrief("دقيقتين طبخ").targetDuration).toBe(120);
    expect(parseBrief("make a vertical 20s gaming montage").aspect).toBe("9_16");
    expect(parseBrief("make a vertical 20s gaming montage").style).toBe("gaming");
    expect(parseBrief("make a vertical 20s gaming montage").targetDuration).toBe(20);
  });

  it("does not treat a model number as a duration", () => {
    expect(parseBrief("حلل بالفيديو galaxy s24").targetDuration).toBeUndefined();
  });

  it("maps moods to bundled track ids that really exist", () => {
    const brief = parseBrief("فيديو هادي مع موسيقى");
    expect(chooseMusicTrackId(brief)).toBe("original-midnight-lofi");
  });
});

describe("agent planning", () => {
  const library = [
    mediaItem("a", "beach sunset clip.mp4", "video", 8),
    mediaItem("b", "city night b-roll.mp4", "video", 12),
    mediaItem("c", "food closeup.jpg", "image", 5),
  ];

  it("summarizes the library without inventing numbers", () => {
    const summary = summarizeMedia(library);
    expect(summary.mediaCount).toBe(3);
    expect(summary.videoCount).toBe(2);
    expect(summary.imageCount).toBe(1);
    expect(summary.totalVideoSec).toBe(20);
    expect(summary.longestVideoSec).toBe(12);
  });

  it("builds an executable plan with honest disabled steps", () => {
    const plan = planAgent(library, "فيديو سينمائي 20 ثانية");
    expect(plan.targetDuration).toBe(20);
    expect(plan.steps.find((s) => s.id === "montage")?.enabled).toBe(true);
    expect(plan.steps.find((s) => s.id === "silence")?.enabled).toBe(false);
    expect(plan.steps.find((s) => s.id === "export")?.enabled).toBe(false);
    expect(plan.captionTemplateId.length).toBeGreaterThan(0);
    expect(plan.brollMediaIds.length).toBeGreaterThan(0);
  });

  it("warns instead of pretending when there is no media", () => {
    const plan = planAgent([], "سوي مونتاج سينمائي");
    expect(plan.steps.find((s) => s.id === "montage")?.enabled).toBe(false);
    expect(plan.warnings.length).toBeGreaterThan(0);
  });

  it("resolves every style to a template that actually exists", () => {
    const prompts = [
      "فيديو رياضي حماسي",
      "فيديو طبخ",
      "فيديو سفر",
      "فيديو ريترو",
      "فيديو فخم",
      "فيديو ألعاب",
      "فيديو بودكاست",
      "فيديو منتج إعلاني",
      "فيديو شرح تعليمي",
      "فيديو فلوق يوميات",
      "فيديو ريلز سريع",
      "فيديو عادي",
    ];
    const ids = new Set(SMART_TEMPLATES.map((t) => t.id));
    for (const prompt of prompts) {
      expect(ids.has(planAgent(library, prompt).templateId)).toBe(true);
    }
    expect(planAgent(library, "فيديو رياضي حماسي").templateId).toBe("sport");
    expect(planAgent(library, "فيديو سفر").templateId).toBe("travel");
  });

  it("only references bundled music and real caption templates", () => {
    const captionIds = new Set(TEXT_TEMPLATES.map((t) => t.id));
    const trackIds = new Set(BUILTIN_TRACKS.map((t) => t.id));
    for (const prompt of ["فيديو سينمائي", "فيديو هادي", "ريلز حماسي", "فيديو ريترو", "فيديو بودكاست"]) {
      const plan = planAgent(library, prompt);
      expect(captionIds.has(plan.captionTemplateId)).toBe(true);
      if (plan.musicTrackId) expect(trackIds.has(plan.musicTrackId)).toBe(true);
    }
  });

  it("does not add transitions, filters or titles that were never requested", () => {
    const plan = planAgent(library, "سوي مونتاج سينمائي 20 ثانية");
    expect(plan.steps.find((s) => s.id === "transition")?.enabled).toBe(false);
    expect(plan.steps.find((s) => s.id === "filter")?.enabled).toBe(false);
    expect(plan.steps.find((s) => s.id === "title")?.enabled).toBe(false);
    expect(plan.steps.find((s) => s.id === "speed")?.enabled).toBe(false);
  });

  it("understands filters, transitions, titles and speed requests", () => {
    const brief = parseBrief(
      "ريلز سينمائي مع فلتر ابيض واسود وانتقالات ديسولف وعنوان: رحلتي الي الجبال"
    );
    expect(brief.wantColorGrade).toBe(true);
    expect(brief.filterIntent).toBe("mono");
    expect(brief.wantTransition).toBe(true);
    expect(brief.transitionType).toBe("dissolve");
    expect(brief.wantTitle).toBe(true);
    expect(brief.titleText).toBe("رحلتي الي الجبال");

    expect(parseBrief("سوي سلو موشن للقطات").speedMode).toBe("slow");
    expect(parseBrief("سوي سلو موشن للقطات").speedTargetScope).toBe("all");
    expect(parseBrief("سرّع المقاطع").speedMode).toBe("fast");
    expect(parseBrief("speed ramp on the cut").speedMode).toBe("ramp");
    expect(parseBrief("فلتر دافي على الفيديو").filterIntent).toBe("warm");
  });

  it("plans real steps for every parsed request and reports denoise honestly", () => {
    const plan = planAgent(
      library,
      "ريلز سينمائي مع فلتر ابيض واسود وانتقالات ديسولف وسلو موشن على كل اللقطات وعنوان: رحلتي"
    );
    expect(plan.steps.find((s) => s.id === "filter")?.enabled).toBe(true);
    expect(plan.filterType).toBe("grayscale");
    expect(plan.steps.find((s) => s.id === "transition")?.enabled).toBe(true);
    expect(plan.transitionType).toBe("dissolve");
    expect(plan.steps.find((s) => s.id === "speed")?.enabled).toBe(true);
    expect(plan.speedMode).toBe("slow");
    expect(plan.steps.find((s) => s.id === "title")?.enabled).toBe(true);
    expect(plan.titleText).toBe("رحلتي");

    const denoise = planAgent(library, "نظف الصوت من الضوضاء");
    expect(denoise.steps.find((s) => s.id === "filter")?.enabled).toBe(false);
    expect(denoise.warnings.some((w) => /de-nois|تنقية/.test(w))).toBe(true);
  });
});

describe("agent timeline surgery", () => {
  it("keeps each montage slot length when inserting b-roll", () => {
    const clips = [clip("c1", "a", 0, 2), clip("c2", "b", 1, 3), clip("c3", "a", 4, 6)];
    const before = clips.map((c) => clipTimelineLen(c));
    const pool = [mediaItem("x", "extra aerial.mp4", "video", 10), mediaItem("y", "extra photo.jpg", "image", 5)];
    const result = insertBrollCutaways(clips, pool, { startAt: 0, every: 1 });
    expect(result.inserted).toBe(3);
    expect(result.clips.map((c) => clipTimelineLen(c))).toEqual(before);
    expect(result.usedMediaIds.length).toBe(3);
  });

  it("never fabricates b-roll from an empty library", () => {
    const result = insertBrollCutaways([clip("c1", "a", 0, 2)], []);
    expect(result.inserted).toBe(0);
    expect(result.clips.length).toBe(1);
  });

  it("removes detected silence and reports the removed ranges", () => {
    const clips = [clip("c1", "a", 0, 10)];
    const result = removeSilentRanges(clips, new Map([["a", [{ start: 2, end: 4 }]]]));
    expect(result.clips.length).toBe(2);
    expect(result.clips[0]).toMatchObject({ in: 0, out: 2 });
    expect(result.clips[1]).toMatchObject({ in: 4, out: 10 });
    expect(result.removedRanges).toBe(1);
    expect(result.removals[0]).toMatchObject({ start: 2, end: 4 });
  });

  it("maps source ranges onto the final timeline (skipping cut-out moments)", () => {
    const clips = [clip("c1", "a", 0, 2), clip("c2", "b", 0, 3)];
    expect(mapSourceRangeToTimeline(clips, "a", 0.5, 1.5)).toMatchObject({ start: 0.5, end: 1.5 });
    expect(mapSourceRangeToTimeline(clips, "b", 0, 1)).toMatchObject({ start: 2, end: 3 });
    expect(mapSourceRangeToTimeline(clips, "a", 5, 6)).toBeNull();
  });
});

describe("agent caption building", () => {
  const template = TEXT_TEMPLATES.find((t) => t.id === "anim-karaoke")!;

  it("groups word timings into short animated phrases", () => {
    const chunks = chunkTranscript([
      {
        start: 0,
        end: 3,
        text: "one two three four five",
        words: [
          { word: "one", start: 0, end: 0.4 },
          { word: "two", start: 0.45, end: 0.9 },
          { word: "three", start: 0.95, end: 1.4 },
          { word: "four", start: 1.5, end: 1.9 },
          { word: "five", start: 2, end: 2.4 },
        ],
      },
    ]);
    expect(chunks.length).toBe(2);
    expect(chunks[0].text).toBe("one two three");
    expect(chunks[1].text).toBe("four five");
  });

  it("builds captions on the final timeline with the chosen template", () => {
    const clips = [clip("c1", "a", 0, 10)];
    const captions = buildCaptions(
      clips,
      "a",
      [{ start: 1, end: 2.5, text: "hello local world" }],
      template,
      "en"
    );
    expect(captions.length).toBeGreaterThan(0);
    expect(captions[0].templateId).toBe("anim-karaoke");
    expect(captions[0].start).toBeGreaterThanOrEqual(0.9);
    expect(captions[0].end).toBeLessThanOrEqual(2.6);
  });
});

describe("rebuilt caption templates", () => {
  it("ships every smart caption with valid required fields", () => {
    for (const template of TEXT_TEMPLATES) {
      expect(template.id.length).toBeGreaterThan(2);
      expect(template.name.length).toBeGreaterThan(2);
      expect(template.nameEn.length).toBeGreaterThan(2);
      expect(template.typography.fontFamily.length).toBeGreaterThan(0);
      expect(template.typography.fontSize).toBeGreaterThan(0);
      expect(template.sampleTextAr.length).toBeGreaterThan(0);
      expect(template.sampleTextEn.length).toBeGreaterThan(0);
    }
    const ids = TEXT_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("includes the five requested caption groups with distinct presets", () => {
    const ids = new Set(TEXT_TEMPLATES.map((t) => t.id));
    for (const id of [
      "clean-white",
      "box-yellow",
      "anim-karaoke",
      "stacked-bold",
      "emphasis-big-small",
    ]) {
      expect(ids.has(id)).toBe(true);
    }
    for (const category of ["clean", "boxed", "animated", "stacked", "emphasis"] as const) {
      expect(TEXT_TEMPLATES.filter((t) => t.category === category).length).toBeGreaterThanOrEqual(4);
    }
  });

  it("applies a template to a real caption without fabricating keyframes", () => {
    const template = TEXT_TEMPLATES.find((t) => t.id === "stacked-bold")!;
    const caption = applyTemplateToCaption(
      template,
      { id: "cap1", text: "اختبار الكابشن", start: 1, end: 3 },
      2
    );
    expect(caption).toMatchObject({ start: 1, end: 3, text: "اختبار الكابشن" });
    expect(caption.templateId).toBe("stacked-bold");
    expect(caption.stackWords).toBe(true);
    expect(caption.keyframes).toBeUndefined();
    expect(caption.wordAnimation?.enabled).toBe(true);
  });
});
