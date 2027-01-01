import { useMemo, useState, useEffect, useRef } from "react";
import { X, Download, Share2, Check, Sparkles, Film, Music, Languages, Sliders, Volume2, Loader2, AlertTriangle } from "lucide-react";
import { useMedia, interpolateKeyframes, type Clip } from "@/context/MediaContext";
import { clipTimelineLen, clipSpeedAtTimeline } from "@/core/media/timeline";
import { toast } from "sonner";
import { hasMask, applyMaskToContext, getEffectiveMask } from "@/lib/maskEngine";
import { drawMotionLayer } from "@/lib/motionLayer";
import { motionBaseSize } from "@/lib/motionGraphics";
import { t, isRTL, getLang } from "@/lib/i18n";
import { applyOfflineFxChain } from "@/lib/audioFx";
import {
  masterAudioBuffer,
  MASTER_TARGET_LUFS,
  TRUE_PEAK_CEILING_DB,
} from "@/lib/audio/loudness";
import {
  detectSpeechIntervals,
  buildDuckGainPoints,
  applyFadeEnvelope,
  MICRO_FADE_SEC,
  MAX_TRACK_BOOST_DB,
} from "@/lib/audio/mixPlan";
import { Capacitor, Share } from "@/lib/native";
import { getNativeMediaPlugin } from '@/services/nativeMediaPlugin';
import { saveVideoToGallery } from "@/services/NativeService";
import { mediaService, resolveExportPath } from "@/services/media";
import { getCachedCapabilities } from "@/services/platform/NativeCapabilityService";
import PublishTemplateDialog from "@/components/editor/PublishTemplateDialog";
import { robustSeekVideo } from "@/lib/videoSeeking";
import { validateExportedVideo } from "@/lib/videoValidator";
import { isWebCodecsSupported, exportWithWebCodecs, cleanupStaleExports } from "@/lib/webcodecsEncoder";
import { computeVfxState } from "@/lib/vfxEngine";
import { computeWordState, computeCharacterReveal, getWordFontScale } from "@/lib/textTemplatesLibrary";
import { analyzeCaptionKeywords } from "@/lib/captionKeywords";
import {
  computeCaptionAnimation,
  applyCaptionAnimationToCanvas,
  captionAnimationFilterCss,
} from "@/lib/captionAnimation";
import { getCaptionBadgeGlyph, isRtlCaptionLanguage, applyCaptionTextTransform } from "@/lib/captionVisuals";
import {
  buildPreloadPlan,
  runWithConcurrency,
  cleanupPreloadedElements,
  collectRequiredAudioUrls,
  computeAudioDecodeConcurrency,
  calculateBufferRMS,
  computeNormalizedGain,
  bufferToWav,
  computeSeekTolerance,
  getContainSize,
  getFilterCSSString as computeFilterCSSString,
} from "@/lib/export";

const VireonMedia = getNativeMediaPlugin();


import { recordCanvasWithMediaRecorder } from "@/lib/export/mediaRecorderFallback";
import { VideoFrameReader, MediaReadError, mayHaveAudio } from "@/lib/export/videoFrameSource";

interface Props {
  open: boolean;
  onClose: () => void;
  projectName: string;
  totalDuration: number;
  previewRef: React.RefObject<HTMLDivElement>;
  videoRef: React.RefObject<HTMLVideoElement>;
  onPlayForExport: () => void;
  onStopPlay: () => void;
  seekToStart: () => void;
  activeRatio?: number;
  initialQuality?: number;
  initialFps?: number;
}

const QUALITY_OPTIONS = [
  { labelKey: "export.quality.4k", value: 2160, width: 3840, height: 2160, bitrate: 45_000_000 },
  { labelKey: "export.quality.2k", value: 1440, width: 2560, height: 1440, bitrate: 20_000_000 },
  { labelKey: "export.quality.1080p", value: 1080, width: 1920, height: 1080, bitrate: 8_000_000 },
  { labelKey: "export.quality.720p", value: 720, width: 1280, height: 720, bitrate: 5_000_000 },
  { labelKey: "export.quality.480p", value: 480, width: 854, height: 480, bitrate: 2_500_000 },
];
const FPS_OPTIONS = [24, 30, 60];

function scheduleGainEnvelope(
  param: AudioParam,
  points: Array<{ time: number; value: number }>
) {
  if (!points || points.length === 0) return;
  const first = points[0];
  param.setValueAtTime(first.value, Math.max(0, first.time));
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (p.time <= points[i - 1].time + 0.001) continue;
    param.linearRampToValueAtTime(p.value, Math.max(0, p.time));
  }
}

// Authentic Brand Icons for Social Sharing
const TikTokIcon = () => (
  <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
    <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 1 1-2.89-2.89c.28 0 .54.04.79.1V9.4a6.33 6.33 0 1 0 5.55 6.27V9.45a8.27 8.27 0 0 0 4.77 1.49v-3.74a4.86 4.86 0 0 1-1.05-.51z"/>
  </svg>
);

const WhatsAppIcon = () => (
  <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.99c-.002 5.45-4.437 9.884-9.885 9.884m0-18.421c-6.262 0-11.358 5.096-11.36 11.36 0 2.003.521 3.958 1.511 5.672l-1.604 5.86 5.996-1.573a11.31 11.31 0 005.451 1.401h.005c6.26 0 11.357-5.097 11.359-11.36.001-3.037-1.182-5.893-3.335-8.047a11.283 11.283 0 00-8.023-3.313"/>
  </svg>
);

const InstagramIcon = () => (
  <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
    <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/>
  </svg>
);

const TelegramIcon = () => (
  <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
    <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 0 0-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.74-.55 2.92-1.27 4.86-2.11 5.83-2.51 2.78-1.16 3.35-1.36 3.73-1.36.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24 0 .38z"/>
  </svg>
);

const SnapchatIcon = () => (
  <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
    <path d="M12.006 2c-3.791 0-5.889 2.457-5.992 5.097-.034.863.265 1.638.647 2.215.118.178.14.288.082.417-.11.246-.549.986-1.109 1.155-.386.116-.766-.021-.992-.294-.15-.182-.259-.283-.418-.283-.16 0-.317.098-.415.367-.149.408.069 1.05.613 1.547.464.424.962.585 1.428.528.239-.029.387.054.488.232.327.573 1.144.972 2.016 1.12.247.042.428.188.468.423.09.529.356 2.053.486 2.441.168.504.464.819.897.819.349 0 .736-.207 1.159-.617.476-.461.986-.713 1.499-.713.513 0 1.023.252 1.499.713.423.41.81.617 1.159.617.433 0 .729-.315.897-.819.13-.388.396-1.912.486-2.441.04-.235.221-.381.468-.423.872-.148 1.689-.547 2.016-1.12.101-.178.249-.261.488-.232.466.057.964-.104 1.428-.528.544-.497.762-1.139.613-1.547-.098-.269-.255-.367-.415-.367-.159 0-.268.101-.418.283-.226.273-.606.41-.992.294-.56-.169-.999-.909-1.109-1.155-.058-.129-.036-.239.082-.417.382-.577.681-1.352.647-2.215C17.895 4.457 15.797 2 12.006 2z"/>
  </svg>
);

const YouTubeIcon = () => (
  <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
    <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
  </svg>
);

const SOCIALS = [
  { id: "tiktok", labelKey: "export.social.tiktok", color: "#000000", url: "https://www.tiktok.com/upload", icon: <TikTokIcon /> },
  { id: "whatsapp", labelKey: "export.social.whatsapp", color: "#25D366", url: "https://api.whatsapp.com/send", icon: <WhatsAppIcon /> },
  { id: "instagram", labelKey: "export.social.instagram", color: "linear-gradient(135deg, #833AB4, #FD1D1D, #FCAF45)", url: "https://www.instagram.com/", icon: <InstagramIcon /> },
  { id: "telegram", labelKey: "export.social.telegram", color: "#229ED9", url: "https://t.me/share/url", icon: <TelegramIcon /> },
  { id: "snapchat", labelKey: "export.social.snapchat", color: "#FFFC00", textColor: "#000000", url: "https://www.snapchat.com/", icon: <SnapchatIcon /> },
  { id: "youtube", labelKey: "export.social.youtube", color: "#FF0000", url: "https://studio.youtube.com", icon: <YouTubeIcon /> },
];

import { ASPECT_RATIOS, AspectRatioOption } from "@/lib/aspectRatios";

