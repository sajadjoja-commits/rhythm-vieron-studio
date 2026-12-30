import { useEffect, useRef, useState, useCallback, useMemo, lazy, Suspense } from "react";
import {
  ArrowRight, Play, Pause, PauseCircle, Scissors, Type, Music, Sparkles, Ratio, Download,
  Image as ImageIcon, Video, Plus, Wand2, Loader2, Palette, Activity, Layers,
  Gauge, Zap, Clapperboard, Undo2, Redo2, Eye, EyeOff, RotateCw, Diamond, Minus, Trash2, Maximize2, Minimize2,
  ChevronLeft, X, Volume2, VolumeX, CircleDot, Bot,
} from "lucide-react";
import { useMedia, TransitionType, Clip, interpolateKeyframes, clipSpeedAtTimeline, clipTimelineLen, OverlayItem, MediaItem } from "@/context/MediaContext";
import { computeVfxState } from "@/lib/vfxEngine";
import { hasMask, maskDataUrl, getEffectiveMask, type MaskConfig } from "@/lib/maskEngine";
import MaskFreeformOverlay from "@/components/editor/MaskFreeformOverlay";
import MediaPicker from "@/components/MediaPicker";
import Timeline from "@/components/editor/Timeline";
import SpeedPanel from "@/components/editor/SpeedPanel";
import SmartCutOverlay from "@/components/editor/SmartCutOverlay";
import CoverPicker from "@/components/editor/CoverPicker";
import TransitionPanel from "@/components/editor/TransitionPanel";
import CaptionOverlay from "@/components/editor/CaptionOverlay";
import CaptionTimeline from "@/components/editor/CaptionTimeline";
import TransitionFx from "@/components/editor/TransitionFx";
import AudioTimeline from "@/components/editor/AudioTimeline";
import AudioPlayback from "@/components/editor/AudioPlayback";
import FilterTimeline from "@/components/editor/FilterTimeline";
import VfxTimeline from "@/components/editor/VfxTimeline";
import OverlayTimeline from "@/components/editor/OverlayTimeline";
import InteractiveOverlay from "@/components/editor/InteractiveOverlay";
import CropOverlay from "@/components/editor/CropOverlay";
import { PanelErrorBoundary, PanelFallback } from "@/components/PanelErrorBoundary";

// Heavy editor panels are loaded on demand so startup and playback stay light.
const MaskPanel = lazy(() => import("@/components/editor/MaskPanel"));
const CaptionPanel = lazy(() => import("@/components/editor/CaptionPanel"));
const MusicPanel = lazy(() => import("@/components/editor/MusicPanel"));
const FilterPanel = lazy(() => import("@/components/editor/FilterPanel"));
const VfxPanel = lazy(() => import("@/components/editor/VfxPanel"));
const OverlayPanel = lazy(() => import("@/components/editor/OverlayPanel"));
const MotionPanel = lazy(() => import("@/components/editor/MotionPanel"));
const ExportDialog = lazy(() => import("@/components/editor/ExportDialog"));
const PublishTemplateDialog = lazy(() => import("@/components/editor/PublishTemplateDialog"));
const AIToolsPanel = lazy(() =>
  import("@/components/editor/AIToolsPanel").then((m) => ({ default: m.AIToolsPanel }))
);
const AgentPanel = lazy(() => import("@/components/editor/AgentPanel"));
const RatioPanel = lazy(() => import("@/components/editor/RatioPanel"));
import { toast } from "sonner";
import { playSfx } from "@/lib/soundFx";
import { attachFxChain } from "@/lib/audioFx";
import { analyzeBeats, analyzeBeatsFromUrl, getAudioContext } from "@/lib/audioAnalysis";
import { t, getLang, isRTL } from "@/lib/i18n";
import { VireonLogo } from "@/components/VireonLogo";
import { ASPECT_RATIOS, findClosestRatioIndex } from "@/lib/aspectRatios";
import { VideoJobManager, VideoMemoryManager, PreviewIntegrationError } from "@/ai/video";
import { verifyProcessedVideoSource } from "@/lib/processedVideoPreview";
import { readLaunchRequest } from "@/lib/native/launchProject";
import { callNative } from "@/lib/native";
import { registerEditorCommandHandler, isEditorPanelCommand } from "@/lib/native/editorCommands";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  getPreviewAutoGain,
  usePreviewAudioInfo,
  usePreviewAudioInfos,
} from "@/lib/audio/previewAudioAnalysis";
import {
  mapSpeechIntervalsToTimeline,
  mergeIntervals,
  MAX_TRACK_BOOST_DB,
  type TimeInterval,
} from "@/lib/audio/mixPlan";

interface EditorScreenProps {
  onBack: () => void;
}

type Tool = "transition" | "caption" | "music" | "filter" | "vfx" | "ratio" | "overlay" | "motion" | "speed" | "cover" | "ai" | "agent" | "keyframe" | "mask" | null;

// Snapshot of the validated native launch query (creation defaults + deep links).
const NATIVE_LAUNCH = readLaunchRequest();

// Which timeline track is focused — determines which handles are visible
type FocusedTrack = "video" | "caption" | "audio" | "filter" | "vfx" | "overlay" | null;

