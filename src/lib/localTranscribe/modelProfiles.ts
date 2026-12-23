/**
 * Caption transcription quality profiles.
 *
 * Three real, bundled configurations are exposed to the UI:
 *  - fast:     smallest bundled speech weights, quickest on low-end devices.
 *  - balanced: stronger bundled speech weights with greedy decoding (default).
 *  - accurate: the stronger bundled speech weights with beam-search decoding.
 *
 * Every profile runs strictly from bundled local files. No profile downloads
 * anything at runtime and none of them silently claims a capability it lacks.
 */

export type CaptionQualityId = "fast" | "balanced" | "accurate";

export interface CaptionQualityProfile {
  id: CaptionQualityId;
  labelAr: string;
  labelEn: string;
  hintAr: string;
  hintEn: string;
  /** Bundled model directory under /models/ (internal identifier, not shown in UI). */
  modelId: string;
  /** Beam width used by the decoder. Beam search improves accuracy at some speed cost. */
  numBeams: number;
}

export const CAPTION_QUALITY_PROFILES: CaptionQualityProfile[] = [
  {
    id: "fast",
    labelAr: "سريع",
    labelEn: "Fast",
    hintAr: "الأسرع، مناسب للأجهزة الضعيفة",
    hintEn: "Fastest, best for low-end devices",
    modelId: "whisper-tiny",
    numBeams: 1,
  },
  {
    id: "balanced",
    labelAr: "متوازن",
    labelEn: "Balanced",
    hintAr: "توازن جيد بين السرعة والدقة",
    hintEn: "Good balance of speed and accuracy",
    modelId: "whisper-base",
    numBeams: 1,
  },
  {
    id: "accurate",
    labelAr: "دقيق",
    labelEn: "Accurate",
    hintAr: "أعلى دقة، أبطأ قليلاً",
    hintEn: "Highest accuracy, a little slower",
    modelId: "whisper-base",
    numBeams: 4,
  },
];

export const DEFAULT_CAPTION_QUALITY: CaptionQualityId = "balanced";

export function isCaptionQualityId(value: unknown): value is CaptionQualityId {
  return value === "fast" || value === "balanced" || value === "accurate";
}

/** Resolves both new quality ids and legacy model paths to a concrete profile. */
export function resolveCaptionProfile(preferred?: string): CaptionQualityProfile {
  const value = String(preferred || "").trim().toLowerCase();
  if (isCaptionQualityId(value)) {
    return CAPTION_QUALITY_PROFILES.find((p) => p.id === value)!;
  }
  if (value === "whisper-tiny" || value === "tiny") {
    return CAPTION_QUALITY_PROFILES[0];
  }
  if (value === "whisper-base" || value === "base" || value === "whisper-small" || value === "small") {
    return CAPTION_QUALITY_PROFILES.find((p) => p.id === "accurate")!;
  }
  return CAPTION_QUALITY_PROFILES.find((p) => p.id === DEFAULT_CAPTION_QUALITY)!;
}

/** Absolute cache fingerprint component so results never bleed across profiles. */
export function captionQualityCacheTag(preferred?: string): string {
  const p = resolveCaptionProfile(preferred);
  return `speech-${p.id}-${p.modelId}-b${p.numBeams}-v2words`;
}
