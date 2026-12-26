import { AICapability, AIJobOptions } from "../runtime/types";
import { AIResponse } from "../types/ai";

export interface AIPlugin {
  id: string;
  name: string;
  version: string;
  description: string;
  /** Actions this plugin actually implements; unsupported calls must be rejected, never guessed. */
  supportedActions?: string[];
  capabilities: AICapability[];

  initialize(): Promise<void>;
  execute<TPayload = any, TResult = any>(
    actionName: string,
    payload: TPayload,
    options?: AIJobOptions
  ): Promise<AIResponse<TResult>>;
  releaseResources?(): Promise<void> | void;
}

// ---------------- Video Enhancement & Processing Types ----------------

export type VideoActionType =
  | "video-denoise"
  | "video-bg-removal"
  | "auto-color-enhance"
  | "composite-video-enhance";

export type VideoMattingEngine = "MediaPipe-SelfieSegmenter" | "WebCodecs-Matting";
export type VideoDenoiseEngine = "Bilateral-SpatialDenoise" | "Spatial-Temporal-Denoise";

export interface AIVideoPayload {
  videoBase64OrUrl: string;
  mimeType?: string;
  action?: VideoActionType;
  denoiseIntensity?: number; // 0.0 to 1.0
  sharpnessIntensity?: number; // 0.0 to 1.0
  claheClipLimit?: number; // 1.0 to 4.0
  colorVibrance?: number; // 0.0 to 1.0
  backgroundColor?: string;
  preserveAudio?: boolean;
  preferredEngine?: string;
}

export interface AIVideoResult {
  outputVideoBase64OrUrl: string;
  blob?: Blob;
  outputBlob?: Blob;
  mimeType: string;
  width: number;
  height: number;
  durationSeconds: number;
  fps: number;
  processingType: VideoActionType;
  appliedEngine: string;
  executionTimeMs: number;
  qualityMetrics?: {
    originalWidth?: number;
    originalHeight?: number;
    originalFps?: number;
    totalFramesProcessed?: number;
    isLocalExecution?: boolean;
  };
  error?: string;
}

// ---------------- Image Enhancement & AI Image Processing Types ----------------

export type ImageActionType =
  | "remove-background"
  | "enhance"
  | "face-enhance"
  | "object-remove"
  | "denoise"
  | "upscale"
  | "composite-enhance";

export type ImageBgEngine = "RMBG-2.0" | "Bria-RMBG";
export type ImageUpscaleEngine = "Real-ESRGAN";
export type ImageFaceEngine = "GFPGAN-v1.4";
export type ImageInpaintEngine = "LaMa-Inpaint";
export type ImageDenoiseEngine = "SCUNet" | "NAFNet" | "Canvas-DSP";

export interface AIImagePayload {
  imageBase64OrUrl: string;
  mimeType?: string;
  action?: ImageActionType;
  upscaleFactor?: 2 | 4;
  maskBase64OrUrl?: string; // For object removal / inpainting
  denoiseIntensity?: number; // 0.0 to 1.0
  enhanceFaceLevel?: number; // 0.0 to 1.0
  preferredEngine?: string;
  contrastBoost?: number;
  saturationBoost?: number;
  sharpnessBoost?: number;
  [key: string]: any;
}

export interface AIImageResult {
  outputImageBase64OrUrl: string;
  mimeType: string;
  width: number;
  height: number;
  processingType: ImageActionType;
  appliedEngine: string;
  executionTimeMs: number;
  qualityMetrics?: {
    scaleFactor?: number;
    originalWidth?: number;
    originalHeight?: number;
    isLocalExecution?: boolean;
    psnrEstimateDb?: number;
    hasAlphaChannel?: boolean;
    executionProvider?: string;
    [key: string]: any;
  };
}


export type DenoiseEngine = "AdaptiveSpectralDSP" | "StandardDSP";
export type SeparationEngine = "HarmonicSpectralDSP" | "CenterChannelDSP";

export type SeparationMode =
  | "none"
  | "remove-music"
  | "remove-speech"
  | "extract-vocals"
  | "extract-instrumental"
  | "multi-stem";

export interface AudioEnhancementPayload {
  audioBase64OrUrl: string;
  mimeType?: string;
  denoise?: boolean;
  denoiseEngine?: DenoiseEngine;
  denoiseIntensity?: number; // 0.0 to 1.0
  separationMode?: SeparationMode;
  separationEngine?: SeparationEngine;
  targetSampleRate?: number;
}

export interface AudioStems {
  vocals?: string;
  instrumental?: string;
  drums?: string;
  bass?: string;
  other?: string;
}

export interface AudioEnhancementResult {
  enhancedAudioUrlOrBase64: string;
  processedAudioUrlOrBase64?: string;
  mimeType: string;
  unchanged?: boolean;
  message?: string;
  stems?: AudioStems;
  appliedDenoiseEngine?: string;
  appliedSeparationEngine?: string;
  metrics?: {
    noiseReductionDb?: number;
    processingTimeMs?: number;
    isLocalExecution?: boolean;
  };
}
