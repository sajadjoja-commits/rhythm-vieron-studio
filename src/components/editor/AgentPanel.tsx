import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Bot,
  Check,
  CircleSlash,
  Loader2,
  Play,
  Sparkles,
  Square,
  Undo2,
  AlertTriangle,
  Wand2,
  Trash2,
  Paperclip,
  HelpCircle,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { useMedia, type AudioTrackItem } from "@/context/MediaContext";
import { getLang } from "@/lib/i18n";
import { playSfx } from "@/lib/soundFx";
import { toast } from "sonner";
import { runAutoMontage } from "@/lib/autoMontage";
import { detectSilenceSegments } from "@/lib/videoUtils";
import { captionService } from "@/services/caption/CaptionService";
import { BUILTIN_TRACKS } from "@/lib/builtinMusic";
import DraggableLibrarySheet from "./DraggableLibrarySheet";
import LocalLlmModelPanel from "@/components/ai/LocalLlmModelPanel";
import { applyPlanOverrides, summarizeMedia } from "@/services/agent/plan";
import { runDirector, type DirectorRunResult } from "@/services/agent/executor";
import { localLlmProvider } from "@/services/agent/llmProvider";
import { describeLlmPlanFallbackReason, resolveLocalLlmPlan } from "@/services/agent/llmPlanner";
import { analyzeDirectorVideo, describeCoverage, describeFaceStatus, describeUnderstanding, describeVisionModelStatus } from "@/services/agent/videoUnderstanding";
import type { AgentAspect, AgentPlanOverrides, AgentProgress, AgentStepId, AgentStepStatus } from "@/services/agent/types";
import {
  appendAgentChatMessage,
  applyClarificationAnswer,
  buildClarifyingQuestions,
  buildFollowUpSuggestions,
  buildFootageAnswer,
  buildHelpAnswer,
  clearAgentChatSession,
  createAgentChatMessage,
  createAgentChatSession,
  explainPlanDecisions,
  loadAgentChatSession,
  resolveAgentTurn,
  saveAgentChatSession,
  type AgentChatContext,
  type AgentChatSession,
} from "@/services/agent/chat";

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

/** Persist unchecked plan steps into the thread so follow-ups keep them off. */
function overridesFromDisabledSteps(ids: AgentStepId[]): AgentPlanOverrides {
  const out: AgentPlanOverrides = {};
  for (const id of ids) {
    if (id === "montage") out.montage = false;
    else if (id === "captions") out.captions = false;
    else if (id === "music") out.music = false;
    else if (id === "broll") out.broll = false;
    else if (id === "silence") out.silence = false;
    else if (id === "speed") out.speedMode = "none";
    else if (id === "transition") out.transition = false;
    else if (id === "motion") out.motion = false;
    else if (id === "shapes") out.shapes = false;
    else if (id === "zoom") out.zoom = false;
    else if (id === "keyframes") out.keyframes = false;
    else if (id === "filter") out.filter = false;
    else if (id === "title") out.title = false;
    else if (id === "export") out.export = false;
  }
  return out;
}

