import { describe, it, expect } from "vitest";
import {
  NEUTRAL_CAPTION_ANIMATION,
  applyCaptionAnimationToCanvas,
  captionAnimationFilterCss,
  captionAnimationPreviewStyle,
  computeCaptionAnimation,
  getCaptionAnimationDuration,
} from "@/lib/captionAnimation";
import {
  applyCaptionTextTransform,
  getCaptionBadgeGlyph,
  isRtlCaptionLanguage,
} from "@/lib/captionVisuals";
import {
  cleanArabicSpacing,
  deduplicateAdjacentWords,
  formatArabicPunctuation,
  processRawSegments,
  processWordTimestamps,
  splitLongSegment,
} from "@/lib/captionTextProcessor";
import {
  CAPTION_QUALITY_PROFILES,
  captionQualityCacheTag,
  resolveCaptionProfile,
} from "@/lib/localTranscribe/modelProfiles";
import { computeWordState } from "@/lib/textTemplatesLibrary";

const mockCtx = () => {
  const calls: string[] = [];
  const ctx = new Proxy(
    {},
    {
      get(_t, prop) {
        return (..._args: unknown[]) => {
          calls.push(String(prop));
        };
      },
    }
  ) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
};

describe("caption entrance animation (shared preview/export evaluator)", () => {
  it("is pure and timeline-driven: same local time gives identical state", () => {
    const a = computeCaptionAnimation("pop", 0.1);
    const b = computeCaptionAnimation("pop", 0.1);
    expect(a).toEqual(b);
    expect(a.opacity).toBeGreaterThanOrEqual(0);
    expect(a.opacity).toBeLessThanOrEqual(1);
    expect(a.scaleX).toBeGreaterThan(0);
  });

  it("settles to the neutral state at and after the animation duration", () => {
    for (const animation of ["fade", "pop", "slide-up", "glitch", "zoom-fade", "blur-in", "elastic-drop", "swing-in", "reveal-left", "reveal-right", "heartbeat", "neon-flicker", "3d-flip", "wave-bounce", "curtain-reveal", "shatter-pop", "rotate-in", "bounce", "scale-up", "slide-down"] as const) {
      const duration = getCaptionAnimationDuration(animation);
      expect(duration).toBeGreaterThan(0);
      expect(computeCaptionAnimation(animation, duration).active).toBe(false);
      expect(computeCaptionAnimation(animation, duration + 5)).toEqual(NEUTRAL_CAPTION_ANIMATION);
    }
  });

  it("maps typewriter to a plain fade without transforms", () => {
    const s = computeCaptionAnimation("typewriter", 0.1);
    expect(s.translateX).toBe(0);
    expect(s.translateY).toBe(0);
    expect(s.scaleX).toBe(1);
    expect(s.rotation).toBe(0);
    expect(s.opacity).toBeLessThanOrEqual(1);
  });

  it("returns neutral for none/undefined and clamps opacity", () => {
    expect(computeCaptionAnimation("none", 0.1)).toEqual(NEUTRAL_CAPTION_ANIMATION);
    expect(computeCaptionAnimation(undefined, 0.1)).toEqual(NEUTRAL_CAPTION_ANIMATION);
    for (let t = 0; t <= 1; t += 0.05) {
      const s = computeCaptionAnimation("pop", t);
      expect(s.opacity).toBeGreaterThanOrEqual(0);
      expect(s.opacity).toBeLessThanOrEqual(1);
    }
  });

  it("builds CSS filter strings only for active channels", () => {
    expect(captionAnimationFilterCss({ ...NEUTRAL_CAPTION_ANIMATION })).toBeUndefined();
    expect(captionAnimationFilterCss({ ...NEUTRAL_CAPTION_ANIMATION, blurPx: 4, hueRotate: 30 })).toBe(
      "blur(4px) hue-rotate(30deg)"
    );
    expect(
      captionAnimationFilterCss({
        ...NEUTRAL_CAPTION_ANIMATION,
        dropShadowColor: "#00ffff",
        dropShadowBlurPx: 12,
      })
    ).toBe("drop-shadow(0 0 12px #00ffff)");
  });

  it("maps the state to matching preview CSS and canvas commands", () => {
    const state = computeCaptionAnimation("pop", 0.1);
    const style = captionAnimationPreviewStyle(state);
    expect(style.transform).toContain(`translate(${state.translateX}px, ${state.translateY}px)`);
    expect(style.transform).toContain(`scale(${state.scaleX}, ${state.scaleY})`);

    const { ctx, calls } = mockCtx();
    applyCaptionAnimationToCanvas(ctx, state, 2, 100);
    expect(calls).toContain("scale");
    expect(state.scaleX).not.toBe(1);
  });

  it("applies clip inset for reveal animations in both preview and canvas", () => {
    const state = computeCaptionAnimation("reveal-left", 0.1);
    expect(state.clipInset).not.toBeNull();
    expect(state.clipInset!.right).toBeGreaterThan(0);
    const style = captionAnimationPreviewStyle(state);
    expect(String(style.clipPath)).toMatch(/^inset\(/);
    const { ctx, calls } = mockCtx();
    applyCaptionAnimationToCanvas(ctx, state, 1, 50);
    expect(calls).toContain("translate");

    const rotated = computeCaptionAnimation("rotate-in", 0.1);
    expect(Math.abs(rotated.rotation)).toBeGreaterThan(0);
    const r = mockCtx();
    applyCaptionAnimationToCanvas(r.ctx, rotated, 1, 100);
    expect(r.calls).toContain("rotate");
  });
});

describe("caption visuals shared by preview and export", () => {
  it("detects RTL caption languages", () => {
    expect(isRtlCaptionLanguage("ar")).toBe(true);
    expect(isRtlCaptionLanguage("arabic")).toBe(true);
    expect(isRtlCaptionLanguage("fa")).toBe(true);
    expect(isRtlCaptionLanguage("en")).toBe(false);
    expect(isRtlCaptionLanguage(undefined)).toBe(false);
  });

  it("applies text transforms consistently", () => {
    expect(applyCaptionTextTransform("hello world", "uppercase")).toBe("HELLO WORLD");
    expect(applyCaptionTextTransform("HELLO WORLD", "lowercase")).toBe("hello world");
    expect(applyCaptionTextTransform("hello world", "capitalize")).toBe("Hello World");
    expect(applyCaptionTextTransform("مرحبا", "uppercase")).toBe("مرحبا");
    expect(applyCaptionTextTransform("keep", undefined)).toBe("keep");
  });

  it("resolves badge glyphs with colours instead of raw icon names", () => {
    expect(getCaptionBadgeGlyph("youtube")).toEqual({ glyph: "▶", color: "#ff4d4d" });
    expect(getCaptionBadgeGlyph("fire")?.glyph).toBe("🔥");
    expect(getCaptionBadgeGlyph("not-a-badge")).toBeNull();
    expect(getCaptionBadgeGlyph(undefined)).toBeNull();
  });
});

describe("word-timing caption processor", () => {
  const words = (entries: Array<[string, number, number]>) =>
    entries.map(([word, start, end]) => ({ word, start, end }));

  it("groups at sentence punctuation and preserves per-word timings", () => {
    const result = processWordTimestamps(
      words([
        ["مرحبا", 0, 0.4],
        ["بالعالم.", 0.45, 0.9],
        ["كيف", 1.0, 1.3],
        ["حالك؟", 1.35, 1.8],
      ])
    );
    expect(result).toHaveLength(2);
    expect(result[0].text).toContain("مرحبا");
    expect(result[0].words?.map((w) => w.word)).toEqual(["مرحبا", "بالعالم."]);
    expect(result[1].text).toContain("حالك؟");
    expect(result[0].end).toBeLessThanOrEqual(result[1].start + 0.001);
  });

  it("breaks on long pauses and silence gaps", () => {
    const gap = [{ start: 1.1, end: 1.8, mid: 1.45, duration: 0.7 }];
    const result = processWordTimestamps(
      words([
        ["one", 0, 0.5],
        ["two", 0.6, 1.0],
        ["three", 1.9, 2.4],
        ["four", 2.5, 2.9],
      ]),
      gap,
      0
    );
    expect(result.length).toBeGreaterThanOrEqual(2);
    const allWords = result.flatMap((r) => r.words || []);
    expect(allWords.map((w) => w.word)).toEqual(["one", "two", "three", "four"]);
  });

  it("caps very long runs of speech into readable lines", () => {
    const run = Array.from({ length: 18 }, (_, i) => [
      `word${i}`,
      i * 0.3,
      i * 0.3 + 0.25,
    ]) as Array<[string, number, number]>;
    const result = processWordTimestamps(words(run));
    expect(result.length).toBeGreaterThanOrEqual(2);
    for (const r of result) {
      expect((r.words || []).length).toBeLessThanOrEqual(9);
      expect(r.end).toBeGreaterThan(r.start);
    }
  });

  it("shifts timings onto the timeline offset", () => {
    const result = processWordTimestamps(words([["hello", 0, 0.4], ["world", 0.5, 0.9]]), [], 10);
    expect(result[0].start).toBeCloseTo(10, 2);
    expect(result[0].words?.[0].start).toBeCloseTo(10, 2);
    expect(result[0].end).toBeGreaterThan(10.5);
  });

  it("removes stutter duplicates and word timestamp markers", () => {
    const result = processWordTimestamps(
      words([
        ["<|0.00|>", 0, 0.1],
        ["hello", 0.2, 0.5],
        ["hello", 0.55, 0.9],
        ["world", 1.0, 1.4],
      ])
    );
    const allWords = result.flatMap((r) => r.words || []);
    expect(allWords.map((w) => w.word)).toEqual(["hello", "world"]);
  });

  it("normalizes Arabic punctuation without splitting decimals or times", () => {
    expect(formatArabicPunctuation("مرحبا , كيف حالك ?")).toBe("مرحبا، كيف حالك؟");
    expect(formatArabicPunctuation("السعر 3.5 دولار")).toBe("السعر 3.5 دولار");
    expect(formatArabicPunctuation("الوقت 10:30 الآن")).toBe("الوقت 10:30 الآن");
    expect(formatArabicPunctuation("انتظر...")).toBe("انتظر...");
  });

  it("deduplicates adjacent words and cleans spacing", () => {
    expect(cleanArabicSpacing("  hello   world  ")).toBe("hello world");
    expect(deduplicateAdjacentWords("في في هذا الفيديو")).toBe("في هذا الفيديو");
    expect(deduplicateAdjacentWords("this is is fine")).toBe("this is fine");
  });

  it("keeps word timings through splitLongSegment and processRawSegments", () => {
    const long = {
      start: 0,
      end: 6,
      text: "one two three four five six seven eight nine ten eleven twelve",
      words: words(Array.from({ length: 12 }, (_, i) => [`w${i}`, i * 0.5, i * 0.5 + 0.4])),
    };
    const parts = splitLongSegment(long);
    expect(parts.length).toBeGreaterThanOrEqual(2);
    expect(parts[0].words?.length).toBeGreaterThan(0);

    const processed = processRawSegments([
      { start: 0, end: 2, text: "مرحبا بكم في هذا الفيديو", words: words([["مرحبا", 0, 0.4], ["بكم", 0.5, 0.8]]) },
    ]);
    expect(processed.length).toBeGreaterThan(0);
    expect(processed[0].start).toBeGreaterThanOrEqual(0);
    expect(processed[0].text.length).toBeGreaterThan(0);
  });
});

describe("caption transcription quality profiles", () => {
  it("exposes three honest bundled profiles with distinct compute settings", () => {
    expect(CAPTION_QUALITY_PROFILES.map((p) => p.id)).toEqual(["fast", "balanced", "accurate"]);
    const profiles = CAPTION_QUALITY_PROFILES;
    expect(new Set(profiles.map((p) => p.labelAr)).size).toBe(3);
    expect(new Set(profiles.map((p) => p.labelEn)).size).toBe(3);
    expect(resolveCaptionProfile("fast").modelId).toBe("whisper-tiny");
    expect(resolveCaptionProfile("balanced").modelId).toBe("whisper-base");
    expect(resolveCaptionProfile("accurate").modelId).toBe("whisper-base");
    expect(resolveCaptionProfile("accurate").numBeams).toBeGreaterThan(1);
  });

  it("resolves legacy model names and unknown values without failing", () => {
    expect(resolveCaptionProfile("whisper-tiny").id).toBe("fast");
    expect(resolveCaptionProfile("whisper-base").id).toBe("accurate");
    expect(resolveCaptionProfile(undefined).id).toBe("balanced");
    expect(resolveCaptionProfile("unknown-model").id).toBe("balanced");
  });

  it("keeps cache fingerprints distinct across profiles", () => {
    const tags = ["fast", "balanced", "accurate"].map((id) => captionQualityCacheTag(id));
    expect(new Set(tags).size).toBe(3);
    expect(captionQualityCacheTag("accurate")).toContain("b4");
    expect(captionQualityCacheTag("fast")).toContain("whisper-tiny");
  });
});

describe("computeWordState with real word timings", () => {
  it("drives active-only mode from the supplied timings instead of a fixed stagger", () => {
    const config = {
      enabled: true,
      animation: "pop" as const,
      stagger: 0.12,
      duration: 0.25,
      reveal: "active-only" as const,
      emphasisMode: "none" as const,
    };
    const timings = [
      { start: 0, end: 0.3 },
      { start: 0.4, end: 0.7 },
      { start: 1.5, end: 2.0 },
    ];
    const allWords = ["one", "two", "three"];
    const stateAt = (t: number) =>
      [0, 1, 2].map((i) => computeWordState(i, 3, t, 2, config, allWords[i], allWords, timings));

    expect(stateAt(0.1).map((s) => s.isVisible)).toEqual([true, false, false]);
    expect(stateAt(0.8).map((s) => s.isVisible)).toEqual([false, true, false]);
    expect(stateAt(1.7).map((s) => s.isVisible)).toEqual([false, false, true]);
    expect(stateAt(1.7)[2].isActive).toBe(true);
  });

  it("falls back to stagger timing when word timings are absent or mismatched", () => {
    const config = {
      enabled: true,
      animation: "pop" as const,
      stagger: 0.2,
      duration: 0.2,
      reveal: "progressive" as const,
      emphasisMode: "none" as const,
    };
    const mismatched = computeWordState(1, 3, 0.5, 2, config, "two", ["one", "two", "three"], [
      { start: 0, end: 0.1 },
    ]);
    expect(mismatched.isVisible).toBe(true);
    const early = computeWordState(2, 3, 0.1, 2, config, "three", ["one", "two", "three"]);
    expect(early.isVisible).toBe(false);
    expect(early.opacity).toBeLessThan(0.2);
  });
});
