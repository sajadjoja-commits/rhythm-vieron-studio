import { useEffect, useMemo, useRef, useState } from "react";
import { Sparkles, Plus, X, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useMedia } from "@/context/MediaContext";
import { getLang } from "@/lib/i18n";
import { MOTION_PRESETS, type MotionCategory } from "@/lib/motionGraphics";
import { READY_MOTION_ASSETS, type ReadyMotionCategory } from "@/lib/motionAssets";
import { directMotion, type DirectorStyle } from "@/lib/motionDirector";
import {
  buildTopicMotionOverlays,
  planTopicMotionGraphics,
} from "@/lib/motionPlanner";
import { analyzeDirectorVideo } from "@/services/agent/videoUnderstanding";
import { parseMotionPresetHints, parseMotionStyleHint } from "@/services/agent/brief";
import { normalizeArabic } from "@/services/agent/text";
import type { DirectorUnderstanding } from "@/services/agent/types";
import MotionGraphicCanvas from "./MotionGraphicCanvas";
import { toast } from "sonner";

export default function MotionLibrary({ currentTime, selectedId, onSelect }: { currentTime: number; selectedId: string | null; onSelect: (id: string) => void }) {
  const { clips, media, overlays, setOverlays, updateOverlay, totalDuration } = useMedia();
  const en = getLang() === "en";
  const [script, setScript] = useState("");
  const [style, setStyle] = useState<DirectorStyle>("auto");
  const [category, setCategory] = useState<MotionCategory | "ready">("text");
  const [readyCategory, setReadyCategory] = useState<ReadyMotionCategory>("badge");
  const [progress, setProgress] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);
  const selected = overlays.find(o => o.id === selectedId && o.type === "motion");
  const categories: { id: MotionCategory; label: string }[] = [
    { id: "kinetic", label: en ? "Kinetic" : "تايبوغرافي" },
    { id: "infographic", label: en ? "Infographic" : "إنفوجرافيك" },
    { id: "text", label: en ? "Text" : "نصوص" }, { id: "shape", label: en ? "Shapes" : "أشكال" },
    { id: "intro", label: en ? "Intros" : "مقدمات" }, { id: "3d", label: "3D" }, { id: "sticker", label: en ? "Stickers" : "ملصقات" },
  ];
  const topicPreview = useMemo(() => {
    if (!script.trim()) return null;
    const storyboard = planTopicMotionGraphics({
      prompt: script,
      script,
      language: en ? "en" : "ar",
      style: style === "auto" ? undefined : style,
      duration: totalDuration || 20,
    });
    return storyboard.topic === "general" ? null : storyboard;
  }, [script, en, style, totalDuration]);
  const generate = async () => {
    if (!script.trim() || !totalDuration || !clips.length || abortRef.current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setProgress(0);
    try {
      const normalizedScript = normalizeArabic(script);
      const styleHint = parseMotionStyleHint(normalizedScript);
      const presetHints = parseMotionPresetHints(normalizedScript);
      const resolvedStyle: DirectorStyle = style !== "auto" ? style : styleHint;
      const referencedVideo = clips.some(
        (c) => media.find((item) => item.id === c.mediaId)?.type === "video"
      );
      let understanding: DirectorUnderstanding;
      try {
        understanding = await analyzeDirectorVideo(media, clips, controller.signal, (p) =>
          setProgress(Math.round(Math.min(1, Math.max(0, p)) * 90))
        );
      } catch (error) {
        if ((error as Error)?.name === "AbortError" || controller.signal.aborted) return;
        understanding = {
          analyzed: false,
          sampleCount: 0,
          sourceCount: 0,
          energyPoints: [],
          reason: "failed",
        };
      }
      if (controller.signal.aborted) return;
      const analyzed = Boolean(understanding.analyzed);
      if (!analyzed && referencedVideo && understanding.reason !== "no_video") {
        toast.error(
          en
            ? "Footage analysis failed; your layers were kept. You can add motion manually."
            : "تعذر تحليل الفيديو؛ طبقاتك بقيت محفوظة وتكدر تضيف الحركات يدوياً."
        );
        return;
      }
      const energy = analyzed ? understanding.energyPoints.map((p) => ({ ...p })) : [];
      const storyboard = planTopicMotionGraphics({
        prompt: script,
        script,
        language: en ? "en" : "ar",
        style: resolvedStyle === "auto" ? undefined : resolvedStyle,
        duration: totalDuration,
        hints: presetHints,
      });
      const useStoryboard = storyboard.topic !== "general" && presetHints.length === 0;
      const items = useStoryboard
        ? buildTopicMotionOverlays({
            duration: totalDuration,
            storyboard,
            palette: { accent: storyboard.accent, secondary: storyboard.secondary },
            faces: analyzed ? understanding.faces : undefined,
            energy,
            idPrefix: `director-${Date.now()}`,
            language: en ? "en" : "ar",
          })
        : directMotion({
            script,
            duration: totalDuration,
            energy,
            style: resolvedStyle,
            faces: analyzed ? understanding.faces : undefined,
            presetHints,
            hookTime: analyzed ? understanding.hookTime : undefined,
            idPrefix: `director-${Date.now()}`,
          });
      setOverlays(prev => [...prev.filter(o => !o.id.startsWith("director-")), ...items]);
      if (items[0]) onSelect(items[0].id);
      if (analyzed) {
        toast.success(
          en
            ? `Analysed ${understanding.sampleCount} frames and created ${items.length} motion layers${useStoryboard ? ` (${storyboard.topicLabelEn} storyboard)` : ""}`
            : `حلّلت ${understanding.sampleCount} إطارًا وأنشأت ${items.length} طبقة موشن${useStoryboard ? ` (سرد بصري: ${storyboard.topicLabelAr})` : ""}`
        );
      } else {
        toast.message(
          en
            ? `Created ${items.length} motion layers from your topic only — no video frames were analysed.`
            : `أنشأت ${items.length} طبقة موشن حسب موضوع الفيديو فقط — لم تُحلَّل إطارات فيديو.`
        );
      }
    } catch (error) {
      if (!controller.signal.aborted) toast.error(en ? "Video analysis failed. No layers were replaced; you can add effects manually." : "تعذر تحليل الفيديو؛ طبقاتك بقيت محفوظة وتكدر تضيف الحركات يدوياً.");
    } finally { abortRef.current = null; setProgress(null); }
  };
  return <div className="space-y-4">
    <div className="space-y-2">
      <label htmlFor="motion-script" className="text-xs font-semibold">{en ? "Video topic or script" : "موضوع الفيديو أو السكربت"}</label>
      <Textarea id="motion-script" value={script} onChange={e => setScript(e.target.value)} maxLength={5000} disabled={progress !== null} className="min-h-20" placeholder={en ? "e.g. A video about specialty coffee…" : "مثال: فيديو عن القهوة المختصة أو رحلة سفر…"} />
      {topicPreview && (
        <div className="rounded-md border border-primary/25 bg-primary/5 p-2 space-y-1.5" data-motion-storyboard={topicPreview.topic}>
          <p className="text-[11px] font-semibold text-foreground">
            {en ? `Detected topic: ${topicPreview.topicLabelEn}` : `الموضوع المكتشف: ${topicPreview.topicLabelAr}`}
          </p>
          <p className="text-[10px] text-muted-foreground line-clamp-2">{topicPreview.headline}</p>
          <div className="flex flex-wrap gap-1">
            {topicPreview.scenes.map((scene, index) => (
              <span key={`${scene.preset}-${index}`} className="text-[9px] px-1.5 py-0.5 rounded-full bg-secondary text-secondary-foreground">
                {scene.preset}
              </span>
            ))}
          </div>
        </div>
      )}
      <label htmlFor="motion-style" className="text-xs">{en ? "Style" : "الأسلوب"}</label>
      <select id="motion-style" value={style} onChange={e => setStyle(e.target.value as DirectorStyle)} disabled={progress !== null} className="w-full rounded-md border border-input bg-background text-foreground p-2 text-xs">
        <option value="auto">{en ? "Automatic" : "تلقائي"}</option><option value="energetic">{en ? "Energetic" : "حماسي"}</option><option value="cinematic">{en ? "Cinematic" : "سينمائي"}</option><option value="minimal">{en ? "Minimal" : "بسيط"}</option>
      </select>
      <div className="flex gap-2">
        <Button onClick={generate} disabled={!script.trim() || !totalDuration || progress !== null} className="flex-1 text-xs"><Sparkles className="w-4 h-4 mr-1" />{progress !== null ? `${progress}%` : en ? "Analyze & create" : "تحليل وإنشاء"}{progress !== null && <Loader2 className="w-4 h-4 animate-spin" />}</Button>
        {progress !== null && <Button variant="outline" size="icon" onClick={() => abortRef.current?.abort()} aria-label={en ? "Cancel" : "إلغاء"}><X className="w-4 h-4" /></Button>}
      </div>
    </div>
    <div className="flex gap-1 flex-wrap" role="tablist" aria-label={en ? "Motion category" : "نوع الموشن"}>{categories.map(c => <Button key={c.id} role="tab" aria-selected={category === c.id} variant={category === c.id ? "default" : "ghost"} size="sm" className="text-xs px-2" onClick={() => setCategory(c.id)}>{c.label}</Button>)}<Button role="tab" aria-selected={category === "ready"} variant={category === "ready" ? "default" : "ghost"} size="sm" className="text-xs px-2" onClick={() => setCategory("ready")}>{en ? "Ready assets" : "أصول جاهزة"}</Button></div>
    {category === "ready" ? <div className="space-y-2">
      <div className="flex gap-1 flex-wrap" role="tablist" aria-label={en ? "Ready asset category" : "نوع الأصل الجاهز"}>
        {([
          { id: "badge" as const, label: en ? "Badges" : "شارات" },
          { id: "shape" as const, label: en ? "Shapes" : "أشكال" },
          { id: "frame" as const, label: en ? "Frames" : "إطارات" },
        ]).map((c) => (
          <Button key={c.id} role="tab" aria-selected={readyCategory === c.id} variant={readyCategory === c.id ? "secondary" : "ghost"} size="sm" className="text-[11px] h-7 px-2" onClick={() => setReadyCategory(c.id)}>{c.label}</Button>
        ))}
      </div>
      <p className="text-[10px] text-muted-foreground">{en ? "Bundled ready-made graphics — tap to add as an overlay on the timeline." : "رسومات جاهزة مرفقة مع التطبيق — اضغط لإضافتها كطبقة على الخط الزمني."}</p>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        {READY_MOTION_ASSETS.filter((a) => a.category === readyCategory).map((asset) => (
          <Button
            key={asset.id}
            variant="outline"
            aria-label={en ? asset.nameEn : asset.name}
            title={en ? asset.nameEn : asset.name}
            className="h-auto min-h-24 p-2 flex flex-col items-center justify-center gap-1.5 bg-secondary/20"
            disabled={!totalDuration}
            onClick={() => {
              const start = Math.min(currentTime, Math.max(0, totalDuration - 0.1));
              const id = `motion-${crypto.randomUUID()}`;
              const scale = Math.min(1, 180 / Math.max(asset.width, asset.height));
              setOverlays((prev) => [
                ...prev,
                {
                  id,
                  type: "image",
                  url: asset.url,
                  name: en ? asset.nameEn : asset.name,
                  start,
                  end: Math.min(totalDuration, start + asset.defaultDuration),
                  x: 50,
                  y: 50,
                  scale: 1,
                  width: Math.round(asset.width * scale),
                  height: Math.round(asset.height * scale),
                  opacity: 1,
                  rotation: 0,
                  blend: "normal",
                  brightness: 1,
                },
              ]);
              onSelect(id);
            }}
          >
            <img src={asset.url} alt="" className="max-h-16 max-w-full object-contain pointer-events-none" draggable={false} />
            <span className="text-[10px] leading-tight text-center">{en ? asset.nameEn : asset.name}</span>
          </Button>
        ))}
      </div>
    </div> : <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{MOTION_PRESETS.filter(p => p.category === category).map(p => <Button key={p.id} variant="outline" className="h-auto min-h-14 text-xs justify-start whitespace-normal gap-2" disabled={!totalDuration} onClick={() => {
      const start = Math.min(currentTime, Math.max(0, totalDuration - 0.1));
      const id = `motion-${crypto.randomUUID()}`;
      setOverlays(prev => [...prev, { id, type: "motion", url: "", name: en ? p.nameEn : p.name, motion: { preset: p.id, ...p.defaults }, start, end: Math.min(totalDuration, start + p.defaultDuration), x: 50, y: 50, scale: 1, opacity: 1, rotation: 0, blend: "normal" }]);
      onSelect(id);
    }}><Plus className="w-3 h-3 shrink-0" />{en ? p.nameEn : p.name}</Button>)}</div>}
    {selected?.motion && <div className="space-y-3 border-t border-border pt-3">
      <div className="flex justify-center overflow-hidden bg-secondary/30 rounded-md"><MotionGraphicCanvas overlay={selected} currentTime={Math.max(selected.start + 0.8, Math.min(currentTime, selected.end - 0.1))} /></div>
      <label className="block text-xs">{en ? "Text" : "النص"}<Input value={selected.motion.text ?? ""} onChange={e => updateOverlay(selected.id, { motion: { ...selected.motion, preset: selected.motion?.preset ?? "pop-title", text: e.target.value } })} /></label>
      <label className="block text-xs">{en ? "Secondary text" : "النص الفرعي"}<Input value={selected.motion.subText ?? ""} onChange={e => updateOverlay(selected.id, { motion: { ...selected.motion, preset: selected.motion?.preset ?? "pop-title", subText: e.target.value } })} /></label>
      <div className="flex gap-4">{(["color", "accent"] as const).map(key => <label key={key} className="flex items-center gap-2 text-xs">{key === "color" ? en ? "Text color" : "لون النص" : en ? "Accent" : "لون المؤثر"}<input type="color" aria-label={key === "color" ? en ? "Text color" : "لون النص" : en ? "Accent" : "لون المؤثر"} value={selected.motion?.[key] ?? (key === "color" ? "#ffffff" : "#ff3d71")} onChange={e => updateOverlay(selected.id, { motion: { ...selected.motion, preset: selected.motion?.preset ?? "pop-title", [key]: e.target.value } })} className="h-8 w-8 rounded border border-border bg-background" /></label>)}</div>
    </div>}
  </div>;
}