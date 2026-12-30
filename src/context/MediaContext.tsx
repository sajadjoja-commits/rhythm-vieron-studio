import { createContext, useContext, useState, useCallback, ReactNode, useMemo, useEffect, useRef } from "react";
import { toast } from "sonner";
import { Capacitor } from "@/lib/native";
import { t, getLang } from "@/lib/i18n";
import { triggerHapticTick } from "@/lib/haptics";
import { robustSeekVideo } from "@/lib/videoSeeking";
import { mediaService } from "@/services/media";
import { projectRecoveryService } from "@/services/recovery/ProjectRecoveryService";
import { buildSmartTemplateStyle } from "@/lib/smartTemplates";
import { STORE_PROJECTS, STORE_FILES, idbPut, idbGet, idbAll, idbDel } from "@/lib/idbStore";
import { isValidMediaFile, classifyMediaFile } from "@/lib/mediaValidation";
import { resolveNativeFileUrl } from "@/lib/nativeMediaPick";
import {
  deleteProjectForever,
  duplicateProjectRecord,
  listTrashRecords,
  moveProjectToTrash,
  purgeExpiredTrash,
  renameProjectRecord,
  restoreProjectFromTrash,
} from "@/lib/projectTrash";
import { selectProjectOriginals } from "@/lib/projectOriginals";
import type { WordAnimationConfig, CharacterAnimationConfig } from "@/types/textTemplate";
import { clearLaunchParams, readLaunchRequest } from "@/lib/native/launchProject";
import {
  projectMetaFromRecord,
  removeNativeProject,
  syncNativeProjectIndex,
  upsertNativeProject,
} from "@/services/platform/NativeProjectIndex";

import type { Clip, Keyframe, MediaItem, MediaType, Transition } from "@/core/media/types";
import { resolveTimelineTime as resolveTimelineTimeCore, totalTimelineDuration, clipTimelineLen, clipSourceOffsetAtTimeline, remapSpeedCurve } from "@/core/media/timeline";
import { releaseProjectResources } from "@/core/performance/resourceRegistry";
import type { ExportPreset, ProjectMeta } from "@/core/projects/types";

// Re-exported so every existing `@/context/MediaContext` import keeps working
// while the canonical definitions live in the framework-free shared core.
export type {
  Clip,
  Keyframe,
  MediaItem,
  MediaType,
  Transition,
  TransitionType,
} from "@/core/media/types";
export type { ExportPreset, ProjectMeta } from "@/core/projects/types";
export interface TrashedProject extends ProjectMeta {
  trashedAt: number;
}
export { clipTimelineLen, clipSpeedAtTimeline, clipSourceOffsetAtTimeline, hasSpeedCurve, interpolateKeyframes } from "@/core/media/timeline";

export type CaptionAnimation = "none" | "fade" | "slide-up" | "slide-down" | "pop" | "typewriter" | "bounce" | "glitch" | "zoom-fade" | "scale-up" | "rotate-in" | "blur-in" | "elastic-drop" | "swing-in" | "reveal-left" | "reveal-right" | "heartbeat" | "neon-flicker" | "3d-flip" | "wave-bounce" | "curtain-reveal" | "shatter-pop";

export interface Caption {
  id: string;
  start: number;
  end: number;
  text: string;
  /** Word-level timing (absolute timeline seconds) aligned to whitespace tokens of `text`. */
  words?: Array<{ word: string; start: number; end: number }>;
  confidence?: number;
  font?: string;
  size?: number;
  color?: string;
  bg?: string;
  yPercent?: number;
  xPercent?: number;
  rotation?: number;
  scale?: number;
  flipH?: boolean;
  flipV?: boolean;
  animation?: CaptionAnimation;
  keyframes?: Keyframe[];
  editable?: boolean;
  isMultiLine?: boolean;
  /** Stack each word on its own line (from stacked-word caption templates). */
  stackWords?: boolean;
  customWidth?: number;
  // Enhanced text styling & template features
  strokeColor?: string;
  strokeWidth?: number;
  shadowColor?: string;
  shadowBlur?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  letterSpacing?: number;
  lineHeight?: number;
  textTransform?: "none" | "uppercase" | "lowercase" | "capitalize";
  bgRadius?: number;
  bgPadding?: number;
  badgeIcon?: string;
  badgePosition?: "left" | "right" | "top";
  presetCategory?: string;
  templateId?: string;
  templateOverrides?: Partial<Caption>;
  wordAnimation?: WordAnimationConfig;
  characterAnimation?: CharacterAnimationConfig;
  mask?: import("@/lib/maskEngine").MaskConfig;
}

export interface CaptionTemplate {
  id: string;
  name: string;
  nameEn?: string;
  font: string;
  size: number;
  color: string;
  bg: string;
  animation: CaptionAnimation;
  category?: "social" | "titles" | "callouts" | "badges" | "neon" | "aesthetic";
  strokeColor?: string;
  strokeWidth?: number;
  shadowColor?: string;
  shadowBlur?: number;
  letterSpacing?: number;
  bgRadius?: number;
  bgPadding?: number;
  badgeIcon?: string;
  badgePosition?: "left" | "right" | "top";
  sampleText?: string;
  sampleTextAr?: string;
  sampleTextEn?: string;
}

export interface CaptionStyle {
  font: string;
  size: number;
  color: string;
  bg: string;
  position: "top" | "center" | "bottom";
  language: string;
  animation: CaptionAnimation;
  strokeColor?: string;
  strokeWidth?: number;
  shadowColor?: string;
  shadowBlur?: number;
  letterSpacing?: number;
  lineHeight?: number;
  textTransform?: "none" | "uppercase" | "lowercase" | "capitalize";
  bgRadius?: number;
  bgPadding?: number;
  badgeIcon?: string;
  badgePosition?: "left" | "right" | "top";
  isMultiLine?: boolean;
  /** Stack each word on its own line (from stacked-word caption templates). */
  stackWords?: boolean;
  flipH?: boolean;
  flipV?: boolean;
  /** Global per-word animation when a caption has no own override. */
  wordAnimation?: WordAnimationConfig;
  /** Global per-character animation when a caption has no own override. */
  characterAnimation?: CharacterAnimationConfig;
}

export type AudioFxType =
  | "none"
  | "robot"
  | "chipmunk"
  | "deep"
  | "female"
  | "male"
  | "megaphone"
  | "alien"
  | "underwater"
  | "echo"
  | "studio"
  | "reverb"
  | "telephone"
  | "lowpass"
  | "bass-boost"
  | "treble"
  | "distortion"
  | "chorus"
  | "flanger"
  | "lofi"
  | "podcast"
  | "stadium"
  | "warm"
  | "vocal-boost";

export interface AudioTrackItem {
  id: string;
  name: string;
  url: string;
  file?: File;
  coverUrl?: string;
  start: number;
  offset: number;
  duration: number;
  sourceDuration: number;
  volume: number;
  muted: boolean;
  fx: AudioFxType;
  color: string;
  kind: "music" | "sfx" | "voice" | "video-audio";
  nativePath?: string;
  nativeUri?: string;
  clipId?: string;
  fadeIn?: number;
  fadeOut?: number;
  keyframes?: Keyframe[];
  beats?: number[];
  bpm?: number;
  end?: number;
  audioIn?: number;
  audioOut?: number;
}

export type FilterType = 
  | "brightness" | "contrast" | "saturate" | "grayscale" | "sepia" | "blur" | "hue-rotate" | "invert" 
  | "vintage" | "warm" | "cool" | "dramatic" | "noir" | "fade-edge" | "duotone" | "dream" | "neon" | "sepia-blue"
  | "cyberpunk-teal-orange" | "emerald-forest" | "golden-hour" | "vaporwave-pastel" | "polaroid-matte" | "monochrome-red"
  | "cinematic-2383" | "fuji-velvia" | "bleach-bypass" | "sunset-miami" | "matrix-cyber-green" | "soft-peach-skin";
export interface FilterItem { 
  id: string; 
  type: FilterType; 
  start: number; 
  end: number; 
  intensity: number; 
  keyframes?: Keyframe[]; 
  brightness?: number;
  contrast?: number;
  saturation?: number;
  blur?: number;
  hueRotate?: number;
  sharpness?: number;
  hslHue?: number;
  hslSaturation?: number;
  hslLightness?: number;
}

