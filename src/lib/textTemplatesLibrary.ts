import { Caption, CaptionAnimation, Keyframe } from "@/context/MediaContext";
export type { TextTemplate, TextTemplateCategory } from "@/types/textTemplate";
import {
  TextTemplate,
  TextTemplateCategory,
  TextTemplateEasing,
  WordAnimationConfig,
  CharacterAnimationConfig,
} from "@/types/textTemplate";
import { analyzeCaptionKeywords } from "@/lib/captionKeywords";

// UID Generator
const uid = () => `k_${Math.random().toString(36).slice(2, 8)}_${Date.now().toString(36)}`;

// Mathematical Easing Function Evaluator
export function evaluateEasing(easing: TextTemplateEasing = "easeOut", t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  switch (easing) {
    case "linear":
      return clamped;
    case "easeIn":
      return clamped * clamped * clamped;
    case "easeOut": {
      const f = clamped - 1;
      return f * f * f + 1;
    }
    case "easeInOut":
      return clamped < 0.5
        ? 4 * clamped * clamped * clamped
        : (clamped - 1) * (2 * clamped - 2) * (2 * clamped - 2) + 1;
    case "back": {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(clamped - 1, 3) + c1 * Math.pow(clamped - 1, 2);
    }
    case "elastic": {
      if (clamped === 0) return 0;
      if (clamped === 1) return 1;
      const p = 0.3;
      const s = p / 4;
      return Math.pow(2, -10 * clamped) * Math.sin(((clamped - s) * (2 * Math.PI)) / p) + 1;
    }
    case "bounce": {
      const n1 = 7.5625;
      const d1 = 2.75;
      let x = clamped;
      if (x < 1 / d1) {
        return n1 * x * x;
      } else if (x < 2 / d1) {
        x -= 1.5 / d1;
        return n1 * x * x + 0.75;
      } else if (x < 2.5 / d1) {
        x -= 2.25 / d1;
        return n1 * x * x + 0.9375;
      } else {
        x -= 2.625 / d1;
        return n1 * x * x + 0.984375;
      }
    }
    default:
      return clamped;
  }
}

/**
 * Generate standard Keyframes for a Text Template
 * Integrates natively with interpolateKeyframes() in MediaContext!
 */
