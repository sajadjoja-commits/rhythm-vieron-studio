/**
 * Vireon Local Director — types
 * =============================
 *
 * Everything here is plain data. The director plans and executes entirely on
 * device: no prompt is ever sent anywhere, and every step either uses a real
 * local engine (montage analysis, offline Whisper, DSP silence detection,
 * bundled music) or is reported as skipped with an honest reason.
 */

import type {
  AudioTrackItem,
  Caption,
  CaptionStyle,
  Clip,
  FilterItem,
  OverlayItem,
  VfxItem,
} from "@/context/MediaContext";
import type { MontageResult } from "@/lib/autoMontage";
import type { MotionStoryboard, MotionTopicId } from "@/lib/motionPlanner";
import type { SilenceSegment } from "@/lib/videoUtils";

export type AgentLanguage = "ar" | "en";

export type AgentAspect = "16_9" | "9_16" | "1_1" | "4_5";
export type AgentAspectChoice = AgentAspect | "keep";

export type AgentStyle =
  | "auto"
  | "cinematic"
  | "energetic"
  | "vlog"
  | "tutorial"
  | "food"
  | "travel"
  | "sports"
  | "retro"
  | "luxury"
  | "podcast"
  | "product"
  | "gaming";

export type AgentMusicMood =
  | "auto"
  | "chill"
  | "upbeat"
  | "cinematic"
  | "acoustic"
  | "electronic"
  | "arabic";

export type AgentZoomDirection = "in" | "out" | "both" | "auto";

/** One analysed frame window from the local video-analysis worker. */
export interface AgentEnergyPoint {
  time: number;
  motion: number;
  brightness: number;
  colorfulness?: number;
  sharpness?: number;
  /** Neural face confidence from the local MediaPipe detector; never a skin-tone heuristic. */
  faceScore?: number;
  /** Histogram-change score from the previous sampled frame (0..1). */
  sceneCutScore?: number;
  /** Estimated jitter between adjacent comparable frames (0..1). */
  shakeScore?: number;
  /** Near-duplicate of the previous comparable frame. */
  frozen?: boolean;
  blackFrame?: boolean;
  overexposed?: boolean;
}

/** A measured face box from the on-device MediaPipe detector, normalised to 0..1. */
export interface AgentFaceObservation {
  time: number;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
}

/** One contiguous measured scene (split at detected cuts). */
export interface AgentSceneObservation {
  start: number;
  end: number;
  sampleCount: number;
  avgMotion: number;
  avgBrightness: number;
  avgSharpness: number;
  avgColorfulness: number;
  avgShakeScore: number;
  frozenRatio: number;
  blackRatio: number;
  overexposedRatio: number;
  faceFrameCount: number;
  /** Measured composite used to compare scene quality (not a neural score). */
  qualityScore: number;
}

/** One documented sampling gap in the understanding coverage report. */
export interface AgentCoverageGap {
  sourceIndex?: number;
  start: number;
  end: number;
  durationSec: number;
}

/** Full-duration temporal coverage of the adaptive sample plan. */
export interface AgentUnderstandingCoverage {
  requestedDurationSec: number;
  sampledSpanSec: number;
  /** Fraction of the requested duration between the first and last sample. */
  coverageRatio: number;
  sampleCount: number;
  targetCount: number;
  analyzedTargets: number;
  /** Intervals between consecutive samples longer than the gap threshold. */
  gaps: AgentCoverageGap[];
  totalGapCount: number;
  /** Largest gap between consecutive samples, in seconds. */
  maxGapSec: number;
  sampling: "adaptive";
}

/** Where each measurement came from and how to reproduce/invalidate it. */
export interface AgentUnderstandingProvenance {
  method: "local-frame-sampling";
  modelVersion: string;
  analyzedAt: number;
  fromCache: boolean;
  cacheKey?: string;
  faceDetector?: "mediapipe-face" | "unavailable" | "not_run";
  visionModel?: "local-vision" | "unavailable" | "not_run";
  audioStatus?: "analyzed" | "not_run" | "unavailable" | "too_large";
  speechStatus?: "transcribed" | "not_run";
}

/** Measured local audio activity (no speech recognition claimed here). */
export interface AgentAudioActivity {
  status: "analyzed" | "not_run" | "unavailable" | "too_large";
  durationSec?: number;
  silenceRatio?: number;
  silenceSegments?: number;
  reason?: string;
}

