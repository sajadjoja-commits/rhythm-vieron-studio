import { describe, expect, it } from "vitest";
import { analyzeCaptionKeywords, normalizeCaptionToken, resetCaptionKeywordCache } from "@/lib/captionKeywords";
import {
  TEXT_TEMPLATES,
  applyTemplateToCaption,
  computeWordState,
  getWordFontScale,
} from "@/lib/textTemplatesLibrary";
import { parseBrief } from "@/services/agent/brief";
import { chooseCaptionTemplateId } from "@/services/agent/plan";
import { isSfxEnabled, playSfx } from "@/lib/soundFx";

describe("smart caption keyword heuristics", () => {
  it("normalizes Arabic diacritics and punctuation", () => {
    resetCaptionKeywordCache();
    expect(normalizeCaptionToken("  السِّرُّ!! ")).toBe("السر");
    expect(normalizeCaptionToken("(عربى)")).toBe("عربي");
  });

  it("flags important Arabic words and ignores stopwords", () => {
    resetCaptionKeywordCache();
    const words = ["هذا", "السر", "الصغير", "سيغير", "حياتك", "للأبد"];
    const flags = analyzeCaptionKeywords(words);
    expect(flags).toHaveLength(words.length);
    expect(flags[0]).toBe(false); // هذا stopword
    expect(flags.some((f, i) => f && i > 0)).toBe(true);
    // Never highlight more than 45% of words (capped at 4)
    expect(flags.filter(Boolean).length).toBeLessThanOrEqual(Math.max(1, Math.ceil(words.length * 0.45)));
  });

  it("flags important English words, ALL-CAPS and numbers", () => {
    resetCaptionKeywordCache();
    const english = analyzeCaptionKeywords(["This", "tiny", "secret", "changes", "your", "life", "forever"]);
    expect(english[0]).toBe(false); // This
    expect(english[4]).toBe(false); // your
    expect(english[2]).toBe(true); // secret
    expect(english[6]).toBe(true); // forever

    const numbers = analyzeCaptionKeywords(["Save", "50%", "today"]);
    expect(numbers[1]).toBe(true);
    expect(analyzeCaptionKeywords(["#vireon", "edit"]).some(Boolean)).toBe(true);
  });

  it("always emphasises at least one content word when a sentence exists", () => {
    resetCaptionKeywordCache();
    expect(analyzeCaptionKeywords(["go", "to", "the", "park"]).some(Boolean)).toBe(true);
    expect(analyzeCaptionKeywords([])).toEqual([]);
  });
});

