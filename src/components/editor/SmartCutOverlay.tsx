import { useEffect, useRef, useState } from "react";
import { getLang } from "@/lib/i18n";
import { Wand2, X, Check, AudioWaveform, Scissors, Volume2 } from "lucide-react";
import { useMedia, Clip, Caption, OverlayItem } from "@/context/MediaContext";
import { detectSilenceSegments, type SilenceSegment } from "@/lib/videoUtils";
import {
  clipTimelineLen,
  clipTimelineOffsetAtSource,
  remapSpeedCurve,
} from "@/core/media/timeline";
import { toast } from "sonner";

interface Props {
  open: boolean;
  onClose: () => void;
}

const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

type Phase = "config" | "analyzing" | "cutting" | "done" | "error";

// Sensitivity presets — higher sensitivity detects quieter/shorter silences.
const SENS = [
  { id: "low", label: "منخفضة", thresholdDb: -34, minSilenceMs: 700 },
  { id: "med", label: "متوسطة", thresholdDb: -42, minSilenceMs: 450 },
  { id: "high", label: "عالية", thresholdDb: -50, minSilenceMs: 280 },
] as const;

const SmartCutOverlay = ({ open, onClose }: Props) => {
  const { clips,
    getMediaById,
    setClips,
    setCaptions,
    setOverlays,
    setAudioTracks,
    setFilters,
    setVfx,
  } = useMedia();
  const [phase, setPhase] = useState<Phase>("config");
  const [progress, setProgress] = useState(0);
  const [foundCount, setFoundCount] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sens, setSens] = useState(1); // index into SENS
  const runningRef = useRef(false);
  const en = getLang() === "en";

  useEffect(() => {
    if (!open) {
      runningRef.current = false;
      setPhase("config");
      setProgress(0);
      setFoundCount(0);
      setErrorMessage(null);
    }
  }, [open]);

  const fail = (message: string) => {
    setErrorMessage(message);
    setPhase("error");
    toast.error(message);
  };

  const run = async () => {
    if (runningRef.current) return;
    // Unique video media referenced by the timeline.
    const videoMediaIds = Array.from(new Set(clips.map((c) => c.mediaId))).filter((id) => {
      const m = getMediaById(id);
      return m && m.type === "video";
    });
    if (videoMediaIds.length === 0) {
      fail(en ? "No video clips found to analyze." : "لم يتم العثور على مقاطع فيديو لتحليلها.");
      return;
    }
    if (clips.length === 0) {
      fail(en ? "Add video clips to the timeline first." : "أضف مقاطع فيديو إلى الخط الزمني أولاً.");
      return;
    }

    runningRef.current = true;
    setPhase("analyzing");
    setErrorMessage(null);
    setProgress(0);
    setFoundCount(0);
    const timer = setInterval(() => setProgress((p) => Math.min(0.9, p + 0.03)), 120);
    const { thresholdDb, minSilenceMs } = SENS[sens];

    try {
      // Analyze every unique video media and remember its real silent ranges.
      // Decode failures propagate instead of looking like "no silence".
      const silenceByMedia = new Map<string, SilenceSegment[]>();
      const failures: string[] = [];
      for (const mediaId of videoMediaIds) {
        const media = getMediaById(mediaId);
        if (!media) {
          failures.push(`${mediaId}: missing media`);
          continue;
        }
        try {
          const segments = await detectSilenceSegments(media, { thresholdDb, minSilenceMs });
          silenceByMedia.set(mediaId, segments);
        } catch (err: any) {
          console.warn(`[SmartCut] Silence analysis failed for ${media.name || mediaId}:`, err);
          failures.push(`${media.name || mediaId}: ${err?.message || String(err)}`);
        }
      }
      if (silenceByMedia.size === 0) {
        clearInterval(timer);
        fail(
          en
            ? "Could not analyze the audio in these video clips. The media may be unsupported or damaged."
            : "تعذر تحليل الصوت في مقاطع الفيديو هذه. قد يكون الملف غير مدعوم أو تالفاً."
        );
        return;
      }
      if (failures.length > 0) {
        toast.warning(
          en
            ? `Analyzed ${silenceByMedia.size} of ${videoMediaIds.length} media files; ${failures.length} could not be read.`
            : `تم تحليل ${silenceByMedia.size} من ${videoMediaIds.length} ملفات؛ تعذرت قراءة ${failures.length}.`
        );
      }
      clearInterval(timer);
      setPhase("cutting");
      setProgress(0.95);

      // Build the cut-down clip list and the timeline ranges removed while
      // preserving per-clip properties (speed, transitions, keyframes, ...).
      const nextClips: Clip[] = [];
      const removals: Array<{ start: number; end: number }> = [];
      let timelineCursor = 0;
      let removedRanges = 0;

      for (const c of clips) {
        const clipStart = timelineCursor;
        timelineCursor += clipTimelineLen(c);
        const segments = silenceByMedia.get(c.mediaId);
        if (!segments || segments.length === 0) { nextClips.push(c); continue; }

        // Source ranges that survive after removing every silent overlap.
        const kept: Array<[number, number]> = [];
        let cursor = c.in;
        for (const s of segments) {
          const a = Math.max(c.in, s.start);
          const b = Math.min(c.out, s.end);
          if (b <= a + 0.02) continue;
          if (a > cursor) kept.push([cursor, a]);
          cursor = Math.max(cursor, b);
        }
        if (cursor < c.out) kept.push([cursor, c.out]);

        const usable = kept.filter(([a, b]) => b - a >= 0.06);
        if (usable.length === 0) {
          // The whole clip is silent: remove its full timeline span.
          removals.push({
            start: clipStart,
            end: clipStart + clipTimelineLen(c),
          });
          removedRanges++;
          continue;
        }

        // The complement of the kept ranges is what gets removed.
        let complement = c.in;
        for (const [a, b] of usable) {
          if (a > complement) {
            removals.push({
              start: clipStart + clipTimelineOffsetAtSource(c, complement - c.in),
              end: clipStart + clipTimelineOffsetAtSource(c, a - c.in),
            });
            removedRanges++;
          }
          complement = b;
        }
        if (complement < c.out) {
          removals.push({
            start: clipStart + clipTimelineOffsetAtSource(c, complement - c.in),
            end: clipStart + clipTimelineLen(c),
          });
          removedRanges++;
        }

        usable.forEach(([a, b], i) => {
          const remappedCurve = remapSpeedCurve(c.speedCurve, c, { in: a, out: b });
          nextClips.push(
            i === 0
              ? { ...c, in: a, out: b, speedCurve: remappedCurve }
              : {
                  ...c,
                  id: uid(),
                  in: a,
                  out: b,
                  speedCurve: remappedCurve,
                  transitionIn: { type: "none", duration: 0 },
                }
          );
        });
      }

      if (removedRanges === 0 || nextClips.length === 0) {
        setFoundCount(0);
        setProgress(1);
        setPhase("done");
        try { navigator.vibrate?.(20); } catch { /* ignore */ }
        if (removedRanges === 0) {
          toast.info(en ? "No silent passages were found in these clips." : "لم يتم اكتشاف فترات صمت كافية");
        } else {
          toast.info(en ? "All clips were silent; nothing was removed." : "جميع المقاطع صامتة؛ لم يتم حذف أي شيء.");
        }
      } else {
        setFoundCount(removedRanges);
        setProgress(1);
        setPhase("done");
        try { navigator.vibrate?.(20); } catch { /* ignore */ }
        removals.sort((a, b) => a.start - b.start);
        // Maps an old timeline time to the shortened timeline.
        const mapTime = (t: number) => {
          let removed = 0;
          for (const r of removals) {
            if (t <= r.start) break;
            removed += Math.min(t, r.end) - r.start;
          }
          return Math.max(0, t - removed);
        };

        setClips(nextClips);
        setCaptions((prev) =>
          prev
            .map((cap) => {
              const start = mapTime(cap.start);
              const end = mapTime(cap.end);
              return end - start >= 0.05 ? { ...cap, start, end } : null;
            })
            .filter((cap): cap is Caption => Boolean(cap))
        );
        setOverlays((prev) =>
          prev
            .map((o) => {
              const start = mapTime(o.start);
              const end = mapTime(o.end);
              return end - start >= 0.05 ? { ...o, start, end } : null;
            })
            .filter((o): o is OverlayItem => Boolean(o))
        );
        setAudioTracks((prev) =>
          prev.map((track) =>
            track.kind === "music"
              ? track
              : {
                  ...track,
                  start: mapTime(track.start),
                  end: track.end !== undefined ? mapTime(track.end) : undefined,
                }
          )
        );
        setFilters((prev) =>
          prev.map((f) => ({ ...f, start: mapTime(f.start), end: mapTime(f.end) }))
        );
        setVfx((prev) =>
          prev.map((v) => ({ ...v, start: mapTime(v.start), end: mapTime(v.end) }))
        );

        toast.success(`تمت إزالة ${removedRanges} فترة صمت وتقصير الفيديو`);
      }
    } catch (e: any) {
      clearInterval(timer);
      console.error(e);
      fail(e?.message || (en ? "Silence analysis failed." : "فشل تحليل الصوت"));
    } finally {
      runningRef.current = false;
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[70] bg-background/95 backdrop-blur-sm flex flex-col items-center justify-center px-8" dir="rtl">
      <button onClick={onClose} className="absolute top-5 left-5 w-9 h-9 rounded-full bg-secondary flex items-center justify-center">
        <X className="w-5 h-5 text-foreground" />
      </button>

      {/* Icon pulse */}
      <div className="relative mb-8">
        <div className="w-24 h-24 rounded-full gradient-primary flex items-center justify-center glow-primary">
          {phase === "done" ? (
            <Check className="w-10 h-10 text-primary-foreground" />
          ) : phase === "config" ? (
            <Scissors className="w-10 h-10 text-primary-foreground" />
          ) : (
            <AudioWaveform className="w-10 h-10 text-primary-foreground animate-pulse" />
          )}
        </div>
        {phase !== "done" && phase !== "error" && phase !== "config" && (
          <>
            <span className="absolute inset-0 rounded-full border-2 border-primary/40 animate-ping" />
            <span className="absolute -inset-3 rounded-full border border-primary/20 animate-ping" style={{ animationDelay: "300ms" }} />
          </>
        )}
      </div>

      <h3 className="font-heading font-bold text-lg text-foreground mb-1">
        {phase === "config" && "القص الذكي"}
        {phase === "analyzing" && "جارٍ تحليل الصوت..."}
        {phase === "cutting" && "إزالة مناطق الصمت..."}
        {phase === "done" && "اكتمل القص الذكي"}
        {phase === "error" && "تعذّر التحليل"}
      </h3>
      <p className="text-xs text-muted-foreground mb-6 text-center max-w-xs">
        {phase === "error" && errorMessage
          ? errorMessage
          : phase === "done"
          ? foundCount > 0
            ? (en ? `Removed ${foundCount} silent passages and shortened the video` : `تمت إزالة ${foundCount} فترة صمت من الفيديو`)
            : (en ? "No changes were applied" : "لا توجد فترات صمت كافية")
          : (en ? "Analyzes your clip audio and cuts silent gaps automatically while preserving clip settings." : "يكتشف الذكاء الاصطناعي لحظات الصمت في كل المقاطع ويقطعها تلقائياً")}
      </p>

      {/* Config: sensitivity picker */}
      {phase === "config" && (
        <div className="w-full max-w-xs space-y-4 mb-6">
          <div className="space-y-2">
            <p className="text-[11px] font-bold text-muted-foreground flex items-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5 text-primary" /> حساسية اكتشاف الصمت
            </p>
            <div className="flex gap-2">
              {SENS.map((s, i) => (
                <button
                  key={s.id}
                  onClick={() => setSens(i)}
                  className={`flex-1 py-2 rounded-xl text-xs font-bold border transition-all ${
                    sens === i ? "border-primary bg-primary/15 text-primary" : "border-border bg-card text-foreground"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <p className="text-[10px] text-muted-foreground text-center">
              الحساسية الأعلى تقطع فترات صمت أقصر وأخف.
            </p>
          </div>
          <button
            onClick={run}
            className="w-full py-3 rounded-xl gradient-primary text-primary-foreground font-bold text-sm glow-primary flex items-center justify-center gap-2"
          >
            <Wand2 className="w-4 h-4" /> بدء القص الذكي
          </button>
        </div>
      )}

      {/* Equalizer bars while working */}
      {(phase === "analyzing" || phase === "cutting") && (
        <div className="flex items-end gap-1 h-10 mb-6">
          {Array.from({ length: 14 }).map((_, i) => (
            <span
              key={i}
              className="w-1.5 rounded-full gradient-primary"
              style={{
                height: `${20 + Math.abs(Math.sin((i + 1) * 1.3)) * 80}%`,
                animation: `pulse 0.8s ease-in-out ${i * 60}ms infinite alternate`,
              }}
            />
          ))}
        </div>
      )}

      {/* Progress bar */}
      {(phase === "analyzing" || phase === "cutting") && (
        <div className="w-full max-w-xs h-2 rounded-full bg-secondary overflow-hidden mb-6">
          <div className="h-full gradient-primary rounded-full transition-all duration-200" style={{ width: `${progress * 100}%` }} />
        </div>
      )}

      {(phase === "done" || phase === "error") && (
        <button onClick={onClose} className="px-8 py-3 rounded-xl gradient-primary text-primary-foreground font-bold text-sm glow-primary flex items-center gap-2">
          <Wand2 className="w-4 h-4" /> تم
        </button>
      )}
    </div>
  );
};

export default SmartCutOverlay;
