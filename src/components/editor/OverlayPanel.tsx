import { useRef, useState, useEffect, useMemo } from "react";
import { useMedia } from "@/context/MediaContext";
import { 
  X, Layers, Plus, Upload, Check, 
  Settings, Scissors, Trash2, ArrowUp, ArrowDown, 
  ChevronsUp, ChevronsDown, Image as ImageIcon, Video as VideoIcon,
  Clock, Sliders, Circle, Square, Star, Heart, Ban, Diamond,
  Download, Search, Loader2, Play, Library
} from "lucide-react";
import {
  STOCK_OVERLAY_CATEGORIES,
  STOCK_OVERLAY_ITEMS,
  filterStockOverlays,
  fetchStockOverlayFile,
  getStockOverlayCategoryLabel,
  getStockOverlayCounts,
  stockOverlayDefaultDuration,
  stockOverlayDefaultScale,
  stockOverlayDisplayName,
  type StockOverlayCategoryFilter,
  type StockOverlayItem,
} from "@/lib/stockOverlays";
import type { MaskShape, MaskKeyframe } from "@/lib/maskEngine";
import { getLang } from "@/lib/i18n";
import { playSfx } from "@/lib/soundFx";
import { toast } from "sonner";
import DraggableLibrarySheet from "./DraggableLibrarySheet";
import MotionLibrary from "./MotionLibrary";
import { Button } from "@/components/ui/button";
import { Sparkles } from "lucide-react";
import { isNativePlatform, pickNativeMedia } from "@/lib/nativeMediaPick";
import { matchesAccept } from "@/lib/mediaValidation";

interface Props {
  open: boolean;
  onClose: () => void;
  currentTime: number;
}

type TabType = "layers" | "adjust" | "trim" | "mask" | "motion" | "stock";

