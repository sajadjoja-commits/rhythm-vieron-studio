import React, { useState, useEffect, useRef } from "react";
import {
  Sparkles,
  Wand2,
  Image as ImageIcon,
  Video,
  Music,
  Scissors,
  Layers,
  Cpu,
  Smartphone,
  Globe,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Play,
  Pause,
  Download,
  Upload,
  Sliders,
  Zap,
  ArrowLeft,
  X,
  Eye,
  Activity,
  Maximize2,
  ShieldCheck,
  Flame,
  Volume2,
  VolumeX,
  Brush,
  Trash2,
  Palette
} from "lucide-react";
import { toast } from "sonner";
import { createFileMediaUrl, isNativePlatform, pickNativeMedia } from "@/lib/nativeMediaPick";
import { matchesMediaKind, type MediaKind } from "@/lib/mediaValidation";
import { describeVideoAudioError } from "@/lib/extractVideoAudio";
import { extractVideoAudio, saveExtractedAudioToLibrary, type ExtractedVideoAudioResult } from "@/lib/extractAudioLibrary";
import { removeSavedMusicTrack } from "@/lib/builtinMusic";
import { aiRuntime } from "@/ai/runtime/AIRuntime";
import type { AITaskType } from "@/ai/types/ai";
import { aiPlugins } from "@/ai/plugins";
import { AIJobProgress, DeviceResourceProfile } from "@/ai/runtime/types";
import { getLang, isRTL } from "@/lib/i18n";
import { playSfx } from "@/lib/soundFx";
import { PayloadValidator } from "@/ai/utils/PayloadValidator";
import { BeforeAfterSlider } from "@/components/ui/BeforeAfterSlider";
import { ImagePreviewEngine } from "@/components/imageAi/ImagePreviewEngine";
import { AILoadingOverlay } from "@/components/ui/AILoadingOverlay";
import { BackgroundRemovalResult } from "@/components/imageAi/BackgroundRemovalResult";
import { VideoJobManager, VideoJobRecord } from "@/ai/video";
import { VideoAIPreviewPlayer } from "@/components/video/VideoAIPreviewPlayer";
import { LocalAILabModal } from "@/components/ai/LocalAILabModal";

export interface AIToolConfig {
  id: string;
  category: "image" | "video" | "audio";
  pluginId: string;
  actionName: string;
  taskType: AITaskType | "extract-audio";
  nameAr: string;
  nameEn: string;
  descAr: string;
  descEn: string;
  icon: React.ElementType;
  color: string;
  bg: string;
  executionModeLabel: "Local" | "Hybrid" | "Cloud";
  accept: "image" | "video" | "audio";
  /** Fixed plugin payload/options for this tool (e.g. autoColor, denoiseIntensity). */
  payload?: Record<string, any>;
  /** Optional, truthful capability limit shown instead of invented benchmarks. */
  noteAr?: string;
  noteEn?: string;
}

export const AI_STUDIO_TOOLS: AIToolConfig[] = [
  // --- AI IMAGE TOOLS ---
  {
    id: "img-bg-removal",
    category: "image",
    pluginId: "plugin-image-enhancement",
    actionName: "remove-background",
    taskType: "background-removal",
    nameAr: "إزالة الخلفية (تقطيع ذكي للصور)",
    nameEn: "AI Background Removal (Image Segmentation)",
    descAr: "عزل الشخص أو العنصر بدقة مع قناع قابل للتعديل",
    descEn: "Accurate person or object cutout with an editable mask",
    noteAr: "يعمل على الأشخاص",
    noteEn: "Works on people",
    icon: Scissors,
    color: "#3b82f6",
    bg: "rgba(59, 130, 246, 0.12)",
    executionModeLabel: "Local",
    accept: "image",
  },
  {
    id: "img-enhance",
    category: "image",
    pluginId: "plugin-image-enhancement",
    actionName: "enhance",
    taskType: "enhance-media",
    nameAr: "تحسين الصور (تنقية + تباين + تفاصيل الوجه)",
    nameEn: "Image Enhance (Denoise, Contrast & Face Detail)",
    descAr: "تنقية تلقائية، تباين ديناميكي، وتحسين تفاصيل الوجه في المناطق المكتشفة",
    descEn: "Adaptive bilateral denoise, dynamic contrast, and face-aware detail restore inside detected faces",
    noteAr: "تحسين تقليدي مع كشف للوجوه",
    noteEn: "Classic enhancement with face detection",
    icon: Sparkles,
    color: "#8b5cf6",
    bg: "rgba(139, 92, 246, 0.12)",
    executionModeLabel: "Local",
    accept: "image",
  },
  {
    id: "img-super-res",
    category: "image",
    pluginId: "plugin-image-enhancement",
    actionName: "upscale",
    taskType: "enhance-media",
    nameAr: "مضاعفة الدقة (2×/4×)",
    nameEn: "Super-Resolution Upscale (2×/4×)",
    descAr: "تكبير حقيقي بدقة عالية مع تحسين الحواف — بدون تفاصيل مُختلقة",
    descEn: "Genuine high-quality upscaling with edge enhancement — no invented detail",
    noteAr: "تحسين تقليدي وليس توليدياً",
    noteEn: "Classical upscale, not generative",
    icon: Maximize2,
    color: "#a855f7",
    bg: "rgba(168, 85, 247, 0.12)",
    executionModeLabel: "Local",
    accept: "image",
  },
  {
    id: "img-face-enhance",
    category: "image",
    pluginId: "plugin-image-enhancement",
    actionName: "face-enhance",
    taskType: "enhance-media",
    nameAr: "تحسين تفاصيل الوجه",
    nameEn: "Portrait & Face Detail",
    descAr: "كشف الوجه ثم توضيح الحواف وتنقية البشرة — بدون ترميم توليدي أو اختلاق تفاصيل",
    descEn: "Face detection, then edge clarity and skin cleanup — no generative restoration",
    noteAr: "كشف وجه + تحسين تقليدي",
    noteEn: "Face detection + classical enhancement",
    icon: Brush,
    color: "#f59e0b",
    bg: "rgba(245, 158, 11, 0.12)",
    executionModeLabel: "Local",
    accept: "image",
  },
  {
    id: "img-denoise",
    category: "image",
    pluginId: "plugin-image-enhancement",
    actionName: "denoise",
    taskType: "noise-reduction",
    nameAr: "تنقية تشويش الصور",
    nameEn: "Image Denoise",
    descAr: "إزالة التحبب والضوضاء الرقمية مع الحفاظ على الحواف — بدون تغيير التباين أو زيادة الحدة",
    descEn: "Removes digital grain while preserving edges — no contrast or sharpening changes",
    noteAr: "تنقية ثنائية الجوانب",
    noteEn: "Bilateral denoise",
    icon: ShieldCheck,
    color: "#0ea5e9",
    bg: "rgba(14, 165, 233, 0.12)",
    executionModeLabel: "Local",
    accept: "image",
  },
  {
    id: "img-composite-enhance",
    category: "image",
    pluginId: "plugin-image-enhancement",
    actionName: "composite-enhance",
    taskType: "enhance-media",
    nameAr: "السلسلة الشاملة لتحسين الصورة",
    nameEn: "Composite Image Enhance",
    descAr: "تنقية + كشف وجه وتحسين تفاصيله + تباين ديناميكي ووضوح دفعة واحدة",
    descEn: "Denoise + face-aware detail + dynamic contrast in one pipeline",
    noteAr: "معالجة محلية متعددة الخطوات",
    noteEn: "Multi-step local pipeline",
    icon: Sliders,
    color: "#8b5cf6",
    bg: "rgba(139, 92, 246, 0.12)",
    executionModeLabel: "Local",
    accept: "image",
  },

  // --- AI VIDEO TOOLS ---
  {
    id: "vid-enhance",
    category: "video",
    pluginId: "plugin-video-enhancement",
    actionName: "composite-video-enhance",
    taskType: "enhance-media",
    nameAr: "تحسين الفيديو (ألوان ووضوح)",
    nameEn: "Video Enhance (Color & Clarity)",
    descAr: "موازنة ألوان وتباين تلقائية لكل قناة مع تنقية ثنائية الجوانب — بدون تفاصيل مُختلقة",
    descEn: "Automatic per-channel colour/contrast balancing with bilateral denoise — no invented detail",
    noteAr: "معالجة ألوان وتحسين تقليدي",
    noteEn: "Classic color and clarity enhancement",
    icon: Video,
    color: "#6366f1",
    bg: "rgba(99, 102, 241, 0.12)",
    executionModeLabel: "Local",
    accept: "video",
  },
  {
    id: "vid-bg-removal",
    category: "video",
    pluginId: "plugin-video-enhancement",
    actionName: "video-bg-removal",
    taskType: "background-removal",
    nameAr: "تفريغ خلفية الفيديو (أشخاص)",
    nameEn: "Video Background Removal (People)",
    descAr: "عزل الشخص عن الخلفية عبر الإطارات مع تصدير فيديو شفاف أو خلفية ملوّنة",
    descEn: "Person matting across frames with transparent video or a solid backdrop",
    noteAr: "يعمل على الأشخاص فقط",
    noteEn: "People only",
    icon: Wand2,
    color: "#ec4899",
    bg: "rgba(236, 72, 153, 0.12)",
    executionModeLabel: "Local",
    accept: "video",
  },
  {
    id: "vid-denoise",
    category: "video",
    pluginId: "plugin-video-enhancement",
    actionName: "video-denoise",
    taskType: "noise-reduction",
    nameAr: "تنقية تشويش الفيديو زمنياً",
    nameEn: "Temporal Video Denoise",
    descAr: "دمج الإطارات زمنياً حسب الحركة مع تنقية ثنائية الجوانب — بدون تغيير الألوان أو زيادة الحدة",
    descEn: "Motion-adaptive temporal frame blending + edge-preserving bilateral denoise — no color or sharpening changes",
    noteAr: "تنقية زمنية محلية",
    noteEn: "Local temporal denoise",
    payload: { denoiseIntensity: 0.7 },
    icon: ShieldCheck,
    color: "#0891b2",
    bg: "rgba(8, 145, 178, 0.12)",
    executionModeLabel: "Local",
    accept: "video",
  },
  {
    id: "vid-autocolor",
    category: "video",
    pluginId: "plugin-video-enhancement",
    actionName: "composite-video-enhance",
    taskType: "enhance-media",
    nameAr: "موازنة ألوان الفيديو تلقائياً",
    nameEn: "Auto Video Color & Levels",
    descAr: "مستويات ألوان تلقائية لكل قناة مع موازنة بياض رمادية وتحسين التشبع — بدون تنقية أو زيادة حدة",
    descEn: "Per-channel percentile auto levels, gray-world white balance & vibrance — no spatial blur or sharpening",
    noteAr: "معالجة ألوان ومستويات",
    noteEn: "Color and levels processing",
    payload: { autoColor: true },
    icon: Palette,
    color: "#eab308",
    bg: "rgba(234, 179, 8, 0.12)",
    executionModeLabel: "Local",
    accept: "video",
  },

  // --- AI AUDIO TOOLS ---
  {
    id: "aud-enhance",
    category: "audio",
    pluginId: "plugin-audio-enhancement",
    actionName: "audio-enhance-composite",
    taskType: "enhance-media",
    nameAr: "تنقية وعزل الصوت",
    nameEn: "Audio Cleanup & Vocal Isolation",
    descAr: "تنقية ضوضاء الخلفية، إزالة الصدى، وتحسين نقاء الأصوات والكلام البشري",
    descEn: "Adaptive spectral background denoise, hum removal & vocal clarity",
    icon: Volume2,
    color: "#10b981",
    bg: "rgba(16, 185, 129, 0.12)",
    executionModeLabel: "Local",
    accept: "audio",
  },
  {
    id: "aud-extract-video",
    category: "audio",
    pluginId: "plugin-audio-enhancement",
    actionName: "extract-audio",
    taskType: "extract-audio",
    nameAr: "استخراج الصوت من الفيديو",
    nameEn: "Extract Audio from Video",
    descAr: "استخراج المسار الصوتي من الفيديو كملف WAV — الحفظ في المكتبة اختياري",
    descEn: "Extract the audio track from a video as WAV — saved to your library only when you choose",
    noteAr: "حفظ اختياري في المكتبة",
    noteEn: "Optional save to library",
    icon: Music,
    color: "#14b8a6",
    bg: "rgba(20, 184, 166, 0.12)",
    executionModeLabel: "Local",
    accept: "video",
  },
];

