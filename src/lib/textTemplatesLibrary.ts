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
const UPDATED_TEXT_TEMPLATES: TextTemplate[] = [
  {id: "studio-arabic", name: "عنوان عربي احترافي", nameEn: "Arabic Studio", category: "modern", font: "Cairo", color: "#ffffff", animation: "slide-up"},
  {id: "editorial-serif", name: "عنوان مجلة", nameEn: "Editorial Serif", category: "elegant", font: "Playfair Display", color: "#fde68a", animation: "zoom-fade"},
  {id: "kinetic-arabic", name: "كلمات عربية حركية", nameEn: "Arabic Kinetic", category: "reels", font: "Tajawal", color: "#22d3ee", animation: "pop"},
  {id: "documentary-title", name: "عنوان وثائقي", nameEn: "Documentary Title", category: "cinematic", font: "Amiri", color: "#ffffff", animation: "fade"},
  {id: "bold-sport", name: "رياضة قوية", nameEn: "Bold Sport", category: "sports", font: "Bebas Neue", color: "#facc15", animation: "scale-up"},
  {id: "minimal-report", name: "تقرير بسيط", nameEn: "Minimal Report", category: "news", font: "IBM Plex Sans Arabic", color: "#ffffff", animation: "slide-up"},
  {id: "neon-caption", name: "كلمات نيون", nameEn: "Neon Caption", category: "neon", font: "Changa", color: "#a5f3fc", animation: "pop"},
  {id: "elegant-signature", name: "توقيع أنيق", nameEn: "Elegant Signature", category: "elegant", font: "El Messiri", color: "#fda4af", animation: "fade"},
].map((preset): TextTemplate => ({
  id: preset.id, name: preset.name, nameEn: preset.nameEn, category: preset.category as TextTemplateCategory, version: 2,
  typography: {fontFamily: preset.font, fontSize: 27, fontWeight: 700, textAlign: "center", lineHeight: 1.25},
  fill: {color: preset.color}, stroke: {enabled: true, color: "#0f172a", width: 1},
  shadow: {enabled: true, color: "rgba(0,0,0,0.6)", blur: 8, offsetX: 0, offsetY: 3},
  background: {enabled: true, color: "rgba(15,23,42,0.8)", radius: 12, padding: 10},
  layout: {position: "bottom", xPercent: 50, yPercent: 80, scale: 1, maxWidth: 85},
  entrance: {animation: preset.animation, duration: 0.4, easing: "easeOut"},
  exit: {animation: "fade", duration: 0.25},
  wordAnimation: {enabled: true, animation: "rise", stagger: 0.08, duration: 0.22, syncToDuration: true, activeColor: preset.color, activeScale: 1.1},
  sampleTextAr: preset.name, sampleTextEn: preset.nameEn,
}));