export type VfxType = 
  | "glitch" | "shake" | "flash" | "zoom-pulse" | "rgb-split" | "vhs" | "scan-lines" | "pixelate" | "rotate-3d" | "particles" | "light-leak" | "film-grain" | "chromatic" | "shake-v" | "bounce" | "swing" | "heartbeat" | "prism" | "crt-scanner" | "radial-lens-flare" | "motion-blur-streak" | "vintage-sepia-bloom" | "water-ripple" | "vintage-8mm" | "old-vhs-tape" | "retro-sepia-grain" | "crt-tv-retro"
  // Intro & Opener VFX
  | "cinematic-opener" | "spotlight-reveal" | "epic-zoom-in" | "neon-glow-entry" | "film-countdown" | "tv-power-on" | "curtain-rise"
  // Weather & Nature VFX
  | "rain-storm" | "snow-blizzard" | "fire-embers" | "fog-smoke" | "thunder-lightning" | "sparkles-stars" | "bubbles-floating"
  // Dance & Music Party VFX
  | "disco-strobe" | "bass-shake-pulse" | "neon-equalizer" | "rgb-rave" | "laser-beams" | "kaleidoscope-dance"
  // Modern Special VFX
  | "cyber-hologram" | "matrix-digital-rain" | "aurora-borealis" | "golden-dust" | "electric-sparks" | "rgb-echo"
  // Newly Added Pro VFX
  | "cyber-portal-intro" | "shatter-glass-intro" | "cherry-blossom" | "autumn-leaves" | "confetti-celebration" | "neon-heart-rave" | "earthquake-tremor" | "speed-warp-lines" | "thermal-infrared" | "halftone-comic";
export interface VfxItem { id: string; type: VfxType; start: number; end: number; intensity: number; keyframes?: Keyframe[]; }

export interface OverlayItem {
  id: string;
  url: string;
  type: "image" | "video" | "motion";
  name: string;
  file?: File;
  /** Procedural motion graphic (type === "motion") */
  motion?: import("@/lib/motionGraphics").MotionSpec;
  start: number;
  end: number;
  x: number; // 0..100%
  y: number; // 0..100%
  scale: number;
  width?: number;
  height?: number;
  opacity?: number;
  rotation?: number;
  blend?: string;
  brightness?: number;
  cornerRadius?: number; // 0..60px
  borderWidth?: number; // 0..12px
  borderColor?: string;
  shadowBlur?: number; // 0..40px
  shadowColor?: string;
  cropX?: number;
  cropY?: number;
  cropW?: number;
  cropH?: number;
  muted?: boolean; // for video overlays
  volume?: number; // 0..1 for video overlays
  nativePath?: string;
  nativeUri?: string;
  /** Source media item id when the overlay reuses a timeline clip's media. */
  mediaId?: string;
  audioAction?: "mix" | "mute" | "solo";
  zIndex?: number;
  flipH?: boolean;
  flipV?: boolean;
  keyframes?: Keyframe[];
  duration?: number;
  // Mask (قناع)
  mask?: import("@/lib/maskEngine").MaskConfig;
  maskShape?: import("@/lib/maskEngine").MaskShape;
  maskX?: number;
  maskY?: number;
  maskSize?: number;
  maskWidth?: number;
  maskHeight?: number;
  maskFeather?: number;
  maskInverted?: boolean;
  maskKeyframes?: import("@/lib/maskEngine").MaskKeyframe[];
  maskPath?: string;
  customPoints?: Array<{ x: number; y: number }>;
}

/** Native handles (zero-RAM File with empty bytes) live outside IndexedDB. */
function isNativeBackedFile(file: any, source?: { nativePath?: string; nativeUri?: string } | null): boolean {
  if (!Capacitor.isNativePlatform()) return false;
  return Boolean(
    source?.nativePath ||
      source?.nativeUri ||
      (file && (file.nativePath || file.nativeUri))
  );
}

function attachNativeHandleProps(file: File, source?: { nativePath?: string; nativeUri?: string } | null): void {
  try {
    if (source?.nativePath) Object.defineProperty(file, "nativePath", { value: source.nativePath, configurable: true });
    if (source?.nativeUri) Object.defineProperty(file, "nativeUri", { value: source.nativeUri, configurable: true });
  } catch {
    // best-effort metadata
  }
}

function nativeHandleUrl(source?: { nativePath?: string; nativeUri?: string } | null): string | null {
  if (!Capacitor.isNativePlatform() || !source) return null;
  if (!source.nativePath && !source.nativeUri) return null;
  return resolveNativeFileUrl(source.nativePath, source.nativeUri);
}

async function restoreProjectFiles(proj: any, storedKeys: Set<string>) {
  const restoredMedia: MediaItem[] = [];
  for (const m of proj.media || []) {
    const blob = m.fileKey ? await idbGet<Blob>(STORE_FILES, m.fileKey) : null;
    const nativeUrl = nativeHandleUrl(m);
    if (!blob && !nativeUrl) continue;
    if (blob && m.fileKey) storedKeys.add(m.fileKey);
    const file = blob
      ? new File([blob], m.name || "media", { type: m.mime || blob.type || "" })
      : new File([], m.name || "media", { type: m.mime || "" });
    if (!blob && m.size) {
      try { Object.defineProperty(file, "size", { value: m.size, configurable: true }); } catch {}
    }
    attachNativeHandleProps(file, m);
    const url = nativeUrl || URL.createObjectURL(blob!);
    restoredMedia.push({ ...m, url, file });
  }

  const restoredOverlays: OverlayItem[] = [];
  for (const o of proj.overlays || []) {
    const blob = o.fileKey ? await idbGet<Blob>(STORE_FILES, o.fileKey) : null;
    const nativeUrl = nativeHandleUrl(o);
    if (blob && o.fileKey) storedKeys.add(o.fileKey);
    const hasBlob = Boolean(blob && blob.size > 0);
    const url = nativeUrl || (hasBlob ? URL.createObjectURL(blob!) : o.url);
    if (!url || (!nativeUrl && !hasBlob && String(url).startsWith("blob:"))) continue;
    let file: File | undefined;
    if (hasBlob) {
      file = new File([blob!], o.name || "overlay", { type: blob!.type || "" });
      attachNativeHandleProps(file, o);
    }
    restoredOverlays.push({ ...o, url, file });
  }

  const restoredAudio: AudioTrackItem[] = [];
  for (const a of proj.audioTracks || []) {
    const blob = a.fileKey ? await idbGet<Blob>(STORE_FILES, a.fileKey) : null;
    const nativeUrl = nativeHandleUrl(a);
    if (blob && a.fileKey) storedKeys.add(a.fileKey);
    const hasBlob = Boolean(blob && blob.size > 0);
    const url = nativeUrl || (hasBlob ? URL.createObjectURL(blob!) : a.url);
    if (!url || (!nativeUrl && !hasBlob && String(url).startsWith("blob:"))) continue;
    let file: File | undefined;
    if (hasBlob) {
      file = new File([blob!], a.name || "audio", { type: blob!.type || "" });
      attachNativeHandleProps(file, a);
    }
    restoredAudio.push({ ...a, url, file });
  }

  return { restoredMedia, restoredOverlays, restoredAudio };
}

function buildSavedProjectPayload(projectId: string, data: {
  name: string;
  exportPreset: string;
  videoMuted: boolean;
  videoVolume: number;
  videoAudioFx: string;
  captions: any[];
  captionStyle: any;
  coverImage: string | null;
  clips: any[];
  filters: any[];
  vfx: any[];
  overlays: OverlayItem[];
  media: MediaItem[];
  audioTracks: AudioTrackItem[];
}) {
  const effectiveCover = sanitizeCoverUrl(data.coverImage) || sanitizeCoverUrl(data.media[0]?.thumbnail) || null;
  return {
    id: projectId,
    name: data.name,
    updatedAt: Date.now(),
    exportPreset: data.exportPreset,
    videoMuted: data.videoMuted,
    videoVolume: data.videoVolume,
    videoAudioFx: data.videoAudioFx,
    captions: data.captions,
    captionStyle: data.captionStyle,
    coverImage: effectiveCover,
    clips: data.clips,
    filters: data.filters,
    vfx: data.vfx,
    overlays: data.overlays.map(({ file, ...o }) => ({
      ...o,
      fileKey: file && !isNativeBackedFile(file, o) ? `overlay:${o.id}` : null,
      url: file && !isNativeBackedFile(file, o) ? null : o.url,
    })),
    media: data.media.map((m) => ({
      id: m.id,
      name: m.name,
      type: m.type,
      size: m.size,
      duration: m.duration,
      width: m.width,
      height: m.height,
      nativePath: m.nativePath,
      nativeUri: m.nativeUri,
      mime: m.file?.type || (m as any).mime || "",
      fileKey: m.file && !isNativeBackedFile(m.file, m) ? `media:${m.id}` : null,
    })),
    audioTracks: data.audioTracks.map(({ file, ...a }) => ({
      ...a,
      fileKey: file && !isNativeBackedFile(file, a) ? `audio:${a.id}` : null,
      url: file && !isNativeBackedFile(file, a) ? null : a.url,
    })),
  };
}

