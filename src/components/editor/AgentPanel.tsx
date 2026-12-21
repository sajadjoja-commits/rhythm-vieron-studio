import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { Bot, Check, CircleSlash, Loader2, Play, Sparkles, Square, Undo2, AlertTriangle, Wand2 } from "lucide-react";
import { useMedia, type AudioTrackItem } from "@/context/MediaContext";
import { getLang } from "@/lib/i18n";
import { playSfx } from "@/lib/soundFx";
import { toast } from "sonner";
import { runAutoMontage } from "@/lib/autoMontage";
import { detectSilenceSegments } from "@/lib/videoUtils";
import { captionService } from "@/services/caption/CaptionService";
import { BUILTIN_TRACKS } from "@/lib/builtinMusic";
import DraggableLibrarySheet from "./DraggableLibrarySheet";
import { planAgent } from "@/services/agent/plan";
import { runDirector, type DirectorRunResult } from "@/services/agent/executor";
import { analyzeDirectorVideo } from "@/services/agent/videoUnderstanding";
import type { AgentAspect, AgentProgress, AgentStepStatus } from "@/services/agent/types";

interface Props {
  open: boolean;
  onClose: () => void;
  onApplyAspect: (aspect: AgentAspect) => void;
  onOpenExport: () => void;
}

const T = (ar: string, en: string) => (getLang() === "ar" ? ar : en);

const EXAMPLES_AR = [
  "سوي لي فيديو ريلز سينمائي 30 ثانية مع كابشن وموسيقى",
  "مونتاج حماسي للعبة بدون كابشن",
  "رتب مقاطع السفر في فيديو هادئ مع إزالة الصمت",
  "موشن جرافيك وأشكال هندسية وخطوط مع زوم ان وزوم اوت وكيم فريم",
];

const EXAMPLES_EN = [
  "Make a 30s cinematic reel with captions and music",
  "Energetic gaming montage, no captions",
  "Travel vlog, calm music, remove silence",
  "Add motion graphics, geometric shapes, lines, zoom in/out and keyframes",
];

const STATUS_ICON: Record<AgentStepStatus, ReactNode> = {
  pending: <span className="w-3.5 h-3.5 rounded-full border border-border" />,
  running: <Loader2 className="w-4 h-4 animate-spin text-primary" />,
  done: <Check className="w-4 h-4 text-emerald-400" />,
  skipped: <CircleSlash className="w-4 h-4 text-muted-foreground" />,
  failed: <AlertTriangle className="w-4 h-4 text-amber-400" />,
};