export const TEXT_TEMPLATES: TextTemplate[] = [
  ...UPDATED_TEXT_TEMPLATES,
  // ===================== VIRAL & REELS =====================
  {
    id: "viral-pop",
    name: "فايرل بوب 🔥",
    nameEn: "Viral Pop 🔥",
    category: "viral",
    version: 1,
    typography: {
      fontFamily: "Archivo Black",
      fontSize: 26,
      letterSpacing: 0.5,
      textAlign: "center",
      textTransform: "uppercase",
    },
    fill: { color: "#facc15" },
    stroke: { enabled: true, color: "#000000", width: 2.5 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.9)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: true, color: "rgba(0,0,0,0.85)", radius: 14, padding: 10 },
    layout: { position: "bottom", scale: 1, rotation: 0, yPercent: 82 },
    entrance: { animation: "pop", duration: 0.35, easing: "back" },
    emphasis: { enabled: true, animation: "beat", duration: 0.5 },
    exit: { animation: "zoom", duration: 0.25 },
    wordAnimation: {
      enabled: true,
      animation: "pop",
      stagger: 0.12,
      duration: 0.22,
      activeColor: "#22d3ee",
      activeScale: 1.15,
      easing: "back",
    },
    sampleTextAr: "هذا السر سيغير كل شيء! 🔥",
    sampleTextEn: "THIS SECRET CHANGES EVERYTHING! 🔥",
  },
  {
    id: "word-punch",
    name: "بانش الكلمات 🥊",
    nameEn: "Word Punch 🥊",
    category: "viral",
    version: 1,
    typography: {
      fontFamily: "Bebas Neue",
      fontSize: 28,
      letterSpacing: 1,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#dc2626", width: 2 },
    shadow: { enabled: true, color: "rgba(220,38,38,0.7)", blur: 12, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(15,23,42,0.9)", radius: 12, padding: 8 },
    layout: { position: "center", scale: 1.05, yPercent: 50 },
    entrance: { animation: "scale-up", duration: 0.3, easing: "elastic" },
    emphasis: { enabled: true, animation: "pulse", duration: 0.4 },
    exit: { animation: "fade", duration: 0.2 },
    wordAnimation: {
      enabled: true,
      animation: "bounce",
      stagger: 0.1,
      duration: 0.2,
      activeColor: "#facc15",
      activeBg: "rgba(220,38,38,0.9)",
      activeScale: 1.2,
      easing: "back",
    },
    sampleTextAr: "قوة، سرعة، احتراف 🥊",
    sampleTextEn: "POWER, SPEED, IMPACT 🥊",
  },
  {
    id: "kinetic-beast",
    name: "كينتك بيست ⚡",
    nameEn: "Kinetic Beast ⚡",
    category: "viral",
    version: 1,
    typography: {
      fontFamily: "Syne",
      fontSize: 24,
      letterSpacing: 0.5,
      fontWeight: 800,
    },
    fill: { color: "#06b6d4" },
    stroke: { enabled: true, color: "#000000", width: 2 },
    shadow: { enabled: true, color: "rgba(6,182,212,0.6)", blur: 14, offsetX: 0, offsetY: 0 },
    background: { enabled: true, color: "rgba(0,0,0,0.9)", radius: 16, padding: 10 },
    layout: { position: "bottom", yPercent: 80 },
    entrance: { animation: "slide-up", duration: 0.4, easing: "back" },
    exit: { animation: "slide", duration: 0.25 },
    wordAnimation: {
      enabled: true,
      animation: "rise",
      stagger: 0.09,
      duration: 0.25,
      activeColor: "#f43f5e",
      activeScale: 1.12,
    },
    sampleTextAr: "حركة سريعة ومبهرة ⚡",
    sampleTextEn: "KINETIC ENERGY UNLEASHED ⚡",
  },
  {
    id: "high-hook",
    name: "هوك عالي 🎣",
    nameEn: "High Hook 🎣",
    category: "viral",
    version: 1,
    typography: {
      fontFamily: "Changa",
      fontSize: 25,
      letterSpacing: 0.5,
      fontWeight: 700,
    },
    fill: { color: "#000000" },
    stroke: { enabled: false, color: "#000", width: 0 },
    shadow: { enabled: true, color: "rgba(250,204,21,0.5)", blur: 8, offsetX: 0, offsetY: 3 },
    background: { enabled: true, color: "#facc15", radius: 8, padding: 12 },
    layout: { position: "top", yPercent: 12 },
    entrance: { animation: "pop", duration: 0.3, easing: "bounce" },
    exit: { animation: "fade", duration: 0.2 },
    sampleTextAr: "انتظر حتى النهاية! 😱",
    sampleTextEn: "WAIT TILL THE END! 😱",
  },
  {
    id: "capcut-karaoke",
    name: "كاراوكي كاب كات 🎤",
    nameEn: "CapCut Karaoke 🎤",
    category: "reels",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 24,
      fontWeight: 800,
      textAlign: "center",
    },
    fill: { color: "#94a3b8" },
    stroke: { enabled: true, color: "#000000", width: 1.5 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.8)", blur: 8, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(0,0,0,0.75)", radius: 20, padding: 12 },
    layout: { position: "bottom", yPercent: 82 },
    entrance: { animation: "fade", duration: 0.3 },
    wordAnimation: {
      enabled: true,
      animation: "highlight",
      stagger: 0.15,
      duration: 0.25,
      activeColor: "#38bdf8",
      activeScale: 1.18,
      activeBg: "rgba(56,189,248,0.25)",
      easing: "easeOut",
    },
    sampleTextAr: "الكلمات تضيء كلمة بكلمة تلقائياً 🎤",
    sampleTextEn: "Word by word karaoke highlighting 🎤",
  },
  {
    id: "capcut-word-by-word",
    name: "كلمة بكلمة (كاب كات) 🔤",
    nameEn: "CapCut Word by Word 🔤",
    category: "reels",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 26,
      fontWeight: 800,
      textAlign: "center",
      lineHeight: 1.2,
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#000000", width: 2 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: true, color: "rgba(0,0,0,0.72)", radius: 18, padding: 12 },
    layout: { position: "center", yPercent: 62 },
    entrance: { animation: "fade", duration: 0.2 },
    emphasis: { enabled: true, animation: "beat", duration: 0.45 },
    exit: { animation: "fade", duration: 0.15 },
    wordAnimation: {
      enabled: true,
      animation: "pop",
      stagger: 0.3,
      duration: 0.18,
      activeColor: "#fde047",
      activeBg: "rgba(250,204,21,0.2)",
      activeScale: 1.12,
      easing: "back",
      reveal: "active-only",
      syncToDuration: true,
    },
    sampleTextAr: "تظهر كل كلمة لوحدها بإيقاع حديث 🔤",
    sampleTextEn: "Every single word pops on its own 🔤",
  },
  {
    id: "capcut-smart-keywords",
    name: "تلوين الكلمات المهمة ✨",
    nameEn: "Smart Keyword Color ✨",
    category: "reels",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 24,
      fontWeight: 800,
      textAlign: "center",
      lineHeight: 1.25,
    },
    fill: { color: "#f8fafc" },
    stroke: { enabled: true, color: "#000000", width: 1.5 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.8)", blur: 8, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(2,6,23,0.78)", radius: 18, padding: 12 },
    layout: { position: "bottom", yPercent: 82 },
    entrance: { animation: "fade", duration: 0.25 },
    wordAnimation: {
      enabled: true,
      animation: "highlight",
      stagger: 0.1,
      duration: 0.22,
      activeColor: "#38bdf8",
      activeBg: "rgba(56,189,248,0.2)",
      activeScale: 1.08,
      easing: "easeOut",
      syncToDuration: true,
      emphasisMode: "color",
      keywordColor: "#facc15",
      keywordBg: "rgba(250,204,21,0.16)",
    },
    sampleTextAr: "هذا السر الصغير سيغير حياتك للأبد ✨",
    sampleTextEn: "This tiny secret changes your life forever ✨",
  },
  {
    id: "capcut-keyword-power",
    name: "كلمات مهمة كبيرة 💥",
    nameEn: "Big Keyword Power 💥",
    category: "viral",
    version: 1,
    typography: {
      fontFamily: "Changa",
      fontSize: 24,
      fontWeight: 800,
      textAlign: "center",
      lineHeight: 1.2,
    },
    fill: { color: "#e2e8f0" },
    stroke: { enabled: true, color: "#000000", width: 1.8 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: true, color: "rgba(15,23,42,0.82)", radius: 16, padding: 12 },
    layout: { position: "bottom", yPercent: 80 },
    entrance: { animation: "pop", duration: 0.3, easing: "back" },
    emphasis: { enabled: true, animation: "scale", duration: 0.4 },
    exit: { animation: "zoom", duration: 0.2 },
    wordAnimation: {
      enabled: true,
      animation: "pop",
      stagger: 0.1,
      duration: 0.22,
      activeColor: "#fde047",
      activeScale: 1.04,
      easing: "back",
      syncToDuration: true,
      emphasisMode: "size-color",
      keywordColor: "#22d3ee",
      keywordScale: 1.38,
      normalScale: 0.78,
    },
    sampleTextAr: "النجاح يحتاج صبراً وخطة واضحة 💥",
    sampleTextEn: "Success needs patience and a clear plan 💥",
  },
  {
    id: "capcut-keyword-pop",
    name: "بوب الكلمات المفتاحية 🔥",
    nameEn: "Keyword Pop 🔥",
    category: "viral",
    version: 1,
    typography: {
      fontFamily: "Archivo Black",
      fontSize: 23,
      letterSpacing: 0.4,
      textAlign: "center",
      lineHeight: 1.2,
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#000000", width: 2 },
    shadow: { enabled: true, color: "rgba(239,68,68,0.55)", blur: 12, offsetX: 0, offsetY: 3 },
    background: { enabled: true, color: "rgba(0,0,0,0.82)", radius: 14, padding: 10 },
    layout: { position: "center", yPercent: 55 },
    entrance: { animation: "pop", duration: 0.28, easing: "back" },
    exit: { animation: "fade", duration: 0.18 },
    wordAnimation: {
      enabled: true,
      animation: "bounce",
      stagger: 0.09,
      duration: 0.2,
      activeColor: "#fef08a",
      activeScale: 1.06,
      easing: "back",
      syncToDuration: true,
      emphasisMode: "size-color",
      keywordColor: "#ffffff",
      keywordBg: "rgba(239,68,68,0.9)",
      keywordScale: 1.3,
      normalScale: 0.84,
    },
    sampleTextAr: "عرض خاص لفترة محدودة اليوم فقط 🔥",
    sampleTextEn: "LIMITED OFFER TODAY ONLY 🔥",
  },

  // ===================== MINIMAL & SUBTITLES =====================
  {
    id: "clean-fade",
    name: "تلاشي ناعم ✨",
    nameEn: "Clean Fade ✨",
    category: "minimal",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 18,
      letterSpacing: 0.2,
      fontWeight: 600,
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: false, color: "#000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 6, offsetX: 0, offsetY: 1.5 },
    background: { enabled: true, color: "rgba(0,0,0,0.65)", radius: 10, padding: 8 },
    layout: { position: "bottom", yPercent: 88 },
    entrance: { animation: "fade", duration: 0.35, easing: "easeOut" },
    exit: { animation: "fade", duration: 0.25 },
    sampleTextAr: "بساطة التصميم تعطي الفيديو فخامة",
    sampleTextEn: "Minimal design enhances every frame",
  },
  {
    id: "minimal-lower-third",
    name: "ثلث سفلي هادئ 📋",
    nameEn: "Minimal Lower Third 📋",
    category: "minimal",
    version: 1,
    typography: {
      fontFamily: "Tajawal",
      fontSize: 19,
      letterSpacing: 0.4,
      fontWeight: 600,
    },
    fill: { color: "#f8fafc" },
    stroke: { enabled: false, color: "#000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.6)", blur: 4, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(15,23,42,0.85)", radius: 6, padding: 10 },
    layout: { position: "bottom", yPercent: 85, xPercent: 50 },
    entrance: { animation: "slide-up", duration: 0.35, easing: "easeOut" },
    exit: { animation: "slide", duration: 0.2 },
    sampleTextAr: "تصميم أنيق ومناسب للشروحات والبودكاست",
    sampleTextEn: "Elegant lower third for tutorials & vlogs",
  },
  {
    id: "swiss-clean",
    name: "سويسري نقي 📐",
    nameEn: "Swiss Clean 📐",
    category: "minimal",
    version: 1,
    typography: {
      fontFamily: "Space Grotesk",
      fontSize: 22,
      letterSpacing: 1.2,
      textTransform: "uppercase",
      fontWeight: 700,
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#000000", width: 1 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.5)", blur: 4, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "#000000", radius: 4, padding: 8 },
    layout: { position: "center", yPercent: 50 },
    entrance: { animation: "fade", duration: 0.25 },
    exit: { animation: "fade", duration: 0.2 },
    sampleTextAr: "دقة وهندسة الطباعة الحديثة",
    sampleTextEn: "PRECISION & MODERN TYPOGRAPHY",
  },
  {
    id: "typewriter-code",
    name: "آلة كاتبة تقنية 💻",
    nameEn: "Tech Typewriter 💻",
    category: "minimal",
    version: 1,
    typography: {
      fontFamily: "JetBrains Mono",
      fontSize: 18,
      letterSpacing: 0.8,
    },
    fill: { color: "#22c55e" },
    stroke: { enabled: false, color: "#000", width: 0 },
    shadow: { enabled: true, color: "rgba(34,197,94,0.5)", blur: 8, offsetX: 0, offsetY: 0 },
    background: { enabled: true, color: "rgba(0,0,0,0.9)", radius: 8, padding: 8 },
    layout: { position: "bottom", yPercent: 86 },
    entrance: { animation: "typewriter", duration: 0.4 },
    characterAnimation: {
      enabled: true,
      animation: "typewriter",
      stagger: 0.045,
      duration: 0.8,
    },
    sampleTextAr: "> جارٍ تنفيذ الأمر بنجاح...",
    sampleTextEn: "> npm run build: production ready.",
  },

  // ===================== CINEMATIC =====================
  {
    id: "cinematic-title",
    name: "عنوان سينمائي فاخر 🎬",
    nameEn: "Cinematic Title 🎬",
    category: "cinematic",
    version: 1,
    typography: {
      fontFamily: "Playfair Display",
      fontSize: 26,
      letterSpacing: 2,
      textTransform: "uppercase",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: false, color: "#000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.9)", blur: 16, offsetX: 0, offsetY: 4 },
    background: { enabled: false, color: "transparent", radius: 0, padding: 0 },
    layout: { position: "center", yPercent: 50 },
    entrance: { animation: "zoom-fade", duration: 0.8, easing: "easeOut" },
    exit: { animation: "fade", duration: 0.5 },
    sampleTextAr: "البداية السينمائية الملحمية",
    sampleTextEn: "THE CINEMATIC MASTERPIECE",
  },
  {
    id: "golden-luxury",
    name: "ذهب ملكي 👑",
    nameEn: "Royal Gold 👑",
    category: "cinematic",
    version: 1,
    typography: {
      fontFamily: "Cinzel",
      fontSize: 25,
      letterSpacing: 2.5,
      textTransform: "uppercase",
    },
    fill: { color: "#fef08a" },
    stroke: { enabled: true, color: "#854d0e", width: 1.5 },
    shadow: { enabled: true, color: "rgba(234,179,8,0.7)", blur: 18, offsetX: 0, offsetY: 3 },
    background: { enabled: true, color: "rgba(0,0,0,0.85)", radius: 12, padding: 12 },
    layout: { position: "center", yPercent: 50 },
    entrance: { animation: "3d-flip", duration: 0.6, easing: "back" },
    exit: { animation: "zoom", duration: 0.4 },
    sampleTextAr: "فخامة وأناقة ملكية 👑",
    sampleTextEn: "TIMELESS LUXURY & ELEGANCE 👑",
  },
  {
    id: "blur-reveal",
    name: "تمويه ضبابي سينمائي 🌫️",
    nameEn: "Cinematic Blur Reveal 🌫️",
    category: "cinematic",
    version: 1,
    typography: {
      fontFamily: "Outfit",
      fontSize: 24,
      letterSpacing: 1,
      fontWeight: 600,
    },
    fill: { color: "#f8fafc" },
    stroke: { enabled: false, color: "#000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.8)", blur: 12, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(30,41,59,0.7)", radius: 16, padding: 10 },
    layout: { position: "bottom", yPercent: 82 },
    entrance: { animation: "blur-in", duration: 0.5, easing: "easeOut" },
    exit: { animation: "fade", duration: 0.3 },
    sampleTextAr: "ظهور سلس مع ضبابية بصرية راقية",
    sampleTextEn: "Smooth atmospheric blur entrance",
  },

  // ===================== MUSIC & RHYTHM =====================
  {
    id: "beat-bounce",
    name: "نبض الإيقاع 🎵",
    nameEn: "Beat Bounce 🎵",
    category: "music",
    version: 1,
    typography: {
      fontFamily: "Changa",
      fontSize: 26,
      letterSpacing: 0.5,
      fontWeight: 700,
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#a855f7", width: 2 },
    shadow: { enabled: true, color: "rgba(168,85,247,0.7)", blur: 14, offsetX: 0, offsetY: 0 },
    background: { enabled: true, color: "rgba(15,23,42,0.9)", radius: 18, padding: 10 },
    layout: { position: "bottom", yPercent: 80 },
    entrance: { animation: "bounce", duration: 0.4, easing: "elastic" },
    emphasis: { enabled: true, animation: "beat", duration: 0.35 },
    wordAnimation: {
      enabled: true,
      animation: "bounce",
      stagger: 0.12,
      duration: 0.25,
      activeColor: "#ec4899",
      activeScale: 1.25,
      easing: "bounce",
    },
    sampleTextAr: "تناغم الكلمات مع النغمات الموسيقية 🎵",
    sampleTextEn: "Rhythmic synchronization with beats 🎵",
  },
  {
    id: "neon-pulse",
    name: "نبض نيون كهربائي ⚡",
    nameEn: "Cyber Neon Pulse ⚡",
    category: "neon",
    version: 1,
    typography: {
      fontFamily: "Space Grotesk",
      fontSize: 25,
      letterSpacing: 1,
      fontWeight: 700,
    },
    fill: { color: "#22d3ee" },
    stroke: { enabled: true, color: "#0891b2", width: 1.5 },
    shadow: { enabled: true, color: "rgba(34,211,238,0.9)", blur: 16, offsetX: 0, offsetY: 0 },
    background: { enabled: true, color: "rgba(15,23,42,0.95)", radius: 14, padding: 10 },
    layout: { position: "center", yPercent: 50 },
    entrance: { animation: "neon-flicker", duration: 0.45 },
    emphasis: { enabled: true, animation: "pulse", duration: 0.4 },
    exit: { animation: "fade", duration: 0.2 },
    sampleTextAr: "توهج نيون مستقبلي ساطع ⚡",
    sampleTextEn: "FUTURISTIC NEON GLOW ⚡",
  },
  {
    id: "bass-drop",
    name: "انفجار الباس 🔊",
    nameEn: "Bass Drop Impact 🔊",
    category: "music",
    version: 1,
    typography: {
      fontFamily: "Archivo Black",
      fontSize: 27,
      letterSpacing: 0.5,
    },
    fill: { color: "#ef4444" },
    stroke: { enabled: true, color: "#ffffff", width: 2 },
    shadow: { enabled: true, color: "rgba(239,68,68,0.8)", blur: 16, offsetX: 0, offsetY: 4 },
    background: { enabled: true, color: "rgba(0,0,0,0.9)", radius: 10, padding: 10 },
    layout: { position: "center", yPercent: 50 },
    entrance: { animation: "shatter-pop", duration: 0.4, easing: "back" },
    emphasis: { enabled: true, animation: "shake", duration: 0.3 },
    sampleTextAr: "ضربة قوية وانفجار إيقاعي 🔊",
    sampleTextEn: "BASS DROP EXPLOSION 🔊",
  },

  // ===================== GAMING & MEME =====================
  {
    id: "gaming-impact",
    name: "ضربة ألعاب حماسية 🎮",
    nameEn: "Gaming Impact 🎮",
    category: "gaming",
    version: 1,
    typography: {
      fontFamily: "Archivo Black",
      fontSize: 26,
      letterSpacing: 0.8,
    },
    fill: { color: "#fde047" },
    stroke: { enabled: true, color: "#dc2626", width: 3 },
    shadow: { enabled: true, color: "rgba(220,38,38,0.8)", blur: 14, offsetX: 0, offsetY: 4 },
    background: { enabled: true, color: "rgba(0,0,0,0.9)", radius: 12, padding: 10 },
    layout: { position: "bottom", yPercent: 78, rotation: -2 },
    entrance: { animation: "swing-in", duration: 0.4, easing: "back" },
    emphasis: { enabled: true, animation: "shake", duration: 0.3 },
    wordAnimation: {
      enabled: true,
      animation: "scale",
      stagger: 0.1,
      duration: 0.2,
      activeColor: "#ef4444",
      activeScale: 1.25,
    },
    sampleTextAr: "لقطة أسطورية وانتصار ساحق! 🎮",
    sampleTextEn: "LEGENDARY PLAY & VICTORY! 🎮",
  },
  {
    id: "comic-pop",
    name: "كوميك بوب 💥",
    nameEn: "Comic Pop 💥",
    category: "meme",
    version: 1,
    typography: {
      fontFamily: "Fredoka",
      fontSize: 25,
      fontWeight: 700,
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#000000", width: 3 },
    shadow: { enabled: true, color: "#000000", blur: 0, offsetX: 4, offsetY: 4 },
    background: { enabled: true, color: "#ec4899", radius: 16, padding: 12 },
    layout: { position: "center", yPercent: 48, rotation: 3 },
    entrance: { animation: "pop", duration: 0.3, easing: "bounce" },
    sampleTextAr: "وااااو! غير معقول 💥",
    sampleTextEn: "BOOM! UNBELIEVABLE 💥",
  },
  {
    id: "rgb-glitch",
    name: "جليتش مصفوفة 👾",
    nameEn: "Matrix RGB Glitch 👾",
    category: "glitch",
    version: 1,
    typography: {
      fontFamily: "Fira Code",
      fontSize: 22,
      letterSpacing: 1,
    },
    fill: { color: "#22d3ee" },
    stroke: { enabled: true, color: "#ec4899", width: 1.5 },
    shadow: { enabled: true, color: "rgba(34,211,238,0.8)", blur: 12, offsetX: -2, offsetY: 2 },
    background: { enabled: true, color: "rgba(0,0,0,0.9)", radius: 8, padding: 8 },
    layout: { position: "bottom", yPercent: 82 },
    entrance: { animation: "glitch", duration: 0.4 },
    sampleTextAr: "خطأ في النظام البرمجي 👾",
    sampleTextEn: "SYSTEM CORRUPTED_ERROR 👾",
  },

  // ===================== PODCAST & TALKING =====================
  {
    id: "podcast-clean",
    name: "بودكاست راقي 🎙️",
    nameEn: "Clean Podcast 🎙️",
    category: "podcast",
    version: 1,
    typography: {
      fontFamily: "Alexandria",
      fontSize: 20,
      letterSpacing: 0.3,
      fontWeight: 600,
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: false, color: "#000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.7)", blur: 6, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(30,41,59,0.9)", radius: 24, padding: 10 },
    layout: { position: "bottom", yPercent: 84 },
    entrance: { animation: "slide-up", duration: 0.35, easing: "easeOut" },
    badgeIcon: "mic",
    sampleTextAr: "حوار هادف، فكرة عميقة، ومحادثة ملهمة 🎙️",
    sampleTextEn: "Inspiring dialogues and deep thoughts 🎙️",
  },
  {
    id: "host-quote",
    name: "اقتباس المتحدث 💬",
    nameEn: "Speaker Quote 💬",
    category: "podcast",
    version: 1,
    typography: {
      fontFamily: "Tajawal",
      fontSize: 20,
      fontWeight: 600,
      textAlign: "center",
    },
    fill: { color: "#f8fafc" },
    stroke: { enabled: false, color: "#000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.8)", blur: 8, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(15,23,42,0.88)", radius: 14, padding: 12 },
    layout: { position: "bottom", yPercent: 80 },
    entrance: { animation: "fade", duration: 0.3 },
    badgeIcon: "quote",
    sampleTextAr: "«النجاح لا يأتي بالصدفة بل بالإصرار المستمر»",
    sampleTextEn: "“Success is not accidental, but intentional”",
  },

  // ===================== NEWS & SPORTS =====================
  {
    id: "breaking-news-bar",
    name: "شريط خبر عاجل 🔴",
    nameEn: "Breaking News Bar 🔴",
    category: "news",
    version: 1,
    typography: {
      fontFamily: "Almarai",
      fontSize: 20,
      letterSpacing: 0.4,
      fontWeight: 700,
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#ffffff", width: 0.5 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.9)", blur: 6, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(185,28,28,0.95)", radius: 4, padding: 10 },
    layout: { position: "bottom", yPercent: 90 },
    entrance: { animation: "reveal-left", duration: 0.4, easing: "easeOut" },
    badgeIcon: "news",
    sampleTextAr: "عاجل | تفاصيل هامة ومتابعة مستمرة للأحداث",
    sampleTextEn: "BREAKING | Live updates and developing story",
  },
  {
    id: "sports-score-bar",
    name: "شريط رياضي حماسي ⚽",
    nameEn: "Sports Impact Bar ⚽",
    category: "sports",
    version: 1,
    typography: {
      fontFamily: "Bebas Neue",
      fontSize: 24,
      letterSpacing: 1,
    },
    fill: { color: "#facc15" },
    stroke: { enabled: true, color: "#000000", width: 1.5 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.8)", blur: 8, offsetX: 0, offsetY: 3 },
    background: { enabled: true, color: "rgba(22,101,52,0.95)", radius: 8, padding: 10 },
    layout: { position: "top", yPercent: 12 },
    entrance: { animation: "slide-down", duration: 0.35, easing: "bounce" },
    badgeIcon: "award",
    sampleTextAr: "هدف الحسم في الدقيقة الأخيرة! ⚽",
    sampleTextEn: "MATCH POINT & CHAMPIONSHIP GOAL! ⚽",
  },

  // ===================== 3D & ELEGANT =====================
  {
    id: "3d-flip-card",
    name: "بطاقة 3D 🌀",
    nameEn: "3D Flip Card 🌀",
    category: "3d",
    version: 1,
    typography: {
      fontFamily: "Syne",
      fontSize: 23,
      fontWeight: 700,
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#3b82f6", width: 1.5 },
    shadow: { enabled: true, color: "rgba(59,130,246,0.6)", blur: 14, offsetX: 0, offsetY: 4 },
    background: { enabled: true, color: "rgba(15,23,42,0.95)", radius: 18, padding: 12 },
    layout: { position: "center", yPercent: 50 },
    entrance: { animation: "3d-flip", duration: 0.55, easing: "back" },
    exit: { animation: "zoom", duration: 0.3 },
    sampleTextAr: "انعطاف ثلاثي الأبعاد جذاب 🌀",
    sampleTextEn: "DYNAMIC 3D PERSPECTIVE FLIP 🌀",
  },
  {
    id: "elastic-bubble",
    name: "فقاعة مطاطية 🎈",
    nameEn: "Elastic Bubble 🎈",
    category: "social",
    version: 1,
    typography: {
      fontFamily: "Marhey",
      fontSize: 24,
      fontWeight: 700,
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: false, color: "#000", width: 0 },
    shadow: { enabled: true, color: "rgba(249,115,22,0.6)", blur: 12, offsetX: 0, offsetY: 4 },
    background: { enabled: true, color: "rgba(249,115,22,0.95)", radius: 24, padding: 12 },
    layout: { position: "center", yPercent: 50 },
    entrance: { animation: "elastic-drop", duration: 0.6, easing: "elastic" },
    exit: { animation: "shrink", duration: 0.25 },
    sampleTextAr: "مرح وحيوي يقفز في الشاشة 🎈",
    sampleTextEn: "BOUNCY PLAYFUL BUBBLE 🎈",
  },
  {
    id: "retro-vhs-80s",
    name: "ريترو شريط في إتش إس 📼",
    nameEn: "Retro VHS 80s 📼",
    category: "retro",
    version: 1,
    typography: {
      fontFamily: "JetBrains Mono",
      fontSize: 20,
      letterSpacing: 1,
    },
    fill: { color: "#22d3ee" },
    stroke: { enabled: true, color: "#f43f5e", width: 1.5 },
    shadow: { enabled: true, color: "rgba(244,63,94,0.8)", blur: 10, offsetX: 2, offsetY: 2 },
    background: { enabled: true, color: "rgba(0,0,0,0.85)", radius: 4, padding: 8 },
    layout: { position: "top", yPercent: 12 },
    entrance: { animation: "glitch", duration: 0.4 },
    badgeIcon: "radio",
    sampleTextAr: "REC ● 00:24:19 PLAY 📼",
    sampleTextEn: "REC ● 00:24:19 PLAY 📼",
  },
  {
    id: "social-location-badge",
    name: "شعار الموقع 📍",
    nameEn: "Location Badge 📍",
    category: "social",
    version: 1,
    typography: {
      fontFamily: "Tajawal",
      fontSize: 18,
      fontWeight: 600,
    },
    fill: { color: "#e0f2fe" },
    stroke: { enabled: false, color: "#000", width: 0 },
    shadow: { enabled: true, color: "rgba(56,189,248,0.4)", blur: 8, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(15,23,42,0.9)", radius: 24, padding: 8 },
    layout: { position: "top", yPercent: 10 },
    entrance: { animation: "pop", duration: 0.35, easing: "bounce" },
    badgeIcon: "location",
    sampleTextAr: "دبي، الإمارات العربية المتحدة 🇦🇪",
    sampleTextEn: "Dubai, United Arab Emirates 🇦🇪",
  },
  {
    id: "instagram-creator",
    name: "معرّف انستغرام 📸",
    nameEn: "Instagram Creator 📸",
    category: "social",
    version: 1,
    typography: {
      fontFamily: "Outfit",
      fontSize: 19,
      fontWeight: 600,
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: false, color: "#000", width: 0 },
    shadow: { enabled: true, color: "rgba(236,72,153,0.5)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: true, color: "rgba(236,72,153,0.95)", radius: 18, padding: 8 },
    layout: { position: "bottom", yPercent: 82 },
    entrance: { animation: "slide-up", duration: 0.35, easing: "back" },
    badgeIcon: "instagram",
    sampleTextAr: "@creator_official 📸",
    sampleTextEn: "@creator_official 📸",
  },

  // ===================== CAPCUT-STYLE SMART CAPTIONS =====================
  {
    id: "capcut-word-stack",
    name: "ستاك الكلمات 🧱",
    nameEn: "Word Stack 🧱",
    category: "reels",
    version: 1,
    typography: {
      fontFamily: "Archivo Black",
      fontSize: 25,
      fontWeight: 900,
      letterSpacing: 0.3,
      lineHeight: 1.15,
      textAlign: "center",
      textTransform: "uppercase",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#000000", width: 3 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 12, offsetX: 0, offsetY: 4 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", yPercent: 78, maxWidth: 82 },
    entrance: { animation: "scale-up", duration: 0.25, easing: "back" },
    emphasis: { enabled: true, animation: "pulse", duration: 0.4 },
    exit: { animation: "fade", duration: 0.2 },
    wordAnimation: {
      enabled: true,
      animation: "highlight",
      stagger: 0.14,
      duration: 0.2,
      activeColor: "#fde047",
      activeBg: "rgba(0,0,0,0.85)",
      activeScale: 1.22,
      easing: "back",
    },
    sampleTextAr: "كل كلمة تنزل لحالها 🧱",
    sampleTextEn: "EVERY WORD STACKS ON BEAT 🧱",
  },
  {
    id: "capcut-neon-glow",
    name: "نيون متوهج 💜",
    nameEn: "Neon Glow 💜",
    category: "neon",
    version: 1,
    typography: {
      fontFamily: "Outfit",
      fontSize: 26,
      fontWeight: 800,
      letterSpacing: 0.8,
      textAlign: "center",
      textTransform: "uppercase",
    },
    fill: { color: "#e0f2fe" },
    stroke: { enabled: true, color: "#22d3ee", width: 2 },
    shadow: { enabled: true, color: "rgba(34,211,238,0.85)", blur: 18, offsetX: 0, offsetY: 0 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "center", yPercent: 50 },
    entrance: { animation: "neon-flicker", duration: 0.5, easing: "easeOut" },
    emphasis: { enabled: true, animation: "pulse", duration: 0.5 },
    exit: { animation: "fade", duration: 0.25 },
    wordAnimation: {
      enabled: true,
      animation: "highlight",
      stagger: 0.12,
      duration: 0.22,
      activeColor: "#f472b6",
      activeScale: 1.16,
      easing: "easeOut",
    },
    sampleTextAr: "توهج نيون على الكلمات 💜",
    sampleTextEn: "NEON WORDS THAT GLOW 💜",
  },
  {
    id: "capcut-typewriter-card",
    name: "كارت آلة كاتبة ⌨️",
    nameEn: "Typewriter Card ⌨️",
    category: "minimal",
    version: 1,
    typography: {
      fontFamily: "JetBrains Mono",
      fontSize: 19,
      fontWeight: 600,
      letterSpacing: 0.4,
      lineHeight: 1.3,
      textAlign: "center",
    },
    fill: { color: "#f8fafc" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.7)", blur: 8, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(15,23,42,0.92)", radius: 8, padding: 12 },
    layout: { position: "bottom", yPercent: 84, maxWidth: 86 },
    entrance: { animation: "fade", duration: 0.2, easing: "linear" },
    exit: { animation: "fade", duration: 0.2 },
    characterAnimation: {
      enabled: true,
      animation: "typewriter",
      stagger: 0.035,
      duration: 0.12,
      easing: "linear",
    },
    sampleTextAr: "كل حرف يظهر واحد بعد الثاني ⌨️",
    sampleTextEn: "Each character types itself in ⌨️",
  },
  {
    id: "capcut-subtitle-bar",
    name: "شريط الترجمة 📺",
    nameEn: "Subtitle Bar 📺",
    category: "minimal",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 19,
      fontWeight: 700,
      letterSpacing: 0.2,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: false, color: "rgba(0,0,0,0)", blur: 0, offsetX: 0, offsetY: 0 },
    background: { enabled: true, color: "rgba(0,0,0,0.72)", radius: 0, padding: 10 },
    layout: { position: "bottom", yPercent: 91, maxWidth: 100 },
    entrance: { animation: "slide-up", duration: 0.25, easing: "easeOut" },
    exit: { animation: "fade", duration: 0.2 },
    sampleTextAr: "شريط ترجمة نظيف أسفل الفيديو",
    sampleTextEn: "A clean subtitle bar across the bottom",
  },
  {
    id: "bold-outline-pop",
    name: "خط عريض بارز 💥",
    nameEn: "Bold Outline Pop 💥",
    category: "viral",
    version: 1,
    typography: {
      fontFamily: "Bebas Neue",
      fontSize: 30,
      fontWeight: 900,
      letterSpacing: 1,
      textAlign: "center",
      textTransform: "uppercase",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#111827", width: 4 },
    shadow: { enabled: false, color: "rgba(0,0,0,0)", blur: 0, offsetX: 0, offsetY: 0 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "center", yPercent: 50 },
    entrance: { animation: "pop", duration: 0.28, easing: "back" },
    emphasis: { enabled: true, animation: "beat", duration: 0.45 },
    exit: { animation: "zoom", duration: 0.2 },
    wordAnimation: {
      enabled: true,
      animation: "pop",
      stagger: 0.1,
      duration: 0.18,
      activeColor: "#facc15",
      activeScale: 1.18,
      easing: "back",
    },
    sampleTextAr: "كلامك يطلع بقوة 💥",
    sampleTextEn: "MAKE EVERY WORD LAND 💥",
  },
  {
    id: "capcut-comic-burst",
    name: "كوميك بووم 🧨",
    nameEn: "Comic Burst 🧨",
    category: "gaming",
    version: 1,
    typography: {
      fontFamily: "Changa",
      fontSize: 29,
      fontWeight: 900,
      letterSpacing: 0.5,
      textAlign: "center",
      textTransform: "uppercase",
    },
    fill: { color: "#fde047" },
    stroke: { enabled: true, color: "#b91c1c", width: 4 },
    shadow: { enabled: true, color: "rgba(127,29,29,0.9)", blur: 14, offsetX: 0, offsetY: 5 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "center", yPercent: 48, scale: 1.1, rotation: -2 },
    entrance: { animation: "bounce", duration: 0.35, easing: "bounce" },
    emphasis: { enabled: true, animation: "shake", duration: 0.35 },
    exit: { animation: "shrink", duration: 0.2 },
    wordAnimation: {
      enabled: true,
      animation: "bounce",
      stagger: 0.11,
      duration: 0.2,
      activeColor: "#ffffff",
      activeBg: "rgba(185,28,28,0.9)",
      activeScale: 1.25,
      easing: "back",
    },
    sampleTextAr: "بوووم! لقطة قوية 🧨",
    sampleTextEn: "BOOM! CLUTCH PLAY 🧨",
  },
  {
    id: "capcut-emoji-pop",
    name: "إيموجي بوب 😍",
    nameEn: "Emoji Pop 😍",
    category: "reels",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 24,
      fontWeight: 800,
      letterSpacing: 0.3,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#000000", width: 1.5 },
    shadow: { enabled: true, color: "rgba(236,72,153,0.7)", blur: 12, offsetX: 0, offsetY: 3 },
    background: { enabled: true, color: "rgba(236,72,153,0.92)", radius: 22, padding: 8 },
    layout: { position: "bottom", yPercent: 80 },
    entrance: { animation: "pop", duration: 0.3, easing: "bounce" },
    emphasis: { enabled: true, animation: "pulse", duration: 0.4 },
    exit: { animation: "fade", duration: 0.2 },
    wordAnimation: {
      enabled: true,
      animation: "scale",
      stagger: 0.18,
      duration: 0.24,
      activeColor: "#fef08a",
      activeScale: 1.2,
      easing: "back",
    },
    sampleTextAr: "تفاعل مع كل كلمة 😍🔥",
    sampleTextEn: "EVERY WORD POPS 😍🔥",
  },
  {
    id: "capcut-3d-stack",
    name: "ستاك ثلاثي الأبعاد 🎲",
    nameEn: "3D Stack 🎲",
    category: "neon",
    version: 1,
    typography: {
      fontFamily: "Syne",
      fontSize: 24,
      fontWeight: 800,
      letterSpacing: 0.4,
      lineHeight: 1.2,
      textAlign: "center",
    },
    fill: { color: "#a7f3d0" },
    stroke: { enabled: true, color: "#064e3b", width: 2 },
    shadow: { enabled: true, color: "rgba(16,185,129,0.7)", blur: 16, offsetX: 3, offsetY: 6 },
    background: { enabled: true, color: "rgba(6,78,59,0.85)", radius: 12, padding: 8 },
    layout: { position: "bottom", yPercent: 80 },
    entrance: { animation: "3d-flip", duration: 0.4, easing: "back" },
    emphasis: { enabled: true, animation: "scale", duration: 0.4 },
    exit: { animation: "zoom", duration: 0.22 },
    wordAnimation: {
      enabled: true,
      animation: "rise",
      stagger: 0.1,
      duration: 0.22,
      activeColor: "#facc15",
      activeScale: 1.12,
      easing: "easeOut",
    },
    sampleTextAr: "عمق ثلاثي الأبعاد لكل جملة 🎲",
    sampleTextEn: "3D DEPTH ON EVERY LINE 🎲",
  },

  // ===================== MODERN 2026 CAPTION TEMPLATES =====================
  {
    id: "modern-glass-card",
    name: "بطاقة زجاجية ✨",
    nameEn: "Glass Card ✨",
    category: "modern",
    version: 1,
    typography: {
      fontFamily: "Outfit",
      fontSize: 23,
      fontWeight: 700,
      letterSpacing: 0.2,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#f8fafc" },
    stroke: { enabled: false, color: "#ffffff", width: 0 },
    shadow: { enabled: true, color: "rgba(56,189,248,0.45)", blur: 16, offsetX: 0, offsetY: 4 },
    background: { enabled: true, color: "rgba(15,23,42,0.62)", radius: 20, padding: 14 },
    layout: { position: "bottom", yPercent: 82, maxWidth: 84 },
    entrance: { animation: "blur-in", duration: 0.45, easing: "easeOut" },
    emphasis: { enabled: true, animation: "pulse", duration: 0.5 },
    exit: { animation: "fade", duration: 0.25 },
    wordAnimation: {
      enabled: true,
      animation: "fade",
      stagger: 0.08,
      duration: 0.22,
      activeColor: "#7dd3fc",
      activeScale: 1.06,
      easing: "easeOut",
    },
    sampleTextAr: "تفاصيل ناعمة بإحساس عصري ✨",
    sampleTextEn: "Soft glass details, modern feel ✨",
  },
  {
    id: "modern-neo-brutal",
    name: "نيو بروتال 🟨",
    nameEn: "Neo Brutal 🟨",
    category: "modern",
    version: 1,
    typography: {
      fontFamily: "Archivo Black",
      fontSize: 26,
      fontWeight: 900,
      letterSpacing: 0.4,
      lineHeight: 1.15,
      textAlign: "center",
      textTransform: "uppercase",
    },
    fill: { color: "#0f172a" },
    stroke: { enabled: false, color: "#0f172a", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.95)", blur: 0, offsetX: 4, offsetY: 4 },
    background: { enabled: true, color: "#fde047", radius: 4, padding: 12 },
    layout: { position: "center", yPercent: 50, maxWidth: 84 },
    entrance: { animation: "shatter-pop", duration: 0.35, easing: "back" },
    emphasis: { enabled: true, animation: "shake", duration: 0.3 },
    exit: { animation: "shrink", duration: 0.2 },
    wordAnimation: {
      enabled: true,
      animation: "bounce",
      stagger: 0.1,
      duration: 0.2,
      activeColor: "#fde047",
      activeBg: "#0f172a",
      activeScale: 1.16,
      easing: "back",
    },
    sampleTextAr: "أسلوب جسور يلفت النظر 🟨",
    sampleTextEn: "BOLD TYPE THAT STANDS OUT 🟨",
  },
  {
    id: "modern-karaoke-pill",
    name: "كاراوكي عصري 💊",
    nameEn: "Modern Karaoke Pill 💊",
    category: "modern",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 24,
      fontWeight: 800,
      letterSpacing: 0.2,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#f1f5f9" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.8)", blur: 12, offsetX: 0, offsetY: 3 },
    background: { enabled: true, color: "rgba(2,6,23,0.82)", radius: 999, padding: 12 },
    layout: { position: "bottom", yPercent: 84, maxWidth: 86 },
    entrance: { animation: "slide-up", duration: 0.3, easing: "easeOut" },
    emphasis: { enabled: true, animation: "pulse", duration: 0.45 },
    exit: { animation: "fade", duration: 0.18 },
    wordAnimation: {
      enabled: true,
      animation: "highlight",
      stagger: 0.14,
      duration: 0.22,
      activeColor: "#ffffff",
      activeBg: "rgba(244,63,94,0.95)",
      activeScale: 1.12,
      easing: "easeOut",
      syncToDuration: true,
    },
    sampleTextAr: "الكلمة النشطة تتوهج كبسولة عصرية 💊",
    sampleTextEn: "The active word lights up like a pill 💊",
  },
  {
    id: "modern-editorial",
    name: "إديتوريال أنيق 🖋️",
    nameEn: "Editorial Serif 🖋️",
    category: "modern",
    version: 1,
    typography: {
      fontFamily: "Syne",
      fontSize: 22,
      fontWeight: 600,
      letterSpacing: 1.2,
      lineHeight: 1.3,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 14, offsetX: 0, offsetY: 4 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", yPercent: 86, maxWidth: 80 },
    entrance: { animation: "blur-in", duration: 0.5, easing: "easeOut" },
    exit: { animation: "fade", duration: 0.3 },
    wordAnimation: {
      enabled: true,
      animation: "rise",
      stagger: 0.07,
      duration: 0.24,
      activeColor: "#fbbf24",
      easing: "easeOut",
    },
    sampleTextAr: "جملة أنيقة بإحساس مجلاتي 🖋️",
    sampleTextEn: "An elegant editorial line 🖋️",
  },
  {
    id: "modern-mono-tech",
    name: "مونو تقني 💻",
    nameEn: "Mono Tech 💻",
    category: "modern",
    version: 1,
    typography: {
      fontFamily: "JetBrains Mono",
      fontSize: 19,
      fontWeight: 600,
      letterSpacing: 0.6,
      lineHeight: 1.3,
      textAlign: "center",
      textTransform: "uppercase",
    },
    fill: { color: "#67e8f9" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(34,211,238,0.55)", blur: 12, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(2,6,23,0.88)", radius: 10, padding: 12 },
    layout: { position: "bottom", yPercent: 85, maxWidth: 86 },
    entrance: { animation: "fade", duration: 0.2, easing: "linear" },
    exit: { animation: "fade", duration: 0.2 },
    characterAnimation: {
      enabled: true,
      animation: "typewriter",
      stagger: 0.03,
      duration: 0.1,
      easing: "linear",
    },
    sampleTextAr: "نص تقني يظهر حرفاً بحرف 💻",
    sampleTextEn: "TECH TEXT TYPES ITSELF IN 💻",
  },
  {
    id: "modern-quote-card",
    name: "بطاقة اقتباس 💬",
    nameEn: "Quote Card 💬",
    category: "modern",
    version: 1,
    typography: {
      fontFamily: "Tajawal",
      fontSize: 22,
      fontWeight: 700,
      letterSpacing: 0.2,
      lineHeight: 1.35,
      textAlign: "center",
    },
    fill: { color: "#fefce8" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.85)", blur: 12, offsetX: 0, offsetY: 4 },
    background: { enabled: true, color: "rgba(24,24,27,0.78)", radius: 18, padding: 16 },
    layout: { position: "center", yPercent: 50, maxWidth: 78 },
    entrance: { animation: "zoom-fade", duration: 0.4, easing: "easeOut" },
    emphasis: { enabled: true, animation: "scale", duration: 0.5 },
    exit: { animation: "fade", duration: 0.25 },
    wordAnimation: {
      enabled: true,
      animation: "fade",
      stagger: 0.05,
      duration: 0.2,
      activeColor: "#fde047",
      easing: "easeOut",
    },
    sampleTextAr: "«أفضل الأفكار تبدأ بجملة واحدة» 💬",
    sampleTextEn: "“Every great idea starts with one line” 💬",
  },
  {
    id: "modern-kinetic-minimal",
    name: "كينتك مينيمال ⚡",
    nameEn: "Kinetic Minimal ⚡",
    category: "modern",
    version: 1,
    typography: {
      fontFamily: "Plus Jakarta Sans",
      fontSize: 24,
      fontWeight: 700,
      letterSpacing: 0.3,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.9)", blur: 10, offsetX: 0, offsetY: 3 },
    background: { enabled: false, color: "rgba(0,0,0,0)", radius: 0, padding: 0 },
    layout: { position: "bottom", yPercent: 84, maxWidth: 82 },
    entrance: { animation: "reveal-left", duration: 0.4, easing: "easeOut" },
    exit: { animation: "slide", duration: 0.22 },
    wordAnimation: {
      enabled: true,
      animation: "rise",
      stagger: 0.07,
      duration: 0.22,
      activeColor: "#facc15",
      activeScale: 1.08,
      easing: "easeOut",
      emphasisMode: "color",
      keywordColor: "#facc15",
      keywordScale: 1.2,
    },
    sampleTextAr: "بساطة حركية بلمسة حديثة ⚡",
    sampleTextEn: "Clean kinetic motion, modern edge ⚡",
  },
  {
    id: "modern-soft-pop",
    name: "سوفت بوب 🌸",
    nameEn: "Soft Pop 🌸",
    category: "modern",
    version: 1,
    typography: {
      fontFamily: "Cairo",
      fontSize: 23,
      fontWeight: 800,
      letterSpacing: 0.2,
      lineHeight: 1.25,
      textAlign: "center",
    },
    fill: { color: "#0f172a" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(244,114,182,0.45)", blur: 14, offsetX: 0, offsetY: 4 },
    background: { enabled: true, color: "rgba(255,247,237,0.96)", radius: 18, padding: 12 },
    layout: { position: "bottom", yPercent: 82, maxWidth: 84 },
    entrance: { animation: "elastic-drop", duration: 0.55, easing: "elastic" },
    emphasis: { enabled: true, animation: "pulse", duration: 0.45 },
    exit: { animation: "shrink", duration: 0.22 },
    wordAnimation: {
      enabled: true,
      animation: "pop",
      stagger: 0.09,
      duration: 0.2,
      activeColor: "#e11d48",
      activeScale: 1.14,
      easing: "back",
    },
    sampleTextAr: "ألوان ناعمة وتأثير مرح 🌸",
    sampleTextEn: "Soft colours with a playful pop 🌸",
  },
  {
    id: "modern-lower-third",
    name: "لوير ثيرد حديث 📺",
    nameEn: "Modern Lower Third 📺",
    category: "modern",
    version: 1,
    typography: {
      fontFamily: "Plus Jakarta Sans",
      fontSize: 19,
      fontWeight: 600,
      letterSpacing: 0.4,
      lineHeight: 1.3,
      textAlign: "left",
    },
    fill: { color: "#e0f2fe" },
    stroke: { enabled: false, color: "#000000", width: 0 },
    shadow: { enabled: true, color: "rgba(0,0,0,0.75)", blur: 8, offsetX: 0, offsetY: 2 },
    background: { enabled: true, color: "rgba(8,47,73,0.82)", radius: 12, padding: 12 },
    layout: { position: "bottom", xPercent: 32, yPercent: 86, maxWidth: 60 },
    entrance: { animation: "slide-up", duration: 0.35, easing: "easeOut" },
    exit: { animation: "slide", duration: 0.25 },
    wordAnimation: {
      enabled: true,
      animation: "highlight",
      stagger: 0.08,
      duration: 0.2,
      activeColor: "#38bdf8",
      activeScale: 1.06,
      easing: "easeOut",
      emphasisMode: "color",
      keywordColor: "#38bdf8",
    },
    badgeIcon: "news",
    badgePosition: "left",
    sampleTextAr: "عنوان سفلي أنيق للفيديو 📺",
    sampleTextEn: "A sleek modern lower third 📺",
  },
  {
    id: "modern-vivid-pop",
    name: "بوب حيوي 🟣",
    nameEn: "Vivid Pop 🟣",
    category: "modern",
    version: 1,
    typography: {
      fontFamily: "Outfit",
      fontSize: 25,
      fontWeight: 800,
      letterSpacing: 0.4,
      lineHeight: 1.2,
      textAlign: "center",
      textTransform: "uppercase",
    },
    fill: { color: "#ffffff" },
    stroke: { enabled: true, color: "#3b0764", width: 1.5 },
    shadow: { enabled: true, color: "rgba(168,85,247,0.65)", blur: 16, offsetX: 0, offsetY: 4 },
    background: { enabled: true, color: "rgba(124,58,237,0.94)", radius: 24, padding: 12 },
    layout: { position: "center", yPercent: 50, maxWidth: 84 },
    entrance: { animation: "pop", duration: 0.32, easing: "back" },
    emphasis: { enabled: true, animation: "beat", duration: 0.45 },
    exit: { animation: "zoom", duration: 0.22 },
    wordAnimation: {
      enabled: true,
      animation: "scale",
      stagger: 0.1,
      duration: 0.22,
      activeColor: "#fde047",
      activeScale: 1.18,
      easing: "back",
      syncToDuration: true,
    },
    sampleTextAr: "طاقة عصرية وألوان جريئة 🟣",
    sampleTextEn: "MODERN ENERGY, BOLD COLOUR 🟣",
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