const EditorScreen = ({ onBack }: EditorScreenProps) => {
  const {
    media = [], clips = [], totalDuration, getMediaById, resolveTimelineTime,
    audioTracks = [], selectedAudioTrackId, setSelectedAudioTrackId, videoMuted, videoVolume, videoAudioFx, projectName, setProjectName,
    splitClipsAtBeats, filters = [], vfx = [], overlays = [], setAudioBeats, updateOverlay, setOverlays,
    splitTrackAt, addFreezeFrameAt, coverImage, undo, redo, canUndo, canRedo, setClips,
    captions = [], captionStyle, setCaptions, updateCaption, setFilters, setVfx, updateAudioTrack, updateMediaItem,
    removeClip, removeCaption, removeAudioTrack, removeFilter, removeVfx, removeOverlay,
    setVideoMuted,
  } = useMedia();
  const [isPlaying, setIsPlaying] = useState(false);
  const [isFreeformMaskDraw, setIsFreeformMaskDraw] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [showSmartCut, setShowSmartCut] = useState(false);
  const [activeRatio, setActiveRatio] = useState(() => {
    const idx = ASPECT_RATIOS.findIndex((r) => r.id === NATIVE_LAUNCH.aspect);
    return idx >= 0 ? idx : 0;
  });
  const [userHasSetRatio, setUserHasSetRatio] = useState(NATIVE_LAUNCH.aspect != null);
  const [showSafeZones, setShowSafeZones] = useState(false);
  const [fitMode, setFitMode] = useState<"contain" | "cover" | "blur">("contain");
  const [tool, setTool] = useState<Tool>(null);
  const closeTool = useCallback(() => setTool(null), []);
  const [focusedTrack, setFocusedTrack] = useState<FocusedTrack>(null);
  const [transitionClipId, setTransitionClipId] = useState<string | null>(null);
  const [tlWidth, setTlWidth] = useState(360);
  const [pxPerSec, setPxPerSec] = useState(60);
  const [detectingBeats, setDetectingBeats] = useState(false);
  const [beatProgress, setBeatProgress] = useState(0);
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [showPublishTemplateDialog, setShowPublishTemplateDialog] = useState(false);
  const [showCropOverlay, setShowCropOverlay] = useState(false);
  const [compareRaw, setCompareRaw] = useState(false); // real-time compare state
  const [showFrame, setShowFrame] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPanningPreview, setIsPanningPreview] = useState(false);

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isFullscreen) {
        if (document.fullscreenElement) {
          document.exitFullscreen?.().catch(() => {});
        }
        setIsFullscreen(false);
      }
    };
    document.addEventListener("fullscreenchange", handleFsChange);
    document.addEventListener("webkitfullscreenchange", handleFsChange);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("fullscreenchange", handleFsChange);
      document.removeEventListener("webkitfullscreenchange", handleFsChange);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isFullscreen]);
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);
  const [mediaReady, setMediaReady] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const overlayDragRef = useRef<{ id: string; startX: number; startY: number; ox: number; oy: number } | null>(null);

  // Native launch deep links: source picker, editor panel and export defaults.
  const launchedRef = useRef(false);
  useEffect(() => {
    if (launchedRef.current) return;
    launchedRef.current = true;
    const raf = requestAnimationFrame(() => {
      const req = NATIVE_LAUNCH;
      if (req.source === "media") {
        const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-accept]"));
        const target =
          buttons.find((b) => b.dataset.accept === "video") ??
          buttons.find((b) => b.dataset.accept === "both") ??
          buttons[0];
        target?.click();
        return;
      }
      if (req.panel) {
        if (req.panel === "transition" && clips.length < 2) {
          toast.error(t("toast.needTwoClips"));
          return;
        }
        if (req.panel === "transition") {
          setTransitionClipId(clips[1]?.id ?? null);
        } else {
          setTransitionClipId(null);
        }
        if (req.panel === "music") setFocusedTrack("audio");
        else if (req.panel === "caption") setFocusedTrack("caption");
        else if (req.panel === "filter") setFocusedTrack("filter");
        else if (req.panel === "vfx") setFocusedTrack("vfx");
        else if (req.panel === "overlay") setFocusedTrack("overlay");
        else setFocusedTrack("video");
        setTool(req.panel);
      }
      if (req.export) onExport();
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Native editor chrome: register undo/redo/split/delete/export/play/import and
  // panel commands so the Android bar and deep links drive the real editor.
  const editorCommandRef = useRef<(command: string) => boolean>(() => false);
  useEffect(() => {
    editorCommandRef.current = (command: string): boolean => {
      switch (command) {
        case "undo":
          undo();
          return true;
        case "redo":
          redo();
          return true;
        case "split":
          handleManualCut();
          return true;
        case "delete":
          handleDeleteItem();
          return true;
        case "export":
          onExport();
          return true;
        case "play":
          togglePlay();
          return true;
        case "pause":
          setIsPlaying(false);
          return true;
        case "import": {
          const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-accept]"));
          const target =
            buttons.find((b) => b.dataset.accept === "video") ??
            buttons.find((b) => b.dataset.accept === "both") ??
            buttons[0];
          target?.click();
          return true;
        }
        default: {
          if (isEditorPanelCommand(command)) {
            const panel = command.slice("panel:".length) as Tool;
            if (panel === "transition" && clips.length < 2) {
              toast.error(t("toast.needTwoClips"));
              return true;
            }
            if (panel === "transition") {
              setTransitionClipId(clips[1]?.id ?? null);
            } else {
              setTransitionClipId(null);
            }
            if (panel === "music") setFocusedTrack("audio");
            else if (panel === "caption") setFocusedTrack("caption");
            else if (panel === "filter") setFocusedTrack("filter");
            else if (panel === "vfx") setFocusedTrack("vfx");
            else if (panel === "overlay") setFocusedTrack("overlay");
            else setFocusedTrack("video");
            setTool(panel);
            return true;
          }
          return false;
        }
      }
    };
    const unregister = registerEditorCommandHandler((command) => editorCommandRef.current(command));
    return unregister;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dual-video ping-pong player elements to eliminate gapless buffer pauses across clip transitions
  const videoRefA = useRef<HTMLVideoElement>(null);
  const videoRefB = useRef<HTMLVideoElement>(null);
  const [activeSlot, setActiveSlot] = useState<0 | 1>(0);
  const activeSlotRef = useRef<0 | 1>(0);
  const slot0ClipIdRef = useRef<string | null>(null);
  const slot1ClipIdRef = useRef<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  // Keep legacy videoRef reference pointing to active slot for external dialogs/tools
  useEffect(() => {
    videoRef.current = activeSlot === 0 ? videoRefA.current : videoRefB.current;
  }, [activeSlot]);
  const previewRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | undefined>(undefined);
  const lastTickRef = useRef<number>(0);
  const lastUiStateRef = useRef<number>(0);
  const tracksContainerRef = useRef<HTMLDivElement>(null);
  const pinchRef = useRef<{ 
    dist: number; 
    scale: number; 
    panX: number; 
    panY: number; 
    cx: number; 
    cy: number;
    angle: number;
    rotation: number;
  } | null>(null);
  const panRef = useRef<{ startX: number; startY: number; panX: number; panY: number } | null>(null);

  const currentTimeRef = useRef(0);
  const isPlayingRef = useRef(false);
  const hasMovedRef = useRef(false);

  useEffect(() => {
    currentTimeRef.current = currentTime;
  }, [currentTime]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  const hasMedia = media.length > 0 && clips.length > 0;
  const resolved = resolveTimelineTime(currentTime);
  const activeMedia = resolved ? getMediaById(resolved.clip.mediaId) : null;

  const clipLocalTime = resolved ? currentTime - resolved.clipStart : 0;

  // Active clip-specific layout transformations with real-time keyframe interpolation
  const activeScale = useMemo(() => {
    if (!resolved?.clip) return 1;
    return interpolateKeyframes(resolved.clip, "scale", clipLocalTime, resolved.clip.scale ?? 1);
  }, [resolved?.clip, clipLocalTime]);

  const activePan = useMemo(() => {
    if (!resolved?.clip) return { x: 0, y: 0 };
    const x = interpolateKeyframes(resolved.clip, "panX", clipLocalTime, resolved.clip.panX ?? 0);
    const y = interpolateKeyframes(resolved.clip, "panY", clipLocalTime, resolved.clip.panY ?? 0);
    return { x, y };
  }, [resolved?.clip, clipLocalTime]);

  const activeRotation = useMemo(() => {
    if (!resolved?.clip) return 0;
    return interpolateKeyframes(resolved.clip, "rotation", clipLocalTime, resolved.clip.rotation ?? 0);
  }, [resolved?.clip, clipLocalTime]);

  const activeOpacity = useMemo(() => {
    if (!resolved?.clip) return 1;
    return interpolateKeyframes(resolved.clip, "opacity", clipLocalTime, resolved.clip.opacity ?? 1);
  }, [resolved?.clip, clipLocalTime]);

  const activeVolume = useMemo(() => {
    if (!resolved?.clip) return 1;
    return interpolateKeyframes(resolved.clip, "volume", clipLocalTime, resolved.clip.volume ?? 1);
  }, [resolved?.clip, clipLocalTime]);

  const isMobileViewport = useIsMobile();

  // Shared preview audio analysis: auto-level for the active clip + speech
  // ranges so music ducks only while voice/video speech is audible.
  const activeClipAudioUrl =
    resolved?.clip && activeMedia?.type === "video" && !resolved.clip.muteOriginalAudio
      ? resolved.clip.processedAudioUrl || activeMedia.url
      : null;
  const activeClipAudioInfo = usePreviewAudioInfo(activeClipAudioUrl);
  const clipAutoGain = activeClipAudioInfo
    ? getPreviewAutoGain(activeClipAudioInfo, -19, -6)
    : 1;
  const trackPreviewInfos = usePreviewAudioInfos(audioTracks.map((t) => t.url));
  const previewSpeechIntervals = useMemo<TimeInterval[]>(() => {
    const intervals: TimeInterval[] = [];
    const clip = resolved?.clip;
    if (clip && activeClipAudioInfo) {
      const startOffset = Math.min(clip.in ?? 0, activeClipAudioInfo.duration);
      const srcDuration = Math.max(
        0,
        Math.min(clip.out ?? activeClipAudioInfo.duration, activeClipAudioInfo.duration) - startOffset
      );
      const clipSpeed = clip.speed && clip.speed > 0 ? clip.speed : 1;
      intervals.push(
        ...mapSpeechIntervalsToTimeline(
          activeClipAudioInfo.speechSourceIntervals,
          startOffset,
          srcDuration,
          resolved.clipStart,
          clipSpeed
        )
      );
    }
    for (const track of audioTracks) {
      if (track.kind !== "voice" && track.kind !== "video-audio") continue;
      if (track.muted || track.volume <= 0) continue;
      const info = trackPreviewInfos[track.url];
      if (!info) continue;
      const startOffset = Math.min(track.offset || 0, info.duration);
      const playDuration = Math.min(
        track.duration,
        Math.max(0, info.duration - startOffset)
      );
      if (playDuration <= 0) continue;
      intervals.push(
        ...mapSpeechIntervalsToTimeline(
          info.speechSourceIntervals,
          startOffset,
          playDuration,
          track.start,
          1
        )
      );
    }
    return mergeIntervals(intervals);
  }, [
    resolved?.clip?.id,
    resolved?.clipStart,
    activeClipAudioInfo,
    audioTracks,
    trackPreviewInfos,
  ]);

  const activeFlipH = resolved?.clip.flipH ?? false;
  const activeFlipV = resolved?.clip.flipV ?? false;

  const cropStyle = useMemo(() => {
    if (!resolved?.clip) return {};
    const c = resolved.clip;
    if (c.cropX !== undefined && c.cropY !== undefined && c.cropW !== undefined && c.cropH !== undefined) {
      return {
        clipPath: `inset(${c.cropY}% ${100 - c.cropX - c.cropW}% ${100 - c.cropY - c.cropH}% ${c.cropX}%)`
      };
    }
    return {};
  }, [resolved?.clip]);

  const activeClipMaskStyle = useMemo<React.CSSProperties>(() => {
    const c = resolved?.clip;
    if (!c || !hasMask(c)) return {};
    const effMask = getEffectiveMask(c);
    if (!effMask) return {};
    const hasAnim = Boolean(
      effMask.maskKeyframes?.length ||
      c.keyframes?.some((k) => k.property.startsWith("mask"))
    );
    const t = hasAnim ? Math.round(clipLocalTime * 30) / 30 : 0;
    const w = previewRef.current?.clientWidth || (ASPECT_RATIOS[activeRatio]?.w ? ASPECT_RATIOS[activeRatio].w * 30 : 360);
    const h = previewRef.current?.clientHeight || (ASPECT_RATIOS[activeRatio]?.h ? ASPECT_RATIOS[activeRatio].h * 30 : 640);
    const url = maskDataUrl(effMask, t, w, h, c.keyframes);
    if (!url) return {};
    return {
      WebkitMaskImage: `url(${url})`,
      maskImage: `url(${url})`,
      WebkitMaskSize: "100% 100%",
      maskSize: "100% 100%",
      WebkitMaskRepeat: "no-repeat",
      maskRepeat: "no-repeat",
    };
  }, [resolved?.clip, clipLocalTime, activeRatio]);

  const activeKfItem = useMemo(() => {
    switch (focusedTrack) {
      case "video":
        return resolved?.clip ? { id: resolved.clip.id, type: "video" as const, keyframes: resolved.clip.keyframes || [], localTime: clipLocalTime, defaultProps: { scale: resolved.clip.scale ?? 1, rotation: resolved.clip.rotation ?? 0, panX: resolved.clip.panX ?? 0, panY: resolved.clip.panY ?? 0, opacity: resolved.clip.opacity ?? 1 } } : null;
      case "caption": {
        const c = captions.find((x) => currentTime >= x.start && currentTime <= x.end);
        return c ? { id: c.id, type: "caption" as const, keyframes: c.keyframes || [], localTime: currentTime - c.start, defaultProps: { scale: c.scale ?? 1, rotation: c.rotation ?? 0, xPercent: c.xPercent ?? 50, yPercent: c.yPercent ?? (captionStyle.position === "top" ? 8 : captionStyle.position === "center" ? 50 : 88), opacity: 1 } } : null;
      }
      case "audio": {
        const a = audioTracks.find((x) => currentTime >= x.start && currentTime <= x.start + x.duration);
        return a ? { id: a.id, type: "audio" as const, keyframes: a.keyframes || [], localTime: currentTime - a.start, defaultProps: { volume: a.volume ?? 1 } } : null;
      }
      case "filter": {
        const f = filters.find((x) => currentTime >= x.start && currentTime <= x.end);
        return f ? { id: f.id, type: "filter" as const, keyframes: f.keyframes || [], localTime: currentTime - f.start, defaultProps: { intensity: f.intensity ?? 0.5 } } : null;
      }
      case "vfx": {
        const v = vfx.find((x) => currentTime >= x.start && currentTime <= x.end);
        return v ? { id: v.id, type: "vfx" as const, keyframes: v.keyframes || [], localTime: currentTime - v.start, defaultProps: { intensity: v.intensity ?? 0.5 } } : null;
      }
      case "overlay": {
        const o = overlays.find((x) => currentTime >= x.start && currentTime <= x.end);
        return o ? { id: o.id, type: "overlay" as const, keyframes: o.keyframes || [], localTime: currentTime - o.start, defaultProps: { scale: o.scale ?? 1, rotation: o.rotation ?? 0, x: o.x ?? 50, y: o.y ?? 50, opacity: o.opacity ?? 1 } } : null;
      }
    }
    return null;
  }, [focusedTrack, resolved, clipLocalTime, captions, audioTracks, filters, vfx, overlays, currentTime, captionStyle.position]);

  const hasKfAtPlayhead = useMemo(() => {
    if (!activeKfItem) return false;
    return activeKfItem.keyframes.some((kf) => Math.abs(kf.time - activeKfItem.localTime) < 0.08);
  }, [activeKfItem]);

  const togglePlayheadKeyframes = useCallback(() => {
    if (!activeKfItem) {
      toast.error(
        getLang() === "ar"
          ? "يرجى تحديد عنصر في المسار النشط أولاً!"
          : "Please select an item on the active track first!"
      );
      return;
    }
    vibrate(15);
    const { id, type, keyframes: existingKfs, localTime, defaultProps } = activeKfItem;
    const hasKf = existingKfs.some((kf) => Math.abs(kf.time - localTime) < 0.08);

    let updatedKfs = [...existingKfs];

    if (hasKf) {
      // Remove keyframes at this playhead
      updatedKfs = updatedKfs.filter((kf) => Math.abs(kf.time - localTime) >= 0.08);
      toast.success(getLang() === "ar" ? "تمت إزالة الإطار المفتاحي" : "Keyframe removed");
    } else {
      // Add a single keyframe at localTime for each keyframe-able property (never add an extra keyframe at time 0)
      Object.entries(defaultProps).forEach(([prop, val]) => {
        const valueToSet = interpolateKeyframes({ keyframes: existingKfs }, prop, localTime, val as number);
        updatedKfs.push({
          id: `manual-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
          time: localTime,
          property: prop,
          value: valueToSet,
          easing: "linear" as const
        });
      });
      updatedKfs.sort((a, b) => a.time - b.time);
      toast.success(getLang() === "ar" ? "تمت إضافة إطار مفتاحي ⬥" : "Keyframe added ⬥");
    }

    if (type === "video") {
      setClips((prev) => prev.map((c) => c.id === id ? { ...c, keyframes: updatedKfs } : c));
    } else if (type === "caption") {
      setCaptions((prev) => prev.map((c) => c.id === id ? { ...c, keyframes: updatedKfs } : c));
    } else if (type === "filter") {
      setFilters((prev) => prev.map((f) => f.id === id ? { ...f, keyframes: updatedKfs } : f));
    } else if (type === "vfx") {
      setVfx((prev) => prev.map((v) => v.id === id ? { ...v, keyframes: updatedKfs } : v));
    } else if (type === "audio") {
      updateAudioTrack(id, { keyframes: updatedKfs });
    } else if (type === "overlay") {
      updateOverlay(id, { keyframes: updatedKfs });
    }
  }, [activeKfItem, setClips, setCaptions, setFilters, setVfx, updateAudioTrack, updateOverlay]);

  const handleUpdateOverlay = useCallback((id: string, patch: Partial<OverlayItem>) => {
    setOverlays((prev) => prev.map((o) => {
      if (o.id !== id) return o;
      const updatedOverlayItem = { ...o, ...patch };
      const updatedKeyframes = [...(o.keyframes || [])];
      
      const keys = Object.keys(patch) as Array<keyof Partial<OverlayItem>>;
      const kfProperties = ["x", "y", "scale", "rotation", "opacity"] as const;
      
      const hasKeyframes = updatedKeyframes.length > 0;
      const localTime = currentTime - o.start;
      
      if (hasKeyframes) {
        let changed = false;
        for (const prop of kfProperties) {
          if (keys.includes(prop)) {
            const val = patch[prop];
            if (val === undefined) continue;
            changed = true;
            
            const existingKfIdx = updatedKeyframes.findIndex(
              (k) => k.property === prop && Math.abs(k.time - localTime) < 0.05
            );
            
            if (existingKfIdx !== -1) {
              updatedKeyframes[existingKfIdx] = {
                ...updatedKeyframes[existingKfIdx],
                value: val,
              };
            } else {
              const newKf = {
                id: `auto-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
                time: localTime,
                property: prop,
                value: val,
                easing: "linear" as const
              };
              updatedKeyframes.push(newKf);
            }
          }
        }
        if (changed) {
          updatedOverlayItem.keyframes = updatedKeyframes;
        }
      }
      return updatedOverlayItem;
    }));
  }, [currentTime, setOverlays]);

  const updateActiveClip = useCallback((patch: Partial<Clip>) => {
    if (!resolved?.clip.id) return;
    setClips((prev) => prev.map((c) => {
      if (c.id !== resolved.clip.id) return c;
      const updatedClip = { ...c, ...patch };
      const updatedKeyframes = [...(c.keyframes || [])];
      
      const keys = Object.keys(patch) as Array<keyof Partial<Clip>>;
      const kfProperties = ["scale", "rotation", "panX", "panY", "opacity", "volume"] as const;
      
      const hasKeyframes = updatedKeyframes.length > 0;
      
      if (hasKeyframes) {
        let changed = false;
        for (const prop of kfProperties) {
          if (keys.includes(prop)) {
            const val = patch[prop];
            if (val === undefined) continue;
            changed = true;
            
            const existingKfIdx = updatedKeyframes.findIndex(
              (k) => k.property === prop && Math.abs(k.time - clipLocalTime) < 0.05
            );
            
            if (existingKfIdx !== -1) {
              updatedKeyframes[existingKfIdx] = {
                ...updatedKeyframes[existingKfIdx],
                value: val,
              };
            } else {
              const newKf = {
                id: `auto-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
                time: clipLocalTime,
                property: prop,
                value: val,
                easing: "linear" as const
              };
              updatedKeyframes.push(newKf);
            }
          }
        }
        if (changed) {
          updatedClip.keyframes = updatedKeyframes;
        }
      }
      return updatedClip;
    }));
  }, [resolved, clipLocalTime, setClips]);

  const handleApplyCrop = useCallback((crop: { x: number; y: number; w: number; h: number }) => {
    updateActiveClip({
      cropX: crop.x,
      cropY: crop.y,
      cropW: crop.w,
      cropH: crop.h
    });
  }, [updateActiveClip]);

  // Track active transition state to animate the preview in real-time
  const [activeTransition, setActiveTransition] = useState<{ type: TransitionType; duration: number; id: string; direction: "in" | "out" } | null>(null);

  const transitionInType = resolved?.clip.transitionIn?.type;
  const transitionInDur = resolved?.clip.transitionIn?.duration;
  const transitionOutType = resolved?.clip.transitionOut?.type;
  const transitionOutDur = resolved?.clip.transitionOut?.duration;
  const clipStart = resolved?.clipStart;
  const clipLen = resolved ? clipTimelineLen(resolved.clip) : 0;

  useEffect((): (() => void) | undefined => {
    if (!resolved?.clip.id) {
      setActiveTransition((prev) => (prev !== null ? null : prev));
      return undefined;
    }
    const elapsed = currentTime - (clipStart ?? 0);
    const inTrans = resolved.clip.transitionIn;
    const outTrans = resolved.clip.transitionOut;
    const inActive =
      Boolean(inTrans && inTrans.type !== "none" && inTrans.duration > 0) &&
      elapsed >= 0 &&
      elapsed <= (inTrans?.duration ?? 0);
    const outActive =
      Boolean(outTrans && outTrans.type !== "none" && outTrans.duration > 0) &&
      elapsed >= Math.max(0, clipLen - (outTrans?.duration ?? 0)) &&
      elapsed <= clipLen + 0.05;

    const chooseIn = inActive && (!outActive || elapsed <= (inTrans?.duration ?? 0));
    const active = chooseIn ? inTrans : outActive ? outTrans : null;
    if (active && active.type !== "none") {
      const direction: "in" | "out" = chooseIn ? "in" : "out";
      setActiveTransition((prev) => {
        if (
          prev &&
          prev.type === active.type &&
          prev.duration === active.duration &&
          prev.id === resolved.clip.id &&
          prev.direction === direction
        ) {
          return prev;
        }
        return {
          type: active.type,
          duration: active.duration,
          id: resolved.clip.id,
          direction,
        };
      });
      const remainingMs = direction === "in"
        ? Math.max(0, (active.duration - elapsed) * 1000)
        : Math.max(0, (clipLen - elapsed) * 1000);
      const t = setTimeout(() => {
        setActiveTransition((prev) => (prev !== null ? null : prev));
      }, remainingMs);
      return () => clearTimeout(t);
    }
    setActiveTransition((prev) => (prev !== null ? null : prev));
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolved?.clip.id, currentTime, transitionInType, transitionInDur, transitionOutType, transitionOutDur, clipStart, clipLen]);

  const transitionClass = useMemo(() => {
    if (!activeTransition) return "";
    const { type } = activeTransition;
    switch (type) {
      case "fade": return "animate-video-dissolve";
      case "dissolve": return "animate-video-dissolve";
      case "slide": return "animate-video-slide";
      case "zoom": return "animate-video-zoom";
      case "wipe": return "animate-video-slide";
      case "blur": return "animate-video-blur";
      case "glitch": return "animate-video-glitch";
      case "spin": return "animate-video-spin";
      case "flash": return "animate-video-flash";
      case "shutter": return "animate-video-shutter";
      case "iris": return "animate-video-iris";
      case "split": return "animate-video-split";
      case "mosaic": return "animate-video-mosaic";
      case "ripple": return "animate-video-ripple";
      case "radar": return "animate-video-radar";
      case "gsap-elastic-zoom": return "animate-video-zoom";
      case "gsap-3d-flip": return "animate-video-spin";
      case "gsap-stagger-wipe": return "animate-video-slide";
      case "gsap-elastic-bounce": return "animate-video-shutter";
      case "gsap-vortex-portal": return "animate-video-spin";
      case "gsap-whip-pan-blur": return "animate-video-slide";
      case "gsap-shatter-prism": return "animate-video-zoom";
      case "gsap-pendulum-swing": return "animate-video-spin";
      case "diagonal-blade-split": return "animate-video-split";
      case "shutter-blinds-wipe": return "animate-video-shutter";
      case "cyber-datamosh-glitch": return "animate-video-glitch";
      case "vhs-rewind-snap": return "animate-video-glitch";
      case "supernova-burst": return "animate-video-flash";
      case "origami-fold-3d": return "animate-video-split";
      default: return "";
    }
  }, [activeTransition]);

  const transitionStyle = useMemo(() => {
    if (!activeTransition) return {};
    return {
      "--trans-dur": `${activeTransition.duration * 1000}ms`
    } as React.CSSProperties;
  }, [activeTransition]);

  // Compute active CSS filter from FilterItems
  const activeFilterStyle = useMemo(() => {
    if (compareRaw) return "";
    const active = filters.filter((f) => currentTime >= f.start && currentTime <= f.end);
    if (!active.length) return "";
    const parts: string[] = [];
    for (const f of active) {
      const localTime = currentTime - f.start;
      const i = interpolateKeyframes(f, "intensity", localTime, f.intensity);
      
      // 1. Base Preset Filter
      switch (f.type) {
        case "brightness": parts.push(`brightness(${0.5 + i * 1.5})`); break;
        case "contrast": parts.push(`contrast(${0.5 + i * 1.5})`); break;
        case "saturate": parts.push(`saturate(${i * 3})`); break;
        case "grayscale": parts.push(`grayscale(${i})`); break;
        case "sepia": parts.push(`sepia(${i})`); break;
        case "blur": parts.push(`blur(${i * 8}px)`); break;
        case "hue-rotate": parts.push(`hue-rotate(${i * 360}deg)`); break;
        case "invert": parts.push(`invert(${i})`); break;
        case "vintage": parts.push(`sepia(${i * 0.6}) contrast(${0.8 + i * 0.4}) brightness(${0.9 + i * 0.2})`); break;
        case "warm": parts.push(`sepia(${i * 0.3}) saturate(${1 + i * 0.5}) brightness(${1 + i * 0.1})`); break;
        case "cool": parts.push(`hue-rotate(${i * 30}deg) saturate(${1 + i * 0.3})`); break;
        case "dramatic": parts.push(`contrast(${1 + i * 0.8}) brightness(${1 - i * 0.2}) saturate(${1 + i * 0.5})`); break;
        case "noir": parts.push(`grayscale(${i * 0.9 + 0.1}) contrast(${1 + i * 0.6}) brightness(${1 - i * 0.15})`); break;
        case "fade-edge": parts.push(`blur(${i * 0.5}px) brightness(${1 + i * 0.1}) saturate(${1 - i * 0.2})`); break;
        case "duotone": parts.push(`grayscale(${i * 0.8}) sepia(${i * 0.5}) hue-rotate(${i * 180}deg) contrast(${1 + i * 0.3})`); break;
        case "dream": parts.push(`blur(${i * 0.4}px) brightness(${1 + i * 0.15}) saturate(${1 + i * 0.3}) contrast(${1 - i * 0.1})`); break;
        case "neon": parts.push(`saturate(${1 + i * 0.8}) contrast(${1 + i * 0.4}) hue-rotate(${i * 60}deg) brightness(${1 + i * 0.1})`); break;
        case "sepia-blue": parts.push(`sepia(${i * 0.5}) hue-rotate(${i * 180}deg) saturate(${1 + i * 0.3})`); break;
        case "cyberpunk-teal-orange": parts.push(`contrast(${1 + i * 0.25}) saturate(${1 + i * 0.35}) hue-rotate(${-12 * i}deg) sepia(${i * 0.22})`); break;
        case "emerald-forest": parts.push(`hue-rotate(${25 * i}deg) saturate(${1 + i * 0.4}) contrast(${1 + i * 0.15}) brightness(${1 - i * 0.04})`); break;
        case "golden-hour": parts.push(`sepia(${i * 0.42}) saturate(${1 + i * 0.45}) contrast(${1 + i * 0.1}) brightness(${1 + i * 0.08})`); break;
        case "vaporwave-pastel": parts.push(`hue-rotate(${300 * i}deg) saturate(${1 + i * 0.35}) contrast(${1 + i * 0.08}) brightness(${1 + i * 0.06})`); break;
        case "polaroid-matte": parts.push(`contrast(${1 - i * 0.1}) brightness(${1 + i * 0.12}) sepia(${i * 0.2}) saturate(${1 - i * 0.15})`); break;
        case "monochrome-red": parts.push(`grayscale(${i * 0.75}) sepia(${i * 0.35}) hue-rotate(${320 * i}deg) contrast(${1 + i * 0.4}) brightness(${1 - i * 0.05})`); break;
        case "cinematic-2383": parts.push(`contrast(${1 + i * 0.3}) saturate(${1 + i * 0.18}) sepia(${i * 0.18}) brightness(${1 - i * 0.04})`); break;
        case "fuji-velvia": parts.push(`saturate(${1 + i * 0.6}) contrast(${1 + i * 0.18}) hue-rotate(${-6 * i}deg) brightness(${1 + i * 0.03})`); break;
        case "bleach-bypass": parts.push(`grayscale(${i * 0.55}) contrast(${1 + i * 0.45}) brightness(${1 - i * 0.06}) saturate(${1 - i * 0.35})`); break;
        case "sunset-miami": parts.push(`sepia(${i * 0.3}) saturate(${1 + i * 0.55}) hue-rotate(${315 * i}deg) contrast(${1 + i * 0.12}) brightness(${1 + i * 0.04})`); break;
        case "matrix-cyber-green": parts.push(`sepia(${i * 0.45}) hue-rotate(${75 * i}deg) saturate(${1 + i * 0.5}) contrast(${1 + i * 0.25}) brightness(${1 - i * 0.05})`); break;
        case "soft-peach-skin": parts.push(`brightness(${1 + i * 0.08}) contrast(${1 - i * 0.05}) saturate(${1 + i * 0.22}) sepia(${i * 0.15}) hue-rotate(${-8 * i}deg)`); break;
      }

      // 2. Custom Fine-tuning Slider Adjustments
      if (f.brightness !== undefined && f.brightness !== 1) {
        parts.push(`brightness(${f.brightness})`);
      }
      if (f.contrast !== undefined && f.contrast !== 1) {
        parts.push(`contrast(${f.contrast})`);
      }
      if (f.saturation !== undefined && f.saturation !== 1) {
        parts.push(`saturate(${f.saturation})`);
      }
      if (f.blur !== undefined && f.blur > 0) {
        parts.push(`blur(${f.blur}px)`);
      }
      if (f.hueRotate !== undefined && f.hueRotate !== 0) {
        parts.push(`hue-rotate(${f.hueRotate}deg)`);
      }
      if (f.sharpness !== undefined && f.sharpness !== 0) {
        const cVal = 1 + f.sharpness * 0.15;
        const bVal = 1 + f.sharpness * 0.05;
        const sVal = 1 + f.sharpness * 0.05;
        parts.push(`contrast(${cVal}) brightness(${bVal}) saturate(${sVal})`);
      }
      if (f.hslHue !== undefined && f.hslHue !== 0) {
        parts.push(`hue-rotate(${f.hslHue}deg)`);
      }
      if (f.hslSaturation !== undefined && f.hslSaturation !== 0) {
        parts.push(`saturate(${1 + f.hslSaturation / 100})`);
      }
      if (f.hslLightness !== undefined && f.hslLightness !== 0) {
        parts.push(`brightness(${1 + f.hslLightness / 200})`);
      }
    }
    return parts.join(" ");
  }, [filters, currentTime, compareRaw]);

  // Compute active VFX styles
  const activeVfxStyle = useMemo(() => {
    if (compareRaw) {
      return {
        transform: "",
        overlayStyle: null as React.CSSProperties | null,
        filter: "",
        imageStyle: null as React.CSSProperties | null,
      };
    }
    const state = computeVfxState(vfx, currentTime);
    return {
      transform: state.transform,
      overlayStyle: state.overlayStyle,
      filter: state.filter,
      imageStyle: state.imageStyle,
    };
  }, [vfx, currentTime, compareRaw]);

  // Active overlays for preview
  const activeOverlays = useMemo(() => {
    return overlays.filter((o) => currentTime >= o.start && currentTime <= o.end);
  }, [overlays, currentTime]);

  // Single Source of Truth for Video Source Resolution (Requirement 9)
  const resolvePreviewSource = useCallback((clipId?: string): string => {
    if (!clipId) return "";
    const clip = clips.find((c) => c.id === clipId);
    if (!clip) return "";

    const mediaItem = getMediaById(clip.mediaId);
    const originalUrl = clip.originalUrl || mediaItem?.originalUrl || mediaItem?.url || "";

    // If comparing raw or user toggled off processed version for this clip
    if (compareRaw || clip.useProcessed === false) {
      return originalUrl;
    }

    if (clip.processedUrl) return clip.processedUrl;
    if (mediaItem?.processedUrl) return mediaItem.processedUrl;

    return originalUrl;
  }, [clips, getMediaById, compareRaw]);

  const activeClipId = resolved?.clip?.id;
  const activePreviewUrl = activeMedia
    ? activeMedia.type === "video"
      ? resolvePreviewSource(activeClipId) || activeMedia.processedUrl || activeMedia.url
      : activeMedia.url
    : "";

  // Reset preview readiness whenever the active clip/media/source changes so a
  // new slot can never be revealed with a blank gray frame before it decodes.
  useEffect(() => {
    setMediaError(false);
    if (!activeMedia) {
      setMediaReady(false);
      return;
    }
    setMediaReady(false);
    if (activeMedia.type === "video" && activePreviewUrl) {
      const el = activeSlotRef.current === 0 ? videoRefA.current : videoRefB.current;
      const sameSource =
        !!el &&
        (el.src === activePreviewUrl ||
          (!!el.currentSrc && el.currentSrc.includes(activePreviewUrl)));
      if (el && sameSource && el.readyState >= 2) {
        setMediaReady(true);
      }
    }
  }, [activeClipId, activeMedia?.id, activeMedia?.type, activePreviewUrl]);

  // Preview background mode and custom color
  const [editorBgMode, setEditorBgMode] = useState<"checkerboard" | "black" | "green" | "white" | "custom">("checkerboard");
  const [customBgColor, setCustomBgColor] = useState<string>("#00FF00");

  const setClipBgMode = useCallback((clipId: string, mode: "checkerboard" | "black" | "green" | "white" | "custom", color?: string) => {
    setClips((prev) =>
      prev.map((c) => {
        if (c.id !== clipId) return c;
        return {
          ...c,
          previewBgMode: mode,
          ...(color ? { previewBgColor: color } : {}),
        };
      })
    );
  }, [setClips]);

  const toggleClipProcessed = useCallback((clipId: string) => {
    setClips((prev) =>
      prev.map((c) => {
        if (c.id !== clipId) return c;
        const nextVal = c.useProcessed === false ? true : false;
        return {
          ...c,
          useProcessed: nextVal,
        };
      })
    );
  }, [setClips]);

  const getPreviewBgStyle = useCallback((): React.CSSProperties => {
    const activeClip = resolved?.clip;
    const mode = activeClip?.previewBgMode || (activeClip?.hasAlpha ? editorBgMode : "black");
    switch (mode) {
      case "checkerboard":
        return {
          backgroundImage: `
            linear-gradient(45deg, #2b2b2b 25%, transparent 25%), 
            linear-gradient(-45deg, #2b2b2b 25%, transparent 25%), 
            linear-gradient(45deg, transparent 75%, #2b2b2b 75%), 
            linear-gradient(-45deg, transparent 75%, #2b2b2b 75%)
          `,
          backgroundSize: "20px 20px",
          backgroundPosition: "0 0, 0 10px, 10px -10px, -10px 0px",
          backgroundColor: "#141414",
        };
      case "green":
        return { backgroundColor: "#00FF00" };
      case "white":
        return { backgroundColor: "#FFFFFF" };
      case "custom":
        return { backgroundColor: activeClip?.previewBgColor || customBgColor || "#00FF00" };
      case "black":
      default:
        return { backgroundColor: "#000000" };
    }
  }, [resolved?.clip, editorBgMode, customBgColor]);

  /**
   * Apply AI-Processed Video to Editor Pipeline (Requirement 8 & 10)
   * Real end-to-end synchronization:
   * 1. Validate video decodability and dimensions via probe element
   * 2. Update media item state & revision, preserving originalUrl
   * 3. Invalidate clip cache
   * 4. Update timeline clip with processedUrl, useProcessed, hasAlpha and new mediaRevision
   * 5. Update active slot (A or B)
   * 6. Force video element reload
   * 7. Preserve current playback position, volume, mute, speed
   * 8. Trigger editor redraw
   */
  const appliedJobsRef = useRef<Set<string>>(new Set());

  /**
   * Apply AI-Processed Video to Editor Pipeline
   * Real end-to-end synchronization:
   * 1. Validate target clip and payload blob/URL with strict diagnostic reporting
   * 2. Prevent duplicate application (jobId tracking)
   * 3. Untrack ObjectURL from memory manager auto-GC
   * 4. Update MediaItem and Timeline Clip (processedUrl, useProcessed, mediaRevision, hasAlpha)
   * 5. Apply new source directly to active video slot (A or B) and trigger .load()
   * 6. Await loadedmetadata with real decodability and error verification
   * 7. Verify dimensions, duration, readyState, and source matching
   * 8. Restore playback position, volume, muted, speed, and playing state
   * 9. Clean standby slot to prevent stale frames
   * 10. Revoke old ObjectURL only after successful verification
   */
  const applyProcessedVideoToEditor = useCallback(async (
    resultVideoBlobOrUrl: Blob | string,
    clipId?: string,
    options?: {
      hasAlpha?: boolean;
      previewBgMode?: "checkerboard" | "black" | "green" | "white" | "custom";
      jobId?: string;
      mimeType?: string;
    }
  ): Promise<boolean> => {
    const jobId = options?.jobId;
    const curSlot = activeSlotRef.current;
    const activeEl = curSlot === 0 ? videoRefA.current : videoRefB.current;
    const standbyEl = curSlot === 0 ? videoRefB.current : videoRefA.current;

    // 1. Prevent duplicate application
    if (jobId && (appliedJobsRef.current.has(jobId) || VideoJobManager.getInstance().isJobApplied(jobId))) {
      console.log(`[applyProcessedVideoToEditor] Job ${jobId} already applied to editor, returning success.`);
      return true;
    }

    // 2. Resiliently resolve target clip
    const clip = (clipId ? clips.find((c) => c.id === clipId) : null)
      || resolveTimelineTime(currentTimeRef.current)?.clip
      || clips[0];

    if (!clip) {
      const err = new PreviewIntegrationError(
        "PREVIEW_CLIP_NOT_FOUND",
        getLang() === "ar" ? "لم يتم العثور على المقطع في الخط الزمني." : "Clip not found in timeline",
        { jobId, clipId, activeSlot: curSlot }
      );
      err.logDiagnostic();
      toast.error(err.getLocalizedMessage(getLang() as "ar" | "en"));
      throw err;
    }

    const mediaItem = getMediaById(clip.mediaId);
    const mediaId = clip.mediaId;

    // 3. Convert Blob to Object URL or validate URL string
    let newBlobUrl: string;
    let blobSize = 0;
    if (resultVideoBlobOrUrl instanceof Blob) {
      blobSize = resultVideoBlobOrUrl.size;
      if (blobSize <= 0) {
        const err = new PreviewIntegrationError(
          "PREVIEW_BLOB_INVALID",
          getLang() === "ar" ? "ملف الفيديو الناتج فارغ أو تالف." : "Processed video blob is empty or corrupt",
          { jobId, clipId: clip.id, mediaId, blobSize, activeSlot: curSlot }
        );
        err.logDiagnostic();
        toast.error(err.getLocalizedMessage(getLang() as "ar" | "en"));
        throw err;
      }
      newBlobUrl = URL.createObjectURL(resultVideoBlobOrUrl);
    } else if (typeof resultVideoBlobOrUrl === "string" && resultVideoBlobOrUrl.trim().length > 0) {
      newBlobUrl = resultVideoBlobOrUrl.trim();
    } else {
      const err = new PreviewIntegrationError(
        "PREVIEW_BLOB_INVALID",
        getLang() === "ar" ? "رابط الفيديو الناتج غير صالح أو فارغ." : "Processed video URL is empty or invalid",
        { jobId, clipId: clip.id, mediaId, activeSlot: curSlot }
      );
      err.logDiagnostic();
      toast.error(err.getLocalizedMessage(getLang() as "ar" | "en"));
      throw err;
    }

    // 4. Verify active slot element availability
    if (!activeEl) {
      if (resultVideoBlobOrUrl instanceof Blob) URL.revokeObjectURL(newBlobUrl);
      const err = new PreviewIntegrationError(
        "PREVIEW_ACTIVE_SLOT_FAILED",
        getLang() === "ar" ? "تعذر العثور على عنصر مشغل المعاينة النشط." : "Active video preview slot element not available",
        { jobId, clipId: clip.id, mediaId, processedUrl: newBlobUrl, activeSlot: curSlot }
      );
      err.logDiagnostic();
      toast.error(err.getLocalizedMessage(getLang() as "ar" | "en"));
      throw err;
    }

    const originalUrl = clip.originalUrl || mediaItem?.originalUrl || mediaItem?.url || "";
    const oldProcessedUrl = clip.processedUrl || mediaItem?.processedUrl;
    const isAlpha = options?.hasAlpha ?? (clip.hasAlpha || false);
    const newRevision = (clip.mediaRevision || mediaItem?.mediaRevision || 0) + 1;

    // Validate before touching the existing project or visible playback source.
    try {
      await verifyProcessedVideoSource(newBlobUrl);
    } catch (error) {
      if (resultVideoBlobOrUrl instanceof Blob) URL.revokeObjectURL(newBlobUrl);
      throw error;
    }
    VideoMemoryManager.getInstance().untrackObjectUrl(newBlobUrl);

    // 5. Update media item state with revision and preserve original source
    if (mediaItem) {
      updateMediaItem(mediaItem.id, {
        url: newBlobUrl,
        originalUrl,
        processedUrl: newBlobUrl,
        mediaRevision: newRevision,
        hasAlpha: isAlpha,
      });
    }

    // 6. Invalidate clip cache & update timeline clip with processed state
    setClips((prevClips) =>
      prevClips.map((c) =>
        c.id === clip.id
          ? {
              ...c,
              originalUrl,
              processedUrl: newBlobUrl,
              useProcessed: true,
              mediaRevision: newRevision,
              hasAlpha: isAlpha,
              previewBgMode: isAlpha ? (c.previewBgMode || "checkerboard") : c.previewBgMode,
            }
          : c
      )
    );

    if (isAlpha) {
      setEditorBgMode("checkerboard");
    }

    // Invalidate preloaded slots cache for this clip
    slot0ClipIdRef.current = curSlot === 0 ? clip.id : null;
    slot1ClipIdRef.current = curSlot === 1 ? clip.id : null;

    // 7. Apply to active HTMLVideoElement and verify decode
    const wasPlaying = isPlayingRef.current && !activeEl.paused;
    const preservedPlaybackPos = activeEl.currentTime || clip.in || 0;
    const preservedVolume = activeEl.volume;
    const preservedMuted = activeEl.muted;
    const preservedPlaybackRate = activeEl.playbackRate || (clip.speed || 1);

    try {
      activeEl.pause();
    } catch {}

    activeEl.src = newBlobUrl;
    activeEl.preload = "auto";
    try {
      activeEl.load();
    } catch {}

    // Wait for loadedmetadata with real error listener & timeout
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        if (activeEl.readyState >= HTMLMediaElement.HAVE_METADATA && activeEl.videoWidth > 0) {
          resolve();
        } else {
          const timeoutErr = new PreviewIntegrationError(
            "PREVIEW_METADATA_TIMEOUT",
            getLang() === "ar"
              ? "انتهت مهلة تحميل بيانات الفيديو المعالج في شاشة المعاينة."
              : "Timed out waiting for video metadata in editor preview",
            {
              jobId,
              clipId: clip.id,
              mediaId,
              processedUrl: newBlobUrl,
              mimeType: options?.mimeType,
              blobSize,
              videoWidth: activeEl.videoWidth,
              videoHeight: activeEl.videoHeight,
              duration: activeEl.duration,
              readyState: activeEl.readyState,
              networkState: activeEl.networkState,
              activeSlot: curSlot,
            }
          );
          timeoutErr.logDiagnostic();
          reject(timeoutErr);
        }
      }, 5000);

      const onMeta = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };

      const onErr = () => {
        if (settled) return;
        settled = true;
        cleanup();
        const mediaErr = activeEl.error;
        const err = new PreviewIntegrationError(
          "PREVIEW_DECODE_FAILED",
          mediaErr?.message || (getLang() === "ar" ? "فشل متصفح الويب في فك ترميز الفيديو المعالج." : "Browser failed to decode processed video output"),
          {
            jobId,
            clipId: clip.id,
            mediaId,
            processedUrl: newBlobUrl,
            mimeType: options?.mimeType,
            blobSize,
            readyState: activeEl.readyState,
            networkState: activeEl.networkState,
            activeSlot: curSlot,
            mediaErrorCode: mediaErr?.code,
            mediaErrorMessage: mediaErr?.message,
          }
        );
        err.logDiagnostic();
        reject(err);
      };

      const cleanup = () => {
        clearTimeout(timeout);
        activeEl.removeEventListener("loadedmetadata", onMeta);
        activeEl.removeEventListener("error", onErr);
      };

      activeEl.addEventListener("loadedmetadata", onMeta, { once: true });
      activeEl.addEventListener("error", onErr, { once: true });
      if (activeEl.readyState >= HTMLMediaElement.HAVE_METADATA && activeEl.videoWidth > 0) onMeta();
    });

    // 8. Verify active video element properties (Requirement 6)
    if (activeEl.videoWidth <= 0 || activeEl.videoHeight <= 0) {
      const err = new PreviewIntegrationError(
        "PREVIEW_DECODE_FAILED",
        getLang() === "ar" ? "أبعاد الفيديو المعالج غير صالحة." : "Invalid video dimensions in preview output",
        {
          jobId,
          clipId: clip.id,
          mediaId,
          processedUrl: newBlobUrl,
          videoWidth: activeEl.videoWidth,
          videoHeight: activeEl.videoHeight,
          duration: activeEl.duration,
          readyState: activeEl.readyState,
          networkState: activeEl.networkState,
          activeSlot: curSlot,
        }
      );
      err.logDiagnostic();
      toast.error(err.getLocalizedMessage(getLang() as "ar" | "en"));
      throw err;
    }

    const matchesSource = (activeEl.currentSrc && activeEl.currentSrc.includes(newBlobUrl)) || activeEl.src === newBlobUrl;
    if (!matchesSource) {
      const err = new PreviewIntegrationError(
        "PREVIEW_SOURCE_MISMATCH",
        getLang() === "ar" ? "عدم تطابق رابط الفيديو المعالج في شاشة المعاينة." : "Active video preview source mismatch",
        {
          jobId,
          clipId: clip.id,
          mediaId,
          processedUrl: newBlobUrl,
          activeSlot: curSlot,
          details: `currentSrc=${activeEl.currentSrc}`,
        }
      );
      err.logDiagnostic();
      toast.error(err.getLocalizedMessage(getLang() as "ar" | "en"));
      throw err;
    }

    // 9. Restore playback position and state
    try {
      activeEl.currentTime = Math.min(activeEl.duration || Infinity, Math.max(0, preservedPlaybackPos));
    } catch {}
    activeEl.volume = preservedVolume;
    activeEl.muted = preservedMuted;
    activeEl.playbackRate = preservedPlaybackRate;

    if (wasPlaying) {
      try {
        await activeEl.play();
      } catch {}
    }

    // 10. Clean standby slot to prevent stale flash
    if (standbyEl) {
      try {
        standbyEl.pause();
        standbyEl.removeAttribute("src");
        standbyEl.src = "";
        standbyEl.load();
      } catch {}
    }

    // 11. Revoke previous blob url ONLY after new video is verified on active slot
    if (oldProcessedUrl && oldProcessedUrl.startsWith("blob:") && oldProcessedUrl !== newBlobUrl) {
      try {
        URL.revokeObjectURL(oldProcessedUrl);
      } catch {}
    }

    // 12. Mark job applied to prevent duplicate execution
    if (jobId) {
      appliedJobsRef.current.add(jobId);
      VideoJobManager.getInstance().markJobApplied(jobId);
    }

    // 13. Trigger editor redraw
    setMediaReady(true);
    setMediaError(false);

    console.log(`[EditorScreen] Processed video successfully attached and verified in preview for clip ${clip.id}`);
    return true;
  }, [clips, getMediaById, updateMediaItem, setClips, resolveTimelineTime]);

  // Register direct preview attacher with VideoJobManager
  useEffect(() => {
    const unregisterAttacher = VideoJobManager.getInstance().registerPreviewAttacher(async (job, result) => {
      console.log(`[EditorScreen] Executing direct preview attacher for job ${job.id}`);
      const targetClip = (job.targetClipId ? clips.find((c) => c.id === job.targetClipId) : null)
        || resolveTimelineTime(currentTimeRef.current)?.clip
        || clips[0];
      if (!targetClip) {
        throw new PreviewIntegrationError(
          "PREVIEW_CLIP_NOT_FOUND",
          "Target timeline clip could not be located",
          { jobId: job.id, clipId: job.targetClipId }
        );
      }
      return await applyProcessedVideoToEditor(
        result.blob || result.outputUrl,
        targetClip.id,
        {
          jobId: job.id,
          hasAlpha: result.hasAlpha ?? job.hasAlpha,
          mimeType: result.mimeType,
        }
      );
    });

    return () => {
      unregisterAttacher();
    };
  }, [applyProcessedVideoToEditor, clips, resolveTimelineTime]);

  // Subscribe to background Video Job Manager completions (for jobs completed while elsewhere)
  useEffect(() => {
    const unsubscribe = VideoJobManager.getInstance().subscribeCompleted(async (job) => {
      if (job.result && (job.result.blob || job.result.outputUrl)) {
        if (job.id && (appliedJobsRef.current.has(job.id) || VideoJobManager.getInstance().isJobApplied(job.id))) {
          return;
        }
        const targetClip = (job.targetClipId ? clips.find((c) => c.id === job.targetClipId) : null)
          || resolveTimelineTime(currentTimeRef.current)?.clip
          || clips[0];

        if (targetClip) {
          console.log(`[EditorScreen] Video job ${job.id} completed. Applying output to clip ${targetClip.id}`);
          const applied = await applyProcessedVideoToEditor(
            job.result.blob || job.result.outputUrl || "",
            targetClip.id,
            {
              jobId: job.id,
              hasAlpha: job.hasAlpha,
              mimeType: job.result.mimeType,
            }
          );
          if (applied) {
            playSfx("success");
            toast.success(
              getLang() === "ar"
                ? "تم تحديث شاشة المعاينة بالفيديو المعالج بالذكاء الاصطناعي بنجاح!"
                : "Editor preview updated with processed AI video!"
            );
          }
        }
      }
    });

    return () => {
      unsubscribe();
    };
  }, [applyProcessedVideoToEditor, clips, resolveTimelineTime]);

  // Preload a clip into a standby video element without affecting audio or UI
  const preloadSlot = useCallback((
    el: HTMLVideoElement | null, 
    targetClip: typeof clips[0] | null, 
    targetMedia: MediaItem | null | undefined
  ) => {
    if (!el || !targetClip || !targetMedia || targetMedia.type !== "video") return;
    const targetSourceUrl = resolvePreviewSource(targetClip.id) || targetMedia.processedUrl || targetMedia.url;
    if (el.src !== targetSourceUrl && targetSourceUrl) {
      el.src = targetSourceUrl;
      el.preload = "auto";
    }
    el.muted = true;
    el.playbackRate = clipSpeedAtTimeline(targetClip, 0);
    const targetIn = targetClip.in || 0.001;
    if (Math.abs(el.currentTime - targetIn) > 0.06 || el.currentTime === 0) {
      try { el.currentTime = targetIn; } catch {}
    }
  }, [resolvePreviewSource]);

  // Dual-video ping-pong synchronization effect: handles gapless clip transitions
  const resolvedClipId = resolved?.clip.id;
  const resolvedClipIndex = resolved?.clipIndex;
  const resolvedMediaTime = resolved?.mediaTime;
  const resolvedClipSpeed = resolved
    ? clipSpeedAtTimeline(resolved.clip, Math.max(0, currentTime - resolved.clipStart))
    : undefined;

  useEffect(() => {
    if (!resolvedClipId || !activeMedia) return;
    const curSlot = activeSlotRef.current;
    const activeEl = curSlot === 0 ? videoRefA.current : videoRefB.current;
    const standbyEl = curSlot === 0 ? videoRefB.current : videoRefA.current;
    const nextIdx = (resolvedClipIndex ?? 0) + 1;
    const nextClip = nextIdx < clips.length ? clips[nextIdx] : null;
    const nextMedia = nextClip ? getMediaById(nextClip.mediaId) : null;

    if (activeMedia.type !== "video") {
      setMediaError(false);
      if (videoRefA.current) { try { videoRefA.current.pause(); } catch {} }
      if (videoRefB.current) { try { videoRefB.current.pause(); } catch {} }
      // If current media is an image, pause video elements and preload next clip if video
      if (nextClip && nextMedia?.type === "video" && standbyEl) {
        preloadSlot(standbyEl, nextClip, nextMedia);
        if (curSlot === 0) slot1ClipIdRef.current = nextClip.id;
        else slot0ClipIdRef.current = nextClip.id;
      }
      return;
    }

    const currentClipId = resolvedClipId;
    const currentVideoUrl = resolvePreviewSource(currentClipId) || activeMedia.processedUrl || activeMedia.url;
    const standbyPreloadedId = curSlot === 0 ? slot1ClipIdRef.current : slot0ClipIdRef.current;

    // Check if the upcoming clip was already preloaded into the standby slot
    if (standbyPreloadedId === currentClipId && standbyEl) {
      // Seamless ping-pong swap: switch active slot without any re-buffering!
      const newSlot: 0 | 1 = curSlot === 0 ? 1 : 0;
      activeSlotRef.current = newSlot;
      // Clear activated standby ref so it doesn't loop trigger
      if (curSlot === 0) slot1ClipIdRef.current = null;
      else slot0ClipIdRef.current = null;

      setActiveSlot(newSlot);
      videoRef.current = standbyEl;
      // The preloaded standby already holds a decoded frame in most cases;
      // reveal it only when it really has current frame data.
      setMediaError(false);
      setMediaReady(standbyEl.readyState >= 2);

      // Active element audio setup
      standbyEl.muted = videoMuted;
      const targetVol = (videoVolume ?? 1) * (activeVolume ?? 1) * clipAutoGain;
      standbyEl.volume = Math.max(0, Math.min(1, targetVol));
      standbyEl.playbackRate = resolvedClipSpeed && resolvedClipSpeed > 0 ? resolvedClipSpeed : 1;

      // Ensure exact start position
      const target = resolvedMediaTime || 0.001;
      if (Math.abs(standbyEl.currentTime - target) > 0.15) {
        try { standbyEl.currentTime = target; } catch {}
      }

      if (isPlayingRef.current) {
        standbyEl.play().catch(() => {});
      }

      // Decommission previous slot to standby
      if (activeEl) {
        activeEl.muted = true;
        activeEl.pause();
      }

      // Immediately preload the next upcoming clip into the newly vacated standby slot
      if (nextClip && nextMedia?.type === "video" && activeEl) {
        preloadSlot(activeEl, nextClip, nextMedia);
        if (newSlot === 0) slot1ClipIdRef.current = nextClip.id;
        else slot0ClipIdRef.current = nextClip.id;
      } else {
        if (newSlot === 0) slot1ClipIdRef.current = null;
        else slot0ClipIdRef.current = null;
      }
    } else {
      // Direct load (initial load, timeline scrub, or seek)
      if (activeEl) {
        if (activeEl.src !== currentVideoUrl && currentVideoUrl) {
          activeEl.src = currentVideoUrl;
          activeEl.preload = "auto";
        }
        if (
          currentVideoUrl &&
          activeEl.readyState >= 2 &&
          activeEl.videoWidth > 0 &&
          (activeEl.src === currentVideoUrl ||
            (!!activeEl.currentSrc && activeEl.currentSrc.includes(currentVideoUrl)))
        ) {
          setMediaReady(true);
          setMediaError(false);
        }
        activeEl.muted = videoMuted;
        const targetVol = (videoVolume ?? 1) * (activeVolume ?? 1) * clipAutoGain;
        activeEl.volume = Math.max(0, Math.min(1, targetVol));
        activeEl.playbackRate = resolvedClipSpeed && resolvedClipSpeed > 0 ? resolvedClipSpeed : 1;
        const target = resolvedMediaTime || 0.001;
        const threshold = (isPlayingRef.current && !activeEl.paused) ? 0.35 : 0.05;
        if (Math.abs(activeEl.currentTime - target) > threshold || activeEl.currentTime === 0) {
          try { activeEl.currentTime = target; } catch {}
        }
        if (isPlayingRef.current && activeEl.paused) {
          activeEl.play().catch(() => {});
        }
        if (curSlot === 0) slot0ClipIdRef.current = currentClipId;
        else slot1ClipIdRef.current = currentClipId;
      }

      // Preload next clip into standby slot
      if (nextClip && nextMedia?.type === "video" && standbyEl) {
        preloadSlot(standbyEl, nextClip, nextMedia);
        if (curSlot === 0) slot1ClipIdRef.current = nextClip.id;
        else slot0ClipIdRef.current = nextClip.id;
      }
    }
  }, [resolvedClipId, resolvedClipIndex, resolvedMediaTime, resolvedClipSpeed, activeMedia?.id, activeMedia?.type, clips, videoMuted, videoVolume, activeVolume, clipAutoGain, preloadSlot, getMediaById, resolvePreviewSource]);

  // Seamless source swap when toggling between original and processed AI video
  useEffect(() => {
    if (!resolvedClipId) return;
    const curSlot = activeSlotRef.current;
    const activeEl = curSlot === 0 ? videoRefA.current : videoRefB.current;
    if (!activeEl) return;

    const targetUrl = resolvePreviewSource(resolvedClipId);
    if (targetUrl && activeEl.src !== targetUrl) {
      const currentTimePos = activeEl.currentTime;
      const wasPlaying = isPlayingRef.current && !activeEl.paused;
      activeEl.src = targetUrl;
      try { activeEl.currentTime = currentTimePos; } catch {}
      if (wasPlaying) {
        activeEl.play().catch(() => {});
      }
    }
  }, [resolvedClipId, resolvePreviewSource]);

  const videoFxChainRef = useRef<ReturnType<typeof attachFxChain> | null>(null);

  // Synchronize audio volume and mute across dual slots (standby is always muted)
  useEffect(() => {
    const vA = videoRefA.current;
    const vB = videoRefB.current;
    const rawVol = (videoVolume ?? 1) * (activeVolume ?? 1) * clipAutoGain;
    const effectiveVol = videoMuted ? 0 : Math.max(0, Number.isFinite(rawVol) ? rawVol : 1);
    const clampedVol = Math.max(0, Math.min(1, effectiveVol));
    const chain = videoFxChainRef.current;

    const applyActive = (el: HTMLVideoElement | null) => {
      if (!el) return;
      el.muted = videoMuted;
      if (chain) {
        // WebAudio gain path supports the shared +12 dB auto-level boost.
        el.volume = 1;
        try {
          chain.gain.gain.value = effectiveVol;
        } catch {
          el.volume = clampedVol;
        }
      } else {
        el.volume = clampedVol;
      }
    };

    if (activeSlot === 0) {
      applyActive(vA);
      if (vB) vB.muted = true;
    } else {
      applyActive(vB);
      if (vA) vA.muted = true;
    }
  }, [activeSlot, videoMuted, videoVolume, activeVolume, clipAutoGain]);

  useEffect(() => {
    const activeEl = activeSlot === 0 ? videoRefA.current : videoRefB.current;
    if (videoFxChainRef.current) {
      videoFxChainRef.current.cleanup();
      videoFxChainRef.current = null;
    }
    if (!activeEl || activeMedia?.type !== "video") return;
    const rawVol = (videoVolume ?? 1) * (activeVolume ?? 1) * clipAutoGain;
    const effectiveVol = videoMuted ? 0 : Math.max(0, Number.isFinite(rawVol) ? rawVol : 1);
    try {
      const ctx = getAudioContext();
      if (!ctx) {
        activeEl.volume = Math.max(0, Math.min(1, effectiveVol));
        return;
      }
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      const chain = attachFxChain(ctx, activeEl, videoAudioFx || "none", effectiveVol, videoMuted);
      activeEl.volume = 1;
      chain.gain.gain.value = effectiveVol;
      videoFxChainRef.current = chain;
    } catch (e) {
      activeEl.volume = Math.max(0, Math.min(1, effectiveVol));
      console.warn("videoFxChain error", e);
    }
    return () => {
      if (videoFxChainRef.current) {
        try {
          videoFxChainRef.current.cleanup();
        } catch {}
        videoFxChainRef.current = null;
      }
    };
  }, [activeSlot, videoAudioFx, videoMuted, videoVolume, activeVolume, clipAutoGain, activeMedia?.id, activeMedia?.type, resolvedClipId]);

  useEffect(() => {
    if (!isPlaying || !hasMedia) return;
    lastTickRef.current = performance.now();
    lastUiStateRef.current = performance.now();
    const activeEl = activeSlotRef.current === 0 ? videoRefA.current : videoRefB.current;
    const curR = resolveTimelineTime(currentTimeRef.current);
    const curMedia = curR ? getMediaById(curR.clip.mediaId) : null;
    if (activeEl && curMedia?.type === "video") {
      activeEl.play().catch(() => {
        setIsPlaying(false);
        isPlayingRef.current = false;
      });
    }

    const tick = (now: number) => {
      if (!isPlayingRef.current) return;

      const dt = (now - lastTickRef.current) / 1000;
      lastTickRef.current = now;

      const nextTime = currentTimeRef.current + dt;

      if (nextTime >= totalDuration) {
        setIsPlaying(false);
        isPlayingRef.current = false;
        setCurrentTime(totalDuration);
        currentTimeRef.current = totalDuration;
        videoRefA.current?.pause();
        videoRefB.current?.pause();
        return;
      }

      currentTimeRef.current = nextTime;
      // Keep the clock ref at display refresh rate (audio/video sync) while
      // publishing React state at ~30 Hz so panels/timelines don't rerender 60x/s.
      if (now - lastUiStateRef.current >= 32) {
        lastUiStateRef.current = now;
        setCurrentTime(nextTime);
      }

      // Soft lock: active video element is kept in close alignment with timeline time
      const curActive = activeSlotRef.current === 0 ? videoRefA.current : videoRefB.current;
      const r = resolveTimelineTime(nextTime);
      const timelineMedia = r ? getMediaById(r.clip.mediaId) : null;
      if (timelineMedia?.type !== "video") {
        videoRefA.current?.pause();
        videoRefB.current?.pause();
      } else if (r && curActive && !curActive.paused && !curActive.seeking) {
        // Variable-speed clips need the element's own clock to match the curve,
        // otherwise every frame would be a seek.
        const handledByCurve = (r.clip.speedCurve?.length ?? 0) > 1;
        const expectedRate = clipSpeedAtTimeline(r.clip, nextTime - r.clipStart);
        if (handledByCurve && Math.abs((curActive.playbackRate || 1) - expectedRate) > 0.02) {
          try { curActive.playbackRate = expectedRate; } catch {}
        }
        const expected = r.mediaTime;
        const drift = Math.abs(curActive.currentTime - expected);
        // If drift is moderate, gently soft-adjust without triggering hard decoder stall
        if (drift > (handledByCurve ? 0.12 : 0.28)) {
          try { curActive.currentTime = expected; } catch {}
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    const elA = videoRefA.current;
    const elB = videoRefB.current;
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      elA?.pause();
      elB?.pause();
    };
  }, [isPlaying, hasMedia, totalDuration, resolveTimelineTime, getMediaById]);

  const seek = useCallback((t: number) => {
    setIsPlaying(false);
    isPlayingRef.current = false;
    setCurrentTime(t);
    currentTimeRef.current = t;

    videoRefA.current?.pause();
    videoRefB.current?.pause();

    const r = resolveTimelineTime(t);
    if (!r) return;
    const m = getMediaById(r.clip.mediaId);

    activeSlotRef.current = 0;
    setActiveSlot(0);
    videoRef.current = videoRefA.current;

    if (m?.type === "video" && videoRefA.current) {
      const activeVideoUrl = resolvePreviewSource(r.clip.id);
      if (videoRefA.current.src !== activeVideoUrl && activeVideoUrl) {
        videoRefA.current.src = activeVideoUrl;
        videoRefA.current.preload = "auto";
      }
      try { videoRefA.current.currentTime = r.mediaTime || 0.001; } catch {}
      videoRefA.current.playbackRate = clipSpeedAtTimeline(r.clip, 0);
      videoRefA.current.muted = videoMuted;
      slot0ClipIdRef.current = r.clip.id;
    }

    // Preload next clip in slot 1
    const nextIdx = r.clipIndex + 1;
    if (nextIdx < clips.length) {
      const nextC = clips[nextIdx];
      const nextM = getMediaById(nextC.mediaId);
      if (nextM?.type === "video" && videoRefB.current) {
        const nextVideoUrl = resolvePreviewSource(nextC.id);
        if (videoRefB.current.src !== nextVideoUrl && nextVideoUrl) {
          videoRefB.current.src = nextVideoUrl;
          videoRefB.current.preload = "auto";
        }
        videoRefB.current.muted = true;
        videoRefB.current.playbackRate = clipSpeedAtTimeline(nextC, 0);
        try { videoRefB.current.currentTime = nextC.in || 0.001; } catch {}
        slot1ClipIdRef.current = nextC.id;
      }
    }
  }, [resolveTimelineTime, getMediaById, clips, videoMuted, resolvePreviewSource]);

  const formatTime = (s: number) => {
    const min = Math.floor(s / 60), sec = Math.floor(s % 60), ms = Math.floor((s % 1) * 10);
    return `${min}:${sec.toString().padStart(2, "0")}.${ms}`;
  };

  const togglePlay = () => {
    if (hasMedia) {
      if (currentTime >= totalDuration - 0.05) {
        seek(0);
      }
      setIsPlaying((p) => {
        const next = !p;
        isPlayingRef.current = next;
        return next;
      });
    }
  };

  // Haptic vibration helper
  const vibrate = (ms = 10) => { try { navigator.vibrate?.(ms); } catch {} };

  // Pinch-to-zoom on preview
  const onPreviewTouchStart = useCallback((e: React.TouchEvent) => {
    if (isFullscreen) return;
    const target = e.target as HTMLElement;
    if (
      target.closest("[data-caption-text]") ||
      target.closest("[data-caption-overlay]") ||
      target.closest("[data-interactive-overlay]") ||
      target.closest("button")
    ) {
      return;
    }
    if (!resolved?.clip) return;
    const currentScale = resolved.clip.scale ?? 1;
    const currentPanX = resolved.clip.panX ?? 0;
    const currentPanY = resolved.clip.panY ?? 0;
    const currentRotation = resolved.clip.rotation ?? 0;

    hasMovedRef.current = false;

    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = {
        dist: Math.hypot(dx, dy), scale: currentScale,
        panX: currentPanX, panY: currentPanY,
        angle: Math.atan2(dy, dx) * (180 / Math.PI),
        rotation: currentRotation,
        cx: (e.touches[0].clientX + e.touches[1].clientX) / 2,
        cy: (e.touches[0].clientY + e.touches[1].clientY) / 2,
      };
      hasMovedRef.current = true;
      setShowFrame(true);
    } else if (e.touches.length === 1) {
      panRef.current = {
        startX: e.touches[0].clientX, startY: e.touches[0].clientY,
        panX: currentPanX, panY: currentPanY,
      };
      setShowFrame(true);
    }
  }, [resolved, isFullscreen]);

  const onPreviewTouchMove = useCallback((e: React.TouchEvent) => {
    if (isFullscreen || !resolved?.clip) return;
    if (e.touches.length === 2 && pinchRef.current) {
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const newScale = Math.max(0.3, Math.min(4, pinchRef.current.scale * (dist / pinchRef.current.dist)));
      const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      
      const angle = Math.atan2(dy, dx) * (180 / Math.PI);
      const angleDiff = angle - pinchRef.current.angle;

      updateActiveClip({
        scale: newScale,
        panX: pinchRef.current.panX + (cx - pinchRef.current.cx),
        panY: pinchRef.current.panY + (cy - pinchRef.current.cy),
        rotation: pinchRef.current.rotation + angleDiff,
      });
    } else if (e.touches.length === 1 && panRef.current) {
      const dx = e.touches[0].clientX - panRef.current.startX;
      const dy = e.touches[0].clientY - panRef.current.startY;
      if (Math.hypot(dx, dy) > 8) {
        hasMovedRef.current = true;
        setIsPanningPreview(true);
      }
      updateActiveClip({
        panX: panRef.current.panX + dx,
        panY: panRef.current.panY + dy,
      });
    }
  }, [resolved, updateActiveClip, isFullscreen]);

  const onPreviewTouchEnd = useCallback(() => {
    pinchRef.current = null;
    panRef.current = null;
    setIsPanningPreview(false);
    setTimeout(() => setShowFrame(false), 1200);
  }, []);

  // Desktop mouse/wheel interaction for preview
  const onPreviewMouseDown = useCallback((e: React.MouseEvent) => {
    if (isFullscreen) return;
    const target = e.target as HTMLElement;
    if (
      target.closest("[data-caption-text]") ||
      target.closest("[data-caption-overlay]") ||
      target.closest("[data-interactive-overlay]") ||
      target.closest("button")
    ) {
      return;
    }
    if (!resolved?.clip) return;
    const currentPanX = resolved.clip.panX ?? 0;
    const currentPanY = resolved.clip.panY ?? 0;

    hasMovedRef.current = false;

    panRef.current = {
      startX: e.clientX, startY: e.clientY,
      panX: currentPanX, panY: currentPanY,
    };
    setShowFrame(true);
  }, [resolved, isFullscreen]);

  const onPreviewMouseMove = useCallback((e: React.MouseEvent) => {
    if (isFullscreen || !resolved?.clip) return;
    if (panRef.current) {
      const dx = e.clientX - panRef.current.startX;
      const dy = e.clientY - panRef.current.startY;
      if (Math.hypot(dx, dy) > 8) {
        hasMovedRef.current = true;
        setIsPanningPreview(true);
      }
      updateActiveClip({
        panX: panRef.current.panX + dx,
        panY: panRef.current.panY + dy,
      });
    }
  }, [resolved, updateActiveClip, isFullscreen]);

  const onPreviewMouseUp = useCallback(() => {
    panRef.current = null;
    setIsPanningPreview(false);
    setTimeout(() => setShowFrame(false), 1200);
  }, []);

  const startCornerScaleDrag = useCallback((e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (isFullscreen || !resolved?.clip || !previewRef.current) return;
    const rect = previewRef.current.getBoundingClientRect();
    const currentPanX = resolved.clip.panX ?? 0;
    const currentPanY = resolved.clip.panY ?? 0;
    const currentScale = resolved.clip.scale ?? 1;
    const centerX = rect.left + rect.width / 2 + currentPanX;
    const centerY = rect.top + rect.height / 2 + currentPanY;
    const startDist = Math.max(20, Math.hypot(e.clientX - centerX, e.clientY - centerY));

    setShowFrame(true);
    setIsPanningPreview(true);

    const onMove = (ev: PointerEvent) => {
      const dist = Math.max(10, Math.hypot(ev.clientX - centerX, ev.clientY - centerY));
      const newScale = Math.max(0.3, Math.min(4, currentScale * (dist / startDist)));
      updateActiveClip({ scale: newScale });
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setIsPanningPreview(false);
      setTimeout(() => setShowFrame(false), 1200);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }, [isFullscreen, resolved, updateActiveClip]);

  const onPreviewWheel = useCallback((e: React.WheelEvent) => {
    if (isFullscreen) return;
    const target = e.target as HTMLElement;
    if (
      target.closest("[data-caption-text]") ||
      target.closest("[data-caption-overlay]") ||
      target.closest("[data-interactive-overlay]")
    ) {
      return;
    }
    if (!resolved?.clip) return;
    const currentScale = resolved.clip.scale ?? 1;
    const currentPanX = resolved.clip.panX ?? 0;
    const currentPanY = resolved.clip.panY ?? 0;

    const delta = e.deltaY < 0 ? 0.1 : -0.1;
    const newScale = Math.max(0.3, Math.min(4, currentScale + delta));
    setShowFrame(true);
    
    updateActiveClip({
      scale: newScale,
      panX: currentPanX,
      panY: currentPanY,
    });
  }, [resolved, updateActiveClip, isFullscreen]);

  const deletableItem = useMemo(() => {
    if (!hasMedia) return null;
    if (focusedTrack === "video") {
      if (resolved?.clip) {
        return { type: "video", id: resolved.clip.id, label: getLang() === "ar" ? "المقطع الحالي" : "Current Clip" };
      }
    } else if (focusedTrack === "caption") {
      const activeCap = captions.find(c => currentTime >= c.start && currentTime <= c.end);
      if (activeCap) {
        return { type: "caption", id: activeCap.id, label: getLang() === "ar" ? "الترجمة الحالية" : "Current Caption" };
      }
    } else if (focusedTrack === "audio") {
      const activeAud = audioTracks.find(a => currentTime >= a.start && currentTime <= a.start + a.duration);
      if (activeAud) {
        return { type: "audio", id: activeAud.id, label: getLang() === "ar" ? "المقطع الصوتي الحالي" : "Current Audio" };
      }
    } else if (focusedTrack === "filter") {
      const activeFilt = filters.find(f => currentTime >= f.start && currentTime <= f.end);
      if (activeFilt) {
        return { type: "filter", id: activeFilt.id, label: getLang() === "ar" ? "الفلتر الحالي" : "Current Filter" };
      }
    } else if (focusedTrack === "vfx") {
      const activeVfxItem = vfx.find(v => currentTime >= v.start && currentTime <= v.end);
      if (activeVfxItem) {
        return { type: "vfx", id: activeVfxItem.id, label: getLang() === "ar" ? "المؤثر البصري الحالي" : "Current VFX" };
      }
    } else if (focusedTrack === "overlay") {
      if (selectedOverlayId) {
        const o = overlays.find(item => item.id === selectedOverlayId);
        if (o) {
          return { type: "overlay", id: o.id, label: getLang() === "ar" ? "الملصق/الطبقة المحددة" : "Selected Overlay" };
        }
      }
      const activeOv = overlays.find(o => currentTime >= o.start && currentTime <= o.end);
      if (activeOv) {
        return { type: "overlay", id: activeOv.id, label: getLang() === "ar" ? "الطبقة الحالية" : "Current Overlay" };
      }
    }
    return null;
  }, [hasMedia, focusedTrack, resolved?.clip, captions, audioTracks, filters, vfx, overlays, selectedOverlayId, currentTime]);

  const handleDeleteItem = useCallback(() => {
    const item = deletableItem;
    if (!item) {
      toast.error(getLang() === "ar" ? "لا يوجد عنصر محدد في هذا المسار لحذفه" : "No element selected on this track to delete");
      return;
    }

    if (item.type === "video") {
      removeClip(item.id);
      toast.success(getLang() === "ar" ? "تم حذف المقطع بنجاح" : "Clip removed successfully");
    } else if (item.type === "caption") {
      removeCaption(item.id);
      toast.success(getLang() === "ar" ? "تم حذف النص/الترجمة بنجاح" : "Caption removed successfully");
    } else if (item.type === "audio") {
      removeAudioTrack(item.id);
      setAudioBeats([]);
      toast.success(getLang() === "ar" ? "تم حذف المقطع الصوتي بنجاح" : "Audio track removed successfully");
    } else if (item.type === "filter") {
      removeFilter(item.id);
      toast.success(getLang() === "ar" ? "تم حذف الفلتر بنجاح" : "Filter removed successfully");
    } else if (item.type === "vfx") {
      removeVfx(item.id);
      toast.success(getLang() === "ar" ? "تم حذف المؤثر البصري بنجاح" : "VFX removed successfully");
    } else if (item.type === "overlay") {
      removeOverlay(item.id);
      if (selectedOverlayId === item.id) {
        setSelectedOverlayId(null);
      }
      toast.success(getLang() === "ar" ? "تم حذف الطبقة/الملصق بنجاح" : "Overlay removed successfully");
    }
    vibrate(20);
  }, [deletableItem, removeClip, removeCaption, removeAudioTrack, removeFilter, removeVfx, removeOverlay, selectedOverlayId, setAudioBeats]);

  const handleRatioChange = (i: number) => {
    setActiveRatio(i);
    setUserHasSetRatio(true);
    vibrate(15);
  };

  const autoDetectRatio = useCallback((width: number, height: number, force: boolean = false) => {
    if (!width || !height) return;
    if (userHasSetRatio && !force) return;
    const bestIndex = findClosestRatioIndex(width, height);
    setActiveRatio((prev) => (prev === bestIndex ? prev : bestIndex));
  }, [userHasSetRatio]);

  // Automatically detect and match preview aspect ratio to active video/media dimensions
  useEffect(() => {
    if (!userHasSetRatio && activeMedia?.width && activeMedia?.height) {
      autoDetectRatio(activeMedia.width, activeMedia.height);
    }
  }, [activeMedia?.width, activeMedia?.height, userHasSetRatio, autoDetectRatio]);

  const previewFrameStyle = useMemo<React.CSSProperties>(() => {
    const ratioW = ASPECT_RATIOS[activeRatio]?.w ?? 16;
    const ratioH = ASPECT_RATIOS[activeRatio]?.h ?? 9;
    return {
      width: `min(100cqw, calc(100cqh * ${ratioW} / ${ratioH}))`,
      height: `min(100cqh, calc(100cqw * ${ratioH} / ${ratioW}))`,
      aspectRatio: `${ratioW} / ${ratioH}`,
      maxWidth: "100%",
      maxHeight: "100%",
      position: "relative",
    };
  }, [activeRatio]);

  const tools = [
    { id: "agent", icon: Bot, label: getLang() === "ar" ? "المخرج" : "Director" },
    { id: "ai", icon: Sparkles, label: getLang() === "ar" ? "أدوات AI" : "AI Tools" },
    { id: "cut", icon: Scissors, label: t("tool.cut") },
    { id: "freeze", icon: PauseCircle, label: getLang() === "ar" ? "التوقف" : "Freeze Frame" },
    { id: "smart-cut", icon: Zap, label: t("tool.smartCut") },
    { id: "delete", icon: Trash2, label: t("tool.delete") },
    { id: "speed", icon: Gauge, label: t("tool.speed") },
    { id: "transition", icon: Wand2, label: t("tool.transition") },
    { id: "caption", icon: Type, label: t("tool.caption") },
    { id: "music", icon: Music, label: t("tool.music") },
    { id: "filter", icon: Palette, label: t("tool.filter") },
    { id: "vfx", icon: Sparkles, label: t("tool.vfx") },
    { id: "overlay", icon: Layers, label: t("tool.overlay") },
    { id: "motion", icon: Activity, label: getLang() === "ar" ? "موشن جرافيك" : "Motion Graphics" },
    { id: "mask", icon: CircleDot, label: getLang() === "ar" ? "أقنعة شكلية" : "Shape Masks" },
    { id: "cover", icon: Clapperboard, label: t("tool.cover") },
    { id: "ratio", icon: Ratio, label: t("tool.ratio") },
  ];

  // Push real editor state to the native chrome (undo/redo/selection/play).
  const lastStatePushRef = useRef(0);
  useEffect(() => {
    const now = Date.now();
    if (now - lastStatePushRef.current < 300) return;
    lastStatePushRef.current = now;
    const state = {
      canUndo: canUndo,
      canRedo: canRedo,
      hasMedia,
      hasSelection: Boolean(deletableItem),
      playing: isPlaying,
      tool: tool,
    };
    callNative("VireonEditor", "reportState", { state }).catch(() => {
      /* the native bar simply keeps its last known state */
    });
  }, [canUndo, canRedo, hasMedia, deletableItem, isPlaying, tool]);

  // Immediate manual cut at the playhead — no panel
  const handleManualCut = () => {
    splitTrackAt(focusedTrack || "video", currentTime);
  };

  // Capture freeze frame image at current playhead position
  const handleFreezeFrame = useCallback(() => {
    let frameDataUrl: string | null = null;

    if (activeMedia?.type === "image" && activeMedia.url) {
      frameDataUrl = activeMedia.url;
    } else {
      const activeEl = activeSlotRef.current === 0 ? videoRefA.current : videoRefB.current;
      if (activeEl && activeEl.readyState >= 1) {
        try {
          const canvas = document.createElement("canvas");
          const w = activeEl.videoWidth || 1280;
          const h = activeEl.videoHeight || 720;
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(activeEl, 0, 0, w, h);
            frameDataUrl = canvas.toDataURL("image/png");
          }
        } catch (e) {
          console.error("Freeze frame canvas capture error:", e);
        }
      }
    }

    if (!frameDataUrl || frameDataUrl.length < 50) {
      toast.error(getLang() === "ar" ? "تعذر التقاط صورة الفريم الحالي، يرجى التأكد من تشغيل الفيديو" : "Failed to capture current frame, ensure video is loaded");
      return;
    }

    addFreezeFrameAt(currentTime, frameDataUrl, 3.0);
    playSfx("ding");
  }, [activeMedia, currentTime, addFreezeFrameAt]);

  const onToolClick = (id: string) => {
    if (id === "cut") { handleManualCut(); }
    else if (id === "freeze") { handleFreezeFrame(); }
    else if (id === "smart-cut") { setFocusedTrack("video"); setShowSmartCut(true); }
    else if (id === "delete") { handleDeleteItem(); }
    else if (id === "ai") { setTool(tool === "ai" ? null : "ai"); setFocusedTrack("video"); }
    else if (id === "agent") { setTool(tool === "agent" ? null : "agent"); setFocusedTrack("video"); }
    else if (id === "keyframe") { setTool(tool === "keyframe" ? null : "keyframe"); setFocusedTrack("video"); }
    else if (id === "speed") { setTool(tool === "speed" ? null : "speed"); setFocusedTrack("video"); }
    else if (id === "cover") { setTool(tool === "cover" ? null : "cover"); }
    else if (id === "caption") { setTool(tool === "caption" ? null : "caption"); setFocusedTrack("caption"); }
    else if (id === "music") { setTool(tool === "music" ? null : "music"); setFocusedTrack("audio"); }
    else if (id === "filter") { setTool(tool === "filter" ? null : "filter"); setFocusedTrack("filter"); }
    else if (id === "vfx") { setTool(tool === "vfx" ? null : "vfx"); setFocusedTrack("vfx"); }
    else if (id === "overlay") { setTool(tool === "overlay" ? null : "overlay"); setFocusedTrack("overlay"); }
    else if (id === "motion") { setTool(tool === "motion" ? null : "motion"); setFocusedTrack("overlay"); }
    else if (id === "mask") {
      setTool(tool === "mask" ? null : "mask");
      if (!focusedTrack || focusedTrack === "audio" || focusedTrack === "filter" || focusedTrack === "vfx") {
        setFocusedTrack("video");
      }
    }
    else if (id === "ratio") { setTool(tool === "ratio" ? null : "ratio"); }
    else if (id === "transition") {
      if (clips.length < 2) { toast.error(t("toast.needTwoClips")); return; }
      setTransitionClipId(clips[1].id);
      setTool("transition");
      setFocusedTrack("video");
    }
  };

  // When clicking on video timeline track area, focus it
  const onVideoTrackFocus = useCallback(() => {
    setFocusedTrack("video");
  }, []);

  const onDetectBeats = async () => {
    const tAudio = (selectedAudioTrackId ? audioTracks.find((a) => a.id === selectedAudioTrackId) : null) || audioTracks.find((a) => a.file || a.url);
    if (!tAudio) { toast.error(t("toast.uploadMusicFirst")); return; }
    setDetectingBeats(true);
    setBeatProgress(5);
    await new Promise((r) => setTimeout(r, 60));
    try {
      const info = tAudio.file
        ? await analyzeBeats(tAudio.file, undefined, (p) => setBeatProgress(Math.min(99, Math.round(p))))
        : await analyzeBeatsFromUrl(tAudio.url, undefined, (p) => setBeatProgress(Math.min(99, Math.round(p))));
      const beatsOnTimeline = info.beats
        .filter((b) => b >= tAudio.offset && b <= tAudio.offset + tAudio.duration)
        .map((b) => tAudio.start + (b - tAudio.offset))
        .filter((b) => b > 0 && b < totalDuration);
      
      updateAudioTrack(tAudio.id, { beats: beatsOnTimeline, bpm: info.bpm });
      setAudioBeats(beatsOnTimeline);
      setSelectedAudioTrackId(tAudio.id);
      toast.success(
        getLang() === "ar"
          ? `[${tAudio.name}] BPM ≈ ${Number(info.bpm.toFixed(1))} — ${beatsOnTimeline.length} ضربة (عرضت على المسار المحدد فقط)`
          : `[${tAudio.name}] BPM ≈ ${Number(info.bpm.toFixed(1))} — ${beatsOnTimeline.length} beats (mapped to selected track)`
      );
    } catch (e) {
      console.error(e);
      toast.error(t("toast.beatDetectFailed"));
    } finally {
      setDetectingBeats(false);
      setBeatProgress(0);
    }
  };

  const onExport = () => {
    if (!hasMedia) return;
    setShowExportDialog(true);
  };




  return (
    <div className="h-[100dvh] flex flex-col bg-background overflow-hidden select-none">
      {/* Top Bar */}
      <div className="relative z-20 bg-background flex items-center justify-between px-3 py-2 border-b border-border flex-shrink-0">
        <div className="flex items-center gap-2">
          <button onClick={onBack} className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-secondary transition-colors">
            <ArrowRight className={`w-5 h-5 text-foreground transition-transform ${isRTL() ? "" : "rotate-180"}`} />
          </button>
          <div className="flex items-center gap-1.5 bg-secondary/50 px-2 py-1 rounded-xl border border-border/60">
            <VireonLogo className="w-5 h-5" />
            <input
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              className="font-heading font-bold text-foreground bg-transparent text-center max-w-[120px] text-xs focus:outline-none focus:bg-secondary/80 rounded px-1"
            />
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={onExport}
            disabled={!hasMedia}
            className="flex items-center gap-1 px-3 py-1.5 rounded-xl gradient-primary glow-primary-sm disabled:opacity-40 font-bold"
          >
            <Download className="w-3.5 h-3.5 text-primary-foreground" />
            <span className="text-[11px] font-bold text-primary-foreground">{t("editor.export")}</span>
          </button>
        </div>
      </div>

      {/* Preview Area (studio stage with responsive height, strictly clipped at stage edges so frame never overflows into top bar or timeline) */}
      <div className="flex items-center justify-center p-3 sm:p-4 flex-shrink-0 relative overflow-hidden z-10 bg-[#07080c]" style={{ height: "clamp(270px, 44vh, 460px)", width: "100%" }}>
        {!hasMedia ? (
          <div className="w-full max-w-sm">
            <div className="aspect-video rounded-2xl border-2 border-dashed border-primary/30 bg-card flex flex-col items-center justify-center gap-3 p-4">
              <div className="w-14 h-14 rounded-2xl bg-primary/10 flex items-center justify-center">
                <Plus className="w-7 h-7 text-primary" />
              </div>
              <p className="font-heading font-bold text-foreground text-center text-sm">{t("editor.addMedia")}</p>
              <div className="flex gap-2 flex-wrap justify-center">
                <MediaPicker accept="video" className="flex items-center gap-1 px-3 py-1.5 rounded-lg gradient-primary text-primary-foreground text-[10px] font-bold">
                  <Video className="w-3 h-3" /> {t("editor.video")}
                </MediaPicker>
                <MediaPicker accept="image" className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-secondary text-secondary-foreground text-[10px] font-bold">
                  <ImageIcon className="w-3 h-3" /> {t("editor.photos")}
                </MediaPicker>
              </div>
            </div>
          </div>
        ) : (
          <div className="h-full flex flex-col items-center justify-center gap-1 w-full relative overflow-visible">
            {/* AI Processed & Background Toggle Overlay on Active Clip */}
            {resolved?.clip && (resolved.clip.processedUrl || activeMedia?.processedUrl) && (
              <div className="absolute top-1 end-2 z-20 flex items-center gap-1.5 animate-in fade-in duration-200">
                {/* AI / Original Toggle Button */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleClipProcessed(resolved.clip.id);
                  }}
                  className={`px-2 py-0.5 rounded-lg backdrop-blur-md border text-[10px] font-bold shadow-md flex items-center gap-1 transition-all active:scale-95 ${
                    resolved.clip.useProcessed !== false
                      ? "bg-primary/90 text-primary-foreground border-primary/40"
                      : "bg-black/75 text-white/80 border-white/20 hover:text-white"
                  }`}
                  title={
                    resolved.clip.useProcessed !== false
                      ? (isRTL() ? "التبديل إلى الفيديو الأصلي" : "Switch to Original Video")
                      : (isRTL() ? "التبديل إلى نتيجة الذكاء الاصطناعي" : "Switch to AI Processed Video")
                  }
                >
                  <Sparkles className="w-3 h-3" />
                  <span>
                    {resolved.clip.useProcessed !== false
                      ? (isRTL() ? "النتيجة الذكية" : "AI Result")
                      : (isRTL() ? "الأصلي" : "Original")}
                  </span>
                </button>

                {/* Alpha Backdrop Selector (if background removed) */}
                {resolved.clip.hasAlpha && resolved.clip.useProcessed !== false && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const curMode = resolved.clip.previewBgMode || "checkerboard";
                      const modes: Array<"checkerboard" | "green" | "black" | "white"> = ["checkerboard", "green", "black", "white"];
                      const nextIdx = (modes.indexOf(curMode as any) + 1) % modes.length;
                      setClipBgMode(resolved.clip.id, modes[nextIdx]);
                    }}
                    className="px-1.5 py-0.5 rounded-lg bg-black/75 backdrop-blur-md border border-white/20 text-[10px] font-bold text-white shadow-md flex items-center gap-1 transition-all hover:bg-black/90 active:scale-95"
                    title={isRTL() ? "تغيير خلفية المعاينة للمفرّغ" : "Change transparent backdrop"}
                  >
                    <span className="text-[11px]">
                      {(resolved.clip.previewBgMode || "checkerboard") === "checkerboard" && "🏁"}
                      {resolved.clip.previewBgMode === "green" && "🟩"}
                      {resolved.clip.previewBgMode === "black" && "⬛"}
                      {resolved.clip.previewBgMode === "white" && "⬜"}
                    </span>
                    <span className="text-[9px] font-medium hidden xs:inline">
                      {(resolved.clip.previewBgMode || "checkerboard") === "checkerboard" && (isRTL() ? "شطرنج" : "Alpha")}
                      {resolved.clip.previewBgMode === "green" && (isRTL() ? "كروما" : "Green")}
                      {resolved.clip.previewBgMode === "black" && (isRTL() ? "أسود" : "Black")}
                      {resolved.clip.previewBgMode === "white" && (isRTL() ? "أبيض" : "White")}
                    </span>
                  </button>
                )}
              </div>
            )}

            {/* Aspect Ratio Canvas Stage Container */}
            <div
              className={
                isFullscreen
                  ? "fixed inset-0 z-[100] bg-black/95 flex flex-col justify-between p-3 sm:p-5 select-none overflow-hidden animate-in fade-in duration-150"
                  : "flex-1 min-h-0 w-full h-full relative flex items-center justify-center select-none overflow-visible"
              }
            >
              {/* When Fullscreen: Dedicated Top Header Bar */}
              {isFullscreen && (
                <div className="w-full flex items-center justify-between px-2 py-1 z-30">
                  <div className="flex items-center gap-2.5 bg-white/10 backdrop-blur-md px-3.5 py-1.5 rounded-full border border-white/15 shadow-md">
                    <span className={`w-2.5 h-2.5 rounded-full ${isPlaying ? "bg-emerald-400 animate-pulse" : "bg-amber-400"}`} />
                    <span className="text-xs font-bold text-white tracking-wide">
                      {getLang() === "ar" ? "معاينة التصميم" : "Design Preview"}
                    </span>
                    <span className="text-[10px] text-white/60 font-mono border-s border-white/20 ps-2">
                      {ASPECT_RATIOS[activeRatio]?.label || activeRatio}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {ASPECT_RATIOS[activeRatio]?.hasSafeZones && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setShowSafeZones((s) => !s); }}
                        className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all border shadow-sm ${
                          showSafeZones ? "bg-primary text-white border-primary" : "bg-white/10 text-white/80 border-white/20 hover:text-white"
                        }`}
                      >
                        {getLang() === "ar" ? "حدود الأمان" : "Safe Zones"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (document.fullscreenElement) {
                          document.exitFullscreen?.().catch(() => {});
                        }
                        setIsFullscreen(false);
                      }}
                      className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center border border-white/20 active:scale-95 transition-all shadow-md"
                      title={getLang() === "ar" ? "إغلاق المعاينة والرجوع للمحرر" : "Exit Preview"}
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Video Stage Canvas (constrained by aspect ratio) */}
              <div
                style={{ containerType: "size" }}
                className={
                  isFullscreen
                    ? "flex-1 min-h-0 w-full flex items-center justify-center p-2 relative overflow-hidden"
                    : "w-full h-full relative flex items-center justify-center overflow-visible"
                }
              >
                <div
                  style={previewFrameStyle}
                  className={`flex items-center justify-center ${
                    isFullscreen ? "overflow-hidden rounded-2xl shadow-2xl border border-white/15 bg-black" : "overflow-visible"
                  }`}
                >
                  {/* Inner Clipped Canvas: clips video & media content strictly to export ratio */}
                  <div
                    ref={previewRef}
                    onClick={() => {
                      if (isFullscreen) {
                        togglePlay();
                      }
                    }}
                    className={`w-full h-full ${
                      isFullscreen ? "cursor-pointer select-none rounded-2xl" : "rounded-xl border border-white/20"
                    } overflow-hidden relative transition-all duration-200 flex items-center justify-center shadow-2xl bg-black`}
                    style={{
                      ...getPreviewBgStyle(),
                    }}
                    onTouchStart={onPreviewTouchStart}
                    onTouchMove={onPreviewTouchMove}
                    onTouchEnd={onPreviewTouchEnd}
                    onMouseDown={onPreviewMouseDown}
                    onMouseMove={onPreviewMouseMove}
                    onMouseUp={onPreviewMouseUp}
                    onMouseLeave={onPreviewMouseUp}
                    onWheel={onPreviewWheel}
                  >
              {/* Blurred Mirror Background Layer for Social Media / YouTube framing (skipped on phones to save a second decoder) */}
              {!isMobileViewport && fitMode === "blur" && activeMedia && mediaReady && (
                <div className="absolute inset-0 overflow-hidden pointer-events-none opacity-50 scale-125 blur-xl select-none">
                  {activeMedia.type === "video" ? (
                    <video src={activePreviewUrl || activeMedia.url} className="w-full h-full object-cover" muted playsInline />
                  ) : (
                    <img src={activeMedia.url} className="w-full h-full object-cover" alt="" />
                  )}
                </div>
              )}

              <div style={{
                transform: `scale(${activeScale}) translate(${activePan.x / activeScale}px, ${activePan.y / activeScale}px) rotate(${activeRotation}deg)`,
                transformOrigin: "center center",
                width: "100%", height: "100%",
                position: "relative",
                transition: (pinchRef.current || panRef.current) ? "none" : "transform 200ms ease-out",
                ...activeClipMaskStyle,
              }}>
                {/* Ping-Pong Video Player Slot A */}
                <video 
                  ref={videoRefA} 
                  className={`absolute inset-0 w-full h-full ${fitMode === "cover" ? "object-cover" : "object-contain"} ${activeSlot === 0 ? transitionClass : ""}`} 
                  playsInline 
                  preload="auto" 
                  disablePictureInPicture
                  onLoadedData={() => {
                    if (activeMedia?.type === "video" && activeSlot === 0) {
                      setMediaReady(true);
                      setMediaError(false);
                    }
                  }}
                  onCanPlay={() => {
                    if (activeMedia?.type === "video" && activeSlot === 0) {
                      setMediaReady(true);
                      setMediaError(false);
                    }
                  }}
                  onSeeked={() => {
                    if (activeMedia?.type === "video" && activeSlot === 0) {
                      setMediaReady(true);
                      setMediaError(false);
                    }
                  }}
                  onError={() => {
                    if (activeMedia?.type === "video" && activeSlot === 0) {
                      setMediaReady(true);
                      setMediaError(true);
                    }
                  }}
                  onLoadedMetadata={(e) => {
                    if (activeMedia?.type === "video" && activeSlot === 0) {
                      autoDetectRatio(e.currentTarget.videoWidth, e.currentTarget.videoHeight);
                    }
                  }}
                  style={{
                    ...transitionStyle,
                    ...cropStyle,
                    opacity: activeSlot === 0 && activeMedia?.type === "video" && mediaReady ? activeOpacity : 0,
                    pointerEvents: activeSlot === 0 ? "auto" : "none",
                    zIndex: activeSlot === 0 ? 2 : 1,
                    filter: [activeFilterStyle, activeVfxStyle.filter].filter(Boolean).join(" ") || undefined,
                    transform: `${activeVfxStyle.transform || ""} scaleX(${activeFlipH ? -1 : 1}) scaleY(${activeFlipV ? -1 : 1})`,
                    ...activeVfxStyle.imageStyle,
                    willChange: "transform, filter",
                    backfaceVisibility: "hidden"
                  }} 
                />

                {/* Ping-Pong Video Player Slot B */}
                <video 
                  ref={videoRefB} 
                  className={`absolute inset-0 w-full h-full ${fitMode === "cover" ? "object-cover" : "object-contain"} ${activeSlot === 1 ? transitionClass : ""}`} 
                  playsInline 
                  preload="auto" 
                  disablePictureInPicture
                  onLoadedData={() => {
                    if (activeMedia?.type === "video" && activeSlot === 1) {
                      setMediaReady(true);
                      setMediaError(false);
                    }
                  }}
                  onCanPlay={() => {
                    if (activeMedia?.type === "video" && activeSlot === 1) {
                      setMediaReady(true);
                      setMediaError(false);
                    }
                  }}
                  onSeeked={() => {
                    if (activeMedia?.type === "video" && activeSlot === 1) {
                      setMediaReady(true);
                      setMediaError(false);
                    }
                  }}
                  onError={() => {
                    if (activeMedia?.type === "video" && activeSlot === 1) {
                      setMediaReady(true);
                      setMediaError(true);
                    }
                  }}
                  onLoadedMetadata={(e) => {
                    if (activeMedia?.type === "video" && activeSlot === 1) {
                      autoDetectRatio(e.currentTarget.videoWidth, e.currentTarget.videoHeight);
                    }
                  }}
                  style={{
                    ...transitionStyle,
                    ...cropStyle,
                    opacity: activeSlot === 1 && activeMedia?.type === "video" && mediaReady ? activeOpacity : 0,
                    pointerEvents: activeSlot === 1 ? "auto" : "none",
                    zIndex: activeSlot === 1 ? 2 : 1,
                    filter: [activeFilterStyle, activeVfxStyle.filter].filter(Boolean).join(" ") || undefined,
                    transform: `${activeVfxStyle.transform || ""} scaleX(${activeFlipH ? -1 : 1}) scaleY(${activeFlipV ? -1 : 1})`,
                    ...activeVfxStyle.imageStyle,
                    willChange: "transform, filter",
                    backfaceVisibility: "hidden"
                  }} 
                />

                {activeMedia?.type === "image" ? (
                  <img key={`${activeMedia.id}-${resolved?.clip.id ?? "clip"}`} src={activeMedia.url} alt={activeMedia.name} className={`absolute inset-0 w-full h-full ${fitMode === "cover" ? "object-cover" : "object-contain"} ${transitionClass}`}
                    onLoad={(e) => {
                      setMediaReady(true);
                      setMediaError(false);
                      const img = e.currentTarget;
                      autoDetectRatio(img.naturalWidth, img.naturalHeight);
                    }}
                    onError={() => {
                      setMediaReady(true);
                      setMediaError(true);
                    }}
                    style={{
                      ...transitionStyle,
                      ...cropStyle,
                      opacity: mediaReady ? activeOpacity : 0,
                      zIndex: 3,
                      filter: [activeFilterStyle, activeVfxStyle.filter].filter(Boolean).join(" ") || undefined,
                      transform: `${activeVfxStyle.transform || ""} scaleX(${activeFlipH ? -1 : 1}) scaleY(${activeFlipV ? -1 : 1})`,
                      ...activeVfxStyle.imageStyle
                    }} />
                ) : null}
              </div>

              {/* Social Media & Video Publishing Safe Zones Overlay */}
              {showSafeZones && (ASPECT_RATIOS[activeRatio]?.hasSafeZones) && (
                <div className="absolute inset-0 pointer-events-none z-25 flex flex-col justify-between p-2 select-none animate-in fade-in duration-200">
                  {ASPECT_RATIOS[activeRatio]?.safeZoneType === "reels_tiktok" && (
                    <>
                      {/* Top bar safe margin */}
                      <div className="h-[14%] w-full border-b border-dashed border-red-500/50 bg-red-500/10 flex items-start justify-center pt-1">
                        <span className="text-[8px] font-bold text-red-300 px-1.5 py-0.5 rounded bg-black/80 shadow">
                          {isRTL() ? "أزرار التطبيق العلوية" : "Top UI Margin"}
                        </span>
                      </div>
                      {/* Middle safe area with right action buttons indicator */}
                      <div className="flex-1 w-full flex justify-between relative items-center">
                        <div className="flex-1 flex items-center justify-center">
                          <span className="text-[9px] font-black text-emerald-400 bg-black/80 px-2 py-0.5 rounded-full border border-emerald-500/40 shadow">
                            {isRTL() ? "✓ منطقة أمان النصوص والملصقات" : "✓ Safe Zone for Text & Stickers"}
                          </span>
                        </div>
                        {/* Right rail icons */}
                        <div className="w-[18%] h-full border-s border-dashed border-red-500/50 bg-red-500/10 flex flex-col items-center justify-center gap-1">
                          <span className="text-[7px] font-bold text-red-300 [writing-mode:vertical-rl] rotate-180">
                            {isRTL() ? "أزرار التفاعل" : "Action Icons"}
                          </span>
                        </div>
                      </div>
                      {/* Bottom bar safe margin */}
                      <div className="h-[22%] w-full border-t border-dashed border-red-500/50 bg-red-500/10 flex items-center justify-center pb-1">
                        <span className="text-[8px] font-bold text-red-300 px-1.5 py-0.5 rounded bg-black/80 shadow">
                          {isRTL() ? "منطقة الوصف والصوت" : "Bottom Caption Margin"}
                        </span>
                      </div>
                    </>
                  )}
                  {ASPECT_RATIOS[activeRatio]?.safeZoneType === "youtube_safe" && (
                    <div className="absolute inset-[6%] border border-dashed border-amber-400/70 rounded-xl flex items-center justify-center">
                      <span className="text-[9px] font-bold text-amber-300 bg-black/80 px-2.5 py-0.5 rounded shadow">
                        {isRTL() ? "منطقة أمان يوتيوب (Title Safe 90%)" : "YouTube Safe Area (90%)"}
                      </span>
                    </div>
                  )}
                  {ASPECT_RATIOS[activeRatio]?.safeZoneType === "instagram_grid" && (
                    <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none">
                      <div className="border-r border-b border-white/25" />
                      <div className="border-r border-b border-white/25" />
                      <div className="border-b border-white/25" />
                      <div className="border-r border-b border-white/25" />
                      <div className="border-r border-b border-white/25" />
                      <div className="border-b border-white/25" />
                      <div className="border-r border-b border-white/25" />
                      <div className="border-r border-b border-white/25" />
                      <div />
                    </div>
                  )}
                </div>
              )}

              {hasMedia && activeMedia && !mediaReady && !mediaError && (
                <div className="absolute inset-0 bg-black/80 backdrop-blur-xs flex flex-col items-center justify-center z-30 animate-in fade-in duration-200">
                  <Loader2 className="w-8 h-8 text-primary animate-spin" />
                </div>
              )}

              {mediaError && (
                <div className="absolute inset-0 bg-slate-950 flex flex-col items-center justify-center p-4 z-30 text-center gap-2">
                  <Video className="w-8 h-8 text-rose-400 opacity-80" />
                  <p className="text-xs font-bold text-foreground">
                    {isRTL() ? "تعذر تشغيل هذا المقطع" : "Unable to play clip"}
                  </p>
                  <p className="text-[10px] text-muted-foreground max-w-[200px]">
                    {isRTL() ? "يرجى استبدال المقطع بملف فيديو صالح" : "Please replace clip with a valid file"}
                  </p>
                </div>
              )}

              {/* Overlay items with interactive touch controls */}
              {activeOverlays.map((o) => {
                const localTime = currentTime - o.start;
                const interpolatedOverlay = {
                  ...o,
                  x: interpolateKeyframes(o, "x", localTime, o.x),
                  y: interpolateKeyframes(o, "y", localTime, o.y),
                  scale: interpolateKeyframes(o, "scale", localTime, o.scale),
                  rotation: interpolateKeyframes(o, "rotation", localTime, o.rotation ?? 0),
                  opacity: interpolateKeyframes(o, "opacity", localTime, o.opacity ?? 1),
                };
                return (
                  <InteractiveOverlay
                    key={o.id}
                    overlay={interpolatedOverlay}
                    selected={!isFullscreen && selectedOverlayId === o.id}
                    containerRef={previewRef}
                    currentTime={currentTime}
                    isPlaying={isPlaying || isFullscreen}
                    onSelect={isFullscreen ? () => {} : setSelectedOverlayId}
                    onUpdate={isFullscreen ? () => {} : handleUpdateOverlay}
                  />
                );
              })}
              {/* VFX overlay */}
              {activeVfxStyle.overlayStyle && (
                <div data-vfx-overlay className="absolute inset-0 pointer-events-none z-10" style={activeVfxStyle.overlayStyle} />
              )}
              {resolved && (
                <TransitionFx
                  triggerKey={`${resolved.clip.id}:${activeTransition?.direction ?? "none"}:${activeTransition?.type ?? "none"}`}
                  type={activeTransition?.type ?? "none"}
                  durationMs={Math.round((activeTransition?.duration ?? 0.5) * 1000)}
                />
              )}

              {/* Caption Overlay (Rendered strictly inside the clipped previewRef canvas so text stays within preview bounds) */}
              <CaptionOverlay currentTime={currentTime} />
            </div>

            {/* Freeform Mask Touch/Pointer Drawing Overlay */}
            <MaskFreeformOverlay
              active={isFreeformMaskDraw && tool === "mask" && !isFullscreen}
              onApplyFreeform={(patch: Partial<MaskConfig>) => {
                if (focusedTrack === "overlay") {
                  const targetOv =
                    overlays.find((o) => o.id === selectedOverlayId) ||
                    overlays.find((o) => currentTime >= o.start && currentTime <= o.end) ||
                    overlays[0];
                  if (targetOv) {
                    const nextMask: MaskConfig = { ...(getEffectiveMask(targetOv) || {}), ...patch };
                    updateOverlay(targetOv.id, {
                      mask: nextMask,
                      maskShape: nextMask.maskShape,
                      maskPath: nextMask.maskPath,
                      customPoints: nextMask.customPoints,
                      maskX: nextMask.maskX,
                      maskY: nextMask.maskY,
                      maskSize: nextMask.maskSize,
                      maskWidth: nextMask.maskWidth,
                      maskHeight: nextMask.maskHeight,
                    });
                  }
                } else if (focusedTrack === "caption") {
                  const targetCap =
                    captions.find((c) => currentTime >= c.start && currentTime <= c.end) ||
                    captions[0];
                  if (targetCap) {
                    const nextMask: MaskConfig = { ...(getEffectiveMask(targetCap) || {}), ...patch };
                    updateCaption(targetCap.id, { mask: nextMask });
                  }
                } else {
                  const targetClip = resolved?.clip || clips[0];
                  if (targetClip) {
                    const nextMask: MaskConfig = { ...(getEffectiveMask(targetClip) || {}), ...patch };
                    setClips((prev) =>
                      prev.map((c) => (c.id === targetClip.id ? { ...c, mask: nextMask } : c))
                    );
                  }
                }
              }}
              onClose={() => setIsFreeformMaskDraw(false)}
            />

            {/* Transform Bounding Box (Visible inside preview stage, clipped by stage container so it never overlaps top bar or timeline) */}
            {(((focusedTrack === "video" || showFrame) && !tool) || isPanningPreview) && !isPlaying && !isFullscreen && Boolean(resolved?.clip) && (
              <>
                <div
                  className="absolute inset-0 pointer-events-none z-30"
                  style={{
                    transform: `scale(${activeScale}) translate(${activePan.x / activeScale}px, ${activePan.y / activeScale}px) rotate(${activeRotation}deg)`,
                    transformOrigin: "center center",
                    transition: (pinchRef.current || panRef.current || isPanningPreview) ? "none" : "transform 200ms ease-out",
                  }}
                >
                  {/* Bounding Box Frame with Cyan glow, corner handles, and outer tint */}
                  <div className="absolute inset-0 border-2 border-cyan-400 shadow-[0_0_16px_rgba(6,182,212,0.65)] rounded-xl bg-cyan-400/[0.04]">
                    {/* 4 Corner Handle Dots */}
                    <div onPointerDown={startCornerScaleDrag} className="absolute -top-1.5 -left-1.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-cyan-400 shadow-md pointer-events-auto cursor-nwse-resize touch-none" />
                    <div onPointerDown={startCornerScaleDrag} className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-cyan-400 shadow-md pointer-events-auto cursor-nesw-resize touch-none" />
                    <div onPointerDown={startCornerScaleDrag} className="absolute -bottom-1.5 -left-1.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-cyan-400 shadow-md pointer-events-auto cursor-nesw-resize touch-none" />
                    <div onPointerDown={startCornerScaleDrag} className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-white border-2 border-cyan-400 shadow-md pointer-events-auto cursor-nwse-resize touch-none" />

                    {/* Mid-edge ticks */}
                    <div className="absolute top-1/2 -left-1 -translate-y-1/2 w-2 h-0.5 bg-white rounded-full shadow" />
                    <div className="absolute top-1/2 -right-1 -translate-y-1/2 w-2 h-0.5 bg-white rounded-full shadow" />
                    <div className="absolute -top-1 left-1/2 -translate-x-1/2 w-0.5 h-2 bg-white rounded-full shadow" />
                    <div className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-0.5 h-2 bg-white rounded-full shadow" />
                  </div>

                  {/* Center Alignment Snap Lines - ONLY visible while user is actively moving/panning video in preview */}
                  {isPanningPreview && Math.abs(activePan.x) < 8 && (
                    <div className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-0.5 bg-cyan-400 border-r border-dashed border-cyan-200 shadow-[0_0_8px_rgba(6,182,212,0.9)] z-40" />
                  )}
                  {isPanningPreview && Math.abs(activePan.y) < 8 && (
                    <div className="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-0.5 bg-cyan-400 border-b border-dashed border-cyan-200 shadow-[0_0_8px_rgba(6,182,212,0.9)] z-40" />
                  )}
                </div>

                {/* Unscaled HUD Pills anchored neatly inside the preview frame ONLY when modified */}
                <div className="absolute inset-0 pointer-events-none z-40">
                  {Math.round(activeRotation) !== 0 && (
                    <div className="absolute top-2 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-slate-950/90 border border-cyan-400/80 px-2.5 py-0.5 rounded-full shadow-xl pointer-events-auto">
                      <RotateCw className="w-3 h-3 text-cyan-300" />
                      <span className="text-[10px] text-cyan-200 font-extrabold font-mono">
                        {Math.round(activeRotation)}°
                      </span>
                    </div>
                  )}

                  {(Math.round(activeScale * 100) !== 100 || Math.abs(activePan.x) >= 1 || Math.abs(activePan.y) >= 1 || Math.round(activeRotation) !== 0) && (
                    <div className="absolute bottom-2 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-slate-950/90 border border-cyan-400/80 px-2.5 py-0.5 rounded-full shadow-xl pointer-events-auto whitespace-nowrap">
                      <Maximize2 className="w-3 h-3 text-cyan-300" />
                      <span className="text-[10px] text-cyan-200 font-extrabold font-mono">
                        {Math.round(activeScale * 100)}%
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          updateActiveClip({ scale: 1, panX: 0, panY: 0, rotation: 0 });
                        }}
                        className="hover:text-white transition-colors ms-1 text-[9px] text-cyan-300 underline font-sans cursor-pointer"
                        title={isRTL() ? "إعادة الضبط" : "Reset"}
                      >
                        {isRTL() ? "إعادة ضبط" : "Reset"}
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Center Play/Pause pulse icon indicator when paused in preview mode */}
            {isFullscreen && !isPlaying && (
              <div className="absolute inset-0 z-30 flex items-center justify-center pointer-events-none">
                <div className="w-16 h-16 rounded-full bg-black/60 backdrop-blur-md border border-white/25 flex items-center justify-center text-white shadow-2xl animate-in zoom-in-75 duration-200">
                  <Play className="w-8 h-8 fill-white translate-x-0.5" />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* When Fullscreen: Dedicated Bottom Playback Controller Bar with Scrubber Slider & Play Button */}
      {isFullscreen && (
        <div className="w-full max-w-2xl mx-auto flex flex-col gap-2.5 bg-black/85 backdrop-blur-xl p-3 sm:p-4 rounded-2xl border border-white/15 shadow-2xl z-30">
          {/* Duration Bar (شريط المدة) */}
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono font-bold text-white/85 min-w-[44px]">
              {formatTime(currentTime)}
            </span>
            <div className="relative flex-1 flex items-center h-6 cursor-pointer">
              <input
                type="range"
                min={0}
                max={Math.max(0.1, totalDuration)}
                step={0.05}
                value={currentTime}
                onChange={(e) => {
                  const newTime = parseFloat(e.target.value);
                  seek(newTime);
                }}
                className="w-full h-2 bg-white/20 rounded-full appearance-none accent-primary cursor-pointer focus:outline-none"
              />
            </div>
            <span className="text-xs font-mono font-bold text-white/85 min-w-[44px]">
              {formatTime(totalDuration)}
            </span>
          </div>

          {/* Playback Controls (زر تشغيل + أزرار التنقل والصوت) */}
          <div className="flex items-center justify-center gap-4 sm:gap-6">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                seek(Math.max(0, currentTime - 1));
              }}
              className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-transform active:scale-90 border border-white/10 shadow-sm"
              title={getLang() === "ar" ? "تراجع 1 ثانية" : "-1s"}
            >
              <span className="text-xs font-bold font-mono">-1s</span>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                togglePlay();
              }}
              className="w-14 h-14 rounded-full gradient-primary flex items-center justify-center text-white shadow-xl glow-primary active:scale-95 transition-transform"
              title={isPlaying ? (getLang() === "ar" ? "إيقاف مؤقت" : "Pause") : (getLang() === "ar" ? "تشغيل" : "Play")}
            >
              {isPlaying ? (
                <Pause className="w-6 h-6 fill-white" />
              ) : (
                <Play className="w-6 h-6 fill-white translate-x-0.5" />
              )}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                seek(Math.min(totalDuration, currentTime + 1));
              }}
              className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-transform active:scale-90 border border-white/10 shadow-sm"
              title={getLang() === "ar" ? "تقدم 1 ثانية" : "+1s"}
            >
              <span className="text-xs font-bold font-mono">+1s</span>
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setVideoMuted(!videoMuted);
              }}
              className={`w-9 h-9 rounded-full flex items-center justify-center transition-all ${
                videoMuted ? "bg-red-500/25 text-red-400 border border-red-500/40" : "bg-white/10 text-white hover:bg-white/20 border border-white/10"
              }`}
              title={videoMuted ? (getLang() === "ar" ? "إلغاء كتم الصوت" : "Unmute") : (getLang() === "ar" ? "كتم الصوت" : "Mute")}
            >
              {videoMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>
        </div>
      )}
    </div>
  )}
</div>

      {/* Audio playback engine */}
      <AudioPlayback tracks={audioTracks} currentTime={currentTime} isPlaying={isPlaying} speechIntervals={previewSpeechIntervals} />

      {/* Bottom workspace */}
      <div className="relative z-20 bg-card border-t border-border flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Playback controls + time display */}
        <div className="flex items-center justify-between py-1.5 px-3 sm:px-4 flex-shrink-0 bg-secondary/15 rounded-xl mx-2 sm:mx-3 my-1 border border-border/30">
          {/* Current / Total Time */}
          <div className="flex items-center gap-1 font-mono text-xs text-foreground/90 select-none">
            {hasMedia ? (
              <>
                <span className="font-bold text-foreground">{formatTime(currentTime)}</span>
                <span className="text-muted-foreground/60">/</span>
                <span className="text-muted-foreground">{formatTime(totalDuration)}</span>
              </>
            ) : (
              <span className="text-muted-foreground">0:00.0</span>
            )}
          </div>

          {/* Center Actions: Undo, Play/Pause, Keyframe, Redo */}
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Undo Button */}
            <button
              onClick={undo}
              disabled={!canUndo}
              aria-label={t("editor.undo")}
              className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg bg-secondary/80 flex items-center justify-center disabled:opacity-30 active:scale-90 transition-transform shadow-xs"
              title="تراجع"
            >
              <Undo2 className="w-3.5 h-3.5 text-foreground" />
            </button>

            {/* Play/Pause Button */}
            <button
              onClick={togglePlay} 
              disabled={!hasMedia}
              className="w-8.5 h-8.5 sm:w-9 sm:h-9 rounded-full gradient-primary flex items-center justify-center glow-primary disabled:opacity-40 active:scale-95 transition-transform"
              title={isPlaying ? "إيقاف مؤقت" : "تشغيل"}
            >
              {isPlaying ? <Pause className="w-4 h-4 text-primary-foreground" /> : <Play className="w-4 h-4 text-primary-foreground ml-0.5" />}
            </button>

            {/* Keyframes Toggle Button — ⬥ Diamond / Minus icon */}
            {hasMedia && (
              <button
                onClick={togglePlayheadKeyframes}
                className={`w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center transition-all duration-150 active:scale-90 ${
                  hasKfAtPlayhead 
                    ? "bg-rose-500 text-white shadow-md shadow-rose-500/20 ring-2 ring-rose-400/40 scale-105" 
                    : "bg-secondary/80 text-primary hover:bg-secondary"
                }`}
                title={
                  hasKfAtPlayhead 
                    ? (getLang() === "ar" ? "إزالة الإطار المفتاحي -" : "Remove Keyframe -")
                    : (getLang() === "ar" ? "إضافة إطار مفتاحي ⬥" : "Add Keyframe ⬥")
                }
              >
                {hasKfAtPlayhead ? (
                  <Minus className="w-3.5 h-3.5 stroke-[3]" />
                ) : (
                  <Diamond className="w-3.5 h-3.5" />
                )}
              </button>
            )}

            {/* Redo Button */}
            <button
              onClick={redo}
              disabled={!canRedo}
              aria-label={t("editor.redo")}
              className="w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg bg-secondary/80 flex items-center justify-center disabled:opacity-30 active:scale-90 transition-transform shadow-xs"
              title="إعادة"
            >
              <Redo2 className="w-3.5 h-3.5 text-foreground" />
            </button>
          </div>

          {/* Right Action: Safe zones & Fullscreen preview toggle */}
          <div className="flex items-center gap-1.5">
            {ASPECT_RATIOS[activeRatio]?.hasSafeZones && (
              <button
                onClick={() => setShowSafeZones((s) => !s)}
                className={`px-2 py-1 rounded-md text-[10px] font-bold transition-all ${
                  showSafeZones
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "bg-secondary/70 text-muted-foreground hover:text-foreground"
                }`}
                title={getLang() === "ar" ? "إظهار حدود الأمان للشبكات الاجتماعية" : "Toggle Safe Zones"}
              >
                {getLang() === "ar" ? "الأمان" : "Safe"}
              </button>
            )}
            <button
              onClick={() => {
                if (document.fullscreenElement || isFullscreen) {
                  if (document.fullscreenElement) {
                    document.exitFullscreen?.().catch(() => {});
                  }
                  setIsFullscreen(false);
                } else {
                  setIsFullscreen(true);
                  if (document.documentElement?.requestFullscreen) {
                    document.documentElement.requestFullscreen().catch(() => {});
                  }
                }
              }}
              className={`w-7.5 h-7.5 sm:w-8 sm:h-8 rounded-lg ${
                isFullscreen ? "bg-primary text-white" : "bg-secondary/80 hover:bg-secondary text-foreground"
              } flex items-center justify-center active:scale-90 transition-transform shadow-xs`}
              title={getLang() === "ar" ? "معاينة التصميم وتشغيل الفيديو" : "Design Preview & Playback"}
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* All tracks in a scrollable area with unified playhead */}
        {hasMedia && (
          <div 
            className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden touch-pan-y overscroll-y-contain" 
            ref={tracksContainerRef}
            onPointerDown={(e) => {
              if (e.target === e.currentTarget || (e.target as HTMLElement).getAttribute("data-tracks-bg")) {
                setFocusedTrack(null);
              }
            }}
          >
            <div className="relative min-h-full" data-tracks-bg="true">
              {/* Unified playhead line — spans all tracks and dynamically stretches as new tracks are added */}
              <div className="pointer-events-none absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-0.5 bg-primary z-40">
                <div className="w-3 h-3 -ml-[5px] -mt-0.5 rounded-full bg-primary glow-primary-sm sticky top-0" />
              </div>

              {/* Video timeline — click to focus */}
              <div onClick={onVideoTrackFocus}>
                <Timeline
                  currentTime={currentTime}
                  pxPerSec={pxPerSec}
                  onSeek={seek}
                  isPlaying={isPlaying}
                  onUserScrub={(s) => { if (s && isPlaying) setIsPlaying(false); }}
                  onOpenTransition={(clipId) => { setTransitionClipId(clipId); setTool("transition"); }}
                  onWidthChange={setTlWidth}
                  onPxPerSecChange={setPxPerSec}
                  focused={focusedTrack === "video"}
                  onFocus={onVideoTrackFocus}
                  onDeselect={() => setFocusedTrack(null)}
                  hidePlayhead
                  onOpenCover={() => { setTool(tool === "cover" ? null : "cover"); }}
                />
              </div>

              {/* Caption track — Text track (Always shown by default) */}
              <div onClick={() => setFocusedTrack("caption")}>
                <CaptionTimeline currentTime={currentTime} pxPerSec={pxPerSec} containerW={tlWidth} isPlaying={isPlaying} focused={focusedTrack === "caption"} onSeek={seek} onAddClick={() => setTool("caption")} onFocus={() => setFocusedTrack("caption")} />
              </div>

              {/* Audio track — Music track (Always shown by default) */}
              <div onClick={() => setFocusedTrack("audio")}>
                <AudioTimeline currentTime={currentTime} pxPerSec={pxPerSec} containerW={tlWidth} isPlaying={isPlaying} focused={focusedTrack === "audio"} onSeek={seek} onAddClick={() => setTool("music")} onFocus={() => setFocusedTrack("audio")} />
              </div>

              {/* Filter track — Appears when filters exist or focused */}
              {(filters.length > 0 || focusedTrack === "filter") && (
                <div onClick={() => setFocusedTrack("filter")}>
                  <FilterTimeline currentTime={currentTime} pxPerSec={pxPerSec} containerW={tlWidth} isPlaying={isPlaying} focused={focusedTrack === "filter"} onSeek={seek} onAddClick={() => setTool("filter")} onFocus={() => setFocusedTrack("filter")} />
                </div>
              )}

              {/* VFX track — Appears when VFX exist or focused */}
              {(vfx.length > 0 || focusedTrack === "vfx") && (
                <div onClick={() => setFocusedTrack("vfx")}>
                  <VfxTimeline currentTime={currentTime} pxPerSec={pxPerSec} containerW={tlWidth} isPlaying={isPlaying} focused={focusedTrack === "vfx"} onSeek={seek} onAddClick={() => setTool("vfx")} onFocus={() => setFocusedTrack("vfx")} />
                </div>
              )}

              {/* Overlay track — Appears when overlays exist or focused */}
              {(overlays.length > 0 || focusedTrack === "overlay") && (
                <div onClick={() => setFocusedTrack("overlay")}>
                  <OverlayTimeline currentTime={currentTime} pxPerSec={pxPerSec} containerW={tlWidth} isPlaying={isPlaying} focused={focusedTrack === "overlay"} onSeek={seek} onAddClick={() => setTool("overlay")} onFocus={() => setFocusedTrack("overlay")} />
                </div>
              )}

              <div className="px-3 py-1 flex items-center justify-between border-t border-border/40 text-[9px] text-muted-foreground">
                <span>
                  {clips.length} {getLang() === "ar" ? "مقاطع" : clips.length === 1 ? "clip" : "clips"} · {totalDuration.toFixed(1)}s
                </span>
                <span>
                  {getLang() === "ar" ? "اسحب للتصفح والتحكم" : "Drag to scrub timeline"}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Scrollable Tools Bar */}
        <div className="flex-shrink-0 border-t border-border">
          <div className="flex overflow-x-auto no-scrollbar gap-1.5 px-2 py-2">
            {/* Deselect / Back Button when a track is focused */}
            {focusedTrack !== null && (
              <button
                type="button"
                onClick={() => setFocusedTrack(null)}
                className="flex flex-col items-center justify-center gap-1 py-2 px-3 rounded-2xl flex-shrink-0 min-w-[54px] bg-secondary/80 hover:bg-secondary text-foreground active:scale-95 border border-border/60 transition-all shadow-xs"
                title={isRTL() ? "إلغاء تحديد المسار / رجوع" : "Deselect track / Back"}
              >
                <ChevronLeft className={`w-6 h-6 ${isRTL() ? "rotate-180" : ""}`} />
                <span className="text-[10px] font-semibold whitespace-nowrap">{isRTL() ? "رجوع" : "Back"}</span>
              </button>
            )}

            {tools.map((toolItem) => {
              const isDelete = toolItem.id === "delete";
              const isDeleteEnabled = isDelete && !!deletableItem;
              return (
                <button
                  key={toolItem.id}
                  onClick={() => onToolClick(toolItem.id)}
                  disabled={isDelete && !isDeleteEnabled}
                  className={`flex flex-col items-center gap-1 py-2 px-3.5 rounded-2xl flex-shrink-0 min-w-[58px] transition-all active:scale-95 ${
                    isDelete 
                      ? isDeleteEnabled
                        ? "bg-red-500/10 text-red-500 hover:bg-red-500/20 ring-1 ring-red-500/30 font-bold scale-105"
                        : "text-muted-foreground/30 bg-secondary/20 cursor-not-allowed"
                      : tool === toolItem.id 
                        ? "bg-primary/15 text-primary ring-1 ring-primary/40 font-bold" 
                        : "text-muted-foreground bg-secondary/40 hover:bg-secondary/60"
                  }`}
                  title={
                    isDelete
                      ? isDeleteEnabled
                        ? `${t("tool.delete")} ${deletableItem.label}`
                        : (getLang() === "ar" ? "حذف العنصر (اختر مساراً وعنصراً أولاً)" : "Delete element (Select track and element first)")
                      : undefined
                  }
                >
                  <toolItem.icon className="w-6 h-6" />
                  <span className="text-[10px] font-semibold whitespace-nowrap">{toolItem.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Panels — pop from bottom */}
      <Suspense fallback={<PanelFallback open={!!tool} />}>
      {tool === "ai" && (
          <PanelErrorBoundary resetKey="ai" onReset={closeTool}>
          <AIToolsPanel
            open={tool === "ai"}
            onClose={closeTool}
            mediaType={activeMedia?.type === "image" ? "image" : "video"}
            targetClipId={resolved?.clip?.id}
            targetMediaId={resolved?.clip?.mediaId || activeMedia?.id}
            currentMediaUrlOrBase64={
              resolved?.clip
                ? resolvePreviewSource(resolved.clip.id) || activeMedia?.url || undefined
                : activeMedia?.url || undefined
            }
            onApplyResult={async (resData) => {
              if (resData?.outputVideoBase64OrUrl) {
                const targetClip = (resData.targetClipId ? clips.find((c) => c.id === resData.targetClipId) : null) || resolved?.clip || clips[0];
                const targetClipId = targetClip?.id;
                const blob = resData.blob || resData.outputBlob;
                const applied = await applyProcessedVideoToEditor(
                  blob || resData.outputVideoBase64OrUrl,
                  targetClipId,
                  {
                    jobId: resData.jobId,
                    hasAlpha: resData.hasAlpha,
                    mimeType: resData.mimeType,
                  }
                );
                if (applied) {
                  playSfx("success");
                  toast.success(
                    getLang() === "ar"
                      ? "تم تطبيق الفيديو المعالج وتحديث شاشة المعاينة بنجاح!"
                      : "Processed video applied and verified in preview!"
                  );
                  return true;
                }
                return false;
              } else if (resData?.outputImageBase64OrUrl && activeMedia) {
                updateMediaItem(activeMedia.id, { url: resData.outputImageBase64OrUrl });
                toast.success(getLang() === "ar" ? "تم تحديث الصورة بنتيجة المعالجة الذكية!" : "Updated image with AI result!");
                return true;
              }
              return false;
            }}
          />
          </PanelErrorBoundary>
        )}
        {tool === "agent" && (
          <PanelErrorBoundary resetKey="agent" onReset={closeTool}>
          <AgentPanel
            open={tool === "agent"}
            onClose={closeTool}
            onApplyAspect={(aspect) => {
              const idx = ASPECT_RATIOS.findIndex((r) => r.id === aspect);
              if (idx >= 0) handleRatioChange(idx);
            }}
            onOpenExport={() => setShowExportDialog(true)}
          />
          </PanelErrorBoundary>
        )}
        {tool === "speed" && <PanelErrorBoundary resetKey="speed" onReset={closeTool}><SpeedPanel open={tool === "speed"} onClose={closeTool} currentTime={currentTime} /></PanelErrorBoundary>}
        {tool === "cover" && <PanelErrorBoundary resetKey="cover" onReset={closeTool}><CoverPicker open={tool === "cover"} onClose={closeTool} videoRef={videoRef as React.RefObject<HTMLVideoElement>} /></PanelErrorBoundary>}
        {tool === "transition" && <PanelErrorBoundary resetKey="transition" onReset={closeTool}><TransitionPanel open={tool === "transition"} clipId={transitionClipId} onClose={closeTool} /></PanelErrorBoundary>}
        {tool === "caption" && <PanelErrorBoundary resetKey="caption" onReset={closeTool}><CaptionPanel open={tool === "caption"} onClose={closeTool} currentTime={currentTime} /></PanelErrorBoundary>}
        {tool === "music" && <PanelErrorBoundary resetKey="music" onReset={closeTool}><MusicPanel open={tool === "music"} onClose={closeTool} currentTime={currentTime} /></PanelErrorBoundary>}
        {tool === "filter" && <PanelErrorBoundary resetKey="filter" onReset={closeTool}><FilterPanel open={tool === "filter"} onClose={closeTool} currentTime={currentTime} /></PanelErrorBoundary>}
        {tool === "vfx" && <PanelErrorBoundary resetKey="vfx" onReset={closeTool}><VfxPanel open={tool === "vfx"} onClose={closeTool} currentTime={currentTime} /></PanelErrorBoundary>}
        {tool === "overlay" && <PanelErrorBoundary resetKey="overlay" onReset={closeTool}><OverlayPanel open={tool === "overlay"} onClose={closeTool} currentTime={currentTime} /></PanelErrorBoundary>}
        {tool === "motion" && <PanelErrorBoundary resetKey="motion" onReset={closeTool}><MotionPanel currentTime={currentTime} onClose={closeTool} /></PanelErrorBoundary>}
        {tool === "mask" && (
          <PanelErrorBoundary resetKey="mask" onReset={closeTool}>
          <MaskPanel
            open={tool === "mask"}
            onClose={() => {
              setIsFreeformMaskDraw(false);
              closeTool();
            }}
            currentTime={currentTime}
            focusedTrack={focusedTrack}
            selectedOverlayId={selectedOverlayId}
            onSelectOverlay={setSelectedOverlayId}
            onFocusTrack={(tr) => setFocusedTrack(tr)}
            isFreeformDrawing={isFreeformMaskDraw}
            onToggleFreeformDraw={setIsFreeformMaskDraw}
          />
          </PanelErrorBoundary>
        )}
        {tool === "ratio" && (
          <PanelErrorBoundary resetKey="ratio" onReset={closeTool}>
          <RatioPanel
            open={tool === "ratio"}
            onClose={closeTool}
            activeRatio={activeRatio}
            onRatioChange={handleRatioChange}
            onOpenCrop={() => setShowCropOverlay(true)}
            activeClip={resolved?.clip ?? null}
            onUpdateActiveClip={updateActiveClip}
            showSafeZones={showSafeZones}
            onToggleSafeZones={setShowSafeZones}
            fitMode={fitMode}
            onFitModeChange={setFitMode}
            onAutoDetect={() => {
              if (activeMedia?.width && activeMedia?.height) {
                autoDetectRatio(activeMedia.width, activeMedia.height, true);
              } else if (videoRef.current?.videoWidth && videoRef.current?.videoHeight) {
                autoDetectRatio(videoRef.current.videoWidth, videoRef.current.videoHeight, true);
              }
              toast.success(isRTL() ? "تم ضبط الأبعاد تلقائياً حسب المقطع الأصلي" : "Auto-detected original aspect ratio");
            }}
          />
          </PanelErrorBoundary>
        )}
      </Suspense>

      {/* Smart cut animated overlay */}
      <SmartCutOverlay open={showSmartCut} onClose={() => setShowSmartCut(false)} />

      {/* Export Dialog */}
      <Suspense fallback={<PanelFallback open={showExportDialog} />}>
      <PanelErrorBoundary resetKey={showExportDialog ? "export-open" : "export-closed"} onReset={() => setShowExportDialog(false)}>
      <ExportDialog
        open={showExportDialog}
        onClose={() => setShowExportDialog(false)}
        projectName={projectName}
        totalDuration={totalDuration}
        previewRef={previewRef as React.RefObject<HTMLDivElement>}
        videoRef={videoRef as React.RefObject<HTMLVideoElement>}
        onPlayForExport={() => setIsPlaying(true)}
        onStopPlay={() => setIsPlaying(false)}
        seekToStart={() => seek(0)}
        activeRatio={activeRatio}
        initialQuality={NATIVE_LAUNCH.exportQuality}
        initialFps={NATIVE_LAUNCH.exportFps}
      />
      </PanelErrorBoundary>
      </Suspense>

      {/* Publish Template Dialog */}
      <Suspense fallback={<PanelFallback open={showPublishTemplateDialog} />}>
      <PanelErrorBoundary resetKey={showPublishTemplateDialog ? "publish-open" : "publish-closed"} onReset={() => setShowPublishTemplateDialog(false)}>
      <PublishTemplateDialog
        open={showPublishTemplateDialog}
        onClose={() => setShowPublishTemplateDialog(false)}
        previewRef={previewRef as React.RefObject<HTMLDivElement>}
        videoRef={videoRef as React.RefObject<HTMLVideoElement>}
        activeRatio={activeRatio}
      />
      </PanelErrorBoundary>
      </Suspense>

      {/* Crop Media Overlay */}
      <CropOverlay
        open={showCropOverlay}
        onClose={() => setShowCropOverlay(false)}
        clip={resolved?.clip ?? null}
        mediaItem={activeMedia ?? null}
        onApplyCrop={handleApplyCrop}
      />
    </div>
  );
};

export default EditorScreen;