interface MediaContextType {
  filters: FilterItem[]; vfx: VfxItem[]; overlays: OverlayItem[];
  selectedClipId?: string | null; selectedOverlayId?: string | null; currentTime?: number;
  addFilter: (f: Omit<FilterItem, "id">) => void;
  updateFilter: (id: string, patch: Partial<FilterItem>) => void;
  removeFilter: (id: string) => void;
  addVfx: (v: Omit<VfxItem, "id">) => void;
  updateVfx: (id: string, patch: Partial<VfxItem>) => void;
  removeVfx: (id: string) => void;
  addOverlay: (file: File) => Promise<string>;
  updateOverlay: (id: string, patch: Partial<OverlayItem>) => void;
  removeOverlay: (id: string) => void;
  media: MediaItem[]; clips: Clip[]; captions: Caption[]; captionStyle: CaptionStyle;
  audioTracks: AudioTrackItem[]; videoMuted: boolean; videoVolume: number; videoAudioFx: AudioFxType;
  exportPreset: ExportPreset; projectName: string; projectId: string;
  addFiles: (files: FileList | File[]) => Promise<MediaItem[]>;
  updateMediaItem: (id: string, patch: Partial<MediaItem>) => void;
  removeMedia: (id: string) => void; clearMedia: () => void;
  setClips: React.Dispatch<React.SetStateAction<Clip[]>>;
  setFilters: React.Dispatch<React.SetStateAction<FilterItem[]>>;
  setVfx: React.Dispatch<React.SetStateAction<VfxItem[]>>;
  setOverlays: React.Dispatch<React.SetStateAction<OverlayItem[]>>;
  splitClipAt: (clipId: string, localTime: number) => void;
  splitTrackAt: (trackType: "video" | "audio" | "caption" | "filter" | "vfx" | "overlay", time: number) => boolean;
  trimClip: (clipId: string, edge: "in" | "out", newValue: number) => void;
  removeClip: (clipId: string) => void;
  moveClip: (clipId: string, targetIndex: number) => void;
  setClipSpeed: (clipId: string, speed: number) => void;
  setTransition: (clipId: string, transition: Transition) => void;
  setTransitionOut: (clipId: string, transition: Transition) => void;
  coverImage: string | null; setCoverImage: (url: string | null) => void;
  audioBeats: number[]; setAudioBeats: React.Dispatch<React.SetStateAction<number[]>>;
  selectedAudioTrackId: string | null; setSelectedAudioTrackId: React.Dispatch<React.SetStateAction<string | null>>;
  setCaptions: React.Dispatch<React.SetStateAction<Caption[]>>;
  setAudioTracks: React.Dispatch<React.SetStateAction<AudioTrackItem[]>>;
  updateCaption: (id: string, patch: Partial<Caption>) => void;
  removeCaption: (id: string) => void;
  setCaptionStyle: React.Dispatch<React.SetStateAction<CaptionStyle>>;
  addAudioTrack: (t: Omit<AudioTrackItem, "id">) => string;
  updateAudioTrack: (id: string, patch: Partial<AudioTrackItem>) => void;
  removeAudioTrack: (id: string) => void;
  setVideoMuted: (m: boolean) => void; setVideoVolume: (v: number) => void; setVideoAudioFx: (fx: AudioFxType) => void;
  setExportPreset: (p: ExportPreset) => void; setProjectName: (n: string) => void;
  newProject: () => void;
  createNewProjectWithFiles: (files: FileList | File[]) => Promise<MediaItem[]>;
  loadProject: (id: string) => Promise<boolean>;
  listProjects: () => Promise<ProjectMeta[]>; deleteProject: (id: string) => Promise<void>;
  trashProject: (id: string) => Promise<boolean>;
  listTrash: () => Promise<TrashedProject[]>;
  restoreTrash: (id: string) => Promise<boolean>;
  deleteTrashForever: (id: string) => Promise<boolean>;
  duplicateProject: (id: string) => Promise<string | null>;
  renameProject: (id: string, name: string) => Promise<boolean>;
  totalDuration: number; getMediaById: (id: string) => MediaItem | undefined;
  resolveTimelineTime: (t: number) => { clip: Clip; clipIndex: number; mediaTime: number; clipStart: number } | null;
  splitClipsAtBeats: (beats: number[]) => void;
  applySmartTemplate: (tpl: import("@/lib/smartTemplates").SmartTemplate) => boolean;
  addFreezeFrameAt: (time: number, frameDataUrl: string, duration?: number) => void;
  undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean;
}

const MediaContext = createContext<MediaContextType | null>(null);

const createLimiter = (maxConcurrent: number) => {
  let active = 0;
  const queue: Array<() => void> = [];
  const drain = () => {
    while (active < maxConcurrent && queue.length > 0) {
      active++;
      const job = queue.shift()!;
      job();
    }
  };
  return <T,>(task: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      queue.push(() => {
        Promise.resolve()
          .then(task)
          .then(resolve, reject)
          .finally(() => {
            active--;
            drain();
          });
      });
      drain();
    });
};

const runMetadataLimited = createLimiter(3);
const runThumbnailLimited = createLimiter(2);

const sanitizeCoverUrl = (url?: string | null): string | null => {
  if (!url || typeof url !== "string" || url.startsWith("blob:")) return null;
  return url;
};

const getVideoMetadata = async (file: File, nativePath?: string): Promise<{ duration: number; width: number; height: number }> => {
  if (nativePath && Capacitor.isNativePlatform()) {
    try {
      const meta = await mediaService.getMetadata(nativePath);
      if (meta && meta.duration > 0) {
        return {
          duration: meta.duration,
          width: meta.width || 1920,
          height: meta.height || 1080,
        };
      }
    } catch (err) {
      console.warn("[MediaContext] mediaService.getMetadata failed, falling back to DOM video:", err);
    }
  }

  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    const objectUrl = URL.createObjectURL(file);
    const cleanup = () => {
      video.onloadedmetadata = null;
      video.onerror = null;
      try {
        video.src = "";
        video.load();
      } catch {}
      URL.revokeObjectURL(objectUrl);
    };
    video.onloadedmetadata = () => {
      const result = {
        duration: video.duration || 0,
        width: video.videoWidth || 0,
        height: video.videoHeight || 0,
      };
      cleanup();
      resolve(result);
    };
    video.onerror = () => {
      cleanup();
      resolve({ duration: 0, width: 0, height: 0 });
    };
    video.src = objectUrl;
  });
};

const extractVideoFrameThumbnail = async (file: File): Promise<string> => {
  const nativePath = (file as any)?.nativePath;
  const isNative = nativePath && Capacitor.isNativePlatform();
  const url = isNative ? Capacitor.convertFileSrc(nativePath) : URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  video.src = url;

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject();
    });

    const targetTime = Math.min(0.5, (video.duration || 1) / 2);
    const seekOk = await robustSeekVideo(video, targetTime, { timeoutMs: 1200, toleranceSec: 0.04 });
    if (seekOk) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.min(video.videoWidth || 320, 320);
      canvas.height = Math.min(video.videoHeight || 180, 180);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
        return dataUrl;
      }
    }
  } catch {
    /* fallback */
  } finally {
    try {
      video.src = "";
      video.load();
    } catch {}
    if (!isNative) {
      URL.revokeObjectURL(url);
    }
  }
  return "";
};

const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

const LAUNCH_REQUEST = readLaunchRequest();
// Generated once at module load so React StrictMode double-rendering cannot
// produce two different ids for the same "new project" launch.
const LAUNCH_NEW_PROJECT_ID = LAUNCH_REQUEST.newProject ? uid() : null;

const ACTIVE_KEY = "vireon:activeProjectId";
const trackColors = ["#a855f7", "#ec4899", "#f59e0b", "#10b981", "#06b6d4", "#3b82f6"];