/** What the director really learned from the footage before planning tools. */
export interface DirectorUnderstanding {
  analyzed: boolean;
  sampleCount: number;
  sourceCount: number;
  avgMotion?: number;
  avgBrightness?: number;
  avgColorfulness?: number;
  avgSharpness?: number;
  avgFaceScore?: number;
  energyPoints: AgentEnergyPoint[];
  /** Measured scene segmentation and quality summaries. */
  scenes?: AgentSceneObservation[];
  sceneCount?: number;
  sceneCutTimes?: number[];
  avgShakeScore?: number;
  frozenRatio?: number;
  blackRatio?: number;
  overexposedRatio?: number;
  /** Strongest measured moment to open with, when one stands out. */
  hookTime?: number;
  /** Neural faces measured on-device, with normalised boxes. */
  faces?: AgentFaceObservation[];
  /** Honest status of face detection: neural ran, or unavailable/fell back without invention. */
  faceDetectionStatus?: "neural" | "unavailable" | "not_run";
  /** Optional local vision model (Stage 3): labels from a consented, on-device model. */
  visionLabels?: AgentVisionLabel[];
  /** Honest status of the optional local vision model. */
  visionModelStatus?: "neural" | "unavailable" | "not_run";
  visionModelId?: string;
  /** Full-duration temporal coverage and documented sampling gaps. */
  coverage?: AgentUnderstandingCoverage;
  /** Provenance of the measurements and cache state. */
  provenance?: AgentUnderstandingProvenance;
  /** Measured local audio activity (silence/energy), when audio was decodable. */
  audio?: AgentAudioActivity;
  /** Honest reason when analysis could not run; never a fabricated score. */
  reason?: "no_video" | "no_frames" | "worker_unavailable" | "cancelled" | "failed";
}

/** A semantic label measured by the optional local vision model. */
export interface AgentVisionLabel {
  label: string;
  confidence: number;
  time?: number;
}

/** What the user asked for, in structured form. Pure parser output. */
export interface AgentBrief {
  raw: string;
  language: AgentLanguage;
  style: AgentStyle;
  aspect: AgentAspectChoice;
  targetDuration?: number;
  wantMontage: boolean;
  wantBroll: boolean;
  wantCaptions: boolean;
  wantMusic: boolean;
  wantSilenceCut: boolean;
  wantDenoise: boolean;
  wantSpeedRamp: boolean;
  wantColorGrade: boolean;
  wantExport: boolean;
  /** Motion graphics overlays (procedural, rendered by the shared canvas). */
  wantMotionGraphics: boolean;
  /** Geometric shape overlays (triangle, square frame, hex ring…). */
  wantShapes: boolean;
  /** Line overlays (cross lines, wave lines, line sweep…). */
  wantLines: boolean;
  /** Clip zoom in/out driven by real keyframes. */
  wantZoom: boolean;
  zoomDirection: AgentZoomDirection;
  /** Keyframed animation on clips, overlays and colour filters. */
  wantKeyframes: boolean;
  /** Colour filter the user asked for, or `auto` for the style default. */
  filterIntent: AgentFilterIntent;
  /** True when a transition between shots was requested. */
  wantTransition: boolean;
  transitionType: AgentTransitionType;
  /** `none`, `slow`, `fast` or a full `ramp`. */
  speedMode: AgentSpeedMode;
  /** Explicit user-selected target for a speed change (never defaulted to all). */
  speedTargetScope?: AgentSpeedTargetScope;
  speedTargetIndexes?: number[];
  /** True when an on-screen title / hook text was requested. */
  wantTitle: boolean;
  /** Literal text intended for motion graphics (quoted or "نص الموشن:" / "motion text:"). */
  motionText?: string;
  /** Explicit motion-graphics style found in the request, if any. */
  motionStyleHint?: "auto" | "energetic" | "cinematic" | "minimal";
  /** Valid motion preset ids explicitly named in the request (e.g. heart, confetti, countdown). */
  motionPresetHints?: string[];
  /** The literal text to show, when the user quoted it. */
  titleText?: string;
  musicMood: AgentMusicMood;
  captionStyleHint: "auto" | "karaoke" | "bold" | "minimal" | "neon" | "words" | "keywords" | "big-keywords";
  topicKeywords: string[];
  /** Human-readable list of things the user explicitly excluded. */
  negations: string[];
  /** Machine-readable steps the user explicitly excluded ("without music"…). */
  negatedSteps?: AgentStepId[];
}

