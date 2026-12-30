import { useRef, useState, useEffect, useMemo } from "react";
import { useMedia } from "@/context/MediaContext";
import { Upload, Music2, Sparkles, Mic, Wand2, X, Loader2, Activity, Scissors, Plus, Check, Play, Pause, Trash2, Image as ImageIcon, Link, Film, Clock, RotateCw, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { describeVideoAudioError } from "@/lib/extractVideoAudio";
import { extractVideoAudio, saveExtractedAudioToLibrary, type ExtractedVideoAudioResult } from "@/lib/extractAudioLibrary";
import { loadExtractedAudioTracks, removeExtractedAudioTrack } from "@/lib/extractedAudioLibrary";
import { analyzeBeats, analyzeBeatsFromUrl } from "@/lib/audioAnalysis";
import { reverseAudioUrl } from "@/lib/audioFx";
import { AUDIO_FX_OPTIONS, AUDIO_FX_GROUPS, findAudioFxOption } from "@/lib/audioFxOptions";
import { BUILTIN_TRACKS, BuiltinTrack, MUSIC_GENRE_LABELS, getGenreCoverImage, loadBundledMusicTracks, loadSavedMusicTracks, persistUploadedMusicTrack, removeSavedMusicTrack, generateSvgCoverFallback } from "@/lib/builtinMusic";
import { createFileMediaUrl, isNativePlatform, pickNativeMedia } from "@/lib/nativeMediaPick";
import { matchesAccept } from "@/lib/mediaValidation";
import { getLang } from "@/lib/i18n";
import { playSfx } from "@/lib/soundFx";
import { AIToolsPanel } from "@/components/editor/AIToolsPanel";
import type { ResolvedAudioSource } from "@/ai/audio/AudioSourceResolver";
import { analyzeDirectorVideo, describeUnderstanding, suggestFromUnderstanding } from "@/services/agent/videoUnderstanding";
import { runSmartBeatMontage } from "@/lib/autoMontage";
import type { DirectorUnderstanding } from "@/services/agent/types";
import { analyzeAudioTrack, type BeatAnalysisResult } from "@/lib/beatDetector";
import DraggableLibrarySheet from "./DraggableLibrarySheet";
import { SoundEffectLibrary } from "./SoundEffectLibrary";
import { getAudioDuration, type LibraryEffect } from "@/lib/audioLibrary";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

interface Props {
  open: boolean;
  onClose: () => void;
  currentTime: number;
}

const ALL_FX_OPTIONS = AUDIO_FX_OPTIONS;

const VoiceRecorderTab = ({ currentTime, addAudioTrack }: { currentTime: number; addAudioTrack: any }) => {
  const en = getLang() === "en";
  const [isRecording, setIsRecording] = useState(false);
  const [recordTime, setRecordTime] = useState(0);
  const [busy, setBusy] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioPeaksRef = useRef<number[]>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const timerRef = useRef<any>(null);

  useEffect(() => {
    if (!isRecording) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const analyser = analyserRef.current;
    if (!analyser) return;

    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    const drawMatrix = () => {
      animFrameRef.current = requestAnimationFrame(drawMatrix);
      analyser.getByteFrequencyData(dataArray);

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const numBars = 36;
      const gap = 3;
      const barWidth = Math.max(3, (canvas.width - (numBars - 1) * gap) / numBars);
      let x = 0;
      let totalVal = 0;

      for (let i = 0; i < numBars; i++) {
        const val = dataArray[i * 2] || 0;
        totalVal += val;
        const normH = val / 255;
        const barHeight = Math.max(4, normH * canvas.height * 0.85);

        const gradient = ctx.createLinearGradient(0, canvas.height, 0, canvas.height - barHeight);
        gradient.addColorStop(0, "#10b981");
        gradient.addColorStop(0.5, "#06b6d4");
        gradient.addColorStop(1, "#ec4899");

        ctx.fillStyle = gradient;
        ctx.shadowColor = "#06b6d4";
        ctx.shadowBlur = normH > 0.5 ? 10 : 3;

        ctx.beginPath();
        const yPos = canvas.height / 2 - barHeight / 2;
        ctx.roundRect(x, yPos, barWidth, barHeight, 3);
        ctx.fill();

        x += barWidth + gap;
      }

      const avg = totalVal / numBars / 255;
      audioPeaksRef.current.push(Math.round(avg * 100));
    };

    drawMatrix();

    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [isRecording]);

  const startRecording = async () => {
    try {
      setBusy(true);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);

      audioCtxRef.current = audioCtx;
      analyserRef.current = analyser;

      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];
      audioPeaksRef.current = [];

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      mediaRecorder.start(100);
      setIsRecording(true);
      setRecordTime(0);

      timerRef.current = setInterval(() => {
        setRecordTime((t) => t + 1);
      }, 1000);

      toast.success(en ? "Microphone active — start speaking!" : "الميكروفون نشط — ابدأ بالتحدث الآن!");
    } catch (err) {
      console.error("Microphone access error:", err);
      toast.error(en ? "Failed to access microphone" : "تعذر الوصول للميكروفون، تحقق من الصلاحيات");
    } finally {
      setBusy(false);
    }
  };

  const stopAndSaveRecording = () => {
    if (!mediaRecorderRef.current) return;

    mediaRecorderRef.current.onstop = () => {
      const blob = new Blob(audioChunksRef.current, { type: "audio/webm" });
      const voiceUrl = URL.createObjectURL(blob);
      const duration = Math.max(1, recordTime);

      addAudioTrack({
        name: en ? `Voice Record (${duration}s)` : `تسجيل صوتي (${duration}ث)`,
        url: voiceUrl,
        file: new File([blob], `voice_recording_${Date.now()}.webm`, { type: "audio/webm" }),
        start: currentTime,
        offset: 0,
        duration: duration,
        sourceDuration: duration,
        volume: 1.0,
        muted: false,
        fx: "none",
        color: "#10b981",
        kind: "voice",
        beats: audioPeaksRef.current.slice(-60),
      });

      toast.success(en ? "Voice track added to timeline!" : "تمت إضافة التسجيل الصوتي كمسار في الشريط الزمني بنجاح!");
      playSfx("success");
    };

    mediaRecorderRef.current.stop();
    if (timerRef.current) clearInterval(timerRef.current);
    if (audioCtxRef.current) audioCtxRef.current.close();
    setIsRecording(false);
    setRecordTime(0);
  };

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m < 10 ? "0" : ""}${m}:${s < 10 ? "0" : ""}${s}`;
  };

  return (
    <div className="space-y-4 p-2 text-center">
      <div className="relative w-full h-32 rounded-2xl bg-slate-950/90 border border-emerald-500/30 p-3 flex flex-col items-center justify-center overflow-hidden shadow-inner">
        <canvas ref={canvasRef} width={340} height={80} className="w-full h-20 object-contain z-10" />
        <div className="mt-2 flex items-center gap-2 text-xs font-mono font-bold z-10">
          <span className={`w-2.5 h-2.5 rounded-full ${isRecording ? "bg-red-500 animate-ping" : "bg-muted-foreground"}`} />
          <span className="text-emerald-400">{isRecording ? formatTime(recordTime) : (en ? "00:00 (Ready)" : "00:00 (جاهز للتسجيل)")}</span>
        </div>
        <div className="absolute inset-0 opacity-10 bg-[radial-gradient(#10b981_1px,transparent_1px)] [background-size:12px_12px] pointer-events-none" />
      </div>

      <div className="flex items-center justify-center gap-3">
        {!isRecording ? (
          <button
            disabled={busy}
            onClick={startRecording}
            className="px-6 py-3 rounded-2xl gradient-primary text-white font-bold text-xs flex items-center gap-2 shadow-lg hover:scale-105 active:scale-95 transition-all"
          >
            <Mic className="w-4 h-4 text-white" />
            <span>{en ? "Start Voice Recording" : "تسجيل صوت الشخص"}</span>
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <button
              onClick={stopAndSaveRecording}
              className="px-5 py-2.5 rounded-2xl bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-md hover:bg-emerald-600 transition-all active:scale-95"
            >
              <Check className="w-4 h-4" />
              <span>{en ? "Save & Insert to Track" : "إضافة لمسار الصوت بالخط الزمني"}</span>
            </button>
            <button
              onClick={() => {
                if (mediaRecorderRef.current) mediaRecorderRef.current.stop();
                if (timerRef.current) clearInterval(timerRef.current);
                if (audioCtxRef.current) audioCtxRef.current.close();
                setIsRecording(false);
                setRecordTime(0);
                toast.info(en ? "Cancelled" : "تم الإلغاء");
              }}
              className="px-4 py-2.5 rounded-2xl bg-secondary text-muted-foreground font-bold text-xs hover:bg-secondary/80 transition-all"
            >
              {en ? "Cancel" : "إلغاء"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

interface PendingAudioAiResult {
  id: string;
  sources: Array<{ key: string; url: string }>;
  selectedKey: string;
  targetTrackId: string | null;
  resolvedSource: ResolvedAudioSource | null;
  noiseReductionDb: number;
  unchanged?: boolean;
  message?: string;
}

type AudioAiUndoEntry =
  | { id: string; kind: "track"; trackId: string; previousUrl: string }
  | {
      id: string;
      kind: "clip";
      clipId: string;
      previousProcessedAudioUrl?: string;
      previousMuteOriginalAudio?: boolean;
      linkedTrackId: string;
      linkedTrackExisted: boolean;
      previousLinkedTrackUrl?: string;
    }
  | { id: string; kind: "added-track"; trackId: string };

const AI_STEM_LABELS: Record<string, { ar: string; en: string }> = {
  result: { ar: "النتيجة", en: "Result" },
  vocals: { ar: "الغناء", en: "Vocals" },
  instrumental: { ar: "الموسيقى", en: "Instrumental" },
  drums: { ar: "الإيقاع", en: "Drums" },
  bass: { ar: "البيز", en: "Bass" },
  other: { ar: "أخرى", en: "Other" },
};

const MusicPanel = ({ open, onClose, currentTime }: Props) => {
  const { media, clips, overlays, audioTracks, setClips, addFiles, addAudioTrack, updateAudioTrack, removeAudioTrack, splitClipsAtBeats, audioBeats, setAudioBeats, selectedAudioTrackId, setSelectedAudioTrackId, videoMuted, setVideoMuted, videoVolume, setVideoVolume, videoAudioFx, setVideoAudioFx, totalDuration } = useMedia();
  const [tab, setTab] = useState<"music" | "record" | "sfx" | "fx" | "beat" | "ai">("music");
  const [fxTarget, setFxTarget] = useState<string>("video");
  const [pendingAudioAi, setPendingAudioAi] = useState<PendingAudioAiResult | null>(null);
  const [audioAiUndoStack, setAudioAiUndoStack] = useState<AudioAiUndoEntry[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  const videoPickRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [pendingExtracted, setPendingExtracted] = useState<ExtractedVideoAudioResult[]>([]);
  const [beatProgress, setBeatProgress] = useState(0);
  const [beatProgressText, setBeatProgressText] = useState("");
  const [beatDensity, setBeatDensity] = useState<1 | 2 | 4>(1);
  const [beatThreshold, setBeatThreshold] = useState<number>(3);
  const [beatMode, setBeatMode] = useState<"grid" | "raw">("grid");
  const [pendingCoverUrl, setPendingCoverUrl] = useState<string | null>(null);
  const [beatDurationPreset, setBeatDurationPreset] = useState<"auto" | "15" | "30" | "60" | "custom">("auto");
  const [customBeatDuration, setCustomBeatDuration] = useState<number>(30);
  const [understanding, setUnderstanding] = useState<DirectorUnderstanding | null>(null);
  const [understandingBusy, setUnderstandingBusy] = useState(false);
  const en = getLang() === "en";

  // Filter video and photo media for multi-media beat selection
  const videoAndImageMedia = media.filter((m) => m.type === "video" || m.type === "image");
  const [selectedMediaIds, setSelectedMediaIds] = useState<string[]>([]);

  const activeAudioTrack = (selectedAudioTrackId ? audioTracks.find((t) => t.id === selectedAudioTrackId) : null) || audioTracks[0];

  // Selected media footage duration and active music track duration
  const targetMedia = videoAndImageMedia.filter((m) => selectedMediaIds.includes(m.id));
  const totalSelectedFootageDuration = targetMedia.reduce((acc, m) => acc + (m.duration || 5), 0);
  const activeMusicDuration = activeAudioTrack?.duration || 0;

  // Auto-calculated duration based on music length vs footage length:
  // if music is shorter than combined footage, use music's full duration;
  // if music is longer than available footage, use the shorter of the two.
  const autoCalculatedDuration = useMemo(() => {
    if (activeMusicDuration > 0 && totalSelectedFootageDuration > 0) {
      if (activeMusicDuration <= totalSelectedFootageDuration) {
        return activeMusicDuration;
      }
      return Math.min(activeMusicDuration, totalSelectedFootageDuration);
    }
    return activeMusicDuration > 0 ? activeMusicDuration : (totalSelectedFootageDuration > 0 ? totalSelectedFootageDuration : 15);
  }, [activeMusicDuration, totalSelectedFootageDuration]);

  const effectiveTargetDuration = useMemo(() => {
    if (beatDurationPreset === "auto") return autoCalculatedDuration;
    if (beatDurationPreset === "15") return 15;
    if (beatDurationPreset === "30") return 30;
    if (beatDurationPreset === "60") return 60;
    if (beatDurationPreset === "custom") return Math.max(3, customBeatDuration);
    return autoCalculatedDuration;
  }, [beatDurationPreset, autoCalculatedDuration, customBeatDuration]);

  // Estimated beat count within effective target duration
  const estimatedBeatsInTarget = useMemo(() => {
    const beatsList = activeAudioTrack?.beats || audioBeats || [];
    if (beatsList.length === 0) return 0;
    return beatsList.filter((b) => b <= effectiveTargetDuration).length;
  }, [activeAudioTrack?.beats, audioBeats, effectiveTargetDuration]);

  // Auto-sync selectedMediaIds when media items change
  useEffect(() => {
    const videoAndImg = media.filter((m) => m.type === "video" || m.type === "image");
    if (videoAndImg.length > 0) {
      setSelectedMediaIds((prev) => {
        const validPrev = prev.filter((id) => videoAndImg.some((m) => m.id === id));
        if (validPrev.length === 0) {
          return videoAndImg.map((m) => m.id);
        }
        return validPrev;
      });
    } else {
      setSelectedMediaIds([]);
    }
  }, [media]);

  // Music library state with iconic genre covers and audio preview player
  const [libraryTracks, setLibraryTracks] = useState<BuiltinTrack[]>(() => [...BUILTIN_TRACKS]);
  const [extractedTracks, setExtractedTracks] = useState<BuiltinTrack[]>([]);
  const [libraryView, setLibraryView] = useState<"music" | "extracted">("music");
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const audioPreviewRef = useRef<HTMLAudioElement | null>(null);
  const [musicQuery, setMusicQuery] = useState("");
  const [musicGenre, setMusicGenre] = useState("all");
  const filteredMusic = useMemo(() => {
    const q = musicQuery.toLowerCase().trim();
    return libraryTracks.filter((tr) => {
      const okGenre =
        musicGenre === "all" ||
        (musicGenre === "featured" ? tr.id.startsWith("original-") : tr.genre === musicGenre);
      if (!okGenre) return false;
      if (!q) return true;
      return `${tr.title} ${tr.titleEn} ${tr.artist || ""}`.toLowerCase().includes(q);
    });
  }, [libraryTracks, musicGenre, musicQuery]);
  const filteredExtracted = useMemo(() => {
    const q = musicQuery.toLowerCase().trim();
    if (!q) return extractedTracks;
    return extractedTracks.filter((tr) =>
      `${tr.title} ${tr.titleEn} ${tr.artist || ""} ${tr.sourceVideoName || ""}`.toLowerCase().includes(q)
    );
  }, [extractedTracks, musicQuery]);
  const displayedTracks = libraryView === "extracted" ? filteredExtracted : filteredMusic;
  useEffect(() => {
    if (!open || tab !== "music") { audioPreviewRef.current?.pause(); setPreviewingId(null); }
  }, [open, tab]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    Promise.all([loadBundledMusicTracks(), loadSavedMusicTracks(), loadExtractedAudioTracks()]).then(([bundledTracks, savedTracks, extracted]) => {
      if (!active) return;
      const map = new Map<string, BuiltinTrack>();
      [...bundledTracks, ...savedTracks].forEach((t) => map.set(t.id, t));
      setLibraryTracks(Array.from(map.values()));
      setExtractedTracks(extracted);
    }).catch(() => {
      if (active) setLibraryTracks([...BUILTIN_TRACKS]);
    });

    return () => {
      active = false;
      if (audioPreviewRef.current) {
        try {
          audioPreviewRef.current.pause();
          audioPreviewRef.current.removeAttribute("src");
          audioPreviewRef.current.load();
        } catch {}
        audioPreviewRef.current = null;
      }
    };
  }, [open]);

  const togglePreview = (tr: BuiltinTrack) => {
    playSfx("click");
    if (previewingId === tr.id) {
      if (audioPreviewRef.current) {
        try {
          audioPreviewRef.current.pause();
          audioPreviewRef.current.removeAttribute("src");
          audioPreviewRef.current.load();
        } catch {}
        audioPreviewRef.current = null;
      }
      setPreviewingId(null);
      return;
    }

    if (audioPreviewRef.current) {
      try {
        audioPreviewRef.current.pause();
        audioPreviewRef.current.removeAttribute("src");
        audioPreviewRef.current.load();
      } catch {}
      audioPreviewRef.current = null;
    }

    const a = new Audio(tr.url);
    a.volume = 0.85;
    a.onended = () => setPreviewingId(null);
    a.onerror = () => {
      toast.error(en ? "Failed to play audio preview" : "تعذر تشغيل الصوت المعاين");
      setPreviewingId(null);
    };
    audioPreviewRef.current = a;
    void a.play().then(() => setPreviewingId(tr.id)).catch(() => setPreviewingId(null));
  };

  const onCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (!matchesAccept(f, "image")) {
      toast.error(en ? "Please choose a valid image file" : "يرجى اختيار ملف صورة صالح");
      return;
    }
    if (f.size > 2 * 1024 * 1024) {
      toast.error(en ? "Cover image must be under 2 MB" : "يجب أن تكون صورة الغلاف أقل من 2 ميجابايت");
      return;
    }
    try {
      // Stored as a data URL so the library entry survives a reload.
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(f);
      });
      setPendingCoverUrl(dataUrl);
      toast.success(en ? "Cover image attached to the next uploaded track" : "تم ربط صورة الغلاف بالمسار التالي الذي ترفعه");
    } catch {
      toast.error(en ? "Failed to read the cover image" : "تعذر قراءة صورة الغلاف");
    }
  };

  if (!open) return null;

  const stopPreview = () => {
    if (previewingId) {
      if (audioPreviewRef.current) {
        try {
          audioPreviewRef.current.pause();
          audioPreviewRef.current.removeAttribute("src");
          audioPreviewRef.current.load();
        } catch {}
        audioPreviewRef.current = null;
      }
      setPreviewingId(null);
    }
  };

  const processUploadFile = async (f: File) => {
    if (!matchesAccept(f, "audio")) {
      toast.error(en ? "This file is not supported. Choose a valid audio file." : "الملف غير مدعوم. اختر ملف صوت صالح.");
      return;
    }
    setBusy(true);
    let tempUrl: string | null = null;
    try {
      const media = createFileMediaUrl(f);
      tempUrl = media.isBlob ? media.url : null;
      const dur = await getAudioDuration(media.url);
      const cleanTitle = f.name.replace(/\.[^/.]+$/, "");
      const iconicCover = pendingCoverUrl || getGenreCoverImage("other", cleanTitle);
      const anyFile = f as any;

      const newTrack: BuiltinTrack = {
        id: `track-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        title: cleanTitle,
        titleEn: cleanTitle,
        artist: en ? "Uploaded Track" : "أغنية مضافة",
        url: media.url,
        coverUrl: iconicCover,
        bpm: 120,
        duration: dur,
        genre: "other",
        color: "#a855f7",
        ...(anyFile.nativePath ? { nativePath: anyFile.nativePath as string } : {}),
        ...(anyFile.nativeUri ? { nativeUri: anyFile.nativeUri as string } : {}),
      };

      const { track: savedTrack, persisted } = await persistUploadedMusicTrack(newTrack, f);
      const savedTracks = await loadSavedMusicTracks();
      setLibraryTracks(persisted ? [...savedTracks, ...BUILTIN_TRACKS] : [newTrack, ...savedTracks, ...BUILTIN_TRACKS]);
      setPendingCoverUrl(null);

      addAudioTrack({
        name: cleanTitle,
        url: savedTrack.url || newTrack.url,
        file: f,
        coverUrl: iconicCover,
        start: currentTime,
        offset: 0,
        duration: dur,
        sourceDuration: dur,
        volume: 0.8,
        muted: false,
        fx: "none",
        color: "#a855f7",
        kind: "music",
      });
      if (persisted) {
        toast.success(en ? "Saved track to library and added to timeline" : "تمت إضافة الموسيقى للمكتبة والشريط الزمني");
      } else {
        toast.info(
          en
            ? "Track added to timeline (could not be saved to the library on this device)"
            : "تمت إضافة المقطع إلى الشريط الزمني (تعذر حفظه في المكتبة على هذا الجهاز)"
        );
      }
    } catch (err) {
      console.error(err);
      if (tempUrl && tempUrl.startsWith("blob:")) {
        try { URL.revokeObjectURL(tempUrl); } catch {}
      }
      toast.error(en ? "Could not read this audio file. Please try another one." : "تعذر قراءة ملف الصوت. يرجى تجربة ملف آخر.");
    } finally { setBusy(false); }
  };

  const onUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    await processUploadFile(f);
  };

  const onUploadClick = async () => {
    playSfx("click");
    if (!isNativePlatform()) {
      if (fileRef.current) {
        fileRef.current.value = "";
        fileRef.current.click();
      }
      return;
    }
    const result = await pickNativeMedia("audio", false);
    if (result.status === "cancelled") return;
    if (result.status === "error") {
      toast.error(en ? "Could not open the file picker. Please try again." : "تعذر فتح منتقي الملفات. حاول مرة أخرى.");
      if (fileRef.current) {
        fileRef.current.value = "";
        fileRef.current.click();
      }
      return;
    }
    if (result.files[0]) await processUploadFile(result.files[0]);
  };

  const handleRemoveSavedTrack = async (tr: BuiltinTrack) => {
    if (previewingId === tr.id) stopPreview();
    try {
      if (extractedTracks.some((t) => t.id === tr.id)) {
        const remaining = await removeExtractedAudioTrack(tr.id);
        setExtractedTracks(remaining);
        toast.success(en ? "Extracted audio removed" : "تمت إزالة الصوت المستخرج");
        return;
      }
      const saved = await removeSavedMusicTrack(tr.id);
      setLibraryTracks([...saved, ...BUILTIN_TRACKS]);
      toast.success(en ? "Track removed from library" : "تمت إزالة المقطع من المكتبة");
    } catch {
      toast.error(en ? "Could not remove the track" : "تعذرت إزالة المقطع");
    }
  };

  const onAddBuiltin = async (track: BuiltinTrack) => {
    setBusy(true);
    try {
      audioPreviewRef.current?.pause();
      setPreviewingId(null);
      const dur = track.duration || await getAudioDuration(track.url);
      const coverUrl = track.coverUrl || getGenreCoverImage(track.genre, track.title);
      addAudioTrack({
        name: getLang() === "en" ? track.titleEn : track.title,
        url: track.url,
        coverUrl,
        start: currentTime,
        offset: 0,
        duration: dur,
        sourceDuration: dur,
        volume: 0.8,
        muted: false,
        fx: "none",
        color: track.color,
        kind: "music",
      });
      toast.success(getLang() === "en" ? "Track added" : "تمت إضافة المقطع");
    } catch (e) {
      console.error(e);
      toast.error(getLang() === "en" ? "Failed to add track" : "فشل إضافة المقطع");
    } finally {
      setBusy(false);
    }
  };

  const addExtractedResultToTimeline = (result: ExtractedVideoAudioResult) => {
    addAudioTrack({
      name: result.title,
      url: result.playableUrl,
      file: result.file,
      coverUrl: result.coverUrl,
      start: currentTime,
      offset: 0,
      duration: result.duration,
      sourceDuration: result.duration,
      volume: 0.9,
      muted: false,
      fx: "none",
      color: "#10b981",
      kind: "video-audio",
    });
  };

  const extractPickedPhoneVideo = async (file: File | null | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const result = await extractVideoAudio({
        source: { file },
        sourceVideoName: file.name || "video",
        en,
        color: "#10b981",
      });
      addExtractedResultToTimeline(result);
      setPendingExtracted((prev) => [...prev, result]);
      playSfx("success");
      toast.success(
        en
          ? `Audio extracted from ${file.name || "video"} — added to timeline`
          : `تم استخراج الصوت من ${file.name || "الفيديو"} وإضافته إلى الشريط الزمني`
      );
    } catch (err) {
      console.error("Extract audio from picked video failed:", file.name, err);
      toast.error(describeVideoAudioError(err, en));
    } finally {
      setBusy(false);
    }
  };

  const onPickVideoFromPhone = async () => {
    playSfx("click");
    if (isNativePlatform()) {
      const picked = await pickNativeMedia("video", false);
      if (picked.status === "cancelled") return;
      if (picked.status === "error") {
        toast.error(en ? "Could not open your video picker" : "تعذر فتح منتقي الفيديو");
        return;
      }
      await extractPickedPhoneVideo(picked.files[0]);
      return;
    }
    if (videoPickRef.current) {
      videoPickRef.current.value = "";
      videoPickRef.current.click();
    }
  };

  const onVideoFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    e.target.value = "";
    await extractPickedPhoneVideo(file);
  };

  const onSaveExtractedToLibrary = async () => {
    if (!pendingExtracted.length) return;
    setBusy(true);
    let savedCount = 0;
    let failedCount = 0;
    const remaining: ExtractedVideoAudioResult[] = [];
    try {
      for (const item of pendingExtracted) {
        try {
          const saved = await saveExtractedAudioToLibrary(item);
          if (saved.persisted) {
            savedCount++;
          } else {
            failedCount++;
            remaining.push(saved);
          }
        } catch (err) {
          console.error("Save extracted audio failed:", item.title, err);
          failedCount++;
          remaining.push(item);
        }
      }
      setPendingExtracted(remaining);
      if (savedCount > 0) {
        try {
          setExtractedTracks(await loadExtractedAudioTracks());
        } catch {
          /* keep pending list; the user can retry */
        }
        setLibraryView("extracted");
        playSfx("success");
      }
      if (savedCount > 0 && failedCount === 0) {
        toast.success(
          en
            ? `Saved ${savedCount} extracted track${savedCount > 1 ? "s" : ""} to your library`
            : `تم حفظ ${savedCount} مقطع صوتي في مكتبتك`
        );
      } else if (savedCount > 0) {
        toast.info(
          en
            ? `Saved ${savedCount} track${savedCount > 1 ? "s" : ""}; ${failedCount} could not be saved on this device`
            : `تم حفظ ${savedCount} مقطع؛ تعذر حفظ ${failedCount} على هذا الجهاز`
        );
      } else {
        toast.error(
          en
            ? "Could not save extracted audio to your library on this device"
            : "تعذر حفظ الصوت المستخرج في المكتبة على هذا الجهاز"
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const onExtractFromVideo = async () => {
    const videos = media.filter((m) => m.type === "video");
    if (!videos.length) {
      toast.error(en ? "No videos found to extract audio from" : "لا يوجد فيديو لاستخراج صوته");
      return;
    }
    setBusy(true);
    let extracted = 0;
    let failed = 0;
    let lastError: unknown = null;
    try {
      for (const v of videos) {
        try {
          const result = await extractVideoAudio({
            source: {
              file: v.file,
              url: v.url,
              processedUrl: v.processedUrl,
              originalUrl: v.originalUrl,
              nativePath: v.nativePath,
              nativeUri: v.nativeUri,
            },
            sourceVideoName: v.name,
            en,
            color: "#10b981",
          });
          addExtractedResultToTimeline(result);
          setPendingExtracted((prev) => [...prev, result]);
          extracted++;
        } catch (err) {
          lastError = err;
          console.error("Extract video audio failed:", v.name, err);
          failed++;
        }
      }

      if (extracted > 0) {
        playSfx("success");
        if (failed === 0) {
          toast.success(
            en
              ? `Extracted ${extracted} audio track${extracted > 1 ? "s" : ""} — added to timeline`
              : `تم استخراج ${extracted} مقطع صوتي وإضافته إلى الشريط الزمني`
          );
        } else {
          toast.info(
            en
              ? `Extracted ${extracted} of ${videos.length} videos; ${failed} could not be read`
              : `تم استخراج صوت ${extracted} من ${videos.length} فيديو، وتعذر استخراج ${failed}`
          );
        }
      } else {
        toast.error(describeVideoAudioError(lastError, en));
      }
    } finally {
      setBusy(false);
    }
  };

  // Reverse Audio feature
  const onReverseAudioTrack = async (track: import("@/context/MediaContext").AudioTrackItem) => {
    setBusy(true);
    toast.info(en ? "Reversing audio track..." : "جاري عكس الصوت...");
    try {
      const { url, duration } = await reverseAudioUrl(track.url);
      addAudioTrack({
        name: `${track.name} (${en ? "Reversed 🔄" : "معكوس 🔄"})`,
        url,
        start: currentTime,
        offset: 0,
        duration,
        sourceDuration: duration,
        volume: track.volume || 1.0,
        muted: false,
        fx: track.fx || "none",
        color: "#ec4899",
        kind: track.kind || "music",
      });
      toast.success(en ? "Audio track reversed successfully!" : "تم عكس الصوت بنجاح وإضافته إلى مسار الصوت!");
      playSfx("success");
    } catch (e) {
      console.error(e);
      toast.error(en ? "Failed to reverse audio" : "فشل عكس الصوت، أعد المحاولة");
    } finally {
      setBusy(false);
    }
  };

  const onAddSfx = async (effect: LibraryEffect) => {
    setBusy(true);
    try {
      const { url, duration } = effect;
      addAudioTrack({
        name: en ? effect.titleEn : effect.title, url, start: currentTime, offset: 0,
        duration, sourceDuration: duration,
        volume: 0.8, muted: false, fx: "none",
        color: "#f59e0b", kind: "sfx",
      });
    } catch (e) { console.error(e); toast.error(en ? "Failed to add effect" : "فشل إضافة المؤثر"); }
    finally { setBusy(false); }
  };

  // Helper to run beat analysis on the active/selected audio track
  const analyzeCurrentAudioTrack = async () => {
    const t = activeAudioTrack;
    if (!t) return null;
    const info = t.file 
      ? await analyzeBeats(t.file, { threshold: beatThreshold, mode: beatMode }, (p) => setBeatProgress(Math.min(99, Math.round(p)))) 
      : await analyzeBeatsFromUrl(t.url, { threshold: beatThreshold, mode: beatMode }, (p) => setBeatProgress(Math.min(99, Math.round(p))));
    const step = beatDensity;
    const picked = info.beats.filter((_, i) => i % step === 0);
    const beatsOnTimeline = picked
      .filter((b) => b >= t.offset && b <= t.offset + t.duration)
      .map((b) => t.start + (b - t.offset))
      .filter((b) => b > 0 && b < totalDuration);

    // Save beats and bpm specifically to this track
    updateAudioTrack(t.id, { beats: beatsOnTimeline, bpm: info.bpm });

    return { info, beatsOnTimeline, track: t };
  };

  // 0. Pre-montage understanding: measure real frames and explain what was seen
  //    before cutting, with concrete suggestions from the measured values.
  const onAnalyzeFootage = async () => {
    const targets = targetMedia.length > 0 ? targetMedia : videoAndImageMedia;
    if (targets.length === 0) {
      toast.error(en ? "Add video or photos first" : "أضف فيديو أو صوراً أولاً");
      return;
    }
    setUnderstandingBusy(true);
    try {
      const result = await analyzeDirectorVideo(targets, []);
      setUnderstanding(result);
      if (!result.analyzed) {
        toast.error(
          en
            ? "The footage could not be analysed right now. Nothing was guessed."
            : "تعذر تحليل الفيديو حالياً. لم يتم تخمين أي نتيجة."
        );
      }
    } catch (e) {
      console.error(e);
      toast.error(en ? "Footage analysis failed" : "فشل تحليل الفيديو");
    } finally {
      setUnderstandingBusy(false);
    }
  };

  // 1. Detect & Show Beats on Timeline ONLY (No cutting)
  const onDetectBeatsOnly = async () => {
    const en = getLang() === "en";
    const t = activeAudioTrack;
    if (!t) { toast.error(en ? "Add music first" : "أضف موسيقى أولاً"); return; }
    setBusy(true);
    setBeatProgress(5);
    await new Promise((r) => setTimeout(r, 60));
    try {
      const res = await analyzeCurrentAudioTrack();
      if (res) {
        setAudioBeats(res.beatsOnTimeline);
        setSelectedAudioTrackId(res.track.id);
        toast.success(
          en
            ? `[${res.track.name}] BPM ≈ ${Number(res.info.bpm.toFixed(1))} — ${res.beatsOnTimeline.length} beats mapped to selected track`
            : `[${res.track.name}] BPM ≈ ${Number(res.info.bpm.toFixed(1))} — تم كشف ${res.beatsOnTimeline.length} ضربة وإظهارها على المسار المحدد فقط`
        );
      }
    } catch (e) {
      console.error(e);
      toast.error(en ? "Beat analysis failed" : "فشل تحليل الإيقاع");
    } finally {
      setBusy(false);
      setBeatProgress(0);
    }
  };

  // 2. Cut Selected Video Clips at Detected Beats with AI Smart Scene Selection
  const onCutAtBeats = async () => {
    const en = getLang() === "en";
    const t = activeAudioTrack;
    if (!t) { toast.error(en ? "Add music first" : "أضف موسيقى أولاً"); return; }

    const targetMedia = videoAndImageMedia.filter((m) => selectedMediaIds.includes(m.id));
    if (targetMedia.length === 0) {
      toast.error(en ? "Please select at least 1 video or photo clip" : "يرجى اختيار مقطع ميديا واحد على الأقل للتقطيع");
      return;
    }

    setBusy(true);
    setBeatProgress(5);
    setBeatProgressText(en ? "Starting AI moment analysis..." : "بدء تحليل المشاهد الذكي...");
    await new Promise((r) => setTimeout(r, 60));
    try {
      // Rich analysis (downbeats + musical sections), shifted onto the timeline, kept strictly local for montage.
      let richAnalysis: BeatAnalysisResult | undefined;
      try {
        setBeatProgressText(en ? "Analyzing music structure..." : "تحليل بنية الموسيقى...");
        const rich = await analyzeAudioTrack(t.url, {
          onProgress: (p) => {
            setBeatProgress(Math.max(5, Math.min(35, Math.round(5 + (p / 100) * 30))));
          },
        });
        if (rich) {
          const shift = (x: number) => t.start + (x - t.offset);
          const inRange = (x: number) => x >= t.offset && x <= t.offset + t.duration;
          const beats = rich.beats.filter((b) => inRange(b.time)).map((b) => ({ ...b, time: Number(shift(b.time).toFixed(3)) }));
          if (beats.length > 1) {
            richAnalysis = {
              ...rich,
              beats,
              beatTimes: beats.map((b) => b.time),
              downbeats: beats.filter((b) => b.isDownbeat).map((b) => b.time),
              strongBeats: beats.filter((b) => b.isStrong).map((b) => b.time),
              sections: rich.sections.filter((sc) => sc.end >= t.offset && sc.start <= t.offset + t.duration)
                .map((sc) => ({ ...sc, start: shift(Math.max(t.offset, sc.start)), end: shift(Math.min(t.offset + t.duration, sc.end)) })),
            };
          }
        }
      } catch (err) { console.warn("[MusicPanel] rich beat analysis failed", err); }

      let targetBeats = t.beats && t.beats.length > 0 ? t.beats : audioBeats;
      if (!targetBeats || targetBeats.length === 0) {
        if (richAnalysis?.beatTimes?.length) {
          targetBeats = richAnalysis.beatTimes;
        } else {
          setBeatProgressText(en ? "Detecting audio rhythm beats..." : "كشف إيقاع الموسيقى...");
          const info = t.file
            ? await analyzeBeats(t.file, { threshold: beatThreshold, mode: beatMode }, (p) => setBeatProgress(Math.max(35, Math.min(70, Math.round(35 + (p / 100) * 35)))))
            : await analyzeBeatsFromUrl(t.url, { threshold: beatThreshold, mode: beatMode }, (p) => setBeatProgress(Math.max(35, Math.min(70, Math.round(35 + (p / 100) * 35)))));
          const step = beatDensity;
          targetBeats = info.beats
            .filter((_, i) => i % step === 0)
            .filter((b) => b >= t.offset && b <= t.offset + t.duration)
            .map((b) => t.start + (b - t.offset))
            .filter((b) => b > 0 && b <= t.start + t.duration);
        }
      }

      if (targetBeats && targetBeats.length > 0) {
        const res = await runSmartBeatMontage({
          media: targetMedia,
          audioAnalysis: richAnalysis,
          beatTimes: targetBeats,
          targetDuration: effectiveTargetDuration,
          fastMode: true,
          onProgress: (info) => {
            setBeatProgress(info.percent);
            setBeatProgressText(en ? info.messageEn : info.messageAr);
          },
        });

        if (res.clips.length > 0) {
          setClips(res.clips);
          // Exception allowed: if the montage is shorter than the selected music track, trim the music track duration at the last beat
          const montageEnd = Number(res.totalDuration.toFixed(3));
          const newTrackDur = Math.max(0.5, Number((montageEnd - t.start).toFixed(3)));
          if (montageEnd > t.start && newTrackDur < t.duration - 0.05) {
            updateAudioTrack(t.id, {
              duration: newTrackDur,
            });
          }
          playSfx("success");
          const isRealAi = res.analysis?.visionEngine === "mediapipe";
          const aiBadge = isRealAi 
            ? (en ? " [⚡ Smart AI Vision]" : " [⚡ تحليل ذكي فائق]")
            : "";
          if ((res.analysis?.degradedSegments ?? 0) > 0) {
            toast.warning(en ? "Some videos couldn't be fully analyzed; their shot choice may be less accurate." : "بعض الفيديوهات ما تحللت بالكامل، فاختيار لقطاتها قد يكون أقل دقة.");
          }
          toast.success(
            en
              ? `Smart Cut complete! ${res.clips.length} cuts synchronized across ${targetMedia.length} clips (${res.totalDuration.toFixed(1)}s).${aiBadge}`
              : `تم التقطيع الذكي! ${res.clips.length} قطع متزامن عبر ${targetMedia.length} مقاطع بطول (${res.totalDuration.toFixed(1)} ثانية).${aiBadge}`
          );
        } else {
          toast.error(en ? "No valid segments generated" : "لم يتم توليد مقاطع صالحة");
        }
      } else {
        toast.error(en ? "No beats found to cut" : "لم يتم العثور على إيقاعات للتقطيع");
      }
    } catch (e) {
      console.error(e);
      toast.error(en ? "Auto-cut failed" : "فشل التقطيع التلقائي");
    } finally {
      setBusy(false);
      setBeatProgress(0);
      setBeatProgressText("");
    }
  };

  // ---- Audio AI result staging: preview first, apply/undo explicitly ----
  const handleAudioAiResult = (resData: any): boolean => {
    const primaryUrl =
      resData?.enhancedAudioUrlOrBase64 ||
      resData?.outputAudioBase64OrUrl ||
      resData?.stems?.vocals ||
      resData?.stems?.instrumental;
    if (typeof primaryUrl !== "string" || !primaryUrl) {
      toast.error(en ? "AI tool returned no playable audio" : "لم تُعد أداة الذكاء الاصطناعي صوتاً قابلاً للتشغيل");
      return false;
    }

    const sources: Array<{ key: string; url: string }> = [{ key: "result", url: primaryUrl }];
    const stems = resData?.stems;
    if (stems && typeof stems === "object") {
      for (const key of ["vocals", "instrumental", "drums", "bass", "other"]) {
        const url = stems[key];
        if (typeof url === "string" && url && !sources.some((s) => s.url === url)) {
          sources.push({ key, url });
        }
      }
    }

    const resolvedSource: ResolvedAudioSource | null = resData?.resolvedAudioSource || null;
    let targetTrackId: string | null = null;
    if (resolvedSource?.type === "clip-video-audio" && resolvedSource.associatedClipId) {
      targetTrackId = null;
    } else if (!resolvedSource || resolvedSource.type === "audio-track") {
      const targetTrack = audioTracks.find((t) => t.id === selectedAudioTrackId) || audioTracks[0];
      targetTrackId = targetTrack?.id || null;
    }

    setPendingAudioAi({
      id: `audio_ai_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sources,
      selectedKey: "result",
      targetTrackId,
      resolvedSource,
      noiseReductionDb: Number(resData?.metrics?.noiseReductionDb || 0),
      unchanged: Boolean(resData?.unchanged),
      message: typeof resData?.message === "string" ? resData.message : undefined,
    });
    return true;
  };

  const dismissPendingAudioAi = () => {
    playSfx("click");
    setPendingAudioAi(null);
  };

  const applyPendingAudioAi = (mode: "replace" | "add") => {
    if (!pendingAudioAi) return;
    const chosen =
      pendingAudioAi.sources.find((s) => s.key === pendingAudioAi.selectedKey) ||
      pendingAudioAi.sources[0];
    if (!chosen) return;
    playSfx("click");

    const resolvedSource = pendingAudioAi.resolvedSource;
    const upsertClipAudio = (clipId: string, url: string) => {
      const existingLinkedTrack = audioTracks.find((t) => t.clipId === clipId);
      const clip = clips.find((c) => c.id === clipId);
      const undo: AudioAiUndoEntry = {
        id: `undo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        kind: "clip",
        clipId,
        previousProcessedAudioUrl: clip?.processedAudioUrl,
        previousMuteOriginalAudio: clip?.muteOriginalAudio,
        linkedTrackId: existingLinkedTrack?.id || "",
        linkedTrackExisted: Boolean(existingLinkedTrack),
        previousLinkedTrackUrl: existingLinkedTrack?.url,
      };

      setClips((prev) => prev.map((c) => c.id === clipId ? { ...c, processedAudioUrl: url, muteOriginalAudio: true } : c));

      if (existingLinkedTrack) {
        undo.linkedTrackId = existingLinkedTrack.id;
        updateAudioTrack(existingLinkedTrack.id, { url, muted: false });
      } else {
        const newTrackId = addAudioTrack({
          name: en ? "Enhanced Video Audio" : "صوت الفيديو المعالج",
          url,
          start: resolvedSource?.start || 0,
          offset: resolvedSource?.offset || 0,
          duration: resolvedSource?.duration || totalDuration || 10,
          sourceDuration: resolvedSource?.duration || totalDuration || 10,
          volume: 1.0,
          muted: false,
          fx: "none",
          color: "#10b981",
          kind: "video-audio",
          clipId,
        });
        undo.linkedTrackId = newTrackId;
      }
      setAudioAiUndoStack((prev) => [...prev, undo]);
    };

    if (mode === "add") {
      const newTrackId = addAudioTrack({
        name: en ? "AI Processed Audio" : "صوت معالج بالذكاء الاصطناعي",
        url: chosen.url,
        start: resolvedSource?.start || currentTime,
        offset: 0,
        duration: resolvedSource?.duration || totalDuration || 10,
        sourceDuration: resolvedSource?.duration || totalDuration || 10,
        volume: 1.0,
        muted: false,
        fx: "none",
        color: "#8b5cf6",
        kind: resolvedSource?.type === "clip-video-audio" ? "video-audio" : "music",
      });
      setAudioAiUndoStack((prev) => [...prev, { id: `undo_${Date.now()}`, kind: "added-track", trackId: newTrackId }]);
      setPendingAudioAi(null);
      toast.success(en ? "Added as a new track — Undo is available." : "أضيف كمسار جديد — يمكنك التراجع.");
      return;
    }

    if (resolvedSource?.type === "clip-video-audio" && resolvedSource.associatedClipId) {
      upsertClipAudio(resolvedSource.associatedClipId, chosen.url);
      setPendingAudioAi(null);
      toast.success(en ? "Applied to the video clip's audio — Undo is available." : "طُبّق على صوت مقطع الفيديو — يمكنك التراجع.");
      return;
    }

    const targetTrack =
      (pendingAudioAi.targetTrackId
        ? audioTracks.find((t) => t.id === pendingAudioAi.targetTrackId)
        : null) ||
      audioTracks.find((t) => t.id === selectedAudioTrackId) ||
      audioTracks[0];
    if (targetTrack) {
      setAudioAiUndoStack((prev) => [
        ...prev,
        {
          id: `undo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          kind: "track",
          trackId: targetTrack.id,
          previousUrl: targetTrack.url,
        },
      ]);
      updateAudioTrack(targetTrack.id, { url: chosen.url });
      setPendingAudioAi(null);
      toast.success(en ? "Applied to the selected track — Undo is available." : "طُبّق على المسار المحدد — يمكنك التراجع.");
      return;
    }

    toast.error(en ? "No target audio track — add it as a new track instead." : "لا يوجد مسار صوتي مستهدف — أضفه كمسار جديد بدلاً من ذلك.");
  };

  const undoLastAudioAi = () => {
    const entry = audioAiUndoStack[audioAiUndoStack.length - 1];
    if (!entry) return;
    playSfx("click");
    if (entry.kind === "track") {
      updateAudioTrack(entry.trackId, { url: entry.previousUrl });
    } else if (entry.kind === "added-track") {
      if (typeof removeAudioTrack === "function") {
        removeAudioTrack(entry.trackId);
      } else {
        updateAudioTrack(entry.trackId, { muted: true });
      }
    } else if (entry.kind === "clip") {
      setClips((prev) =>
        prev.map((c) =>
          c.id === entry.clipId
            ? {
                ...c,
                processedAudioUrl: entry.previousProcessedAudioUrl,
                muteOriginalAudio: entry.previousMuteOriginalAudio,
              }
            : c
        )
      );
      if (entry.linkedTrackExisted) {
        if (entry.previousLinkedTrackUrl) {
          updateAudioTrack(entry.linkedTrackId, { url: entry.previousLinkedTrackUrl });
        }
      } else if (entry.linkedTrackId && typeof removeAudioTrack === "function") {
        removeAudioTrack(entry.linkedTrackId);
      }
    }
    setAudioAiUndoStack((prev) => prev.slice(0, -1));
    toast.success(en ? "Reverted the last AI audio change." : "تم التراجع عن آخر تغيير صوتي من الذكاء الاصطناعي.");
  };

  const pendingAudioAiSource =
    pendingAudioAi &&
    (pendingAudioAi.sources.find((s) => s.key === pendingAudioAi.selectedKey) || pendingAudioAi.sources[0]);

  return (
    <DraggableLibrarySheet
      id="music-panel-root"
      open={open}
      onClose={onClose}
      dir={en ? "ltr" : "rtl"}
      defaultVh={56}
      icon={<Music2 className="w-3.5 h-3.5 text-primary-foreground animate-pulse" />}
      title={en ? "Audio & Music" : "الصوت والموسيقى"}
      badge={
        activeAudioTrack ? (
          <span className="text-[10px] text-primary font-black px-1.5 py-0.2 rounded-md bg-primary/10 border border-primary/20 shrink-0 font-mono truncate max-w-[110px]">
            {activeAudioTrack.name?.slice(0, 12)}
          </span>
        ) : null
      }
      subHeader={
        <div className="flex gap-1.5 p-1 bg-secondary/40 rounded-xl border border-border/30 overflow-x-auto no-scrollbar">
          {[
            { id: "music", label: en ? "Music" : "موسيقى", Icon: Music2 },
            { id: "ai", label: en ? "AI Audio" : "أدوات AI", Icon: Sparkles },
            { id: "record", label: en ? "Voice Record" : "تسجيل صوتي", Icon: Mic },
            { id: "sfx", label: en ? "SFX" : "مؤثرات", Icon: Sparkles },
            { id: "fx", label: en ? "Voice Changer" : "تغيير الصوت", Icon: Wand2 },
            { id: "beat", label: en ? "Beat" : "إيقاع", Icon: Activity },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as any)}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[10px] font-bold whitespace-nowrap transition-all duration-150 ${
                tab === t.id ? "bg-primary text-primary-foreground shadow-xs" : "hover:bg-secondary text-muted-foreground bg-transparent"
              }`}
            >
              <t.Icon className="w-3 h-3" />
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      }
    >
        {pendingAudioAi && pendingAudioAiSource && (
          <div
            data-testid="audio-ai-preview-bar"
            className="mb-3 p-3 rounded-2xl border border-primary/30 bg-primary/5 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-primary" />
                <span>{en ? "Preview AI Audio Result" : "معاينة نتيجة الذكاء الاصطناعي"}</span>
              </p>
              <button
                type="button"
                onClick={dismissPendingAudioAi}
                aria-label={en ? "Discard AI result" : "تجاهل نتيجة الذكاء الاصطناعي"}
                className="p-1 rounded-md text-muted-foreground hover:text-foreground"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <audio
              key={`${pendingAudioAi.id}_${pendingAudioAi.selectedKey}`}
              data-testid="audio-ai-preview-audio"
              controls
              src={pendingAudioAiSource.url}
              className="w-full h-8"
            />

            {pendingAudioAi.sources.length > 1 && (
              <div className="flex flex-wrap items-center gap-1">
                {pendingAudioAi.sources.map((src) => {
                  const labels = AI_STEM_LABELS[src.key] || { ar: src.key, en: src.key };
                  const active = pendingAudioAi.selectedKey === src.key;
                  return (
                    <button
                      key={src.key}
                      type="button"
                      data-testid={`audio-ai-source-${src.key}`}
                      onClick={() => {
                        playSfx("click");
                        setPendingAudioAi((prev) => (prev ? { ...prev, selectedKey: src.key } : prev));
                      }}
                      className={`px-2 py-1 rounded-lg text-[10px] font-bold transition-all ${
                        active
                          ? "bg-primary text-primary-foreground"
                          : "bg-secondary/60 text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {en ? labels.en : labels.ar}
                    </button>
                  );
                })}
              </div>
            )}

            {pendingAudioAi.noiseReductionDb > 0.05 && (
              <p className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                {en
                  ? `Measured noise-floor reduction: ${pendingAudioAi.noiseReductionDb.toFixed(1)} dB`
                  : `مقدار خفض أرضية الضوضاء المقاس: ${pendingAudioAi.noiseReductionDb.toFixed(1)} dB`}
              </p>
            )}
            {pendingAudioAi.message && (
              <p className="text-[10px] text-muted-foreground">{pendingAudioAi.message}</p>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="audio-ai-apply-track"
                disabled={!pendingAudioAi.targetTrackId && pendingAudioAi.resolvedSource?.type !== "clip-video-audio"}
                onClick={() => applyPendingAudioAi("replace")}
                className="px-2.5 py-1.5 rounded-xl bg-primary text-primary-foreground text-[10px] font-bold disabled:opacity-40"
              >
                {en ? "Apply to selected track" : "تطبيق على المسار المحدد"}
              </button>
              <button
                type="button"
                data-testid="audio-ai-add-track"
                onClick={() => applyPendingAudioAi("add")}
                className="px-2.5 py-1.5 rounded-xl bg-secondary text-foreground text-[10px] font-bold hover:bg-secondary/80"
              >
                {en ? "Add as new track" : "إضافة كمسار جديد"}
              </button>
            </div>
            <p className="text-[10px] text-muted-foreground leading-relaxed">
              {en
                ? "Nothing changes on the timeline until you choose — and every applied change can be undone."
                : "لا يتغير شيء في الشريط الزمني حتى تختار — وكل تطبيق يمكن التراجع عنه."}
            </p>
          </div>
        )}

        {audioAiUndoStack.length > 0 && (
          <div
            data-testid="audio-ai-undo-bar"
            className="mb-2 px-3 py-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 flex items-center justify-between gap-2"
          >
            <span className="text-[11px] font-bold text-foreground truncate">
              {en
                ? `Last AI audio change applied (${audioAiUndoStack.length} undo step${audioAiUndoStack.length > 1 ? "s" : ""})`
                : `آخر تغيير صوتي مطبق (${audioAiUndoStack.length} خطوة تراجع)`}
            </span>
            <button
              type="button"
              data-testid="audio-ai-undo-button"
              onClick={undoLastAudioAi}
              className="px-2.5 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold shrink-0"
            >
              {en ? "Undo" : "تراجع"}
            </button>
          </div>
        )}

        {tab === "record" && (
          <VoiceRecorderTab currentTime={currentTime} addAudioTrack={addAudioTrack} />
        )}
        {tab === "ai" && (
          <AIToolsPanel
            open={tab === "ai"}
            embedded={true}
            onClose={() => setTab("music")}
            mediaType="audio"
            currentMediaUrlOrBase64={
              (selectedAudioTrackId
                ? audioTracks.find((t) => t.id === selectedAudioTrackId)?.url
                : audioTracks[0]?.url) || undefined
            }
            onApplyResult={(resData) => handleAudioAiResult(resData)}
          />
        )}
        {tab === "music" && (
          <div className="space-y-2">
            {audioTracks.length > 0 && (
              <button
                disabled={busy}
                onClick={() => { playSfx("click"); setTab("beat"); }}
                className="w-full flex items-center gap-2.5 p-3 rounded-xl bg-gradient-to-r from-indigo-500/15 via-primary/15 to-purple-500/15 border border-primary/40 hover:border-primary transition-all active:scale-[0.98] group"
              >
                <div className="w-8 h-8 rounded-lg gradient-primary flex items-center justify-center shrink-0 shadow-md">
                  <Activity className="w-4 h-4 text-white animate-pulse" />
                </div>
                <div className="flex-1 text-right">
                  <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                    <span>{en ? "Detect Music Beats & Auto Cut" : "كشف الإيقاعات والقص التلقائي"}</span>
                    <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-primary/20 text-primary font-extrabold">{audioTracks.length} {en ? "active" : "نشط"}</span>
                  </p>
                  <p className="text-[10px] text-muted-foreground">{en ? "Analyze audio BPM & match video cuts automatically" : "تحليل إيقاع الموسيقى وقص الفيديو تلقائياً على الضربة"}</p>
                </div>
                <Scissors className="w-4 h-4 text-primary shrink-0 transition-transform group-hover:scale-110" />
              </button>
            )}

            {/* Upload Section */}
            <button
              disabled={busy}
              onClick={onUploadClick}
              className="w-full flex items-center justify-between p-3 rounded-2xl bg-card border border-border hover:border-primary/50 shadow-sm transition-all group"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl gradient-primary text-white flex items-center justify-center shadow-md group-hover:scale-105 transition-transform">
                  <Upload className="w-4 h-4 text-white" />
                </div>
                <div className="text-start">
                  <p className="text-xs font-bold text-foreground">{en ? "Upload Music / Song" : "رفع أغنية أو موسيقى"}</p>
                  <p className="text-[10px] text-muted-foreground">MP3 / WAV / AAC / M4A</p>
                </div>
              </div>
              {busy && <Loader2 className="w-4 h-4 animate-spin text-primary" />}
            </button>
            <input ref={fileRef} type="file" accept="audio/*" hidden onChange={onUpload} />

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => coverRef.current?.click()}
                className="flex items-center gap-2 px-3 py-2 rounded-xl bg-card border border-border hover:border-primary/50 transition-all text-[11px] font-bold text-muted-foreground hover:text-foreground"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>{en ? "Cover art for next upload" : "غلاف للمسار التالي"}</span>
              </button>
              {pendingCoverUrl && (
                <div className="flex items-center gap-1.5">
                  <img src={pendingCoverUrl} alt="" className="w-8 h-8 rounded-lg object-cover border border-border" />
                  <button
                    type="button"
                    onClick={() => setPendingCoverUrl(null)}
                    className="p-1 rounded-md text-muted-foreground hover:text-destructive"
                    aria-label={en ? "Remove cover" : "إزالة الغلاف"}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
            <input ref={coverRef} type="file" accept="image/*" hidden onChange={onCoverUpload} />

            <button
              disabled={busy}
              onClick={onExtractFromVideo}
              className="w-full flex items-center gap-2 p-3 rounded-2xl bg-card border border-border hover:border-primary/50 transition-all"
            >
              <Mic className="w-4 h-4 text-emerald-400" />
              <div className="flex-1 text-right">
                <p className="text-xs font-bold text-foreground">{en ? "Extract audio from timeline video" : "استخراج صوت من فيديو في المشروع"}</p>
                <p className="text-[10px] text-muted-foreground">{en ? "Adds to timeline only — no auto-save" : "يضيفه للشريط الزمني فقط — بدون حفظ تلقائي"}</p>
              </div>
              {busy && <Loader2 className="w-4 h-4 animate-spin text-primary" />}
            </button>

            <button
              disabled={busy}
              onClick={onPickVideoFromPhone}
              className="w-full flex items-center gap-2 p-3 rounded-2xl bg-card border border-border hover:border-primary/50 transition-all"
            >
              <Smartphone className="w-4 h-4 text-sky-400" />
              <div className="flex-1 text-right">
                <p className="text-xs font-bold text-foreground">{en ? "Video from phone gallery" : "فيديو من معرض الهاتف"}</p>
                <p className="text-[10px] text-muted-foreground">{en ? "Pick a stored video and extract its audio to the timeline" : "اختر فيديو مخزناً على جهازك واستخرج صوته إلى الشريط الزمني"}</p>
              </div>
            </button>
            <input
              ref={videoPickRef}
              data-testid="music-video-picker-input"
              type="file"
              accept="video/*"
              hidden
              onChange={onVideoFilePicked}
            />

            {pendingExtracted.length > 0 && (
              <div
                data-testid="pending-extracted-bar"
                className="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30"
              >
                <div className="text-right min-w-0">
                  <p className="text-[11px] font-bold text-foreground">
                    {en
                      ? `${pendingExtracted.length} extracted track${pendingExtracted.length > 1 ? "s" : ""} ready`
                      : `${pendingExtracted.length} مقطع صوتي مستخرج جاهز`}
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    {en ? "Saved to timeline only until you confirm" : "أضيف إلى الشريط الزمني فقط حتى تؤكد الحفظ"}
                  </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onSaveExtractedToLibrary()}
                    className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-bold flex items-center gap-1 disabled:opacity-50"
                  >
                    <Check className="w-3 h-3" />
                    <span>{en ? "Save to library" : "حفظ في المكتبة"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingExtracted([])}
                    className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground"
                    title={en ? "Dismiss" : "إخفاء"}
                    aria-label={en ? "Dismiss extracted save prompt" : "إخفاء تذكير حفظ المستخرج"}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Music & Songs Library */}
            <div className="pt-2">
              <div className="flex items-center justify-between mb-2">
                <p className="text-[11px] font-bold text-foreground flex items-center gap-1.5">
                  {libraryView === "extracted" ? <Film className="w-3.5 h-3.5 text-emerald-400" /> : <Music2 className="w-3.5 h-3.5 text-primary" />}
                  <span>
                    {libraryView === "extracted"
                      ? (en ? "Extracted Video Audio Library" : "مكتبة الصوت المستخرج من الفيديو")
                      : (en ? "Music & Songs Library" : "مكتبة الموسيقى والأغاني")}
                  </span>
                </p>
                <span className="text-[10px] text-muted-foreground px-2 py-0.5 rounded-full bg-secondary">
                  {(libraryView === "extracted" ? extractedTracks.length : libraryTracks.length)} {en ? "tracks" : "مقطع"}
                </span>
              </div>

              {/* Separate libraries: music/uploads vs extracted video audio */}
              <div className="mb-2 grid grid-cols-2 gap-1 rounded-xl bg-secondary/40 p-1 border border-border/40">
                <button
                  type="button"
                  data-testid="music-library-tab"
                  onClick={() => setLibraryView("music")}
                  className={`h-7 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 transition-all ${
                    libraryView === "music" ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Music2 className="w-3 h-3" />
                  <span>{en ? "Music Library" : "مكتبة الموسيقى"}</span>
                </button>
                <button
                  type="button"
                  data-testid="extracted-library-tab"
                  onClick={() => setLibraryView("extracted")}
                  className={`h-7 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1 transition-all ${
                    libraryView === "extracted" ? "bg-emerald-600 text-white shadow-sm" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Film className="w-3 h-3" />
                  <span>{en ? "From Video" : "من الفيديو"} ({extractedTracks.length})</span>
                </button>
              </div>

              <Input
                aria-label={libraryView === "extracted" ? (en ? "Search extracted audio" : "بحث الصوت المستخرج") : (en ? "Search music" : "بحث الموسيقى")}
                placeholder={libraryView === "extracted" ? (en ? "Search extracted video audio" : "بحث في الصوت المستخرج من الفيديو") : (en ? "Search music" : "بحث الموسيقى")}
                value={musicQuery}
                onChange={e => setMusicQuery(e.target.value)}
                className="mb-2"
              />
              {libraryView === "music" && (
                <div className="mb-2 flex gap-1 overflow-x-auto no-scrollbar">{[{ id: "all", ar: "الكل", en: "All" }, { id: "featured", ar: "مختارات فيريون", en: "Vireon Picks" }, { id: "lofi", ar: "لوفي", en: "Lofi" }, { id: "cinematic", ar: "سينمائي", en: "Cinematic" }, { id: "electronic", ar: "إلكتروني", en: "Electronic" }, { id: "acoustic", ar: "هادئ", en: "Calm" }, { id: "hiphop", ar: "غروف", en: "Hip-Hop" }, { id: "rock", ar: "روك", en: "Rock" }, { id: "arabic", ar: "شرقي", en: "Eastern" }, { id: "pop", ar: "حماسي", en: "Upbeat" }, { id: "other", ar: "أخرى", en: "Other" }].map(g => <Button key={g.id} size="sm" variant={musicGenre === g.id ? "default" : "outline"} onClick={() => setMusicGenre(g.id)}>{en ? g.en : g.ar}</Button>)}</div>
              )}
              <div className="space-y-2" data-testid={libraryView === "extracted" ? "extracted-audio-list" : "music-library-list"}>
                {displayedTracks.map((tr) => {
                  const coverSrc = tr.coverUrl || getGenreCoverImage(tr.genre, tr.title);
                  return (
                    <div
                      key={tr.id}
                      className={`p-2.5 rounded-2xl border transition-all ${
                        previewingId === tr.id
                          ? "bg-primary/10 border-primary/50 shadow-md"
                          : "bg-card border-border/80 hover:border-primary/40"
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        {/* Iconic Genre Cover Image + Overlaid Play Preview Button */}
                        <div className="relative w-12 h-12 rounded-xl overflow-hidden bg-secondary border border-border/60 shrink-0 group shadow-inner flex items-center justify-center">
                          <img
                            src={coverSrc}
                            alt={tr.title}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              e.currentTarget.onerror = null;
                              e.currentTarget.src = generateSvgCoverFallback(tr.title, tr.genre);
                            }}
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />

                          {/* Overlaid Play/Pause button for instant preview */}
                          <button
                            onClick={() => togglePreview(tr)}
                            className="absolute inset-0 bg-black/40 hover:bg-black/60 flex items-center justify-center transition-all opacity-90 group-hover:opacity-100"
                            title={en ? "Listen preview" : "الاستماع والتجربة قبل الإضافة"}
                          >
                            {previewingId === tr.id ? (
                              <Pause className="w-5 h-5 text-white animate-pulse" />
                            ) : (
                              <Play className="w-5 h-5 text-white fill-white ml-0.5" />
                            )}
                          </button>
                        </div>

                        {/* Info & Track Path */}
                        <div className="flex-1 min-w-0 text-start space-y-0.5">
                          <p className="text-xs font-bold text-foreground truncate flex items-center gap-1.5">
                            <span className="truncate">{en ? tr.titleEn || tr.title : tr.title}</span>
                            {tr.source === "extracted" && (
                              <span className="shrink-0 text-[8px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-bold">
                                {en ? "From video" : "من فيديو"}
                              </span>
                            )}
                          </p>
                          <p className="text-[10px] text-muted-foreground truncate">{tr.artist || (en ? "Audio Track" : "مقطع صوتي")}</p>
                          <div className="flex items-center gap-1 pt-0.5 flex-wrap">
                            {MUSIC_GENRE_LABELS[tr.genre] && (
                              <span className="text-[8px] px-1.5 py-0.5 rounded-md bg-secondary text-secondary-foreground font-semibold">
                                {en ? MUSIC_GENRE_LABELS[tr.genre].en : MUSIC_GENRE_LABELS[tr.genre].ar}
                              </span>
                            )}
                            {tr.bpm > 0 && (
                              <span className="text-[8px] px-1.5 py-0.5 rounded-md bg-secondary/70 text-muted-foreground font-semibold" dir="ltr">{tr.bpm} BPM</span>
                            )}
                            {typeof tr.duration === "number" && tr.duration > 0 && (
                              <span className="text-[8px] px-1.5 py-0.5 rounded-md bg-secondary/70 text-muted-foreground font-semibold" dir="ltr">
                                {Math.floor(tr.duration / 60)}:{String(Math.floor(tr.duration % 60)).padStart(2, "0")}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Controls: Add to timeline button */}
                        <div className="flex items-center gap-1 shrink-0">
                          {(libraryView === "extracted" || !BUILTIN_TRACKS.some((b) => b.id === tr.id)) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRemoveSavedTrack(tr)}
                              className="p-1.5 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                              title={libraryView === "extracted" ? (en ? "Delete extracted audio" : "حذف الصوت المستخرج") : (en ? "Remove from library" : "إزالة من المكتبة")}
                              aria-label={libraryView === "extracted" ? (en ? "Delete extracted audio" : "حذف الصوت المستخرج") : (en ? "Remove from library" : "إزالة من المكتبة")}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            disabled={busy}
                            onClick={() => onAddBuiltin(tr)}
                            className="px-2.5 py-1.5 rounded-xl gradient-primary text-white text-[10px] font-bold flex items-center gap-1 shadow-sm active:scale-95 transition-all"
                            title={en ? "Add to Timeline" : "إضافة إلى الشريط الزمني"}
                          >
                            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                            <span>{en ? "Add" : "إضافة"}</span>
                          </button>
                        </div>
                      </div>

                      {/* Preview status indicator bar */}
                      {previewingId === tr.id && (
                        <div className="mt-2 flex items-center justify-between px-2.5 py-1 rounded-lg bg-primary/10 text-primary text-[10px] font-bold animate-pulse">
                          <span className="flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-primary animate-ping" />
                            {en ? "Listening to preview..." : "جاري الاستماع والمعاينة قبل الإضافة..."}
                          </span>
                          <button onClick={() => togglePreview(tr)} className="underline text-[9px] hover:text-primary-foreground">
                            {en ? "Stop" : "إيقاف"}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}

                {displayedTracks.length === 0 && (
                  <div className="text-center py-8 px-4 rounded-2xl bg-card/50 border border-dashed border-border space-y-2">
                    {libraryView === "extracted" ? <Film className="w-8 h-8 text-muted-foreground/50 mx-auto" /> : <Music2 className="w-8 h-8 text-muted-foreground/50 mx-auto" />}
                    <p className="text-xs font-semibold text-foreground">
                      {libraryView === "extracted"
                        ? (en ? "No extracted audio saved yet" : "لا يوجد صوت مستخرج محفوظ بعد")
                        : (en ? "No music tracks in library" : "لا توجد أغاني أو موسيقى حالياً بالمكتبة")}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {libraryView === "extracted"
                        ? (en ? "Extract audio from a video above, then confirm “Save to library” to keep it here separately from your music." : "استخرج الصوت من فيديو أعلاه ثم اضغط «حفظ في المكتبة» ليُحفظ هنا منفصلاً عن مكتبة الموسيقى.")
                        : (en ? "Upload your MP3/WAV tracks above with cover art to build your music library." : "قم برفع ملفاتك الصوتية والأغاني أعلاه مع إضافة صورة غلاف لبناء مكتبتك الخاصة.")}
                    </p>
                  </div>
                )}
              </div>
            </div>


            {/* Original video volume control */}
            <div className="p-3 rounded-xl bg-card border border-border space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-foreground">{en ? "Original Video Audio" : "صوت الفيديو الأصلي"}</span>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-black text-primary px-2 py-0.5 rounded-full bg-primary/10">
                    {Math.round(videoVolume * 100)}
                  </span>
                  <button
                    onClick={() => setVideoMuted(!videoMuted)}
                    className={`px-2 py-1 rounded-md text-[10px] font-bold ${videoMuted ? "bg-destructive/20 text-destructive" : "bg-secondary text-foreground"}`}
                  >
                    {videoMuted ? (en ? "Muted" : "مكتوم") : (en ? "Mute" : "كتم")}
                  </button>
                </div>
              </div>
              <input
                type="range" min={0} max={1000} step={1} value={Math.round(videoVolume * 100)}
                onChange={(e) => setVideoVolume(parseFloat(e.target.value) / 100)}
                className="w-full h-1.5 bg-secondary rounded-lg appearance-none cursor-pointer accent-primary"
              />
            </div>
          </div>
        )}

        {tab === "sfx" && <SoundEffectLibrary en={en} busy={busy} onAdd={effect => void onAddSfx(effect)} />}

        {tab === "fx" && (() => {
          const activeTrack = fxTarget !== "video" ? audioTracks.find((t) => t.id === fxTarget) : null;
          const effectiveTarget = fxTarget === "video" || activeTrack ? fxTarget : "video";
          const currentFx = activeTrack ? activeTrack.fx : videoAudioFx;
          const applyFxToTarget = (fxId: typeof currentFx) => {
            const option = findAudioFxOption(fxId);
            if (activeTrack) {
              updateAudioTrack(activeTrack.id, { fx: fxId });
            } else {
              setVideoAudioFx(fxId);
            }
            toast.success(
              en
                ? `${option?.labelEn || fxId} → ${activeTrack ? activeTrack.name : "Original video audio"}`
                : `${option?.label || fxId} ← ${activeTrack ? activeTrack.name : "صوت الفيديو الأصلي"}`
            );
          };
          return (
          <div className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-card border border-primary/30 space-y-3 shadow-sm">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg gradient-primary flex items-center justify-center text-white shadow-sm">
                  <Wand2 className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-foreground">
                    {en ? "Audio Effects Library" : "مكتبة مؤثرات الصوت الموحّدة"}
                  </h4>
                  <p className="text-[9px] text-muted-foreground">
                    {en
                      ? "One shared effects library for the original video audio and any selected audio track."
                      : "مكتبة واحدة مشتركة لصوت الفيديو الأصلي ولأي مسار صوتي محدد (موسيقى، تسجيل، مؤثرات)."}
                  </p>
                </div>
              </div>

              {/* Target selector */}
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <button
                  type="button"
                  data-testid="audio-fx-target-video"
                  onClick={() => { playSfx("click"); setFxTarget("video"); }}
                  className={`shrink-0 px-2.5 py-1.5 rounded-lg text-[10px] font-bold flex items-center gap-1 transition-all ${
                    effectiveTarget === "video" ? "bg-primary text-primary-foreground shadow-sm" : "bg-secondary/70 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Film className="w-3 h-3" />
                  {en ? "Original Video Audio" : "صوت الفيديو الأصلي"}
                </button>
                {audioTracks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    data-testid={`audio-fx-target-${t.id}`}
                    onClick={() => { playSfx("click"); setFxTarget(t.id); setSelectedAudioTrackId?.(t.id); }}
                    className={`shrink-0 max-w-[180px] px-2.5 py-1.5 rounded-lg text-[10px] font-bold flex items-center gap-1 transition-all ${
                      effectiveTarget === t.id ? "bg-primary text-primary-foreground shadow-sm" : "bg-secondary/70 text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Music2 className="w-3 h-3 shrink-0" />
                    <span className="truncate">{t.name}</span>
                  </button>
                ))}
              </div>

              {/* Active target summary + controls */}
              <div className="rounded-xl bg-secondary/35 border border-border/50 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-foreground truncate">
                      {activeTrack ? activeTrack.name : (en ? "Original video audio" : "صوت الفيديو الأصلي")}
                    </p>
                    <p className="text-[9px] text-muted-foreground">
                      {en ? "Active effect: " : "المؤثر الحالي: "}
                      <span className="font-bold text-primary">{findAudioFxOption(currentFx)?.[en ? "labelEn" : "label"] || currentFx}</span>
                    </p>
                  </div>
                  {activeTrack ? (
                    <button
                      disabled={busy}
                      onClick={() => onReverseAudioTrack(activeTrack)}
                      className="shrink-0 px-2 py-1 rounded-lg bg-purple-500/20 text-purple-400 hover:bg-purple-500/30 border border-purple-500/30 text-[10px] font-bold flex items-center gap-1 active:scale-95 transition-all"
                      title={en ? "Reverse Audio Track" : "عكس اتجاه الصوت"}
                    >
                      <RotateCw className="w-3 h-3" />
                      <span>{en ? "Reverse" : "عكس"}</span>
                    </button>
                  ) : (
                    <button
                      onClick={() => { playSfx("click"); setVideoMuted(!videoMuted); }}
                      className={`shrink-0 px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all active:scale-95 ${
                        videoMuted ? "bg-destructive/20 text-destructive border border-destructive/30" : "bg-secondary text-foreground hover:bg-secondary/80"
                      }`}
                    >
                      {videoMuted ? (en ? "Unmute Video" : "إلغاء الكتم") : (en ? "Mute Video" : "كتم الفيديو")}
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 px-0.5">
                  <span className="text-[10px] font-bold text-muted-foreground w-14 shrink-0">{en ? "Volume:" : "مستوى الصوت:"}</span>
                  <input
                    type="range" min={0} max={1000} step={1}
                    value={Math.round((activeTrack ? (activeTrack.volume ?? 1) : videoVolume) * 100)}
                    onChange={(e) => {
                      const value = parseFloat(e.target.value) / 100;
                      if (activeTrack) updateAudioTrack(activeTrack.id, { volume: value });
                      else setVideoVolume(value);
                    }}
                    className="flex-1 h-1.5 bg-secondary rounded-lg appearance-none cursor-pointer accent-primary"
                  />
                  <span className="text-[10px] font-extrabold text-primary w-10 text-end">
                    {Math.round((activeTrack ? (activeTrack.volume ?? 1) : videoVolume) * 100)}
                  </span>
                </div>
              </div>

              {/* Shared effects grid grouped by family */}
              {AUDIO_FX_GROUPS.map((group) => {
                const options = ALL_FX_OPTIONS.filter((fx) => fx.group === group.id);
                if (options.length === 0) return null;
                return (
                  <div key={group.id} className="space-y-1.5">
                    <p className="text-[10px] font-bold text-muted-foreground px-1">{en ? group.labelEn : group.labelAr}</p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {options.map((fx) => {
                        const active = currentFx === fx.id;
                        return (
                          <button
                            key={fx.id}
                            data-testid={`audio-fx-option-${fx.id}`}
                            onClick={() => {
                              playSfx("click");
                              applyFxToTarget(fx.id);
                            }}
                            className={`flex flex-col items-start p-2.5 rounded-xl border text-start transition-all active:scale-[0.97] relative group ${
                              active
                                ? "bg-primary/15 border-primary shadow-md ring-1 ring-primary/40"
                                : "bg-secondary/40 border-border/60 hover:bg-secondary/80 hover:border-border"
                            }`}
                          >
                            <div className="flex items-center justify-between w-full mb-1">
                              <span className="text-base">{fx.icon}</span>
                              {active && (
                                <div className="w-4 h-4 rounded-full bg-primary text-white flex items-center justify-center">
                                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                                </div>
                              )}
                            </div>
                            <p className="text-[11px] font-bold text-foreground leading-tight">
                              {en ? fx.labelEn : fx.label}
                            </p>
                            <p className="text-[9px] text-muted-foreground mt-0.5 line-clamp-1">
                              {en ? fx.descEn : fx.descAr}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          );
        })()}

        {tab === "beat" && (
          <div className="space-y-3.5 bg-secondary/20 p-3 rounded-2xl border border-border/40">
            <p className="text-[11px] text-muted-foreground text-center leading-relaxed">
              {getLang() === "en"
                ? "Analyzes music beats for the selected audio track and syncs video moments to its rhythm"
                : "يحلل إيقاع مسار الموسيقى المحدد ويزامن لقطات الفيديو مع ضرباته بدقة"}
            </p>

            {/* 0. Audio Track Selector (when multiple tracks exist or to confirm target track) */}
            <div className="space-y-2 bg-card/75 p-2.5 rounded-xl border border-border/60">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-foreground flex items-center gap-1.5">
                  <Music2 className="w-3.5 h-3.5 text-primary" />
                  <span>
                    {getLang() === "en" ? "Selected Audio Track" : "المسار الصوتي المستهدف للتحليل"}
                  </span>
                </span>
                <span className="text-[10px] text-muted-foreground">
                  {audioTracks.length} {getLang() === "en" ? "tracks" : "مسارات"}
                </span>
              </div>

              {audioTracks.length === 0 ? (
                <div className="p-3 rounded-xl border border-dashed border-border/70 flex flex-col items-center justify-center gap-1 text-center bg-secondary/30">
                  <p className="text-[10px] text-muted-foreground">
                    {getLang() === "en" ? "No audio track added yet" : "لم يتم إضافة أي مقطع صوتي أو موسيقي بعد"}
                  </p>
                  <button
                    type="button"
                    onClick={() => void onUploadClick()}
                    className="px-3 py-1 rounded-lg gradient-primary text-primary-foreground text-[10px] font-bold shadow-sm transition-all flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{getLang() === "en" ? "Upload Audio" : "رفع موسيقى"}</span>
                  </button>
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {audioTracks.map((t) => {
                    const isSelected = activeAudioTrack?.id === t.id;
                    const trackBeatCount = t.beats?.length ?? 0;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setSelectedAudioTrackId(t.id);
                          if (t.beats && t.beats.length > 0) {
                            setAudioBeats(t.beats);
                          }
                        }}
                        className={`flex items-center justify-between p-2 rounded-xl border transition-all text-start ${
                          isSelected
                            ? "border-primary bg-primary/10 shadow-sm ring-1 ring-primary/40"
                            : "border-border/60 bg-secondary/40 hover:bg-secondary/70 opacity-70"
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <div
                            className="w-3 h-3 rounded-full flex-shrink-0"
                            style={{ backgroundColor: t.color || "#6366f1" }}
                          />
                          <div className="min-w-0 flex flex-col">
                            <span className="text-[11px] font-bold text-foreground truncate max-w-[160px]">
                              {t.name}
                            </span>
                            <span className="text-[9px] text-muted-foreground">
                              {Math.round(t.duration)}s {t.bpm ? `• BPM ${Number(t.bpm.toFixed(1))}` : ""}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          {trackBeatCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded-md bg-cyan-500/20 text-cyan-400 text-[9px] font-mono font-bold">
                              {trackBeatCount} {getLang() === "en" ? "beats" : "ضربة"}
                            </span>
                          )}
                          <div
                            className={`w-4 h-4 rounded-full flex items-center justify-center transition-all ${
                              isSelected ? "gradient-primary text-primary-foreground shadow-sm" : "bg-muted text-transparent"
                            }`}
                          >
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 1. Multi-Media Selection Gallery */}
            <div className="space-y-2 bg-card/75 p-2.5 rounded-xl border border-border/60">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-foreground flex items-center gap-1.5">
                  <Film className="w-3.5 h-3.5 text-primary" />
                  <span>
                    {getLang() === "en"
                      ? `Select Clips for Beat Cut (${selectedMediaIds.length}/${videoAndImageMedia.length})`
                      : `اختر المقاطع للتقطيع (${selectedMediaIds.length}/${videoAndImageMedia.length})`}
                  </span>
                </span>
                {videoAndImageMedia.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedMediaIds.length === videoAndImageMedia.length) {
                        setSelectedMediaIds([]);
                      } else {
                        setSelectedMediaIds(videoAndImageMedia.map((m) => m.id));
                      }
                    }}
                    className="text-[10px] font-bold text-primary hover:underline transition-all"
                  >
                    {selectedMediaIds.length === videoAndImageMedia.length
                      ? (getLang() === "en" ? "Deselect All" : "إلغاء التحديد")
                      : (getLang() === "en" ? "Select All" : "تحديد الكل")}
                  </button>
                )}
              </div>

              {videoAndImageMedia.length === 0 ? (
                <div className="p-3 rounded-xl border border-dashed border-border/70 flex flex-col items-center justify-center gap-1.5 text-center bg-secondary/30">
                  <p className="text-[10px] text-muted-foreground">
                    {getLang() === "en" ? "No video or photo clips in project" : "لا توجد فيديوهات أو صور في المشروع بعد"}
                  </p>
                  <button
                    type="button"
                    onClick={() => void onUploadClick()}
                    className="px-3 py-1 rounded-lg gradient-primary text-primary-foreground text-[10px] font-bold shadow-sm transition-all flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{getLang() === "en" ? "Upload Media" : "رفع مقاطع فيديو/صور"}</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                  {videoAndImageMedia.map((m) => {
                    const isSelected = selectedMediaIds.includes(m.id);
                    const isVideo = m.type === "video";
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setSelectedMediaIds((prev) =>
                            prev.includes(m.id) ? prev.filter((id) => id !== m.id) : [...prev, m.id]
                          );
                        }}
                        className={`relative flex-shrink-0 w-16 h-16 rounded-xl overflow-hidden border-2 transition-all ${
                          isSelected
                            ? "border-primary ring-2 ring-primary/40 scale-105 shadow-md"
                            : "border-border/60 opacity-50 hover:opacity-90"
                        }`}
                        title={m.name}
                      >
                        {m.thumbnail || m.url ? (
                          <img
                            src={m.thumbnail || m.url}
                            alt={m.name}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <div className="w-full h-full bg-slate-900 flex items-center justify-center">
                            <Film className="w-5 h-5 text-muted-foreground" />
                          </div>
                        )}

                        <div
                          className={`absolute top-1 right-1 w-4 h-4 rounded-full flex items-center justify-center transition-all ${
                            isSelected ? "gradient-primary text-primary-foreground shadow-sm" : "bg-black/60 text-white/50"
                          }`}
                        >
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </div>

                        <div className="absolute bottom-0.5 inset-x-0.5 px-1 py-0.5 rounded bg-black/80 text-[8px] font-mono font-bold text-white flex items-center justify-between">
                          <span>{isVideo ? "VID" : "IMG"}</span>
                          <span>{m.duration ? `${Math.round(m.duration)}s` : ""}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Target Output Duration / Length Control */}
            <div className="space-y-2 bg-card/75 p-2.5 rounded-xl border border-border/60">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-bold text-foreground flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-primary" />
                  <span>{getLang() === "en" ? "Target Output Duration" : "مدة الفيديو المستهدفة للقص"}</span>
                </p>
                <span className="text-[10px] font-extrabold text-primary px-2 py-0.5 rounded-full bg-primary/10 font-mono">
                  {effectiveTargetDuration.toFixed(1)}s
                </span>
              </div>

              {/* Preset Buttons */}
              <div className="grid grid-cols-5 gap-1">
                {[
                  { id: "auto" as const, labelAr: "تلقائي ذكي", labelEn: "Auto", descAr: "وفق المسار", descEn: "Smart" },
                  { id: "15" as const, labelAr: "15 ثانية", labelEn: "15s", descAr: "Shorts", descEn: "Stories" },
                  { id: "30" as const, labelAr: "30 ثانية", labelEn: "30s", descAr: "Reels", descEn: "Reels" },
                  { id: "60" as const, labelAr: "60 ثانية", labelEn: "60s", descAr: "مونتاج", descEn: "Montage" },
                  { id: "custom" as const, labelAr: "مخصص", labelEn: "Custom", descAr: "يدوي", descEn: "Custom" },
                ].map((p) => {
                  const isSelected = beatDurationPreset === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => { playSfx("click"); setBeatDurationPreset(p.id); }}
                      className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl text-center border transition-all ${
                        isSelected
                          ? "gradient-primary text-primary-foreground border-primary shadow-sm ring-1 ring-primary/40 font-bold"
                          : "bg-secondary/40 border-border/60 text-foreground hover:bg-secondary/80"
                      }`}
                    >
                      <span className="text-[10px] leading-tight font-extrabold">{getLang() === "en" ? p.labelEn : p.labelAr}</span>
                      <span className={`text-[8px] leading-tight mt-0.5 opacity-80 ${isSelected ? "text-white/90" : "text-muted-foreground"}`}>
                        {getLang() === "en" ? p.descEn : p.descAr}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Custom Duration Slider */}
              {beatDurationPreset === "custom" && (
                <div className="pt-2 border-t border-border/40 space-y-1.5 animate-in fade-in duration-200">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-muted-foreground font-semibold">
                      {getLang() === "en" ? "Custom Length:" : "تحديد المدة يدوياً:"}
                    </span>
                    <span className="font-mono font-bold text-primary text-xs">
                      {customBeatDuration} {getLang() === "en" ? "seconds" : "ثانية"}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={180}
                    step={1}
                    value={customBeatDuration}
                    onChange={(e) => setCustomBeatDuration(Number(e.target.value))}
                    className="w-full h-1.5 bg-secondary rounded-lg appearance-none cursor-pointer accent-primary"
                  />
                  <div className="flex justify-between text-[8px] text-muted-foreground font-mono">
                    <span>5s</span>
                    <span>30s</span>
                    <span>60s</span>
                    <span>120s</span>
                    <span>180s</span>
                  </div>
                </div>
              )}

              {/* Calculated Duration & Footage Information Card */}
              <div className="p-2 rounded-lg bg-secondary/30 border border-border/50 space-y-1.5 text-[10px]">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground flex items-center gap-1">
                    <Music2 className="w-3 h-3 text-cyan-400" />
                    <span>{getLang() === "en" ? "Music Duration:" : "مدة مسار الموسيقى:"}</span>
                  </span>
                  <span className="font-mono font-bold text-foreground">
                    {activeMusicDuration > 0 ? `${activeMusicDuration.toFixed(1)}s` : (getLang() === "en" ? "Not added" : "غير محدد")}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground flex items-center gap-1">
                    <Film className="w-3 h-3 text-amber-400" />
                    <span>{getLang() === "en" ? "Combined Footage:" : "إجمالي مدة المقاطع المحددة:"}</span>
                  </span>
                  <span className="font-mono font-bold text-foreground">
                    {totalSelectedFootageDuration.toFixed(1)}s ({targetMedia.length} {getLang() === "en" ? "clips" : "مقاطع"})
                  </span>
                </div>
                <div className="h-px bg-border/40" />
                <div className="flex items-center justify-between text-primary font-bold">
                  <span className="flex items-center gap-1">
                    <Sparkles className="w-3 h-3 text-primary" />
                    <span>{getLang() === "en" ? "Final Video Output Length:" : "طول الفيديو النهائي الناتج:"}</span>
                  </span>
                  <span className="font-mono text-xs font-black text-primary">
                    {effectiveTargetDuration.toFixed(1)}s
                    {beatDurationPreset === "auto" && ` (${getLang() === "en" ? "Auto-Fit" : "ملاءمة تلقائية"})`}
                  </span>
                </div>
                {estimatedBeatsInTarget > 0 && (
                  <div className="flex items-center justify-between text-[9px] text-emerald-400">
                    <span>{getLang() === "en" ? "Estimated beat-cuts in duration:" : "عدد القطعات المتوقعة على الإيقاع:"}</span>
                    <span className="font-mono font-bold">~{estimatedBeatsInTarget} {getLang() === "en" ? "cuts" : "قطعة"}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Detection Mode */}
            <div>
              <p className="text-[11px] font-bold text-foreground mb-1.5">
                {getLang() === "en" ? "Detection Mode" : "وضع الكشف عن الإيقاع"}
              </p>
              <div className="flex gap-1.5">
                {[
                  { id: "grid" as const, ar: "شبكة منتظمة (BPM)", en: "Steady Grid (BPM)" },
                  { id: "raw" as const, ar: "نقرات حقيقية (Transients)", en: "Dynamic Transients" }
                ].map((mode) => (
                  <button
                    key={mode.id}
                    onClick={() => setBeatMode(mode.id)}
                    className={`flex-1 py-2 rounded-xl text-[10px] font-bold transition-all duration-150 ${
                      beatMode === mode.id ? "gradient-primary text-primary-foreground shadow-md" : "bg-secondary text-foreground hover:bg-secondary/80"
                    }`}
                  >
                    {getLang() === "en" ? mode.en : mode.ar}
                  </button>
                ))}
              </div>
            </div>

            {/* Sensitivity Threshold */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <p className="text-[11px] font-bold text-foreground">
                  {getLang() === "en" ? "Detection Sensitivity" : "قوة وحساسية الكشف"}
                </p>
                <span className="text-[10px] font-extrabold text-primary">
                  {beatThreshold === 1 && (getLang() === "en" ? "Very Sensitive" : "حساس جداً (كل نقرة)")}
                  {beatThreshold === 2 && (getLang() === "en" ? "Sensitive" : "حساس")}
                  {beatThreshold === 3 && (getLang() === "en" ? "Standard" : "متوسط متزن")}
                  {beatThreshold === 4 && (getLang() === "en" ? "Strict" : "صارم")}
                  {beatThreshold === 5 && (getLang() === "en" ? "Heavy Beats Only" : "الضربات القوية فقط")}
                </span>
              </div>
              <div className="flex gap-1">
                {[1, 2, 3, 4, 5].map((lvl) => (
                  <button
                    key={lvl}
                    onClick={() => setBeatThreshold(lvl)}
                    className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all ${
                      beatThreshold === lvl ? "gradient-primary text-primary-foreground scale-105" : "bg-secondary text-muted-foreground hover:bg-secondary/80"
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            </div>

            {/* Density */}
            <div>
              <p className="text-[11px] font-bold text-foreground mb-1.5">
                {getLang() === "en" ? "Cut frequency" : "معدل تكرار القص"}
              </p>
              <div className="flex gap-1.5">
                {([
                  { v: 1 as const, ar: "كل ضربة", en: "Every beat" },
                  { v: 2 as const, ar: "كل ضربتين", en: "Every 2nd beat" },
                  { v: 4 as const, ar: "كل 4 ضربات", en: "Every 4th beat" },
                ]).map((o) => (
                  <button
                    key={o.v}
                    onClick={() => setBeatDensity(o.v)}
                    className={`flex-1 py-2 rounded-xl text-[10px] font-bold transition-all ${
                      beatDensity === o.v ? "gradient-primary text-primary-foreground shadow-sm" : "bg-secondary text-foreground hover:bg-secondary/80"
                    }`}
                  >
                    {getLang() === "en" ? o.en : o.ar}
                  </button>
                ))}
              </div>
            </div>

            {/* Pre-montage video understanding (measured frames, no guessing) */}
            <div className="rounded-xl border border-border/50 bg-secondary/20 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold text-foreground">
                  {en ? "Understand footage before cutting" : "افهم الفيديو قبل المونتاج"}
                </p>
                <button
                  type="button"
                  onClick={onAnalyzeFootage}
                  disabled={understandingBusy || busy || videoAndImageMedia.length === 0}
                  className="flex items-center gap-1 px-2 py-1 rounded-lg bg-primary/15 hover:bg-primary/25 border border-primary/30 text-primary text-[10px] font-bold disabled:opacity-40"
                >
                  {understandingBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                  {understandingBusy
                    ? en ? "Analyzing…" : "جارٍ التحليل…"
                    : understanding?.analyzed
                    ? en ? "Re-analyze" : "إعادة التحليل"
                    : en ? "Analyze footage" : "تحليل الفيديو"}
                </button>
              </div>
              {understanding && (
                <div className="space-y-1.5">
                  {understanding.analyzed ? (
                    <>
                      <p className="text-[10px] text-foreground/90 leading-relaxed">
                        {describeUnderstanding(understanding, en ? "en" : "ar")}
                      </p>
                      {suggestFromUnderstanding(understanding).map((s) => (
                        <p key={s.id} className="text-[10px] text-muted-foreground leading-snug flex gap-1.5">
                          <span className="text-primary">•</span>
                          <span>{en ? s.en : s.ar}</span>
                        </p>
                      ))}
                    </>
                  ) : (
                    <p className="text-[10px] text-amber-400 leading-relaxed">
                      {en
                        ? "No frames could be read right now; no scores were invented."
                        : "تعذر قراءة إطارات الفيديو حالياً؛ لم يتم اختراع أي نتائج."}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Action Buttons: Separate Beat Detection vs Auto-Cut */}
            <div className="flex flex-col gap-2 pt-1">
              {totalSelectedFootageDuration > 180 && (
                <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[10px] text-amber-500 font-medium">
                  <Sparkles className="w-3.5 h-3.5 flex-shrink-0 animate-pulse text-amber-400" />
                  <span>
                    {getLang() === "en"
                      ? `Long footage (${Math.round(totalSelectedFootageDuration)}s) detected: using adaptive turbo analysis.`
                      : `مقاطع طويلة (${Math.round(totalSelectedFootageDuration)} ثانية): سيتم تطبيق التحليل السريع الذكي لتفادي البطء.`}
                  </span>
                </div>
              )}

              {busy && (
                <div className="p-3 rounded-xl bg-card border border-primary/30 flex flex-col gap-2 shadow-inner animate-pulse">
                  <div className="flex items-center justify-between text-[11px] font-bold text-foreground">
                    <span className="flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
                      <span>{beatProgressText || (getLang() === "en" ? "Analyzing in background..." : "جاري التحليل في الخلفية...")}</span>
                    </span>
                    <span className="font-mono text-primary font-extrabold">{beatProgress}%</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-secondary overflow-hidden">
                    <div
                      className="h-full gradient-primary transition-all duration-300 rounded-full"
                      style={{ width: `${Math.max(5, Math.min(100, beatProgress))}%` }}
                    />
                  </div>
                </div>
              )}

              {audioBeats && audioBeats.length > 0 && (
                <div className="flex items-center justify-between px-2 py-1 rounded-lg bg-primary/10 border border-primary/20 text-[10px] font-bold text-primary">
                  <span>
                    {getLang() === "en"
                      ? `${audioBeats.length} beat points active on timeline`
                      : `نقاط الإيقاع المضيئة على المسار: ${audioBeats.length} ضربة`}
                  </span>
                  <button
                    onClick={() => {
                      if (activeAudioTrack) {
                        updateAudioTrack(activeAudioTrack.id, { beats: [] });
                      }
                      setAudioBeats([]);
                    }}
                    className="text-muted-foreground hover:text-destructive text-[9px] underline"
                  >
                    {getLang() === "en" ? "Clear" : "إخفاء Points"}
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={onDetectBeatsOnly}
                  disabled={busy || !audioTracks.length}
                  className="flex items-center justify-center gap-1.5 p-3 rounded-xl bg-secondary hover:bg-secondary/80 border border-primary/30 text-foreground text-xs font-bold disabled:opacity-40 transition-transform active:scale-[0.98] shadow-sm"
                >
                  {busy ? (
                    <Loader2 className="w-4 h-4 animate-spin text-primary" />
                  ) : (
                    <Activity className="w-4 h-4 text-primary animate-pulse" />
                  )}
                  <span className="truncate">
                    {getLang() === "en" ? "1. Detect Beats Only" : "1. كشف وإظهار الإيقاع"}
                  </span>
                </button>

                <button
                  onClick={onCutAtBeats}
                  disabled={busy || !audioTracks.length}
                  className="flex items-center justify-center gap-1.5 p-3 rounded-xl gradient-primary text-primary-foreground text-xs font-bold disabled:opacity-40 transition-transform active:scale-[0.98] shadow-md"
                >
                  {busy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Scissors className="w-4 h-4" />
                  )}
                  <span className="truncate">
                    {getLang() === "en" ? "2. Auto-Cut Video" : "2. قص الفيديو على الضربة"}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

    </DraggableLibrarySheet>
  );
};

export default MusicPanel;
