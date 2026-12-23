/**
 * Shared, timeline-driven caption entrance animation evaluator.
 *
 * Both the live DOM preview (CaptionOverlay) and the canvas export pipeline
 * (ExportDialog) consume the exact same numeric keyframe tracks, so an exported
 * frame at time T always matches the preview at time T — including when the
 * timeline is paused or scrubbed mid-animation. Nothing here depends on CSS
 * mount/restart behaviour or wall-clock timers.
 */
import type { CaptionAnimation } from "@/context/MediaContext";

export interface CaptionClipInset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface CaptionAnimationState {
  opacity: number;
  translateX: number; // preview CSS px
  translateY: number; // preview CSS px
  rotation: number; // degrees
  skewX: number; // degrees
  scaleX: number;
  scaleY: number;
  blurPx: number;
  hueRotate: number; // degrees
  brightness: number;
  contrast: number;
  dropShadowColor: string | null;
  dropShadowBlurPx: number;
  clipInset: CaptionClipInset | null;
  origin: "center" | "top" | "bottom";
  /** True while the entrance animation is still progressing (localTime < duration). */
  active: boolean;
}

export const NEUTRAL_CAPTION_ANIMATION: CaptionAnimationState = Object.freeze({
  opacity: 1,
  translateX: 0,
  translateY: 0,
  rotation: 0,
  skewX: 0,
  scaleX: 1,
  scaleY: 1,
  blurPx: 0,
  hueRotate: 0,
  brightness: 1,
  contrast: 1,
  dropShadowColor: null,
  dropShadowBlurPx: 0,
  clipInset: null,
  origin: "center",
  active: false,
});

type Easing = (t: number) => number;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Generic cubic-bezier evaluator (same curve math browsers use for CSS easing). */
function cubicBezier(x1: number, y1: number, x2: number, y2: number): Easing {
  const sample = (a: number, b: number, t: number) => {
    const inv = 1 - t;
    return 3 * inv * inv * t * a + 3 * inv * t * t * b + t * t * t;
  };
  const sampleDerivative = (a: number, b: number, t: number) => {
    const inv = 1 - t;
    return 3 * inv * inv * a + 6 * inv * t * (b - a) + 3 * t * t * (1 - b);
  };
  return (input: number) => {
    const x = clamp01(input);
    if (x === 0 || x === 1) return x;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const dx = sample(x1, x2, t) - x;
      if (Math.abs(dx) < 1e-5) break;
      const d = sampleDerivative(x1, x2, t);
      if (Math.abs(d) < 1e-6) break;
      t = clamp01(t - dx / d);
    }
    return sample(y1, y2, t);
  };
}

const linear: Easing = (t) => t;
const easeOut = cubicBezier(0, 0, 0.58, 1);
const easeInOut = cubicBezier(0.42, 0, 0.58, 1);
const slideEase = cubicBezier(0.2, 0.9, 0.3, 1);
const smooth = cubicBezier(0.16, 1, 0.3, 1);
const spring = cubicBezier(0.34, 1.56, 0.64, 1);
const backDrop = cubicBezier(0.175, 0.885, 0.32, 1.275);
const standard = cubicBezier(0.25, 0.46, 0.45, 0.94);

interface Key {
  t: number;
  v: number;
}

function sample(keys: Key[], u: number, easing: Easing = linear): number {
  if (u <= keys[0].t) return keys[0].v;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (u <= b.t) {
      const span = b.t - a.t;
      if (span <= 0) return b.v;
      const p = easing((u - a.t) / span);
      return a.v + (b.v - a.v) * p;
    }
  }
  return keys[keys.length - 1].v;
}

interface AnimationDef {
  duration: number; // seconds
  build(u: number): Partial<CaptionAnimationState> & { rotateYDeg?: number };
}

function fadeState(u: number, duration: number, easing: Easing): Partial<CaptionAnimationState> {
  return { opacity: sample([{ t: 0, v: 0 }, { t: 1, v: 1 }], u, easing), active: u < 1 };
}

