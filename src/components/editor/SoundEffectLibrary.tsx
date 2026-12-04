import { useEffect, useRef, useState } from "react";
import { Play, Pause, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LIBRARY_EFFECTS, type LibraryEffect } from "@/lib/audioLibrary";
import { toast } from "sonner";

export function SoundEffectLibrary({ en, busy, onAdd }: { en: boolean; busy: boolean; onAdd: (effect: LibraryEffect) => void }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => { audio.current?.pause(); if (audio.current) { audio.current.removeAttribute("src"); audio.current.load(); } }, []);
  const preview = async (effect: LibraryEffect) => {
    audio.current?.pause();
    if (playing === effect.id) { setPlaying(null); return; }
    const player = new Audio(effect.url);
    audio.current = player;
    player.volume = .7;
    player.onended = () => { if (audio.current === player) setPlaying(null); };
    try { await player.play(); if (audio.current === player) setPlaying(effect.id); }
    catch { setPlaying(null); toast.error(en ? "Unable to preview audio" : "تعذر تشغيل الصوت"); }
  };
  const categories = [{ id: "all", ar: "الكل", en: "All" }, { id: "transition", ar: "انتقالات", en: "Transitions" }, { id: "impact", ar: "ضربات", en: "Impacts" }, { id: "digital", ar: "رقمي", en: "Digital" }, { id: "accent", ar: "تفاصيل", en: "Accents" }];
  const filtered = LIBRARY_EFFECTS.filter(e => (category === "all" || e.category === category) && `${e.title} ${e.titleEn}`.toLowerCase().includes(query.toLowerCase().trim()));
  return <div className="space-y-3">
    <div className="relative"><Search className="absolute start-3 top-3 h-4 w-4 text-muted-foreground" /><Input className="ps-9" aria-label={en ? "Search sound effects" : "بحث المؤثرات الصوتية"} placeholder={en ? "Search sound effects" : "بحث المؤثرات الصوتية"} value={query} onChange={e => setQuery(e.target.value)} /></div>
    <div className="flex gap-1 overflow-x-auto">{categories.map(c => <Button key={c.id} size="sm" variant={category === c.id ? "default" : "outline"} onClick={() => setCategory(c.id)}>{en ? c.en : c.ar}</Button>)}</div>
    {filtered.map(effect => <div key={effect.id} className="flex items-center gap-2 rounded-lg border border-border bg-card p-2">
      <Button size="icon" variant="secondary" aria-label={`${en ? "Preview" : "استماع"} ${en ? effect.titleEn : effect.title}`} title={en ? "Play / pause" : "تشغيل / إيقاف"} onClick={() => void preview(effect)}>{playing === effect.id ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}</Button>
      <div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold text-foreground">{en ? effect.titleEn : effect.title}</p><span className="text-xs text-muted-foreground">{effect.duration.toFixed(1)} {en ? "s" : "ث"}</span></div>
      <Button size="icon" disabled={busy} aria-label={`${en ? "Add" : "إضافة"} ${en ? effect.titleEn : effect.title}`} title={en ? "Add to timeline" : "إضافة للمسار"} onClick={() => { audio.current?.pause(); setPlaying(null); onAdd(effect); }}><Plus className="h-4 w-4" /></Button>
    </div>)}
    {!filtered.length && <p className="py-6 text-center text-sm text-muted-foreground">{en ? "No matches" : "لا توجد نتائج"}</p>}
  </div>;
}