describe("CapCut-style smart caption templates", () => {
  it("ships word-by-word, smart keyword color and big-keyword templates", () => {
    const byId = new Map(TEXT_TEMPLATES.map((t) => [t.id, t]));
    for (const id of [
      "capcut-word-by-word",
      "capcut-smart-keywords",
      "capcut-keyword-power",
      "capcut-keyword-pop",
    ]) {
      expect(byId.has(id)).toBe(true);
    }
    expect(byId.get("capcut-word-by-word")!.wordAnimation).toMatchObject({
      enabled: true,
      reveal: "active-only",
      syncToDuration: true,
    });
    expect(byId.get("capcut-smart-keywords")!.wordAnimation).toMatchObject({
      emphasisMode: "color",
    });
    const big = byId.get("capcut-keyword-power")!.wordAnimation!;
    expect(big.emphasisMode).toBe("size-color");
    expect(big.keywordScale).toBeGreaterThan(1);
    expect(big.normalScale).toBeLessThan(1);
  });

  it("shows only the active word in active-only word-by-word mode", () => {
    const template = TEXT_TEMPLATES.find((t) => t.id === "capcut-word-by-word")!;
    const config = template.wordAnimation!;
    const words = ["تظهر", "كل", "كلمة", "لوحدها"];
    // 4 words over 4 seconds => 1s per word with syncToDuration.
    const first = computeWordState(0, 4, 0.4, 4, config, words[0], words);
    const second = computeWordState(1, 4, 0.4, 4, config, words[1], words);
    expect(first.isVisible).toBe(true);
    expect(first.isActive).toBe(true);
    expect(second.isVisible).toBe(false);
    expect(second.opacity).toBe(0);

    const firstLater = computeWordState(0, 4, 1.4, 4, config, words[0], words);
    const secondLater = computeWordState(1, 4, 1.4, 4, config, words[1], words);
    expect(firstLater.isVisible).toBe(false);
    expect(secondLater.isVisible).toBe(true);
    expect(secondLater.isActive).toBe(true);
  });

  it("recolors and resizes smart keywords while keeping filler words smaller", () => {
    const template = TEXT_TEMPLATES.find((t) => t.id === "capcut-keyword-power")!;
    const config = template.wordAnimation!;
    const words = ["النجاح", "يحتاج", "صبرا", "وخطة", "واضحة"];
    const flags = analyzeCaptionKeywords(words);
    const keywordIdx = flags.findIndex(Boolean);
    expect(keywordIdx).toBeGreaterThanOrEqual(0);

    const keywordState = computeWordState(keywordIdx, words.length, 5, 6, config, words[keywordIdx], words);
    const fillerIdx = flags.findIndex((f) => !f);
    const fillerState = computeWordState(fillerIdx, words.length, 5, 6, config, words[fillerIdx], words);

    expect(keywordState.isKeyword).toBe(true);
    expect(keywordState.fontScale).toBeCloseTo(1.38, 5);
    expect(keywordState.highlightColor).toBe("#22d3ee");
    expect(fillerState.isKeyword).toBe(false);
    expect(fillerState.fontScale).toBeCloseTo(0.78, 5);
    expect(getWordFontScale(true, config)).toBeCloseTo(1.38, 5);
  });

  it("colors keywords in smart keyword color mode", () => {
    const template = TEXT_TEMPLATES.find((t) => t.id === "capcut-smart-keywords")!;
    const config = template.wordAnimation!;
    const words = ["هذا", "السر", "الصغير", "سيغير", "حياتك", "للأبد"];
    const flags = analyzeCaptionKeywords(words);
    const keywordIdx = flags.findIndex(Boolean);
    const state = computeWordState(keywordIdx, words.length, 5, 6, config, words[keywordIdx], words);
    expect(state.isKeyword).toBe(true);
    expect(state.highlightColor).toBe("#facc15");
    expect(state.fontScale).toBe(1);
  });

  it("carries the new word animation config through applyTemplateToCaption as a copy", () => {
    const template = TEXT_TEMPLATES.find((t) => t.id === "capcut-keyword-power")!;
    const caption = applyTemplateToCaption(
      template,
      { id: "cap-smart", text: "النجاح يحتاج صبرا", start: 0, end: 3 },
      3
    );
    expect(caption.wordAnimation).toMatchObject({
      enabled: true,
      emphasisMode: "size-color",
      keywordScale: 1.38,
      normalScale: 0.78,
    });
    expect(caption.wordAnimation).not.toBe(template.wordAnimation);
  });
});

describe("agent caption style hints", () => {
  it("maps Arabic and English prompts to the matching smart templates", () => {
    const cases: Array<[string, string, string]> = [
      ["سوي كابشن كلمة بكلمة", "words", "capcut-word-by-word"],
      ["أريد كابشن تلوين الكلمات المهمة بشكل ذكي", "keywords", "capcut-smart-keywords"],
      ["اريد كابشن تظهر كلمات مهمة كبيرة والكلمات الأخرى صغيرة", "big-keywords", "capcut-keyword-power"],
      ["make word by word captions", "words", "capcut-word-by-word"],
      ["smart keywords caption style", "keywords", "capcut-smart-keywords"],
      ["make important words big in captions", "big-keywords", "capcut-keyword-power"],
      ["كابشن كاريوكي", "karaoke", "capcut-karaoke"],
    ];
    for (const [prompt, hint, templateId] of cases) {
      const brief = parseBrief(prompt);
      expect(brief.captionStyleHint, prompt).toBe(hint);
      expect(chooseCaptionTemplateId(brief), prompt).toBe(templateId);
    }
  });
});

describe("interface click sounds are disabled", () => {
  it("reports SFX as disabled and playSfx is a silent no-op", () => {
    expect(isSfxEnabled()).toBe(false);
    expect(() => playSfx("click")).not.toThrow();
  });
});