export default function AgentPanel({ open, onClose, onApplyAspect, onOpenExport }: Props) {
  const {
    media, clips, captions, overlays, audioTracks,
    setClips, setFilters, setVfx, setOverlays, setCaptions, setCaptionStyle, setAudioTracks,
    undo,
  } = useMedia();
  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<Partial<Record<string, AgentProgress>>>({});
  const [result, setResult] = useState<DirectorRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const plan = useMemo(() => {
    if (!prompt.trim()) return null;
    try {
      return planAgent(media, prompt);
    } catch {
      return null;
    }
  }, [media, prompt]);

  const applyOutput = useCallback(
    (output: DirectorRunResult["output"], aspect: AgentAspect | undefined) => {
      if (output.clips) setClips(output.clips);
      if (output.filters) setFilters(output.filters);
      if (output.montage) {
        if (!output.filters) setFilters(output.montage.filters ?? []);
        setVfx(output.montage.vfx ?? []);
      }
      if (output.overlays) setOverlays(output.overlays);
      if (output.captions) setCaptions(output.captions);
      if (output.captionStyle) {
        setCaptionStyle((prev) => ({ ...prev, ...output.captionStyle }));
      }

      const baseAudio: AudioTrackItem[] = output.audioTracks ?? audioTracks;
      if (output.music) {
        const track = BUILTIN_TRACKS.find((t) => t.id === output.music!.trackId);
        if (track) {
          const musicTrack: AudioTrackItem = {
            id: `agent_music_${Date.now().toString(36)}`,
            name: track.titleEn || track.title,
            url: track.url,
            coverUrl: track.coverUrl,
            start: output.music.start,
            offset: 0,
            duration: output.music.duration,
            sourceDuration: track.duration ?? output.music.duration,
            volume: output.music.volume,
            muted: false,
            fx: "none",
            color: track.color,
            kind: "music",
            bpm: track.bpm,
          };
          setAudioTracks([...baseAudio, musicTrack]);
        } else {
          setAudioTracks(baseAudio);
        }
      } else if (output.audioTracks) {
        setAudioTracks(output.audioTracks);
      }

      if (aspect) onApplyAspect(aspect);
    },
    [audioTracks, onApplyAspect, setAudioTracks, setCaptionStyle, setCaptions, setClips, setFilters, setOverlays, setVfx]
  );

  const handleRun = async () => {
    if (!prompt.trim()) {
      toast.error(T("اكتب طلبك أولاً", "Describe the edit first"));
      return;
    }
    if (media.length === 0) {
      toast.error(T("أضف فيديو أو صورًا أولاً", "Add video or photos first"));
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setResult(null);
    setError(null);
    setProgress({});

    try {
      const run = await runDirector({
        prompt,
        media,
        clips,
        captions,
        overlays,
        audioTracks,
        deps: {
          analyzeVideo: (m, c, signal, onProgress) =>
            analyzeDirectorVideo(m, c, signal, onProgress),
          runMontage: (m, template, existing, musicUrl, options) =>
            runAutoMontage(m, template, existing, musicUrl, options),
          transcribe: async (source, options) => {
            const segments = await captionService.transcribe(source as File | Blob | string, {
              language: options.language,
              startTime: options.startTime,
              endTime: options.endTime,
              signal: options.signal,
              onProgress: (p) => options.onProgress?.({ phase: p.phase, progress: p.progress, message: p.message }),
            });
            return segments.map((s) => ({ start: s.start, end: s.end, text: s.text, words: s.words }));
          },
          detectSilence: (file) => detectSilenceSegments(file),
          musicLibrary: BUILTIN_TRACKS,
          maxCaptionSources: 4,
          maxCaptionSecondsPerSource: 90,
        },
        callbacks: {
          signal: controller.signal,
          onProgress: (p) => setProgress((prev) => ({ ...prev, [p.step]: p })),
        },
      });

      applyOutput(run.output, run.output.aspect);
      setResult(run);
      playSfx("success");
      toast.success(T("المخرج المحلي خلّص الفيديو — تقدر ترجع بخطوة وحدة", "The local director finished — one undo reverts it"));
      if (run.output.openExport) onOpenExport();
    } catch (err) {
      const aborted = (err as Error)?.name === "AbortError";
      setError(aborted ? T("تم الإيقاف قبل التطبيق.", "Stopped before applying.") : (err as Error)?.message || String(err));
      if (!aborted) {
        toast.error(T("تعذر إكمال الطلب — لم يُغيَّر شيء بعد.", "The request could not finish — nothing was changed yet."));
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleUndo = () => {
    undo();
    setResult(null);
  };

  const steps = plan?.steps ?? [];
  const resultMessage = result ? result.output.messages[getLang() === "ar" ? "ar" : "en"] : "";
  const warnings = [
    ...(plan?.warnings ?? []),
    ...(result?.output.warnings ?? []),
  ].filter((w, i, arr) => arr.indexOf(w) === i);

  return (
    <DraggableLibrarySheet
      open={open}
      onClose={onClose}
      dir={getLang() === "en" ? "ltr" : "rtl"}
      defaultVh={62}
      icon={<Bot className="w-3.5 h-3.5 text-primary-foreground" />}
      title={T("المخرج المحلي", "Local Director")}
      badge={
        <span className="text-[9px] px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 font-bold border border-emerald-500/30">
          {T("بدون إنترنت", "Offline")}
        </span>
      }
      bodyClassName="flex-1 min-h-0 overflow-y-auto no-scrollbar p-3.5 space-y-3"
    >
      {/* Intro */}
      <div className="rounded-2xl border border-border/50 bg-gradient-to-br from-primary/10 via-secondary/30 to-transparent p-3">
        <p className="text-[11px] font-bold text-foreground flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-primary" />
          {T("قل الفكرة، والمخرج يبني الفيديو كامل", "Say the idea — the director builds the whole edit")}
        </p>
        <p className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
          {T(
            "يفهم الفيديو أولاً: يقيس الحركة والسطوع والألوان من إطارات حقيقية على جهازك، ثم يبني المونتاج على الإيقاع ويضيف B-roll وكابشن محلي وموسيقى مرفقة وموشن جرافيك وأشكالًا هندسية وخطوطًا وزومًا بكيم فريم — بدون رفع أي ملف.",
            "Understands the footage first — measuring motion, brightness and colour from real on-device frames — then builds the beat-cut montage and adds B-roll, on-device captions, bundled music, motion graphics, geometric shapes, lines and keyframed zoom. No uploads."
          )}
        </p>
      </div>

      {/* Prompt */}
      <div className="space-y-1.5">
        <label className="text-[10px] font-bold text-muted-foreground">{T("طلبك", "Your brief")}</label>
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={3}
          disabled={running}
          dir={getLang() === "en" ? "ltr" : "rtl"}
          placeholder={T(
            "مثال: سوي لي ريلز سينمائي 30 ثانية مع كابشن وموسيقى هادية",
            "e.g. Make me a 30s cinematic reel with captions and calm music"
          )}
          className="w-full resize-none rounded-xl bg-secondary/40 border border-border/60 px-3 py-2 text-[12px] text-foreground placeholder:text-muted-foreground/60 focus:outline-none focus:border-primary/60"
        />
        <div className="flex flex-wrap gap-1.5">
          {(getLang() === "ar" ? EXAMPLES_AR : EXAMPLES_EN).map((example) => (
            <button
              key={example}
              type="button"
              disabled={running}
              onClick={() => setPrompt(example)}
              className="text-[9.5px] px-2 py-1 rounded-full border border-border/50 bg-secondary/30 text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors disabled:opacity-50"
            >
              {example}
            </button>
          ))}
        </div>
      </div>

      {/* Plan preview */}
      {plan && (
        <div className="rounded-2xl border border-border/50 bg-secondary/20 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-foreground">{T("خطة المخرج", "Director plan")}</span>
            <span className="text-[9px] text-muted-foreground">
              ~{plan.targetDuration}s · {plan.aspect === "keep" ? T("نسبة حالية", "current ratio") : plan.aspect.replace("_", ":")}
            </span>
          </div>
          <div className="space-y-1">
            {steps.map((step) => {
              const p = progress[step.id];
              const status: AgentStepStatus = p?.status ?? (step.enabled ? "pending" : "skipped");
              return (
                <div key={step.id} className="flex items-start gap-2">
                  <div className="mt-0.5 shrink-0">{STATUS_ICON[status]}</div>
                  <div className="min-w-0 flex-1">
                    <p className={`text-[10.5px] font-semibold ${step.enabled ? "text-foreground" : "text-muted-foreground/70"}`}>
                      {getLang() === "ar" ? step.titleAr : step.titleEn}
                    </p>
                    <p className="text-[9px] text-muted-foreground leading-snug">
                      {p?.message || (getLang() === "ar" ? step.detailAr : step.detailEn)}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
          {plan.brief.negations.length > 0 && (
            <p className="text-[9px] text-amber-400/90">
              {T("استثنيت: ", "Excluded: ")}
              {plan.brief.negations.join("، ")}
            </p>
          )}
        </div>
      )}

      {/* Warnings */}
      {warnings.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 space-y-1">
          {warnings.map((warning) => (
            <p key={warning} className="text-[9.5px] text-amber-300/90 leading-snug flex gap-1.5">
              <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
              {warning}
            </p>
          ))}
        </div>
      )}

      {/* Result */}
      {result && (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 space-y-1.5">
          <p className="text-[10.5px] font-bold text-emerald-300 flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5" />
            {T("تم التطبيق على المشروع", "Applied to the project")}
          </p>
          <p className="text-[10px] text-foreground/90 leading-relaxed">{resultMessage}</p>
          <div className="flex gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={handleUndo}
              className="flex items-center gap-1 text-[10px] font-bold px-2.5 py-1.5 rounded-lg bg-secondary/60 border border-border/60 text-foreground hover:bg-secondary"
            >
              <Undo2 className="w-3 h-3" />
              {T("تراجع عن كل الخطوات", "Undo the whole edit")}
            </button>
            {result.output.captionsCreated > 0 && (
              <span className="text-[9px] self-center text-muted-foreground">
                {T(`${result.output.captionsCreated} كابشن`, `${result.output.captionsCreated} captions`)}
              </span>
            )}
          </div>
        </div>
      )}

      {error && (
        <p className="text-[10px] text-destructive bg-destructive/10 border border-destructive/30 rounded-xl p-2.5">{error}</p>
      )}

      {/* Action */}
      <div className="flex gap-2 pb-1">
        {running ? (
          <button
            type="button"
            onClick={handleStop}
            className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-destructive/90 text-destructive-foreground text-[12px] font-bold"
          >
            <Square className="w-3.5 h-3.5" />
            {T("إيقاف", "Stop")}
          </button>
        ) : (
          <button
            type="button"
            onClick={handleRun}
            className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-primary text-primary-foreground text-[12px] font-bold shadow-lg shadow-primary/20 active:scale-[0.99] transition-transform"
          >
            {result ? <Wand2 className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            {result ? T("أعد التنفيذ", "Run again") : T("نفّذ المونتاج", "Run the edit")}
          </button>
        )}
      </div>
    </DraggableLibrarySheet>
  );
}