export const MediaProvider = ({ children }: { children: ReactNode }) => {
  const freshStartRef = useRef(LAUNCH_REQUEST.newProject);
  const [projectId, setProjectId] = useState<string>(() => {
    if (LAUNCH_REQUEST.projectId) return LAUNCH_REQUEST.projectId;
    if (LAUNCH_NEW_PROJECT_ID) return LAUNCH_NEW_PROJECT_ID;
    return localStorage.getItem(ACTIVE_KEY) || uid();
  });
  const [projectName, setProjectName] = useState<string>(() => LAUNCH_REQUEST.projectName?.trim() || t("editor.projectName"));
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [clips, setClips] = useState<Clip[]>([]);
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [audioTracks, setAudioTracks] = useState<AudioTrackItem[]>([]);
  const [selectedAudioTrackId, setSelectedAudioTrackId] = useState<string | null>(null);
  const [audioBeats, setAudioBeats] = useState<number[]>([]);
  const [filters, setFilters] = useState<FilterItem[]>([]);
  const [vfx, setVfx] = useState<VfxItem[]>([]);
  const [overlays, setOverlays] = useState<OverlayItem[]>([]);
  const [coverImage, setCoverImage] = useState<string | null>(null);
  const [videoMuted, setVideoMuted] = useState(false);
  const [videoVolume, setVideoVolume] = useState(1);
  const [videoAudioFx, setVideoAudioFx] = useState<AudioFxType>("none");
  const [exportPreset, setExportPreset] = useState<ExportPreset>("full");
  const [captionStyle, setCaptionStyle] = useState<CaptionStyle>({
    font: "Cairo",
    size: 22,
    color: "#ffffff",
    bg: "rgba(0, 0, 0, 0.62)",
    position: "bottom",
    language: "ar",
    animation: "slide-up",
    strokeColor: "#000000",
    strokeWidth: 0,
    shadowColor: "rgba(0, 0, 0, 0.85)",
    shadowBlur: 6,
    lineHeight: 1.35,
    bgRadius: 12,
    bgPadding: 8,
  });

  const hydratedRef = useRef(false);
  const storedFileKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    void purgeExpiredTrash();
  }, []);

  const mediaRef = useRef<MediaItem[]>(media);
  mediaRef.current = media;
  const clipsRef = useRef<Clip[]>(clips);
  clipsRef.current = clips;
  const audioTracksRef = useRef<AudioTrackItem[]>(audioTracks);
  audioTracksRef.current = audioTracks;
  const overlaysRef = useRef<OverlayItem[]>(overlays);
  overlaysRef.current = overlays;
  const captionStyleRef = useRef<CaptionStyle>(captionStyle);
  captionStyleRef.current = captionStyle;

  type Snapshot = {
    clips: Clip[]; captions: Caption[]; filters: FilterItem[]; vfx: VfxItem[];
    overlays: OverlayItem[]; audioTracks: AudioTrackItem[]; captionStyle: CaptionStyle;
  };
  const pastRef = useRef<Snapshot[]>([]);
  const futureRef = useRef<Snapshot[]>([]);
  const presentRef = useRef<Snapshot | null>(null);
  const pendingPrevRef = useRef<Snapshot | null>(null);
  const commitTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const applyingRef = useRef(false);
  const [histVersion, setHistVersion] = useState(0);

  const flushPending = useCallback(() => {
    if (commitTimerRef.current) { clearTimeout(commitTimerRef.current); commitTimerRef.current = undefined; }
    if (pendingPrevRef.current) {
      pastRef.current.push(pendingPrevRef.current);
      if (pastRef.current.length > 60) pastRef.current.shift();
      pendingPrevRef.current = null;
      futureRef.current = [];
    }
  }, []);

  const applySnapshot = useCallback((s: Snapshot) => {
    applyingRef.current = true;
    setClips(s.clips); setCaptions(s.captions); setFilters(s.filters);
    setVfx(s.vfx); setOverlays(s.overlays); setAudioTracks(s.audioTracks);
    setCaptionStyle(s.captionStyle);
    presentRef.current = s;
  }, []);

  const resetHistory = useCallback(() => {
    pastRef.current = []; futureRef.current = [];
    presentRef.current = null; pendingPrevRef.current = null;
    if (commitTimerRef.current) { clearTimeout(commitTimerRef.current); commitTimerRef.current = undefined; }
    setHistVersion((v) => v + 1);
  }, []);

  const undo = useCallback(() => {
    flushPending();
    if (!pastRef.current.length) { toast.info(t("toast.nothingToUndo")); return; }
    const prev = pastRef.current.pop()!;
    if (presentRef.current) futureRef.current.push(presentRef.current);
    applySnapshot(prev);
    setHistVersion((v) => v + 1);
    toast.success(t("toast.undoDone"));
    try { navigator.vibrate?.(8); } catch { /* ignore */ }
  }, [flushPending, applySnapshot]);

  const redo = useCallback(() => {
    flushPending();
    if (!futureRef.current.length) { toast.info(t("toast.nothingToRedo")); return; }
    const next = futureRef.current.pop()!;
    if (presentRef.current) pastRef.current.push(presentRef.current);
    applySnapshot(next);
    setHistVersion((v) => v + 1);
    toast.success(t("toast.redoDone"));
    try { navigator.vibrate?.(8); } catch { /* ignore */ }
  }, [flushPending, applySnapshot]);

  const canUndo = pastRef.current.length > 0 || pendingPrevRef.current != null;
  const canRedo = futureRef.current.length > 0;

  useEffect(() => {
    if (!LAUNCH_REQUEST.projectId && !LAUNCH_NEW_PROJECT_ID && !LAUNCH_REQUEST.openEditor) return;
    if (LAUNCH_REQUEST.projectId || LAUNCH_NEW_PROJECT_ID) {
      localStorage.setItem(ACTIVE_KEY, projectId);
    }
    // Launcher-only parameters must not survive a reload; the active project
    // id is now the source of truth for the next session.
    clearLaunchParams();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (freshStartRef.current) {
      console.log("[MediaContext] freshStart detected, setting hydrated=true");
      hydratedRef.current = true;
      return;
    }
    (async () => {
      console.log("[MediaContext] Starting hydration for projectId:", projectId);
      try {
        const proj = await idbGet<any>(STORE_PROJECTS, projectId);
        if (proj) {
          console.log("[MediaContext] Project found in DB, restoring state...");
          setProjectName(proj.name || t("editor.projectName"));
          setExportPreset(proj.exportPreset || "full");
          setVideoMuted(!!proj.videoMuted);
          setVideoVolume(proj.videoVolume ?? 1);
          setVideoAudioFx(proj.videoAudioFx || "none");
          setCaptions(proj.captions || []);
          setCaptionStyle(proj.captionStyle || captionStyleRef.current);
          setCoverImage(sanitizeCoverUrl(proj.coverImage));
          const { restoredMedia, restoredOverlays, restoredAudio } = await restoreProjectFiles(
            proj,
            storedFileKeysRef.current
          );
          setMedia(restoredMedia);
          setClips(proj.clips || []);
          setFilters(proj.filters || []);
          setVfx(proj.vfx || []);
          setOverlays(restoredOverlays);
          setAudioTracks(restoredAudio);
          console.log("[MediaContext] project state restored successfully.");
        } else {
          console.log("[MediaContext] No project found in DB for this ID.");
        }
      } catch (e) {
        console.warn("[MediaContext] project restore failed:", e);
      } finally {
        hydratedRef.current = true;
        projectRecoveryService.startProjectSession(projectId, projectName);
        console.log("[MediaContext] Hydration process finished.");
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totalDuration = useMemo(
    () => totalTimelineDuration(clips, audioTracks),
    [clips, audioTracks]
  );

  useEffect(() => {
    if (!hydratedRef.current) return;
    const t = setTimeout(async () => {
      try {
        for (const m of media) {
          if (!m.file || isNativeBackedFile(m.file, m)) continue;
          const fileKey = `media:${m.id}`;
          if (!storedFileKeysRef.current.has(fileKey)) {
            await idbPut(STORE_FILES, fileKey, m.file);
            storedFileKeysRef.current.add(fileKey);
          }
        }
        for (const a of audioTracks) {
          if (!a.file || isNativeBackedFile(a.file, a)) continue;
          const fileKey = `audio:${a.id}`;
          if (!storedFileKeysRef.current.has(fileKey)) {
            await idbPut(STORE_FILES, fileKey, a.file);
            storedFileKeysRef.current.add(fileKey);
          }
        }
        for (const o of overlays) {
          if (!o.file || isNativeBackedFile(o.file, o)) continue;
          const fileKey = `overlay:${o.id}`;
          if (!storedFileKeysRef.current.has(fileKey)) {
            await idbPut(STORE_FILES, fileKey, o.file);
            storedFileKeysRef.current.add(fileKey);
          }
        }
        const payload = buildSavedProjectPayload(projectId, {
          name: projectName,
          exportPreset,
          videoMuted,
          videoVolume,
          videoAudioFx,
          captions,
          captionStyle,
          coverImage,
          clips,
          filters,
          vfx,
          overlays,
          media,
          audioTracks,
        });
        const saved = { ...payload };
        await idbPut(STORE_PROJECTS, undefined, saved);
        localStorage.setItem(ACTIVE_KEY, projectId);
        projectRecoveryService.saveSnapshot(projectId, projectName, payload);
        // Mirror metadata to the native launcher. This is best-effort and
        // never blocks the real IndexedDB save above.
        if (Capacitor.isNativePlatform()) {
          const nativeMeta = projectMetaFromRecord(payload);
          if (nativeMeta) void upsertNativeProject(nativeMeta);
        }
      } catch (e) { console.warn("autosave failed", e); }
    }, 600);
    return () => clearTimeout(t);
  }, [projectId, projectName, exportPreset, videoMuted, videoVolume, videoAudioFx, captions, captionStyle, coverImage, clips, media, audioTracks, filters, vfx, totalDuration, overlays]);

  useEffect(() => {
    const snap: Snapshot = { clips, captions, filters, vfx, overlays, audioTracks, captionStyle };
    if (!presentRef.current) { presentRef.current = snap; return; }
    if (applyingRef.current) { applyingRef.current = false; presentRef.current = snap; return; }
    if (!pendingPrevRef.current) pendingPrevRef.current = presentRef.current;
    presentRef.current = snap;
    if (commitTimerRef.current) clearTimeout(commitTimerRef.current);
    commitTimerRef.current = setTimeout(() => {
      if (pendingPrevRef.current) {
        pastRef.current.push(pendingPrevRef.current);
        if (pastRef.current.length > 60) pastRef.current.shift();
        pendingPrevRef.current = null;
        futureRef.current = [];
        commitTimerRef.current = undefined;
        setHistVersion((v) => v + 1);
      }
    }, 450);
  }, [clips, captions, filters, vfx, overlays, audioTracks, captionStyle]);

  const addFiles = useCallback(async (files: FileList | File[]) => {
    const arr = Array.from(files);
    const valid = arr.filter((f) => isValidMediaFile(f));
    if (valid.length === 0) { toast.error(t("toast.selectValidFiles")); return []; }

    const items: MediaItem[] = valid.map((file) => {
      const kind = classifyMediaFile(file);
      const type: MediaType = kind === "video" ? "video" : "image";

      const nativePath = (file as any).nativePath as string | undefined;
      const nativeUri = (file as any).nativeUri as string | undefined;
      const nativeUrl = Capacitor.isNativePlatform()
        ? resolveNativeFileUrl(nativePath, nativeUri)
        : null;
      const url = nativeUrl || URL.createObjectURL(file);

      return {
        id: uid(),
        url,
        type,
        name: file.name,
        size: file.size,
        file,
        duration: type === "video" ? 0 : 5,
        nativePath,
        nativeUri,
      };
    });
    setMedia((prev) => [...prev, ...items]);
    setClips((prev) => [...prev, ...items.map<Clip>((m) => ({ id: uid(), mediaId: m.id, in: 0, out: m.duration || 5 }))]);
    toast.success(t("toast.mediaUploaded", { n: items.length }));
    items.forEach((m) => {
      if (m.type === "video") {
        runMetadataLimited(() => getVideoMetadata(m.file, m.nativePath)).then((meta) => {
          const dur = meta.duration || 5;
          setMedia((prev) => prev.map((x) => (x.id === m.id ? { ...x, duration: dur, width: meta.width, height: meta.height } : x)));
          setClips((prev) => prev.map((c) => c.mediaId === m.id && c.in === 0 && (c.out === 5 || c.out === 0) ? { ...c, out: dur } : c));
        });
        if (m.file) {
          runThumbnailLimited(() => extractVideoFrameThumbnail(m.file)).then((thumb) => {
            if (thumb) {
              setMedia((prev) => prev.map((x) => (x.id === m.id ? { ...x, thumbnail: thumb } : x)));
            }
          });
        }
      } else if (m.type === "image") {
        const img = new Image();
        img.onload = () => {
          setMedia((prev) => prev.map((x) => (x.id === m.id ? { ...x, width: img.naturalWidth, height: img.naturalHeight } : x)));
        };
        img.src = m.url;
      }
    });
    return items;
  }, []);

  const updateMediaItem = useCallback((id: string, patch: Partial<MediaItem>) => {
    setMedia((prev) =>
      prev.map((m) => {
        if (m.id !== id) return m;
        const originalUrl = m.originalUrl || (patch.processedUrl && patch.processedUrl !== m.url ? m.url : undefined);
        return {
          ...m,
          ...patch,
          ...(originalUrl ? { originalUrl } : {}),
        };
      })
    );
  }, []);

  const removeMedia = useCallback((id: string) => {
    setMedia((prev) => { const item = prev.find((m) => m.id === id); if (item) URL.revokeObjectURL(item.url); return prev.filter((m) => m.id !== id); });
    setClips((prev) => prev.filter((c) => c.mediaId !== id));
    const fileKey = `media:${id}`;
    storedFileKeysRef.current.delete(fileKey);
    idbDel(STORE_FILES, fileKey).catch(() => {});
  }, []);

  const clearMedia = useCallback(() => {
    setMedia((prev) => { prev.forEach((m) => URL.revokeObjectURL(m.url)); return []; });
    setClips([]); setCaptions([]);
  }, []);

  const splitClipAt = useCallback((clipId: string, localTime: number) => {
    setClips((prev) => {
      const idx = prev.findIndex((c) => c.id === clipId);
      if (idx === -1) return prev;
      const c = prev[idx];
      const splitAt = c.in + localTime;
      if (splitAt <= c.in + 0.05 || splitAt >= c.out - 0.05) { toast.error(t("toast.splitTooClose")); return prev; }

      // Partition keyframes between left and right clips
      const leftKeyframes = (c.keyframes || []).filter((k) => k.time <= localTime);
      const rightKeyframes = (c.keyframes || [])
        .filter((k) => k.time > localTime)
        .map((k) => ({ ...k, time: Math.max(0, k.time - localTime) }));

      const left: Clip = { 
        ...c, 
        out: splitAt,
        transitionOut: undefined,
        keyframes: leftKeyframes.length > 0 ? leftKeyframes : undefined,
      };
      const right: Clip = { 
        id: uid(), 
        mediaId: c.mediaId, 
        in: splitAt, 
        out: c.out, 
        speed: c.speed, 
        scale: c.scale, 
        panX: c.panX, 
        panY: c.panY, 
        flipH: c.flipH, 
        flipV: c.flipV,
        rotation: c.rotation,
        opacity: c.opacity,
        volume: c.volume,
        transitionIn: undefined, // New cut point starts clean with the cut indicator
        transitionOut: c.transitionOut,
        keyframes: rightKeyframes.length > 0 ? rightKeyframes : undefined,
      };
      const next = [...prev]; 
      next.splice(idx, 1, left, right);
      toast.success(t("toast.splitDone"));
      return next;
    });
  }, []);

  const addFreezeFrameAt = useCallback((time: number, frameDataUrl: string, duration: number = 3.0) => {
    const freezeMediaId = uid();
    const freezeMediaItem: MediaItem = {
      id: freezeMediaId,
      file: new File([], `freeze_frame_${Math.round(time)}s.png`, { type: "image/png" }),
      url: frameDataUrl,
      type: "image",
      size: 0,
      duration: duration,
      name: `توقف عند ${time.toFixed(1)}s`,
    };

    setMedia((prev) => [...prev, freezeMediaItem]);

    setClips((prev) => {
      let acc = 0;
      let targetIdx = -1;
      let targetClip: Clip | null = null;
      let localSplitTime = 0;

      for (let i = 0; i < prev.length; i++) {
        const c = prev[i];
        const len = clipTimelineLen(c);
        if (time >= acc && time <= acc + len) {
          targetIdx = i;
          targetClip = c;
          localSplitTime = clipSourceOffsetAtTimeline(c, time - acc);
          break;
        }
        acc += len;
      }

      const freezeClip: Clip = {
        id: uid(),
        mediaId: freezeMediaId,
        in: 0,
        out: duration,
      };

      if (targetIdx !== -1 && targetClip) {
        const splitAt = targetClip.in + localSplitTime;
        if (splitAt <= targetClip.in + 0.05) {
          const next = [...prev];
          next.splice(targetIdx, 0, freezeClip);
          return next;
        }
        if (splitAt >= targetClip.out - 0.05) {
          const next = [...prev];
          next.splice(targetIdx + 1, 0, freezeClip);
          return next;
        }
        const leftClip: Clip = { ...targetClip, out: splitAt };
        const rightClip: Clip = {
          id: uid(),
          mediaId: targetClip.mediaId,
          in: splitAt,
          out: targetClip.out,
          speed: targetClip.speed,
          scale: targetClip.scale,
          panX: targetClip.panX,
          panY: targetClip.panY,
          flipH: targetClip.flipH,
          flipV: targetClip.flipV,
        };
        const next = [...prev];
        next.splice(targetIdx, 1, leftClip, freezeClip, rightClip);
        return next;
      } else {
        return [...prev, freezeClip];
      }
    });

    toast.success("تم إضافة لقطة التوقف (3 ثوانٍ) كصورة داخل المسار بنجاح!");
  }, []);

  const resolveTimelineTime = useCallback(
    (t: number) => resolveTimelineTimeCore(clipsRef.current, t),
    []
  );

  const splitTrackAt = useCallback((trackType: "video" | "audio" | "caption" | "filter" | "vfx" | "overlay", time: number) => {
    let success = false;
    if (trackType === "video") {
      const r = resolveTimelineTime(time);
      if (!r) { toast.error(t("toast.noClipAtPlayhead")); return false; }
      const localTime = r.mediaTime - r.clip.in;
      const c = r.clip;
      const splitAt = c.in + localTime;
      if (splitAt <= c.in + 0.05 || splitAt >= c.out - 0.05) { toast.error(t("toast.splitTooClose")); return false; }
      setClips((prev) => {
        const idx = prev.findIndex((x) => x.id === c.id);
        if (idx === -1) return prev;
        const left: Clip = { ...c, out: splitAt };
        const right: Clip = { id: uid(), mediaId: c.mediaId, in: splitAt, out: c.out, speed: c.speed, scale: c.scale, panX: c.panX, panY: c.panY, flipH: c.flipH, flipV: c.flipV };
        const next = [...prev]; next.splice(idx, 1, left, right);
        return next;
      });
      success = true;
    } else if (trackType === "audio") {
      setAudioTracks((prev) => {
        const active = prev.filter((a) => time > a.start && time < a.start + a.duration);
        if (!active.length) return prev;
        const next = [...prev];
        for (const track of active) {
          const idx = next.findIndex((x) => x.id === track.id);
          if (idx === -1) continue;
          const dt = time - track.start;
          if (dt <= 0.05 || dt >= track.duration - 0.05) continue;
          const left: AudioTrackItem = { ...track, duration: dt };
          const right: AudioTrackItem = { ...track, id: uid(), start: time, offset: track.offset + dt, duration: track.duration - dt };
          next.splice(idx, 1, left, right);
          success = true;
        }
        return next;
      });
    } else if (trackType === "caption") {
      setCaptions((prev) => {
        const active = prev.filter((c) => time > c.start && time < c.end);
        if (!active.length) return prev;
        const next = [...prev];
        for (const cap of active) {
          const idx = next.findIndex((x) => x.id === cap.id);
          if (idx === -1) continue;
          if (time - cap.start <= 0.05 || cap.end - time <= 0.05) continue;
          const left: Caption = { ...cap, end: time };
          const right: Caption = { ...cap, id: uid(), start: time };
          next.splice(idx, 1, left, right);
          success = true;
        }
        return next;
      });
    } else if (trackType === "filter") {
      setFilters((prev) => {
        const active = prev.filter((f) => time > f.start && time < f.end);
        if (!active.length) return prev;
        const next = [...prev];
        for (const filt of active) {
          const idx = next.findIndex((x) => x.id === filt.id);
          if (idx === -1) continue;
          if (time - filt.start <= 0.05 || filt.end - time <= 0.05) continue;
          const left: FilterItem = { ...filt, end: time };
          const right: FilterItem = { ...filt, id: uid(), start: time };
          next.splice(idx, 1, left, right);
          success = true;
        }
        return next;
      });
    } else if (trackType === "vfx") {
      setVfx((prev) => {
        const active = prev.filter((v) => time > v.start && time < v.end);
        if (!active.length) return prev;
        const next = [...prev];
        for (const item of active) {
          const idx = next.findIndex((x) => x.id === item.id);
          if (idx === -1) continue;
          if (time - item.start <= 0.05 || item.end - time <= 0.05) continue;
          const left: VfxItem = { ...item, end: time };
          const right: VfxItem = { ...item, id: uid(), start: time };
          next.splice(idx, 1, left, right);
          success = true;
        }
        return next;
      });
    } else if (trackType === "overlay") {
      setOverlays((prev) => {
        const active = prev.filter((o) => time > o.start && time < o.end);
        if (!active.length) return prev;
        const next = [...prev];
        for (const item of active) {
          const idx = next.findIndex((x) => x.id === item.id);
          if (idx === -1) continue;
          if (time - item.start <= 0.05 || item.end - time <= 0.05) continue;
          const left: OverlayItem = { ...item, end: time };
          const right: OverlayItem = { ...item, id: uid(), start: time };
          next.splice(idx, 1, left, right);
          success = true;
        }
        return next;
      });
    }

    if (success) {
      toast.success(t("toast.splitDone"));
      try { navigator.vibrate?.(12); } catch {}
      return true;
    } else {
      toast.error(t("toast.noClipAtPlayhead"));
      return false;
    }
  }, [resolveTimelineTime]);

  const trimClip = useCallback((clipId: string, edge: "in" | "out", newValue: number) => {
    setClips((prev) => prev.map((c) => {
      if (c.id !== clipId) return c;
      const mediaItem = mediaRef.current.find((m) => m.id === c.mediaId);
      const isVideo = mediaItem && mediaItem.type === "video";
      const maxSourceDuration = isVideo && mediaItem.duration > 0 ? mediaItem.duration : Infinity;

      if (edge === "in") {
        const clampedIn = Math.max(0, Math.min(newValue, c.out - 0.1));
        return { ...c, in: clampedIn };
      } else {
        const clampedOut = Math.max(c.in + 0.1, Math.min(newValue, maxSourceDuration));
        return { ...c, out: clampedOut };
      }
    }));
  }, []);

  const removeClip = useCallback((clipId: string) => {
    setClips((prev) => prev.filter((c) => c.id !== clipId));
    triggerHapticTick("medium");
  }, []);

  const moveClip = useCallback((clipId: string, targetIndex: number) => {
    setClips((prev) => {
      const from = prev.findIndex((c) => c.id === clipId);
      if (from === -1) return prev;
      const clamped = Math.max(0, Math.min(prev.length - 1, targetIndex));
      if (clamped === from) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(clamped, 0, moved);
      return next;
    });
  }, []);

  const setClipSpeed = useCallback((clipId: string, speed: number) => {
    setClips((prev) => prev.map((c) => (c.id === clipId ? { ...c, speed } : c)));
  }, []);

  const setTransition = useCallback((clipId: string, transition: Transition) => {
    setClips((prev) => prev.map((c) => (c.id === clipId ? { ...c, transitionIn: transition } : c)));
  }, []);

  const setTransitionOut = useCallback((clipId: string, transition: Transition) => {
    setClips((prev) => prev.map((c) => (c.id === clipId ? { ...c, transitionOut: transition } : c)));
  }, []);

  const updateCaption = useCallback((id: string, patch: Partial<Caption>) => {
    setCaptions((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }, []);
  const removeCaption = useCallback((id: string) => { setCaptions((prev) => prev.filter((c) => c.id !== id)); }, []);

  const addAudioTrack = useCallback((t_param: Omit<AudioTrackItem, "id">) => {
    const id = uid();
    const color = t_param.color || trackColors[Math.floor(Math.random() * trackColors.length)];
    setAudioTracks((prev) => [...prev, { ...t_param, id, color }]);
    setSelectedAudioTrackId(id);
    toast.success(t("toast.audioAdded"));
    return id;
  }, []);
  const updateAudioTrack = useCallback((id: string, patch: Partial<AudioTrackItem>) => {
    setAudioTracks((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
  }, []);
  const removeAudioTrack = useCallback((id: string) => {
    setAudioTracks((prev) => {
      const t_track = prev.find((a) => a.id === id);
      if (t_track) URL.revokeObjectURL(t_track.url);
      const remaining = prev.filter((a) => a.id !== id);
      return remaining;
    });
    setSelectedAudioTrackId((prev) => (prev === id ? null : prev));
    setAudioBeats([]);
    const fileKey = `audio:${id}`;
    storedFileKeysRef.current.delete(fileKey);
    idbDel(STORE_FILES, fileKey).catch(() => {});
  }, []);

  const newProject = useCallback(() => {
    console.log("[MediaContext] newProject called. Resetting state...");
    mediaRef.current.forEach((m) => URL.revokeObjectURL(m.url));
    audioTracksRef.current.forEach((a) => URL.revokeObjectURL(a.url));
    // Drop every project-scoped cache (frame cache, decoder pool, …) before the
    // next project allocates its own.
    releaseProjectResources();
    const id = uid();
    console.log("[MediaContext] New Project ID generated:", id);
    freshStartRef.current = true; hydratedRef.current = true;
    setProjectId(id); setProjectName(t("editor.projectName"));
    setMedia([]); setClips([]); setCaptions([]); setAudioTracks([]);
    setFilters([]); setVfx([]); setOverlays([]); setCoverImage(null);
    setVideoMuted(false); setVideoVolume(1); setVideoAudioFx("none"); setExportPreset("full");
    localStorage.setItem(ACTIVE_KEY, id);
    resetHistory();
    console.log("[MediaContext] project reset completed.");
  }, [resetHistory]);

  const createNewProjectWithFiles = useCallback(async (files: FileList | File[]) => {
    const valid = Array.from(files).filter((f) => isValidMediaFile(f));
    if (valid.length === 0) {
      toast.error(t("toast.selectValidFiles"));
      return [];
    }
    newProject();
    return await addFiles(valid);
  }, [newProject, addFiles]);

  const loadProject = useCallback(async (id: string) => {
    const proj = await idbGet<any>(STORE_PROJECTS, id);
    if (!proj) return false;
    const missing: Array<{ name: string; size?: number; fileKey: string }> = [];
    for (const source of [...(proj.media || []), ...(proj.audioTracks || []), ...(proj.overlays || [])]) {
      if (source.fileKey && !source.nativePath && !source.nativeUri && !await idbGet<Blob>(STORE_FILES, source.fileKey)) {
        missing.push(source);
      }
    }
    if (missing.length) {
      toast.info(getLang() === "en" ? "Select this project's original files from your device" : "اختر ملفات المشروع الأصلية من جهازك؛ الفيديوهات غير مرفوعة إلى لوفبل");
      const originals = await selectProjectOriginals(missing);
      if (!originals) return false;
      for (const [key, file] of originals) await idbPut(STORE_FILES, key, file);
    }
    await idbPut(STORE_PROJECTS, undefined, proj);
    mediaRef.current.forEach((m) => URL.revokeObjectURL(m.url));
    audioTracksRef.current.forEach((a) => URL.revokeObjectURL(a.url));
    overlaysRef.current.forEach((o) => { if (o.file) URL.revokeObjectURL(o.url); });
    releaseProjectResources();
    setProjectId(id); localStorage.setItem(ACTIVE_KEY, id);
    setProjectName(proj.name || t("editor.projectName"));
    setExportPreset(proj.exportPreset || "full");
    setVideoMuted(!!proj.videoMuted); setVideoVolume(proj.videoVolume ?? 1);
    setVideoAudioFx(proj.videoAudioFx || "none");
    setCaptions(proj.captions || []); setCaptionStyle(proj.captionStyle || captionStyleRef.current);
    setCoverImage(sanitizeCoverUrl(proj.coverImage));
    const { restoredMedia, restoredOverlays, restoredAudio } = await restoreProjectFiles(
      proj,
      storedFileKeysRef.current
    );
    setMedia(restoredMedia); setClips(proj.clips || []);
    setFilters(proj.filters || []);
    setVfx(proj.vfx || []);
    setOverlays(restoredOverlays);
    setAudioTracks(restoredAudio); resetHistory();
    toast.success(t("toast.projectLoaded"));
    return true;
  }, [resetHistory]);

  const listProjects = useCallback(async (): Promise<ProjectMeta[]> => {
    const localAll = await idbAll<any>(STORE_PROJECTS);
    const localProjects: ProjectMeta[] = localAll.map((p) => {
      const cover = sanitizeCoverUrl(p.coverImage || p.cover_image);
      return {
        id: p.id, name: p.name, updatedAt: p.updatedAt || 0,
        duration: (p.clips || []).reduce((acc: number, c: any) => acc + clipTimelineLen(c), 0),
        preset: p.exportPreset || "full",
        coverImage: cover,
      };
    });
    return localProjects.sort((a, b) => b.updatedAt - a.updatedAt);
  }, []);

  // Keep the native launcher's metadata mirror in step with IndexedDB. Runs
  // once after hydration so a cold start shows every saved project. The short
  // delay lets the initial autosave settle before the full snapshot lands.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const projects = await listProjects();
        if (!cancelled) await syncNativeProjectIndex(projects);
      } catch (error) {
        console.warn("[ProjectIndex] initial sync failed:", error);
      }
    }, 1_200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [listProjects]);

  const deleteProject = useCallback(async (id: string) => {
    const proj = await idbGet<any>(STORE_PROJECTS, id);
    if (proj) {
      const fileKeys = new Set<string>();
      for (const m of proj.media || []) {
        if (m?.fileKey) fileKeys.add(m.fileKey);
      }
      for (const a of proj.audioTracks || []) {
        if (a?.fileKey) fileKeys.add(a.fileKey);
      }
      for (const o of proj.overlays || []) {
        if (o?.fileKey) fileKeys.add(o.fileKey);
      }
      for (const fileKey of fileKeys) {
        await idbDel(STORE_FILES, fileKey);
        storedFileKeysRef.current.delete(fileKey);
      }
    }
    await idbDel(STORE_PROJECTS, id);
    await removeNativeProject(id);
    toast.success(t("toast.projectDeleted"));
  }, []);

  const trashProject = useCallback(async (id: string): Promise<boolean> => {
    try {
      const isActive = id === projectId;
      const ok = await moveProjectToTrash(id);
      if (!ok) {
        toast.error(getLang() === "en" ? "Project not found" : "لم يتم العثور على المشروع");
        return false;
      }
      await removeNativeProject(id);
      if (isActive) newProject();
      toast.success(getLang() === "en" ? "Moved to trash" : "تم النقل إلى سلة المهملات");
      return true;
    } catch (err) {
      console.error("[MediaContext] trashProject failed:", err);
      toast.error(getLang() === "en" ? "Could not move project to trash" : "تعذر نقل المشروع إلى سلة المهملات");
      return false;
    }
  }, [projectId, newProject]);

  const listTrash = useCallback(async (): Promise<TrashedProject[]> => {
    const records = await listTrashRecords();
    return records.map((rec) => {
      const raw = rec.project || {};
      const meta = projectMetaFromRecord(raw);
      const clipsDuration = (raw.clips || []).reduce(
        (acc: number, c: any) => acc + clipTimelineLen(c),
        0
      );
      return {
        id: rec.id,
        name: raw.name || meta?.name || "Untitled",
        updatedAt: raw.updatedAt || rec.trashedAt,
        duration: meta?.duration ?? clipsDuration,
        preset: (raw.exportPreset as ExportPreset) || meta?.preset || "full",
        coverImage: sanitizeCoverUrl(raw.coverImage || raw.cover_image),
        trashedAt: rec.trashedAt,
      };
    });
  }, []);

  const restoreTrash = useCallback(async (id: string): Promise<boolean> => {
    try {
      const project = await restoreProjectFromTrash(id);
      if (!project) {
        toast.error(getLang() === "en" ? "Could not restore project" : "تعذر استعادة المشروع");
        return false;
      }
      if (Capacitor.isNativePlatform()) {
        const meta = projectMetaFromRecord(project);
        if (meta) void upsertNativeProject(meta);
      }
      toast.success(getLang() === "en" ? "Project restored" : "تمت استعادة المشروع");
      return true;
    } catch (err) {
      console.error("[MediaContext] restoreTrash failed:", err);
      toast.error(getLang() === "en" ? "Could not restore project" : "تعذر استعادة المشروع");
      return false;
    }
  }, []);

  const deleteTrashForever = useCallback(async (id: string): Promise<boolean> => {
    try {
      const ok = await deleteProjectForever(id);
      if (!ok) {
        toast.error(getLang() === "en" ? "Could not delete project" : "تعذر حذف المشروع");
        return false;
      }
      toast.success(getLang() === "en" ? "Deleted forever" : "تم الحذف نهائياً");
      return true;
    } catch (err) {
      console.error("[MediaContext] deleteTrashForever failed:", err);
      toast.error(getLang() === "en" ? "Could not delete project" : "تعذر حذف المشروع");
      return false;
    }
  }, []);

  const duplicateProject = useCallback(async (id: string): Promise<string | null> => {
    try {
      const copy = await duplicateProjectRecord(id, getLang() === "en" ? "Copy" : "نسخة");
      if (!copy) {
        toast.error(getLang() === "en" ? "Failed to duplicate project" : "تعذر تكرار المشروع");
        return null;
      }
      if (Capacitor.isNativePlatform()) {
        const meta = projectMetaFromRecord(copy);
        if (meta) void upsertNativeProject(meta);
      }
      toast.success(getLang() === "en" ? "Project duplicated successfully" : "تم نسخ وتكرار المشروع بنجاح");
      return copy.id as string;
    } catch (err) {
      console.error("[MediaContext] duplicateProject failed:", err);
      toast.error(getLang() === "en" ? "Failed to duplicate project" : "فشل تكرار المشروع");
      return null;
    }
  }, []);

  const renameProject = useCallback(async (id: string, name: string): Promise<boolean> => {
    const trimmed = String(name || "").trim();
    if (!trimmed) return false;
    try {
      const updated = await renameProjectRecord(id, trimmed);
      if (!updated) {
        toast.error(getLang() === "en" ? "Failed to rename project" : "تعذر إعادة تسمية المشروع");
        return false;
      }
      if (id === projectId) setProjectName(updated.name);
      if (Capacitor.isNativePlatform()) {
        const meta = projectMetaFromRecord(updated);
        if (meta) void upsertNativeProject(meta);
      }
      return true;
    } catch (err) {
      console.error("[MediaContext] renameProject failed:", err);
      toast.error(getLang() === "en" ? "Failed to rename project" : "تعذر إعادة تسمية المشروع");
      return false;
    }
  }, [projectId]);

  const getMediaById = useCallback((id: string) => mediaRef.current.find((m) => m.id === id), []);

  const splitClipsAtBeats = useCallback((beats: number[]) => {
    if (!beats.length) return;
    setClips((prev) => {
      const out: Clip[] = [];
      let acc = 0;
      for (const c of prev) {
        const len = clipTimelineLen(c);
        const cutOffsets = beats
          .filter((b) => b > acc + 0.1 && b < acc + len - 0.1)
          .map((b) => c.in + clipSourceOffsetAtTimeline(c, b - acc))
          .sort((a, b) => a - b);
        if (!cutOffsets.length) { out.push(c); acc += len; continue; }

        const bounds = [c.in, ...cutOffsets, c.out];
        for (let i = 0; i < bounds.length - 1; i++) {
          const childIn = bounds[i];
          const childOut = bounds[i + 1];
          if (childOut - childIn < 1e-3) continue;
          const child: Clip = {
            ...c,
            id: uid(),
            in: childIn,
            out: childOut,
            // Keyframe times are clip-local; carrying them over would pin the
            // same animation to every slice.
            keyframes: undefined,
            speedCurve: remapSpeedCurve(c.speedCurve, c, { in: childIn, out: childOut }),
          };
          if (i > 0) delete child.transitionIn;
          if (i < bounds.length - 2) delete child.transitionOut;
          out.push(child);
        }
        acc += len;
      }
      toast.success(t("smartCut.done", { n: beats.length }));
      return out;
    });
  }, []);

  const applySmartTemplate = useCallback((tpl: import("@/lib/smartTemplates").SmartTemplate) => {
    const currentClips = clipsRef.current;
    const dur = currentClips.reduce((acc, c) => acc + clipTimelineLen(c), 0);
    if (currentClips.length === 0 || dur <= 0) { toast.error(t("toast.addMediaFirst")); return false; }
    const style = buildSmartTemplateStyle(tpl, dur);
    setFilters(style.filters);
    setVfx(style.vfx);
    if (tpl.transition !== "none") {
      const transitionDuration = tpl.transitionDuration ?? 0.5;
      setClips((prev) => prev.map((c, i) => (i === 0 ? c : { ...c, transitionIn: { type: tpl.transition, duration: transitionDuration } })));
    }
    setCaptionStyle((s) => ({ ...s, ...style.captionStyle }));
    setOverlays((prev) => [...prev.filter((o) => !o.id.startsWith("tplmg-")), ...style.overlays]);
    if (tpl.segmentSec > 0) {
      const beats: number[] = [];
      for (let t = tpl.segmentSec; t < dur - 0.2; t += tpl.segmentSec) beats.push(t);
      if (beats.length) splitClipsAtBeats(beats);
    }
    toast.success(t("toast.templateApplied", { name: tpl.name }));
    return true;
  }, [splitClipsAtBeats]);

  const addFilter = useCallback((f: Omit<FilterItem, "id">) => { setFilters((prev) => [...prev, { ...f, id: uid() }]); }, []);
  const updateFilter = useCallback((id: string, patch: Partial<FilterItem>) => { setFilters((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f))); }, []);
  const removeFilter = useCallback((id: string) => { setFilters((prev) => prev.filter((f) => f.id !== id)); }, []);
  const addVfx = useCallback((v: Omit<VfxItem, "id">) => { setVfx((prev) => [...prev, { ...v, id: uid() }]); }, []);
  const updateVfx = useCallback((id: string, patch: Partial<VfxItem>) => { setVfx((prev) => prev.map((v) => (v.id === id ? { ...v, ...patch } : v))); }, []);
  const removeVfx = useCallback((id: string) => { setVfx((prev) => prev.filter((v) => v.id !== id)); }, []);

  const addOverlay = useCallback(async (file: File): Promise<string> => {
    const id = uid();
    const nativePath = (file as any).nativePath as string | undefined;
    const nativeUri = (file as any).nativeUri as string | undefined;
    const nativeUrl = Capacitor.isNativePlatform() ? resolveNativeFileUrl(nativePath, nativeUri) : null;
    const url = nativeUrl || URL.createObjectURL(file);
    const kind = classifyMediaFile(file);
    const type: "image" | "video" =
      kind === "video" || (file.type || "").toLowerCase().startsWith("video/") ? "video" : "image";
    // Video overlays are audible by default (muted only when the user explicitly mutes them).
    const item: OverlayItem = {
      id, url, type, name: file.name, file, start: 0, end: 3, x: 50, y: 50, scale: 0.4, opacity: 1,
      rotation: 0, blend: "normal", brightness: 1,
      ...(nativePath ? { nativePath } : {}),
      ...(nativeUri ? { nativeUri } : {}),
      ...(type === "video" ? { muted: false, volume: 1 } : {}),
    };
    setOverlays((prev) => [...prev, item]);
    toast.success(t("toast.overlayAdded"));
    return id;
  }, []);
  const updateOverlay = useCallback((id: string, patch: Partial<OverlayItem>) => { setOverlays((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o))); }, []);
  const removeOverlay = useCallback((id: string) => {
    setOverlays((prev) => {
      const item = prev.find((o) => o.id === id);
      if (item) {
        const url = item.url;
        const sharedWithMedia = mediaRef.current.some(
          (m) => m.url === url || m.processedUrl === url || m.originalUrl === url
        );
        const sharedWithAudio = audioTracksRef.current.some((a) => a.url === url);
        const sharedWithOverlay = prev.some((o) => o.id !== id && o.url === url);
        if (url.startsWith("blob:") && !sharedWithMedia && !sharedWithAudio && !sharedWithOverlay) {
          URL.revokeObjectURL(url);
        }
      }
      return prev.filter((o) => o.id !== id);
    });
    const fileKey = `overlay:${id}`;
    storedFileKeysRef.current.delete(fileKey);
    idbDel(STORE_FILES, fileKey).catch(() => {});
  }, []);

  const contextValue = useMemo<MediaContextType>(() => ({
    media, clips, captions, captionStyle, audioTracks, videoMuted, videoVolume, videoAudioFx,
    exportPreset, projectName, projectId,
    filters, vfx, overlays,
    addFiles, updateMediaItem, removeMedia, clearMedia,
    setClips, splitClipAt, splitTrackAt, trimClip, removeClip, moveClip, setClipSpeed, setTransition, setTransitionOut,
    setFilters, setVfx, setOverlays,
    coverImage, setCoverImage,
    audioBeats, setAudioBeats,
    selectedAudioTrackId, setSelectedAudioTrackId,
    setCaptions, updateCaption, removeCaption, setCaptionStyle,
    setAudioTracks,
    addAudioTrack, updateAudioTrack, removeAudioTrack, setVideoMuted, setVideoVolume, setVideoAudioFx,
    addFilter, updateFilter, removeFilter,
    addVfx, updateVfx, removeVfx,
    addOverlay, updateOverlay, removeOverlay,
    setExportPreset, setProjectName, newProject, createNewProjectWithFiles, loadProject, listProjects, deleteProject,
    trashProject, listTrash, restoreTrash, deleteTrashForever, duplicateProject, renameProject,
    totalDuration, getMediaById, resolveTimelineTime, splitClipsAtBeats,
    applySmartTemplate, addFreezeFrameAt,
    undo, redo, canUndo, canRedo,
  }), [
    media, clips, captions, captionStyle, audioTracks, videoMuted, videoVolume, videoAudioFx,
    exportPreset, projectName, projectId,
    filters, vfx, overlays,
    addFiles, updateMediaItem, removeMedia, clearMedia,
    splitClipAt, splitTrackAt, trimClip, removeClip, moveClip, setClipSpeed, setTransition, setTransitionOut,
    coverImage, audioBeats, selectedAudioTrackId,
    updateCaption, removeCaption,
    addAudioTrack, updateAudioTrack, removeAudioTrack,
    addFilter, updateFilter, removeFilter,
    addVfx, updateVfx, removeVfx,
    addOverlay, updateOverlay, removeOverlay,
    newProject, createNewProjectWithFiles, loadProject, listProjects, deleteProject,
    trashProject, listTrash, restoreTrash, deleteTrashForever, duplicateProject, renameProject,
    totalDuration, getMediaById, resolveTimelineTime, splitClipsAtBeats,
    applySmartTemplate, addFreezeFrameAt,
    undo, redo, canUndo, canRedo, histVersion,
  ]);

  return (
    <MediaContext.Provider value={contextValue}>
      {children}
    </MediaContext.Provider>
  );
};

export const useMedia = () => {
  const ctx = useContext(MediaContext);
  if (!ctx) throw new Error("useMedia must be used within MediaProvider");
  return ctx;
};