/**
 * Determine which media kind a tool expects as input. Most tools take their
 * category's media, but the extract-audio tool lives under Audio while taking
 * a video source.
 */
const getToolInputKind = (tool: AIToolConfig | null): MediaKind => {
  if (tool?.accept === "image") return "image";
  if (tool?.accept === "video") return "video";
  if (tool?.accept === "audio") return "audio";
  return tool?.category === "image" ? "image" : tool?.category === "audio" ? "audio" : "video";
};

/**
 * Builds a short, fully offline sample clip: a voiced tone plus low-level
 * broadband noise and a mains hum, so the denoise/separation tools have
 * something real to act on without any network request.
 */
function createSampleAudioDataUrl(seconds = 4, sampleRate = 44100): string {
  const total = Math.floor(seconds * sampleRate);
  const pcm = new Int16Array(total);
  for (let i = 0; i < total; i++) {
    const t = i / sampleRate;
    const envelope = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.7 * t);
    const voice =
      0.32 * Math.sin(2 * Math.PI * 180 * t) +
      0.18 * Math.sin(2 * Math.PI * 360 * t) +
      0.09 * Math.sin(2 * Math.PI * 720 * t);
    const hum = 0.05 * Math.sin(2 * Math.PI * 60 * t);
    const noise = (Math.random() * 2 - 1) * 0.06;
    const sample = Math.max(-1, Math.min(1, voice * envelope + hum + noise));
    pcm[i] = Math.round(sample * 32767);
  }

  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  const dataBytes = pcm.length * 2;
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);

  const bytes = new Uint8Array(44 + dataBytes);
  bytes.set(new Uint8Array(header), 0);
  bytes.set(new Uint8Array(pcm.buffer), 44);

  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

interface AIStudioScreenProps {
  onBack?: () => void;
  onOpenPhotoEditor?: (imageUrl?: string) => void;
  onOpenVideoEditor?: (imageUrl?: string) => void;
}

