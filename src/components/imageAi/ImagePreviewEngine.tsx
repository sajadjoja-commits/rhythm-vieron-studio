import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  RotateCcw,
  SlidersHorizontal,
  Layers,
  ImageOff,
  AlertTriangle,
} from "lucide-react";
import { playSfx } from "@/lib/soundFx";

export interface ImagePreviewEngineProps {
  originalImage: string;
  processedImage: string;
  originalWidth?: number;
  originalHeight?: number;
  showCheckerboard?: boolean;
  onCheckerboardChange?: (show: boolean) => void;
  aspectRatio?: string;
  className?: string;
  isCutout?: boolean;
  customBgColor?: string;
  customBgImageUrl?: string | null;
  onExportClick?: () => void;
}

export type PreviewMode = "slider" | "processed" | "original";

export const ImagePreviewEngine: React.FC<ImagePreviewEngineProps> = ({
  originalImage,
  processedImage,
  originalWidth,
  originalHeight,
  showCheckerboard = true,
  onCheckerboardChange,
  className = "",
  isCutout = false,
  customBgColor,
  customBgImageUrl,
}) => {
  const [previewMode, setPreviewMode] = useState<PreviewMode>("slider");
  const [sliderPosition, setSliderPosition] = useState<number>(50);
  const [isDraggingSlider, setIsDraggingSlider] = useState<boolean>(false);

  // Zoom & Pan
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [panStart, setPanStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // A broken/empty src must never show a half-rendered or wrong image.
  const [processedError, setProcessedError] = useState(false);
  const [originalError, setOriginalError] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const initialPinchDistRef = useRef<number | null>(null);
  const initialZoomRef = useRef<number>(1);
  const lastTapRef = useRef<number>(0);

  useEffect(() => {
    setProcessedError(false);
    setOriginalError(false);
  }, [originalImage, processedImage]);

  const hasProcessed = Boolean(processedImage) && !processedError;
  const hasOriginal = Boolean(originalImage) && !originalError;
  const hasBoth = hasProcessed && hasOriginal;

  const effectiveMode: PreviewMode = !hasProcessed
    ? hasOriginal
      ? "original"
      : "processed"
    : !hasOriginal
      ? "processed"
      : previewMode;

  const resetZoom = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleResetZoom = useCallback(() => {
    playSfx("click");
    resetZoom();
  }, [resetZoom]);

  const handleSetZoomLevel = (level: number) => {
    playSfx("click");
    setZoom(level);
    if (level === 1) setPan({ x: 0, y: 0 });
  };

  const moveSlider = useCallback((clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const percentage = ((clientX - rect.left) / rect.width) * 100;
    setSliderPosition(Math.max(0, Math.min(100, percentage)));
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const now = Date.now();
    if (now - lastTapRef.current < 300 && e.pointerType !== "mouse") {
      playSfx("click");
      if (zoom > 1.2) {
        resetZoom();
      } else {
        setZoom(2.5);
      }
      lastTapRef.current = 0;
      return;
    }
    lastTapRef.current = now;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* capture is best-effort */
    }
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 1) {
      if (effectiveMode === "slider" && zoom <= 1.01) {
        setIsDraggingSlider(true);
        moveSlider(e.clientX);
        return;
      }
      if (zoom > 1) {
        setIsPanning(true);
        setPanStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
      }
    } else if (activePointersRef.current.size === 2) {
      setIsDraggingSlider(false);
      setIsPanning(false);
      const points = Array.from(activePointersRef.current.values());
      initialPinchDistRef.current = Math.hypot(
        points[0].x - points[1].x,
        points[0].y - points[1].y
      );
      initialZoomRef.current = zoom;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activePointersRef.current.has(e.pointerId)) return;
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 2 && initialPinchDistRef.current) {
      const points = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      const scale = dist / initialPinchDistRef.current;
      setZoom(Math.min(Math.max(initialZoomRef.current * scale, 1), 5));
      return;
    }

    if (isDraggingSlider) {
      moveSlider(e.clientX);
    } else if (isPanning && zoom > 1) {
      setPan({ x: e.clientX - panStart.x, y: e.clientY - panStart.y });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
    if (activePointersRef.current.size < 2) initialPinchDistRef.current = null;
    if (activePointersRef.current.size === 0) {
      setIsDraggingSlider(false);
      setIsPanning(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (effectiveMode !== "slider") return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setSliderPosition((value) => Math.max(0, value - 2));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setSliderPosition((value) => Math.min(100, value + 2));
    } else if (e.key === "Home") {
      e.preventDefault();
      setSliderPosition(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setSliderPosition(100);
    }
  };

  const checkerboardStyle: React.CSSProperties =
    isCutout && showCheckerboard
      ? {
          backgroundImage: `
            linear-gradient(45deg, #1e293b 25%, transparent 25%),
            linear-gradient(-45deg, #1e293b 25%, transparent 25%),
            linear-gradient(45deg, transparent 75%, #1e293b 75%),
            linear-gradient(-45deg, transparent 75%, #1e293b 75%)
          `,
          backgroundSize: "20px 20px",
          backgroundPosition: "0 0, 0 10px, 10px -10px, -10px 0",
          backgroundColor: "#0f172a",
        }
      : customBgColor
        ? { backgroundColor: customBgColor }
        : { backgroundColor: "#090d16" };

  const imageTransform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`;
  const bothAvailable = hasBoth;
  const sourceImage = hasProcessed ? processedImage : originalImage;
  const sourceError = hasProcessed ? processedError : originalError;

  return (
    <div
      className={`flex flex-col w-full h-full min-h-0 select-none overflow-hidden rounded-2xl bg-slate-950 ${className}`}
    >
      {/* Top controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-900/90 border-b border-slate-800 flex-shrink-0">
        <div className="flex items-center gap-1 bg-slate-950/80 p-1 rounded-xl border border-slate-800/80">
          {bothAvailable && (
            <button
              type="button"
              onClick={() => {
                playSfx("click");
                setPreviewMode("slider");
              }}
              className={`px-2.5 py-1 text-[11px] sm:text-xs font-bold rounded-lg transition ${
                effectiveMode === "slider"
                  ? "bg-primary text-primary-foreground shadow"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              قبل / بعد
            </button>
          )}
          {hasProcessed && (
            <button
              type="button"
              onClick={() => {
                playSfx("click");
                setPreviewMode("processed");
              }}
              className={`px-2.5 py-1 text-[11px] sm:text-xs font-bold rounded-lg transition ${
                effectiveMode === "processed"
                  ? "bg-primary text-primary-foreground shadow"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              النتيجة
            </button>
          )}
          {hasOriginal && (
            <button
              type="button"
              onClick={() => {
                playSfx("click");
                setPreviewMode("original");
              }}
              className={`px-2.5 py-1 text-[11px] sm:text-xs font-bold rounded-lg transition ${
                effectiveMode === "original"
                  ? "bg-primary text-primary-foreground shadow"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              الأصل
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {isCutout && onCheckerboardChange && (
            <button
              type="button"
              onClick={() => {
                playSfx("click");
                onCheckerboardChange(!showCheckerboard);
              }}
              className={`p-1.5 rounded-lg border transition ${
                showCheckerboard
                  ? "bg-primary/20 border-primary/50 text-primary"
                  : "bg-slate-800 border-slate-700 text-slate-400"
              }`}
              title="تفعيل خلفية الشفافية (Checkerboard)"
              aria-label="تبديل خلفية الشفافية"
            >
              <Layers className="w-4 h-4" />
            </button>
          )}

          <div className="flex items-center gap-0.5 bg-slate-950/80 p-0.5 rounded-lg border border-slate-800/80 text-xs">
            <button
              type="button"
              onClick={() => handleSetZoomLevel(1)}
              className={`px-1.5 py-0.5 rounded font-medium transition ${
                zoom === 1 ? "bg-slate-700 text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              100%
            </button>
            <button
              type="button"
              onClick={() => handleSetZoomLevel(2)}
              className={`px-1.5 py-0.5 rounded font-medium transition ${
                zoom === 2 ? "bg-slate-700 text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              2x
            </button>
            <button
              type="button"
              onClick={() => handleSetZoomLevel(4)}
              className={`px-1.5 py-0.5 rounded font-medium transition ${
                zoom === 4 ? "bg-slate-700 text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              4x
            </button>
            {zoom > 1 && (
              <button
                type="button"
                onClick={handleResetZoom}
                className="p-1 text-slate-400 hover:text-white"
                title="إعادة ضبط التكبير"
                aria-label="إعادة ضبط التكبير"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Viewport */}
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleKeyDown}
        tabIndex={0}
        role="img"
        aria-label={
          effectiveMode === "slider"
            ? "معاينة قبل وبعد المعالجة"
            : effectiveMode === "processed"
              ? "معاينة النتيجة المعالجة"
              : "معاينة الصورة الأصلية"
        }
        className={`relative flex-1 min-h-0 w-full overflow-hidden touch-none focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${
          effectiveMode === "slider" && zoom <= 1.01
            ? "cursor-ew-resize"
            : zoom > 1
              ? "cursor-grab active:cursor-grabbing"
              : "cursor-default"
        }`}
        style={checkerboardStyle}
      >
        {customBgImageUrl && isCutout && (
          <img
            src={customBgImageUrl}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 w-full h-full object-cover pointer-events-none opacity-90"
          />
        )}

        {sourceError || (!hasProcessed && !hasOriginal) ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-slate-300">
            <div className="w-12 h-12 rounded-2xl bg-slate-800/80 flex items-center justify-center">
              <ImageOff className="w-6 h-6 text-slate-400" />
            </div>
            <p className="text-sm font-bold text-slate-100">تعذر عرض الصورة</p>
            <p className="text-xs text-slate-400 max-w-xs leading-relaxed">
              {processedError && originalError
                ? "تعذر تحميل الصورة الأصلية والنتيجة. أعد المحاولة أو اختر ملفاً آخر."
                : processedError
                  ? "تعذر تحميل صورة النتيجة، لكن يمكنك مقارنتها بالصورة الأصلية."
                  : "تعذر تحميل الصورة الأصلية، لكن النتيجة المعالجة متاحة."}
            </p>
          </div>
        ) : effectiveMode === "slider" ? (
          <>
            {/* Processed (after) full layer */}
            <img
              src={processedImage}
              alt="النتيجة بعد المعالجة"
              draggable={false}
              onError={() => setProcessedError(true)}
              className="absolute inset-0 w-full h-full object-contain pointer-events-none"
              style={{ transform: imageTransform, transformOrigin: "center center" }}
            />

            {/* Original (before) clipped layer — clip-path keeps both images aligned */}
            <div
              className="absolute inset-0 overflow-hidden pointer-events-none"
              style={{ clipPath: `inset(0 ${100 - sliderPosition}% 0 0)` }}
            >
              <img
                src={originalImage}
                alt="الصورة الأصلية قبل المعالجة"
                draggable={false}
                onError={() => setOriginalError(true)}
                className="absolute inset-0 w-full h-full object-contain pointer-events-none"
                style={{ transform: imageTransform, transformOrigin: "center center" }}
              />
            </div>

            {/* Divider */}
            <div
              className="absolute top-0 bottom-0 z-20 flex items-center justify-center pointer-events-none"
              style={{ left: `${sliderPosition}%` }}
            >
              <div className="w-0.5 h-full bg-white/90 shadow-[0_0_12px_rgba(0,0,0,0.8)]" />
              <div className="absolute w-9 h-9 rounded-full bg-white text-slate-900 border-2 border-primary shadow-2xl flex items-center justify-center -translate-x-1/2">
                <SlidersHorizontal className="w-4 h-4 text-primary" />
              </div>
            </div>

            {/* Labels */}
            <span className="absolute top-3 left-3 z-30 px-2.5 py-1 rounded-lg bg-slate-950/75 border border-white/15 text-[11px] font-bold text-slate-100 backdrop-blur-md pointer-events-none">
              قبل
            </span>
            <span className="absolute top-3 right-3 z-30 px-2.5 py-1 rounded-lg bg-primary/90 border border-white/20 text-[11px] font-bold text-white backdrop-blur-md pointer-events-none">
              بعد
            </span>
            <span className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full bg-slate-950/70 border border-white/10 text-[10px] text-slate-200 backdrop-blur-md pointer-events-none whitespace-nowrap">
              اسحب للمقارنة بين الأصل والنتيجة
            </span>
          </>
        ) : (
          <>
            <img
              src={sourceImage}
              alt={effectiveMode === "processed" ? "النتيجة بعد المعالجة" : "الصورة الأصلية"}
              draggable={false}
              onError={() => {
                if (effectiveMode === "processed") setProcessedError(true);
                else setOriginalError(true);
              }}
              className="absolute inset-0 w-full h-full object-contain pointer-events-none"
              style={{ transform: imageTransform, transformOrigin: "center center" }}
            />
            <span className="absolute top-3 left-3 z-30 px-2.5 py-1 rounded-lg bg-slate-950/75 border border-white/15 text-[11px] font-bold text-slate-100 backdrop-blur-md pointer-events-none">
              {effectiveMode === "processed" ? "النتيجة" : "الأصل"}
            </span>
          </>
        )}

        {hasOriginal !== hasProcessed && !sourceError && (
          <div className="absolute bottom-3 left-3 right-3 z-30 flex justify-center pointer-events-none">
            <span className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-400/30 text-[10px] font-bold text-amber-200 backdrop-blur-md">
              <AlertTriangle className="w-3 h-3" />
              {!hasOriginal ? "الصورة الأصلية غير متوفرة — يتم عرض النتيجة فقط" : "النتيجة غير متوفرة — يتم عرض الأصل فقط"}
            </span>
          </div>
        )}

        {showCheckerboard && isCutout && (originalWidth || originalHeight) && (
          <span className="absolute bottom-3 right-3 z-30 px-2 py-0.5 rounded-md bg-slate-950/65 text-[10px] font-mono text-slate-300 pointer-events-none">
            {originalWidth ?? "—"} × {originalHeight ?? "—"}
          </span>
        )}
      </div>
    </div>
  );
};

export default ImagePreviewEngine;