const ANIMATIONS: Record<Exclude<CaptionAnimation, "none" | "typewriter">, AnimationDef> = {
  fade: {
    duration: 0.28,
    build: (u) => fadeState(u, 0.28, easeOut),
  },
  "slide-up": {
    duration: 0.32,
    build: (u) => ({
      opacity: sample([{ t: 0, v: 0 }, { t: 1, v: 1 }], u, slideEase),
      translateY: sample([{ t: 0, v: 16 }, { t: 1, v: 0 }], u, slideEase),
      active: u < 1,
    }),
  },
  "slide-down": {
    duration: 0.32,
    build: (u) => ({
      opacity: sample([{ t: 0, v: 0 }, { t: 1, v: 1 }], u, slideEase),
      translateY: sample([{ t: 0, v: -16 }, { t: 1, v: 0 }], u, slideEase),
      active: u < 1,
    }),
  },
  pop: {
    duration: 0.36,
    build: (u) => ({
      opacity: sample([{ t: 0, v: 0 }, { t: 0.6, v: 1 }, { t: 1, v: 1 }], u, spring),
      scaleX: sample([{ t: 0, v: 0.6 }, { t: 0.6, v: 1.12 }, { t: 1, v: 1 }], u, spring),
      scaleY: sample([{ t: 0, v: 0.6 }, { t: 0.6, v: 1.12 }, { t: 1, v: 1 }], u, spring),
      active: u < 1,
    }),
  },
  bounce: {
    duration: 0.55,
    build: (u) => {
      const translateY = sample([{ t: 0, v: 15 }, { t: 0.5, v: -5 }, { t: 0.75, v: 2 }, { t: 1, v: 0 }], u, backDrop);
      const sc = sample([{ t: 0, v: 0.8 }, { t: 0.5, v: 1.08 }, { t: 0.75, v: 0.96 }, { t: 1, v: 1 }], u, backDrop);
      return {
        opacity: sample([{ t: 0, v: 0 }, { t: 0.5, v: 1 }, { t: 1, v: 1 }], u, linear),
        translateY,
        scaleX: sc,
        scaleY: sc,
        active: u < 1,
      };
    },
  },
  glitch: {
    duration: 0.4,
    build: (u) => ({
      opacity: sample([{ t: 0, v: 0 }, { t: 0.15, v: 1 }, { t: 1, v: 1 }], u, linear),
      scaleX: sample([{ t: 0, v: 1 }, { t: 0.15, v: 1.1 }, { t: 0.3, v: 0.95 }, { t: 0.45, v: 1.02 }, { t: 1, v: 1 }], u, easeOut),
      scaleY: sample([{ t: 0, v: 1 }, { t: 0.15, v: 1.1 }, { t: 0.3, v: 0.95 }, { t: 0.45, v: 1.02 }, { t: 1, v: 1 }], u, easeOut),
      skewX: sample([{ t: 0, v: 0 }, { t: 0.15, v: 8 }, { t: 0.3, v: -6 }, { t: 0.45, v: 0 }, { t: 1, v: 0 }], u, easeOut),
      hueRotate: sample([{ t: 0, v: 0 }, { t: 0.15, v: 90 }, { t: 0.3, v: -60 }, { t: 0.45, v: 0 }, { t: 1, v: 0 }], u, easeOut),
      active: u < 1,
    }),
  },
  "zoom-fade": {
    duration: 0.38,
    build: (u) => {
      const sc = sample([{ t: 0, v: 0.3 }, { t: 1, v: 1 }], u, smooth);
      return {
        opacity: sample([{ t: 0, v: 0 }, { t: 1, v: 1 }], u, smooth),
        scaleX: sc,
        scaleY: sc,
        blurPx: sample([{ t: 0, v: 4 }, { t: 1, v: 0 }], u, smooth),
        active: u < 1,
      };
    },
  },
  "scale-up": {
    duration: 0.35,
    build: (u) => ({
      opacity: sample([{ t: 0, v: 0 }, { t: 1, v: 1 }], u, smooth),
      scaleY: sample([{ t: 0, v: 0 }, { t: 1, v: 1 }], u, smooth),
      origin: "bottom",
      active: u < 1,
    }),
  },
  "rotate-in": {
    duration: 0.42,
    build: (u) => {
      const sc = sample([{ t: 0, v: 0.8 }, { t: 1, v: 1 }], u, spring);
      return {
        opacity: sample([{ t: 0, v: 0 }, { t: 1, v: 1 }], u, spring),
        rotation: sample([{ t: 0, v: -15 }, { t: 1, v: 0 }], u, spring),
        scaleX: sc,
        scaleY: sc,
        active: u < 1,
      };
    },
  },
  "blur-in": {
    duration: 0.45,
    build: (u) => {
      const sc = sample([{ t: 0, v: 0.92 }, { t: 1, v: 1 }], u, smooth);
      return {
        opacity: sample([{ t: 0, v: 0 }, { t: 1, v: 1 }], u, smooth),
        blurPx: sample([{ t: 0, v: 15 }, { t: 1, v: 0 }], u, smooth),
        scaleX: sc,
        scaleY: sc,
        active: u < 1,
      };
    },
  },
  "elastic-drop": {
    duration: 0.65,
    build: (u) => ({
      opacity: sample([{ t: 0, v: 0 }, { t: 0.6, v: 1 }, { t: 1, v: 1 }], u, linear),
      translateY: sample([{ t: 0, v: -100 }, { t: 0.6, v: 10 }, { t: 0.8, v: -4 }, { t: 1, v: 0 }], u, standard),
      scaleY: sample([{ t: 0, v: 1.4 }, { t: 0.6, v: 0.9 }, { t: 0.8, v: 1.05 }, { t: 1, v: 1 }], u, standard),
      active: u < 1,
    }),
  },
  "swing-in": {
    duration: 0.5,
    build: (u) => ({
      opacity: sample([{ t: 0, v: 0 }, { t: 1, v: 1 }], u, backDrop),
      // CSS rotateX(-70deg) without perspective projects vertically as cos(angle).
      scaleY: sample([{ t: 0, v: Math.cos((-70 * Math.PI) / 180) }, { t: 1, v: 1 }], u, backDrop),
      origin: "top",
      active: u < 1,
    }),
  },
  "reveal-left": {
    duration: 0.48,
    build: (u) => ({
      opacity: sample([{ t: 0, v: 0 }, { t: 1, v: 1 }], u, smooth),
      translateX: sample([{ t: 0, v: -10 }, { t: 1, v: 0 }], u, smooth),
      clipInset: {
        top: 0,
        bottom: 0,
        left: 0,
        right: sample([{ t: 0, v: 100 }, { t: 1, v: 0 }], u, smooth),
      },
      active: u < 1,
    }),
  },
  "reveal-right": {
    duration: 0.48,
    build: (u) => ({
      opacity: sample([{ t: 0, v: 0 }, { t: 1, v: 1 }], u, smooth),
      translateX: sample([{ t: 0, v: 10 }, { t: 1, v: 0 }], u, smooth),
      clipInset: {
        top: 0,
        bottom: 0,
        right: 0,
        left: sample([{ t: 0, v: 100 }, { t: 1, v: 0 }], u, smooth),
      },
      active: u < 1,
    }),
  },
  heartbeat: {
    duration: 0.6,
    build: (u) => {
      const sc = sample(
        [{ t: 0, v: 1 }, { t: 0.14, v: 1.15 }, { t: 0.28, v: 1 }, { t: 0.42, v: 1.15 }, { t: 0.7, v: 1 }, { t: 1, v: 1 }],
        u,
        easeInOut
      );
      return { scaleX: sc, scaleY: sc, active: u < 1 };
    },
  },
  "neon-flicker": {
    duration: 0.5,
    build: (u) => ({
      opacity: sample([{ t: 0, v: 0 }, { t: 0.2, v: 0.8 }, { t: 0.35, v: 0.2 }, { t: 0.5, v: 1 }, { t: 1, v: 1 }], u, linear),
      dropShadowColor: "#00ffff",
      dropShadowBlurPx: sample([{ t: 0, v: 2 }, { t: 0.2, v: 10 }, { t: 0.5, v: 18 }, { t: 1, v: 8 }], u, easeOut),
      active: u < 1,
    }),
  },
  "3d-flip": {
    duration: 0.52,
    build: (u) => {
      const deg = sample([{ t: 0, v: 90 }, { t: 0.7, v: -10 }, { t: 1, v: 0 }], u, backDrop);
      const project = Math.cos((deg * Math.PI) / 180);
      const sc = sample([{ t: 0, v: 0.5 }, { t: 0.7, v: 1.05 }, { t: 1, v: 1 }], u, backDrop);
      return {
        opacity: sample([{ t: 0, v: 0 }, { t: 0.7, v: 1 }, { t: 1, v: 1 }], u, linear),
        scaleX: sc * project,
        scaleY: sc,
        active: u < 1,
      };
    },
  },
  "wave-bounce": {
    duration: 0.5,
    build: (u) => {
      const sc = sample([{ t: 0, v: 0.8 }, { t: 0.5, v: 1.1 }, { t: 1, v: 1 }], u, spring);
      return {
        opacity: sample([{ t: 0, v: 0 }, { t: 0.5, v: 1 }, { t: 1, v: 1 }], u, linear),
        translateY: sample([{ t: 0, v: 20 }, { t: 0.5, v: -8 }, { t: 1, v: 0 }], u, spring),
        rotation: sample([{ t: 0, v: -6 }, { t: 0.5, v: 4 }, { t: 1, v: 0 }], u, spring),
        scaleX: sc,
        scaleY: sc,
        active: u < 1,
      };
    },
  },
  "curtain-reveal": {
    duration: 0.48,
    build: (u) => {
      const clip = sample([{ t: 0, v: 50 }, { t: 1, v: 0 }], u, smooth);
      const sc = sample([{ t: 0, v: 1.1 }, { t: 1, v: 1 }], u, smooth);
      return {
        opacity: sample([{ t: 0, v: 0 }, { t: 1, v: 1 }], u, smooth),
        clipInset: { top: clip, bottom: clip, left: 0, right: 0 },
        scaleX: sc,
        scaleY: sc,
        active: u < 1,
      };
    },
  },
  "shatter-pop": {
    duration: 0.42,
    build: (u) => {
      const sc = sample([{ t: 0, v: 2 }, { t: 0.5, v: 0.9 }, { t: 1, v: 1 }], u, smooth);
      return {
        opacity: sample([{ t: 0, v: 0 }, { t: 0.5, v: 0.8 }, { t: 1, v: 1 }], u, linear),
        scaleX: sc,
        scaleY: sc,
        blurPx: sample([{ t: 0, v: 10 }, { t: 0.5, v: 2 }, { t: 1, v: 0 }], u, smooth),
        contrast: sample([{ t: 0, v: 2 }, { t: 0.5, v: 1 }, { t: 1, v: 1 }], u, smooth),
        active: u < 1,
      };
    },
  },
};

