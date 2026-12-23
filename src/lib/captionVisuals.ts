/**
 * Shared caption visual primitives used by both preview and canvas export.
 * Keeping badge glyphs and text direction in one place removes preview/export
 * drift (previously preview drew SVG icons while export printed raw icon names).
 */

export interface CaptionBadgeGlyph {
  glyph: string;
  color: string;
}

const BADGES: Record<string, CaptionBadgeGlyph> = {
  youtube: { glyph: "▶", color: "#ff4d4d" },
  instagram: { glyph: "◎", color: "#ff5fa2" },
  sparkles: { glyph: "✦", color: "#ffd166" },
  location: { glyph: "⌖", color: "#39d5ff" },
  alert: { glyph: "⚠", color: "#ffb020" },
  quote: { glyph: "❝", color: "#c084fc" },
  bell: { glyph: "🔔", color: "#facc15" },
  fire: { glyph: "🔥", color: "#ff7a1a" },
  check: { glyph: "✓", color: "#34d399" },
  news: { glyph: "◉", color: "#fb7185" },
  tv: { glyph: "▣", color: "#818cf8" },
  tag: { glyph: "#", color: "#60a5fa" },
  star: { glyph: "★", color: "#fcd34d" },
  award: { glyph: "🏆", color: "#facc15" },
  music: { glyph: "♪", color: "#f472b6" },
  heart: { glyph: "♥", color: "#fb7185" },
  bolt: { glyph: "⚡", color: "#fde047" },
  arrow: { glyph: "➜", color: "#38bdf8" },
};

export function getCaptionBadgeGlyph(iconName?: string): CaptionBadgeGlyph | null {
  if (!iconName) return null;
  return BADGES[iconName] || null;
}

export function isRtlCaptionLanguage(language?: string): boolean {
  const lang = String(language || "").toLowerCase();
  return lang === "ar" || lang === "arabic" || lang === "ar-sa" || lang === "fa" || lang === "ur";
}

/** Matches the preview's textTransform CSS so canvas export renders the same casing. */
export function applyCaptionTextTransform(text: string, transform?: string): string {
  switch (transform) {
    case "uppercase":
      return text.toUpperCase();
    case "lowercase":
      return text.toLowerCase();
    case "capitalize":
      return text.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
    default:
      return text;
  }
}