const OverlayPanel = ({ open, onClose, currentTime }: Props) => {
  const { 
    overlays = [], 
    addOverlay, 
    updateOverlay, 
    removeOverlay, 
    setOverlays, 
    totalDuration,
    clips = [],
    media = [],
    resolveTimelineTime,
    removeClip
  } = useMedia();

  const inputRef = useRef<HTMLInputElement>(null);
  const [activeTab, setActiveTab] = useState<TabType>("layers");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [stockQuery, setStockQuery] = useState("");
  const [stockCategory, setStockCategory] = useState<StockOverlayCategoryFilter>("all");
  const [stockBusyId, setStockBusyId] = useState<string | null>(null);
  const en = getLang() === "en";
  const lang: "ar" | "en" = en ? "en" : "ar";

  const stockCounts = useMemo(() => getStockOverlayCounts(STOCK_OVERLAY_ITEMS), []);
  const filteredStock = useMemo(
    () => filterStockOverlays({ query: stockQuery, category: stockCategory, lang, items: STOCK_OVERLAY_ITEMS }),
    [stockQuery, stockCategory, lang]
  );

  const handleConvertVideoToOverlay = () => {
    playSfx("click");
    const resolved = resolveTimelineTime(currentTime);
    if (!resolved || !resolved.clip) {
      toast.error(en ? "No video clip found under playhead" : "لا يوجد مقطع فيديو عند مؤشر التشغيل لتحويله إلى تراكب");
      return;
    }

    const currentClip = resolved.clip;
    const mediaItem = media.find(m => m.id === currentClip.mediaId);
    if (!mediaItem) {
      toast.error(en ? "Media source not found" : "لم يتم العثور على مصدر الفيديو");
      return;
    }

    const overlayId = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const clipDur = (currentClip.out - currentClip.in) / (currentClip.speed || 1);
    const start = Math.max(0, resolved.clipStart);
    const end = Math.min(totalDuration, start + clipDur);

    const newOverlay = {
      id: overlayId,
      url: mediaItem.url,
      file: mediaItem.file,
      type: (mediaItem.type === "video" ? "video" : "image") as "video" | "image",
      name: `${mediaItem.name || (en ? "Clip" : "مقطع")} (${en ? "Overlay" : "تراكب"})`,
      start,
      end,
      x: 50,
      y: 50,
      scale: 0.5,
      opacity: 1,
      rotation: 0,
      blend: "normal" as const,
      brightness: 1,
      mediaId: mediaItem.id,
      ...(mediaItem.nativePath ? { nativePath: mediaItem.nativePath } : {}),
      ...(mediaItem.nativeUri ? { nativeUri: mediaItem.nativeUri } : {}),
    };

    setOverlays(prev => [...prev, newOverlay]);
    setSelectedId(overlayId);
    setActiveTab("layers");

    toast.success(
      en ? "Video converted to PIP Overlay successfully!" : "تم تحويل مقطع الفيديو إلى طبقة تراكب (PIP) بنجاح!",
      {
        action: clips.length > 1 ? {
          label: en ? "Remove Original Clip" : "حذف المقطع الأصلي",
          onClick: () => {
            removeClip(currentClip.id);
            toast.success(en ? "Original clip removed from main track" : "تم حذف المقطع الأصلي من المسار الرئيسي");
          }
        } : undefined
      }
    );
  };

  // Automatically select an active overlay or the first one if nothing is selected
  useEffect(() => {
    if (overlays.length > 0 && !selectedId) {
      const active = overlays.find(o => currentTime >= o.start && currentTime <= o.end);
      if (active) {
        setSelectedId(active.id);
      } else {
        setSelectedId(overlays[0].id);
      }
    } else if (overlays.length === 0 && selectedId !== null) {
      setSelectedId(null);
    }
  }, [overlays, currentTime, selectedId]);

  if (!open) return null;

  const selectedOverlay = overlays.find(o => o.id === selectedId);

  // Layer Sorting actions:
  // In our rendering, overlays later in the array are drawn on top.
  // Move Up (Bring Forward) = shift right (index + 1)
  const moveUp = (index: number) => {
    if (index >= overlays.length - 1) return;
    const copy = [...overlays];
    const temp = copy[index];
    copy[index] = copy[index + 1];
    copy[index + 1] = temp;
    setOverlays(copy);
    playSfx("click");
    toast.success(en ? "Moved layer forward" : "تم نقل الطبقة للأمام");
  };

  // Move Down (Send Backward) = shift left (index - 1)
  const moveDown = (index: number) => {
    if (index <= 0) return;
    const copy = [...overlays];
    const temp = copy[index];
    copy[index] = copy[index - 1];
    copy[index - 1] = temp;
    setOverlays(copy);
    playSfx("click");
    toast.success(en ? "Moved layer backward" : "تم نقل الطبقة للخلف");
  };

  const bringToFront = (index: number) => {
    if (index >= overlays.length - 1) return;
    const copy = [...overlays];
    const [item] = copy.splice(index, 1);
    copy.push(item);
    setOverlays(copy);
    playSfx("success");
    toast.success(en ? "Brought layer to front" : "تم إحضار الطبقة للمقدمة");
  };

  const sendToBack = (index: number) => {
    if (index <= 0) return;
    const copy = [...overlays];
    const [item] = copy.splice(index, 1);
    copy.unshift(item);
    setOverlays(copy);
    playSfx("success");
    toast.success(en ? "Sent layer to back" : "تم إرسال الطبقة للمؤخرة");
  };

  // Add validated overlay files from either the native picker or browser input.
  const addOverlayFiles = async (files: File[]) => {
    let addedCount = 0;
    let skippedCount = 0;
    for (const file of files) {
      if (!matchesAccept(file, "both")) {
        skippedCount++;
        continue;
      }
      try {
        const id = await addOverlay(file);
        // Give a default length of 4 seconds or remaining duration
        const duration = Math.min(4, Math.max(1, totalDuration - currentTime));
        const start = Math.max(0, currentTime);
        updateOverlay(id, { start, end: Math.min(totalDuration, start + duration) });
        setSelectedId(id);
        addedCount++;
      } catch (err) {
        console.warn("[OverlayPanel] Failed to add overlay:", err);
        skippedCount++;
      }
    }
    if (inputRef.current) inputRef.current.value = "";
    if (addedCount > 0) {
      setActiveTab("layers");
    }
    if (skippedCount > 0) {
      toast.error(
        en
          ? `${skippedCount} unsupported file${skippedCount > 1 ? "s were" : " was"} ignored. Choose images or videos only.`
          : `تم تجاهل ${skippedCount} ملف غير مدعوم. اختر صوراً أو فيديوهات فقط.`
      );
    }
  };

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files?.length) return;
    await addOverlayFiles(Array.from(files));
  };

  const handlePickOverlays = async () => {
    playSfx("click");
    if (!isNativePlatform()) {
      inputRef.current?.click();
      return;
    }
    const result = await pickNativeMedia("media", true);
    if (result.status === "cancelled") return;
    if (result.status === "error") {
      console.warn("[OverlayPanel] Native pick failed, falling back to input:", result.message);
      toast.error(en ? "Could not open the file picker. Please try again." : "تعذر فتح منتقي الملفات. حاول مرة أخرى.");
      inputRef.current?.click();
      return;
    }
    await addOverlayFiles(result.files);
  };

  // Adds a bundled stock asset through the normal overlay pipeline.
  const handleAddStockOverlay = async (item: StockOverlayItem) => {
    if (stockBusyId) return;
    playSfx("click");
    setStockBusyId(item.id);
    try {
      const file = await fetchStockOverlayFile(item, lang);
      const id = await addOverlay(file);
      const timelineSpan = totalDuration > 0 ? totalDuration : stockOverlayDefaultDuration(item);
      const start = Math.max(0, Math.min(currentTime, Math.max(0, timelineSpan - 0.5)));
      const duration = Math.max(0.4, Math.min(stockOverlayDefaultDuration(item), timelineSpan - start));
      const end = Math.min(timelineSpan, start + duration);
      const displayName = stockOverlayDisplayName(item, lang);
      updateOverlay(id, {
        start,
        end,
        scale: stockOverlayDefaultScale(item),
        name: displayName,
      });
      setSelectedId(id);
      playSfx("success");
      toast.success(en ? `${displayName} added as overlay` : `تمت إضافة ${displayName} كتراكب`);
    } catch (err) {
      console.warn("[OverlayPanel] Failed to add stock overlay:", err);
      toast.error(
        en
          ? "Could not load this stock asset. Please try again."
          : "تعذر تحميل العنصر الجاهز. حاول مرة أخرى."
      );
    } finally {
      setStockBusyId(null);
    }
  };

  return (
    <DraggableLibrarySheet
      id="overlay-panel-root"
      open={open}
      onClose={onClose}
      dir={en ? "ltr" : "rtl"}
      defaultVh={54}
      icon={<Layers className="w-3.5 h-3.5 text-primary-foreground" />}
      title={en ? "Overlays & Stickers" : "التراكب والملصقات"}
      badge={
        overlays.length > 0 ? (
          <span className="text-[10px] text-primary font-bold font-mono">· {overlays.length}</span>
        ) : null
      }
      headerActions={
        <button
          type="button"
          onClick={handlePickOverlays}
          className="h-7 px-2.5 rounded-lg bg-primary/15 hover:bg-primary/25 text-primary text-[11px] font-bold border border-primary/30 flex items-center gap-1 transition-all active:scale-95"
        >
          <Plus className="w-3 h-3" />
          <span>{en ? "Add" : "إضافة"}</span>
        </button>
      }
      subHeader={
        <div className="grid grid-cols-6 gap-1 bg-secondary/40 p-1 rounded-xl border border-border/30">
          <Button variant={activeTab === "motion" ? "default" : "ghost"} className="h-auto px-1 py-1.5 gap-1 text-[10px]" onClick={() => setActiveTab("motion")}><Sparkles className="w-3 h-3" />{en ? "Motion" : "موشن"}</Button>
          <button
            type="button"
            data-testid="overlay-tab-stock"
            onClick={() => { playSfx("click"); setActiveTab("stock"); }}
            className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[10px] font-bold transition-all ${
              activeTab === "stock"
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Library className="w-3 h-3" />
            <span>{en ? "Stock" : "مكتبة"}</span>
          </button>
          <button
            onClick={() => { playSfx("click"); setActiveTab("layers"); }}
            className={`flex items-center justify-center gap-1 py-1.5 rounded-lg text-[10px] font-bold transition-all ${
              activeTab === "layers" 
                ? "bg-primary text-primary-foreground shadow-xs" 
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Layers className="w-3 h-3" />
            <span>{en ? "Layers" : "الطبقات"}</span>
          </button>
          
          <button
            onClick={() => { 
              if (overlays.length === 0) {
                toast.error(en ? "Please add an overlay first" : "يرجى إضافة تراكب أولاً");
                return;
              }
              playSfx("click"); 
              setActiveTab("adjust"); 
            }}
            disabled={overlays.length === 0}
            className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[10px] font-bold transition-all ${
              overlays.length === 0 ? "opacity-40 cursor-not-allowed" : ""
            } ${
              activeTab === "adjust" 
                ? "bg-primary text-primary-foreground shadow-xs" 
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Sliders className="w-3 h-3" />
            <span>{en ? "Adjust" : "الخصائص"}</span>
          </button>

          <button
            onClick={() => { 
              if (overlays.length === 0) {
                toast.error(en ? "Please add an overlay first" : "يرجى إضافة تراكب أولاً");
                return;
              }
              playSfx("click"); 
              setActiveTab("trim"); 
            }}
            disabled={overlays.length === 0}
            className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[10px] font-bold transition-all ${
              overlays.length === 0 ? "opacity-40 cursor-not-allowed" : ""
            } ${
              activeTab === "trim" 
                ? "bg-primary text-primary-foreground shadow-xs" 
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Scissors className="w-3 h-3" />
            <span>{en ? "Trim" : "التوقيت"}</span>
          </button>
          <button
            onClick={() => {
              if (overlays.length === 0) {
                toast.error(en ? "Please add an overlay first" : "يرجى إضافة تراكب أولاً");
                return;
              }
              playSfx("click");
              setActiveTab("mask");
            }}
            disabled={overlays.length === 0}
            className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[10px] font-bold transition-all ${
              overlays.length === 0 ? "opacity-40 cursor-not-allowed" : ""
            } ${
              activeTab === "mask"
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Circle className="w-3 h-3" />
            <span>{en ? "Mask" : "قناع"}</span>
          </button>
        </div>
      }
    >
      {/* Hidden File Input */}
      <input ref={inputRef} type="file" accept="image/*,video/*" multiple className="hidden" onChange={handleFile} />
      {activeTab === "motion" && <MotionLibrary currentTime={currentTime} selectedId={selectedId} onSelect={setSelectedId} />}

      {/* STOCK LIBRARY: bundled ready-to-use images, backgrounds, scenes, ads & shapes */}
      {activeTab === "stock" && (
        <div className="space-y-2.5" data-testid="stock-overlay-library">
          <div className="flex items-center justify-between">
            <div className="min-w-0">
              <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Library className="w-3.5 h-3.5 text-primary" />
                <span>{en ? "Ready Stock Library" : "المكتبة الجاهزة"}</span>
              </p>
              <p className="text-[10px] text-muted-foreground mt-0.5">
                {en
                  ? "Offline assets included with Vireon — tap the download arrow to add."
                  : "عناصر جاهزة مدمجة داخل فيريون وتعمل بدون إنترنت — اضغط سهم التنزيل لإضافتها."}
              </p>
            </div>
            <span className="text-[10px] font-mono text-muted-foreground px-2 py-0.5 rounded-full bg-secondary shrink-0">
              {filteredStock.length}/{stockCounts.all}
            </span>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
            <input
              type="search"
              data-testid="stock-search-input"
              value={stockQuery}
              onChange={(e) => setStockQuery(e.target.value)}
              aria-label={en ? "Search stock library" : "بحث في المكتبة الجاهزة"}
              placeholder={en ? "Search colors, backgrounds, nature, ads…" : "ابحث في الألوان، الخلفيات، الطبيعة، الإعلانات…"}
              className="w-full h-9 rounded-xl bg-background border border-border/60 ps-8 pe-8 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            />
            {stockQuery && (
              <button
                type="button"
                aria-label={en ? "Clear stock search" : "مسح البحث"}
                onClick={() => setStockQuery("")}
                className="absolute top-1/2 -translate-y-1/2 end-2 p-1 rounded-full text-muted-foreground hover:text-foreground hover:bg-secondary"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="flex gap-1 overflow-x-auto no-scrollbar pb-0.5">
            {([
              { id: "all" as StockOverlayCategoryFilter, label: en ? "All" : "الكل" },
              ...STOCK_OVERLAY_CATEGORIES.map((c) => ({
                id: c.id as StockOverlayCategoryFilter,
                label: en ? c.nameEn : c.nameAr,
              })),
            ]).map((c) => (
              <button
                key={c.id}
                type="button"
                data-testid={`stock-category-${c.id}`}
                onClick={() => { playSfx("click"); setStockCategory(c.id); }}
                className={`shrink-0 px-2.5 h-7 rounded-lg text-[10px] font-bold border transition-all ${
                  stockCategory === c.id
                    ? "bg-primary text-primary-foreground border-primary shadow-xs"
                    : "bg-secondary/40 border-border/40 text-muted-foreground hover:text-foreground"
                }`}
              >
                {c.label} <span className="font-mono opacity-70">({stockCounts[c.id]})</span>
              </button>
            ))}
          </div>

          {filteredStock.length === 0 ? (
            <div className="text-center py-8 px-4 rounded-2xl bg-secondary/20 border border-dashed border-border/40 space-y-1.5">
              <Search className="w-7 h-7 text-muted-foreground/40 mx-auto" />
              <p className="text-xs font-semibold text-foreground">
                {en ? "No stock items match your search" : "لا توجد عناصر مطابقة لبحثك"}
              </p>
              <button
                type="button"
                onClick={() => { setStockQuery(""); setStockCategory("all"); }}
                className="text-[10px] font-bold text-primary hover:underline"
              >
                {en ? "Reset search & filters" : "إعادة ضبط البحث والفلاتر"}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2" data-testid="stock-grid">
              {filteredStock.map((item) => {
                const displayName = stockOverlayDisplayName(item, lang);
                const isBusy = stockBusyId === item.id;
                const disabled = stockBusyId !== null;
                return (
                  <div
                    key={item.id}
                    data-testid={`stock-item-${item.id}`}
                    className="group relative rounded-xl overflow-hidden bg-card border border-border/50 hover:border-primary/60 transition-all"
                  >
                    <div className="relative aspect-square bg-black/30">
                      {item.type === "video" ? (
                        <video
                          src={item.src}
                          muted
                          loop
                          playsInline
                          preload="metadata"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <img
                          src={item.src}
                          alt={displayName}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover"
                        />
                      )}
                      {item.type === "video" && (
                        <span className="absolute top-1 start-1 flex items-center gap-0.5 rounded-md bg-black/65 px-1 py-0.5 text-[8px] font-bold text-white pointer-events-none">
                          <Play className="w-2.5 h-2.5 fill-current" />
                          {item.duration ? `${item.duration.toFixed(1)}s` : (en ? "Video" : "فيديو")}
                        </span>
                      )}
                      <button
                        type="button"
                        data-testid={`stock-add-${item.id}`}
                        disabled={disabled}
                        onClick={() => void handleAddStockOverlay(item)}
                        aria-label={
                          en ? `Download and add ${displayName} as overlay` : `تنزيل وإضافة ${displayName} كتراكب`
                        }
                        title={en ? "Download & add as overlay" : "تنزيل وإضافة كتراكب"}
                        className="absolute bottom-1 end-1 w-8 h-8 rounded-full bg-primary text-primary-foreground shadow-lg flex items-center justify-center transition-all active:scale-90 disabled:opacity-60 disabled:cursor-not-allowed hover:brightness-110"
                      >
                        {isBusy ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Download className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    <p className="px-1.5 py-1 text-[9px] font-bold text-foreground truncate" title={displayName}>
                      {displayName}
                    </p>
                  </div>
                );
              })}
            </div>
          )}

          <p className="text-[9px] text-muted-foreground/80 text-center pt-1">
            {en
              ? "Original Vireon generated assets · free to use in any project · bundled offline"
              : "أصول أصلية مولّدة لفيريون · مجانية الاستخدام في أي مشروع · مدمجة وتعمل دون إنترنت"}
          </p>
        </div>
      )}

          {/* TAB 1: LAYERS & OVERLAYS LIST */}
          {activeTab === "layers" && (
            <div className="space-y-2.5">
              {/* Action Buttons Grid */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={handlePickOverlays}
                  className="w-full py-2.5 px-3 rounded-xl border border-dashed border-primary/40 bg-primary/5 hover:bg-primary/10 flex items-center justify-center gap-1.5 text-primary font-bold text-xs transition-all active:scale-[0.98]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span className="truncate">{en ? "Upload Image/Video" : "رفع صورة أو فيديو"}</span>
                </button>

                <button
                  onClick={handleConvertVideoToOverlay}
                  className="w-full py-2.5 px-3 rounded-xl border border-border bg-secondary/60 hover:bg-secondary flex items-center justify-center gap-1.5 text-foreground font-bold text-xs transition-all active:scale-[0.98]"
                  title={en ? "Convert current video clip under playhead to PIP overlay" : "تحويل مقطع الفيديو عند مؤشر التشغيل إلى طبقة تراكب"}
                >
                  <VideoIcon className="w-3.5 h-3.5 text-primary" />
                  <span className="truncate">{en ? "Clip to Overlay" : "تحويل المقطع لتراكب"}</span>
                </button>
              </div>

              {overlays.length === 0 ? (
                <div className="text-center py-6 bg-secondary/20 rounded-2xl border border-dashed border-border/40">
                  <Layers className="w-8 h-8 text-muted-foreground/40 mx-auto mb-2" />
                  <p className="text-xs text-muted-foreground font-medium">
                    {en ? "No overlays added yet" : "لا توجد طبقات تراكب مضافة بعد"}
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {overlays.map((o, idx) => {
                    const isSelected = o.id === selectedId;
                    return (
                      <div 
                        key={o.id} 
                        onClick={() => setSelectedId(o.id)}
                        className={`flex items-center gap-3 bg-card rounded-2xl p-2.5 border-2 transition-all cursor-pointer ${
                          isSelected 
                            ? "border-primary bg-primary/5 shadow-md" 
                            : "border-border/50 hover:border-border/80 bg-secondary/20"
                        }`}
                      >
                        {/* Thumbnail / Indicator */}
                        <div className="relative w-12 h-12 rounded-xl overflow-hidden bg-black/40 border border-border/40 flex-shrink-0 flex items-center justify-center">
                          {o.type === "motion" ? (
                            <span className="text-primary text-lg font-black">✦</span>
                          ) : o.type === "image" ? (
                            <>
                              <img src={o.url} alt="" loading="lazy" decoding="async" className="w-full h-full object-cover" />
                              <div className="absolute bottom-0.5 right-0.5 bg-black/60 rounded p-0.5">
                                <ImageIcon className="w-2.5 h-2.5 text-white" />
                              </div>
                            </>
                          ) : (
                            <>
                              <video src={o.url} className="w-full h-full object-cover" muted />
                              <div className="absolute bottom-0.5 right-0.5 bg-black/60 rounded p-0.5">
                                <VideoIcon className="w-2.5 h-2.5 text-white" />
                              </div>
                            </>
                          )}
                          
                          {/* Selected marker */}
                          {isSelected && (
                            <div className="absolute inset-0 bg-primary/20 flex items-center justify-center">
                              <Check className="w-5 h-5 text-primary stroke-[3.5px] drop-shadow-md" />
                            </div>
                          )}
                        </div>

                        {/* Name and Duration Info */}
                        <div className="flex-1 min-w-0">
                          <p className={`text-xs font-bold truncate ${isSelected ? "text-primary" : "text-foreground"}`}>
                            {o.name}
                          </p>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-[10px] text-muted-foreground bg-secondary/60 px-1.5 py-0.5 rounded font-mono">
                              {o.start.toFixed(1)}s → {o.end.toFixed(1)}s
                            </span>
                            <span className="text-[10px] text-muted-foreground">
                              {en ? "Layer" : "طبقة"} #{idx + 1}
                            </span>
                          </div>
                        </div>

                        {/* Layer Depth Controls */}
                        <div className="flex items-center gap-1 border-r border-border/40 pr-2 mr-1">
                          <button 
                            onClick={(e) => { e.stopPropagation(); sendToBack(idx); }}
                            disabled={idx === 0}
                            className="p-1 rounded-lg bg-secondary/60 hover:bg-secondary text-foreground hover:text-primary transition-all disabled:opacity-30"
                            title={en ? "Send to bottom layer" : "إرسال لآخر طبقة بالخلف"}
                          >
                            <ChevronsDown className="w-3.5 h-3.5" />
                          </button>
                          <button 
                            onClick={(e) => { e.stopPropagation(); moveDown(idx); }}
                            disabled={idx === 0}
                            className="p-1 rounded-lg bg-secondary/60 hover:bg-secondary text-foreground hover:text-primary transition-all disabled:opacity-30"
                            title={en ? "Send layer backward" : "نقل لأسفل"}
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button 
                            onClick={(e) => { e.stopPropagation(); moveUp(idx); }}
                            disabled={idx === overlays.length - 1}
                            className="p-1 rounded-lg bg-secondary/60 hover:bg-secondary text-foreground hover:text-primary transition-all disabled:opacity-30"
                            title={en ? "Bring layer forward" : "نقل لأعلى"}
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button 
                            onClick={(e) => { e.stopPropagation(); bringToFront(idx); }}
                            disabled={idx === overlays.length - 1}
                            className="p-1 rounded-lg bg-secondary/60 hover:bg-secondary text-foreground hover:text-primary transition-all disabled:opacity-30"
                            title={en ? "Bring to top layer" : "إحضار لأول طبقة بالمقدمة"}
                          >
                            <ChevronsUp className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {/* Delete Action */}
                        <button 
                          onClick={(e) => { 
                            e.stopPropagation(); 
                            playSfx("click");
                            removeOverlay(o.id);
                            toast.success(en ? "Removed overlay" : "تم حذف التراكب بنجاح");
                          }} 
                          className="p-2 rounded-xl bg-destructive/10 text-destructive hover:bg-destructive hover:text-white transition-all ml-1"
                          title={en ? "Delete" : "حذف"}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: EDIT PROPERTIES & TUNE SLIDERS */}
          {activeTab === "adjust" && (
            <div className="space-y-4">
              {!selectedOverlay ? (
                <p className="text-xs text-muted-foreground text-center py-6">
                  {en ? "Please select an overlay from the Layers tab to tune" : "الرجاء تحديد تراكب من علامة تبويب 'الطبقات والترتيب' للبدء في ضبطه"}
                </p>
              ) : (
                <div className="bg-secondary/25 p-4 rounded-2xl border border-border/30 space-y-4">
                  <div className="flex items-center gap-2 border-b border-border/40 pb-2 mb-2">
                    <div className="w-2 h-2 rounded-full bg-primary" />
                    <span className="text-xs font-bold text-foreground truncate">{en ? "Adjusting:" : "تعديل خصائص:"} {selectedOverlay.name}</span>
                  </div>

                  {/* Scale (الحجم) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold text-foreground">
                      <span>{en ? "Scale / Size" : "الحجم والقياس"}</span>
                      <span className="text-primary text-[10px] bg-primary/10 px-1.5 py-0.5 rounded-full font-mono">
                        {Math.round(selectedOverlay.scale * 100)}%
                      </span>
                    </div>
                    <input 
                      type="range" 
                      min={10} 
                      max={300} 
                      step={1} 
                      value={Math.round(selectedOverlay.scale * 100)}
                      onChange={(e) => updateOverlay(selectedOverlay.id, { scale: Number(e.target.value) / 100 })}
                      className="w-full h-2 rounded-lg accent-primary bg-secondary cursor-pointer" 
                    />
                  </div>

                  {/* Opacity (الشفافية) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold text-foreground">
                      <span>{en ? "Opacity / Transparency" : "الشفافية والوضوح"}</span>
                      <span className="text-primary text-[10px] bg-primary/10 px-1.5 py-0.5 rounded-full font-mono">
                        {Math.round((selectedOverlay.opacity ?? 1) * 100)}%
                      </span>
                    </div>
                    <input 
                      type="range" 
                      min={0} 
                      max={100} 
                      step={1} 
                      value={Math.round((selectedOverlay.opacity ?? 1) * 100)}
                      onChange={(e) => updateOverlay(selectedOverlay.id, { opacity: Number(e.target.value) / 100 })}
                      className="w-full h-2 rounded-lg accent-primary bg-secondary cursor-pointer" 
                    />
                  </div>

                  {/* Brightness (السطوع) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold text-foreground">
                      <span>{en ? "Brightness" : "السطوع والإضاءة"}</span>
                      <span className="text-primary text-[10px] bg-primary/10 px-1.5 py-0.5 rounded-full font-mono">
                        {Math.round((selectedOverlay.brightness ?? 1) * 100)}%
                      </span>
                    </div>
                    <input 
                      type="range" 
                      min={0} 
                      max={200} 
                      step={1} 
                      value={Math.round((selectedOverlay.brightness ?? 1) * 100)}
                      onChange={(e) => updateOverlay(selectedOverlay.id, { brightness: Number(e.target.value) / 100 })}
                      className="w-full h-2 rounded-lg accent-primary bg-secondary cursor-pointer" 
                    />
                  </div>

                  {/* Rotation (الدوران) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold text-foreground">
                      <span>{en ? "Rotation" : "زاوية الدوران"}</span>
                      <span className="text-primary text-[10px] bg-primary/10 px-1.5 py-0.5 rounded-full font-mono">
                        {selectedOverlay.rotation ?? 0}°
                      </span>
                    </div>
                    <input 
                      type="range" 
                      min={-180} 
                      max={180} 
                      step={1} 
                      value={selectedOverlay.rotation ?? 0}
                      onChange={(e) => updateOverlay(selectedOverlay.id, { rotation: Number(e.target.value) })}
                      className="w-full h-2 rounded-lg accent-primary bg-secondary cursor-pointer" 
                    />
                  </div>

                  {/* Blend Mode (نوع الدمج) */}
                  <div className="space-y-1.5">
                    <span className="text-xs font-bold text-foreground">{en ? "Blend Mode / Screen Effect" : "نوع دمج الألوان (Blend Mode)"}</span>
                    <select 
                      value={selectedOverlay.blend ?? "normal"}
                      onChange={(e) => updateOverlay(selectedOverlay.id, { blend: e.target.value })}
                      className="w-full text-xs bg-background border border-border rounded-xl px-3 py-2 text-foreground focus:ring-1 focus:ring-primary focus:outline-none"
                    >
                      <option value="normal">{en ? "Normal Blend" : "مزج طبيعي عادي"}</option>
                      <option value="screen">{en ? "Screen (Glow/Remove Black)" : "إضاءة ووهج (Screen)"}</option>
                      <option value="lighten">{en ? "Lighten" : "تفتيح الألوان (Lighten)"}</option>
                      <option value="multiply">{en ? "Multiply (Darken/Remove White)" : "تعتيم وإزالة الأبيض (Multiply)"}</option>
                      <option value="overlay">{en ? "Overlay Contrast" : "تراكب وتباين لوني (Overlay)"}</option>
                      <option value="soft-light">{en ? "Soft Light Glow" : "إضاءة ناعمة خفيفة (Soft Light)"}</option>
                    </select>
                  </div>

                  {/* Position Presets (قوالب التموضع السريع) */}
                  <div className="space-y-1.5 pt-2 border-t border-border/30">
                    <span className="text-xs font-bold text-foreground">{en ? "Position Presets" : "المحاذاة والتموضع السريع"}</span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {[
                        { label: en ? "Center" : "المنتصف", x: 50, y: 50, scale: 0.6 },
                        { label: en ? "Top Left" : "أعلى يسار", x: 25, y: 25, scale: 0.4 },
                        { label: en ? "Top Right" : "أعلى يمين", x: 75, y: 25, scale: 0.4 },
                        { label: en ? "Bottom Left" : "أسفل يسار", x: 25, y: 75, scale: 0.4 },
                        { label: en ? "Bottom Right" : "أسفل يمين", x: 75, y: 75, scale: 0.4 },
                        { label: en ? "PiP Corner" : "زاوية PiP", x: 80, y: 80, scale: 0.32 },
                      ].map((pos, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            playSfx("click");
                            updateOverlay(selectedOverlay.id, { x: pos.x, y: pos.y, scale: pos.scale });
                          }}
                          className="py-1.5 px-2 text-[10px] font-medium rounded-lg bg-background hover:bg-secondary border border-border/40 text-foreground transition-all active:scale-95"
                        >
                          {pos.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Corner Radius (استدارة الحواف) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold text-foreground">
                      <span>{en ? "Rounded Corners" : "استدارة الحواف (Rounded Corners)"}</span>
                      <span className="text-primary text-[10px] bg-primary/10 px-1.5 py-0.5 rounded-full font-mono">
                        {selectedOverlay.cornerRadius ?? 8}px
                      </span>
                    </div>
                    <input 
                      type="range" 
                      min={0} 
                      max={40} 
                      step={1} 
                      value={selectedOverlay.cornerRadius ?? 8}
                      onChange={(e) => updateOverlay(selectedOverlay.id, { cornerRadius: Number(e.target.value) })}
                      className="w-full h-2 rounded-lg accent-primary bg-secondary cursor-pointer" 
                    />
                  </div>

                  {/* Border Width & Color (الإطار الخارجي) */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-bold text-foreground">
                      <span>{en ? "Border" : "حدود الإطار (Border)"}</span>
                      <span className="text-primary text-[10px] bg-primary/10 px-1.5 py-0.5 rounded-full font-mono">
                        {selectedOverlay.borderWidth ?? 0}px
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input 
                        type="range" 
                        min={0} 
                        max={10} 
                        step={1} 
                        value={selectedOverlay.borderWidth ?? 0}
                        onChange={(e) => updateOverlay(selectedOverlay.id, { borderWidth: Number(e.target.value) })}
                        className="flex-1 h-2 rounded-lg accent-primary bg-secondary cursor-pointer" 
                      />
                      <input 
                        type="color" 
                        value={selectedOverlay.borderColor || "#ffffff"}
                        onChange={(e) => updateOverlay(selectedOverlay.id, { borderColor: e.target.value })}
                        className="w-7 h-7 rounded-lg border border-border cursor-pointer p-0 bg-transparent"
                      />
                    </div>
                  </div>

                  {/* Shadow Blur (الظل والعمق) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold text-foreground">
                      <span>{en ? "Shadow Depth" : "ظل التراكب (Shadow Depth)"}</span>
                      <span className="text-primary text-[10px] bg-primary/10 px-1.5 py-0.5 rounded-full font-mono">
                        {selectedOverlay.shadowBlur ?? 0}px
                      </span>
                    </div>
                    <input 
                      type="range" 
                      min={0} 
                      max={30} 
                      step={1} 
                      value={selectedOverlay.shadowBlur ?? 0}
                      onChange={(e) => updateOverlay(selectedOverlay.id, { shadowBlur: Number(e.target.value) })}
                      className="w-full h-2 rounded-lg accent-primary bg-secondary cursor-pointer" 
                    />
                  </div>

                  {/* Video Overlay Audio Controls (خاص بتراكبات الفيديو) */}
                  {selectedOverlay.type === "video" && (
                    <div className="space-y-2 pt-2 border-t border-border/30">
                      <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                        <VideoIcon className="w-3.5 h-3.5 text-primary" />
                        <span>{en ? "Video Overlay Audio" : "صوت فيديو التراكب"}</span>
                      </span>

                      <div className="flex items-center justify-between p-2.5 bg-background rounded-xl border border-border/40">
                        <span className="text-xs text-foreground font-medium">{en ? "Mute Overlay Audio" : "كتم صوت التراكب"}</span>
                        <button
                          type="button"
                          onClick={() => {
                            playSfx("click");
                            updateOverlay(selectedOverlay.id, { muted: selectedOverlay.muted !== true });
                          }}
                          className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                            selectedOverlay.muted === true
                              ? "bg-secondary text-muted-foreground border border-border"
                              : "bg-primary text-primary-foreground"
                          }`}
                        >
                          {selectedOverlay.muted === true ? (en ? "Muted" : "مكتوم") : (en ? "Active" : "مفعّل")}
                        </button>
                      </div>

                      {selectedOverlay.muted !== true && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs font-bold text-foreground">
                            <span>{en ? "Overlay Volume" : "مستوى صوت التراكب"}</span>
                            <span className="text-primary text-[10px] font-mono">
                              {Math.round((selectedOverlay.volume ?? 1) * 100)}%
                            </span>
                          </div>
                          <input 
                            type="range" 
                            min={0} 
                            max={100} 
                            step={1} 
                            value={Math.round((selectedOverlay.volume ?? 1) * 100)}
                            onChange={(e) => updateOverlay(selectedOverlay.id, { volume: Number(e.target.value) / 100 })}
                            className="w-full h-2 rounded-lg accent-primary bg-secondary cursor-pointer" 
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: TRIM & TIMING */}
          {activeTab === "mask" && selectedOverlay && (() => {
            const o = selectedOverlay;
            const eff = o.mask || o;
            const shape = eff.maskShape ?? o.maskShape ?? "none";
            const local = Math.max(0, currentTime - o.start);
            const kfs = eff.maskKeyframes || o.maskKeyframes || [];
            const kfAtNow = kfs.find(k => Math.abs(k.time - local) < 0.05);
            const updateOvMask = (patch: Record<string, any>) => {
              const nextMask = {
                maskShape: eff.maskShape ?? o.maskShape ?? "none",
                maskX: eff.maskX ?? o.maskX ?? 50,
                maskY: eff.maskY ?? o.maskY ?? 50,
                maskSize: eff.maskSize ?? o.maskSize ?? 100,
                maskWidth: eff.maskWidth ?? o.maskWidth ?? 100,
                maskHeight: eff.maskHeight ?? o.maskHeight ?? 100,
                maskFeather: eff.maskFeather ?? o.maskFeather ?? 0,
                maskInverted: eff.maskInverted ?? o.maskInverted ?? false,
                maskKeyframes: eff.maskKeyframes ?? o.maskKeyframes,
                maskPath: eff.maskPath ?? o.maskPath,
                ...patch,
              };
              updateOverlay(o.id, { ...patch, mask: nextMask } as any);
            };
            const shapes: { id: MaskShape; icon: any; label: string }[] = [
              { id: "none", icon: Ban, label: en ? "None" : "بدون" },
              { id: "circle", icon: Circle, label: en ? "Circle" : "دائرة" },
              { id: "rectangle", icon: Square, label: en ? "Rect" : "مستطيل" },
              { id: "rounded-rectangle", icon: Diamond, label: en ? "Rounded" : "حواف دائرية" },
              { id: "star", icon: Star, label: en ? "Star" : "نجمة" },
              { id: "heart", icon: Heart, label: en ? "Heart" : "قلب" },
            ];
            const slider = (label: string, key: "maskX" | "maskY" | "maskSize" | "maskWidth" | "maskHeight" | "maskFeather", min: number, max: number, def: number, unit: string) => (
              <div className="space-y-1.5" key={key}>
                <div className="flex items-center justify-between text-xs font-bold text-foreground">
                  <span>{label}</span>
                  <span className="text-primary text-[10px] bg-primary/10 px-1.5 py-0.5 rounded-full font-mono">{Math.round(((eff as any)[key] ?? (o as any)[key]) ?? def)}{unit}</span>
                </div>
                <input type="range" min={min} max={max} step={1} value={((eff as any)[key] ?? (o as any)[key]) ?? def}
                  onChange={(e) => updateOvMask({ [key]: Number(e.target.value) })}
                  className="w-full h-2 rounded-lg accent-primary bg-secondary cursor-pointer" />
              </div>
            );
            const addKf = () => {
              playSfx("click");
              const k: MaskKeyframe = { time: local, x: eff.maskX ?? o.maskX ?? 50, y: eff.maskY ?? o.maskY ?? 50, size: eff.maskSize ?? o.maskSize ?? 100 };
              const next = [...kfs.filter(x => Math.abs(k.time - local) >= 0.05), k].sort((a, b) => a.time - b.time);
              updateOvMask({ maskKeyframes: next });
              toast.success(en ? "Mask keyframe added" : "تمت إضافة إطار مفتاحي للقناع");
            };
            return (
              <div className="space-y-3">
                <div className="grid grid-cols-6 gap-1.5">
                  {shapes.map(s => {
                    const Icon = s.icon;
                    return (
                      <button key={s.id} type="button"
                        onClick={() => { playSfx("click"); updateOvMask({ maskShape: s.id }); }}
                        className={`flex flex-col items-center gap-1 py-2 rounded-xl border text-[9px] font-bold transition-all active:scale-95 ${shape === s.id ? "border-primary bg-primary/10 text-primary" : "border-border/40 bg-background text-muted-foreground"}`}>
                        <Icon className="w-4 h-4" />
                        <span className="truncate max-w-full">{s.label}</span>
                      </button>
                    );
                  })}
                </div>
                {shape !== "none" && (
                  <>
                    {slider(en ? "Mask Size" : "حجم القناع", "maskSize", 10, 200, 100, "%")}
                    {slider(en ? "Horizontal Position" : "الموضع الأفقي", "maskX", 0, 100, 50, "%")}
                    {slider(en ? "Vertical Position" : "الموضع العمودي", "maskY", 0, 100, 50, "%")}
                    {slider(en ? "Width Stretch" : "تمديد العرض", "maskWidth", 20, 200, 100, "%")}
                    {slider(en ? "Height Stretch" : "تمديد الارتفاع", "maskHeight", 20, 200, 100, "%")}
                    {slider(en ? "Feather / Softness" : "نعومة الحواف", "maskFeather", 0, 50, 0, "px")}
                    <label className="flex items-center justify-between text-xs font-bold text-foreground bg-background border border-border/40 rounded-xl px-3 py-2">
                      <span>{en ? "Invert mask" : "عكس القناع"}</span>
                      <input type="checkbox" checked={!!(eff.maskInverted ?? o.maskInverted)} onChange={(e) => updateOvMask({ maskInverted: e.target.checked })} className="w-4 h-4 accent-primary" />
                    </label>
                    <div className="space-y-2 pt-2 border-t border-border/30">
                      <div className="flex gap-2">
                        <button type="button" onClick={addKf} className="flex-1 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-bold active:scale-95">
                          {kfAtNow ? (en ? "Update keyframe" : "تحديث الإطار المفتاحي") : (en ? "Add keyframe at playhead" : "إضافة إطار مفتاحي عند المؤشر")}
                        </button>
                        {kfs.length > 0 && (
                          <button type="button" onClick={() => { playSfx("click"); updateOvMask({ maskKeyframes: [] }); }} className="px-3 py-2 rounded-xl bg-secondary text-foreground text-xs font-bold active:scale-95">
                            {en ? "Clear" : "مسح"}
                          </button>
                        )}
                      </div>
                      {kfs.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {kfs.map((k, i) => (
                            <button key={i} type="button" onClick={() => updateOvMask({ maskKeyframes: kfs.filter((_, j) => j !== i) })}
                              className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/30">
                              {k.time.toFixed(2)}s ✕
                            </button>
                          ))}
                        </div>
                      )}
                      <p className="text-[10px] text-muted-foreground">{en ? "Move the playhead, adjust position/size, then add a keyframe to animate the mask." : "حرّك المؤشر، عدّل الموضع والحجم، ثم أضف إطاراً مفتاحياً لتحريك القناع."}</p>
                    </div>
                  </>
                )}
              </div>
            );
          })()}

          {activeTab === "trim" && (
            <div className="space-y-4">
              {!selectedOverlay ? (
                <p className="text-xs text-muted-foreground text-center py-6">
                  {en ? "Please select an overlay from the Layers tab to trim" : "الرجاء تحديد تراكب من علامة تبويب 'الطبقات والترتيب' لقص وقته"}
                </p>
              ) : (
                <div className="bg-secondary/25 p-4 rounded-2xl border border-border/30 space-y-4">
                  <div className="flex items-center gap-2 border-b border-border/40 pb-2 mb-2">
                    <Clock className="w-4 h-4 text-primary" />
                    <span className="text-xs font-bold text-foreground truncate">{en ? "Trimming Timeline:" : "تعديل توقيت الظهور والمستجدات:"} {selectedOverlay.name}</span>
                  </div>

                  {/* Current Time Indicator helper */}
                  <div className="bg-primary/5 border border-primary/20 rounded-xl p-2.5 flex items-center justify-between">
                    <span className="text-[11px] text-muted-foreground">{en ? "Current Playhead Position:" : "مؤشر التوقيت الحالي للفيديو:"}</span>
                    <span className="text-xs font-extrabold text-primary font-mono">{currentTime.toFixed(2)}s / {totalDuration.toFixed(1)}s</span>
                  </div>

                  {/* Time controls inputs */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-[11px] text-muted-foreground font-bold">{en ? "Start Time (sec)" : "توقيت البدء (ثانية)"}</label>
                      <input 
                        type="number" 
                        min={0} 
                        max={totalDuration} 
                        step={0.1}
                        value={Number(selectedOverlay.start.toFixed(2))}
                        onChange={(e) => {
                          const val = Math.max(0, Math.min(totalDuration, Number(e.target.value)));
                          updateOverlay(selectedOverlay.id, { start: val, end: Math.max(val + 0.2, selectedOverlay.end) });
                        }}
                        className="w-full text-xs font-mono bg-background border border-border rounded-xl px-3 py-2 text-foreground focus:ring-1 focus:ring-primary focus:outline-none"
                      />
                    </div>
                    
                    <div className="space-y-1.5">
                      <label className="text-[11px] text-muted-foreground font-bold">{en ? "End Time (sec)" : "توقيت الانتهاء (ثانية)"}</label>
                      <input 
                        type="number" 
                        min={selectedOverlay.start + 0.1} 
                        max={totalDuration} 
                        step={0.1}
                        value={Number(selectedOverlay.end.toFixed(2))}
                        onChange={(e) => {
                          const val = Math.max(selectedOverlay.start + 0.2, Math.min(totalDuration, Number(e.target.value)));
                          updateOverlay(selectedOverlay.id, { end: val });
                        }}
                        className="w-full text-xs font-mono bg-background border border-border rounded-xl px-3 py-2 text-foreground focus:ring-1 focus:ring-primary focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Quick-snap buttons (أزرار الاختصار الذكي) */}
                  <div className="space-y-2 pt-1 border-t border-border/30">
                    <span className="text-[11px] font-bold text-muted-foreground">{en ? "Quick Align Actions" : "أزرار المحاذاة والقص السريع للوقت الحالي"}</span>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={() => {
                          playSfx("click");
                          const startVal = Math.min(currentTime, totalDuration - 0.2);
                          updateOverlay(selectedOverlay.id, { 
                            start: startVal, 
                            end: Math.max(startVal + 0.2, selectedOverlay.end) 
                          });
                          toast.success(en ? "Start time set to current" : "تم ضبط توقيت البداية عند الوقت الحالي");
                        }}
                        className="py-2 px-3 rounded-xl bg-secondary hover:bg-secondary/80 border border-border/40 text-xs text-foreground font-bold transition-all active:scale-95 flex items-center justify-center gap-1"
                      >
                        <Clock className="w-3.5 h-3.5 text-primary" />
                        <span>{en ? "Start at Current" : "البدء عند المؤشر"}</span>
                      </button>

                      <button
                        onClick={() => {
                          playSfx("click");
                          const endVal = Math.max(currentTime, selectedOverlay.start + 0.2);
                          updateOverlay(selectedOverlay.id, { end: endVal });
                          toast.success(en ? "End time set to current" : "تم ضبط توقيت الانتهاء عند الوقت الحالي");
                        }}
                        className="py-2 px-3 rounded-xl bg-secondary hover:bg-secondary/80 border border-border/40 text-xs text-foreground font-bold transition-all active:scale-95 flex items-center justify-center gap-1"
                      >
                        <Clock className="w-3.5 h-3.5 text-destructive" />
                        <span>{en ? "End at Current" : "الانتهاء عند المؤشر"}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-2 mt-2">
                      <button
                        onClick={() => {
                          playSfx("success");
                          // Make it spanning the entire totalDuration of the video project!
                          updateOverlay(selectedOverlay.id, { start: 0, end: totalDuration });
                          toast.success(en ? "Stretched to full duration" : "تم تمديد التراكب لكامل طول الفيديو");
                        }}
                        className="py-2.5 px-3 rounded-xl bg-primary/10 hover:bg-primary/20 text-xs text-primary font-bold transition-all active:scale-95 flex items-center justify-center gap-1 border border-primary/20"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>{en ? "Span Full Video Project" : "تمديد لكامل مدة المخطط الزمني"}</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
    </DraggableLibrarySheet>
  );
};

export default OverlayPanel;