/** typewriter has no extra transform — it fades while character reveal types the text. */
const ALIASES: Partial<Record<CaptionAnimation, Exclude<CaptionAnimation, "none">>> = {
  typewriter: "fade",
};

export function getCaptionAnimationDuration(animation?: CaptionAnimation): number {
  if (!animation || animation === "none") return 0;
  const key = ALIASES[animation] ?? animation;
  const def = ANIMATIONS[key as Exclude<CaptionAnimation, "none">];
  return def ? def.duration : 0;
}

/**
 * Evaluate the entrance animation at `localTime` seconds since the caption started.
 * Deterministic and pure: preview, export and tests all get identical values.
 */
export function computeCaptionAnimation(
  animation: CaptionAnimation | undefined,
  localTime: number,
  _captionDuration?: number
): CaptionAnimationState {
  if (!animation || animation === "none") return { ...NEUTRAL_CAPTION_ANIMATION };
  const key = ALIASES[animation] ?? animation;
  const def = ANIMATIONS[key as Exclude<CaptionAnimation, "none">];
  if (!def) return { ...NEUTRAL_CAPTION_ANIMATION };

  const time = Math.max(0, localTime);
  if (time >= def.duration) return { ...NEUTRAL_CAPTION_ANIMATION };

  const u = clamp01(time / def.duration);
  const partial = def.build(u);
  const base: CaptionAnimationState = { ...NEUTRAL_CAPTION_ANIMATION, ...partial };
  if (partial.scaleX !== undefined && partial.scaleY === undefined) base.scaleY = partial.scaleX;
  if (partial.scaleY !== undefined && partial.scaleX === undefined) base.scaleX = partial.scaleY;
  base.opacity = clamp01(base.opacity);
  base.active = true;
  return base;
}