export type AgentTransitionType =
  | "fade"
  | "dissolve"
  | "slide"
  | "zoom"
  | "blur"
  | "wipe"
  | "glitch"
  | "whip-pan";

export type AgentSpeedMode = "none" | "slow" | "fast" | "ramp";

/** Which clips an explicit speed change is allowed to touch. */
export type AgentSpeedTargetScope = "all" | "first" | "last" | "indexes";

export type AgentFilterIntent =
  | "auto"
  | "warm"
  | "cool"
  | "vintage"
  | "noir"
  | "mono"
  | "neon"
  | "cinematic"
  | "bright";

export type AgentStepId =
  | "analyze"
  | "montage"
  | "speed"
  | "transition"
  | "broll"
  | "silence"
  | "motion"
  | "shapes"
  | "zoom"
  | "keyframes"
  | "filter"
  | "title"
  | "music"
  | "captions"
  | "finish"
  | "export";

export type AgentStepStatus = "pending" | "running" | "done" | "skipped" | "failed";

export interface AgentStep {
  id: AgentStepId;
  enabled: boolean;
  titleAr: string;
  titleEn: string;
  detailAr: string;
  detailEn: string;
}

/**
 * User-editable plan adjustments made before execution (toggling a step off,
 * or a conversational follow-up such as "make it 15s" / "without music").
 * Applied after planning so a later instruction wins over an earlier one.
 */
export interface AgentPlanOverrides {
  disabledStepIds?: AgentStepId[];
  enabledStepIds?: AgentStepId[];
  targetDuration?: number;
  aspect?: AgentAspectChoice;
  style?: AgentStyle;
  musicMood?: AgentMusicMood;
  montage?: boolean;
  captions?: boolean;
  music?: boolean;
  broll?: boolean;
  silence?: boolean;
  speedMode?: AgentSpeedMode;
  speedTargetScope?: AgentSpeedTargetScope;
  speedTargetIndexes?: number[];
  transition?: boolean;
  transitionType?: AgentTransitionType;
  motion?: boolean;
  shapes?: boolean;
  lines?: boolean;
  zoom?: boolean;
  zoomDirection?: AgentZoomDirection;
  keyframes?: boolean;
  filter?: boolean;
  filterIntent?: AgentFilterIntent;
  title?: boolean;
  titleText?: string;
  motionText?: string;
  export?: boolean;
}

export interface AgentPlan {
  brief: AgentBrief;
  steps: AgentStep[];
  /** SMART_TEMPLATES id used for the montage. */
  templateId: string;
  /** Bundled track id, when music is part of the plan. */
  musicTrackId?: string;
  /** TEXT_TEMPLATES id used for captions. */
  captionTemplateId: string;
  /** Media ids chosen as b-roll cutaways. */
  brollMediaIds: string[];
  /** Real FilterItem type applied across the final cut, when requested. */
  filterType?: import("@/context/MediaContext").FilterType;
  transitionType?: AgentTransitionType;
  speedMode: AgentSpeedMode;
  /** Only set when the user explicitly selected which clip(s) to speed/slow. */
  speedTargetScope?: AgentSpeedTargetScope;
  speedTargetIndexes?: number[];
  /** Human-readable explanation of why the music track was chosen. */
  musicReason?: string;
  musicReasonEn?: string;
  /** True when the chosen bed should be ducked under speech. */
  musicDuckDuringSpeech?: boolean;
  titleText?: string;
  aspect: AgentAspectChoice;
  targetDuration: number;
  language: AgentLanguage;
  /** Motion-graphic presets the director will draw, when requested. */
  motionPresetIds: string[];
  /** Resolved motion-graphics style for the procedural/typography renderer. */
  motionStyle?: "auto" | "energetic" | "cinematic" | "minimal";
  /** Literal motion typography text resolved from the request, when any. */
  motionText?: string;
  /** Preset hints explicitly named in the request (validated preset ids). */
  motionPresetHints?: string[];
  /** Detected video topic that drives the topic-aware motion storyboard. */
  motionTopic?: MotionTopicId;
  /** Planned topic-aware motion storyboard (professional infographic sequence). */
  motionStoryboard?: MotionStoryboard;
  /** Geometric shape / line presets the director will draw. */
  shapePresetIds: string[];
  /** Resolved zoom direction after optionally reading the analysis. */
  zoomDirection: AgentZoomDirection;
  /** Palette accent/secondary chosen for this style + footage analysis. */
  accentColor: string;
  secondaryColor: string;
  /** Analysis-driven colour adjustments applied with the colour grade. */
  colorAdjustments?: { brightness?: number; contrast?: number; saturation?: number };
  /** Present once the executor has really analysed the footage. */
  understanding?: DirectorUnderstanding;
  /** Honest, user-visible caveats produced while planning. */
  warnings: string[];
}