const ExportDialog = ({ open, onClose, projectName, totalDuration, previewRef, videoRef, onPlayForExport, onStopPlay, seekToStart, activeRatio = 1, initialQuality, initialFps }: Props) => {
  const {
    coverImage,
    clips = [],
    media = [],
    captions = [],
    captionStyle,
    audioTracks = [],
    filters = [],
    vfx = [],
    overlays = [],
    videoMuted,
    videoVolume,
    videoAudioFx,
    resolveTimelineTime,
  } = useMedia();
  const [quality, setQuality] = useState(() => {
    const idx = QUALITY_OPTIONS.findIndex((q) => q.value === initialQuality);
    return idx >= 0 ? idx : 2; // default to 1080p
  });
  const [fps, setFps] = useState(() => {
    const idx = FPS_OPTIONS.indexOf(initialFps ?? 30);
    return idx >= 0 ? idx : 1; // default to 30fps
  });
  const [twoPass, setTwoPass] = useState(false); // optional maximum quality for 2K/4K
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [estimatedTimeLeft, setEstimatedTimeLeft] = useState<string | null>(null);
  const [exportedVideoUrl, setExportedVideoUrl] = useState<string | null>(null);
  const [savedNativePath, setSavedNativePath] = useState<string | null>(null);
  const [activeMode, setActiveMode] = useState<"export" | "publish">("export");
  const [autoCoverUrl, setAutoCoverUrl] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxDimensions, setBoxDimensions] = useState<{ w: number; h: number }>({ w: 270, h: 480 });
  const exportedBlobRef = useRef<Blob | null>(null);
  const exportedVideoUrlRef = useRef<string | null>(null);
  const abortControllerRef = useRef<boolean>(false);
  const ffmpegRef = useRef<any>(null);
  const writtenFilesRef = useRef<Set<string>>(new Set());
  const cleanupRef = useRef<(() => void) | null>(null);

  const [showSafeguardModal, setShowSafeguardModal] = useState<boolean>(false);
  const [safeguardDetails, setSafeguardDetails] = useState<{ estFrames: number; estMB: number; resName: string; fpsVal: number } | null>(null);

  // Background removal / transparency export options
  const hasTransparentClip = useMemo(() => clips.some((c) => c.hasAlpha), [clips]);
  const [exportBgMode, setExportBgMode] = useState<"green" | "black" | "white">("green");

  // Auto-capture or pick cover image from video / media if user didn't set one explicitly
  useEffect((): (() => void) | undefined => {
    if (!open) return undefined;

    if (coverImage) {
      setAutoCoverUrl(coverImage);
      return undefined;
    }

    let captured = false;
    if (videoRef?.current && videoRef.current.videoWidth > 0) {
      try {
        const v = videoRef.current;
        const canvas = document.createElement("canvas");
        canvas.width = v.videoWidth;
        canvas.height = v.videoHeight;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
          if (dataUrl && dataUrl.length > 100) {
            setAutoCoverUrl(dataUrl);
            captured = true;
          }
        }
      } catch (e) {
        console.warn("videoRef cover capture notice:", e);
      }
    }

    if (captured) return undefined;

    const firstMedia = media.length > 0 ? media[0] : null;
    if (firstMedia) {
      if (firstMedia.type === "image") {
        setAutoCoverUrl(firstMedia.url);
      } else if (firstMedia.type === "video") {
        const vid = document.createElement("video");
        const cleanupCoverVid = () => {
          try {
            vid.onloadeddata = null;
            vid.onerror = null;
            vid.pause();
            vid.removeAttribute("src");
            vid.load();
          } catch {}
        };
        vid.crossOrigin = "anonymous";
        vid.muted = true;
        vid.src = firstMedia.url;
        vid.currentTime = 0.5;
        vid.onloadeddata = () => {
          try {
            const canvas = document.createElement("canvas");
            canvas.width = vid.videoWidth || 640;
            canvas.height = vid.videoHeight || 360;
            const ctx = canvas.getContext("2d");
            if (ctx) {
              ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
              setAutoCoverUrl(canvas.toDataURL("image/jpeg", 0.85));
            }
          } catch {
            setAutoCoverUrl(firstMedia.thumbnail || firstMedia.url);
          } finally {
            cleanupCoverVid();
          }
        };
        vid.onerror = () => {
          setAutoCoverUrl(firstMedia.thumbnail || firstMedia.url);
          cleanupCoverVid();
        };
        return () => {
          cleanupCoverVid();
        };
      }
    }
    return undefined;
  }, [open, coverImage, videoRef, media, clips]);

  const displayCover = coverImage || autoCoverUrl;

  // Detect true video dimensions and orientation
  const trueVideoDimensions = useMemo(() => {
    if (videoRef?.current && videoRef.current.videoWidth > 0 && videoRef.current.videoHeight > 0) {
      return { w: videoRef.current.videoWidth, h: videoRef.current.videoHeight };
    }
    if (media.length > 0) {
      const m = media[0];
      if (m.width && m.height) {
        return { w: m.width, h: m.height };
      }
    }
    return null;
  }, [videoRef, media]);

  const effectiveRatioObj = useMemo(() => {
    if (ASPECT_RATIOS[activeRatio]) {
      return ASPECT_RATIOS[activeRatio];
    }
    if (trueVideoDimensions) {
      const trueAspect = trueVideoDimensions.w / trueVideoDimensions.h;
      let closestIdx = 0;
      let minDiff = Infinity;
      ASPECT_RATIOS.forEach((r, idx) => {
        const diff = Math.abs(r.ratioValue - trueAspect);
        if (diff < minDiff) {
          minDiff = diff;
          closestIdx = idx;
        }
      });
      return ASPECT_RATIOS[closestIdx];
    }
    return ASPECT_RATIOS[0];
  }, [activeRatio, trueVideoDimensions]);

  // Measure preview container accurately to render perfect rounded border corners
  useEffect(() => {
    if (!open) return;
    const el = boxRef.current;
    if (!el) return;
    const updateSize = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setBoxDimensions({ w: el.clientWidth, h: el.clientHeight });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, displayCover, effectiveRatioObj]);

  // Perimeter draw offset
  const PERIM = 1000;
  const dashOffset = useMemo(() => PERIM * (1 - progress), [progress]);

  useEffect(() => {
    if (exportedVideoUrlRef.current && exportedVideoUrlRef.current !== exportedVideoUrl) {
      URL.revokeObjectURL(exportedVideoUrlRef.current);
    }
    exportedVideoUrlRef.current = exportedVideoUrl;
  }, [exportedVideoUrl]);

  useEffect(() => {
    if (open) {
      setProgress(0);
      setExporting(false);
      setEstimatedTimeLeft(null);
      abortControllerRef.current = false;
    }
    return () => {
      abortControllerRef.current = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      if (exportedVideoUrlRef.current) {
        URL.revokeObjectURL(exportedVideoUrlRef.current);
        exportedVideoUrlRef.current = null;
      }
      exportedBlobRef.current = null;
      setExportedVideoUrl(null);
      void cleanupStaleExports();
    }
    return () => {
      if (exportedVideoUrlRef.current) {
        URL.revokeObjectURL(exportedVideoUrlRef.current);
        exportedVideoUrlRef.current = null;
      }
      setExportedVideoUrl(null);
    };
  }, [open]);

  if (!open) return null;

  const formatTimeRemaining = (seconds: number) => {
    if (seconds <= 0 || !isFinite(seconds)) return null;
    const rounded = Math.ceil(seconds);
    if (rounded < 60) {
      return isRTL() ? `${rounded} ثانية متبقية` : `${rounded}s remaining`;
    }
    const mins = Math.floor(rounded / 60);
    const secs = rounded % 60;
    return isRTL()
      ? `${mins} دقيقة و ${secs} ثانية متبقية`
      : `${mins}m ${secs}s remaining`;
  };

  const handleCancelExport = async () => {
    abortControllerRef.current = true;
    toast.info(isRTL() ? "تم إلغاء التصدير وتنظيف الموارد" : "Export cancelled and resources freed");
    
    if (cleanupRef.current) {
      try { cleanupRef.current(); } catch (e) { console.warn(e); }
    }

    if (ffmpegRef.current) {
      if (writtenFilesRef.current.size > 0) {
        try {
          const deletePromises = Array.from(writtenFilesRef.current).map(fileName =>
            ffmpegRef.current.deleteFile(fileName).catch(() => {})
          );
          await Promise.all(deletePromises);
          writtenFilesRef.current.clear();
        } catch (e) {
          console.warn("Virtual file deletion error on cancel:", e);
        }
      }
      try {
        ffmpegRef.current.terminate();
      } catch (e) {
        console.warn("FFmpeg terminate warning:", e);
      }
      ffmpegRef.current = null;
    }

    setExporting(false);
    setProgress(0);
    setEstimatedTimeLeft(null);
  };

  const handleCloseDialog = () => {
    if (exporting) {
      handleCancelExport();
    } else {
      abortControllerRef.current = true;
      if (exportedVideoUrlRef.current) {
        URL.revokeObjectURL(exportedVideoUrlRef.current);
        exportedVideoUrlRef.current = null;
      }
      exportedBlobRef.current = null;
      setExportedVideoUrl(null);
      void cleanupStaleExports();
      onClose();
    }
  };

  // Compute rendering step message based on progress
  const getRenderStepMessage = (p: number) => {
    const percentage = Math.round(p * 100);
    if (percentage <= 20) return isRTL() ? "تهيئة محرك المعالجة المتطور..." : "Initializing advanced rendering engine...";
    if (percentage <= 45) return isRTL() ? "تركيب مقاطع الفيديو والصور والتأثيرات..." : "Stitching video, photos and transitions...";
    if (percentage <= 70) return isRTL() ? "رسم تراكيب الكابشن والطبقات البصرية..." : "Applying overlays, custom captions and VFX...";
    if (percentage <= 90) return isRTL() ? "دمج وهندسة المسارات الصوتية الذكية..." : "Mixing audio tracks & background music...";
    if (percentage <= 99) return isRTL() ? "تشفير وحرق التعديلات في ملف MP4 نهائي..." : "Encoding and burning final edits into MP4...";
    return isRTL() ? "تم التصدير بنجاح!" : "Export completed successfully!";
  };

  // Helper: compute active filters CSS string
  const getFilterCSSString = (time: number) => computeFilterCSSString(filters, time);

  const startExport = async (bypassSafeguard: boolean = false) => {
    if (clips.length === 0) {
      toast.error(isRTL() ? "لا يوجد مقاطع فيديو أو صور للتصدير!" : "No clips available to export!");
      return;
    }

    // Phase 5.1 Export Decision Layer (shared with the Android UI)
    const exportDecision = resolveExportPath({
      clips,
      media,
      captions,
      filters,
      vfx,
      overlays,
      audioTracks,
      isNativePlatform: Capacitor.isNativePlatform(),
      capabilities: getCachedCapabilities(),
    });

    if (process.env.NODE_ENV !== "production") {
      if (import.meta.env.DEV) console.log(`[EXPORT PATH]: ${exportDecision.pathType}`, exportDecision.reason);
    }

    // A) NATIVE FAST PATH: Stream copy or clean native trim via MediaMuxer without re-encoding or JS heap bloat
    if (exportDecision.pathType === "NATIVE_FAST_PATH" && exportDecision.nativeConfig) {
      setExporting(true);
      setProgress(0);
      setEstimatedTimeLeft(null);
      if (exportedVideoUrlRef.current) {
        URL.revokeObjectURL(exportedVideoUrlRef.current);
        exportedVideoUrlRef.current = null;
      }
      setExportedVideoUrl(null);
      abortControllerRef.current = false;
      toast.info(isRTL() ? "بدء التصدير السريع المباشر (Native Fast Path)..." : "Starting Native Fast Path export...");

      try {
        const cleanName = projectName.trim().replace(/\s+/g, "_") || "vireon_video";
        const outputFileName = `${cleanName}_${Date.now()}.mp4`;

        const exportResult = await mediaService.exportMedia(
          {
            inputUri: exportDecision.nativeConfig.inputUri,
            startTime: exportDecision.nativeConfig.startTime,
            endTime: exportDecision.nativeConfig.endTime,
            outputFileName,
            saveToGallery: true,
          },
          (p) => {
            setProgress(p.progress);
          }
        );

        if (abortControllerRef.current) {
          setExporting(false);
          setProgress(0);
          return;
        }

        if (exportResult && exportResult.success) {
          if (exportResult.path) {
            setSavedNativePath(exportResult.path);
          }
          const displayUrl = exportResult.uri || (exportResult.path ? Capacitor.convertFileSrc(exportResult.path) : "");
          setExportedVideoUrl(displayUrl);
          setProgress(1.0);
          setExporting(false);
          toast.success(isRTL() ? "تم تصدير وحفظ الفيديو في المعرض بنجاح!" : "Video exported and saved to native gallery successfully!");
          return;
        }
      } catch (nativeErr: any) {
        console.warn("[ExportDialog] Native Fast Path error, falling back to Web Render Path:", nativeErr);
        toast.info(isRTL() ? "جاري التبديل لمسار المعالجة الشاملة..." : "Switching to full Web Render Path...");
      }
    }

    // B) WEB RENDER PATH (For complex timelines with captions, text, overlays, filters, VFX, multi-tracks)
    const fpsValCheck = FPS_OPTIONS[fps] || 30;
    const totalFramesCheck = Math.ceil(totalDuration * fpsValCheck);
    const chosenQualityCheck = QUALITY_OPTIONS[quality] || QUALITY_OPTIONS[2];
    const estSizeBytesCheck = (chosenQualityCheck.bitrate * totalDuration) / 8;
    const estMBCheck = Math.round(estSizeBytesCheck / (1024 * 1024));

    if (!bypassSafeguard && (totalFramesCheck > 3000 || estMBCheck > 150 || (chosenQualityCheck.value >= 1440 && totalDuration > 45))) {
      setSafeguardDetails({
        estFrames: totalFramesCheck,
        estMB: estMBCheck,
        resName: `${chosenQualityCheck.value}p`,
        fpsVal: fpsValCheck,
      });
      setShowSafeguardModal(true);
      return;
    }

    setExporting(true);
    setProgress(0);
    setEstimatedTimeLeft(null);
    if (exportedVideoUrlRef.current) {
      URL.revokeObjectURL(exportedVideoUrlRef.current);
      exportedVideoUrlRef.current = null;
    }
    setExportedVideoUrl(null);
    abortControllerRef.current = false;
    writtenFilesRef.current.clear();
    const exportStartTime = Date.now();

    toast.info(t("toast.exportStarted"));

    try {
      // 1. Lazy FFmpeg loader (only invoked in Tier 2 if WebCodecs is unavailable or fails)
      const ensureFfmpeg = async () => {
        if (ffmpegRef.current) return ffmpegRef.current;
        toast.info(isRTL() ? "جاري تحضير موارد التصدير..." : "Preparing export resources...");
        try {
          const { FFmpeg } = await import("@ffmpeg/ffmpeg");
          const { loadLocalFFmpeg } = await import("@/lib/localFfmpeg");
          const ffmpeg = new FFmpeg();
          ffmpeg.on("log", ({ message }) => {
            if (import.meta.env.DEV) console.log("FFmpeg Log:", message);
          });

          await loadLocalFFmpeg(ffmpeg);
          ffmpegRef.current = ffmpeg;
          if (import.meta.env.DEV) console.log("FFmpeg core loaded successfully from local bundle.");
          return ffmpeg;
        } catch (err) {
          console.warn("Lazy FFmpeg load notice, falling back to MediaRecorder if needed:", err);
          return null;
        }
      };

      // Ensure custom web fonts are loaded
      try {
        if ("fonts" in document) {
          await document.fonts.ready;
        }
      } catch {}

      // 2. Calculate resolution based on selected options and true video aspect ratio
      const ratioObj = effectiveRatioObj;
      const chosenQuality = QUALITY_OPTIONS[quality] || QUALITY_OPTIONS[2];

      let canvasW: number;
      let canvasH: number;

      if (ratioObj.w >= ratioObj.h) {
        // Landscape / Square: height is quality value, width scales proportionally
        canvasH = chosenQuality.value;
        canvasW = Math.round(canvasH * (ratioObj.w / ratioObj.h));
      } else {
        // Portrait (e.g. 9:16, 4:5): width is quality value, height scales proportionally (e.g. 1080x1920)
        canvasW = chosenQuality.value;
        canvasH = Math.round(canvasW * (ratioObj.h / ratioObj.w));
      }

      // Ensure width and height are even numbers
      const exportWidth = canvasW % 2 === 0 ? canvasW : canvasW + 1;
      const exportHeight = canvasH % 2 === 0 ? canvasH : canvasH + 1;

      const liveRect = previewRef.current?.getBoundingClientRect();
      const previewW = (liveRect && liveRect.width > 50) ? liveRect.width : (previewRef.current?.clientWidth || 360);
      const previewH = (liveRect && liveRect.height > 50) ? liveRect.height : (previewRef.current?.clientHeight || Math.round(previewW * (exportHeight / exportWidth)));
      const scaleFactor = exportHeight / (previewH || 640);

      // 3. Create offscreen canvas (keep GPU hardware acceleration enabled with { alpha: false }; background is always filled and webcodecsEncoder does not do CPU readback)
      const canvas = document.createElement("canvas");
      canvas.width = exportWidth;
      canvas.height = exportHeight;
      const ctx = canvas.getContext("2d", { alpha: false }) || canvas.getContext("2d");
      if (!ctx) {
        toast.error("Failed to create rendering context.");
        setExporting(false);
        return;
      }

      // Create a hidden container appended to the DOM to bypass mobile WebView media throttling and muting
      const hiddenContainer = document.createElement("div");
      hiddenContainer.id = "vireon-export-hidden-container";
      hiddenContainer.style.position = "absolute";
      hiddenContainer.style.width = "0px";
      hiddenContainer.style.height = "0px";
      hiddenContainer.style.overflow = "hidden";
      hiddenContainer.style.opacity = "0";
      hiddenContainer.style.pointerEvents = "none";
      document.body.appendChild(hiddenContainer);

      const preloadedMap: Record<string, HTMLImageElement | HTMLVideoElement> = {};
      const trackedVideos = new Set<HTMLVideoElement>();
      const seekAbortController = new AbortController();

      // Register cleanupRef immediately after creating hiddenContainer so finally/cancel always frees media decoders
      cleanupRef.current = () => {
        try {
          seekAbortController.abort();
        } catch {}
        cleanupPreloadedElements(hiddenContainer, preloadedMap, trackedVideos);
        trackedVideos.clear();
        cleanupRef.current = null;
      };

      // 4. Preload unique clips and overlays (one element per (url, type)) with bounded concurrency
      const preloadPlan = buildPreloadPlan(clips, media, overlays);
      const videoPlanItems = preloadPlan.filter((item) => item.type === "video");
      const imagePlanItems = preloadPlan.filter((item) => item.type === "image");
      const totalItems = preloadPlan.length;
      let loadedItems = 0;

      const updatePreloadProgress = () => {
        loadedItems++;
        setProgress(0.05 + 0.10 * (loadedItems / Math.max(1, totalItems)));
      };

      const preloadImageItem = (item: (typeof preloadPlan)[number]) =>
        new Promise<void>((resolve) => {
          if (abortControllerRef.current) {
            resolve();
            return;
          }
          const isExternal = item.url.startsWith("http://") || item.url.startsWith("https://");
          const img = new Image();
          if (isExternal) {
            img.crossOrigin = "anonymous";
          }
          img.onload = () => {
            for (const alias of item.aliases) {
              preloadedMap[alias] = img;
            }
            preloadedMap[item.url] = img;
            hiddenContainer.appendChild(img);
            updatePreloadProgress();
            resolve();
          };
          img.onerror = () => {
            console.warn("Failed to preload image:", item.url);
            updatePreloadProgress();
            resolve();
          };
          img.src = item.url;
        });

      const preloadVideoItem = (item: (typeof preloadPlan)[number]) =>
        new Promise<void>((resolve) => {
          if (abortControllerRef.current) {
            resolve();
            return;
          }
          const isExternal = item.url.startsWith("http://") || item.url.startsWith("https://");
          const vid = document.createElement("video");
          trackedVideos.add(vid);
          if (isExternal) {
            vid.crossOrigin = "anonymous";
          }
          vid.muted = true;
          vid.playsInline = true;
          vid.preload = "auto";
          hiddenContainer.appendChild(vid);

          vid.onloadeddata = () => {
            for (const alias of item.aliases) {
              preloadedMap[alias] = vid;
            }
            preloadedMap[item.url] = vid;
            updatePreloadProgress();
            resolve();
          };
          vid.onerror = () => {
            console.warn("Failed to preload video:", item.url);
            updatePreloadProgress();
            resolve();
          };
          vid.src = item.url;
          vid.load();
        });

      await Promise.all([
        runWithConcurrency(videoPlanItems, 2, preloadVideoItem, () => abortControllerRef.current),
        runWithConcurrency(imagePlanItems, 6, preloadImageItem, () => abortControllerRef.current),
      ]);

      if (abortControllerRef.current) {
        cleanupRef.current?.();
        setExporting(false);
        setProgress(0);
        return;
      }

      // Pre-index media items by id and url for O(1) lookup during audio & frame rendering
      const mediaById = new Map(media.map((m) => [m.id, m]));
      const mediaByUrl = new Map(media.map((m) => [m.url, m]));

      // 5. Setup OfflineAudioContext and render only audible background music / voiceover / video audio
      const requiredAudioUrls = collectRequiredAudioUrls({
        clips,
        media,
        audioTracks,
        overlays,
        videoMuted,
        videoVolume,
      });
      let hasAudioSources = requiredAudioUrls.length > 0;

      const fetchAndDecodeAudio = async (url: string, targetCtx: BaseAudioContext) => {
        try {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`HTTP status ${res.status}`);
          const arrayBuffer = await res.arrayBuffer();
          const decoded = await targetCtx.decodeAudioData(arrayBuffer);
          return decoded;
        } catch (err) {
          console.warn(`Failed to fetch/decode audio from ${url}:`, err);
          return null;
        }
      };

      const audioBufferCache: Record<string, AudioBuffer> = {};
      let renderedAudioBuffer: AudioBuffer | null = null;

      if (hasAudioSources) {
        setProgress(0.15);
        const sampleRate = 44100;
        const offlineCtx = new OfflineAudioContext(2, Math.max(1, Math.ceil(totalDuration * sampleRate)), sampleRate);

        // Sources are summed on a clean master bus; loudness normalization,
        // true-peak limiting and micro-fades are applied after rendering.
        const masterLimiter = offlineCtx.createGain();
        masterLimiter.gain.setValueAtTime(1, 0);
        masterLimiter.connect(offlineCtx.destination);

        // Phase A: Pre-decode required audio buffers with bounded concurrency (1 if any source > 50MB, else 2)
        const audioDecodeConcurrency = computeAudioDecodeConcurrency(media, audioTracks);
        await runWithConcurrency(
          requiredAudioUrls,
          audioDecodeConcurrency,
          async (url) => {
            if (abortControllerRef.current || audioBufferCache[url]) return;
            const buf = await fetchAndDecodeAudio(url, offlineCtx);
            if (buf) audioBufferCache[url] = buf;
          },
          () => abortControllerRef.current
        );

        if (abortControllerRef.current) {
          for (const k of Object.keys(audioBufferCache)) delete audioBufferCache[k];
          cleanupRef.current?.();
          setExporting(false);
          setProgress(0);
          return;
        }

        for (const url of requiredAudioUrls) {
          if (!audioBufferCache[url] && (await mayHaveAudio(url))) {
            throw new MediaReadError(isRTL() ? "تعذرت قراءة أحد ملفات الصوت، أوقفت التصدير." : "An audio source could not be read.");
          }
        }

        const activeVoiceIntervals: Array<{ start: number; end: number; gain: number }> = [];
        let scheduledAudioSourcesCount = 0;

        // Analyze video clips audio loudness & calculate timeline occupancy
        if (!videoMuted && videoVolume > 0) {
          let runningClipStart = 0;
          for (const clip of clips) {
            const len = clipTimelineLen(clip);
            const clipStart = runningClipStart;
            const clipEnd = clipStart + len;
            runningClipStart += len;

            const mItem = mediaById.get(clip.mediaId);
            if (mItem && mItem.type === "video" && !clip.muteOriginalAudio) {
              const audioUrlToUse = clip.processedAudioUrl || mItem.url;
              const buffer = audioBufferCache[audioUrlToUse];
              if (buffer) {
                const startOffset = Math.min(clip.in, buffer.duration);
                const srcDuration = Math.max(0, Math.min(clip.out, buffer.duration) - startOffset);
                const { rmsDb } = calculateBufferRMS(buffer, startOffset, srcDuration);
                const clipVol = (clip.volume !== undefined ? clip.volume : 1) * videoVolume;

                if (rmsDb > -42 && clipVol > 0.05) {
                  // Duck background music only during real speech energy, not for the
                  // whole duration of every audible clip.
                  const clipSpeed = clip.speed && clip.speed > 0 ? clip.speed : 1;
                  const speech = detectSpeechIntervals(
                    buffer,
                    startOffset,
                    srcDuration,
                    clipStart,
                    clipSpeed
                  );
                  for (const sp of speech) {
                    activeVoiceIntervals.push({
                      start: sp.start,
                      end: sp.end,
                      gain: clipVol,
                    });
                  }
                }
              }
            }
          }
        }

        // Voice-over / video-audio tracks are also speech sources for ducking.
        for (const track of audioTracks) {
          if (track.kind !== "voice" && track.kind !== "video-audio") continue;
          if (track.muted || track.volume <= 0) continue;
          const buffer = audioBufferCache[track.url];
          if (!buffer) continue;
          const startOffset = Math.min(track.offset || 0, buffer.duration);
          const playDuration = Math.max(0, Math.min(track.duration, buffer.duration - startOffset));
          if (playDuration <= 0) continue;
          const { rmsDb } = calculateBufferRMS(buffer, startOffset, playDuration);
          if (rmsDb <= -42) continue;
          for (const sp of detectSpeechIntervals(buffer, startOffset, playDuration, track.start, 1)) {
            activeVoiceIntervals.push({ start: sp.start, end: sp.end, gain: track.volume });
          }
        }

        // Merge overlapping speech intervals so ducking curves stay efficient.
        activeVoiceIntervals.sort((a, b) => a.start - b.start);
        const mergedSpeech: Array<{ start: number; end: number; gain: number }> = [];
        for (const iv of activeVoiceIntervals) {
          const last = mergedSpeech[mergedSpeech.length - 1];
          if (last && iv.start <= last.end + 0.02) {
            last.end = Math.max(last.end, iv.end);
            last.gain = Math.max(last.gain, iv.gain);
          } else {
            mergedSpeech.push({ ...iv });
          }
        }
        const speechIntervals = mergedSpeech.map(({ start, end }) => ({ start, end }));

        // Phase B: Render background music & voiceover tracks with gentle RMS normalization and speech-only ducking
        let audioTrackCount = 0;
        for (const track of audioTracks) {
          if (abortControllerRef.current) return;
          const buffer = !track.muted && track.volume > 0 ? audioBufferCache[track.url] : undefined;
          if (buffer) {
            try {
              const startOffset = Math.min(track.offset || 0, buffer.duration);
              const playDuration = Math.max(0, Math.min(track.duration, buffer.duration - startOffset));
              const trackEnd = track.start + playDuration;

              if (playDuration > 0) {
                const { rmsDb: trackRms } = calculateBufferRMS(buffer, startOffset, playDuration);
                const autoLevelMultiplier = computeNormalizedGain(
                  trackRms,
                  -20.0,
                  MAX_TRACK_BOOST_DB,
                  -7.5
                );
                const nominalGain = track.volume * (track.muted ? 0 : 1) * autoLevelMultiplier;

                const source = offlineCtx.createBufferSource();
                source.buffer = buffer;
                const gainNode = offlineCtx.createGain();

                const isMusicOrSfx = track.kind !== "voice" && track.kind !== "video-audio";
                const duckPoints = buildDuckGainPoints({
                  trackStart: track.start,
                  trackEnd,
                  nominalGain,
                  speechIntervals: isMusicOrSfx ? speechIntervals : [],
                });
                const envelopePoints = applyFadeEnvelope(duckPoints, {
                  trackStart: track.start,
                  trackEnd,
                  fadeInSec: track.fadeIn ?? 0,
                  fadeOutSec: track.fadeOut ?? 0,
                  microFadeSec: MICRO_FADE_SEC,
                });
                scheduleGainEnvelope(gainNode.gain, envelopePoints);

                source.connect(gainNode);
                const fxOut = applyOfflineFxChain(offlineCtx, gainNode, track.fx || "none");
                fxOut.connect(masterLimiter);

                source.start(track.start, startOffset, playDuration);
                scheduledAudioSourcesCount++;
              }
            } catch (err) {
              console.warn("OfflineAudioContext scheduling failed for track:", track.url, err);
            }
          }
          audioTrackCount++;
          setProgress(0.15 + 0.05 * (audioTrackCount / Math.max(1, audioTracks.length)));
        }

        // Phase C: Render video clips audio with clip-level RMS normalization and click-free boundary micro-fades
        if (!videoMuted && videoVolume > 0) {
          let runningClipStart = 0;
          let clipIndexCount = 0;
          for (const clip of clips) {
            if (abortControllerRef.current) return;
            const sp = clip.speed && clip.speed > 0 ? clip.speed : 1;
            const len = clipTimelineLen(clip);
            const clipStart = runningClipStart;
            const clipEnd = clipStart + len;
            runningClipStart += len;

            const mItem = mediaById.get(clip.mediaId);
            if (mItem && mItem.type === "video" && !clip.muteOriginalAudio) {
              const audioUrlToUse = clip.processedAudioUrl || mItem.url;
              const buffer = audioBufferCache[audioUrlToUse];
              if (buffer) {
                try {
                  const startOffset = Math.min(clip.in, buffer.duration);
                  const srcDuration = Math.max(0, Math.min(clip.out, buffer.duration) - startOffset);

                  if (srcDuration > 0) {
                    const { rmsDb: clipRms } = calculateBufferRMS(buffer, startOffset, srcDuration);
                    const clipAutoGain = computeNormalizedGain(
                      clipRms,
                      -19.0,
                      MAX_TRACK_BOOST_DB,
                      -6.0
                    );

                    const source = offlineCtx.createBufferSource();
                    source.buffer = buffer;
                    {
                      // Variable-speed clips need real playback-rate automation,
                      // otherwise the ramped picture would drift from its audio.
                      const steps = 64;
                      const curve = new Float32Array(steps);
                      for (let i = 0; i < steps; i++) {
                        const rate = clipSpeedAtTimeline(clip, (i / (steps - 1)) * len);
                        curve[i] = Math.min(16, Math.max(0.0625, rate));
                      }
                      let curveMin = Infinity;
                      let curveMax = -Infinity;
                      for (const value of curve) {
                        if (value < curveMin) curveMin = value;
                        if (value > curveMax) curveMax = value;
                      }
                      if (curveMax - curveMin > 0.01 && len > 0) {
                        try {
                          source.playbackRate.setValueCurveAtTime(curve, clipStart, len);
                        } catch {
                          source.playbackRate.value = sp;
                        }
                      } else {
                        source.playbackRate.value = sp;
                      }
                    }

                    const gainNode = offlineCtx.createGain();
                    const baseVol = (clip.volume !== undefined ? clip.volume : 1) * videoVolume * clipAutoGain;

                    const fadeDuration = Math.min(0.015, len * 0.2);
                    gainNode.gain.setValueAtTime(0.001, clipStart);
                    gainNode.gain.linearRampToValueAtTime(baseVol, clipStart + fadeDuration);
                    gainNode.gain.setValueAtTime(baseVol, Math.max(clipStart + fadeDuration, clipEnd - fadeDuration));
                    gainNode.gain.linearRampToValueAtTime(0.001, clipEnd);

                    if (clip.keyframes && clip.keyframes.length > 0) {
                      const volKeyframes = clip.keyframes.filter((kf) => kf.property === "volume");
                      volKeyframes.forEach((kf) => {
                        const kfTimelineTime = clipStart + kf.time;
                        if (kfTimelineTime >= clipStart && kfTimelineTime <= clipEnd) {
                          const targetVol = kf.value * videoVolume * clipAutoGain;
                          gainNode.gain.linearRampToValueAtTime(targetVol, kfTimelineTime);
                        }
                      });
                    }

                    source.connect(gainNode);
                    const fxOut = applyOfflineFxChain(offlineCtx, gainNode, videoAudioFx || "none");
                    fxOut.connect(masterLimiter);

                    source.start(clipStart, startOffset, srcDuration);
                    scheduledAudioSourcesCount++;
                  }
                } catch (err) {
                  console.warn("OfflineAudioContext video audio scheduling failed:", mItem.url, err);
                }
              }
            }
            clipIndexCount++;
            setProgress(0.20 + 0.05 * (clipIndexCount / Math.max(1, clips.length)));
          }
        }

        // Phase D: Render audible video overlay tracks (overlay audio is on by default; only explicit muted === true silences it)
        for (const ov of overlays) {
          if (ov.type === "video" && ov.muted !== true && (ov.volume === undefined || ov.volume > 0)) {
            const ovMedia = (ov.mediaId ? mediaById.get(ov.mediaId) : undefined) || mediaByUrl.get(ov.url);
            const ovAudioUrl = ovMedia ? ovMedia.url : ov.url;
            const buffer = audioBufferCache[ovAudioUrl] || audioBufferCache[ov.url];
            if (buffer) {
              try {
                const ovVol = ov.volume !== undefined ? ov.volume : 1;
                const ovStart = Math.max(0, ov.start);
                const ovDuration = Math.min(buffer.duration, Math.max(0.1, ov.end - ov.start));
                const ovEnd = ovStart + ovDuration;
                const { rmsDb: ovRms } = calculateBufferRMS(buffer, 0, ovDuration);
                const ovAutoGain = computeNormalizedGain(ovRms, -19.0, MAX_TRACK_BOOST_DB, -6.0);
                const source = offlineCtx.createBufferSource();
                source.buffer = buffer;
                const gainNode = offlineCtx.createGain();
                const ovDuck = buildDuckGainPoints({
                  trackStart: ovStart,
                  trackEnd: ovEnd,
                  nominalGain: ovVol * ovAutoGain,
                  speechIntervals: [],
                });
                const ovEnvelope = applyFadeEnvelope(ovDuck, {
                  trackStart: ovStart,
                  trackEnd: ovEnd,
                  microFadeSec: MICRO_FADE_SEC,
                });
                scheduleGainEnvelope(gainNode.gain, ovEnvelope);
                source.connect(gainNode);
                const fxOut = applyOfflineFxChain(offlineCtx, gainNode, "none");
                fxOut.connect(masterLimiter);
                source.start(ovStart, 0, ovDuration);
                scheduledAudioSourcesCount++;
              } catch (ovErr) {
                console.warn("Video overlay audio scheduling notice:", ovErr);
              }
            }
          }
        }

        // Release raw source AudioBuffers immediately before rendering master mix
        for (const key of Object.keys(audioBufferCache)) {
          delete audioBufferCache[key];
        }

        if (scheduledAudioSourcesCount > 0) {
          try {
            const mixedBuffer = await offlineCtx.startRendering();
            // Shared preview/export mastering: normalize towards -14 LUFS
            // (up to +12 dB boost) and enforce a -1 dBTP true-peak ceiling.
            const masterReport = masterAudioBuffer(mixedBuffer, {
              targetLufs: MASTER_TARGET_LUFS,
              ceilingDb: TRUE_PEAK_CEILING_DB,
              maxBoostDb: MAX_TRACK_BOOST_DB,
              microFadeMs: 10,
            });
            if (!masterReport.silent && Number.isFinite(masterReport.lufsAfter)) {
              renderedAudioBuffer = mixedBuffer;
            } else {
              hasAudioSources = false;
            }
          } catch (err) {
            console.error("Offline audio rendering failed:", err);
            throw new MediaReadError(isRTL() ? "فشل دمج الصوت، أوقفت التصدير." : "Audio mixdown failed.");
          }
        } else {
          hasAudioSources = false;
        }
      }

    setProgress(0.25);

    // 6. Draw frames sequentially
    const fpsVal = FPS_OPTIONS[fps] || 30;
    const frameDuration = 1 / fpsVal;
    const totalFrames = Math.ceil(totalDuration * fpsVal);
    const seekToleranceSec = computeSeekTolerance(fpsVal);
    const scaleFactorX = exportWidth / previewW;
    const scaleFactorY = exportHeight / previewH;

    interface CachedCaptionLayout {
      font: string;
      fontSize: number;
      letterSpacing: number;
      textLines: string[];
      lineHeightPx: number;
      rectW: number;
      rectH: number;
      radiusVal: number;
      badgeGlyph: string;
      badgeColor: string;
      rtl: boolean;
      badgeMode: "side" | "top";
      badgeCenterX: number;
      badgeTopY: number;
      badgeRowH: number;
      textCenterShift: number;
    }
    const captionLayoutCache = new Map<string, CachedCaptionLayout>();

    // Decode-ahead pipeline: alternate two video elements per active source so the
    // next frame seeks/decodes while the current frame paints overlays and encodes.
    const lookaheadPairs = new Map<string, HTMLVideoElement[]>();
    interface ScheduledVideoFrame {
      frameIndex: number;
      clipId: string | null;
      videoEl: HTMLVideoElement | null;
      promise: Promise<void>;
    }
    let scheduledVideoFrame: ScheduledVideoFrame | null = null;

    const waitForVideoMetadata = (vid: HTMLVideoElement): Promise<void> =>
      new Promise<void>((resolve) => {
        if (vid.readyState >= 1) {
          resolve();
          return;
        }
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          vid.removeEventListener("loadedmetadata", finish);
          vid.removeEventListener("loadeddata", finish);
          vid.removeEventListener("error", finish);
          resolve();
        };
        const timer = setTimeout(finish, 3000);
        vid.addEventListener("loadedmetadata", finish);
        vid.addEventListener("loadeddata", finish);
        vid.addEventListener("error", finish);
      });

    const scheduleVideoFrame = (elapsed: number, frameIndex: number): ScheduledVideoFrame => {
      const res = resolveTimelineTime(elapsed);
      const mediaItem = res ? mediaById.get(res.clip.mediaId) ?? null : null;
      if (!res || !mediaItem || mediaItem.type !== "video") {
        return { frameIndex, clipId: res?.clip.id ?? null, videoEl: null, promise: Promise.resolve() };
      }
      const primary = (preloadedMap[res.clip.id] ||
        preloadedMap[res.clip.mediaId] ||
        preloadedMap[mediaItem.id] ||
        preloadedMap[mediaItem.url]) as HTMLVideoElement | undefined;
      if (!primary) {
        return { frameIndex, clipId: res.clip.id, videoEl: null, promise: Promise.resolve() };
      }
      const pairKey = mediaItem.id || mediaItem.url || res.clip.id;
      let pair = lookaheadPairs.get(pairKey);
      if (!pair) {
        pair = [primary];
        lookaheadPairs.set(pairKey, pair);
      }
      const slot = frameIndex & 1;
      let vid = pair[slot];
      if (!vid) {
        vid = document.createElement("video");
        vid.muted = true;
        vid.playsInline = true;
        vid.preload = "auto";
        vid.disablePictureInPicture = true;
        if (primary.crossOrigin) vid.crossOrigin = primary.crossOrigin;
        hiddenContainer.appendChild(vid);
        trackedVideos.add(vid);
        vid.src = primary.currentSrc || primary.src || mediaItem.url;
        vid.load();
        pair[slot] = vid;
      }
      vid.muted = true;
      const speed = res.clip.speed && res.clip.speed > 0 ? res.clip.speed : 1;
      try {
        vid.playbackRate = speed;
      } catch {}
      const promise = (async () => {
        if (vid!.readyState < 1) await waitForVideoMetadata(vid!);
        if (seekAbortController.signal.aborted) return;
        await robustSeekVideo(vid!, res.mediaTime, {
          timeoutMs: 1500,
          toleranceSec: seekToleranceSec,
          fps: fpsVal,
          signal: seekAbortController.signal,
        });
      })();
      return { frameIndex, clipId: res.clip.id, videoEl: vid, promise };
    };

    // Exact frames through WebCodecs; <video> seeking is only used when the
    // device cannot decode a source, and the user is told when that happens.
    const frameReaders = new Map<string, Promise<VideoFrameReader | null>>();
    let frameFailure: MediaReadError | null = null;
    let warnedSeekFallback = false;
    const readFrame = async (key: string, url: string, time: number) => {
      let pending = frameReaders.get(key);
      if (!pending) {
        pending = VideoFrameReader.open(url);
        frameReaders.set(key, pending);
      }
      const reader = await pending;
      if (!reader) {
        if (!warnedSeekFallback) {
          warnedSeekFallback = true;
          toast.warning(isRTL() ? "جهازك ما يدعم القراءة الدقيقة لأحد الفيديوهات، راجع النتيجة بعد التصدير." : "Exact decoding is unavailable for one video; please review the result.");
        }
        return null;
      }
      try {
        return await reader.frameAt(time);
      } catch (error) {
        frameFailure = error as MediaReadError;
        throw error;
      }
    };
    const disposeFrameReaders = () => {
      for (const pending of frameReaders.values()) void pending.then((r) => r?.dispose());
      frameReaders.clear();
    };
    const releaseMedia = cleanupRef.current;
    cleanupRef.current = () => {
      disposeFrameReaders();
      releaseMedia?.();
    };

    // High performance frame renderer function shared by WebCodecs, FFmpeg, and MediaRecorder fallback
    const drawFrameAtTime = async (elapsed: number) => {
      // Pre-compute unified VFX state for this timestamp with exact dimension scaling
      const vfxState = computeVfxState(vfx, elapsed, scaleFactorX, scaleFactorY);

      // Resolve current clip and timing details
      const resClip = resolveTimelineTime(elapsed);
      const activeMedia = resClip ? (mediaById.get(resClip.clip.mediaId) ?? null) : null;
      const frameIndex = Math.max(0, Math.round(elapsed * fpsVal));

      let activeFrameVideo: CanvasImageSource | null = null;
      let activeFrameW = 0;
      let activeFrameH = 0;
      if (resClip && activeMedia?.type === "video") {
        const decoded = await readFrame(activeMedia.id, activeMedia.url, resClip.mediaTime);
        if (decoded) {
          activeFrameVideo = decoded;
          activeFrameW = decoded.width;
          activeFrameH = decoded.height;
        } else {
          let preparedFrame = scheduledVideoFrame;
          if (!preparedFrame || preparedFrame.frameIndex !== frameIndex) {
            preparedFrame = scheduleVideoFrame(elapsed, frameIndex);
            scheduledVideoFrame = preparedFrame;
          }
          await preparedFrame.promise;
          const el = preparedFrame.clipId === resClip.clip.id ? preparedFrame.videoEl : null;
          if (el) {
            activeFrameVideo = el;
            activeFrameW = el.videoWidth;
            activeFrameH = el.videoHeight;
          }
        }
      }

      // Clear offscreen canvas with appropriate background color
      let bgFillColor = "#000000";
      if (resClip?.clip?.hasAlpha) {
        if (exportBgMode === "green") bgFillColor = "#00FF00";
        else if (exportBgMode === "white") bgFillColor = "#FFFFFF";
        else if (resClip.clip.previewBgMode === "green") bgFillColor = "#00FF00";
        else if (resClip.clip.previewBgMode === "white") bgFillColor = "#FFFFFF";
        else if (resClip.clip.previewBgMode === "custom") bgFillColor = resClip.clip.previewBgColor || "#00FF00";
        else bgFillColor = "#000000";
      }

      ctx.fillStyle = bgFillColor;
      ctx.fillRect(0, 0, exportWidth, exportHeight);

      // Oscillate microscopic pixel color
      ctx.fillStyle = `rgba(0, 0, 0, ${0.01 + 0.005 * Math.sin(elapsed * 100)})`;
      ctx.fillRect(0, 0, 1, 1);

      // Draw active clip with custom parameters
      if (resClip && activeMedia) {
        const clip = resClip.clip;
        ctx.save();

        // 1. Staged Alpha transition and keyframed Opacity (entry + exit)
        const clipLocalTime = elapsed - resClip.clipStart;
        const clipDuration = Math.max(0.05, clipTimelineLen(clip));
        const normalizeTransDur = (value: number | undefined) => {
          const raw = value || 0;
          return raw > 10 ? raw / 1000 : raw;
        };
        const inDur = clip.transitionIn && clip.transitionIn.type !== "none" ? normalizeTransDur(clip.transitionIn.duration) : 0;
        const outDur = clip.transitionOut && clip.transitionOut.type !== "none" ? normalizeTransDur(clip.transitionOut.duration) : 0;
        const inActive = inDur > 0 && clipLocalTime >= 0 && clipLocalTime < inDur;
        const remainingToEnd = clipDuration - clipLocalTime;
        const outActive = outDur > 0 && remainingToEnd >= 0 && remainingToEnd < outDur;

        let alpha = 1;
        if (inActive) {
          alpha *= Math.min(1, Math.max(0, clipLocalTime / inDur));
        }
        if (outActive) {
          alpha *= Math.min(1, Math.max(0, remainingToEnd / outDur));
        }
        const keyframeOpacity = interpolateKeyframes(clip, "opacity", clipLocalTime, clip.opacity ?? 1);
        ctx.globalAlpha = alpha * keyframeOpacity;

        // Active transition descriptor for transform + screen-space stages.
        // tRatio progresses 0 -> 1 across the transition window; invTRatio is
        // the visual strength (1 at the start of entry, 1 at the end of exit).
        let trans: Clip["transitionIn"] | undefined;
        let transDuration = 0;
        let tRatio = 0;
        let invTRatio = 0;
        if (inActive && clip.transitionIn) {
          trans = clip.transitionIn;
          transDuration = inDur;
          tRatio = clipLocalTime / inDur;
          invTRatio = 1 - tRatio;
        } else if (outActive && clip.transitionOut) {
          trans = clip.transitionOut;
          transDuration = outDur;
          tRatio = Math.max(0, Math.min(1, remainingToEnd / outDur));
          invTRatio = 1 - tRatio;
        }

        // 2. Active Scale, Rotation, Flip, and Position Pan transformations
        const scale = interpolateKeyframes(clip, "scale", clipLocalTime, clip.scale ?? 1);
        const panX = interpolateKeyframes(clip, "panX", clipLocalTime, clip.panX ?? 0);
        const panY = interpolateKeyframes(clip, "panY", clipLocalTime, clip.panY ?? 0);
        const rotation = interpolateKeyframes(clip, "rotation", clipLocalTime, clip.rotation ?? 0);
        const flipH = clip.flipH ?? false;
        const flipV = clip.flipV ?? false;

        // Center-origin positioning
        ctx.translate(exportWidth / 2, exportHeight / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.scale((flipH ? -1 : 1) * scale, (flipV ? -1 : 1) * scale);

        // Pan scale translation
        const px = panX * scaleFactorX;
        const py = panY * scaleFactorY;
        ctx.translate(px, py);

        // Apply clip-level VFX geometric transformations (shake, bounce, swing, heartbeat, zoom-pulse, rotate-3d, etc.)
        vfxState.applyClipTransforms(ctx, exportWidth, exportHeight);

        // 3. Render color-grading filter lookup + VFX CSS filter rules
        const filterStr = getFilterCSSString(elapsed);
        const vfxFilterStr = vfxState.getCSSFilterString();
        const combinedFilter = [filterStr, vfxFilterStr].filter(Boolean).join(" ");
        if (combinedFilter) {
          ctx.filter = combinedFilter;
        }

        // 4. Render actual preloaded media layer (with shared WYSIWYG mask support)
        const drawActiveClipMedia = (targetCtx: CanvasRenderingContext2D, centerOrigin: boolean) => {
          if (activeMedia.type === "video") {
            const preloadedVid = activeFrameVideo;
            if (preloadedVid && activeFrameW > 0) {
              const vw = activeFrameW;
              const vh = activeFrameH;
              const { drawW, drawH } = getContainSize(vw, vh, exportWidth, exportHeight);
              const dx = centerOrigin ? -drawW / 2 : (exportWidth - drawW) / 2;
              const dy = centerOrigin ? -drawH / 2 : (exportHeight - drawH) / 2;
              targetCtx.drawImage(preloadedVid, dx, dy, drawW, drawH);
            }
          } else if (activeMedia.type === "image") {
            const preloadedImg = (preloadedMap[clip.id] || preloadedMap[clip.mediaId]) as HTMLImageElement;
            if (preloadedImg && (preloadedImg.complete || preloadedImg.naturalWidth > 0)) {
              const iw = preloadedImg.naturalWidth || 1080;
              const ih = preloadedImg.naturalHeight || 1920;
              const { drawW, drawH } = getContainSize(iw, ih, exportWidth, exportHeight);
              const dx = centerOrigin ? -drawW / 2 : (exportWidth - drawW) / 2;
              const dy = centerOrigin ? -drawH / 2 : (exportHeight - drawH) / 2;
              targetCtx.drawImage(preloadedImg, dx, dy, drawW, drawH);
            }
          }
        };

        if (hasMask(clip)) {
          ctx.save();
          ctx.translate(-exportWidth / 2, -exportHeight / 2);
          const clipFeatherPx = (clip.mask?.maskFeather ?? 0) * scaleFactorX;
          applyMaskToContext(
            ctx,
            clip,
            clipLocalTime,
            exportWidth,
            exportHeight,
            clipFeatherPx,
            clip.keyframes,
            (mctx) => {
              if (combinedFilter) mctx.filter = combinedFilter;
              drawActiveClipMedia(mctx, false);
            }
          );
          ctx.restore();
        } else {
          drawActiveClipMedia(ctx, true);
        }

        // 5. Render transitions inside transform context
        if (trans && trans.type !== "none" && transDuration > 0) {
          if (trans.type === "blur") {
            ctx.save();
            ctx.filter = `blur(${invTRatio * 24}px)`;
            if (activeMedia.type === "video") {
              const preloadedVid = activeFrameVideo;
              if (preloadedVid && activeFrameW > 0) {
                const vw = activeFrameW;
                const vh = activeFrameH;
                const { drawW, drawH } = getContainSize(vw, vh, exportWidth, exportHeight);
                ctx.drawImage(preloadedVid, -drawW / 2, -drawH / 2, drawW, drawH);
              }
            } else if (activeMedia.type === "image") {
              const preloadedImg = (preloadedMap[clip.id] || preloadedMap[clip.mediaId]) as HTMLImageElement;
              if (preloadedImg && (preloadedImg.complete || preloadedImg.naturalWidth > 0)) {
                const iw = preloadedImg.naturalWidth || 1080;
                const ih = preloadedImg.naturalHeight || 1920;
                const { drawW, drawH } = getContainSize(iw, ih, exportWidth, exportHeight);
                ctx.drawImage(preloadedImg, -drawW / 2, -drawH / 2, drawW, drawH);
              }
            }
            ctx.restore();
          } else if (trans.type === "zoom") {
            // Re-draw with the transform applied: the media was already painted
            // above, so scaling the context afterwards would have no effect.
            const zoomScale = 1 + invTRatio * 0.35;
            ctx.save();
            ctx.scale(zoomScale, zoomScale);
            drawActiveClipMedia(ctx, true);
            ctx.restore();
          } else if (
            trans.type === "zoom-blur" ||
            trans.type === "spin" ||
            trans.type === "whip-pan" ||
            trans.type === "page-flip" ||
            trans.type === "cube-rotate" ||
            trans.type === "gsap-3d-flip" ||
            trans.type === "gsap-elastic-zoom" ||
            trans.type === "gsap-elastic-bounce"
          ) {
            // Same fix for every motion-based transition: repaint the clip
            // inside a temporary transform so the frame really moves.
            const effectFilter = [combinedFilter, trans.type === "zoom-blur" ? `blur(${invTRatio * 10}px)` : ""]
              .filter(Boolean)
              .join(" ");
            ctx.save();
            if (effectFilter) ctx.filter = effectFilter;
            if (trans.type === "zoom-blur") {
              const s = 1 + invTRatio * 0.4;
              ctx.scale(s, s);
            } else if (trans.type === "spin") {
              ctx.rotate((1 - tRatio) * Math.PI);
              const s = Math.max(0.05, tRatio);
              ctx.scale(s, s);
            } else if (trans.type === "whip-pan") {
              ctx.translate((1 - tRatio) * exportWidth * 0.75, 0);
            } else if (trans.type === "page-flip" || trans.type === "cube-rotate" || trans.type === "gsap-3d-flip") {
              ctx.scale(Math.max(0.02, tRatio), 1);
              ctx.rotate((1 - tRatio) * 0.12);
            } else if (trans.type === "gsap-elastic-zoom") {
              const s = 0.3 + 0.7 * tRatio + Math.sin(tRatio * Math.PI * 3) * (1 - tRatio) * 0.18;
              ctx.scale(Math.max(0.05, s), Math.max(0.05, s));
            } else {
              const bounce = Math.sin(tRatio * Math.PI) * (1 - tRatio) * exportHeight * 0.35;
              ctx.translate(0, bounce);
            }
            drawActiveClipMedia(ctx, true);
            ctx.restore();
          }
        }

        // Reset filter & restore context to default screen-space
        ctx.filter = "none";
        ctx.restore();

        // 6. Render screen-space transition overlays (fade, iris, wipes, slide, flash)
        if (trans && trans.type !== "none" && transDuration > 0) {
          ctx.save();

          if (trans.type === "fade") {
            ctx.fillStyle = `rgba(0, 0, 0, ${invTRatio})`;
            ctx.fillRect(0, 0, exportWidth, exportHeight);
          } else if (trans.type === "dissolve") {
            ctx.fillStyle = `rgba(0, 0, 0, ${invTRatio * 0.6})`;
            ctx.fillRect(0, 0, exportWidth, exportHeight);
            ctx.fillStyle = `rgba(255, 255, 255, ${invTRatio * 0.15})`;
            ctx.fillRect(0, 0, exportWidth, exportHeight);
          } else if (trans.type === "flash") {
            ctx.fillStyle = `rgba(255, 140, 0, ${invTRatio * 0.9})`;
            ctx.fillRect(0, 0, exportWidth, exportHeight);
          } else if (trans.type === "shutter") {
            ctx.fillStyle = "#000000";
            const shutH = (exportHeight / 2) * invTRatio;
            ctx.fillRect(0, 0, exportWidth, shutH);
            ctx.fillRect(0, exportHeight - shutH, exportWidth, shutH);
          } else if (trans.type === "wipe") {
            const wipeX = tRatio * exportWidth;
            const grad = ctx.createLinearGradient(wipeX - 40, 0, wipeX + 40, 0);
            grad.addColorStop(0, "transparent");
            grad.addColorStop(0.5, "rgba(168, 85, 247, 0.95)");
            grad.addColorStop(1, "transparent");
            ctx.fillStyle = grad;
            ctx.fillRect(wipeX - 40, 0, 80, exportHeight);
          } else if (trans.type === "slide") {
            const slideX = invTRatio * exportWidth;
            ctx.fillStyle = "rgba(168, 85, 247, 0.4)";
            ctx.fillRect(0, 0, slideX, exportHeight);
          } else if (trans.type === "iris") {
            const cx = exportWidth / 2;
            const cy = exportHeight / 2;
            const maxRad = Math.sqrt(cx * cx + cy * cy);
            const r = tRatio * maxRad;
            ctx.fillStyle = "black";
            ctx.beginPath();
            ctx.rect(0, 0, exportWidth, exportHeight);
            ctx.arc(cx, cy, r, 0, Math.PI * 2, true);
            ctx.fill();
          } else if (trans.type === "glitch") {
            if (Math.random() < 0.45) {
              ctx.fillStyle = "rgba(255, 0, 0, 0.15)";
              ctx.fillRect(0, 0, exportWidth, exportHeight);
            }
          } else if (trans.type === "split") {
            ctx.fillStyle = "#000000";
            const halfW = exportWidth / 2;
            const shutW = halfW * invTRatio;
            ctx.fillRect(0, 0, shutW, exportHeight);
            ctx.fillRect(exportWidth - shutW, 0, shutW, exportHeight);
          } else if (trans.type === "mosaic") {
            ctx.fillStyle = `rgba(17, 17, 17, ${invTRatio * 0.7})`;
            ctx.fillRect(0, 0, exportWidth, exportHeight);
          } else if (trans.type === "ripple") {
            ctx.strokeStyle = `rgba(59, 130, 246, ${invTRatio * 0.8})`;
            ctx.lineWidth = 12;
            ctx.beginPath();
            ctx.arc(exportWidth / 2, exportHeight / 2, tRatio * exportWidth * 0.6, 0, Math.PI * 2);
            ctx.stroke();
          } else if (trans.type === "radar") {
            ctx.fillStyle = "rgba(0, 0, 0, 0.9)";
            ctx.beginPath();
            ctx.moveTo(exportWidth / 2, exportHeight / 2);
            ctx.arc(exportWidth / 2, exportHeight / 2, Math.sqrt(exportWidth * exportWidth + exportHeight * exportHeight), -Math.PI / 2, -Math.PI / 2 + tRatio * Math.PI * 2);
            ctx.lineTo(exportWidth / 2, exportHeight / 2);
            ctx.fill();
          } else if (trans.type === "liquid-melt") {
            const grad = ctx.createLinearGradient(0, 0, 0, exportHeight);
            grad.addColorStop(0, `rgba(6, 182, 212, ${invTRatio * 0.6})`);
            grad.addColorStop(1, `rgba(2, 132, 199, ${invTRatio * 0.4})`);
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, exportWidth, exportHeight);
          } else if (trans.type === "cross-zoom") {
            const punch = Math.sin(tRatio * Math.PI) * 0.8;
            ctx.fillStyle = `rgba(255, 255, 255, ${punch})`;
            ctx.fillRect(0, 0, exportWidth, exportHeight);
          } else if (trans.type === "glitch-rgb-shatter") {
            if (Math.random() < 0.5) {
              ctx.fillStyle = `rgba(239, 68, 68, ${invTRatio * 0.35})`;
              ctx.fillRect(0, exportHeight * 0.3, exportWidth, 16);
              ctx.fillStyle = `rgba(6, 182, 212, ${invTRatio * 0.35})`;
              ctx.fillRect(0, exportHeight * 0.7, exportWidth, 16);
            }
          } else if (trans.type === "burn-film") {
            const burnR = tRatio * Math.sqrt(exportWidth * exportWidth + exportHeight * exportHeight) * 0.7;
            const grad = ctx.createRadialGradient(exportWidth / 2, exportHeight / 2, 0, exportWidth / 2, exportHeight / 2, burnR);
            grad.addColorStop(0, `rgba(255, 237, 213, ${invTRatio * 0.9})`);
            grad.addColorStop(0.5, `rgba(249, 115, 22, ${invTRatio * 0.7})`);
            grad.addColorStop(1, "transparent");
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, exportWidth, exportHeight);
          } else if (trans.type === "kaleido-spin") {
            ctx.fillStyle = `rgba(139, 92, 246, ${invTRatio * 0.4})`;
            ctx.fillRect(0, 0, exportWidth, exportHeight);
          } else if (trans.type === "heart-zoom") {
            ctx.fillStyle = `rgba(236, 72, 153, ${invTRatio * 0.5})`;
            ctx.beginPath();
            ctx.arc(exportWidth / 2, exportHeight / 2, (1 - tRatio) * exportWidth * 0.5, 0, Math.PI * 2);
            ctx.fill();
          } else if (trans.type === "gsap-vortex-portal") {
            const grad = ctx.createRadialGradient(exportWidth / 2, exportHeight / 2, exportWidth * 0.1, exportWidth / 2, exportHeight / 2, exportWidth * 0.7);
            grad.addColorStop(0, "transparent");
            grad.addColorStop(0.6, `rgba(6, 182, 212, ${invTRatio * 0.65})`);
            grad.addColorStop(1, `rgba(168, 85, 247, ${invTRatio * 0.75})`);
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, exportWidth, exportHeight);
          } else if (trans.type === "gsap-whip-pan-blur") {
            const grad = ctx.createLinearGradient(0, 0, exportWidth, 0);
            grad.addColorStop(0, `rgba(245, 158, 11, ${invTRatio * 0.6})`);
            grad.addColorStop(0.5, `rgba(255, 255, 255, ${invTRatio * 0.8})`);
            grad.addColorStop(1, `rgba(249, 115, 22, ${invTRatio * 0.6})`);
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, exportWidth * invTRatio, exportHeight);
          } else if (trans.type === "gsap-shatter-prism") {
            ctx.strokeStyle = `rgba(56, 189, 248, ${invTRatio * 0.85})`;
            ctx.lineWidth = 6;
            const cx = exportWidth / 2, cy = exportHeight / 2;
            for (let i = 0; i < 6; i++) {
              const ang = (i * Math.PI * 2) / 6 + tRatio;
              ctx.beginPath();
              ctx.moveTo(cx, cy);
              ctx.lineTo(cx + Math.cos(ang) * exportWidth, cy + Math.sin(ang) * exportHeight);
              ctx.stroke();
            }
          } else if (trans.type === "diagonal-blade-split") {
            ctx.strokeStyle = `rgba(236, 72, 153, ${invTRatio * 0.9})`;
            ctx.lineWidth = 14;
            ctx.beginPath();
            ctx.moveTo(exportWidth * Math.min(1, tRatio * 1.3), 0);
            ctx.lineTo(0, exportHeight * Math.min(1, tRatio * 1.3));
            ctx.stroke();
          } else if (trans.type === "supernova-burst") {
            const grad = ctx.createRadialGradient(exportWidth / 2, exportHeight / 2, 0, exportWidth / 2, exportHeight / 2, exportWidth * 0.75);
            grad.addColorStop(0, `rgba(255, 255, 255, ${invTRatio * 0.95})`);
            grad.addColorStop(0.45, `rgba(234, 179, 8, ${invTRatio * 0.75})`);
            grad.addColorStop(1, "transparent");
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, exportWidth, exportHeight);
          } else if (trans.type === "cyber-datamosh-glitch") {
            ctx.fillStyle = `rgba(16, 185, 129, ${invTRatio * 0.35})`;
            ctx.fillRect(0, exportHeight * 0.25, exportWidth, 24);
            ctx.fillStyle = `rgba(168, 85, 247, ${invTRatio * 0.35})`;
            ctx.fillRect(0, exportHeight * 0.65, exportWidth, 24);
          } else if (trans.type === "gsap-pendulum-swing" || trans.type === "origami-fold-3d") {
            ctx.fillStyle = `rgba(99, 102, 241, ${invTRatio * 0.45})`;
            ctx.fillRect(0, 0, exportWidth * invTRatio, exportHeight);
          } else if (trans.type === "shutter-blinds-wipe") {
            ctx.fillStyle = "#000000";
            const slats = 6;
            const sh = exportHeight / slats;
            for (let s = 0; s < slats; s++) {
              ctx.fillRect(0, s * sh, exportWidth, sh * invTRatio);
            }
          } else if (trans.type === "vhs-rewind-snap") {
            ctx.fillStyle = `rgba(239, 68, 68, ${invTRatio * 0.4})`;
            ctx.fillRect(0, (tRatio * exportHeight) % exportHeight, exportWidth, 16);
          } else if (trans.type === "sun-flare") {
            const grad = ctx.createRadialGradient(
              exportWidth * 0.25, exportHeight * 0.2, 0,
              exportWidth * 0.25, exportHeight * 0.2, exportWidth * (0.3 + tRatio * 0.6)
            );
            grad.addColorStop(0, `rgba(255, 246, 214, ${invTRatio * 0.95})`);
            grad.addColorStop(0.4, `rgba(251, 191, 36, ${invTRatio * 0.55})`);
            grad.addColorStop(1, "transparent");
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, exportWidth, exportHeight);
          } else if (trans.type === "light-leak") {
            const grad = ctx.createLinearGradient(0, 0, exportWidth, exportHeight);
            grad.addColorStop(0, `rgba(251, 113, 133, ${invTRatio * 0.55})`);
            grad.addColorStop(0.5, `rgba(253, 224, 71, ${invTRatio * 0.35})`);
            grad.addColorStop(1, `rgba(96, 165, 250, ${invTRatio * 0.5})`);
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, exportWidth, exportHeight);
          } else if (trans.type === "bokeh-blur") {
            for (let i = 0; i < 14; i++) {
              const seed = (i * 9301 + 49297) % 233280;
              const rx = (seed / 233280) * exportWidth;
              const ry = ((seed * 7) % 233280) / 233280 * exportHeight;
              const rad = exportWidth * (0.03 + ((seed % 13) / 13) * 0.07) * (0.6 + tRatio);
              ctx.fillStyle = `rgba(255, 255, 255, ${invTRatio * 0.28})`;
              ctx.beginPath();
              ctx.arc(rx, ry, rad, 0, Math.PI * 2);
              ctx.fill();
            }
          } else if (trans.type === "brush-paint") {
            ctx.strokeStyle = `rgba(255, 255, 255, ${invTRatio * 0.55})`;
            ctx.lineWidth = exportWidth * 0.05;
            for (let i = 0; i < 5; i++) {
              const y = (exportHeight / 5) * i + exportHeight * 0.1;
              ctx.beginPath();
              ctx.moveTo(0, y);
              ctx.quadraticCurveTo(exportWidth * tRatio, y + exportHeight * 0.04, exportWidth * tRatio, y);
              ctx.stroke();
            }
          } else if (trans.type === "color-flow") {
            ctx.fillStyle = `hsla(${Math.round(tRatio * 300)}, 85%, 55%, ${invTRatio * 0.45})`;
            ctx.fillRect(0, 0, exportWidth, exportHeight);
          } else if (trans.type === "cinematic-bars") {
            const barH = exportHeight * 0.12 * tRatio;
            ctx.fillStyle = "#000000";
            ctx.fillRect(0, 0, exportWidth, barH);
            ctx.fillRect(0, exportHeight - barH, exportWidth, barH);
          } else if (trans.type === "star-warp") {
            const cx = exportWidth / 2;
            const cy = exportHeight / 2;
            const maxR = Math.hypot(cx, cy);
            ctx.strokeStyle = `rgba(255, 255, 255, ${invTRatio * 0.75})`;
            ctx.lineWidth = 3;
            for (let i = 0; i < 24; i++) {
              const ang = (i * Math.PI * 2) / 24;
              const inner = maxR * (1 - tRatio) * 0.15;
              const outer = maxR * (1 - tRatio);
              ctx.beginPath();
              ctx.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner);
              ctx.lineTo(cx + Math.cos(ang) * outer, cy + Math.sin(ang) * outer);
              ctx.stroke();
            }
          } else if (trans.type === "retro-pixel") {
            const cells = 18;
            const cw = exportWidth / cells;
            const ch = exportHeight / cells;
            const step = Math.max(1, Math.round(cells * (1 - tRatio) * 0.5));
            for (let gy = 0; gy < cells; gy += step) {
              for (let gx = 0; gx < cells; gx += step) {
                ctx.fillStyle = `rgba(17, 24, 39, ${0.12 + 0.06 * ((gx + gy) % 3)})`;
                ctx.fillRect(gx * cw, gy * ch, cw * step, ch * step);
              }
            }
          } else if (trans.type === "glitch-slice") {
            const slices = 22;
            const sh = exportHeight / slices;
            for (let i = 0; i < slices; i++) {
              if (i % 3 === 0) continue;
              const offset = (Math.sin(i * 12.9898 + tRatio * 40) * 43758.5453 % 1) * exportWidth * 0.12 * invTRatio;
              ctx.fillStyle = `rgba(0, 0, 0, ${invTRatio * 0.35})`;
              ctx.fillRect(offset, i * sh, exportWidth, sh * 0.5);
            }
          } else if (trans.type === "gsap-stagger-wipe") {
            const cols = 8;
            const cw = exportWidth / cols;
            ctx.fillStyle = `rgba(15, 23, 42, ${invTRatio * 0.85})`;
            for (let i = 0; i < cols; i++) {
              const local = Math.min(1, Math.max(0, tRatio * 1.6 - i * 0.07));
              ctx.fillRect(i * cw, 0, cw, exportHeight * (1 - local));
            }
          }

          ctx.restore();
        }
      }

      // Decode-ahead: start seeking/decoding the next frame on the alternate element
      // while motion/caption overlays paint and the encoder works on this frame.
      if (warnedSeekFallback && frameIndex + 1 < totalFrames && !seekAbortController.signal.aborted) {
        scheduledVideoFrame = scheduleVideoFrame((frameIndex + 1) / fpsVal, frameIndex + 1);
      } else {
        scheduledVideoFrame = null;
      }

      // Draw ALL VFX layers using unified VFX engine (guaranteeing 100% WYSIWYG preview parity)
      vfxState.drawOverlays(ctx, exportWidth, exportHeight);

      // Draw Active Sticker/Image/Video Overlays with Preview-Matching Scale & Bounding
      for (let oi = 0; oi < overlays.length; oi++) {
        const o = overlays[oi];
        if (elapsed < o.start || elapsed >= o.end) continue;
        const oLocalTime = elapsed - o.start;
        const oX = interpolateKeyframes(o, "x", oLocalTime, o.x);
        const oY = interpolateKeyframes(o, "y", oLocalTime, o.y);
        const oScale = interpolateKeyframes(o, "scale", oLocalTime, o.scale ?? 1);
        const oRotation = interpolateKeyframes(o, "rotation", oLocalTime, o.rotation ?? 0);
        const oOpacity = interpolateKeyframes(o, "opacity", oLocalTime, o.opacity ?? 1);
        if (o.type === "motion" && o.motion) {
          const base = motionBaseSize(o.motion);
          // Uniform scale keeps the motion layer's aspect ratio intact even if
          // the preview stage and the export preset differ slightly.
          const fitScale = Math.min(scaleFactorX, scaleFactorY);
          const drawW = base.w * fitScale * oScale;
          const drawH = base.h * fitScale * oScale;
          ctx.save();
          ctx.translate(oX / 100 * exportWidth, oY / 100 * exportHeight);
          ctx.rotate(oRotation * Math.PI / 180);
          ctx.scale(o.flipH ? -1 : 1, o.flipV ? -1 : 1);
          ctx.globalAlpha = oOpacity;
          ctx.filter = `brightness(${o.brightness ?? 1})`;
          if (o.blend && o.blend !== "normal") ctx.globalCompositeOperation = o.blend as GlobalCompositeOperation;
          ctx.translate(-drawW / 2, -drawH / 2);
          drawMotionLayer(ctx, o, elapsed, drawW, drawH);
          ctx.restore();
          continue;
        }
        let el = preloadedMap[o.url] || preloadedMap[o.id];
        if (!el) {
          const m = (o.mediaId ? mediaById.get(o.mediaId) : undefined) || mediaByUrl.get(o.url);
          if (m) el = preloadedMap[m.url] || preloadedMap[m.id];
        }

        if (el) {
          let overlayFrame: HTMLCanvasElement | OffscreenCanvas | null = null;
          if (el instanceof HTMLVideoElement) {
            overlayFrame = await readFrame(`overlay:${o.id}`, o.url, Math.max(0, elapsed - o.start));
          }
          if (el instanceof HTMLVideoElement && !overlayFrame) {
            el.muted = true;
            await robustSeekVideo(el, Math.max(0, elapsed - o.start), {
              timeoutMs: 1500,
              toleranceSec: seekToleranceSec,
              fps: fpsVal,
              signal: seekAbortController.signal,
            });
          }

          const isImgComplete = el instanceof HTMLImageElement && (el.complete || el.naturalWidth > 0);
          const isVidReady = el instanceof HTMLVideoElement && (overlayFrame !== null || el.videoWidth > 0);

          if (isImgComplete || isVidReady) {
            ctx.save();
            const ox = (oX / 100) * exportWidth;
            const oy = (oY / 100) * exportHeight;
            ctx.translate(ox, oy);
            ctx.rotate((oRotation * Math.PI) / 180);

            const flipH = o.flipH ?? false;
            const flipV = o.flipV ?? false;
            ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
            ctx.globalAlpha = oOpacity;

            if (o.blend && o.blend !== "normal") {
              ctx.globalCompositeOperation = o.blend as GlobalCompositeOperation;
            }

            const rawW = overlayFrame ? overlayFrame.width : el instanceof HTMLVideoElement ? el.videoWidth : (el as HTMLImageElement).naturalWidth || 200;
            const rawH = overlayFrame ? overlayFrame.height : el instanceof HTMLVideoElement ? el.videoHeight : (el as HTMLImageElement).naturalHeight || 200;

            // In preview, overlays are bounded by max-w-[200px] / max-h-[200px]
            // in preview container space (explicit width/height are honored too).
            const maxDim = 200;
            let previewBaseW = o.width ? o.width : rawW;
            let previewBaseH = o.height ? o.height : rawH;
            if (o.width && !o.height) {
              previewBaseH = rawH * (o.width / rawW);
            } else if (o.height && !o.width) {
              previewBaseW = rawW * (o.height / rawH);
            }
            const fitFactor = Math.min(1, maxDim / Math.max(previewBaseW, previewBaseH));
            previewBaseW *= fitFactor;
            previewBaseH *= fitFactor;

            const fitScale = Math.min(scaleFactorX, scaleFactorY);
            const drawW = previewBaseW * fitScale * oScale;
            const drawH = previewBaseH * fitScale * oScale;
            if (o.brightness !== undefined && o.brightness !== 1) {
              try {
                ctx.filter = `brightness(${o.brightness})`;
              } catch {}
            }

            if (o.shadowBlur && o.shadowBlur > 0) {
              ctx.shadowColor = o.shadowColor || "rgba(0,0,0,0.5)";
              ctx.shadowBlur = o.shadowBlur * scaleFactorX;
            }

            if (o.cornerRadius && o.cornerRadius > 0 && !hasMask(o)) {
              const scaledRadius = o.cornerRadius * scaleFactorX;
              ctx.beginPath();
              ctx.roundRect(-drawW / 2, -drawH / 2, drawW, drawH, scaledRadius);
              ctx.clip();
            }

            if (hasMask(o)) {
              const effMask = getEffectiveMask(o);
              const lw = Math.max(1, Math.round(drawW)), lh = Math.max(1, Math.round(drawH));
              const pxRatio = drawW / Math.max(1, previewBaseW);
              const featherPx = ((effMask?.maskFeather ?? o.maskFeather ?? 0)) * pxRatio;
              ctx.save();
              ctx.translate(-drawW / 2, -drawH / 2);
              applyMaskToContext(
                ctx,
                o,
                elapsed - o.start,
                lw,
                lh,
                featherPx,
                o.keyframes,
                (mctx) => {
                  mctx.drawImage(overlayFrame ?? el, 0, 0, lw, lh);
                }
              );
              ctx.restore();
            } else {
              ctx.drawImage(overlayFrame ?? el, -drawW / 2, -drawH / 2, drawW, drawH);
            }

            if (o.borderWidth && o.borderWidth > 0 && !hasMask(o)) {
              const scaledBorder = o.borderWidth * scaleFactorX;
              ctx.lineWidth = scaledBorder;
              ctx.strokeStyle = o.borderColor || "#ffffff";
              if (o.cornerRadius && o.cornerRadius > 0) {
                const scaledRadius = o.cornerRadius * scaleFactorX;
                ctx.beginPath();
                ctx.roundRect(-drawW / 2, -drawH / 2, drawW, drawH, scaledRadius);
                ctx.stroke();
              } else {
                ctx.strokeRect(-drawW / 2, -drawH / 2, drawW, drawH);
              }
            }
            ctx.restore();
          }
        }
      }

      // Draw Active Captions (Subtitles with Keyframes, Word Timing & Shared Entrance Animations)
      for (let ci = 0; ci < captions.length; ci++) {
        const activeCap = captions[ci];
        if (elapsed < activeCap.start || elapsed > activeCap.end) continue;
        const capLocalTime = elapsed - activeCap.start;

        const font = activeCap.font ?? captionStyle.font ?? "Inter";
        const size = activeCap.size ?? captionStyle.size ?? 18;
        const color = activeCap.color ?? captionStyle.color ?? "#ffffff";
        const bg = activeCap.bg ?? captionStyle.bg ?? "rgba(0,0,0,0.6)";
        const bgPadding = activeCap.bgPadding ?? captionStyle.bgPadding;
        const bgRadius = activeCap.bgRadius ?? captionStyle.bgRadius ?? 8;
        const strokeWidth = activeCap.strokeWidth ?? captionStyle.strokeWidth ?? 0;
        const strokeColor = activeCap.strokeColor ?? captionStyle.strokeColor ?? "#000000";
        const shadowColor = activeCap.shadowColor ?? captionStyle.shadowColor ?? "rgba(0,0,0,0.8)";
        const shadowBlur = activeCap.shadowBlur ?? captionStyle.shadowBlur ?? 4;
        const shadowOffsetX = activeCap.shadowOffsetX ?? 0;
        const shadowOffsetY = activeCap.shadowOffsetY ?? 2;
        const letterSpacing = activeCap.letterSpacing ?? captionStyle.letterSpacing ?? 0;
        const lineHeightRatio = activeCap.lineHeight ?? captionStyle.lineHeight ?? 1.3;
        const textTransform = activeCap.textTransform ?? captionStyle.textTransform ?? "none";
        const stackWords = activeCap.stackWords ?? captionStyle.stackWords ?? false;
        const badgeIcon = activeCap.badgeIcon ?? captionStyle.badgeIcon;
        const badgePosition = activeCap.badgePosition ?? captionStyle.badgePosition;
        const wordAnimation = activeCap.wordAnimation ?? captionStyle.wordAnimation;
        const characterAnimation = activeCap.characterAnimation ?? captionStyle.characterAnimation;
        const animation = activeCap.animation ?? captionStyle.animation;
        const isRtl = isRtlCaptionLanguage(captionStyle.language);

        const capDuration = Math.max(0.1, activeCap.end - activeCap.start);
        const animState = computeCaptionAnimation(animation, capLocalTime, capDuration);
        const wordTokens = (activeCap.text || "").trim().split(/\s+/).filter(Boolean);
        const wordTimings =
          activeCap.words && activeCap.words.length === wordTokens.length
            ? activeCap.words.map((w) => ({ start: w.start - activeCap.start, end: w.end - activeCap.start }))
            : undefined;

        const scale = interpolateKeyframes(activeCap, "scale", capLocalTime, activeCap.scale ?? 1);
        const rotation = interpolateKeyframes(activeCap, "rotation", capLocalTime, activeCap.rotation ?? 0);
        const xPercent = interpolateKeyframes(activeCap, "xPercent", capLocalTime, activeCap.xPercent ?? 50);
        const yPercent = interpolateKeyframes(
          activeCap,
          "yPercent",
          capLocalTime,
          activeCap.yPercent ?? (captionStyle.position === "top" ? 8 : captionStyle.position === "center" ? 50 : 88)
        );
        const opacity = interpolateKeyframes(activeCap, "opacity", capLocalTime, 1);
        const flipH = activeCap.flipH ?? false;
        const flipV = activeCap.flipV ?? false;

        const layoutKey = JSON.stringify({
          text: activeCap.text,
          isMultiLine: activeCap.isMultiLine,
          stackWords,
          font,
          size,
          bgPadding,
          bgRadius,
          letterSpacing,
          lineHeightRatio,
          textTransform,
          badgeIcon,
          badgePosition,
          rtl: isRtl,
          exportWidth,
          exportHeight,
          scaleFactor,
        });
        let layout = captionLayoutCache.get(layoutKey);
        if (!layout) {
          const previewFontSize = Math.min(size, 28);
          const fontSize = previewFontSize * scaleFactor;
          ctx.save();
          ctx.font = `bold ${fontSize}px ${font}, sans-serif`;
          ctx.textBaseline = "middle";
          ctx.textAlign = "center";
          if ("letterSpacing" in ctx && letterSpacing) {
            try {
              (ctx as any).letterSpacing = `${letterSpacing * scaleFactor}px`;
            } catch {}
          }

          const rawText = activeCap.text || "";
          let textLines: string[] = [];
          if (stackWords) {
            textLines = applyCaptionTextTransform(rawText, textTransform)
              .split(/\s+/)
              .filter(Boolean);
            if (textLines.length === 0) textLines = [""];
          } else if (activeCap.isMultiLine) {
            const maxTextWidth = exportWidth * 0.75;
            const paragraphs = applyCaptionTextTransform(rawText, textTransform).split("\n");
            for (const para of paragraphs) {
              const words = para.split(" ");
              let currentLine = "";
              for (const word of words) {
                const testLine = currentLine ? `${currentLine} ${word}` : word;
                if (ctx.measureText(testLine).width > maxTextWidth && currentLine) {
                  textLines.push(currentLine);
                  currentLine = word;
                } else {
                  currentLine = testLine;
                }
              }
              if (currentLine) textLines.push(currentLine);
            }
            if (textLines.length === 0) textLines = [""];
          } else {
            textLines = applyCaptionTextTransform(rawText, textTransform).split("\n");
          }

          const paddingX = (bgPadding !== undefined ? bgPadding * 2 : 12) * scaleFactor;
          const paddingY = (bgPadding !== undefined ? bgPadding : 4) * scaleFactor;
          const sizeEmphasis = Boolean(
            wordAnimation?.enabled &&
              (wordAnimation.emphasisMode === "size" || wordAnimation.emphasisMode === "size-color")
          );

          let maxLineWidth = 0;
          let maxWordFontSize = fontSize;
          textLines.forEach((line) => {
            if (sizeEmphasis && wordAnimation) {
              // Measure each word at its own smart-keyword font size so the
              // background pill/box fits big keywords and small filler words.
              const words = line.split(/\s+/).filter(Boolean);
              const flags = analyzeCaptionKeywords(words);
              const spaceWidth = ctx.measureText(" ").width;
              let lineWidth = Math.max(0, words.length - 1) * spaceWidth;
              const baseFont = ctx.font;
              words.forEach((word, wi) => {
                const wordFontPx = fontSize * getWordFontScale(flags[wi], wordAnimation);
                if (wordFontPx > maxWordFontSize) maxWordFontSize = wordFontPx;
                ctx.font = `bold ${wordFontPx}px ${font}, sans-serif`;
                lineWidth += ctx.measureText(word).width;
              });
              ctx.font = baseFont;
              if (lineWidth > maxLineWidth) maxLineWidth = lineWidth;
            } else {
              const w = ctx.measureText(line).width;
              if (w > maxLineWidth) maxLineWidth = w;
            }
          });
          ctx.restore();

          const lineHeightPx = Math.max(fontSize, maxWordFontSize) * lineHeightRatio;
          const badge = getCaptionBadgeGlyph(badgeIcon);
          const badgeColor = badge?.color || "#ffffff";
          const badgeGlyph = badge?.glyph || "";
          const badgeGap = badgeGlyph ? 6 * scaleFactor : 0;
          let badgeGlyphW = 0;
          if (badgeGlyph) {
            ctx.save();
            ctx.font = `bold ${fontSize * 0.9}px ${font}, sans-serif`;
            badgeGlyphW = ctx.measureText(badgeGlyph).width;
            ctx.restore();
          }
          const badgeBlockW = badgeGlyph ? badgeGlyphW + badgeGap : 0;
          const badgeMode: "side" | "top" = badgePosition === "top" ? "top" : "side";
          const badgeSide: "left" | "right" =
            badgePosition === "left" ? "left" : badgePosition === "right" ? "right" : isRtl ? "right" : "left";
          const badgeLineH = badgeGlyph ? fontSize * 0.9 * 1.15 : 0;
          const badgeTopGap = badgeGlyph ? 4 * scaleFactor : 0;
          const badgeRowH = badgeMode === "top" ? badgeLineH + badgeTopGap : 0;
          const horizontalBadgeW = badgeMode === "top" ? 0 : badgeBlockW;
          const rectW = Math.max(16, maxLineWidth + horizontalBadgeW + paddingX * 2);
          const rectH = Math.max(16, textLines.length * lineHeightPx + badgeRowH + paddingY * 2);
          const radiusVal = bgRadius * scaleFactor;
          const badgeCenterX =
            badgeMode === "top"
              ? 0
              : badgeSide === "left"
              ? -maxLineWidth / 2 - badgeGap - badgeGlyphW / 2
              : maxLineWidth / 2 + badgeGap + badgeGlyphW / 2;
          const textCenterShift =
            badgeMode === "top" ? 0 : badgeSide === "left" ? badgeBlockW / 2 : -badgeBlockW / 2;
          const badgeTopY = badgeMode === "top" ? -rectH / 2 + paddingY + badgeLineH / 2 : 0;

          layout = {
            font,
            fontSize,
            letterSpacing,
            textLines,
            lineHeightPx,
            rectW,
            rectH,
            radiusVal,
            badgeGlyph,
            badgeColor,
            rtl: isRtl,
            badgeMode,
            badgeCenterX,
            badgeTopY,
            badgeRowH,
            textCenterShift,
          };
          captionLayoutCache.set(layoutKey, layout);
        }

        const {
          fontSize,
          textLines,
          lineHeightPx,
          rectW,
          rectH,
          radiusVal,
          badgeGlyph,
          badgeColor,
          badgeMode,
          badgeCenterX,
          badgeTopY,
          badgeRowH,
          textCenterShift,
        } = layout;

        const drawCaptionContent = (targetCtx: CanvasRenderingContext2D, offsetX: number, offsetY: number) => {
          targetCtx.font = `bold ${fontSize}px ${font}, sans-serif`;
          targetCtx.textBaseline = "middle";
          targetCtx.textAlign = "center";
          targetCtx.direction = isRtl ? "rtl" : "ltr";
          if ("letterSpacing" in targetCtx && letterSpacing) {
            try {
              (targetCtx as any).letterSpacing = `${letterSpacing * scaleFactor}px`;
            } catch {}
          }

          // Background box
          if (bg && bg !== "transparent" && bg !== "rgba(0,0,0,0)") {
            targetCtx.fillStyle = bg;
            targetCtx.beginPath();
            if (targetCtx.roundRect) {
              targetCtx.roundRect(offsetX - rectW / 2, offsetY - rectH / 2, rectW, rectH, radiusVal);
            } else {
              targetCtx.rect(offsetX - rectW / 2, offsetY - rectH / 2, rectW, rectH);
            }
            targetCtx.fill();
          }

          // Text stroke & shadow for crisp visibility matching live preview
          targetCtx.shadowColor = shadowColor;
          targetCtx.shadowBlur = shadowBlur * scaleFactor;
          targetCtx.shadowOffsetX = shadowOffsetX * scaleFactor;
          targetCtx.shadowOffsetY = shadowOffsetY * scaleFactor;
          targetCtx.fillStyle = color;

          if (strokeWidth > 0) {
            targetCtx.strokeStyle = strokeColor;
            targetCtx.lineWidth = strokeWidth * scaleFactor;
          }

          const startY =
            offsetY + badgeRowH / 2 - ((textLines.length - 1) * lineHeightPx) / 2;
          const textOffsetX = offsetX + textCenterShift;

          if (badgeGlyph) {
            targetCtx.save();
            targetCtx.font = `bold ${fontSize * 0.9}px ${font}, sans-serif`;
            targetCtx.fillStyle = badgeColor;
            if (badgeMode === "top") {
              targetCtx.fillText(badgeGlyph, offsetX, offsetY + badgeTopY);
            } else {
              targetCtx.fillText(badgeGlyph, offsetX + badgeCenterX, startY);
            }
            targetCtx.restore();
          }

          const formattedLines = textLines.map((line) => applyCaptionTextTransform(line, textTransform));
          const wordsByLine = formattedLines.map((line) => line.split(/\s+/).filter(Boolean));
          const allWords = wordsByLine.flat();
          const totalWords = allWords.length;
          let wordCursor = 0;

          formattedLines.forEach((formattedLine, idx) => {
            const currentLineY = startY + idx * lineHeightPx;

            if (wordAnimation?.enabled) {
              // Word-level rendering matching CaptionOverlay (RTL order, real word
              // timestamps and smart keyword size/color).
              const words = wordsByLine[idx];
              const spaceW = targetCtx.measureText(" ").width;
              const wordStates = words.map((word, wIdx) =>
                computeWordState(
                  wordCursor + wIdx,
                  Math.max(1, totalWords),
                  capLocalTime,
                  capDuration,
                  wordAnimation,
                  word,
                  allWords,
                  wordTimings
                )
              );
              const baseFont = targetCtx.font;
              const wordWidths = words.map((word, wIdx) => {
                const scaledFont = fontSize * (wordStates[wIdx].fontScale ?? 1);
                targetCtx.font = `bold ${scaledFont}px ${font}, sans-serif`;
                return targetCtx.measureText(word).width;
              });
              targetCtx.font = baseFont;
              const totalLineW =
                wordWidths.reduce((sum, w) => sum + w, 0) + Math.max(0, words.length - 1) * spaceW;
              let curX = isRtl ? textOffsetX + totalLineW / 2 : textOffsetX - totalLineW / 2;

              words.forEach((word, wIdx) => {
                const wState = wordStates[wIdx];
                const wW = wordWidths[wIdx];
                const wordCenterX = isRtl ? curX - wW / 2 : curX + wW / 2;

                if (wState.isVisible) {
                  const wordFontPx = fontSize * (wState.fontScale ?? 1);
                  targetCtx.save();
                  targetCtx.font = `bold ${wordFontPx}px ${font}, sans-serif`;
                  targetCtx.translate(wordCenterX, currentLineY + (wState.translateY || 0) * scaleFactor);
                  targetCtx.scale(wState.scale, wState.scale);
                  targetCtx.globalAlpha = (targetCtx.globalAlpha || 1) * wState.opacity;

                  if (wState.highlightBg) {
                    targetCtx.fillStyle = wState.highlightBg;
                    const bgPad = 4 * scaleFactor;
                    targetCtx.beginPath();
                    if (targetCtx.roundRect) {
                      targetCtx.roundRect(
                        -wW / 2 - bgPad,
                        -wordFontPx / 2 - bgPad * 0.4,
                        wW + bgPad * 2,
                        wordFontPx + bgPad * 0.8,
                        bgPad * 1.4
                      );
                    } else {
                      targetCtx.rect(
                        -wW / 2 - bgPad,
                        -wordFontPx / 2 - bgPad * 0.4,
                        wW + bgPad * 2,
                        wordFontPx + bgPad * 0.8
                      );
                    }
                    targetCtx.fill();
                  }

                  targetCtx.fillStyle = wState.highlightColor || color;
                  targetCtx.shadowColor = shadowColor;
                  targetCtx.shadowBlur = shadowBlur * scaleFactor;
                  targetCtx.shadowOffsetX = shadowOffsetX * scaleFactor;
                  targetCtx.shadowOffsetY = shadowOffsetY * scaleFactor;
                  if (strokeWidth > 0) {
                    targetCtx.strokeStyle = strokeColor;
                    targetCtx.lineWidth = strokeWidth * scaleFactor;
                    targetCtx.strokeText(word, 0, 0);
                  }
                  targetCtx.fillText(word, 0, 0);
                  targetCtx.restore();
                }
                curX += (isRtl ? -1 : 1) * (wW + spaceW);
              });
              wordCursor += words.length;
            } else if (characterAnimation?.enabled) {
              // Character-level reveal
              const charResult = computeCharacterReveal(formattedLine, capLocalTime, capDuration, characterAnimation);
              if (strokeWidth > 0) {
                targetCtx.strokeText(charResult.visibleText, textOffsetX, currentLineY);
              }
              targetCtx.fillText(charResult.visibleText, textOffsetX, currentLineY);
            } else {
              if (strokeWidth > 0) {
                targetCtx.strokeText(formattedLine, textOffsetX, currentLineY);
              }
              targetCtx.fillText(formattedLine, textOffsetX, currentLineY);
            }
          });
        };

        const cx = (xPercent / 100) * exportWidth;
        const cy = (yPercent / 100) * exportHeight;

        ctx.save();
        ctx.translate(cx, cy);
        // Shared entrance animation (same numeric keyframe tracks as the DOM preview)
        applyCaptionAnimationToCanvas(ctx, animState, scaleFactor, rectH);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.scale((flipH ? -1 : 1) * scale, (flipV ? -1 : 1) * scale);
        ctx.globalAlpha = opacity * animState.opacity;
        const animFilter = captionAnimationFilterCss(animState, scaleFactor);
        if (animFilter && "filter" in ctx) {
          try {
            (ctx as any).filter = animFilter;
          } catch {}
        }
        if (animState.clipInset) {
          const top = (animState.clipInset.top / 100) * rectH;
          const bottom = (animState.clipInset.bottom / 100) * rectH;
          const left = (animState.clipInset.left / 100) * rectW;
          const right = (animState.clipInset.right / 100) * rectW;
          ctx.beginPath();
          ctx.rect(-rectW / 2 + left, -rectH / 2 + top, Math.max(0, rectW - left - right), Math.max(0, rectH - top - bottom));
          ctx.clip();
        }

        if (hasMask(activeCap)) {
          const effCapMask = getEffectiveMask(activeCap);
          const capFeatherPx = (effCapMask?.maskFeather ?? 0) * scaleFactor;
          ctx.save();
          ctx.translate(-rectW / 2, -rectH / 2);
          applyMaskToContext(
            ctx,
            activeCap,
            capLocalTime,
            rectW,
            rectH,
            capFeatherPx,
            activeCap.keyframes,
            (mctx) => {
              drawCaptionContent(mctx, rectW / 2, rectH / 2);
            }
          );
          ctx.restore();
        } else {
          drawCaptionContent(ctx, 0, 0);
        }

        ctx.restore();
      }
    };

    // 6. Execute Multi-Tiered Export Pipeline
    let finalBlob: Blob | null = null;

    // Diagnostic logging
    if (import.meta.env.DEV) console.log("[EXPORT PIPELINE START]", {
      duration: totalDuration,
      fps: fpsVal,
      totalFrames,
      resolution: `${exportWidth}x${exportHeight}`,
      audioSources: hasAudioSources,
      hasRenderedAudio: renderedAudioBuffer !== null,
      platform: Capacitor.getPlatform(),
    });

    // Tier 1: Hardware-Accelerated WebCodecs + MP4 Muxer (Primary)
    let webcodecsSupported = false;
    try {
      webcodecsSupported = await isWebCodecsSupported(
        exportWidth,
        exportHeight,
        fpsVal,
        chosenQuality.bitrate,
        hasAudioSources
      );
    } catch (e) {
      console.warn("WebCodecs support check notice:", e);
    }

    if (webcodecsSupported) {
      try {
        if (import.meta.env.DEV) console.log("[EXPORT ENGINE]: Initializing WebCodecs Hardware Muxer Engine...");
        toast.info(
          isRTL()
            ? "جاري معالجة الفيديو بأعلى جودة..."
            : "Exporting video in high quality..."
        );

        finalBlob = await exportWithWebCodecs({
          canvas,
          exportWidth,
          exportHeight,
          fps: fpsVal,
          bitrate: chosenQuality.bitrate,
          totalDuration,
          renderedAudioBuffer,
          twoPass: twoPass && chosenQuality.value >= 1440,
          keepOpfsFileName: (exportedBlobRef.current as any)?.opfsTempFileName,
          onProgress: (p) => setProgress(p),
          isAborted: () => abortControllerRef.current,
          renderFrameAtTime: drawFrameAtTime,
        });

        if (import.meta.env.DEV) console.log("[EXPORT ENGINE]: WebCodecs export succeeded!");
      } catch (wcErr) {
        console.warn("[EXPORT ENGINE]: WebCodecs export failed, falling back to secondary engines:", wcErr);
        finalBlob = null;
      }
    }

    // Tier 2: FFmpeg WASM Batch Engine (Secondary - lazily initialized only when Tier 1 did not produce finalBlob)
    if (!finalBlob && !frameFailure && !abortControllerRef.current) {
      const ffmpeg = await ensureFfmpeg();
      if (ffmpeg && !abortControllerRef.current) {
        try {
          if (import.meta.env.DEV) console.log("[EXPORT ENGINE]: Initializing FFmpeg WASM Batch Engine...");
          toast.info(
            isRTL()
              ? "جاري معالجة إطارات الفيديو..."
              : "Processing video frames..."
          );

          if (hasAudioSources && renderedAudioBuffer) {
            const wavBytes = bufferToWav(renderedAudioBuffer);
            await ffmpeg.writeFile("audio.wav", new Uint8Array(wavBytes));
            writtenFilesRef.current.add("audio.wav");
          }

          // Encode + write each JPEG asynchronously while the next frame is
          // already being rendered. Previously every frame waited for the
          // canvas encode and the WASM filesystem write, which serialised the
          // whole fallback export. Two pending writes keep memory bounded
          // while hiding the copy cost on mobile.
          const MAX_PENDING_FRAME_WRITES = 2;
          const pendingFrameWrites: Array<Promise<void>> = [];
          const queueFrameWrite = (frameName: string, blobPromise: Promise<Blob | null>) => {
            const write = blobPromise.then(async (blob) => {
              if (!blob) return;
              const arrayBuffer = await blob.arrayBuffer();
              await ffmpeg.writeFile(frameName, new Uint8Array(arrayBuffer));
              writtenFilesRef.current.add(frameName);
            });
            // Suppress transient unhandled rejections until this promise is
            // awaited below; the awaited copy still throws the real error.
            write.catch(() => {});
            pendingFrameWrites.push(write);
          };

          for (let i = 0; i < totalFrames; i++) {
            if (abortControllerRef.current) {
              await Promise.allSettled(pendingFrameWrites);
              cleanupRef.current?.();
              setExporting(false);
              setProgress(0);
              setEstimatedTimeLeft(null);
              return;
            }

            const elapsed = i * frameDuration;
            const currentProgress = 0.25 + 0.55 * (i / totalFrames);
            setProgress(currentProgress);

            const now = Date.now();
            const elapsedMs = now - exportStartTime;
            if (i > 3 && elapsedMs > 500) {
              const msPerFrame = elapsedMs / (i + 1);
              const remainingFrames = totalFrames - (i + 1);
              const totalSecsLeft = (remainingFrames * msPerFrame) / 1000 / 0.85;
              setEstimatedTimeLeft(formatTimeRemaining(totalSecsLeft));
            }

            await drawFrameAtTime(elapsed);

            const frameName = `frame_${String(i + 1).padStart(4, "0")}.jpg`;
            queueFrameWrite(
              frameName,
              new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.92))
            );
            while (pendingFrameWrites.length > MAX_PENDING_FRAME_WRITES) {
              await pendingFrameWrites.shift();
            }
          }
          await Promise.all(pendingFrameWrites);

          setProgress(0.85);
          const crf = quality === 0 ? "18" : quality === 1 ? "18" : quality === 2 ? "21" : "23";
          const hasAudioFile = hasAudioSources && writtenFilesRef.current.has("audio.wav");
          const isTwoPassActive = twoPass && chosenQuality.value >= 1440;

          if (isTwoPassActive) {
            toast.info(isRTL() ? "المرحلة 1/2: تحليل معدل البت والحركة..." : "Pass 1/2: Motion & bitrate analysis...");
            const pass1Args = [
              "-framerate", String(fpsVal),
              "-f", "image2",
              "-i", "frame_%04d.jpg",
              "-c:v", "libx264",
              "-preset", "veryfast",
              "-threads", "1",
              "-profile:v", "high",
              "-level", "4.0",
              "-pix_fmt", "yuv420p",
              "-b:v", `${Math.round(chosenQuality.bitrate)}`,
              "-pass", "1",
              "-passlogfile", "ffmpeg2pass",
              "-an",
              "-f", "null",
              "-"
            ];
            await ffmpeg.exec(pass1Args);
            writtenFilesRef.current.add("ffmpeg2pass-0.log");
            writtenFilesRef.current.add("ffmpeg2pass-0.log.mbtree");

            toast.info(isRTL() ? "المرحلة 2/2: التشفير النهائي فائق الجودة..." : "Pass 2/2: High quality final encoding...");
            const pass2Args = [
              "-framerate", String(fpsVal),
              "-f", "image2",
              "-i", "frame_%04d.jpg"
            ];
            if (hasAudioFile) {
              pass2Args.push("-i", "audio.wav");
            }
            pass2Args.push(
              "-c:v", "libx264",
              "-preset", "veryfast",
              "-threads", "1",
              "-profile:v", "high",
              "-level", "4.0",
              "-pix_fmt", "yuv420p",
              "-b:v", `${Math.round(chosenQuality.bitrate)}`,
              "-pass", "2",
              "-passlogfile", "ffmpeg2pass",
              "-movflags", "+faststart"
            );
            if (hasAudioFile) {
              pass2Args.push("-c:a", "aac", "-b:a", "192k", "-shortest");
            }
            pass2Args.push("output.mp4");

            ffmpeg.on("progress", ({ progress: ffProg }: { progress: number }) => {
              setProgress(0.85 + 0.12 * ffProg);
            });

            await ffmpeg.exec(pass2Args);
            writtenFilesRef.current.add("output.mp4");
          } else {
            const ffmpegArgs = [
              "-framerate", String(fpsVal),
              "-f", "image2",
              "-i", "frame_%04d.jpg"
            ];

            if (hasAudioFile) {
              ffmpegArgs.push("-i", "audio.wav");
            }

            ffmpegArgs.push(
              "-c:v", "libx264",
              // The fallback engine runs on single-threaded WASM; superfast
              // encodes noticeably quicker than veryfast without a visible
              // quality drop at the same CRF.
              "-preset", "superfast",
              "-threads", "1",
              "-profile:v", "high",
              "-level", "4.0",
              "-pix_fmt", "yuv420p",
              "-crf", crf,
              "-movflags", "+faststart"
            );

            if (hasAudioFile) {
              ffmpegArgs.push("-c:a", "aac", "-b:a", "192k", "-shortest");
            }

            ffmpegArgs.push("output.mp4");

            ffmpeg.on("progress", ({ progress: ffProg }: { progress: number }) => {
              setProgress(0.85 + 0.12 * ffProg);
            });

            await ffmpeg.exec(ffmpegArgs);
            writtenFilesRef.current.add("output.mp4");
          }

          if (!abortControllerRef.current) {
            const finalVideoData = await ffmpeg.readFile("output.mp4");
            finalBlob = new Blob([finalVideoData], { type: "video/mp4" });
          }

          // Immediately delete intermediate frame_XXXX.jpg, audio.wav, and output.mp4 from WASM memory
          if (writtenFilesRef.current.size > 0) {
            const filesToDelete = Array.from(writtenFilesRef.current);
            writtenFilesRef.current.clear();
            await Promise.all(filesToDelete.map((f) => ffmpeg.deleteFile(f).catch(() => {})));
          }
        } catch (ffErr) {
          console.warn("[EXPORT ENGINE]: FFmpeg WASM export notice:", ffErr);
          finalBlob = null;
        }
      }
    }

    // Tier 3: Frame-Paced Canvas MediaRecorder Engine (Compatible Tertiary)
    if (!finalBlob && !frameFailure && !abortControllerRef.current) {
      if (import.meta.env.DEV) console.log("[EXPORT ENGINE]: Initializing Frame-Paced MediaRecorder Engine...");
      toast.info(
        isRTL()
          ? "جاري استكمال إنشاء ملف الفيديو..."
          : "Finalizing video creation..."
      );

      finalBlob = await recordCanvasWithMediaRecorder(
        canvas,
        totalDuration,
        fpsVal,
        renderedAudioBuffer,
        chosenQuality.bitrate,
        (p) => setProgress(p),
        () => abortControllerRef.current,
        drawFrameAtTime
      );
    }

    if (frameFailure) throw frameFailure;

    // Free preloaded video/image elements and raw PCM audio buffer immediately after encoding completes
    renderedAudioBuffer = null;
    cleanupRef.current?.();

    if (!finalBlob) {
      throw new Error(
        isRTL()
          ? "فشل إنشاء ملف الفيديو!"
          : "Failed to generate video file!"
      );
    }

    // Post-Export Validation
    setProgress(0.97);
    toast.info(isRTL() ? "جاري إنهاء وتجهيز الملف..." : "Preparing final video file...");

    const skipAudioDecode = totalDuration > 120 || finalBlob.size > 80 * 1024 * 1024;
    const validation = await validateExportedVideo(finalBlob, {
      expectedMinDurationSec: totalDuration,
      expectedHasAudio: hasAudioSources,
      skipAudioDecode,
    });
    if (!validation.valid) {
      throw new Error(
        (isRTL() ? "خطأ في التحقق من صحة ملف التصدير: " : "Media validation failed: ") +
          (validation.error || "Corrupted video output")
      );
    }

    if (import.meta.env.DEV) console.log("[EXPORT SUCCESSFUL AND VALIDATED]", {
      sizeMB: validation.sizeMB?.toFixed(2),
      duration: validation.duration,
      resolution: `${validation.width}x${validation.height}`,
      containerType: validation.containerType,
      audioReport: validation.audioReport
        ? {
            channels: validation.audioReport.channels,
            sampleRate: validation.audioReport.sampleRate,
            duration: validation.audioReport.duration.toFixed(2) + "s",
            peakDbfs: validation.audioReport.peakDbfs.toFixed(1) + " dBFS",
            rmsDbfs: validation.audioReport.rmsDbfs.toFixed(1) + " dBFS",
            clippingPercentage: validation.audioReport.clippingPercentage.toFixed(2) + "%",
          }
        : "No audio track expected",
    });

      // Sanity check: Ensure generated video is valid and not empty
      if (!finalBlob || finalBlob.size < 100) {
        const fileSize = finalBlob?.size || 0;
        throw new Error(
          isRTL()
            ? `ملف الفيديو المصدّر غير صالح أو بحجم صغير جداً (${fileSize} بايت)!`
            : `Exported video file size is invalid or suspiciously small (${fileSize} bytes)!`
        );
      }

      exportedBlobRef.current = finalBlob;
      void cleanupStaleExports((finalBlob as any)?.opfsTempFileName);
      const finalVideoUrl = URL.createObjectURL(finalBlob);

      setExportedVideoUrl(finalVideoUrl);
      setProgress(1.0);
      setEstimatedTimeLeft(null);

      // Web browsers get a normal download. On Android the file is streamed
      // into MediaStore by the native bridge below, so no blob:// download is
      // triggered (that would force a whole-file Base64 conversion).
      const fileExt = finalBlob.type.includes("webm") ? "webm" : "mp4";
      if (!Capacitor.isNativePlatform()) {
        const a = document.createElement("a");
        a.href = finalVideoUrl;
        a.download = `${projectName.trim().replace(/\s+/g, "_") || "vireon_video"}.${fileExt}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }

      toast.success(t("toast.exportSuccess"));
      setExporting(false);

      // Stream the finished video into the Android gallery.
      if (Capacitor.isNativePlatform()) {
        (async () => {
          try {
            const saveRes = await saveVideoToGallery(
              finalBlob,
              `${projectName.trim().replace(/\s+/g, "_") || "vireon_video"}.${fileExt}`,
              () => abortControllerRef.current
            );
            if (saveRes?.path) {
              setSavedNativePath(saveRes.path);
            }
            if (saveRes?.warning) {
              toast.warning(saveRes.warning);
            }
            if (saveRes?.success) {
              toast.success(isRTL() ? "تم حفظ الفيديو بنجاح في المعرض!" : "Video saved successfully to the gallery!");
            }
          } catch (err: any) {
            console.error("Error writing native file:", err);
            toast.error((isRTL() ? "فشل حفظ الملف في المعرض: " : "Failed to save file to gallery: ") + (err?.message || String(err)));
          } finally {
            void cleanupStaleExports((exportedBlobRef.current as any)?.opfsTempFileName);
          }
        })();
      } else {
        if (import.meta.env.DEV) console.log("Non-native platform, video ready for sharing via user action");
      }
    } catch (err: any) {
      console.error("FFmpeg execution or file reading failed:", err);
      if (!abortControllerRef.current) {
        toast.error(
          err?.message ||
          (isRTL() ? "فشل تشفير وتصدير الفيديو النهائي!" : "Failed to encode and export final video!")
        );
      }
      setExporting(false);
      setProgress(0);
      setEstimatedTimeLeft(null);
    } finally {
      cleanupRef.current?.();
      // Clean up virtual filesystem files to avoid memory leaks
      if (ffmpegRef.current && writtenFilesRef.current.size > 0) {
        try {
          const deletePromises = Array.from(writtenFilesRef.current).map(fileName => 
            ffmpegRef.current.deleteFile(fileName).catch(() => {})
          );
          await Promise.all(deletePromises);
          writtenFilesRef.current.clear();
        } catch (fErr) {
          console.warn("Virtual file cleanup warning:", fErr);
        }
      }
    }
  };

  const handleDownload = () => {
    if (!exportedVideoUrl) return;

    // Android: stream the finished blob into MediaStore instead of using an
    // anchor download (blob:// downloads do not reach the gallery).
    if (Capacitor.isNativePlatform() && exportedBlobRef.current) {
      const fileExt = exportedBlobRef.current.type.includes("webm") ? "webm" : "mp4";
      const fileName = `${projectName.trim().replace(/\s+/g, "_") || "vireon_video"}.${fileExt}`;
      void saveVideoToGallery(exportedBlobRef.current, fileName, () => abortControllerRef.current)
        .then((res) => {
          if (res?.path) setSavedNativePath(res.path);
          if (res?.success) {
            toast.success(isRTL() ? "تم الحفظ في المعرض!" : "Saved to the gallery!");
          } else if (res?.warning) {
            toast.info(res.warning);
          }
        })
        .catch((err: any) => {
          toast.error((isRTL() ? "فشل الحفظ في المعرض: " : "Gallery save failed: ") + (err?.message || String(err)));
        });
      return;
    }

    try {
      const a = document.createElement("a");
        a.href = exportedVideoUrl;
        a.download = `${projectName.trim().replace(/\s+/g, "_") || "vireon_video"}.mp4`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        toast.success(
          isRTL()
            ? "بدء التنزيل التلقائي... في حال عدم الاكتمال، استخدم مشغل الفيديو أدناه."
            : "Starting auto download... If it fails, please use the video player below."
        );
      } catch (err) {
        console.warn("Manual anchor download failed:", err);
        toast.error(
          isRTL()
            ? "فشل التنزيل التلقائي. يرجى الضغط مطولاً على الفيديو بالأسفل لحفظه."
            : "Auto download failed. Please long-press the video below to save it."
        );
      } finally {
        void cleanupStaleExports((exportedBlobRef.current as any)?.opfsTempFileName);
      }
  };

  const shareTo = async (platform?: (typeof SOCIALS)[number]) => {
    try {
      if (!exportedBlobRef.current && !exportedVideoUrl) {
        toast.info(isRTL() ? "يرجى تصدير الفيديو أولاً لتتمكن من مشاركته!" : "Please export the video first before sharing!");
        return;
      }

      const titleText = projectName || "Vireon Video";
      const shareText = isRTL() ? "فيديو عالي الدقة مُنشأ عبر Vireon Studio" : "Check out my video created with Vireon Studio";

      // 1. Native Mobile Platform sharing using native saved file URI
      if (Capacitor.isNativePlatform()) {
        let targetUri = savedNativePath;
        if (!targetUri && exportedBlobRef.current) {
          const fileExt = exportedBlobRef.current.type.includes("webm") ? "webm" : "mp4";
          const fileName = `vireon_${Date.now()}.${fileExt}`;
          const saveRes = await saveVideoToGallery(
            exportedBlobRef.current,
            fileName,
            () => abortControllerRef.current
          );
          if (saveRes?.path) {
            targetUri = saveRes.path;
            setSavedNativePath(targetUri);
          }
        }

        if (targetUri) {
          await Share.share({
            title: titleText,
            text: shareText,
            files: [targetUri],
            dialogTitle: isRTL() ? "مشاركة الفيديو" : "Share Video",
          });
          toast.success(isRTL() ? "تم فتح نافذة المشاركة النظامية!" : "Opened system share sheet!");
          return;
        }
      }

      // 2. Web Browser sharing using File object (supported in Chrome/Safari/Firefox mobile)
      if (exportedBlobRef.current && typeof navigator !== "undefined" && navigator.canShare) {
        const fileExt = exportedBlobRef.current.type.includes("webm") ? "webm" : "mp4";
        const fileName = `${projectName.trim().replace(/\s+/g, "_") || "vireon_video"}.${fileExt}`;
        const file = new File([exportedBlobRef.current], fileName, { type: exportedBlobRef.current.type || "video/mp4" });

        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: titleText,
            text: shareText,
          });
          toast.success(isRTL() ? "تم فتح نافذة المشاركة بنجاح!" : "Shared successfully!");
          return;
        }
      }

      // 3. Fallback Capacitor Share API / URL share or social platform redirect
      if (platform?.url && !Capacitor.isNativePlatform()) {
        try {
          window.open(platform.url, "_blank");
          return;
        } catch {}
      }

      await Share.share({
        title: titleText,
        text: shareText,
        url: exportedVideoUrl || window.location.href,
        dialogTitle: isRTL() ? "مشاركة الفيديو" : "Share Video",
      });
    } catch (err: any) {
      if (
        err?.name === "AbortError" ||
        err?.message?.includes("canceled") ||
        err?.message?.includes("Canceled") ||
        err?.message?.includes("dismissed") ||
        err?.message?.includes("Dismissed") ||
        err?.message?.includes("User cancelled")
      ) {
        return; // Quietly ignore user cancellation of share sheet
      }
      console.warn("[ExportDialog] Share sheet error:", err);
      toast.error((isRTL() ? "تعذر فتح المشاركة: " : "Share sheet error: ") + (err?.message || String(err)));
    } finally {
      void cleanupStaleExports((exportedBlobRef.current as any)?.opfsTempFileName);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] bg-background flex flex-col animate-fade-in" dir={isRTL() ? "rtl" : "ltr"}>
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-4 border-b border-border/80 bg-card flex-shrink-0">
        <span className="text-sm font-bold text-foreground flex items-center gap-2">
          <Download className="w-5 h-5 text-primary" /> {t("export.title")}
        </span>
        <button 
          onClick={handleCloseDialog} 
          className={`w-9 h-9 rounded-xl flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
            exporting 
              ? "bg-destructive/15 text-destructive hover:bg-destructive/25 border border-destructive/30" 
              : "bg-secondary text-foreground hover:bg-secondary/80"
          }`}
          title={exporting ? (isRTL() ? "إلغاء التصدير" : "Cancel Export") : (isRTL() ? "إغلاق" : "Close")}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="min-h-full flex flex-col items-center justify-start p-4 sm:p-6 gap-5 w-full max-w-xl mx-auto">
          
          {/* Mode Switcher Tabs */}
          <div className="flex items-center gap-1.5 p-1.5 bg-card border border-border/80 rounded-2xl w-full shadow-sm">
            <button
              type="button"
              onClick={() => setActiveMode("export")}
              className={`flex-1 py-3 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                activeMode === "export"
                  ? "gradient-primary text-primary-foreground shadow-md"
                  : "bg-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isRTL() ? "تصدير فيديو MP4" : "Export Video MP4"}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveMode("publish")}
              className={`flex-1 py-3 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 ${
                activeMode === "publish"
                  ? "gradient-primary text-primary-foreground shadow-md"
                  : "bg-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              <span>{isRTL() ? "حفظ كقالب" : "Save as Template"}</span>
            </button>
          </div>

          {activeMode === "publish" ? (
            <div className="w-full">
              <PublishTemplateDialog
                open={true}
                onClose={handleCloseDialog}
                previewRef={previewRef}
                videoRef={videoRef}
                activeRatio={activeRatio}
                embedded={true}
              />
            </div>
          ) : (
            <>
              {/* Cover Preview Aspect Box */}
              <div 
                ref={boxRef}
                className="relative w-full max-w-[270px] max-h-[42vh] rounded-2xl overflow-hidden bg-black/95 border border-border flex items-center justify-center shadow-2xl transition-all"
                style={{ aspectRatio: `${effectiveRatioObj.w} / ${effectiveRatioObj.h}` }}
              >
                {displayCover ? (
                  <img src={displayCover} alt="cover" className="w-full h-full object-cover" />
                ) : (
                  <div className="flex flex-col items-center gap-2 text-muted-foreground p-4">
                    <Film className="w-8 h-8 opacity-40 animate-pulse" />
                    <span className="text-xs">{t("export.noCover")}</span>
                  </div>
                )}
                {(exporting || (exportedVideoUrl && progress >= 1)) && (
                  <svg 
                    className="absolute inset-0 w-full h-full pointer-events-none z-30 overflow-visible" 
                    viewBox={`0 0 ${boxDimensions.w} ${boxDimensions.h}`}
                  >
                    <defs>
                      <linearGradient id="exportProgressGlow" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#60a5fa" />
                        <stop offset="50%" stopColor="#3b82f6" />
                        <stop offset="100%" stopColor="#a855f7" />
                      </linearGradient>
                      <filter id="exportGlowFilter" x="-20%" y="-20%" width="140%" height="140%">
                        <feGaussianBlur stdDeviation="2" result="blur" />
                        <feMerge>
                          <feMergeNode in="blur" />
                          <feMergeNode in="SourceGraphic" />
                        </feMerge>
                      </filter>
                    </defs>

                    {/* Dark track border background */}
                    <rect
                      x="2" 
                      y="2" 
                      width={Math.max(0, boxDimensions.w - 4)} 
                      height={Math.max(0, boxDimensions.h - 4)} 
                      rx="16" 
                      ry="16"
                      fill="none"
                      stroke="rgba(59, 130, 246, 0.25)"
                      strokeWidth="3"
                    />

                    {/* Active progress perimeter stroke travelling around the box with accurate corners */}
                    <rect
                      x="2" 
                      y="2" 
                      width={Math.max(0, boxDimensions.w - 4)} 
                      height={Math.max(0, boxDimensions.h - 4)} 
                      rx="16" 
                      ry="16"
                      fill="none"
                      stroke="url(#exportProgressGlow)"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                      pathLength={1000}
                      strokeDasharray={1000}
                      strokeDashoffset={dashOffset}
                      filter="url(#exportGlowFilter)"
                      style={{
                        transition: "stroke-dashoffset 200ms ease-out",
                        filter: "drop-shadow(0 0 8px rgba(59,130,246,0.9))",
                      }}
                    />
                  </svg>
                )}

                {/* Centered Real Export Progress Overlay */}
                {exporting && (
                  <div className="absolute inset-0 bg-black/80 backdrop-blur-md flex flex-col items-center justify-center p-4 text-center z-20 space-y-3 animate-in fade-in duration-200">
                    <div className="relative flex items-center justify-center">
                      <div className="text-4xl sm:text-5xl font-black font-mono text-white tracking-tight drop-shadow-[0_0_20px_rgba(59,130,246,0.9)]">
                        {Math.round(progress * 100)} <span className="text-2xl text-primary font-bold">%</span>
                      </div>
                    </div>

                    <p className="text-xs font-semibold text-white/90 animate-pulse px-2 max-w-[220px]">
                      {getRenderStepMessage(progress)}
                    </p>

                    {estimatedTimeLeft && (
                      <p className="text-[11px] font-medium text-primary-foreground/90 bg-primary/20 px-3 py-1 rounded-full border border-primary/40 shadow-sm">
                        ⏱ {estimatedTimeLeft}
                      </p>
                    )}
                  </div>
                )}
              </div>

          {!exportedVideoUrl && !exporting && (
            <div className="w-full max-w-sm space-y-5 animate-in fade-in duration-200">
              <div className="bg-card border border-border/80 p-4 rounded-2xl space-y-4">
                <div className="space-y-2">
                  <p className="text-[11px] font-bold text-muted-foreground flex items-center gap-1">
                    <Sliders className="w-3.5 h-3.5 text-primary" /> {t("export.quality")}
                  </p>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                    {QUALITY_OPTIONS.map((q, idx) => (
                      <button 
                        key={q.value} 
                        onClick={() => setQuality(idx)}
                        className={`py-2 px-1 rounded-xl text-xs font-bold border transition-all text-center ${quality === idx ? "border-primary bg-primary/10 text-primary shadow-sm" : "border-border/60 bg-secondary/30 text-foreground"}`}
                      >
                        {t(q.labelKey)}
                      </button>
                    ))}
                  </div>

                  {/* Two-Pass Maximum Quality Toggle (for 2K/4K exports) */}
                  {QUALITY_OPTIONS[quality]?.value >= 1440 && (
                    <div className="mt-3 p-3 rounded-xl bg-primary/5 border border-primary/20 flex items-center justify-between gap-3 animate-in fade-in slide-in-from-top-1 duration-200">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                          <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                          <span>{isRTL() ? "تشفير فائق الدقة (Two-Pass)" : "Maximum Quality (Two-Pass)"}</span>
                        </div>
                        <p className="text-[10px] text-muted-foreground leading-tight">
                          {isRTL() ? "يحسن توزيع البتات ونقاء المشاهد المعقدة" : "Optimizes bitrate allocation for 2K/4K"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTwoPass(!twoPass)}
                        className={`w-11 h-6 rounded-full transition-colors relative flex items-center px-0.5 flex-shrink-0 ${twoPass ? "bg-primary" : "bg-muted"}`}
                      >
                        <div className={`w-5 h-5 rounded-full bg-white shadow-md transition-transform duration-200 ${twoPass ? "translate-x-5" : "translate-x-0"}`} />
                      </button>
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <p className="text-[11px] font-bold text-muted-foreground flex items-center gap-1">
                    <Film className="w-3.5 h-3.5 text-primary" /> {t("export.fps")}
                  </p>
                  <div className="flex gap-2">
                    {FPS_OPTIONS.map((f, i) => (
                      <button key={f} onClick={() => setFps(i)}
                        className={`flex-1 py-2.5 rounded-xl text-xs font-bold border transition-all ${fps === i ? "border-primary bg-primary/10 text-primary" : "border-border/60 bg-secondary/30 text-foreground"}`}>
                        {t("export.fpsOpt", { f })}
                      </button>
                    ))}
                  </div>
                </div>

                {hasTransparentClip && (
                  <div className="space-y-2 p-3 rounded-2xl bg-secondary/40 border border-primary/20">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-bold text-foreground flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-primary" />
                        {isRTL() ? "خلفية الفيديو المفرّغ (Alpha Backdrop)" : "Transparent Clip Background"}
                      </p>
                      <span className="text-[10px] font-semibold text-primary px-1.5 py-0.5 rounded-md bg-primary/10">
                        {isRTL() ? "مكتشف" : "AI Detected"}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setExportBgMode("green")}
                        className={`py-2 px-1 rounded-xl text-xs font-bold border transition-all text-center flex items-center justify-center gap-1.5 ${
                          exportBgMode === "green"
                            ? "border-emerald-500 bg-emerald-500/20 text-emerald-400 shadow-sm"
                            : "border-border/60 bg-secondary/30 text-foreground"
                        }`}
                      >
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block"></span>
                        <span>{isRTL() ? "كروما خضراء" : "Green Screen"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setExportBgMode("black")}
                        className={`py-2 px-1 rounded-xl text-xs font-bold border transition-all text-center flex items-center justify-center gap-1.5 ${
                          exportBgMode === "black"
                            ? "border-primary bg-primary/20 text-primary shadow-sm"
                            : "border-border/60 bg-secondary/30 text-foreground"
                        }`}
                      >
                        <span className="w-2.5 h-2.5 rounded-full bg-black border border-white/40 inline-block"></span>
                        <span>{isRTL() ? "أسود" : "Black"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setExportBgMode("white")}
                        className={`py-2 px-1 rounded-xl text-xs font-bold border transition-all text-center flex items-center justify-center gap-1.5 ${
                          exportBgMode === "white"
                            ? "border-primary bg-primary/20 text-primary shadow-sm"
                            : "border-border/60 bg-secondary/30 text-foreground"
                        }`}
                      >
                        <span className="w-2.5 h-2.5 rounded-full bg-white inline-block"></span>
                        <span>{isRTL() ? "أبيض" : "White"}</span>
                      </button>
                    </div>
                    <p className="text-[10px] text-muted-foreground leading-tight">
                      {isRTL()
                        ? "يتم دمج هذه الخلفية بدقة خلف المقاطع المفرغة لضمان تشغيل الفيديو على جميع الأجهزة."
                        : "Composites chosen background behind transparent subjects for universal video playback."}
                    </p>
                  </div>
                )}
              </div>

              <button 
                onClick={() => startExport()}
                className="w-full py-4 rounded-2xl bg-primary text-primary-foreground font-bold text-sm hover:opacity-90 active:scale-98 transition-all flex items-center justify-center gap-2 shadow-xl shadow-primary/25"
              >
                <Download className="w-5 h-5 animate-bounce" /> {t("export.saveToGallery")}
              </button>
            </div>
          )}

          {exportedVideoUrl && !exporting && (
            <div className="w-full max-w-sm space-y-6 animate-in fade-in slide-in-from-bottom-3 duration-300">
              <div className="bg-primary/10 border border-primary/20 rounded-2xl p-4 flex items-center justify-center gap-2.5 text-primary">
                <Check className="w-6 h-6 bg-primary text-primary-foreground rounded-full p-1 shadow-lg" />
                <div className="text-start">
                  <p className="text-sm font-bold">{t("export.success")}</p>
                  <p className="text-[10px] opacity-90">{t("export.successDesc")}</p>
                </div>
              </div>

              {/* Primary Share Action */}
              <button onClick={() => shareTo()}
                className="w-full py-4 rounded-2xl bg-primary hover:opacity-90 text-primary-foreground font-bold text-sm flex items-center justify-center gap-2 transition-all shadow-xl shadow-primary/25 active:scale-98">
                <Share2 className="w-5 h-5" /> {isRTL() ? "مشاركة الفيديو الآن" : "Share Video Now"}
              </button>

              {/* Secondary Manual Download Action */}
              <button onClick={handleDownload}
                className="w-full py-3.5 rounded-2xl bg-secondary hover:bg-secondary/80 text-foreground font-bold text-xs flex items-center justify-center gap-2 transition-all border border-border/60">
                <Download className="w-4 h-4" /> {t("export.downloadManual")}
              </button>

              <div className="space-y-3">
                <p className="text-[11px] font-bold text-muted-foreground text-center flex items-center justify-center gap-1.5">
                  <Share2 className="w-4 h-4 text-primary" /> {t("export.socialShare")}
                </p>
                <div className="grid grid-cols-3 gap-3">
                  {SOCIALS.map((s) => (
                    <button key={s.id} onClick={() => shareTo(s)}
                      className="flex flex-col items-center gap-2 p-3.5 rounded-2xl bg-card border border-border/80 hover:border-primary/50 hover:bg-secondary/40 active:scale-95 transition-all shadow-sm group">
                      <div className="w-11 h-11 rounded-2xl flex items-center justify-center shadow-md transition-transform group-hover:scale-105" style={{ background: s.color, color: s.textColor || "#FFFFFF" }}>
                        {s.icon}
                      </div>
                      <span className="text-[11px] font-bold text-foreground text-center line-clamp-1">{t(s.labelKey)}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
            </>
          )}
        </div>
      </div>

      {/* Adaptive Quality Safeguard Modal */}
      {showSafeguardModal && safeguardDetails && (
        <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-card border border-border rounded-3xl p-6 w-full max-w-md shadow-2xl space-y-5 text-start animate-in zoom-in-95 duration-200">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500 flex-shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-foreground">
                  {isRTL() ? "تنبيه حجم وجودة التصدير العالية" : "High Quality Export Warning"}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {isRTL() ? "الإعدادات المختارة تتطلب قدرة معالجة عالية" : "Selected settings require significant processing memory"}
                </p>
              </div>
            </div>

            <div className="bg-secondary/40 border border-border/80 rounded-2xl p-4 space-y-2 text-xs">
              <div className="flex justify-between font-medium">
                <span className="text-muted-foreground">{isRTL() ? "الجودة والمعدل:" : "Resolution & FPS:"}</span>
                <span className="font-bold text-foreground">{safeguardDetails.resName} @ {safeguardDetails.fpsVal}fps</span>
              </div>
              <div className="flex justify-between font-medium">
                <span className="text-muted-foreground">{isRTL() ? "إجمالي الإطارات:" : "Total Frames:"}</span>
                <span className="font-bold text-foreground">~{safeguardDetails.estFrames.toLocaleString()} frames</span>
              </div>
              <div className="flex justify-between font-medium">
                <span className="text-muted-foreground">{isRTL() ? "الحجم التقريبي:" : "Est. File Size:"}</span>
                <span className="font-bold text-foreground">~{safeguardDetails.estMB} MB</span>
              </div>
            </div>

            <p className="text-xs text-muted-foreground leading-relaxed">
              {isRTL()
                ? "تصدير هذا الفيديو بالإعدادات الحالية قد يستغرق عدة دقائق أو يتسبب ببطء التصدير على بعض الأجهزة. نوصي باستخدام دقة 1080p بمعدل 30 إطار/ثانية لتصدير سريع ومضمون."
                : "Rendering this video at high resolution/FPS may take longer and requires high system memory. 1080p @ 30fps is recommended for optimal speed and reliability."}
            </p>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowSafeguardModal(false);
                  setQuality(2); // 1080p
                  setFps(1); // 30fps
                  setTimeout(() => startExport(true), 50);
                }}
                className="w-full py-3.5 px-4 rounded-xl gradient-primary text-primary-foreground font-bold text-xs shadow-lg flex items-center justify-center gap-2 hover:opacity-90 active:scale-98 transition-all"
              >
                <Sparkles className="w-4 h-4 text-amber-300" />
                <span>{isRTL() ? "التحويل إلى 1080p 30fps (موصى به)" : "Switch to 1080p 30fps (Recommended)"}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowSafeguardModal(false);
                  startExport(true);
                }}
                className="w-full py-3 px-4 rounded-xl bg-secondary hover:bg-secondary/80 text-foreground font-bold text-xs flex items-center justify-center gap-2 transition-all"
              >
                <span>{isRTL() ? "المتابعة بنفس الإعدادات" : "Continue with Selected Quality"}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSafeguardModal(false)}
                className="w-full py-2 text-center text-xs text-muted-foreground hover:text-foreground font-semibold"
              >
                {isRTL() ? "إلغاء" : "Cancel"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ExportDialog;