export function generateKeyframesForTemplate(template: TextTemplate, duration: number): Keyframe[] {
  const keyframes: Keyframe[] = [];
  const total = Math.max(duration, 0.6);
  const entranceDur = Math.min(template.entrance.duration || 0.4, total * 0.4);
  const exitDur = Math.min(template.exit?.duration || 0.3, total * 0.3);
  const exitStart = Math.max(entranceDur + 0.1, total - exitDur);

  const baseScale = template.layout.scale ?? 1;
  const baseRot = template.layout.rotation ?? 0;
  const baseY = template.layout.yPercent ?? (template.layout.position === "top" ? 10 : template.layout.position === "center" ? 50 : 88);
  const baseX = template.layout.xPercent ?? 50;

  // Entrance Keyframes
  const entAnim = template.entrance.animation;
  const entEasing = template.entrance.easing || "easeOut";

  if (entAnim === "pop" || entAnim === "scale-up" || entAnim === "shatter-pop") {
    keyframes.push(
      { id: uid(), time: 0, property: "scale", value: 0.1, easing: entEasing },
      { id: uid(), time: entranceDur * 0.7, property: "scale", value: baseScale * 1.15, easing: "easeOut" },
      { id: uid(), time: entranceDur, property: "scale", value: baseScale, easing: "easeInOut" },
      { id: uid(), time: 0, property: "opacity", value: 0, easing: "easeOut" },
      { id: uid(), time: entranceDur * 0.5, property: "opacity", value: 1, easing: "linear" }
    );
  } else if (entAnim === "slide-up") {
    keyframes.push(
      { id: uid(), time: 0, property: "yPercent", value: Math.min(100, baseY + 12), easing: entEasing },
      { id: uid(), time: entranceDur, property: "yPercent", value: baseY, easing: "easeOut" },
      { id: uid(), time: 0, property: "opacity", value: 0, easing: "easeOut" },
      { id: uid(), time: entranceDur * 0.6, property: "opacity", value: 1, easing: "linear" }
    );
  } else if (entAnim === "slide-down") {
    keyframes.push(
      { id: uid(), time: 0, property: "yPercent", value: Math.max(0, baseY - 12), easing: entEasing },
      { id: uid(), time: entranceDur, property: "yPercent", value: baseY, easing: "easeOut" },
      { id: uid(), time: 0, property: "opacity", value: 0, easing: "easeOut" },
      { id: uid(), time: entranceDur * 0.6, property: "opacity", value: 1, easing: "linear" }
    );
  } else if (entAnim === "elastic-drop" || entAnim === "bounce") {
    keyframes.push(
      { id: uid(), time: 0, property: "yPercent", value: Math.max(0, baseY - 18), easing: "easeIn" },
      { id: uid(), time: entranceDur * 0.55, property: "yPercent", value: baseY + 3, easing: "easeOut" },
      { id: uid(), time: entranceDur * 0.8, property: "yPercent", value: baseY - 1.5, easing: "easeInOut" },
      { id: uid(), time: entranceDur, property: "yPercent", value: baseY, easing: "easeOut" },
      { id: uid(), time: 0, property: "scale", value: baseScale * 0.6, easing: "linear" },
      { id: uid(), time: entranceDur, property: "scale", value: baseScale, easing: "easeOut" },
      { id: uid(), time: 0, property: "opacity", value: 0, easing: "linear" },
      { id: uid(), time: entranceDur * 0.4, property: "opacity", value: 1, easing: "linear" }
    );
  } else if (entAnim === "3d-flip" || entAnim === "rotate-in") {
    keyframes.push(
      { id: uid(), time: 0, property: "rotation", value: baseRot - 25, easing: entEasing },
      { id: uid(), time: entranceDur * 0.75, property: "rotation", value: baseRot + 5, easing: "easeOut" },
      { id: uid(), time: entranceDur, property: "rotation", value: baseRot, easing: "easeInOut" },
      { id: uid(), time: 0, property: "scale", value: baseScale * 0.4, easing: "easeOut" },
      { id: uid(), time: entranceDur, property: "scale", value: baseScale, easing: "easeOut" },
      { id: uid(), time: 0, property: "opacity", value: 0, easing: "linear" },
      { id: uid(), time: entranceDur * 0.5, property: "opacity", value: 1, easing: "linear" }
    );
  } else if (entAnim === "zoom-fade") {
    keyframes.push(
      { id: uid(), time: 0, property: "scale", value: baseScale * 1.6, easing: entEasing },
      { id: uid(), time: entranceDur, property: "scale", value: baseScale, easing: "easeOut" },
      { id: uid(), time: 0, property: "opacity", value: 0, easing: "easeIn" },
      { id: uid(), time: entranceDur * 0.7, property: "opacity", value: 1, easing: "linear" }
    );
  } else {
    // Standard Fade / Clean
    keyframes.push(
      { id: uid(), time: 0, property: "opacity", value: 0, easing: "easeOut" },
      { id: uid(), time: entranceDur, property: "opacity", value: 1, easing: "linear" }
    );
  }

  // Emphasis Keyframes (during the middle duration)
  if (template.emphasis?.enabled) {
    const emphAnim = template.emphasis.animation;
    const midStart = entranceDur + 0.1;
    const midEnd = exitStart - 0.1;
    if (midEnd > midStart) {
      if (emphAnim === "pulse" || emphAnim === "beat") {
        const midPoint = (midStart + midEnd) / 2;
        keyframes.push(
          { id: uid(), time: midStart, property: "scale", value: baseScale, easing: "easeInOut" },
          { id: uid(), time: midPoint, property: "scale", value: baseScale * 1.08, easing: "easeInOut" },
          { id: uid(), time: midEnd, property: "scale", value: baseScale, easing: "easeInOut" }
        );
      } else if (emphAnim === "shake") {
        const step = (midEnd - midStart) / 4;
        keyframes.push(
          { id: uid(), time: midStart + step, property: "rotation", value: baseRot - 2.5, easing: "easeInOut" },
          { id: uid(), time: midStart + step * 2, property: "rotation", value: baseRot + 2.5, easing: "easeInOut" },
          { id: uid(), time: midStart + step * 3, property: "rotation", value: baseRot - 1, easing: "easeInOut" },
          { id: uid(), time: midEnd, property: "rotation", value: baseRot, easing: "easeOut" }
        );
      }
    }
  }

  // Exit Keyframes
  if (template.exit && template.exit.animation !== "none" && exitStart < total) {
    const exitAnim = template.exit.animation;
    const exitEasing = (template.exit.easing as TextTemplateEasing) || "easeIn";

    if (exitAnim === "zoom" || exitAnim === "shrink") {
      keyframes.push(
        { id: uid(), time: exitStart, property: "scale", value: baseScale, easing: exitEasing },
        { id: uid(), time: total, property: "scale", value: exitAnim === "zoom" ? baseScale * 1.3 : baseScale * 0.2, easing: "easeIn" },
        { id: uid(), time: exitStart, property: "opacity", value: 1, easing: "linear" },
        { id: uid(), time: total, property: "opacity", value: 0, easing: "easeIn" }
      );
    } else if (exitAnim === "slide" || exitAnim === "drop") {
      keyframes.push(
        { id: uid(), time: exitStart, property: "yPercent", value: baseY, easing: exitEasing },
        { id: uid(), time: total, property: "yPercent", value: Math.min(100, baseY + 10), easing: "easeIn" },
        { id: uid(), time: exitStart, property: "opacity", value: 1, easing: "linear" },
        { id: uid(), time: total, property: "opacity", value: 0, easing: "easeIn" }
      );
    } else {
      // Fade out
      keyframes.push(
        { id: uid(), time: exitStart, property: "opacity", value: 1, easing: "linear" },
        { id: uid(), time: total, property: "opacity", value: 0, easing: exitEasing }
      );
    }
  }

  return keyframes;
}

/**
 * Relative font-size multiplier for a word under smart keyword sizing modes.
 * Shared by the DOM preview, canvas export and template preview cards.
 */
export function getWordFontScale(isKeyword: boolean, config?: WordAnimationConfig): number {
  if (!config || !config.enabled) return 1;
  const mode = config.emphasisMode || "none";
  if (mode !== "size" && mode !== "size-color") return 1;
  if (isKeyword) return Math.max(0.5, Math.min(2.5, config.keywordScale ?? 1.25));
  return Math.max(0.5, Math.min(2.5, config.normalScale ?? 1));
}