/** CSS filter string shared by the DOM preview and the canvas export. */
export function captionAnimationFilterCss(state: CaptionAnimationState, scale = 1): string | undefined {
  const parts: string[] = [];
  if (state.blurPx > 0.01) parts.push(`blur(${state.blurPx * scale}px)`);
  if (Math.abs(state.hueRotate) > 0.01) parts.push(`hue-rotate(${state.hueRotate}deg)`);
  if (Math.abs(state.brightness - 1) > 0.001) parts.push(`brightness(${state.brightness})`);
  if (Math.abs(state.contrast - 1) > 0.001) parts.push(`contrast(${state.contrast})`);
  if (state.dropShadowColor && state.dropShadowBlurPx > 0.01) {
    parts.push(`drop-shadow(0 0 ${state.dropShadowBlurPx * scale}px ${state.dropShadowColor})`);
  }
  return parts.length > 0 ? parts.join(" ") : undefined;
}

export function captionAnimationPreviewStyle(state: CaptionAnimationState): Record<string, string | number> {
  const style: Record<string, string | number> = {
    opacity: state.opacity,
    transform: `translate(${state.translateX}px, ${state.translateY}px) rotate(${state.rotation}deg) skewX(${state.skewX}deg) scale(${state.scaleX}, ${state.scaleY})`,
    transformOrigin: state.origin === "center" ? "center center" : `center ${state.origin}`,
  };
  const filter = captionAnimationFilterCss(state, 1);
  if (filter) style.filter = filter;
  if (state.clipInset) {
    const { top, right, bottom, left } = state.clipInset;
    if (top > 0.01 || right > 0.01 || bottom > 0.01 || left > 0.01) {
      style.clipPath = `inset(${top}% ${right}% ${bottom}% ${left}%)`;
      style.WebkitClipPath = style.clipPath;
    }
  }
  return style;
}

/**
 * Apply the shared entrance animation to a canvas context whose origin is the
 * caption centre. `scale` converts preview CSS pixels to export pixels and
 * `boxHeight` is the caption box height in export pixels (needed for top/bottom
 * transform origins). Caller must ctx.save()/ctx.restore() around it.
 */
export function applyCaptionAnimationToCanvas(
  ctx: CanvasRenderingContext2D,
  state: CaptionAnimationState,
  scale: number,
  boxHeight: number
): void {
  const originY = state.origin === "top" ? -boxHeight / 2 : state.origin === "bottom" ? boxHeight / 2 : 0;
  if (originY !== 0) {
    ctx.translate(0, originY);
  }
  ctx.translate(state.translateX * scale, state.translateY * scale);
  if (Math.abs(state.rotation) > 0.001) ctx.rotate((state.rotation * Math.PI) / 180);
  if (Math.abs(state.skewX) > 0.001) {
    ctx.transform(1, 0, Math.tan((state.skewX * Math.PI) / 180), 1, 0, 0);
  }
  if (state.scaleX !== 1 || state.scaleY !== 1) {
    ctx.scale(state.scaleX, state.scaleY);
  }
  if (originY !== 0) {
    ctx.translate(0, -originY);
  }
}