const AIStudioScreen: React.FC<AIStudioScreenProps> = ({ onBack, onOpenPhotoEditor, onOpenVideoEditor }) => {
  const en = getLang() === "en";
  const rtl = isRTL();

  const [activeTab, setActiveTab] = useState<"all" | "image" | "video" | "audio">("all");
  const [showLocalAILab, setShowLocalAILab] = useState(false);
  const [deviceProfile, setDeviceProfile] = useState<DeviceResourceProfile | null>(null);

  // Tool modal state
  const [selectedTool, setSelectedTool] = useState<AIToolConfig | null>(null);
  const [inputMedia, setInputMedia] = useState<{ url: string; file?: File; name: string } | null>(null);
  const ownedInputUrlRef = React.useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  /** Replaces the selected input and releases any blob URL this screen created. */
  const replaceInputMedia = React.useCallback(
    (next: { url: string; file?: File; name: string } | null) => {
      const previous = ownedInputUrlRef.current;
      ownedInputUrlRef.current = null;
      setInputMedia(next);
      if (previous) URL.revokeObjectURL(previous);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (ownedInputUrlRef.current) {
        URL.revokeObjectURL(ownedInputUrlRef.current);
        ownedInputUrlRef.current = null;
      }
    };
  }, []);
  const [processing, setProcessing] = useState(false);
  const [currentProgress, setCurrentProgress] = useState<AIJobProgress | null>(null);
  const [resultData, setResultData] = useState<any | null>(null);
  const [pendingExtractedAudio, setPendingExtractedAudio] = useState<ExtractedVideoAudioResult | null>(null);
  const [upscaleFactor, setUpscaleFactor] = useState<number>(2);
  const [denoiseIntensity, setDenoiseIntensity] = useState<number>(0.75);
  const [contrastBoost, setContrastBoost] = useState<number>(0.6);
  const [detailSharpen, setDetailSharpen] = useState<number>(0.5);
  const [enableFaceRestore, setEnableFaceRestore] = useState<boolean>(true);
  // Audio pipeline: denoise and stem separation are independent, explicit choices.
  const [audioDenoise, setAudioDenoise] = useState<boolean>(true);
  const [audioSeparationMode, setAudioSeparationMode] = useState<
    "none" | "extract-vocals" | "instrumental" | "remove-music"
  >("none");
  const [showMaskEditorModal, setShowMaskEditorModal] = useState<boolean>(false);
  const [activeVideoJob, setActiveVideoJob] = useState<VideoJobRecord | null>(null);
  const [videoBgMode, setVideoBgMode] = useState<"checkerboard" | "black" | "green" | "white">("checkerboard");

  useEffect(() => {
    try {
      const profile = aiRuntime.getDeviceProfile();
      setDeviceProfile(profile);
    } catch {
      // Fallback
    }

    // Subscribe to background video jobs to support navigation survival
    const unsubscribeVideoJob = VideoJobManager.getInstance().subscribeActive((job) => {
      setActiveVideoJob(job);
      if (job) {
        setProcessing(true);
        setCurrentProgress({
          jobId: job.id,
          percentage: job.progress,
          currentStage: job.stageMessage || `${job.status} (${job.currentFrame}/${job.totalFrames})`,
          status: "processing",
        });

        // Ensure matching video tool is selected if none
        setSelectedTool((prev) => {
          if (prev) return prev;
          return AI_STUDIO_TOOLS.find(
            (t) => t.id === job.toolId || t.actionName === job.actionName || (t.category === "video" && job.taskType.includes("video"))
          ) || null;
        });

        if (job.inputMediaUrl) {
          setInputMedia((prev) => prev || { url: job.inputMediaUrl, name: job.inputMediaName || "video_clip.mp4" });
        }
      } else {
        // If not running, check if we need to release processing state
        setProcessing(false);
      }
    });

    // Check if there was a completed job from this session
    const latestCompleted = VideoJobManager.getInstance().getLatestCompletedJob();
    if (latestCompleted && latestCompleted.result) {
      const matchingTool = AI_STUDIO_TOOLS.find(
        (t) => t.id === latestCompleted.toolId || t.actionName === latestCompleted.actionName || (t.category === "video" && latestCompleted.taskType.includes("video"))
      );
      if (matchingTool) {
        setSelectedTool((prev) => prev || matchingTool);
        setInputMedia((prev) => prev || { url: latestCompleted.inputMediaUrl, name: latestCompleted.inputMediaName || "video_clip.mp4" });
        setResultData((prev: any) => prev || {
          outputVideoBase64OrUrl: latestCompleted.result?.outputUrl,
          mimeType: latestCompleted.result?.mimeType,
          width: latestCompleted.result?.width,
          height: latestCompleted.result?.height,
          durationSeconds: latestCompleted.result?.durationSeconds,
          fps: latestCompleted.result?.fps,
          executionTimeMs: latestCompleted.result?.executionTimeMs,
          appliedEngine: latestCompleted.result?.appliedEngine,
        });
      }
    }

    return () => {
      unsubscribeVideoJob();
    };
  }, []);

  const filteredTools = AI_STUDIO_TOOLS.filter((t) => activeTab === "all" || t.category === activeTab);

  // Helper to trigger tool execution via AI Runtime & Plugin System / VideoJobManager
  const handleRunTool = async () => {
    if (!selectedTool) return;
    if (!inputMedia) {
      toast.error(en ? "Please upload or select an input media file first" : "يرجى اختيار أو رفع ملف وسائط أولاً");
      return;
    }

    if (selectedTool.category === "video" && (!inputMedia.url || inputMedia.url.startsWith("data:image/"))) {
      toast.error(
        en
          ? "Please upload a valid video file (MP4, WEBM, MOV) to use Video AI."
          : "يرجى رفع ملف فيديو حقيقي (MP4, WEBM, MOV) لاستخدام أدوات فيديو AI."
      );
      return;
    }

    if (selectedTool.category === "audio" && selectedTool.actionName !== "extract-audio" && !audioDenoise && audioSeparationMode === "none") {
      toast.error(
        en
          ? "Select at least one audio action: denoise or a separation mode."
          : "اختر إجراءً صوتيًا واحدًا على الأقل: تنقية الضوضاء أو وضع الفصل."
      );
      return;
    }

    if (selectedTool.actionName === "extract-audio") {
      const isVideoInput =
        inputMedia.file
          ? matchesMediaKind(inputMedia.file, "video")
          : /\.(mp4|webm|mov|m4v|mkv|avi|3gp)(\?|#|$)/i.test(inputMedia.name || inputMedia.url || "");
      if (!isVideoInput) {
        toast.error(en ? "Please upload a valid video file (MP4, WEBM, MOV) to extract audio." : "يرجى رفع ملف فيديو صالح (MP4, WEBM, MOV) لاستخراج الصوت.");
        return;
      }
    }

    playSfx("pop");
    setProcessing(true);
    setResultData(null);
    setPendingExtractedAudio(null);
    setCurrentProgress({
      jobId: "pending",
      percentage: 10,
      currentStage: en ? "Preparing AI Engine..." : "جاري تحضير محرك الذكاء الاصطناعي...",
      status: "queued",
    });

    try {
      if (selectedTool.actionName === "extract-audio") {
        setCurrentProgress({
          jobId: "extract-audio",
          percentage: 20,
          currentStage: en ? "Reading video audio..." : "جاري قراءة صوت الفيديو...",
          status: "processing",
        });
        const startedAt = performance.now();
        const baseName = (inputMedia.name || "video").replace(/\.[^/.]+$/, "") || "video";
        const anyFile = inputMedia.file as any;
        const extracted = await extractVideoAudio({
          source: {
            file: inputMedia.file,
            url: inputMedia.url,
            nativePath: anyFile?.nativePath,
            nativeUri: anyFile?.nativeUri,
          },
          sourceVideoName: inputMedia.name,
          en,
          idPrefix: "extract",
          color: "#14b8a6",
        });
        setPendingExtractedAudio(extracted);

        setCurrentProgress({
          jobId: "extract-audio",
          percentage: 100,
          currentStage: en ? "Audio extracted" : "تم استخراج الصوت",
          status: "completed",
        });

        setResultData({
          extractedAudioUrl: extracted.playableUrl,
          extractedAudioTrackId: extracted.track.id,
          extractedAudioTitle: extracted.title,
          extractedAudioFileName: `${baseName}-audio.wav`,
          extractedAudioSaved: false,
          extractedAudioSourceVideo: inputMedia.name,
          durationSeconds: extracted.duration,
          executionTimeMs: Math.round(performance.now() - startedAt),
          success: true,
        });
        playSfx("success");
        toast.success(
          en
            ? "Audio extracted — ready to use (not saved to your library yet)"
            : "تم استخراج الصوت — جاهز للاستخدام (لم يُحفظ في المكتبة بعد)"
        );
        return;
      }

      if (selectedTool.category === "video") {
        const videoTaskType =
          selectedTool.actionName === "video-bg-removal"
            ? "remove-video-background"
            : selectedTool.actionName === "video-denoise"
            ? "video-denoise"
            : (selectedTool as any).payload?.autoColor || selectedTool.actionName === "auto-color-enhance"
            ? "video-autocolor"
            : "enhance-video";
        const res = await VideoJobManager.getInstance().startJob({
          taskType: videoTaskType,
          videoInput: inputMedia.url,
          toolId: selectedTool.id,
          actionName: selectedTool.actionName,
          inputMediaUrl: inputMedia.url,
          inputMediaName: inputMedia.name,
          options: {
            ...(selectedTool.payload || {}),
            denoiseIntensity: selectedTool.payload?.denoiseIntensity ?? denoiseIntensity,
            sharpnessIntensity: detailSharpen,
            claheClipLimit: contrastBoost * 2.5,
            colorVibrance: 0.3,
            preserveAudio: true,
            backgroundColor:
              videoBgMode === "green"
                ? "green"
                : videoBgMode === "white"
                ? "white"
                : videoBgMode === "black"
                ? "black"
                : "transparent",
            onProgress: (p) => {
              setCurrentProgress({
                jobId: p.jobId,
                percentage: p.percentage,
                currentStage: p.message,
                status: p.stage === "COMPLETED" ? "completed" : "processing",
              });
            },
          },
        });

        if (res && res.outputUrl) {
          setResultData({
            outputVideoBase64OrUrl: res.outputUrl,
            mimeType: res.mimeType,
            width: res.width,
            height: res.height,
            durationSeconds: res.durationSeconds,
            fps: res.fps,
            executionTimeMs: res.executionTimeMs,
            appliedEngine: res.appliedEngine,
          });
          playSfx("success");
          toast.success(en ? "AI video task completed successfully!" : "تمت معالجة الفيديو بنجاح!");
        } else {
          throw new Error("No output generated");
        }
      } else {
        const plugin = aiPlugins.getPlugin(selectedTool.pluginId);
        if (!plugin) {
          throw new Error(`Plugin ${selectedTool.pluginId} not registered in AI Runtime`);
        }

        // Build payload based on tool category
        let rawPayload: any = {
          toolId: selectedTool.id,
          pluginId: selectedTool.pluginId,
          historyId: `hist_${Date.now()}`,
          projectId: "default_project",
        };
        if (selectedTool.category === "image") {
          rawPayload = {
            ...rawPayload,
            ...(selectedTool.payload || {}),
            imageBase64OrUrl: inputMedia.url,
            action: selectedTool.actionName,
            upscaleFactor: selectedTool.payload?.upscaleFactor ?? upscaleFactor,
            denoiseIntensity: selectedTool.payload?.denoiseIntensity ?? denoiseIntensity,
            contrastBoost: selectedTool.payload?.contrastBoost ?? contrastBoost,
            detailSharpen: selectedTool.payload?.detailSharpen ?? detailSharpen,
            enhanceFace: selectedTool.payload?.enhanceFace ?? enableFaceRestore,
          };
        } else if (selectedTool.category === "audio") {
          rawPayload = {
            ...rawPayload,
            ...(selectedTool.payload || {}),
            audioBase64OrUrl: inputMedia.url,
            action: selectedTool.actionName,
            denoise: selectedTool.payload?.denoise ?? audioDenoise,
            denoiseIntensity: selectedTool.payload?.denoiseIntensity ?? denoiseIntensity,
            separationMode: selectedTool.payload?.separationMode ?? audioSeparationMode,
          };
        }

        const payload = PayloadValidator.normalize(rawPayload);

        // Subscribe to live real-time progress updates during model execution
        const unsubscribeProgress = aiRuntime.progressManager.subscribeGlobal((p) => {
          setCurrentProgress(p);
        });

        let response;
        try {
          response = await aiRuntime.runTask(
            selectedTool.taskType as AITaskType,
            payload,
            {
              executionMode: selectedTool.executionModeLabel === "Local" ? "local" : "auto",
              onProgress: (p) => setCurrentProgress(p),
            }
          );
        } finally {
          unsubscribeProgress();
        }

        if (response.success && response.data) {
          setResultData(response.data);
          playSfx("success");
          toast.success(en ? "AI task completed successfully!" : "تمت معالجة المهمة بنجاح!");
        } else {
          const errorMsg = response.error?.message || (en ? "Execution failed" : "فشلت عملية المعالجة");
          toast.error(errorMsg);
        }
      }
    } catch (err: any) {
      if (err?.message?.includes("إلغاء") || err?.message?.includes("cancel")) {
        // User cancelled, quiet
      } else {
        console.error("AI Studio execution error:", err);
        const message =
          selectedTool.actionName === "extract-audio"
            ? describeVideoAudioError(err, en)
            : err.message || (en ? "An error occurred during AI processing" : "حدث خطأ أثناء معالجة الذكاء الاصطناعي");
        toast.error(message);
      }
    } finally {
      setProcessing(false);
    }
  };

  // Helper to load sample media for easy 1-click testing
  const handleLoadSampleMedia = (type: "image" | "video" | "audio") => {    playSfx("click");
    if (type === "image") {
      // High-quality SVG/Canvas sample image
      const canvas = document.createElement("canvas");
      canvas.width = 600;
      canvas.height = 600;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        const grad = ctx.createLinearGradient(0, 0, 600, 600);
        grad.addColorStop(0, "#1e1b4b");
        grad.addColorStop(0.5, "#4c1d95");
        grad.addColorStop(1, "#831843");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 600, 600);

        ctx.fillStyle = "#f43f5e";
        ctx.beginPath();
        ctx.arc(300, 300, 140, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 32px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("Vireon AI Studio Sample", 300, 310);
      }
      const dataUrl = canvas.toDataURL("image/png");
      replaceInputMedia({ url: dataUrl, name: "Sample_Photo.png" });
      toast.info(en ? "Sample media loaded for testing" : "تم تحميل ملف وسائط تجريبي للاختبار");
    } else if (type === "audio") {
      // Sample audio is synthesised on-device so the "try it" flow works offline.
      replaceInputMedia({ url: createSampleAudioDataUrl(), name: "Sample_Audio_Recording.wav" });
      toast.info(en ? "Sample audio loaded for testing" : "تم تحميل ملف صوتي تجريبي للاختبار");
    }
  };

  const isAcceptedForToolCategory = (file: Pick<File, "type" | "name">) => {
    return matchesMediaKind(file, getToolInputKind(selectedTool));
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement> | any) => {
    let file: File | null = null;

    if (e?.target && e.target.files) {
      file = e.target.files[0];
      e.target.value = "";
    } else if (e?.file) {
      file = e.file;
    }

    if (!file) return;

    if (!isAcceptedForToolCategory(file)) {
      const expected = getToolInputKind(selectedTool);
      toast.error(
        en
          ? `This file is not supported. Choose a valid ${expected} file.`
          : `الملف غير مدعوم. اختر ملف ${expected === "image" ? "صورة" : expected === "audio" ? "صوت" : "فيديو"} صالح.`
      );
      return;
    }

    const { url, isBlob } = createFileMediaUrl(file);
    const previous = ownedInputUrlRef.current;
    ownedInputUrlRef.current = isBlob ? url : null;
    setInputMedia({ url, file, name: file.name });
    if (previous) URL.revokeObjectURL(previous);
    toast.success(en ? `File ${file.name} ready` : `الملف ${file.name} جاهز للمعالجة`);
  };

  const openHiddenFileInput = () => {
    if (!fileInputRef.current) return;
    fileInputRef.current.value = "";
    fileInputRef.current.click();
  };

  const handleNativeUpload = async () => {
    if (!isNativePlatform()) {
      openHiddenFileInput();
      return;
    }

    const kind = getToolInputKind(selectedTool);
    const result = await pickNativeMedia(kind, false);

    if (result.status === "cancelled") return;
    if (result.status === "error") {
      console.warn("[AIStudio] Native pick failed, falling back to input:", result.message);
      openHiddenFileInput();
      return;
    }
    if (result.files.length > 0) {
      await handleFileUpload({ file: result.files[0] });
    }
  };

  const selectedInputKind: MediaKind = getToolInputKind(selectedTool);

  return (
    <div className="min-h-screen bg-background text-foreground pb-24 px-4 pt-6 select-none" dir={rtl ? "rtl" : "ltr"}>
      {/* Top Header */}
      <div className="flex items-center gap-3 mb-5">
        {onBack && (
          <button
            onClick={() => {
              playSfx("click");
              onBack();
            }}
            className="p-2 rounded-xl bg-secondary hover:bg-secondary/80 text-foreground transition-colors shrink-0"
            aria-label={en ? "Back" : "رجوع"}
          >
            <ArrowLeft className={`w-5 h-5 ${rtl ? "rotate-180" : ""}`} />
          </button>
        )}
        <div className="w-10 h-10 rounded-2xl gradient-primary flex items-center justify-center shadow-md shadow-primary/20 shrink-0">
          <Wand2 className="w-5 h-5 text-primary-foreground" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="font-heading text-lg font-bold text-foreground leading-tight">
            {en ? "AI Studio" : "استوديو الذكاء الاصطناعي"}
          </h1>
          <p className="text-[11px] text-muted-foreground truncate">
            {en ? "AI tools for your photos, videos and audio" : "أدوات ذكاء اصطناعي لصورك وفيديوهاتك وصوتك"}
          </p>
        </div>
        <button
          onClick={() => {
            playSfx("tap");
            setShowLocalAILab(true);
          }}
          className="shrink-0 flex items-center gap-2 px-3 py-2 rounded-xl bg-purple-600/20 hover:bg-purple-600/30 border border-purple-500/40 text-purple-300 transition-all"
          title={en ? "AI Lab" : "مختبر الذكاء الاصطناعي"}
        >
          <Cpu className="w-4 h-4 text-purple-400" />
          <span className="hidden sm:inline text-[11px] font-semibold">
            {en ? "AI Lab" : "مختبر الذكاء"}
          </span>
        </button>
      </div>

      {/* Category Tabs Filter */}
      <div className="flex items-center gap-2 mb-6 overflow-x-auto no-scrollbar pb-1">
        {[
          { id: "all", labelAr: "الكل", labelEn: "All Tools", count: AI_STUDIO_TOOLS.length },
          {
            id: "image",
            labelAr: "معالجة الصور",
            labelEn: "Photo Polish",
            icon: ImageIcon,
            count: AI_STUDIO_TOOLS.filter((t) => t.category === "image").length,
          },
          {
            id: "video",
            labelAr: "فيديو AI",
            labelEn: "AI Video",
            icon: Video,
            count: AI_STUDIO_TOOLS.filter((t) => t.category === "video").length,
          },
          {
            id: "audio",
            labelAr: "صوت AI",
            labelEn: "AI Audio",
            icon: Music,
            count: AI_STUDIO_TOOLS.filter((t) => t.category === "audio").length,
          },
        ].map((tab) => {
          const isActive = activeTab === tab.id;
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              onClick={() => {
                playSfx("click");
                setActiveTab(tab.id as any);
              }}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all whitespace-nowrap active:scale-95 ${
                isActive
                  ? "bg-primary text-primary-foreground shadow-md glow-primary-sm"
                  : "bg-card border border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {Icon && <Icon className="w-3.5 h-3.5" />}
              <span>{en ? tab.labelEn : tab.labelAr}</span>
              <span
                className={`px-1.5 py-0.5 text-[9px] rounded-full font-extrabold ${
                  isActive ? "bg-white/20 text-white" : "bg-secondary text-muted-foreground"
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Tools Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {filteredTools.map((tool) => {
          const IconComponent = tool.icon;
          return (
            <div
              key={tool.id}
              onClick={() => {
                playSfx("pop");
                setSelectedTool(tool);
                replaceInputMedia(null);
                setResultData(null);
              }}
              className="group relative rounded-2xl bg-card border border-border hover:border-primary/50 p-4 transition-all duration-200 cursor-pointer hover:shadow-lg hover:shadow-primary/5 flex flex-col justify-between active:scale-[0.99]"
            >
              <div>
                <div className="flex items-start justify-between mb-3">
                  <div
                    className="w-11 h-11 rounded-2xl flex items-center justify-center transition-transform group-hover:scale-110"
                    style={{ background: tool.bg }}
                  >
                    <IconComponent className="w-5 h-5" style={{ color: tool.color }} />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase border ${
                        tool.executionModeLabel === "Local"
                          ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/20"
                          : tool.executionModeLabel === "Hybrid"
                          ? "bg-blue-500/10 text-blue-500 border-blue-500/20"
                          : "bg-amber-500/10 text-amber-500 border-amber-500/20"
                      }`}
                    >
                      {tool.executionModeLabel === "Local"
                        ? (en ? "Ready" : "جاهز")
                        : tool.executionModeLabel === "Hybrid"
                        ? (en ? "Smart" : "ذكي")
                        : (en ? "Advanced" : "متقدم")}
                    </span>
                  </div>
                </div>

                <h3 className="font-heading text-sm font-bold text-foreground mb-1 group-hover:text-primary transition-colors">
                  {en ? tool.nameEn : tool.nameAr}
                </h3>
                <p className="text-[11px] text-muted-foreground leading-relaxed line-clamp-2 mb-3">
                  {en ? tool.descEn : tool.descAr}
                </p>

                {/* Truthful capability note instead of invented RAM/time/model badges */}
                {tool.noteEn || tool.noteAr ? (
                  <div className="flex flex-wrap items-center gap-1.5 mb-3">
                    <span className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-500 text-[9px] font-semibold border border-amber-500/20">
                      {en ? tool.noteEn : tool.noteAr}
                    </span>
                  </div>
                ) : null}
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-border/50 text-[11px] font-bold text-primary">
                <span className="flex items-center gap-1">
                  <Wand2 className="w-3.5 h-3.5" />
                  {en ? "Launch Tool" : "تشغيل الأداة"}
                </span>
                <span className="text-[10px] text-muted-foreground uppercase tracking-wider font-mono">
                  {tool.category}
                </span>
              </div>
            </div>
          );
        })}
        </div>

      {/* Tool Execution Dialog Modal */}
      {selectedTool && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200"
          onClick={() => {
            if (!processing) {
              setSelectedTool(null);
              replaceInputMedia(null);
              setResultData(null);
            }
          }}
        >
          <div
            className="w-full max-w-xl max-h-[90vh] overflow-y-auto no-scrollbar rounded-3xl bg-card border border-border p-6 shadow-2xl animate-in zoom-in-95 duration-200"
            dir={rtl ? "rtl" : "ltr"}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between mb-5">
              <div className="flex items-center gap-3">
                <div
                  className="w-12 h-12 rounded-2xl flex items-center justify-center"
                  style={{ background: selectedTool.bg }}
                >
                  <selectedTool.icon className="w-6 h-6" style={{ color: selectedTool.color }} />
                </div>
                <div>
                  <h2 className="font-heading text-base font-bold text-foreground">
                    {en ? selectedTool.nameEn : selectedTool.nameAr}
                  </h2>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-[10px] text-muted-foreground">
                      {selectedTool.accept === "image"
                        ? (en ? "Photo" : "صورة")
                        : selectedTool.accept === "video"
                        ? (en ? "Video" : "فيديو")
                        : (en ? "Audio" : "صوت")}
                    </span>
                    <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-primary/10 text-primary border border-primary/20">
                      {en ? "Ready" : "جاهز"}
                    </span>
                  </div>
                </div>
              </div>
              <button
                onClick={() => {
                  if (!processing) {
                    setSelectedTool(null);
                    replaceInputMedia(null);
                    setResultData(null);
                  }
                }}
                className="p-1.5 rounded-xl hover:bg-secondary text-muted-foreground"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-muted-foreground leading-relaxed mb-5">
              {en ? selectedTool.descEn : selectedTool.descAr}
            </p>

            {/* Input Selection Section */}
            <div className="mb-5">
              <label className="block text-xs font-bold text-foreground mb-2">
                {en ? "1. Select Source Media" : "1. اختر ملف الوسائط المصدر"}
              </label>

              {inputMedia ? (
                <div className="relative rounded-2xl border border-border bg-secondary/50 p-3 flex items-center justify-between">
                  <div className="flex items-center gap-3 truncate">
                    {selectedInputKind === "image" ? (
                      <img
                        src={inputMedia.url}
                        alt=""
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                        className="w-12 h-12 rounded-xl object-cover border"
                      />
                    ) : selectedInputKind === "video" ? (
                      <div className="w-12 h-12 rounded-xl bg-primary/20 flex items-center justify-center">
                        <Video className="w-6 h-6 text-primary" />
                      </div>
                    ) : (
                      <div className="w-12 h-12 rounded-xl bg-purple-500/20 flex items-center justify-center">
                        <Music className="w-6 h-6 text-purple-500" />
                      </div>
                    )}
                    <div className="truncate">
                      <p className="text-xs font-bold text-foreground truncate">{inputMedia.name}</p>
                      <p className="text-[10px] text-emerald-500 font-semibold">
                        {en ? "Ready for AI Engine" : "جاهز للمعالجة بالذكاء الاصطناعي"}
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => replaceInputMedia(null)}
                    className="p-1.5 rounded-lg bg-background hover:bg-secondary text-muted-foreground"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className={selectedInputKind === "video" ? "grid grid-cols-1" : "grid grid-cols-2 gap-2.5"}>
                  <>
                  <button
                    type="button"
                    onClick={handleNativeUpload}
                    className="flex flex-col items-center justify-center p-4 rounded-2xl border-2 border-dashed border-border hover:border-primary/50 bg-secondary/30 cursor-pointer transition-colors text-center"
                  >
                    <Upload className="w-6 h-6 text-primary mb-1.5" />
                    <span className="text-xs font-bold text-foreground">
                      {selectedInputKind === "image"
                        ? (en ? "Upload Image File" : "رفع ملف صورة")
                        : selectedInputKind === "video"
                        ? (en ? "Upload Video File" : "رفع ملف فيديو")
                        : (en ? "Upload Audio File" : "رفع ملف صوتي")}
                    </span>
                    <span className="text-[9px] text-muted-foreground mt-0.5">
                      {selectedInputKind === "image"
                        ? "PNG, JPG, WEBP"
                        : selectedInputKind === "video"
                        ? "MP4, WEBM, MOV"
                        : "WAV, MP3, M4A"}
                    </span>
                  </button>
                  <input
                    ref={fileInputRef}
                    id="ai-studio-file-input"
                    type="file"
                    accept={
                      selectedInputKind === "image"
                        ? "image/*"
                        : selectedInputKind === "video"
                        ? "video/*"
                        : "audio/*"
                    }
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  </>

                  {selectedInputKind !== "video" && (
                    <button
                      onClick={() => handleLoadSampleMedia(selectedTool.category)}
                      className="flex flex-col items-center justify-center p-4 rounded-2xl border border-border hover:border-primary/50 bg-card hover:bg-secondary/40 transition-colors text-center"
                    >
                      <Sparkles className="w-6 h-6 text-amber-500 mb-1.5" />
                      <span className="text-xs font-bold text-foreground">{en ? "Use Sample" : "ملف تجريبي"}</span>
                      <span className="text-[9px] text-muted-foreground mt-0.5">
                        {en ? "Quick 1-click test" : "تجربة فورية بنقرة واحدة"}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Tool Specific Config Options */}
            {selectedTool.actionName === "upscale" && (
              <div className="mb-5 p-3 rounded-2xl bg-secondary/30 border border-border">
                <label className="block text-xs font-bold text-foreground mb-2">
                  {en ? "Upscale Factor:" : "معامل التكبير:"}
                </label>
                <div className="flex gap-2">
                  {[2, 4].map((factor) => (
                    <button
                      key={factor}
                      onClick={() => setUpscaleFactor(factor)}
                      className={`flex-1 py-2 rounded-xl text-xs font-bold border transition-all ${
                        upscaleFactor === factor
                          ? "bg-primary text-primary-foreground border-primary shadow-sm"
                          : "bg-card border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {factor}x Resolution
                    </button>
                  ))}
                </div>
              </div>
            )}

            {selectedTool.actionName === "enhance" && (
              <div className="mb-5 p-3.5 rounded-2xl bg-secondary/30 border border-border space-y-3.5">
                {/* Denoise slider */}
                <div>
                  <div className="flex justify-between text-xs font-bold text-foreground mb-1.5">
                    <span>{en ? "Adaptive Bilateral Denoise:" : "تنقية النويز والحبيبات:"}</span>
                    <span className="font-mono text-primary">{Math.round(denoiseIntensity * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min="0.1"
                    max="1.0"
                    step="0.05"
                    value={denoiseIntensity}
                    onChange={(e) => setDenoiseIntensity(parseFloat(e.target.value))}
                    className="w-full accent-primary cursor-pointer"
                  />
                </div>

                {/* Dynamic Contrast slider */}
                <div>
                  <div className="flex justify-between text-xs font-bold text-foreground mb-1.5">
                    <span>{en ? "Dynamic Contrast & HDR:" : "التباين وديناميكية الألوان:"}</span>
                    <span className="font-mono text-primary">{Math.round(contrastBoost * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min="0.1"
                    max="1.0"
                    step="0.05"
                    value={contrastBoost}
                    onChange={(e) => setContrastBoost(parseFloat(e.target.value))}
                    className="w-full accent-primary cursor-pointer"
                  />
                </div>

                {/* Detail Sharpening slider */}
                <div>
                  <div className="flex justify-between text-xs font-bold text-foreground mb-1.5">
                    <span>{en ? "Detail & Texture Sharpening:" : "توضيح التفاصيل والحواف:"}</span>
                    <span className="font-mono text-primary">{Math.round(detailSharpen * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min="0.0"
                    max="1.0"
                    step="0.05"
                    value={detailSharpen}
                    onChange={(e) => setDetailSharpen(parseFloat(e.target.value))}
                    className="w-full accent-primary cursor-pointer"
                  />
                </div>

                {/* Face Restoration toggle */}
                <div className="flex items-center justify-between pt-1 border-t border-border/50">
                  <div>
                    <span className="text-xs font-bold text-foreground block">
                      {en ? "Facial Detail Polish" : "ترميم ملامح الوجوه"}
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      {en ? "Auto detect portrait faces & refine features" : "كشف الوجوه تلقائياً وتوضيح الملامح"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEnableFaceRestore(!enableFaceRestore)}
                    className={`w-11 h-6 rounded-full transition-colors relative p-0.5 ${
                      enableFaceRestore ? "bg-primary" : "bg-muted"
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white transition-transform ${
                        enableFaceRestore ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>
              </div>
            )}

            {selectedTool.category === "audio" && selectedTool.actionName !== "extract-audio" && (
              <div className="mb-5 p-3.5 rounded-2xl bg-secondary/30 border border-border space-y-3.5">
                {/* Denoise toggle + intensity */}
                <div className="flex items-center justify-between">
                  <div className="me-3">
                    <span className="text-xs font-bold text-foreground block">
                      {en ? "Spectral Denoise" : "تنقية الضوضاء الطيفية"}
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      {en ? "Remove hiss, hum and room noise" : "إزالة الهسيس والطنين وضوضاء الغرفة"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAudioDenoise(!audioDenoise)}
                    className={`w-11 h-6 shrink-0 rounded-full transition-colors relative p-0.5 ${
                      audioDenoise ? "bg-primary" : "bg-muted"
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white transition-transform ${
                        audioDenoise ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                {audioDenoise && (
                  <div>
                    <div className="flex justify-between text-xs font-bold text-foreground mb-1.5">
                      <span>{en ? "Denoise Intensity:" : "شدة التنقية:"}</span>
                      <span className="font-mono text-primary">{Math.round(denoiseIntensity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min="0.1"
                      max="1.0"
                      step="0.05"
                      value={denoiseIntensity}
                      onChange={(e) => setDenoiseIntensity(parseFloat(e.target.value))}
                      className="w-full accent-primary cursor-pointer"
                    />
                  </div>
                )}

                {/* Stem separation mode */}
                <div className="pt-3 border-t border-border/50">
                  <span className="text-xs font-bold text-foreground block mb-2">
                    {en ? "Stem Separation:" : "فصل المسارات:"}
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: "none", ar: "بدون فصل", en: "None" },
                        { id: "extract-vocals", ar: "استخراج الغناء", en: "Vocals only" },
                        { id: "instrumental", ar: "استخراج الموسيقى", en: "Instrumental only" },
                        { id: "remove-music", ar: "إزالة الموسيقى", en: "Remove music" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setAudioSeparationMode(opt.id)}
                        className={`py-2 px-2 rounded-xl text-[11px] font-bold border transition-all ${
                          audioSeparationMode === opt.id
                            ? "bg-primary text-primary-foreground border-primary shadow-sm"
                            : "bg-card border-border text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {en ? opt.en : opt.ar}
                      </button>
                    ))}
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-2 leading-relaxed">
                    {en
                      ? "Stem separation uses center-channel and formant processing, not a generative model. Drums/bass split is approximate."
                      : "فصل المسارات يعتمد على معالجة رقمية للقناة المركزية والفورمانت وليس نموذجاً توليدياً. فصل الإيقاع والباس تقريبي."}
                  </p>
                </div>
              </div>
            )}

            {/* Progress Container powered by AIProgressManager & VideoJobManager */}
            {processing && currentProgress && (
              <div className="mb-5 p-4 rounded-2xl bg-secondary border border-border animate-fade-in">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <RefreshCw className="w-4 h-4 text-primary animate-spin" />
                    <span className="text-xs font-bold text-foreground">
                      {currentProgress.currentStage || (en ? "Processing..." : "جاري المعالجة...")}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-mono font-extrabold text-primary">
                      {currentProgress.percentage}%
                    </span>
                    {selectedTool?.category === "video" && (
                      <button
                        type="button"
                        onClick={() => {
                          VideoJobManager.getInstance().cancelActiveJob();
                          setProcessing(false);
                          toast(en ? "Video processing cancelled" : "تم إلغاء معالجة الفيديو");
                        }}
                        className="px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 text-[11px] font-bold flex items-center gap-1 transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>{en ? "Cancel" : "إلغاء"}</span>
                      </button>
                    )}
                  </div>
                </div>
                {activeVideoJob && activeVideoJob.totalFrames > 0 && (
                  <div className="flex items-center justify-between text-[10px] text-muted-foreground font-mono mb-2">
                    <span>
                      {en ? "Frame:" : "الإطار:"} {activeVideoJob.currentFrame} / {activeVideoJob.totalFrames} ({activeVideoJob.fps} fps)
                    </span>
                    <span>
                      {en ? "ETA:" : "المتبقي:"} ~{activeVideoJob.etaSeconds}s
                    </span>
                  </div>
                )}
                <div className="w-full h-2 rounded-full bg-background overflow-hidden">
                  <div
                    className="h-full gradient-primary transition-all duration-300"
                    style={{ width: `${currentProgress.percentage}%` }}
                  />
                </div>
              </div>
            )}

            {/* Result Preview Section */}
            {resultData && (
              <div className="mb-5 p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 animate-fade-in">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2 text-emerald-500">
                    <CheckCircle2 className="w-5 h-5" />
                    <span className="text-xs font-bold">
                      {selectedTool.actionName === "extract-audio"
                        ? (en ? "Audio Extracted!" : "تم استخراج الصوت!")
                        : (en ? "Processing Completed!" : "تمت المعالجة بنجاح!")}
                    </span>
                  </div>
                  {resultData.executionTimeMs !== undefined && (
                    <span className="text-[10px] font-mono text-muted-foreground">
                      Time: {resultData.executionTimeMs}ms
                    </span>
                  )}
                </div>

                {/* Preview Outputs */}
                {resultData.outputImageBase64OrUrl && (
                  <div className="space-y-3">
                    {inputMedia?.url ? (
                      <div className="h-72 rounded-2xl overflow-hidden border border-border">
                        <ImagePreviewEngine
                          {...({} as any)}
                          originalUrl={inputMedia.url}
                          processedUrl={resultData.outputImageBase64OrUrl}
                          isTransparent={selectedTool.actionName === "remove-background"}
                          className="h-full w-full"
                        />
                      </div>
                    ) : (
                      <div className="relative rounded-xl overflow-hidden border border-border max-h-60 flex items-center justify-center bg-black/40">
                        <img
                          src={resultData.outputImageBase64OrUrl}
                          alt=""
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.style.display = "none";
                          }}
                          className="max-h-60 object-contain"
                        />
                      </div>
                    )}
                    {selectedTool.actionName === "remove-background" && (
                      <button
                        type="button"
                        onClick={() => setShowMaskEditorModal(true)}
                        className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow"
                      >
                        <Brush className="w-4 h-4" />
                        <span>{en ? "Open Smart Mask Editor & Backgrounds" : "فتح محرر القناع وتخصيص الخلفيات"}</span>
                      </button>
                    )}
                    <button
                      onClick={async () => {
                        try {
                          const res = await fetch(resultData.outputImageBase64OrUrl);
                          const blob = await res.blob();
                          const { saveImageToGallery } = await import("@/services/NativeService");
                          await saveImageToGallery(blob, `Vireon_AI_${selectedTool.actionName}.png`);
                          toast.success(en ? "Image saved to gallery!" : "تم حفظ الصورة في الاستوديو!");
                        } catch (err) {
                          toast.error(en ? "Failed to save image" : "فشل حفظ الصورة");
                        }
                      }}
                      className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow"
                    >
                      <Download className="w-4 h-4" />
                      {en ? "Save to Gallery" : "حفظ في الاستوديو"}
                    </button>
                  </div>
                )}

                {resultData.outputVideoBase64OrUrl && (
                  <div className="space-y-3">
                    {/* Background selector for video cutout */}
                    {selectedTool.actionName === "video-bg-removal" && (
                      <div className="flex items-center justify-between p-2 rounded-xl bg-secondary/50 border border-border">
                        <span className="text-[11px] font-bold text-foreground">
                          {en ? "Preview Background:" : "خلفية المعاينة:"}
                        </span>
                        <div className="flex gap-1.5">
                          {[
                            { id: "checkerboard", label: en ? "Grid" : "شبكة", icon: "🏁" },
                            { id: "black", label: en ? "Black" : "أسود", color: "#000" },
                            { id: "green", label: en ? "Green" : "كروما", color: "#00ff00" },
                            { id: "white", label: en ? "White" : "أبيض", color: "#fff" },
                          ].map((b) => (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => setVideoBgMode(b.id as any)}
                              className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition-all ${
                                videoBgMode === b.id
                                  ? "bg-primary text-primary-foreground border-primary"
                                  : "bg-card border-border text-muted-foreground hover:text-foreground"
                              }`}
                            >
                              {b.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Verified Real Video AI Preview Player */}
                    <VideoAIPreviewPlayer
                      src={resultData.outputVideoBase64OrUrl}
                      videoBgMode={videoBgMode}
                      en={en}
                    />

                    {/* Stats pills */}
                    <div className="flex flex-wrap gap-1.5 text-[10px] font-mono text-muted-foreground">
                      {resultData.width && resultData.height && (
                        <span className="px-2 py-0.5 rounded-md bg-secondary border border-border">
                          📐 {resultData.width}x{resultData.height}
                        </span>
                      )}
                      {resultData.fps && (
                        <span className="px-2 py-0.5 rounded-md bg-secondary border border-border">
                          ⚡ {resultData.fps} FPS
                        </span>
                      )}
                      {resultData.durationSeconds && (
                        <span className="px-2 py-0.5 rounded-md bg-secondary border border-border">
                          ⏱️ {resultData.durationSeconds.toFixed(1)}s
                        </span>
                      )}
                      {resultData.appliedEngine && (
                        <span className="px-2 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/20">
                          ⚙️ {resultData.appliedEngine}
                        </span>
                      )}
                    </div>

                    {/* Action buttons */}
                    <div className="flex gap-2">
                      <a
                        href={resultData.outputVideoBase64OrUrl}
                        download={`Vireon_AI_${selectedTool.actionName}.${
                          resultData.mimeType?.includes("webm") ? "webm" : "mp4"
                        }`}
                        className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow"
                      >
                        <Download className="w-4 h-4" />
                        {en ? "Download Processed Video" : "تنزيل الفيديو المعالج"}
                      </a>

                      {onOpenVideoEditor && (
                        <button
                          type="button"
                          onClick={() => onOpenVideoEditor(resultData.outputVideoBase64OrUrl)}
                          className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow"
                        >
                          <Video className="w-4 h-4" />
                          <span>{en ? "Open in Editor" : "فتح في المحرر"}</span>
                        </button>
                      )}
                    </div>
                    <button
                      onClick={async () => {
                        try {
                          const res = await fetch(resultData.outputVideoBase64OrUrl);
                          const blob = await res.blob();
                          const { saveVideoToGallery } = await import("@/services/NativeService");
                          await saveVideoToGallery(blob, `Vireon_AI_${selectedTool.actionName}.mp4`);
                          toast.success(en ? "Video saved to gallery!" : "تم حفظ الفيديو في الاستوديو!");
                        } catch (err) {
                          toast.error(en ? "Failed to save video" : "فشل حفظ الفيديو");
                        }
                      }}
                      className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow"
                    >
                      <Download className="w-4 h-4" />
                      {en ? "Save to Gallery" : "حفظ في الاستوديو"}
                    </button>
                  </div>
                )}

                {resultData.extractedAudioUrl && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-background/60 border border-emerald-500/25">
                      <div className="flex items-center gap-2 min-w-0">
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-[11px] font-bold text-foreground truncate">
                            {resultData.extractedAudioTitle || (en ? "Extracted audio" : "الصوت المستخرج")}
                          </p>
                          <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">
                            {resultData.extractedAudioSaved
                              ? en
                                ? "Saved to your Music library"
                                : "تم حفظه في مكتبة الموسيقى"
                              : en
                              ? "Ready for this session — not saved to library"
                              : "جاهز لهذه الجلسة — غير محفوظ في المكتبة"}
                          </p>
                        </div>
                      </div>
                      {resultData.extractedAudioTrackId && !resultData.extractedAudioSaved && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!pendingExtractedAudio) {
                              toast.error(en ? "Extracted audio is no longer available" : "الصوت المستخرج غير متاح الآن");
                              return;
                            }
                            try {
                              const saved = await saveExtractedAudioToLibrary(pendingExtractedAudio);
                              if (saved.persisted) {
                                setPendingExtractedAudio(saved);
                                setResultData((prev: any) =>
                                  prev
                                    ? {
                                        ...prev,
                                        extractedAudioUrl: saved.playableUrl,
                                        extractedAudioTrackId: saved.track.id,
                                        extractedAudioSaved: true,
                                      }
                                    : prev
                                );
                                toast.success(
                                  en
                                    ? "Extracted audio saved to your library"
                                    : "تم حفظ الصوت المستخرج في مكتبتك"
                                );
                              } else {
                                toast.error(
                                  en
                                    ? "Could not save the extracted audio on this device"
                                    : "تعذر حفظ الصوت المستخرج على هذا الجهاز"
                                );
                              }
                            } catch {
                              toast.error(en ? "Could not save the extracted audio" : "تعذر حفظ الصوت المستخرج");
                            }
                          }}
                          className="shrink-0 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold flex items-center gap-1"
                          title={en ? "Save to library" : "حفظ في المكتبة"}
                          aria-label={en ? "Save to library" : "حفظ في المكتبة"}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{en ? "Save to library" : "حفظ في المكتبة"}</span>
                        </button>
                      )}
                      {resultData.extractedAudioTrackId && resultData.extractedAudioSaved && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await removeSavedMusicTrack(resultData.extractedAudioTrackId);
                              setPendingExtractedAudio(null);
                              setResultData(null);
                              toast.success(
                                en ? "Extracted audio removed from your library" : "تم مسح الصوت المستخرج من مكتبتك"
                              );
                            } catch {
                              toast.error(en ? "Could not remove the track" : "تعذر مسح المقطع");
                            }
                          }}
                          className="shrink-0 p-2 rounded-lg text-rose-500 hover:bg-rose-500/10 transition-colors"
                          title={en ? "Remove from library" : "مسح من المكتبة"}
                          aria-label={en ? "Remove from library" : "مسح من المكتبة"}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    <audio src={resultData.extractedAudioUrl} controls className="w-full" />
                    <button
                      onClick={async () => {
                        try {
                          const res = await fetch(resultData.extractedAudioUrl);
                          const blob = await res.blob();
                          const { saveAudioToGallery } = await import("@/services/NativeService");
                          await saveAudioToGallery(
                            blob,
                            resultData.extractedAudioFileName || "Vireon_Extracted_Audio.wav"
                          );
                          toast.success(en ? "Audio saved to Music folder!" : "تم حفظ المقطع في مجلد الموسيقى!");
                        } catch (err) {
                          toast.error(en ? "Failed to save audio" : "فشل حفظ المقطع الصوتي");
                        }
                      }}
                      className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow"
                    >
                      <Download className="w-4 h-4" />
                      {en ? "Save to Music" : "حفظ في الموسيقى"}
                    </button>
                  </div>
                )}

                {resultData.enhancedAudioUrlOrBase64 && (
                  <div className="space-y-2">
                    <audio src={resultData.enhancedAudioUrlOrBase64} controls className="w-full" />
                    <button
                      onClick={async () => {
                        try {
                          const res = await fetch(resultData.enhancedAudioUrlOrBase64);
                          const blob = await res.blob();
                          const { saveAudioToGallery } = await import("@/services/NativeService");
                          await saveAudioToGallery(blob, `Vireon_AI_${selectedTool.actionName}.wav`);
                          toast.success(en ? "Audio saved to Music folder!" : "تم حفظ المقطع في مجلد الموسيقى!");
                        } catch (err) {
                          toast.error(en ? "Failed to save audio" : "فشل حفظ المقطع الصوتي");
                        }
                      }}
                      className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow"
                    >
                      <Download className="w-4 h-4" />
                      {en ? "Save to Music" : "حفظ في الموسيقى"}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex gap-2">
              <button
                onClick={handleRunTool}
                disabled={processing || !inputMedia}
                className="flex-1 py-3 rounded-2xl gradient-primary text-primary-foreground font-bold text-xs shadow-lg glow-primary-sm disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 active:scale-95 transition-transform"
              >
                {processing ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>{en ? "Processing..." : "جاري المعالجة بالذكاء الاصطناعي..."}</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="w-4 h-4" />
                    <span>{en ? "Run AI Tool" : "بدء المعالجة بالذكاء الاصطناعي"}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Background Removal Full Mask Editor Modal */}
      {showMaskEditorModal && resultData?.outputImageBase64OrUrl && inputMedia?.url && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-md">
          <div className="relative w-full max-w-5xl h-[94vh] sm:h-[90vh] bg-slate-950 border border-slate-800 rounded-2xl sm:rounded-3xl shadow-2xl overflow-hidden">
            <BackgroundRemovalResult
              originalImageUrl={inputMedia.url}
              resultDataUrl={resultData.outputImageBase64OrUrl}
              originalWidth={resultData.width || 1080}
              originalHeight={resultData.height || 1080}
              executionTimeMs={resultData.executionTimeMs}
              onApply={(finalDataUrl) => {
                setResultData((prev: any) => ({
                  ...prev,
                  outputImageBase64OrUrl: finalDataUrl,
                }));
                setShowMaskEditorModal(false);
                toast.success(en ? "Mask changes applied!" : "تم اعتماد تعديلات القناع بنجاح!");
              }}
              onClose={() => setShowMaskEditorModal(false)}
            />
          </div>
        </div>
      )}
      {/* Background Active Video Job Floating Banner */}
      {activeVideoJob && !selectedTool && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 w-11/12 max-w-lg p-3.5 rounded-2xl bg-card/95 border border-primary/40 shadow-2xl backdrop-blur-md flex items-center justify-between gap-3 animate-in slide-in-from-bottom duration-300">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-primary/10 flex items-center justify-center text-primary shrink-0">
              <RefreshCw className="w-4 h-4 animate-spin" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-foreground truncate">
                {activeVideoJob.stageMessage || (en ? "Processing Video AI in Background..." : "جاري معالجة الفيديو بالخلفية...")}
              </p>
              <p className="text-[10px] text-muted-foreground font-mono">
                {activeVideoJob.progress}% ({activeVideoJob.currentFrame}/{activeVideoJob.totalFrames} frames) ~{activeVideoJob.etaSeconds}s
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => {
                const tool = AI_STUDIO_TOOLS.find(
                  (t) => t.id === activeVideoJob.toolId || t.actionName === activeVideoJob.actionName || (t.category === "video" && activeVideoJob.taskType.includes("video"))
                );
                if (tool) {
                  setSelectedTool(tool);
                  if (activeVideoJob.inputMediaUrl) {
                    replaceInputMedia({ url: activeVideoJob.inputMediaUrl, name: activeVideoJob.inputMediaName || "video_input.mp4" });
                  }
                }
              }}
              className="px-3 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-bold hover:opacity-90 transition-opacity"
            >
              {en ? "View" : "عرض"}
            </button>
            <button
              onClick={() => {
                VideoJobManager.getInstance().cancelActiveJob();
                toast(en ? "Video job cancelled" : "تم إلغاء مهمة الفيديو");
              }}
              className="p-1.5 rounded-xl bg-muted hover:bg-rose-500/20 text-muted-foreground hover:text-rose-500 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Phase 10: Local AI Lab & Real Model Runtime Modal */}
      <LocalAILabModal
        isOpen={showLocalAILab}
        onClose={() => setShowLocalAILab(false)}
        onOpenPhotoEditor={onOpenPhotoEditor}
      />
    </div>
  );
};

export default AIStudioScreen;