/**
 * Word Animation State Calculator
 * Computes individual word visibility, highlight, scale, and opacity at localTime.
 * Works seamlessly in both React DOM (CaptionOverlay) and Canvas (ExportDialog).
 *
 * Pass the word text (and optionally the full word list) to enable smart local
 * keyword emphasis (`emphasisMode`, `keywordColor`, `keywordScale`, ...).
 */
export function computeWordState(
  wordIndex: number,
  totalWords: number,
  localTime: number,
  totalDuration: number,
  config?: WordAnimationConfig,
  word?: string,
  allWords?: string[],
  wordTimings?: Array<{ start: number; end: number }>
): {
  isVisible: boolean;
  isActive: boolean;
  opacity: number;
  scale: number;
  translateY: number;
  highlightColor?: string;
  highlightBg?: string;
  isKeyword: boolean;
  fontScale: number;
} {
  const emphasisMode = config?.emphasisMode || "none";
  const emphasisEnabled = Boolean(config?.enabled && config && emphasisMode !== "none");

  let isKeyword = false;
  if (emphasisEnabled) {
    const list = allWords && allWords.length > 0 ? allWords : word ? [word] : [];
    if (list.length > 0) {
      const flags = analyzeCaptionKeywords(list);
      if (wordIndex >= 0 && wordIndex < flags.length) {
        isKeyword = flags[wordIndex];
      } else if (word) {
        isKeyword = analyzeCaptionKeywords([word])[0] || false;
      }
    }
  }

  const fontScale = getWordFontScale(isKeyword, config);
  const colorMode = emphasisMode === "color" || emphasisMode === "size-color";
  const keywordColor = emphasisEnabled && isKeyword && colorMode ? config?.keywordColor : undefined;
  const keywordBg = emphasisEnabled && isKeyword && colorMode ? config?.keywordBg : undefined;

  // Prefer real word timestamps when they line up with the word list; they stay
  // accurate for uneven speech instead of assuming an equal stagger.
  const timing =
    wordTimings && wordTimings.length === totalWords && wordIndex >= 0 && wordIndex < wordTimings.length
      ? wordTimings[wordIndex]
      : null;

  if (!config || !config.enabled || totalWords <= 1) {
    const isActive = true;
    const highlightColor = keywordColor || config?.activeColor;
    const highlightBg = keywordBg || config?.activeBg;
    return {
      isVisible: true,
      isActive,
      opacity: 1,
      scale: config?.enabled ? (config.activeScale || 1.1) : 1,
      translateY: 0,
      highlightColor,
      highlightBg,
      isKeyword,
      fontScale,
    };
  }

  const baseStagger = config.stagger || 0.12;
  const stagger = config.syncToDuration
    ? Math.max(0.05, totalDuration / Math.max(1, totalWords))
    : baseStagger;
  const wordDuration = config.duration || 0.25;
  const timingStart = timing ? Math.max(0, timing.start) : 0;
  const timingEnd = timing ? Math.max(timingStart + 0.05, timing.end) : 0;
  const wordStart = timing ? timingStart : wordIndex * stagger;
  const activeOnly = config.reveal === "active-only";

  if (activeOnly) {
    let activeIndex: number;
    if (wordTimings && wordTimings.length === totalWords) {
      activeIndex = 0;
      for (let i = 0; i < totalWords; i++) {
        const t = wordTimings[i];
        if (localTime >= t.start) activeIndex = i;
      }
    } else {
      activeIndex = Math.min(
        totalWords - 1,
        Math.max(0, Math.floor(localTime / Math.max(0.01, stagger)))
      );
    }
    if (wordIndex !== activeIndex) {
      // Only the currently spoken word is visible in word-by-word mode.
      return {
        isVisible: false,
        isActive: false,
        opacity: 0,
        scale: 0.85,
        translateY: 4,
        highlightColor: keywordColor,
        highlightBg: keywordBg,
        isKeyword,
        fontScale,
      };
    }
    const elapsedSinceStart = Math.max(0, localTime - wordStart);
    const entering = elapsedSinceStart < wordDuration;
    let opacity = 1;
    let scale = (config.activeScale || 1.1) * 1;
    let translateY = 0;
    if (entering) {
      const progress = Math.min(1, elapsedSinceStart / wordDuration);
      const eased = evaluateEasing(config.easing || "easeOut", progress);
      opacity = Math.max(0, Math.min(1, eased));
      if (config.animation === "pop" || config.animation === "bounce" || config.animation === "scale") {
        scale = (config.activeScale || 1.1) * (0.6 + eased * 0.4);
      } else if (config.animation === "rise" || config.animation === "slide") {
        translateY = (1 - eased) * 10;
      }
    }
    return {
      isVisible: true,
      isActive: true,
      opacity,
      scale,
      translateY,
      highlightColor: config.activeColor || keywordColor,
      highlightBg: config.activeBg || keywordBg,
      isKeyword,
      fontScale,
    };
  }

  // Has the word entered yet?
  if (localTime < wordStart) {
    return {
      isVisible: false,
      isActive: false,
      opacity: 0,
      scale: 0.8,
      translateY: 6,
      highlightColor: keywordColor,
      highlightBg: keywordBg,
      isKeyword,
      fontScale,
    };
  }

  const elapsedSinceStart = localTime - wordStart;
  const isEntering = elapsedSinceStart < wordDuration;

  // Active window (when the word is currently the spoken/highlighted focus)
  let isCurrentlyActive: boolean;
  if (wordTimings && wordTimings.length === totalWords) {
    const next = wordTimings[wordIndex + 1];
    isCurrentlyActive =
      elapsedSinceStart >= 0 &&
      (wordIndex === totalWords - 1
        ? localTime <= timingEnd + 0.15
        : localTime < Math.max(timingEnd, next?.start ?? timingEnd));
  } else {
    isCurrentlyActive =
      elapsedSinceStart >= 0 &&
      (wordIndex === totalWords - 1 || localTime < (wordIndex + 1) * stagger);
  }

  let opacity = 1;
  let scale = 1;
  let translateY = 0;

  if (isEntering) {
    const progress = Math.min(1, elapsedSinceStart / wordDuration);
    const eased = evaluateEasing(config.easing || "easeOut", progress);
    opacity = Math.max(0, Math.min(1, eased));

    if (config.animation === "pop" || config.animation === "bounce" || config.animation === "scale") {
      scale = 0.5 + eased * 0.5;
    } else if (config.animation === "rise" || config.animation === "slide") {
      translateY = (1 - eased) * 10;
    }
  }

  if (isCurrentlyActive) {
    scale = (config.activeScale || 1.1) * scale;
  }

  return {
    isVisible: true,
    isActive: isCurrentlyActive,
    opacity,
    scale,
    translateY,
    highlightColor: (isCurrentlyActive ? config.activeColor : undefined) || keywordColor,
    highlightBg: (isCurrentlyActive ? config.activeBg : undefined) || keywordBg,
    isKeyword,
    fontScale,
  };
}

