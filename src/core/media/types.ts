/**
 * Vireon Shared Core — Media & Timeline types
 * ===========================================
 *
 * These types are the contract between the shared business core, the Web UI
 * and the Android UI. They contain no React, DOM or WebView code.
 *
 * `src/context/MediaContext.tsx` re-exports every type below, so existing
 * imports keep working while the implementation slowly moves into `src/core`.
 */

export type MediaType = "video" | "image";

export interface MediaItem {
  id: string;
  url: string;
  type: MediaType;
  name: string;
  size: number;
  duration: number;
  file: File;
  thumbnail?: string;
  mediaRevision?: number;
  processedUrl?: string;
  originalUrl?: string;
  hasAlpha?: boolean;
  nativePath?: string;
  nativeUri?: string;
  width?: number;
  height?: number;
}

export type TransitionType =
  | "none"
  | "fade"
  | "slide"
  | "zoom"
  | "wipe"
  | "blur"
  | "dissolve"
  | "glitch"
  | "spin"
  | "flash"
  | "shutter"
  | "iris"
  | "split"
  | "mosaic"
  | "ripple"
  | "radar"
  | "whip-pan"
  | "zoom-blur"
  | "glitch-slice"
  | "page-flip"
  | "gsap-elastic-zoom"
  | "gsap-3d-flip"
  | "gsap-stagger-wipe"
  | "gsap-elastic-bounce"
  | "sun-flare"
  | "light-leak"
  | "brush-paint"
  | "bokeh-blur"
  | "cinematic-bars"
  | "cube-rotate"
  | "color-flow"
  | "retro-pixel"
  | "star-warp"
  | "liquid-melt"
  | "cross-zoom"
  | "glitch-rgb-shatter"
  | "burn-film"
  | "kaleido-spin"
  | "heart-zoom"
  | "gsap-vortex-portal"
  | "gsap-whip-pan-blur"
  | "gsap-shatter-prism"
  | "gsap-pendulum-swing"
  | "diagonal-blade-split"
  | "shutter-blinds-wipe"
  | "cyber-datamosh-glitch"
  | "vhs-rewind-snap"
  | "supernova-burst"
  | "origami-fold-3d";

export interface Transition {
  type: TransitionType;
  duration: number;
}

export interface Keyframe {
  id: string;
  time: number; // relative to item start in seconds
  property: string;
  value: number;
  easing?: "linear" | "easeIn" | "easeOut" | "easeInOut" | (string & {});
}

export interface Clip {
  id: string;
  mediaId: string;
  in: number;
  out: number;
  transitionIn?: Transition;
  transitionOut?: Transition;
  speed?: number;
  scale?: number;
  panX?: number;
  panY?: number;
  flipH?: boolean;
  flipV?: boolean;
  rotation?: number;
  opacity?: number;
  volume?: number;
  keyframes?: Keyframe[];
  cropX?: number;
  cropY?: number;
  cropW?: number;
  cropH?: number;
  speedCurve?: { id: string; timePct: number; value: number }[];
  mediaRevision?: number;
  processedUrl?: string;
  originalUrl?: string;
  useProcessed?: boolean;
  hasAlpha?: boolean;
  previewBgMode?: "checkerboard" | "black" | "green" | "white" | "custom";
  previewBgColor?: string;
  processedAudioUrl?: string;
  muteOriginalAudio?: boolean;
  editable?: boolean;
  duration?: number;
  mask?: import("@/lib/maskEngine").MaskConfig;
}

/** Minimal audio-track shape needed for timeline duration maths. */
export interface TimelineAudioTrack {
  start: number;
  duration: number;
}
