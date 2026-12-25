import { useRef, memo, useCallback, useState, useEffect, useMemo } from "react";
import { OverlayItem } from "@/context/MediaContext";
import { RotateCw, Maximize2, Move } from "lucide-react";
import { snapPreviewTransform } from "@/lib/timelineSnap";
import { hasMask, maskDataUrl, getEffectiveMask } from "@/lib/maskEngine";
import MotionGraphicCanvas from "./MotionGraphicCanvas";

interface Props {
  overlay: OverlayItem;
  selected: boolean;
  containerRef: React.RefObject<HTMLDivElement | null>;
  currentTime?: number;
  isPlaying?: boolean;
  onSelect: (id: string) => void;
  onUpdate: (id: string, patch: Partial<OverlayItem>) => void;
}

const InteractiveOverlay = memo(({ overlay, selected, containerRef, currentTime = 0, isPlaying = false, onSelect, onUpdate }: Props) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const gestureRef = useRef<{
    mode: "drag" | "scale" | "rotate" | null;
    startX: number;
    startY: number;
    startScale: number;
    startRotation: number;
    startXPercent: number;
    startYPercent: number;
    startDist: number;
    startAngle: number;
  } | null>(null);

  const [showHandles, setShowHandles] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const hideHandlesTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mouseCleanupRef = useRef<(() => void) | null>(null);
  const liveRef = useRef({ overlay, onUpdate });
  liveRef.current = { overlay, onUpdate };

  const clearHideHandlesTimer = useCallback(() => {
    if (hideHandlesTimerRef.current !== null) {
      clearTimeout(hideHandlesTimerRef.current);
      hideHandlesTimerRef.current = null;
    }
  }, []);

  const scheduleHideHandles = useCallback(() => {
    clearHideHandlesTimer();
    hideHandlesTimerRef.current = setTimeout(() => {
      hideHandlesTimerRef.current = null;
      setShowHandles(false);
    }, 2000);
  }, [clearHideHandlesTimer]);

  useEffect(() => {
    return () => {
      clearHideHandlesTimer();
      mouseCleanupRef.current?.();
      mouseCleanupRef.current = null;
    };
  }, [clearHideHandlesTimer]);

  const getDistance = (touches: React.TouchList): number => {
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.hypot(dx, dy);
  };

  const getAngle = (touches: React.TouchList): number => {
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.atan2(dy, dx) * (180 / Math.PI);
  };

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    e.stopPropagation();
    clearHideHandlesTimer();
    onSelect(overlay.id);
    setShowHandles(true);

    const container = containerRef.current;
    if (!container) return;

    if (e.touches.length === 1) {
      // Single finger: drag
      const touch = e.touches[0];
      gestureRef.current = {
        mode: "drag",
        startX: touch.clientX,
        startY: touch.clientY,
        startScale: overlay.scale,
        startRotation: overlay.rotation ?? 0,
        startXPercent: overlay.x,
        startYPercent: overlay.y,
        startDist: 0,
        startAngle: 0,
      };
    } else if (e.touches.length === 2) {
      // Two fingers: scale and/or rotate
      const dist = getDistance(e.touches);
      const angle = getAngle(e.touches);
      gestureRef.current = {
        mode: "scale",
        startX: 0,
        startY: 0,
        startScale: overlay.scale,
        startRotation: overlay.rotation ?? 0,
        startXPercent: overlay.x,
        startYPercent: overlay.y,
        startDist: dist,
        startAngle: angle,
      };
    }
  }, [overlay, containerRef, onSelect, clearHideHandlesTimer]);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    e.stopPropagation();
    const gesture = gestureRef.current;
    const container = containerRef.current;
    if (!gesture || !container) return;

    const rect = container.getBoundingClientRect();

    if (gesture.mode === "drag" && e.touches.length === 1) {
      // Drag: move the overlay
      const touch = e.touches[0];
      const dx = touch.clientX - gesture.startX;
      const dy = touch.clientY - gesture.startY;
      const rawX = Math.max(0, Math.min(100, gesture.startXPercent + (dx / rect.width) * 100));
      const rawY = Math.max(0, Math.min(100, gesture.startYPercent + (dy / rect.height) * 100));
      const snapped = snapPreviewTransform({ x: rawX, y: rawY, rotation: overlay.rotation });
      onUpdate(overlay.id, {
        x: snapped.x,
        y: snapped.y,
        rotation: snapped.rotation,
      });
    } else if (e.touches.length === 2) {
      // Scale and rotate with two fingers
      const dist = getDistance(e.touches);
      const angle = getAngle(e.touches);

      // Scale
      const scaleDelta = dist / gesture.startDist;
      const rawScale = Math.max(0.1, Math.min(3, gesture.startScale * scaleDelta));

      // Rotation
      const angleDelta = angle - gesture.startAngle;
      const rawRotation = gesture.startRotation + angleDelta;

      const snapped = snapPreviewTransform({
        x: gesture.startXPercent,
        y: gesture.startYPercent,
        rotation: rawRotation,
        scale: rawScale,
      });

      onUpdate(overlay.id, {
        scale: snapped.scale ?? rawScale,
        rotation: snapped.rotation ?? rawRotation,
      });
    }
  }, [overlay, containerRef, onUpdate]);

  const handleTouchEnd = useCallback((e: React.TouchEvent) => {
    e.stopPropagation();
    gestureRef.current = null;
    scheduleHideHandles();
  }, [scheduleHideHandles]);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    clearHideHandlesTimer();
    onSelect(overlay.id);
    setShowHandles(true);

    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    mouseCleanupRef.current?.();

    gestureRef.current = {
      mode: "drag",
      startX: e.clientX,
      startY: e.clientY,
      startScale: overlay.scale,
      startRotation: overlay.rotation ?? 0,
      startXPercent: overlay.x,
      startYPercent: overlay.y,
      startDist: 0,
      startAngle: 0,
    };

    const moveHandler = (ev: MouseEvent) => {
      const gesture = gestureRef.current;
      if (!gesture) return;

      const dx = ev.clientX - gesture.startX;
      const dy = ev.clientY - gesture.startY;
      const rawX = Math.max(0, Math.min(100, gesture.startXPercent + (dx / rect.width) * 100));
      const rawY = Math.max(0, Math.min(100, gesture.startYPercent + (dy / rect.height) * 100));
      const snapped = snapPreviewTransform({ x: rawX, y: rawY, rotation: liveRef.current.overlay.rotation });
      liveRef.current.onUpdate(overlay.id, {
        x: snapped.x,
        y: snapped.y,
        rotation: snapped.rotation,
      });
    };

    const cleanup = () => {
      window.removeEventListener("mousemove", moveHandler);
      window.removeEventListener("mouseup", upHandler);
      if (mouseCleanupRef.current === cleanup) mouseCleanupRef.current = null;
    };

    const upHandler = () => {
      gestureRef.current = null;
      cleanup();
      scheduleHideHandles();
    };

    mouseCleanupRef.current = cleanup;
    window.addEventListener("mousemove", moveHandler);
    window.addEventListener("mouseup", upHandler);
  }, [overlay, containerRef, onSelect, clearHideHandlesTimer, scheduleHideHandles]);

  // Mouse wheel scaling uses a non-passive native listener so preventDefault works.
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof el.addEventListener !== "function") return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const live = liveRef.current;
      const delta = e.deltaY > 0 ? -0.05 : 0.05;
      const newScale = Math.max(0.1, Math.min(3, live.overlay.scale + delta));
      live.onUpdate(live.overlay.id, { scale: newScale });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [overlay.id]);

  // Synchronize video overlay playback and timing with main timeline
  useEffect(() => {
    if (overlay.type === "video" && videoRef.current) {
      const vid = videoRef.current;
      const targetTime = Math.max(0, currentTime - overlay.start);
      if (Math.abs(vid.currentTime - targetTime) > 0.15) {
        try {
          vid.currentTime = targetTime;
        } catch {}
      }

      // Overlay video audio is on by default; only an explicit muted=true silences it.
      vid.muted = overlay.muted === true;
      vid.volume = Math.max(0, Math.min(1, overlay.volume ?? 1));

      if (isPlaying) {
        if (vid.paused) vid.play().catch(() => {});
      } else if (!vid.paused) {
        vid.pause();
      }
    }
  }, [
    currentTime,
    isPlaying,
    overlay.type,
    overlay.start,
    overlay.end,
    overlay.muted,
    overlay.volume,
    overlay.url,
  ]);

  const contentRef = useRef<HTMLElement | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const upd = () => setBox({ w: el.offsetWidth, h: el.offsetHeight });
    upd();
    const ro = new ResizeObserver(upd);
    ro.observe(el);
    return () => ro.disconnect();
  }, [overlay.url]);
  const masked = hasMask(overlay);
  const effMask = getEffectiveMask(overlay);
  const hasAnim = Boolean(
    effMask?.maskKeyframes?.length ||
    overlay.keyframes?.some((k) => k.property.startsWith("mask"))
  );
  const maskTime = masked && hasAnim ? Math.round((currentTime - overlay.start) * 30) / 30 : 0;
  const maskUrl = useMemo(
    () => (masked ? maskDataUrl(overlay, maskTime, box.w || 200, box.h || 200, overlay.keyframes) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [masked, overlay.mask, overlay.maskShape, overlay.maskX, overlay.maskY, overlay.maskSize, overlay.maskWidth, overlay.maskHeight, overlay.maskFeather, overlay.maskInverted, overlay.maskKeyframes, overlay.maskPath, overlay.keyframes, maskTime, box.w, box.h]
  );
  const maskStyle: React.CSSProperties = maskUrl
    ? { WebkitMaskImage: `url(${maskUrl})`, maskImage: `url(${maskUrl})`, WebkitMaskSize: "100% 100%", maskSize: "100% 100%", WebkitMaskRepeat: "no-repeat", maskRepeat: "no-repeat" }
    : {};

  const cornerRadiusPx = overlay.cornerRadius !== undefined ? overlay.cornerRadius : 8;
  const borderStyle = overlay.borderWidth && overlay.borderWidth > 0
    ? `${overlay.borderWidth}px solid ${overlay.borderColor || "#ffffff"}`
    : "none";
  const shadowStyle = overlay.shadowBlur && overlay.shadowBlur > 0
    ? `0 4px ${overlay.shadowBlur}px ${overlay.shadowColor || "rgba(0,0,0,0.5)"}`
    : "none";

  return (
    <div
      ref={rootRef}
      className={`absolute z-10 transition-shadow ${selected ? "" : ""}`}
      style={{
        left: `${overlay.x}%`,
        top: `${overlay.y}%`,
        transform: `translate(-50%, -50%) scale(${overlay.scale}) rotate(${overlay.rotation ?? 0}deg) scaleX(${overlay.flipH ? -1 : 1}) scaleY(${overlay.flipV ? -1 : 1})`,
        opacity: overlay.opacity ?? 1,
        mixBlendMode: (overlay.blend as any) ?? "normal",
        filter: `brightness(${overlay.brightness ?? 1})`,
        touchAction: "none",
        cursor: "grab",
      }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      onMouseDown={handleMouseDown}
      data-interactive-overlay={overlay.id}
    >
      {/* Content */}
      {overlay.type === "motion" ? (
        <MotionGraphicCanvas overlay={overlay} currentTime={currentTime} />
      ) : overlay.type === "image" ? (
        <img
          ref={(el) => { contentRef.current = el; }}
          onLoad={(e) => setBox({ w: e.currentTarget.offsetWidth, h: e.currentTarget.offsetHeight })}
          src={overlay.url}
          alt=""
          className="max-w-[200px] max-h-[200px] pointer-events-none object-contain"
          style={{
            borderRadius: `${cornerRadiusPx}px`,
            border: borderStyle,
            boxShadow: shadowStyle,
            width: overlay.width ? `${overlay.width}px` : undefined,
            height: overlay.height ? `${overlay.height}px` : undefined,
            ...(masked ? { borderRadius: 0, border: "none" } : {}),
            ...maskStyle,
          }}
          draggable={false}
        />
      ) : (
        <video
          ref={(el) => { (videoRef as React.MutableRefObject<HTMLVideoElement | null>).current = el; contentRef.current = el; }}
          onLoadedMetadata={(e) => setBox({ w: e.currentTarget.offsetWidth, h: e.currentTarget.offsetHeight })}
          src={overlay.url}
          className="max-w-[200px] max-h-[200px] pointer-events-none object-contain"
          style={{
            borderRadius: `${cornerRadiusPx}px`,
            border: borderStyle,
            boxShadow: shadowStyle,
            width: overlay.width ? `${overlay.width}px` : undefined,
            height: overlay.height ? `${overlay.height}px` : undefined,
            ...(masked ? { borderRadius: 0, border: "none" } : {}),
            ...maskStyle,
          }}
          muted={overlay.muted === true}
          playsInline
          preload="auto"
        />
      )}

      {/* Selection handles */}
      {selected && (
        <>
          {/* Border frame */}
          <div className="absolute inset-0 border-2 border-primary rounded pointer-events-none" />

          {/* Corner handles for visual feedback */}
          <div className="absolute -top-2 -left-2 w-4 h-4 rounded-full bg-primary border-2 border-white shadow-lg pointer-events-none" />
          <div className="absolute -top-2 -right-2 w-4 h-4 rounded-full bg-primary border-2 border-white shadow-lg pointer-events-none" />
          <div className="absolute -bottom-2 -left-2 w-4 h-4 rounded-full bg-primary border-2 border-white shadow-lg pointer-events-none" />
          <div className="absolute -bottom-2 -right-2 w-4 h-4 rounded-full bg-primary border-2 border-white shadow-lg pointer-events-none" />

          {/* Rotate indicator */}
          <div className="absolute -top-8 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-primary/90 px-2 py-0.5 rounded-full shadow-lg pointer-events-none">
            <RotateCw className="w-3 h-3 text-white" />
            <span className="text-[9px] text-white font-bold">{Math.round(overlay.rotation ?? 0)}°</span>
          </div>

          {/* Scale indicator */}
          <div className="absolute -bottom-8 left-1/2 -translate-x-1/2 flex items-center gap-1 bg-primary/90 px-2 py-0.5 rounded-full shadow-lg pointer-events-none">
            <Maximize2 className="w-3 h-3 text-white" />
            <span className="text-[9px] text-white font-bold">{Math.round(overlay.scale * 100)}%</span>
          </div>
        </>
      )}
    </div>
  );
});

InteractiveOverlay.displayName = "InteractiveOverlay";
export default InteractiveOverlay;