/**
 * Character Reveal Calculator (for Typewriter or Wave)
 */
export function computeCharacterReveal(
  text: string,
  localTime: number,
  totalDuration: number,
  config?: CharacterAnimationConfig
): {
  visibleText: string;
  isFinished: boolean;
  progress: number;
} {
  if (!config || !config.enabled) {
    return { visibleText: text, isFinished: true, progress: 1 };
  }

  const stagger = config.stagger || 0.04;
  const totalChars = text.length;
  const duration = Math.min(totalDuration * 0.8, totalChars * stagger);
  const progress = Math.min(1, Math.max(0, localTime / duration));
  const charsToShow = Math.floor(progress * totalChars);

  return {
    visibleText: text.slice(0, Math.max(1, charsToShow)),
    isFinished: charsToShow >= totalChars,
    progress,
  };
}

/**
 * Local Storage Persistence for Custom User Templates
 */
const CUSTOM_TEMPLATES_KEY = "rv_custom_text_templates";

export function loadCustomTemplates(): TextTemplate[] {
  try {
    const raw = localStorage.getItem(CUSTOM_TEMPLATES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn("Failed to load custom text templates:", err);
    return [];
  }
}

export function saveCustomTemplate(template: TextTemplate): void {
  try {
    const existing = loadCustomTemplates().filter((t) => t.id !== template.id);
    const updated = [template, ...existing];
    localStorage.setItem(CUSTOM_TEMPLATES_KEY, JSON.stringify(updated));
  } catch (err) {
    console.warn("Failed to save custom text template:", err);
  }
}

export function deleteCustomTemplate(templateId: string): void {
  try {
    const existing = loadCustomTemplates().filter((t) => t.id !== templateId);
    localStorage.setItem(CUSTOM_TEMPLATES_KEY, JSON.stringify(existing));
  } catch (err) {
    console.warn("Failed to delete custom text template:", err);
  }
}

/**
 * 35+ Production-Grade Curated Text Templates
 * Masterfully crafted across all key creative categories
 */
export const TEXT_TEMPLATES: TextTemplate[] = [
  // ===================== بدون خلفية / No Background =====================
  {
    id: "clean-white",
    name: "أبيض ناعم",
    nameEn: "Soft White",
    category: "clean",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 24,
      fontWeight: 800,
      letterSpacing: 0,
      lineHeight: 1.3,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 84, maxWidth: 86 },
    entrance: { animation: "fade", duration: 0.25, easing: "easeOut" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    sampleTextAr: "نص واضح وهادئ على الفيديو",
    sampleTextEn: "Clear, calm captions on video",
  },
  {
    id: "clean-yellow",
    name: "أصفر بارز",
    nameEn: "Bold Yellow",
    category: "clean",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 26,
      fontWeight: 900,
      letterSpacing: 0.2,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#fde047" },
    stroke: { enabled: true, color: "#000000", width: 2.5 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.9)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 83, maxWidth: 86 },
    entrance: { animation: "pop", duration: 0.28, easing: "back" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    sampleTextAr: "العنوان يلفت النظر فوراً",
    sampleTextEn: "A title that grabs attention",
  },
  {
    id: "clean-cinema",
    name: "سينمائي هادئ",
    nameEn: "Cinema Serif",
    category: "clean",
    version: 1,
    typography: {
      fontFamily: "Amiri",
      fontSize: 25,
      fontWeight: 700,
      letterSpacing: 0,
      lineHeight: 1.35,
      textAlign: "center",
    },
    fill: { color: "#f8fafc" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.92)", blur: 14, offsetX: 0, offsetY: 4 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 86, maxWidth: 84 },
    entrance: { animation: "fade", duration: 0.5, easing: "easeInOut" },
    exit: { animation: "fade", duration: 0.25, easing: "easeIn" },
    sampleTextAr: "حكاية سينمائية تبدأ بهدوء",
    sampleTextEn: "A cinematic story begins quietly",
  },
  {
    id: "clean-tech",
    name: "تقني حديث",
    nameEn: "Modern Tech",
    category: "clean",
    version: 1,
    typography: {
      fontFamily: "IBM Plex Sans Arabic",
      fontSize: 22,
      fontWeight: 600,
      letterSpacing: 0.2,
      lineHeight: 1.3,
      textAlign: "center",
    },
    fill: { color: "#e0f2fe" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(2,6,23,0.92)", blur: 8, offsetX: 0, offsetY: 2 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 84, maxWidth: 86 },
    entrance: { animation: "slide-up", duration: 0.3, easing: "easeOut" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    sampleTextAr: "معلومة تقنية بلمسة حديثة",
    sampleTextEn: "A modern technical takeaway",
  },
  {
    id: "clean-outline",
    name: "حدود قوية",
    nameEn: "Crisp Outline",
    category: "clean",
    version: 1,
    typography: {
      fontFamily: "Changa",
      fontSize: 26,
      fontWeight: 800,
      letterSpacing: 0.2,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#0f172a", width: 3 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.7)", blur: 8, offsetX: 0, offsetY: 3 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 82, maxWidth: 86 },
    entrance: { animation: "zoom-fade", duration: 0.3, easing: "easeOut" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    sampleTextAr: "كلام قوي بحدود واضحة",
    sampleTextEn: "Bold words with crisp outlines",
  },

  // ===================== مع خلفية / With Background =====================
  {
    id: "box-dark",
    name: "صندوق داكن",
    nameEn: "Dark Box",
    category: "boxed",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 23,
      fontWeight: 800,
      letterSpacing: 0,
      lineHeight: 1.3,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.55)", blur: 8, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(2,6,23,0.86)", radius: 12, padding: 10 },
    layout: { position: "bottom", xPercent: 50, yPercent: 84, maxWidth: 84 },
    entrance: { animation: "slide-up", duration: 0.28, easing: "easeOut" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    sampleTextAr: "خلفية داكنة تجعل النص مقروءاً",
    sampleTextEn: "A dark box keeps captions readable",
  },
  {
    id: "box-light",
    name: "بطاقة فاتحة",
    nameEn: "Light Card",
    category: "boxed",
    version: 1,
    typography: {
      fontFamily: "Tajawal",
      fontSize: 23,
      fontWeight: 800,
      letterSpacing: 0,
      lineHeight: 1.3,
      textAlign: "center",
    },
    fill: { color: "#0f172a" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.35)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: true, color: "rgba(255,255,255,0.94)", radius: 14, padding: 10 },
    layout: { position: "bottom", xPercent: 50, yPercent: 84, maxWidth: 84 },
    entrance: { animation: "pop", duration: 0.28, easing: "back" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    sampleTextAr: "بطاقة فاتحة أنيقة وواضحة",
    sampleTextEn: "A clean, bright caption card",
  },
  {
    id: "box-pill",
    name: "شريط دائري",
    nameEn: "Rounded Pill",
    category: "boxed",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 21,
      fontWeight: 800,
      letterSpacing: 0,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.4)", blur: 8, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(0,0,0,0.78)", radius: 999, padding: 12 },
    layout: { position: "bottom", xPercent: 50, yPercent: 86, maxWidth: 86 },
    entrance: { animation: "slide-up", duration: 0.25, easing: "easeOut" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    sampleTextAr: "شريط سفلي دائري للكابشن",
    sampleTextEn: "A rounded caption bar",
  },
  {
    id: "box-yellow",
    name: "تظليل أصفر",
    nameEn: "Yellow Highlight",
    category: "boxed",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 24,
      fontWeight: 900,
      letterSpacing: 0,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#111827" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.55)", blur: 8, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "#fde047", radius: 10, padding: 8 },
    layout: { position: "bottom", xPercent: 50, yPercent: 82, maxWidth: 84 },
    entrance: { animation: "pop", duration: 0.3, easing: "back" },
    emphasis: { enabled: true, animation: "pulse", duration: 0.45 },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    sampleTextAr: "تظليل أصفر يبرز الجملة",
    sampleTextEn: "Yellow highlight makes it pop",
  },
  {
    id: "box-navy",
    name: "هوية زرقاء",
    nameEn: "Navy Identity",
    category: "boxed",
    version: 1,
    typography: {
      fontFamily: "Noto Kufi Arabic",
      fontSize: 22,
      fontWeight: 700,
      letterSpacing: 0,
      lineHeight: 1.3,
      textAlign: "center",
    },
    fill: { color: "#f8fafc" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.4)", blur: 8, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(30,58,138,0.92)", radius: 10, padding: 12 },
    layout: { position: "bottom", xPercent: 50, yPercent: 84, maxWidth: 84 },
    entrance: { animation: "zoom-fade", duration: 0.3, easing: "easeOut" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    sampleTextAr: "هوية زرقاء احترافية",
    sampleTextEn: "Professional blue identity",
  },

  // ===================== متحركة / Animated =====================
  {
    id: "anim-word-by-word",
    name: "كلمة بكلمة",
    nameEn: "Word by Word",
    category: "animated",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 27,
      fontWeight: 900,
      letterSpacing: 0,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#000000", width: 2 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 82, maxWidth: 86 },
    entrance: { animation: "fade", duration: 0.15, easing: "linear" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    wordAnimation: {
      enabled: true,
      animation: "pop",
      stagger: 0.1,
      duration: 0.22,
      activeColor: "#ffffff",
      activeScale: 1.18,
      easing: "back",
      reveal: "active-only",
      syncToDuration: true,
    },
    sampleTextAr: "كل كلمة تظهر لوحدها",
    sampleTextEn: "Every word appears on its own",
  },
  {
    id: "anim-karaoke",
    name: "كاراوكي متوهج",
    nameEn: "Glow Karaoke",
    category: "animated",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 25,
      fontWeight: 800,
      letterSpacing: 0,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#000000", width: 2 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 83, maxWidth: 86 },
    entrance: { animation: "fade", duration: 0.15, easing: "linear" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    wordAnimation: {
      enabled: true,
      animation: "highlight",
      stagger: 0.12,
      duration: 0.22,
      activeColor: "#ffffff",
      activeBg: "rgba(244,63,94,0.95)",
      activeScale: 1.12,
      easing: "easeOut",
      syncToDuration: true,
    },
    sampleTextAr: "الكلمة النشطة تتوهج أثناء الكلام",
    sampleTextEn: "The active word glows as you speak",
  },
  {
    id: "anim-typewriter",
    name: "آلة كاتبة",
    nameEn: "Typewriter",
    category: "animated",
    version: 1,
    typography: {
      fontFamily: "IBM Plex Sans Arabic",
      fontSize: 22,
      fontWeight: 600,
      letterSpacing: 0.3,
      lineHeight: 1.3,
      textAlign: "center",
    },
    fill: { color: "#e2e8f0" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 8, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(2,6,23,0.78)", radius: 8, padding: 10 },
    layout: { position: "bottom", xPercent: 50, yPercent: 84, maxWidth: 86 },
    entrance: { animation: "fade", duration: 0.15, easing: "linear" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    characterAnimation: {
      enabled: true,
      animation: "typewriter",
      stagger: 0.035,
      duration: 0.08,
      easing: "linear",
    },
    sampleTextAr: "النص يظهر حرفاً بعد حرف",
    sampleTextEn: "Text appears letter by letter",
  },
  {
    id: "anim-rise",
    name: "صعود متدرج",
    nameEn: "Staggered Rise",
    category: "animated",
    version: 1,
    typography: {
      fontFamily: "Tajawal",
      fontSize: 25,
      fontWeight: 800,
      letterSpacing: 0,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.9)", blur: 12, offsetX: 0, offsetY: 3 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 82, maxWidth: 86 },
    entrance: { animation: "fade", duration: 0.15, easing: "linear" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    wordAnimation: {
      enabled: true,
      animation: "rise",
      stagger: 0.08,
      duration: 0.24,
      activeColor: "#38bdf8",
      activeScale: 1.08,
      easing: "easeOut",
      syncToDuration: true,
    },
    sampleTextAr: "كلمات تصعد بنعومة وإيقاع",
    sampleTextEn: "Words rise smoothly in rhythm",
  },
  {
    id: "anim-bounce",
    name: "قفزة مرحة",
    nameEn: "Playful Bounce",
    category: "animated",
    version: 1,
    typography: {
      fontFamily: "Changa",
      fontSize: 26,
      fontWeight: 800,
      letterSpacing: 0.2,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#fef08a" },
    stroke: { enabled: true, color: "#000000", width: 2 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 82, maxWidth: 86 },
    entrance: { animation: "pop", duration: 0.25, easing: "back" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    wordAnimation: {
      enabled: true,
      animation: "bounce",
      stagger: 0.09,
      duration: 0.3,
      activeColor: "#ffffff",
      activeScale: 1.16,
      easing: "bounce",
      syncToDuration: true,
    },
    sampleTextAr: "حركة مرحة تجذب الانتباه",
    sampleTextEn: "Playful motion that grabs attention",
  },

  // ===================== كلمات مكدسة / Stacked Words =====================
  {
    id: "stacked-bold",
    name: "مكدسة قوية",
    nameEn: "Stacked Bold",
    category: "stacked",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 27,
      fontWeight: 900,
      letterSpacing: 0.2,
      lineHeight: 1.12,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#000000", width: 2.5 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.88)", blur: 12, offsetX: 0, offsetY: 4 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 78, maxWidth: 80, stackWords: true },
    entrance: { animation: "scale-up", duration: 0.25, easing: "back" },
    emphasis: { enabled: true, animation: "pulse", duration: 0.4 },
    exit: { animation: "fade", duration: 0.2, easing: "easeIn" },
    wordAnimation: {
      enabled: true,
      animation: "pop",
      stagger: 0.14,
      duration: 0.2,
      activeColor: "#fde047",
      activeScale: 1.16,
      easing: "back",
      syncToDuration: true,
    },
    sampleTextAr: "كل كلمة تنزل بسطر",
    sampleTextEn: "Each word lands on its own line",
  },
  {
    id: "stacked-yellow",
    name: "مكدسة صفراء",
    nameEn: "Stacked Yellow",
    category: "stacked",
    version: 1,
    typography: {
      fontFamily: "Changa",
      fontSize: 27,
      fontWeight: 800,
      letterSpacing: 0.2,
      lineHeight: 1.12,
      textAlign: "center",
    },
    fill: { color: "#fde047" },
    stroke: { enabled: true, color: "#000000", width: 2.5 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "center", xPercent: 50, yPercent: 50, maxWidth: 80, stackWords: true },
    entrance: { animation: "pop", duration: 0.25, easing: "back" },
    exit: { animation: "fade", duration: 0.2, easing: "easeIn" },
    wordAnimation: {
      enabled: true,
      animation: "rise",
      stagger: 0.12,
      duration: 0.22,
      activeColor: "#ffffff",
      activeScale: 1.1,
      easing: "easeOut",
      syncToDuration: true,
    },
    sampleTextAr: "كلمات متتابعة بخط عريض",
    sampleTextEn: "Bold words stacked one by one",
  },
  {
    id: "stacked-card",
    name: "بطاقة مكدسة",
    nameEn: "Stacked Card",
    category: "stacked",
    version: 1,
    typography: {
      fontFamily: "Tajawal",
      fontSize: 23,
      fontWeight: 800,
      letterSpacing: 0,
      lineHeight: 1.2,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.5)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: true, color: "rgba(15,23,42,0.84)", radius: 16, padding: 12 },
    layout: { position: "center", xPercent: 50, yPercent: 50, maxWidth: 78, stackWords: true },
    entrance: { animation: "zoom-fade", duration: 0.3, easing: "easeOut" },
    exit: { animation: "shrink", duration: 0.2, easing: "easeIn" },
    wordAnimation: {
      enabled: true,
      animation: "highlight",
      stagger: 0.12,
      duration: 0.2,
      activeColor: "#fde047",
      activeScale: 1.08,
      easing: "easeOut",
      syncToDuration: true,
    },
    sampleTextAr: "بطاقة عمودية للنص المهم",
    sampleTextEn: "A vertical card for key text",
  },
  {
    id: "stacked-minimal",
    name: "مكدسة هادئة",
    nameEn: "Stacked Minimal",
    category: "stacked",
    version: 1,
    typography: {
      fontFamily: "IBM Plex Sans Arabic",
      fontSize: 22,
      fontWeight: 600,
      letterSpacing: 0.2,
      lineHeight: 1.2,
      textAlign: "center",
    },
    fill: { color: "#f8fafc" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 80, maxWidth: 78, stackWords: true },
    entrance: { animation: "fade", duration: 0.25, easing: "easeOut" },
    exit: { animation: "fade", duration: 0.2, easing: "easeIn" },
    wordAnimation: {
      enabled: true,
      animation: "fade",
      stagger: 0.12,
      duration: 0.25,
      easing: "easeOut",
      syncToDuration: true,
    },
    sampleTextAr: "ستايل هادئ بأسطر مرتبة",
    sampleTextEn: "A calm style in tidy lines",
  },

  // ===================== كلمات كبيرة / صغيرة / Large & Small Words =====================
  {
    id: "emphasis-keyword-color",
    name: "تلوين الكلمات المهمة",
    nameEn: "Keyword Color",
    category: "emphasis",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 24,
      fontWeight: 800,
      letterSpacing: 0,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#000000", width: 1.5 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 84, maxWidth: 86 },
    entrance: { animation: "fade", duration: 0.15, easing: "linear" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    wordAnimation: {
      enabled: true,
      animation: "highlight",
      stagger: 0.1,
      duration: 0.2,
      activeColor: "#ffffff",
      activeScale: 1.1,
      easing: "easeOut",
      emphasisMode: "color",
      keywordColor: "#fde047",
      keywordScale: 1,
      syncToDuration: true,
    },
    sampleTextAr: "هذا السر الصغير سيغير حياتك للأبد",
    sampleTextEn: "This tiny secret changes your life forever",
  },
  {
    id: "emphasis-big-small",
    name: "كبيرة وصغيرة",
    nameEn: "Big & Small",
    category: "emphasis",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 23,
      fontWeight: 800,
      letterSpacing: 0,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#000000", width: 1.5 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 83, maxWidth: 86 },
    entrance: { animation: "fade", duration: 0.15, easing: "linear" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    wordAnimation: {
      enabled: true,
      animation: "pop",
      stagger: 0.08,
      duration: 0.2,
      activeColor: "#ffffff",
      activeScale: 1.08,
      easing: "back",
      emphasisMode: "size-color",
      keywordColor: "#22d3ee",
      keywordBg: "rgba(8,47,73,0.85)",
      keywordScale: 1.38,
      normalScale: 0.78,
      syncToDuration: true,
    },
    sampleTextAr: "الكلمات المهمة كبيرة والباقي صغير",
    sampleTextEn: "Key words stay big while others stay small",
  },
  {
    id: "emphasis-spotlight",
    name: "كلمة الأضواء",
    nameEn: "Spotlight Word",
    category: "emphasis",
    version: 1,
    typography: {
      fontFamily: "Tajawal",
      fontSize: 24,
      fontWeight: 900,
      letterSpacing: 0,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#f8fafc" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.9)", blur: 12, offsetX: 0, offsetY: 3 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 82, maxWidth: 86 },
    entrance: { animation: "fade", duration: 0.15, easing: "linear" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    wordAnimation: {
      enabled: true,
      animation: "scale",
      stagger: 0.09,
      duration: 0.22,
      activeColor: "#ffffff",
      activeScale: 1.1,
      easing: "back",
      emphasisMode: "size-color",
      keywordColor: "#22d3ee",
      keywordBg: "rgba(8,47,73,0.88)",
      keywordScale: 1.6,
      normalScale: 0.7,
      syncToDuration: true,
    },
    sampleTextAr: "كلمة واحدة تتصدر المشهد",
    sampleTextEn: "One key word takes the spotlight",
  },
  {
    id: "emphasis-contrast",
    name: "تباين الحجم",
    nameEn: "Size Contrast",
    category: "emphasis",
    version: 1,
    typography: {
      fontFamily: "Changa",
      fontSize: 25,
      fontWeight: 800,
      letterSpacing: 0.2,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#000000", width: 2 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 82, maxWidth: 86 },
    entrance: { animation: "fade", duration: 0.15, easing: "linear" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    wordAnimation: {
      enabled: true,
      animation: "pop",
      stagger: 0.08,
      duration: 0.2,
      activeColor: "#fde047",
      activeScale: 1.12,
      easing: "back",
      emphasisMode: "size",
      keywordScale: 1.45,
      normalScale: 0.8,
      syncToDuration: true,
    },
    sampleTextAr: "تباين واضح بين الكلمات",
    sampleTextEn: "Clear contrast between words",
  },
  {
    id: "emphasis-clean",
    name: "إبراز هادئ",
    nameEn: "Clean Emphasis",
    category: "emphasis",
    version: 1,
    typography: {
      fontFamily: "IBM Plex Sans Arabic",
      fontSize: 22,
      fontWeight: 700,
      letterSpacing: 0.1,
      lineHeight: 1.3,
      textAlign: "center",
    },
    fill: { color: "#f1f5f9" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.8)", blur: 8, offsetX: 0, offsetY: 2 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", xPercent: 50, yPercent: 84, maxWidth: 86 },
    entrance: { animation: "fade", duration: 0.15, easing: "linear" },
    exit: { animation: "fade", duration: 0.15, easing: "easeIn" },
    wordAnimation: {
      enabled: true,
      animation: "fade",
      stagger: 0.08,
      duration: 0.22,
      activeColor: "#38bdf8",
      easing: "easeOut",
      emphasisMode: "size-color",
      keywordColor: "#38bdf8",
      keywordScale: 1.32,
      normalScale: 0.82,
      syncToDuration: true,
    },
    sampleTextAr: "إبراز ذكي للكلمات المفتاحية",
    sampleTextEn: "Smart emphasis on key words",
  },
];

/**
 * Apply a TextTemplate to an existing Caption or create a new Caption with the template.
 */
export function applyTemplateToCaption(
  template: TextTemplate,
  caption: Partial<Caption>,
  duration: number
): Caption {
  // Templates have automatic built-in motion (entrance animation, word animation, character animation)
  // They do not force artificial timeline keyframes onto the caption.
  return {
    ...caption,
    id: caption.id || `cap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    start: caption.start ?? 0,
    end: caption.end ?? (caption.start ? caption.start + duration : duration),
    text: caption.text || template.sampleTextAr,
    // Keep real word timings so template word-animations follow the voice.
    words: caption.words,
    font: template.typography.fontFamily,
    size: template.typography.fontSize,
    color: template.fill.color,
    bg: template.background?.enabled ? template.background.color : "rgba(0,0,0,0)",
    bgRadius: template.background?.radius,
    bgPadding: template.background?.padding,
    strokeColor: template.stroke?.enabled ? template.stroke.color : undefined,
    strokeWidth: template.stroke?.enabled ? template.stroke.width : 0,
    shadowColor: template.shadow?.enabled ? template.shadow.color : undefined,
    shadowBlur: template.shadow?.enabled ? template.shadow.blur : 0,
    shadowOffsetX: template.shadow?.enabled ? template.shadow.offsetX : 0,
    shadowOffsetY: template.shadow?.enabled ? template.shadow.offsetY : 0,
    letterSpacing: template.typography.letterSpacing,
    lineHeight: template.typography.lineHeight,
    textTransform: template.typography.textTransform,
    stackWords: template.layout.stackWords === true,
    animation: (template.entrance?.animation as CaptionAnimation) || "none",
    badgeIcon: template.badgeIcon,
    badgePosition: template.badgePosition,
    presetCategory: template.category,
    templateId: template.id,
    wordAnimation: template.wordAnimation ? { ...template.wordAnimation } : undefined,
    characterAnimation: template.characterAnimation ? { ...template.characterAnimation } : undefined,
    keyframes: undefined,
    yPercent: caption.yPercent ?? template.layout.yPercent,
    xPercent: caption.xPercent ?? template.layout.xPercent,
    scale: caption.scale ?? template.layout.scale,
    rotation: caption.rotation ?? template.layout.rotation,
  };
}