export default function AgentPanel({ open, onClose, onApplyAspect, onOpenExport }: Props) {
  const {
    media, clips, captions, overlays, audioTracks,
    setClips, setFilters, setVfx, setOverlays, setCaptions, setCaptionStyle, setAudioTracks,
    undo,
  } = useMedia();
  const lang = getLang() === "en" ? "en" : "ar";
  const [prompt, setPrompt] = useState("");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<Partial<Record<string, AgentProgress>>>({});
  const [result, setResult] = useState<DirectorRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<AgentChatSession>(() => loadAgentChatSession());
  const [disabledSteps, setDisabledSteps] = useState<AgentStepId[]>([]);
  const [showDecisions, setShowDecisions] = useState(true);
  const [planning, setPlanning] = useState(false);
  const [planningMessage, setPlanningMessage] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setDisabledSteps([]);
  }, [prompt]);

  useEffect(() => {
    saveAgentChatSession(session);
  }, [session]);

  const attachedIds = session.context.attachedMediaIds ?? [];
  const scopedMedia = useMemo(() => {
    if (attachedIds.length === 0) return media;
    const filtered = media.filter((m) => attachedIds.includes(m.id));
    return filtered.length > 0 ? filtered : media;
  }, [media, attachedIds]);

  const turn = useMemo(() => {
    if (!prompt.trim()) return null;
    try {
      return resolveAgentTurn(scopedMedia, prompt, session.context);
    } catch {
      return null;
    }
  }, [scopedMedia, prompt, session.context]);

  const basePlan = turn?.plan ?? null;
  const plan = useMemo(() => {
    if (!basePlan) return null;
    return disabledSteps.length > 0
      ? applyPlanOverrides(basePlan, { disabledStepIds: disabledSteps }, { media: scopedMedia })
      : basePlan;
  }, [basePlan, disabledSteps, scopedMedia]);

  const clarifyingQuestions = useMemo(() => {
    if (!plan || running) return [];
    try {
      return buildClarifyingQuestions(plan.brief, summarizeMedia(scopedMedia));
    } catch {
      return [];
    }
  }, [plan, running, scopedMedia]);

  const decisions = useMemo(() => (plan ? explainPlanDecisions(plan, lang) : []), [plan, lang]);
  const followUpSuggestions = useMemo(
    () => (result ? buildFollowUpSuggestions(result.plan.brief, lang) : []),
    [result, lang]
  );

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
            ...(output.music.fadeIn ? { fadeIn: output.music.fadeIn } : {}),
            ...(output.music.fadeOut ? { fadeOut: output.music.fadeOut } : {}),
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

  const updateAttachedIds = (ids: string[]) => {
    setSession((prev) => ({
      ...prev,
      context: { ...prev.context, attachedMediaIds: ids },
    }));
  };

  const toggleAttachment = (id: string) => {
    const next = attachedIds.includes(id)
      ? attachedIds.filter((item) => item !== id)
      : [...attachedIds, id];
    updateAttachedIds(next);
  };

  const handleClearChat = () => {
    if (running) return;
    clearAgentChatSession();
    setSession(createAgentChatSession());
    setResult(null);
    setError(null);
    setPrompt("");
    setDisabledSteps([]);
  };

  const handleStepToggle = (id: AgentStepId) => {
    if (running) return;
    const baseStep = basePlan?.steps.find((s) => s.id === id);
    if (!baseStep?.enabled || id === "analyze" || id === "finish") return;
    setDisabledSteps((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
    playSfx("click");
  };

  const appendAndSave = (
    base: AgentChatSession,
    message: ReturnType<typeof createAgentChatMessage>,
    context?: AgentChatContext
  ) => {
    const withMessage = appendAgentChatMessage(base, message);
    const next = context ? { ...withMessage, context } : withMessage;
    setSession(next);
  };

  const handleSend = async () => {
    const userText = prompt.trim();
    if (!userText) {
      toast.error(T("اكتب طلبك أولاً", "Describe the edit first"));
      return;
    }
    if (media.length === 0) {
      toast.error(T("أضف فيديو أو صورًا أولاً", "Add video or photos first"));
      return;
    }

    const thread = appendAgentChatMessage(
      session,
      createAgentChatMessage("user", userText)
    );
    setSession(thread);

    const earlyTurn = resolveAgentTurn(scopedMedia, userText, session.context);

    if (earlyTurn.intent === "help") {
      appendAndSave(thread, createAgentChatMessage("assistant", buildHelpAnswer(lang), { status: "info" }));
      setPrompt("");
      setError(null);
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
      if (earlyTurn.intent === "analyze") {
        setProgress({
          analyze: {
            step: "analyze",
            status: "running",
            message: T("أحلل الإطارات محليًا بدون رفع أي ملف…", "Analysing frames locally with no upload…"),
            percent: 5,
          },
        });
        const understanding = await analyzeDirectorVideo(
          scopedMedia,
          clips,
          controller.signal,
          (percent) => {
            setProgress({
              analyze: {
                step: "analyze",
                status: "running",
                message: T(
                  `أقيس الحركة والسطوع والألوان… ${Math.round(percent * 100)}%`,
                  `Measuring motion, brightness and colour… ${Math.round(percent * 100)}%`
                ),
                percent: percent * 100,
              },
            });
          }
        );
        if (controller.signal.aborted) throw Object.assign(new Error("Aborted"), { name: "AbortError" });
        const answer = buildFootageAnswer(understanding, scopedMedia, lang);
        setProgress({
          analyze: {
            step: "analyze",
            status: understanding.analyzed ? "done" : "skipped",
            message: T("خلص التحليل المحلي.", "Local analysis finished."),
            percent: 100,
          },
        });
        appendAndSave(thread, createAgentChatMessage("assistant", answer, { status: "info" }));
        setPrompt("");
        return;
      }

      // Local LLM-assisted structured planning (falls back to deterministic
      // parser when the on-device model is not installed/ready or fails).
      setPlanning(true);
      setPlanningMessage(
        T("النموذج المحلي المحلي يخطط طلبك… (بدون إنترنت)", "Local on-device model is planning… (offline)")
      );
      let plannedTurn: Awaited<ReturnType<typeof resolveLocalLlmPlan>>;
      try {
        plannedTurn = await resolveLocalLlmPlan(
          {
            media: scopedMedia,
            userText,
            context: session.context,
            understanding: result?.output.understanding,
            history: thread.messages,
            signal: controller.signal,
          },
          { provider: localLlmProvider }
        );
      } finally {
        setPlanning(false);
        setPlanningMessage("");
      }
      if (controller.signal.aborted) {
        throw Object.assign(new Error("Aborted"), { name: "AbortError" });
      }
      if (plannedTurn.intent === "analyze" || plannedTurn.intent === "help") {
        throw new Error("Unexpected planner intent");
      }

      const runOverrides: AgentPlanOverrides = {
        ...plannedTurn.overrides,
        ...(disabledSteps.length > 0 ? { disabledStepIds: disabledSteps } : {}),
      };

      const run = await runDirector({
        prompt: plannedTurn.effectivePrompt,
        media: scopedMedia,
        clips,
        captions,
        overlays,
        audioTracks,
        planOverrides: runOverrides,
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
      toast.success(T("المخرج خلّص الفيديو — تقدر ترجع بخطوة وحدة", "The director finished — one undo reverts it"));

      const appliedOverrides: AgentPlanOverrides = {
        ...(plannedTurn.intent === "followup" ? plannedTurn.overrides : {}),
        ...overridesFromDisabledSteps(disabledSteps),
      };
      const nextContext: AgentChatContext = {
        lastPrompt: plannedTurn.effectivePrompt,
        lastUserPrompt: userText,
        overrides: appliedOverrides,
        attachedMediaIds: session.context.attachedMediaIds,
      };
      const outcomeText = run.output.messages[lang] || T("تم تطبيق التعديل.", "The edit was applied.");
      appendAndSave(
        thread,
        createAgentChatMessage("assistant", outcomeText, {
          status: "applied",
          planSource: plannedTurn.source,
          explanation: plannedTurn.explanation,
          ...(plannedTurn.fallbackReason
            ? { planFallbackReason: plannedTurn.fallbackReason }
            : {}),
          planSummary: run.plan.steps
            .filter((s) => s.enabled)
            .map((s) => (lang === "ar" ? s.titleAr : s.titleEn))
            .join(lang === "ar" ? "، " : ", ")
            .slice(0, 240),
        }),
        nextContext
      );
      setPrompt("");
      setDisabledSteps([]);
      if (run.output.openExport) onOpenExport();
    } catch (err) {
      const aborted = (err as Error)?.name === "AbortError";
      const message = aborted
        ? T("تم الإيقاف قبل التطبيق.", "Stopped before applying.")
        : (err as Error)?.message || String(err);
      setError(message);
      if (!aborted) {
        toast.error(T("تعذر إكمال الطلب — لم يُغيَّر شيء بعد.", "The request could not finish — nothing was changed yet."));
      }
      appendAndSave(
        thread,
        createAgentChatMessage("assistant", message, { status: aborted ? "info" : "error" })
      );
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
    const nextContext: AgentChatContext = {
      ...session.context,
      lastPrompt: undefined,
      lastUserPrompt: undefined,
      overrides: undefined,
    };
    appendAndSave(
      session,
      createAgentChatMessage("assistant", T("تم التراجع عن آخر تعديل على المشروع.", "Reverted the last edit to the project."), { status: "undone" }),
      nextContext
    );
  };

  const steps = plan?.steps ?? [];
  const resultMessage = result ? result.output.messages[lang] : "";
  const resultUnderstanding = result?.output.understanding;
  const understandingLine = describeUnderstanding(resultUnderstanding, lang);
  const faceLine = describeFaceStatus(resultUnderstanding, lang);
  const visionLine = describeVisionModelStatus(resultUnderstanding, lang);
  const coverageLine = describeCoverage(resultUnderstanding, lang);
  const sceneObservations = (resultUnderstanding?.scenes ?? []).slice(0, 4);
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
      title={T("المخرج الذكي", "AI Director")}
      badge={
        <span className="text-[9px] px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 font-bold border border-emerald-500/30">
          {T("محلي", "Local")}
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
            "يفهم الفيديو أولاً: يقيس الحركة والسطوع والألوان من إطارات حقيقية، ثم يبني المونتاج على الإيقاع ويضيف B-roll وكابشن وموسيقى مرفقة وموشن جرافيك وأشكالًا هندسية وخطوطًا وزومًا بكيم فريم — بدون رفع أي ملف. تقدر تعدّل الخطة قبل التنفيذ وترسل متابعة مثل «بدون موسيقى» أو «قصّره 15 ثانية».",
            "Understands the footage first — measuring motion, brightness and colour from real frames — then builds the beat-cut montage and adds B-roll, captions, bundled music, motion graphics, geometric shapes, lines and keyframed zoom. No uploads. Edit the plan before running and send follow-ups like “without music” or “make it 15 seconds”."
          )}
        </p>
      </div>

      {/* Local chat model manager (consent, verified on-device install) */}
      <LocalLlmModelPanel />

      {/* Local chat history */}
      {session.messages.length > 0 && (
        <div className="rounded-2xl border border-border/50 bg-secondary/20 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold text-foreground flex items-center gap-1.5">
              <Bot className="w-3 h-3 text-primary" />
              {T("المحادثة المحلية", "Local chat")}
            </span>
            <button
              type="button"
              data-testid="agent-chat-clear"
              disabled={running}
              onClick={handleClearChat}
              className="text-[9px] flex items-center gap-1 px-1.5 py-0.5 rounded-md border border-border/50 text-muted-foreground hover:text-destructive disabled:opacity-40"
            >
              <Trash2 className="w-2.5 h-2.5" />
              {T("مسح", "Clear")}
            </button>
          </div>
          <div
            data-testid="agent-chat-history"
            className="max-h-44 overflow-y-auto no-scrollbar space-y-1.5 pr-0.5"
          >
            {session.messages.map((message) => (
              <div
                key={message.id}
                data-testid={`agent-chat-message-${message.role}`}
                className={`rounded-xl px-2.5 py-1.5 text-[10px] leading-relaxed whitespace-pre-wrap ${
                  message.role === "user"
                    ? "bg-primary/15 border border-primary/25 text-foreground ms-5"
                    : message.status === "error"
                      ? "bg-destructive/10 border border-destructive/30 text-destructive me-5"
                      : "bg-background/50 border border-border/40 text-foreground/90 me-5"
                }`}
              >
                {message.text}
                {message.planSource && (
                  <span
                    data-testid={`agent-chat-plan-source-${message.planSource}`}
                    className="block mt-1 text-[8px] font-semibold text-primary/90"
                  >
                    {message.planSource === "local-llm"
                      ? T("خططها النموذج المحلي على الجهاز", "Planned by the on-device local model")
                      : T("خططها المحلل الحتمي المحلي", "Planned by the local deterministic parser")}
                  </span>
                )}
                {message.explanation && (
                  <span className="block mt-0.5 text-[8.5px] text-muted-foreground">
                    {message.explanation}
                  </span>
                )}
                {message.planFallbackReason && (
                  <span
                    data-testid="agent-chat-plan-fallback"
                    className="block mt-0.5 text-[8.5px] text-amber-400/90"
                  >
                    {describeLlmPlanFallbackReason(message.planFallbackReason, lang)}
                  </span>
                )}
                {message.planSummary && (
                  <span className="block mt-1 text-[8.5px] text-muted-foreground">
                    {T("الخطوات المنفذة: ", "Steps run: ")}
                    {message.planSummary}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Local attachments */}
      {media.length > 0 && (
        <div className="rounded-2xl border border-border/50 bg-secondary/20 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold text-foreground flex items-center gap-1.5">
              <Paperclip className="w-3 h-3 text-primary" />
              {T("مرفقات من مكتبتك (محلي فقط)", "Attached from your library (local only)")}
            </span>
            {attachedIds.length > 0 && (
              <button
                type="button"
                data-testid="agent-attachment-all"
                disabled={running}
                onClick={() => updateAttachedIds([])}
                className="text-[9px] px-1.5 py-0.5 rounded-md border border-border/50 text-muted-foreground hover:text-foreground"
              >
                {T("الكل", "All")}
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {media.slice(0, 12).map((item) => {
              const selected = attachedIds.includes(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`agent-attachment-${item.id}`}
                  disabled={running}
                  onClick={() => toggleAttachment(item.id)}
                  className={`text-[9px] px-2 py-0.5 rounded-full border truncate max-w-[140px] transition-colors disabled:opacity-50 ${
                    selected
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-secondary/40 text-muted-foreground border-border/50 hover:text-foreground"
                  }`}
                  title={item.name}
                >
                  {item.name || item.id}
                </button>
              );
            })}
            {media.length > 12 && (
              <span className="text-[9px] px-1.5 py-0.5 text-muted-foreground">
                +{media.length - 12}
              </span>
            )}
          </div>
          {attachedIds.length > 0 && (
            <p className="text-[9px] text-muted-foreground">
              {T(
                `سيشتغل المخرج على ${scopedMedia.length} مرفق محدد فقط.`,
                `The director will use only the ${scopedMedia.length} selected attachment(s).`
              )}
            </p>
          )}
        </div>
      )}

      {/* Prompt */}
      <div className="space-y-1.5">
        <label className="text-[10px] font-bold text-muted-foreground flex items-center justify-between">
          <span>{T("طلبك", "Your brief")}</span>
          {turn?.intent === "followup" && (
            <span className="text-[8.5px] font-semibold text-primary">
              {T("متابعة للطلب السابق", "Follow-up to the last edit")}
            </span>
          )}
        </label>
        <textarea
          value={prompt}
          data-testid="agent-prompt-input"
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !running) {
              e.preventDefault();
              void handleSend();
            }
          }}
          rows={3}
          disabled={running}
          dir={getLang() === "en" ? "ltr" : "rtl"}
          placeholder={T(
            "مثال: سوي لي ريلز سينمائي 30 ثانية مع كابشن وموسيقى",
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
        <p className="text-[8.5px] text-muted-foreground/80">
          {T(
            "جرّب تسأل «حلل الفيديو» أو «شلون الإضاءة؟» — الجواب من القياس المحلي فقط.",
            "Try asking “analyse the video” or “how is the brightness?” — the answer comes from local measurements only."
          )}
        </p>
      </div>

      {/* Clarifying questions */}
      {clarifyingQuestions.length > 0 && (
        <div
          data-testid="agent-clarifying-questions"
          className="rounded-2xl border border-primary/30 bg-primary/5 p-2.5 space-y-2"
        >
          <p className="text-[10px] font-bold text-foreground flex items-center gap-1.5">
            <HelpCircle className="w-3.5 h-3.5 text-primary" />
            {T("أسئلة سريعة (اختيارية) قبل التنفيذ", "Quick optional clarifications before running")}
          </p>
          {clarifyingQuestions.map((question) => (
            <div key={question.id} className="space-y-1">
              <p className="text-[9.5px] text-muted-foreground">
                {lang === "ar" ? question.questionAr : question.questionEn}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {question.options.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    data-testid={`clarify-${question.id}-${option.id}`}
                    disabled={running}
                    onClick={() => {
                      setPrompt((prev) => applyClarificationAnswer(prev, option, lang));
                      playSfx("click");
                    }}
                    className="text-[9.5px] px-2 py-1 rounded-full border border-primary/30 bg-secondary/40 text-foreground hover:bg-primary/15 transition-colors disabled:opacity-50"
                  >
                    {lang === "ar" ? option.labelAr : option.labelEn}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Plan preview — editable before execution */}
      {plan && (
        <div className="rounded-2xl border border-border/50 bg-secondary/20 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold text-foreground">{T("خطة المخرج", "Director plan")}</span>
            <span className="text-[9px] text-muted-foreground">
              ~{plan.targetDuration}s · {plan.aspect === "keep" ? T("نسبة حالية", "current ratio") : plan.aspect.replace("_", ":")} · {scopedMedia.length} {T("ملف", "file(s)")}
            </span>
          </div>
          <p className="text-[8.5px] text-muted-foreground">
            {T(
              "اضغط على أي خطوة مفعّلة لتعطيلها قبل التنفيذ — الخطوات المطلوبة فعليًا فقط قابلة للتعديل.",
              "Tap any enabled step to disable it before running — only steps with real work are toggleable."
            )}
          </p>
          <div className="space-y-1">
            {steps.map((step) => {
              const p = progress[step.id];
              const status: AgentStepStatus = p?.status ?? (step.enabled ? "pending" : "skipped");
              const baseStep = basePlan?.steps.find((s) => s.id === step.id);
              const toggleable = Boolean(baseStep?.enabled) && step.id !== "analyze" && step.id !== "finish";
              const manuallyDisabled = baseStep?.enabled && !step.enabled;
              return (
                <div key={step.id} className="flex items-start gap-2">
                  <div className="mt-0.5 shrink-0">{STATUS_ICON[status]}</div>
                  <div className="min-w-0 flex-1">
                    <p className={`text-[10.5px] font-semibold ${step.enabled ? "text-foreground" : "text-muted-foreground/70"}`}>
                      {getLang() === "ar" ? step.titleAr : step.titleEn}
                      {manuallyDisabled && (
                        <span className="ms-1 text-[8.5px] font-normal text-amber-400/90">
                          ({T("معطّلة يدويًا", "disabled by you")})
                        </span>
                      )}
                    </p>
                    <p className="text-[9px] text-muted-foreground leading-snug">
                      {p?.message || (getLang() === "ar" ? step.detailAr : step.detailEn)}
                    </p>
                  </div>
                  {toggleable && (
                    <button
                      type="button"
                      data-testid={`agent-step-toggle-${step.id}`}
                      disabled={running}
                      onClick={() => handleStepToggle(step.id)}
                      aria-pressed={!manuallyDisabled}
                      title={step.enabled ? T("تعطيل هذه الخطوة", "Disable this step") : T("إعادة تفعيل الخطوة", "Re-enable this step")}
                      className={`shrink-0 mt-0.5 text-[8.5px] px-1.5 py-0.5 rounded-md border transition-colors disabled:opacity-40 ${
                        step.enabled
                          ? "border-primary/40 bg-primary/15 text-primary"
                          : "border-border/50 bg-secondary/40 text-muted-foreground"
                      }`}
                    >
                      {step.enabled ? T("مفعّلة", "On") : T("معطّلة", "Off")}
                    </button>
                  )}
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
          {decisions.length > 0 && (
            <div className="rounded-xl border border-border/40 bg-background/40 p-2 space-y-1">
              <button
                type="button"
                data-testid="agent-explain-toggle"
                onClick={() => setShowDecisions((v) => !v)}
                className="w-full flex items-center justify-between text-[9.5px] font-bold text-foreground"
              >
                <span>{T("ليش هذي الخطة؟", "Why this plan?")}</span>
                {showDecisions ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
              {showDecisions && (
                <ul data-testid="agent-explain-decisions" className="space-y-1">
                  {decisions.map((line, index) => (
                    <li key={index} className="text-[9px] text-muted-foreground leading-snug">
                      • {line}
                    </li>
                  ))}
                </ul>
              )}
            </div>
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
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            <button
              type="button"
              data-testid="agent-undo-button"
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
          {followUpSuggestions.length > 0 && (
            <div data-testid="agent-followup-suggestions" className="pt-1 space-y-1">
              <p className="text-[9px] font-semibold text-muted-foreground">
                {T("متابعات مقترحة (تعدّل نفس المشروع):", "Suggested follow-ups (edit the same project):")}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {followUpSuggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    data-testid="agent-followup-suggestion"
                    onClick={() => {
                      setPrompt(suggestion);
                      playSfx("click");
                    }}
                    className="text-[9.5px] px-2 py-1 rounded-full border border-primary/30 bg-secondary/40 text-foreground hover:bg-primary/15 transition-colors"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {resultUnderstanding && (
        <div className="rounded-xl border border-border/50 bg-secondary/20 p-2.5 space-y-1">
          <p className="text-[10px] font-bold text-foreground">
            {T("فهم الفيديو على الجهاز", "On-device footage understanding")}
          </p>
          {resultUnderstanding.analyzed ? (
            <>
              {understandingLine && (
                <p className="text-[9.5px] text-muted-foreground leading-snug">{understandingLine}</p>
              )}
              {visionLine && (
                <p className="text-[9.5px] text-muted-foreground leading-snug">{visionLine}</p>
              )}
              {faceLine && (
                <p className="text-[9.5px] text-muted-foreground leading-snug">{faceLine}</p>
              )}
              {coverageLine && (
                <p
                  data-testid="agent-understanding-coverage"
                  className="text-[9.5px] text-muted-foreground leading-snug"
                >
                  {coverageLine}
                </p>
              )}
              {sceneObservations.length > 0 && (
                <ul
                  data-testid="agent-understanding-scenes"
                  className="space-y-0.5 pt-0.5"
                >
                  {sceneObservations.map((scene, index) => (
                    <li
                      key={`${scene.start}-${scene.end}-${index}`}
                      className="text-[9px] text-muted-foreground/90 flex justify-between gap-2"
                    >
                      <span>
                        {T(
                          `مشهد ${index + 1}: ${scene.start.toFixed(1)}–${scene.end.toFixed(1)} ث`,
                          `Scene ${index + 1}: ${scene.start.toFixed(1)}–${scene.end.toFixed(1)}s`
                        )}
                      </span>
                      <span>
                        {T(
                          `حركة ${Math.round(scene.avgMotion * 100)}% · جودة ${Math.round(scene.qualityScore * 100)}%`,
                          `motion ${Math.round(scene.avgMotion * 100)}% · quality ${Math.round(scene.qualityScore * 100)}%`
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <p className="text-[9.5px] text-amber-400/90 leading-snug">
              {resultUnderstanding.reason === "no_video"
                ? T(
                    "لا يوجد فيديو لتحليله — اعتمدت على الصور/الصوت فقط.",
                    "No video to analyse — used images/audio only."
                  )
                : T(
                    "لم يكتمل فهم الفيديو؛ لم تُخترع أي قياسات أو درجات.",
                    "Footage understanding did not complete; no measurements or scores were invented."
                  )}
            </p>
          )}
        </div>
      )}

      {planning && (
        <p
          data-testid="agent-llm-planning"
          className="text-[9.5px] text-primary bg-primary/10 border border-primary/30 rounded-xl p-2.5 flex items-center gap-1.5"
        >
          <Loader2 className="w-3 h-3 animate-spin" />
          {planningMessage}
        </p>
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
            data-testid="agent-send-button"
            onClick={() => { void handleSend(); }}
            className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-primary text-primary-foreground text-[12px] font-bold shadow-lg shadow-primary/20 active:scale-[0.99] transition-transform"
          >
            {result ? <Wand2 className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            {turn?.intent === "analyze"
              ? T("حلّل الفيديو", "Analyse footage")
              : turn?.intent === "followup"
                ? T("نفّذ التعديل", "Apply follow-up")
                : turn?.intent === "help"
                  ? T("إرسال", "Send")
                  : result
                    ? T("أعد التنفيذ", "Run again")
                    : T("نفّذ المونتاج", "Run the edit")}
          </button>
        )}
      </div>
    </DraggableLibrarySheet>
  );
}