export interface AgentProgress {
  step: AgentStepId;
  status: AgentStepStatus;
  message: string;
  /** 0..1 inside the current step, when the engine reports it. */
  percent?: number;
}

export interface AgentMediaSummary {
  mediaCount: number;
  videoCount: number;
  imageCount: number;
  audioCount: number;
  totalVideoSec: number;
  longestVideoSec: number;
  shortVideos: number;
  /** Media whose width/height is missing or below 1280×720. */
  lowResolution: number;
  portraitSources: number;
}

export interface AgentMusicResult {
  trackId: string;
  title: string;
  duration: number;
  start: number;
  volume: number;
  fadeIn?: number;
  fadeOut?: number;
  duckDuringSpeech?: boolean;
  /** Why this track was selected (metadata-based, no invention). */
  reason?: string;
  reasonEn?: string;
  /** Original bundled track length, for duration-mismatch reporting. */
  sourceDuration?: number;
}

/** Everything the runner computed. Nothing is applied until the panel commits. */
export interface AgentOutput {
  montage?: MontageResult;
  clips?: Clip[];
  captions?: Caption[];
  overlays?: OverlayItem[];
  audioTracks?: AudioTrackItem[];
  filters?: FilterItem[];
  captionStyle?: Partial<CaptionStyle>;
  music?: AgentMusicResult;
  aspect?: AgentAspect;
  summary: AgentMediaSummary;
  brollInserted: number;
  silenceRemoved: number;
  captionsCreated: number;
  sourcesTranscribed: number;
  filtersApplied: number;
  transitionsApplied: number;
  speedApplied: number;
  titlesCreated: number;
  motionApplied: number;
  shapesApplied: number;
  zoomApplied: number;
  keyframesApplied: number;
  /** Real analysis of the footage, when the source videos were decodable. */
  understanding?: DirectorUnderstanding;
  openExport: boolean;
  /** Honest narration of what really happened, per language. */
  messages: { ar: string; en: string };
  warnings: string[];
}

export interface AgentRunCallbacks {
  onProgress?: (progress: AgentProgress) => void;
  signal?: AbortSignal;
}

export interface AgentTranscriptWord {
  word: string;
  start: number;
  end: number;
}

export interface AgentTranscriptSegment {
  start: number;
  end: number;
  text: string;
  words?: AgentTranscriptWord[];
}

export interface AgentMontageOptions {
  fastMode?: boolean;
  targetDuration?: number;
  alignToMotion?: boolean;
  signal?: AbortSignal;
  onProgress?: (info: {
    clipIndex: number;
    totalClips: number;
    percent: number;
    messageAr: string;
    messageEn: string;
  }) => void;
}

export interface AgentRunnerDeps {
  /** Injected so tests and the app can share one pure orchestrator. */
  runMontage?: (
    media: import("@/context/MediaContext").MediaItem[],
    template: import("@/lib/smartTemplates").SmartTemplate,
    clips: Clip[],
    musicUrl: string | undefined,
    options: AgentMontageOptions
  ) => Promise<MontageResult>;
  transcribe?: (
    source: string | File | Blob,
    options: {
      language?: string;
      startTime?: number;
      endTime?: number;
      signal?: AbortSignal;
      onProgress?: (progress: { phase: string; progress: number; message: string }) => void;
    }
  ) => Promise<AgentTranscriptSegment[]>;
  /** Local video understanding pass run before any tool is planned. */
  analyzeVideo?: (
    media: import("@/context/MediaContext").MediaItem[],
    clips: Clip[],
    signal?: AbortSignal,
    onProgress?: (percent: number) => void
  ) => Promise<DirectorUnderstanding>;
  detectSilence?: (file: File, signal?: AbortSignal) => Promise<SilenceSegment[]>;
  musicLibrary?: import("@/lib/builtinMusic").BuiltinTrack[];
  /** Max seconds of each source that the captioner is allowed to transcribe. */
  maxCaptionSecondsPerSource?: number;
  /** Max distinct sources to transcribe. Keeps the job bounded on phones. */
  maxCaptionSources?: number;
}

export interface AgentTimelineItem {
  start: number;
  end: number;
}
