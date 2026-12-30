/**
 * Motion graphics engine — one shared canvas renderer used identically by the
 * live preview (InteractiveOverlay) and the export loop (ExportDialog).
 * Everything is procedural (no network, no assets) so it works offline.
 */

export type MotionCategory = "text" | "shape" | "intro" | "3d" | "sticker" | "kinetic" | "infographic";

export interface MotionSpec {
  preset: string;
  text?: string;
  subText?: string;
  color?: string;
  accent?: string;
  font?: string;
}

export interface MotionPreset {
  id: string;
  category: MotionCategory;
  name: string;
  nameEn: string;
  baseW: number;
  baseH: number;
  defaultDuration: number;
  defaults: Required<Omit<MotionSpec, "preset">>;
  draw: (ctx: CanvasRenderingContext2D, s: Required<MotionSpec>, t: number, d: number, w: number, h: number) => void;
}

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const easeOut = (x: number) => 1 - Math.pow(1 - clamp(x), 3);
const easeIn = (x: number) => Math.pow(clamp(x), 3);
const easeBack = (x: number) => { const c = 1.70158; const p = clamp(x) - 1; return 1 + (c + 1) * p * p * p + c * p * p; };
/** 0→1 during intro, 1 hold, 1→0 during outro */
const envelope = (t: number, d: number, inDur = 0.5, outDur = 0.4) =>
  Math.min(easeOut(t / inDur), 1 - easeIn((t - (d - outDur)) / outDur));

const font = (s: Required<MotionSpec>, size: number, weight = 800) => `${weight} ${size}px ${s.font}, "Cairo", sans-serif`;
const fontFor = (family: string, size: number, weight = 800) => `${weight} ${size}px ${family}, "Cairo", sans-serif`;

/** Shrinks a single line until it fits the available width without clipping. */
function fitFont(ctx: CanvasRenderingContext2D, text: string, maxW: number, weight: number, startSize: number, minSize = 7): number {
  let size = startSize;
  ctx.font = fontFor("Cairo", size, weight);
  while (size > minSize && ctx.measureText(text || " ").width > maxW) {
    size *= 0.92;
    ctx.font = fontFor("Cairo", size, weight);
  }
  return size;
}

function splitList(value: string, maxItems = 4): string[] {
  return (value || "")
    .split(/[,،|•\n]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, maxItems);
}

function parseLeadingNumber(text: string, fallback = 0): { value: number; suffix: string } {
  const match = (text || "").match(/-?\d+(?:[.,]\d+)?/);
  if (!match) return { value: fallback, suffix: "" };
  const value = Number(match[0].replace(",", "."));
  if (!Number.isFinite(value)) return { value: fallback, suffix: "" };
  return { value, suffix: text.replace(match[0], "").trim() };
}

function drawTopicGlyph(ctx: CanvasRenderingContext2D, key: string, r: number) {
  const k = (key || "").toLowerCase();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(2, r * 0.15);
  if (/tech|code|تقني|برمج/.test(k)) {
    ctx.beginPath(); ctx.moveTo(-r * 0.45, -r * 0.32); ctx.lineTo(-r * 0.78, 0); ctx.lineTo(-r * 0.45, r * 0.32);
    ctx.moveTo(r * 0.45, -r * 0.32); ctx.lineTo(r * 0.78, 0); ctx.lineTo(r * 0.45, r * 0.32);
    ctx.moveTo(r * 0.15, -r * 0.5); ctx.lineTo(-r * 0.15, r * 0.5); ctx.stroke();
  } else if (/food|طعام|قهوة|طبخ/.test(k)) {
    ctx.beginPath(); ctx.arc(-r * 0.1, r * 0.12, r * 0.45, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-r * 0.75, -r * 0.35); ctx.lineTo(-r * 0.55, r * 0.3);
    ctx.moveTo(-r * 0.5, -r * 0.42); ctx.lineTo(-r * 0.35, r * 0.25);
    ctx.moveTo(r * 0.42, r * 0.12); ctx.quadraticCurveTo(r * 0.85, r * 0.1, r * 0.42, r * 0.4);
    ctx.stroke();
  } else if (/travel|سفر|رحلة/.test(k)) {
    ctx.beginPath(); ctx.moveTo(-r * 0.7, r * 0.35); ctx.lineTo(r * 0.75, -r * 0.5); ctx.lineTo(r * 0.25, r * 0.55); ctx.lineTo(r * 0.02, r * 0.12); ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(r * 0.02, r * 0.12); ctx.lineTo(r * 0.75, -r * 0.5); ctx.stroke();
  } else if (/fitness|رياض|تمارين/.test(k)) {
    ctx.beginPath(); ctx.moveTo(-r * 0.55, 0); ctx.lineTo(r * 0.55, 0);
    ctx.moveTo(-r * 0.55, -r * 0.32); ctx.lineTo(-r * 0.55, r * 0.32);
    ctx.moveTo(r * 0.55, -r * 0.32); ctx.lineTo(r * 0.55, r * 0.32);
    ctx.moveTo(-r * 0.8, -r * 0.18); ctx.lineTo(-r * 0.8, r * 0.18);
    ctx.moveTo(r * 0.8, -r * 0.18); ctx.lineTo(r * 0.8, r * 0.18); ctx.stroke();
  } else if (/finance|money|مال|استثمار/.test(k)) {
    ctx.beginPath(); ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -r * 0.38); ctx.lineTo(0, r * 0.38);
    ctx.moveTo(r * 0.2, -r * 0.17); ctx.quadraticCurveTo(0, -r * 0.32, -r * 0.18, -r * 0.13);
    ctx.quadraticCurveTo(-r * 0.15, r * 0.2, r * 0.2, r * 0.17); ctx.stroke();
  } else if (/education|تعليم|درس/.test(k)) {
    ctx.beginPath(); ctx.moveTo(-r * 0.7, -r * 0.25); ctx.lineTo(0, -r * 0.52); ctx.lineTo(r * 0.7, -r * 0.25); ctx.lineTo(0, r * 0.05); ctx.closePath();
    ctx.moveTo(-r * 0.42, -r * 0.08); ctx.lineTo(-r * 0.42, r * 0.32); ctx.quadraticCurveTo(0, r * 0.55, r * 0.42, r * 0.32); ctx.lineTo(r * 0.42, -r * 0.08); ctx.stroke();
  } else if (/celebration|احتفال/.test(k)) {
    ctx.beginPath(); ctx.moveTo(-r * 0.55, r * 0.55); ctx.lineTo(-r * 0.22, -r * 0.22); ctx.lineTo(r * 0.55, r * 0.55); ctx.closePath(); ctx.stroke();
    ctx.beginPath(); for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; const x = Math.cos(a) * r * 0.3, y = Math.sin(a) * r * 0.3 - r * 0.45; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.closePath(); ctx.stroke();
  } else if (/news|أخبار|خبر/.test(k)) {
    ctx.beginPath(); ctx.rect(-r * 0.62, -r * 0.48, r * 1.24, r * 0.96); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-r * 0.38, -r * 0.18); ctx.lineTo(r * 0.38, -r * 0.18); ctx.moveTo(-r * 0.38, r * 0.08); ctx.lineTo(r * 0.22, r * 0.08); ctx.moveTo(-r * 0.38, r * 0.3); ctx.lineTo(r * 0.05, r * 0.3); ctx.stroke();
  } else if (/fashion|موضة|أزياء/.test(k)) {
    ctx.beginPath(); ctx.moveTo(-r * 0.5, -r * 0.45); ctx.lineTo(-r * 0.18, -r * 0.45); ctx.quadraticCurveTo(0, -r * 0.2, r * 0.18, -r * 0.45);
    ctx.lineTo(r * 0.5, -r * 0.45); ctx.lineTo(r * 0.75, r * 0.05); ctx.lineTo(r * 0.42, r * 0.2); ctx.lineTo(r * 0.42, r * 0.52);
    ctx.lineTo(-r * 0.42, r * 0.52); ctx.lineTo(-r * 0.42, r * 0.2); ctx.lineTo(-r * 0.75, r * 0.05); ctx.closePath(); ctx.stroke();
  } else if (/gaming|ألعاب|لعبة/.test(k)) {
    ctx.beginPath(); ctx.roundRect(-r * 0.7, -r * 0.35, r * 1.4, r * 0.7, r * 0.28); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-r * 0.42, 0); ctx.lineTo(-r * 0.16, 0); ctx.moveTo(-r * 0.29, -r * 0.14); ctx.lineTo(-r * 0.29, r * 0.14); ctx.stroke();
    ctx.beginPath(); ctx.arc(r * 0.25, -r * 0.08, r * 0.06, 0, Math.PI * 2); ctx.arc(r * 0.42, r * 0.08, r * 0.06, 0, Math.PI * 2); ctx.fill();
  } else if (/realestate|عقار/.test(k)) {
    ctx.beginPath(); ctx.moveTo(-r * 0.65, 0); ctx.lineTo(0, -r * 0.58); ctx.lineTo(r * 0.65, 0); ctx.moveTo(-r * 0.45, -r * 0.12); ctx.lineTo(-r * 0.45, r * 0.52); ctx.lineTo(r * 0.45, r * 0.52); ctx.lineTo(r * 0.45, -r * 0.12); ctx.moveTo(-r * 0.12, r * 0.52); ctx.lineTo(-r * 0.12, r * 0.18); ctx.lineTo(r * 0.15, r * 0.18); ctx.lineTo(r * 0.15, r * 0.52); ctx.stroke();
  } else if (/health|صحة|طبي/.test(k)) {
    ctx.beginPath(); ctx.moveTo(0, r * 0.55); ctx.bezierCurveTo(-r * 0.95, -r * 0.05, -r * 0.45, -r * 0.7, 0, -r * 0.28);
    ctx.bezierCurveTo(r * 0.45, -r * 0.7, r * 0.95, -r * 0.05, 0, r * 0.55); ctx.stroke();
  } else if (/sports|رياضة|مباراة/.test(k)) {
    ctx.beginPath(); ctx.arc(0, 0, r * 0.65, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-r * 0.65, 0); ctx.lineTo(r * 0.65, 0); ctx.moveTo(0, -r * 0.65); ctx.lineTo(0, r * 0.65); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2); ctx.stroke();
  } else if (/business|عمل|مشروع/.test(k)) {
    ctx.beginPath(); ctx.roundRect(-r * 0.62, -r * 0.25, r * 1.24, r * 0.78, r * 0.12); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-r * 0.28, -r * 0.25); ctx.lineTo(-r * 0.28, -r * 0.48); ctx.lineTo(r * 0.28, -r * 0.48); ctx.lineTo(r * 0.28, -r * 0.25); ctx.stroke();
  } else {
    ctx.beginPath(); ctx.moveTo(0, -r * 0.62); ctx.lineTo(r * 0.16, -r * 0.18); ctx.lineTo(r * 0.62, -r * 0.18); ctx.lineTo(r * 0.24, r * 0.1); ctx.lineTo(r * 0.38, r * 0.56); ctx.lineTo(0, r * 0.28); ctx.lineTo(-r * 0.38, r * 0.56); ctx.lineTo(-r * 0.24, r * 0.1); ctx.lineTo(-r * 0.62, -r * 0.18); ctx.lineTo(-r * 0.16, -r * 0.18); ctx.closePath(); ctx.stroke();
  }
}

const D = (text: string, subText = "", color = "#ffffff", accent = "#ff3d71", f = "Cairo") => ({ text, subText, color, accent, font: f });

export const MOTION_PRESETS: MotionPreset[] = [
  // ───────── TEXT ─────────
  {
    id: "pop-title", category: "text", name: "عنوان منبثق", nameEn: "Pop Title", baseW: 200, baseH: 80, defaultDuration: 3,
    defaults: D("عنوانك هنا", "", "#ffffff", "#ff3d71"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.6);
      const sc = t < 0.6 ? easeBack(t / 0.6) : e;
      ctx.translate(w / 2, h / 2); ctx.scale(sc, sc);
      ctx.font = font(s, h * 0.42); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.lineWidth = h * 0.08; ctx.strokeStyle = s.accent; ctx.lineJoin = "round";
      ctx.globalAlpha = clamp(e * 1.5);
      ctx.strokeText(s.text, 0, 0); ctx.fillStyle = s.color; ctx.fillText(s.text, 0, 0);
    },
  },
  {
    id: "typewriter", category: "text", name: "آلة كاتبة", nameEn: "Typewriter", baseW: 200, baseH: 60, defaultDuration: 3.5,
    defaults: D("قصة تبدأ الآن...", "", "#ffffff", "#ffd400"),
    draw(ctx, s, t, d, w, h) {
      const chars = Array.from(s.text);
      const n = Math.floor(clamp(t / Math.max(0.5, d * 0.55)) * chars.length);
      ctx.globalAlpha = 1 - easeIn((t - (d - 0.3)) / 0.3);
      ctx.font = font(s, h * 0.36, 700); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillStyle = s.color; const shown = chars.slice(0, n).join("");
      ctx.fillText(shown, w / 2, h / 2);
      if (Math.floor(t * 2.5) % 2 === 0) {
        const tw = ctx.measureText(shown).width;
        ctx.fillStyle = s.accent; ctx.fillRect(w / 2 + tw / 2 + 3, h * 0.3, 3, h * 0.4);
      }
    },
  },
  {
    id: "lower-third", category: "text", name: "شريط تعريفي", nameEn: "Lower Third", baseW: 200, baseH: 64, defaultDuration: 4,
    defaults: D("اسم المتحدث", "المسمى الوظيفي", "#ffffff", "#00c2ff"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.7, 0.5);
      const barW = w * e;
      ctx.fillStyle = s.accent; ctx.fillRect(0, h * 0.1, Math.min(6, barW), h * 0.8);
      ctx.fillStyle = "rgba(0,0,0,0.65)"; ctx.fillRect(8, h * 0.1, Math.max(0, barW - 8), h * 0.5);
      ctx.fillStyle = s.accent; ctx.fillRect(8, h * 0.62, Math.max(0, barW * 0.7 - 8), h * 0.28);
      ctx.save(); ctx.beginPath(); ctx.rect(8, 0, Math.max(0, barW - 8), h); ctx.clip();
      ctx.textBaseline = "middle"; ctx.textAlign = "left";
      ctx.font = font(s, h * 0.3); ctx.fillStyle = s.color; ctx.fillText(s.text, 14, h * 0.35);
      ctx.font = font(s, h * 0.18, 600); ctx.fillStyle = "#000"; ctx.fillText(s.subText, 14, h * 0.76);
      ctx.restore();
    },
  },
  {
    id: "neon-glow", category: "text", name: "نيون متوهج", nameEn: "Neon Glow", baseW: 200, baseH: 80, defaultDuration: 3,
    defaults: D("NEON", "", "#ffffff", "#ff00e6"),
    draw(ctx, s, t, d, w, h) {
      const flick = t < 0.6 ? (Math.sin(t * 60) > 0 ? 1 : 0.2) : 0.85 + 0.15 * Math.sin(t * 8);
      ctx.globalAlpha = flick * envelope(t, d, 0.2);
      ctx.font = font(s, h * 0.5); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.shadowColor = s.accent; ctx.shadowBlur = h * 0.3;
      ctx.strokeStyle = s.accent; ctx.lineWidth = 3; ctx.strokeText(s.text, w / 2, h / 2);
      ctx.fillStyle = s.color; ctx.fillText(s.text, w / 2, h / 2);
    },
  },
  {
    id: "word-bounce", category: "text", name: "كلمات قافزة", nameEn: "Word Bounce", baseW: 200, baseH: 70, defaultDuration: 3.5,
    defaults: D("كل كلمة تقفز", "", "#ffffff", "#7cff4f"),
    draw(ctx, s, t, d, w, h) {
      const words = s.text.split(/\s+/).filter(Boolean);
      ctx.font = font(s, h * 0.36); ctx.textBaseline = "middle"; ctx.textAlign = "left";
      const gap = h * 0.15; const widths = words.map((x) => ctx.measureText(x).width);
      const total = widths.reduce((a, b) => a + b, 0) + gap * (words.length - 1);
      let x = (w - total) / 2; const out = 1 - easeIn((t - (d - 0.4)) / 0.4);
      words.forEach((wd, i) => {
        const lt = t - i * 0.18; const p = clamp(lt / 0.45);
        const y = h / 2 - Math.sin(p * Math.PI) * h * 0.3 + (1 - easeOut(p)) * h * 0.4;
        ctx.globalAlpha = clamp(p * 2) * out;
        ctx.fillStyle = i % 2 ? s.accent : s.color; ctx.fillText(wd, x, y);
        x += widths[i] + gap;
      });
    },
  },
  {
    id: "split-reveal", category: "text", name: "كشف منقسم", nameEn: "Split Reveal", baseW: 200, baseH: 80, defaultDuration: 3,
    defaults: D("SPLIT", "REVEAL", "#ffffff", "#ffb800"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.7);
      ctx.fillStyle = s.accent; ctx.fillRect(w / 2 - (w / 2) * e, h / 2 - 1.5, w * e, 3);
      ctx.textAlign = "center"; ctx.font = font(s, h * 0.32);
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, h / 2 - 2); ctx.clip();
      ctx.textBaseline = "bottom"; ctx.fillStyle = s.color; ctx.fillText(s.text, w / 2, h / 2 - 4 + (1 - e) * h * 0.45); ctx.restore();
      ctx.save(); ctx.beginPath(); ctx.rect(0, h / 2 + 2, w, h / 2); ctx.clip();
      ctx.textBaseline = "top"; ctx.font = font(s, h * 0.22, 600); ctx.fillStyle = s.accent;
      ctx.fillText(s.subText, w / 2, h / 2 + 6 - (1 - e) * h * 0.45); ctx.restore();
    },
  },
  // ───────── SHAPES ─────────
  {
    id: "pulse-circle", category: "shape", name: "دوائر نابضة", nameEn: "Pulse Rings", baseW: 160, baseH: 160, defaultDuration: 3,
    defaults: D("", "", "#ffffff", "#00e1ff"),
    draw(ctx, s, t, d, w, h) {
      const env = envelope(t, d, 0.3);
      for (let i = 0; i < 3; i++) {
        const p = ((t * 0.8 + i / 3) % 1);
        ctx.globalAlpha = (1 - p) * env; ctx.strokeStyle = s.accent; ctx.lineWidth = 4 * (1 - p) + 1;
        ctx.beginPath(); ctx.arc(w / 2, h / 2, (w / 2 - 4) * p, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = env; ctx.fillStyle = s.accent;
      ctx.beginPath(); ctx.arc(w / 2, h / 2, w * 0.08 * (1 + 0.15 * Math.sin(t * 6)), 0, Math.PI * 2); ctx.fill();
    },
  },
  {
    id: "spin-ring", category: "shape", name: "حلقة دوّارة", nameEn: "Spin Ring", baseW: 160, baseH: 160, defaultDuration: 3,
    defaults: D("", "", "#ffffff", "#ff3d71"),
    draw(ctx, s, t, d, w, h) {
      ctx.globalAlpha = envelope(t, d, 0.4); ctx.translate(w / 2, h / 2);
      ctx.lineCap = "round"; const r = w * 0.4;
      ctx.rotate(t * 3); ctx.strokeStyle = s.accent; ctx.lineWidth = w * 0.06;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 1.3); ctx.stroke();
      ctx.rotate(-t * 5); ctx.strokeStyle = s.color; ctx.lineWidth = w * 0.03;
      ctx.beginPath(); ctx.arc(0, 0, r * 0.7, 0, Math.PI * 0.9); ctx.stroke();
    },
  },
  {
    id: "burst-lines", category: "shape", name: "انفجار خطوط", nameEn: "Line Burst", baseW: 160, baseH: 160, defaultDuration: 2,
    defaults: D("", "", "#ffffff", "#ffd400"),
    draw(ctx, s, t, d, w, h) {
      ctx.translate(w / 2, h / 2); ctx.strokeStyle = s.accent; ctx.lineCap = "round"; ctx.lineWidth = w * 0.035;
      const p = clamp(t / (d * 0.7)); const a = easeOut(p); const b = easeOut(clamp((t - 0.15) / (d * 0.7)));
      for (let i = 0; i < 12; i++) {
        const ang = (i / 12) * Math.PI * 2; const R = w * 0.48;
        ctx.beginPath(); ctx.moveTo(Math.cos(ang) * R * b, Math.sin(ang) * R * b);
        ctx.lineTo(Math.cos(ang) * R * a, Math.sin(ang) * R * a); ctx.stroke();
      }
    },
  },
  {
    id: "wave-dots", category: "shape", name: "نقاط موجية", nameEn: "Wave Dots", baseW: 200, baseH: 60, defaultDuration: 3,
    defaults: D("", "", "#ffffff", "#7c5cff"),
    draw(ctx, s, t, d, w, h) {
      ctx.globalAlpha = envelope(t, d, 0.3);
      for (let i = 0; i < 9; i++) {
        const x = (w / 10) * (i + 1); const y = h / 2 + Math.sin(t * 6 - i * 0.7) * h * 0.28;
        ctx.fillStyle = i % 2 ? s.accent : s.color;
        ctx.beginPath(); ctx.arc(x, y, h * 0.09, 0, Math.PI * 2); ctx.fill();
      }
    },
  },
  {
    id: "arrow-swipe", category: "shape", name: "سهم متحرك", nameEn: "Arrow Swipe", baseW: 200, baseH: 80, defaultDuration: 2.5,
    defaults: D("", "", "#ffffff", "#00ff9d"),
    draw(ctx, s, t, d, w, h) {
      ctx.globalAlpha = envelope(t, d, 0.3);
      for (let i = 0; i < 3; i++) {
        const p = (t * 1.2 + i * 0.33) % 1; const x = w * 0.1 + p * w * 0.75;
        ctx.globalAlpha = Math.sin(p * Math.PI) * envelope(t, d, 0.3);
        ctx.strokeStyle = s.accent; ctx.lineWidth = h * 0.12; ctx.lineCap = "round"; ctx.lineJoin = "round";
        ctx.beginPath(); ctx.moveTo(x, h * 0.2); ctx.lineTo(x + h * 0.3, h / 2); ctx.lineTo(x, h * 0.8); ctx.stroke();
      }
    },
  },
  {
    id: "confetti", category: "shape", name: "قصاصات احتفال", nameEn: "Confetti", baseW: 200, baseH: 200, defaultDuration: 3,
    defaults: D("", "", "#ffd400", "#ff3d71"),
    draw(ctx, s, t, d, w, h) {
      const cols = [s.accent, s.color, "#00c2ff", "#7cff4f"];
      ctx.globalAlpha = 1 - easeIn((t - (d - 0.5)) / 0.5);
      for (let i = 0; i < 40; i++) {
        const r1 = Math.sin(i * 12.9898) * 43758.5453; const rx = r1 - Math.floor(r1);
        const r2 = Math.sin(i * 78.233) * 12345.678; const ry = r2 - Math.floor(r2);
        const x = rx * w + Math.sin(t * 3 + i) * 8; const y = -10 + ((ry * h + t * (60 + ry * 80)) % (h + 20));
        ctx.save(); ctx.translate(x, y); ctx.rotate(t * 4 + i); ctx.fillStyle = cols[i % 4];
        ctx.fillRect(-4, -2, 8, 4); ctx.restore();
      }
    },
  },
  {
    id: "geo-lines", category: "shape", name: "خطوط متقاطعة", nameEn: "Cross Lines", baseW: 200, baseH: 200, defaultDuration: 3,
    defaults: D("", "", "#ffffff", "#00e5ff"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.35, 0.35);
      const draw = easeOut(clamp(t / 0.7));
      ctx.globalAlpha = e * 0.9; ctx.lineWidth = w * 0.016; ctx.lineCap = "round";
      for (let i = 0; i < 7; i++) {
        const p = i / 6; const off = p * w;
        ctx.strokeStyle = i % 2 ? s.accent : s.color;
        ctx.beginPath();
        ctx.moveTo(-w * 0.1 + off * draw, -h * 0.05);
        ctx.lineTo(w * 0.1 + off * draw - h * 0.9, h * 1.05);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(w * 1.1 - off * draw, -h * 0.05);
        ctx.lineTo(w * 0.9 - off * draw + h * 0.9, h * 1.05);
        ctx.stroke();
      }
      const pulse = 0.5 + 0.5 * Math.sin(t * 5);
      ctx.globalAlpha = e * pulse; ctx.strokeStyle = s.accent; ctx.lineWidth = w * 0.03;
      ctx.beginPath(); ctx.arc(w / 2, h / 2, w * 0.16 * (0.7 + 0.3 * pulse), 0, Math.PI * 2); ctx.stroke();
    },
  },
  {
    id: "geo-triangle", category: "shape", name: "مثلث متحرك", nameEn: "Triangle Frame", baseW: 180, baseH: 180, defaultDuration: 3,
    defaults: D("", "", "#ffffff", "#ffd400"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.35, 0.35);
      const sc = t < 0.5 ? easeBack(t / 0.5) : 1;
      ctx.globalAlpha = e; ctx.translate(w / 2, h / 2); ctx.scale(sc, sc);
      const tri = (r: number, rot: number, stroke: string, lw: number) => {
        ctx.save(); ctx.rotate(rot); ctx.beginPath();
        for (let i = 0; i < 3; i++) {
          const a = -Math.PI / 2 + (i / 3) * Math.PI * 2;
          const x = Math.cos(a) * r, y = Math.sin(a) * r;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath(); ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.lineJoin = "round"; ctx.stroke();
        ctx.restore();
      };
      tri(w * 0.36, t * 0.5, s.accent, w * 0.035);
      tri(w * 0.22, -t * 0.8 + Math.PI, s.color, w * 0.02);
      ctx.fillStyle = s.accent; ctx.beginPath();
      ctx.arc(0, 0, w * 0.045 * (1 + 0.25 * Math.sin(t * 7)), 0, Math.PI * 2); ctx.fill();
    },
  },
  {
    id: "geo-square-frame", category: "shape", name: "إطار مربع", nameEn: "Square Frame", baseW: 180, baseH: 180, defaultDuration: 3,
    defaults: D("", "", "#ffffff", "#00ff9d"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.4, 0.4);
      const p = easeOut(clamp(t / 0.8)); const half = w * (0.18 + 0.2 * p);
      const len = w * 0.16; const lw = w * 0.03;
      ctx.globalAlpha = e; ctx.strokeStyle = s.accent; ctx.lineWidth = lw; ctx.lineCap = "round";
      const corners: [number, number, number, number][] = [
        [-1, -1, 1, 1], [1, -1, -1, 1], [1, 1, -1, -1], [-1, 1, 1, -1],
      ];
      ctx.translate(w / 2, h / 2); ctx.rotate(Math.sin(t * 1.4) * 0.06);
      for (const [sx, sy, dx, dy] of corners) {
        const x = sx * half, y = sy * half;
        ctx.beginPath();
        ctx.moveTo(x + dx * len, y); ctx.lineTo(x, y); ctx.lineTo(x, y + dy * len); ctx.stroke();
      }
      ctx.strokeStyle = s.color; ctx.lineWidth = lw * 0.5; ctx.globalAlpha = e * 0.8;
      ctx.strokeRect(-half * 0.62, -half * 0.62, half * 1.24, half * 1.24);
    },
  },
  {
    id: "geo-hex", category: "shape", name: "حلقة سداسية", nameEn: "Hex Ring", baseW: 180, baseH: 180, defaultDuration: 3,
    defaults: D("", "", "#ffffff", "#7c5cff"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.4, 0.4);
      ctx.globalAlpha = e; ctx.translate(w / 2, h / 2);
      const poly = (r: number, rot: number, color: string, lw: number) => {
        ctx.save(); ctx.rotate(rot); ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2; const x = Math.cos(a) * r, y = Math.sin(a) * r;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.closePath(); ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineJoin = "round"; ctx.stroke(); ctx.restore();
      };
      poly(w * 0.38, t * 0.6, s.accent, w * 0.03);
      poly(w * 0.27, -t * 0.9, s.color, w * 0.018);
      poly(w * 0.14, t * 1.4, s.accent, w * 0.012);
    },
  },
  {
    id: "geo-wave-lines", category: "shape", name: "موجات خطية", nameEn: "Wave Lines", baseW: 200, baseH: 120, defaultDuration: 3,
    defaults: D("", "", "#ffffff", "#ff3d71"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.35, 0.35);
      ctx.globalAlpha = e; ctx.lineWidth = h * 0.045; ctx.lineCap = "round";
      for (let row = 0; row < 4; row++) {
        const baseY = h * (0.22 + row * 0.19);
        ctx.strokeStyle = row % 2 ? s.accent : s.color;
        ctx.beginPath();
        for (let x = 0; x <= w; x += Math.max(4, w / 40)) {
          const y = baseY + Math.sin((x / w) * Math.PI * 3 + t * 4 + row * 0.8) * h * 0.075;
          if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    },
  },
  {
    id: "line-sweep", category: "shape", name: "مسح خطي", nameEn: "Line Sweep", baseW: 200, baseH: 120, defaultDuration: 2.5,
    defaults: D("", "", "#ffffff", "#ffd400"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.25, 0.25);
      const p = clamp(t / Math.max(0.1, d * 0.85));
      const x = -w * 0.1 + p * w * 1.2;
      ctx.globalAlpha = e * 0.35; ctx.strokeStyle = s.accent; ctx.lineWidth = h * 0.18;
      ctx.beginPath(); ctx.moveTo(x + h * 0.22, 0); ctx.lineTo(x - h * 0.18, h); ctx.stroke();
      ctx.globalAlpha = e; ctx.strokeStyle = s.color; ctx.lineWidth = h * 0.035; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(x + 8, 0); ctx.lineTo(x - 8, h); ctx.stroke();
      ctx.globalAlpha = e * 0.9; ctx.strokeStyle = s.accent; ctx.lineWidth = h * 0.06;
      ctx.beginPath(); ctx.moveTo(-w * 0.05, h * 0.84); ctx.lineTo(w * 1.05, h * 0.84); ctx.stroke();
    },
  },
  {
    id: "color-bars", category: "shape", name: "أشرطة لونية", nameEn: "Color Bars", baseW: 200, baseH: 120, defaultDuration: 3,
    defaults: D("", "", "#ffffff", "#ff3d71"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.35, 0.35);
      const cols = [s.accent, s.color, "#00c2ff", "#ffd400", "#7c5cff"];
      ctx.globalAlpha = e;
      const count = cols.length; const bw = (w * 0.9) / count;
      for (let i = 0; i < count; i++) {
        const slide = easeOut(clamp((t - i * 0.08) / 0.5));
        const bh = h * 0.72 * slide * (0.65 + 0.35 * Math.abs(Math.sin(t * 2.4 + i)));
        ctx.fillStyle = cols[i];
        ctx.fillRect(w * 0.05 + i * bw + bw * 0.08, h * 0.5 - bh / 2, bw * 0.84, bh);
      }
    },
  },
  // ───────── INTROS / LOGOS ─────────
  {
    id: "logo-reveal", category: "intro", name: "كشف الشعار", nameEn: "Logo Reveal", baseW: 200, baseH: 200, defaultDuration: 3.5,
    defaults: D("V", "VIREON", "#ffffff", "#ff3d71"),
    draw(ctx, s, t, d, w, h) {
      const out = 1 - easeIn((t - (d - 0.4)) / 0.4); ctx.globalAlpha = out;
      const cx = w / 2, cy = h * 0.42, r = w * 0.28;
      const p = easeOut(t / 0.9);
      ctx.strokeStyle = s.accent; ctx.lineWidth = w * 0.03; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p); ctx.stroke();
      const sc = easeBack(clamp((t - 0.6) / 0.5));
      ctx.save(); ctx.translate(cx, cy); ctx.scale(sc, sc);
      ctx.fillStyle = s.accent; ctx.beginPath(); ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = s.color; ctx.font = font(s, r * 0.9, 900); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(s.text, 0, r * 0.05); ctx.restore();
      const tp = easeOut(clamp((t - 1.1) / 0.6));
      ctx.globalAlpha = tp * out; ctx.fillStyle = s.color; ctx.font = font(s, h * 0.1, 800); ctx.textAlign = "center";
      ctx.textBaseline = "middle"; ctx.fillText(s.subText, cx, h * 0.84 + (1 - tp) * 12);
    },
  },
  {
    id: "countdown", category: "intro", name: "عد تنازلي", nameEn: "Countdown", baseW: 160, baseH: 160, defaultDuration: 3,
    defaults: D("", "", "#ffffff", "#00c2ff"),
    draw(ctx, s, t, d, w, h) {
      const step = d / 3; const n = 3 - Math.min(2, Math.floor(t / step)); const lt = (t % step) / step;
      ctx.strokeStyle = s.accent; ctx.lineWidth = w * 0.05; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(w / 2, h / 2, w * 0.4, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - lt)); ctx.stroke();
      const sc = 1.4 - 0.4 * easeOut(lt * 2);
      ctx.translate(w / 2, h / 2); ctx.scale(sc, sc); ctx.globalAlpha = 1 - easeIn((lt - 0.8) / 0.2);
      ctx.fillStyle = s.color; ctx.font = font(s, h * 0.42, 900); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(String(n), 0, 0);
    },
  },
  {
    id: "subscribe", category: "intro", name: "زر اشتراك", nameEn: "Subscribe", baseW: 200, baseH: 70, defaultDuration: 3.5,
    defaults: D("اشترك", "SUBSCRIBED ✓", "#ffffff", "#ff0033"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.5); const clicked = t > d * 0.5;
      const sc = t < 0.5 ? easeBack(t / 0.5) : clicked && t < d * 0.5 + 0.15 ? 0.9 : 1;
      ctx.globalAlpha = clamp(e * 1.5); ctx.translate(w / 2, h / 2); ctx.scale(sc, sc);
      ctx.fillStyle = clicked ? "#666" : s.accent; ctx.beginPath(); ctx.roundRect(-w * 0.42, -h * 0.32, w * 0.84, h * 0.64, h * 0.16); ctx.fill();
      ctx.fillStyle = s.color; ctx.font = font(s, h * 0.26); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(clicked ? s.subText : s.text, 0, 0);
      const cp = clamp((t - d * 0.3) / (d * 0.2));
      if (cp > 0 && t < d * 0.75) {
        const x = w * 0.5 - cp * w * 0.35, y = h * 0.55 - cp * h * 0.45;
        ctx.fillStyle = "#fff"; ctx.strokeStyle = "#000"; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 18); ctx.lineTo(x + 5, y + 13); ctx.lineTo(x + 12, y + 13); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    },
  },
  {
    id: "stamp", category: "intro", name: "ختم", nameEn: "Stamp", baseW: 180, baseH: 100, defaultDuration: 2.5,
    defaults: D("جديد", "", "#ff3d71", "#ff3d71"),
    draw(ctx, s, t, d, w, h) {
      const p = clamp(t / 0.35); const sc = 2.2 - 1.2 * easeOut(p);
      ctx.globalAlpha = clamp(p * 2) * (1 - easeIn((t - (d - 0.3)) / 0.3));
      ctx.translate(w / 2, h / 2); ctx.rotate(-0.15); ctx.scale(sc, sc);
      ctx.strokeStyle = s.accent; ctx.lineWidth = 5; ctx.strokeRect(-w * 0.4, -h * 0.32, w * 0.8, h * 0.64);
      ctx.fillStyle = s.color; ctx.font = font(s, h * 0.38, 900); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(s.text, 0, 2);
    },
  },
  {
    id: "cinematic-bars", category: "intro", name: "افتتاحية سينمائية", nameEn: "Cinematic Open", baseW: 200, baseH: 112, defaultDuration: 4,
    defaults: D("الفصل الأول", "CHAPTER ONE", "#ffffff", "#e8c27a"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.9, 0.6);
      ctx.fillStyle = "#000"; const bh = h * 0.2 * e;
      ctx.fillRect(0, 0, w, bh); ctx.fillRect(0, h - bh, w, bh);
      ctx.globalAlpha = easeOut(clamp((t - 0.6) / 0.8)) * (1 - easeIn((t - (d - 0.6)) / 0.6));
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillStyle = s.color; ctx.font = font(s, h * 0.17, 800); ctx.fillText(s.text, w / 2, h * 0.46);
      ctx.fillStyle = s.accent; ctx.font = font(s, h * 0.08, 600); ctx.fillText(s.subText, w / 2, h * 0.62);
    },
  },

  // ───────── 3D (procedural pseudo-3D, perspective projected) ─────────
  {
    id: "cube-3d", category: "3d", name: "مكعب ثلاثي", nameEn: "3D Cube", baseW: 160, baseH: 160, defaultDuration: 4,
    defaults: D("", "", "#ffffff", "#7c5cff"),
    draw(ctx, s, t, d, w, h) {
      ctx.globalAlpha = envelope(t, d, 0.5);
      const a = t * 1.2, b = t * 0.8, size = w * 0.26 * easeBack(clamp(t / 0.6));
      const V = [[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]].map(([x,y,z]) => {
        const X = x * Math.cos(a) - z * Math.sin(a); let Z = x * Math.sin(a) + z * Math.cos(a);
        const Y = y * Math.cos(b) - Z * Math.sin(b); Z = y * Math.sin(b) + Z * Math.cos(b);
        const p = 3 / (3 + Z); return [w / 2 + X * size * p, h / 2 + Y * size * p, Z];
      });
      const F = [[0,1,2,3],[4,5,6,7],[0,1,5,4],[2,3,7,6],[1,2,6,5],[0,3,7,4]];
      const faces = F.map((f) => ({ f, z: f.reduce((acc, i) => acc + V[i][2], 0) / 4 })).sort((x, y) => y.z - x.z);
      faces.forEach(({ f, z }, i) => {
        ctx.beginPath(); f.forEach((vi, k) => (k ? ctx.lineTo(V[vi][0], V[vi][1]) : ctx.moveTo(V[vi][0], V[vi][1]))); ctx.closePath();
        ctx.fillStyle = s.accent; ctx.globalAlpha = envelope(t, d, 0.5) * (0.35 + 0.5 * clamp(1 - (z + 1) / 2)); ctx.fill();
        ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.stroke(); void i;
      });
    },
  },
  {
    id: "extrude-text-3d", category: "3d", name: "نص بارز 3D", nameEn: "3D Extruded Text", baseW: 220, baseH: 90, defaultDuration: 3.5,
    defaults: D("WOW", "", "#ffffff", "#ff3d71"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.6); ctx.globalAlpha = clamp(e * 1.4);
      const rot = Math.sin(t * 1.6) * 0.35; ctx.translate(w / 2, h / 2);
      ctx.transform(Math.cos(rot), Math.sin(rot) * 0.15, 0, 1, 0, 0); const sc = t < 0.6 ? easeBack(t / 0.6) : 1; ctx.scale(sc, sc);
      ctx.font = font(s, h * 0.55, 900); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const depth = 10; for (let i = depth; i > 0; i--) { ctx.fillStyle = s.accent; ctx.globalAlpha = clamp(e * 1.4) * (0.4 + 0.6 * (1 - i / depth)); ctx.fillText(s.text, i * 0.9 * Math.cos(rot + 0.8), i * 0.9); }
      ctx.globalAlpha = clamp(e * 1.4); ctx.fillStyle = s.color; ctx.fillText(s.text, 0, 0);
    },
  },
  {
    id: "orbit-sphere", category: "3d", name: "كوكب مداري", nameEn: "Orbit Sphere", baseW: 180, baseH: 180, defaultDuration: 4,
    defaults: D("", "", "#ffd400", "#00c2ff"),
    draw(ctx, s, t, d, w, h) {
      ctx.globalAlpha = envelope(t, d, 0.6); const cx = w / 2, cy = h / 2, r = w * 0.22;
      const g = ctx.createRadialGradient(cx - r * 0.4, cy - r * 0.4, r * 0.1, cx, cy, r); g.addColorStop(0, "#fff"); g.addColorStop(1, s.accent);
      const back: [number, number, number][] = [], front: [number, number, number][] = [];
      for (let i = 0; i < 14; i++) { const a = t * 1.5 + (i / 14) * Math.PI * 2; const z = Math.sin(a); const p: [number, number, number] = [cx + Math.cos(a) * w * 0.4, cy + z * h * 0.12, z]; (z < 0 ? back : front).push(p); }
      const dot = ([x, y, z]: [number, number, number]) => { ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(x, y, 3 + z * 1.5 + 1.5, 0, Math.PI * 2); ctx.fill(); };
      back.forEach(dot); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); front.forEach(dot);
    },
  },
  {
    id: "flip-card-3d", category: "3d", name: "بطاقة مقلوبة", nameEn: "3D Flip Card", baseW: 200, baseH: 90, defaultDuration: 4,
    defaults: D("قبل", "بعد", "#ffffff", "#7c5cff"),
    draw(ctx, s, t, d, w, h) {
      ctx.globalAlpha = envelope(t, d, 0.4); const fp = easeOut(clamp((t - d * 0.4) / 0.6)); const ang = fp * Math.PI;
      const sx = Math.cos(ang); ctx.translate(w / 2, h / 2); ctx.scale(Math.abs(sx) || 0.01, 1 + Math.sin(ang) * 0.08);
      ctx.fillStyle = sx >= 0 ? s.accent : "#111"; ctx.beginPath(); ctx.roundRect(-w * 0.42, -h * 0.38, w * 0.84, h * 0.76, 10); ctx.fill();
      ctx.fillStyle = s.color; ctx.font = font(s, h * 0.34); ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(sx >= 0 ? s.text : s.subText, 0, 0);
    },
  },
  {
    id: "tunnel-3d", category: "3d", name: "نفق ثلاثي", nameEn: "3D Tunnel", baseW: 200, baseH: 200, defaultDuration: 3,
    defaults: D("", "", "#ffffff", "#00e5ff"),
    draw(ctx, s, t, d, w, h) {
      ctx.globalAlpha = envelope(t, d, 0.4); ctx.translate(w / 2, h / 2);
      for (let i = 0; i < 10; i++) { const z = ((i / 10) + t * 0.6) % 1; const r = Math.pow(z, 2) * w * 0.7; ctx.globalAlpha = envelope(t, d, 0.4) * z; ctx.strokeStyle = i % 2 ? s.accent : s.color; ctx.lineWidth = 1 + z * 4; ctx.rotate(0.15); ctx.strokeRect(-r / 2, -r / 2, r, r); }
    },
  },
  // ───────── STICKERS (animated, vector) ─────────
  ...([
    ["st-fire", "نار", "Fire", "🔥"], ["st-heart", "قلب", "Heart", "❤️"], ["st-star", "نجمة", "Star", "⭐"], ["st-laugh", "ضحك", "Laugh", "😂"],
    ["st-wow", "مذهل", "Wow", "😱"], ["st-100", "مئة", "100", "💯"], ["st-like", "إعجاب", "Like", "👍"], ["st-rocket", "صاروخ", "Rocket", "🚀"],
    ["st-sparkle", "لمعان", "Sparkle", "✨"], ["st-money", "مال", "Money", "💰"], ["st-crown", "تاج", "Crown", "👑"], ["st-boom", "انفجار", "Boom", "💥"],
  ] as const).map(([id, name, nameEn, emoji], idx): MotionPreset => ({
    id, category: "sticker", name, nameEn, baseW: 120, baseH: 120, defaultDuration: 2.5,
    defaults: D(emoji, "", "#ffffff", "#ffd400"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.4, 0.3); const pop = t < 0.4 ? easeBack(t / 0.4) : 1 + Math.sin(t * 6 + idx) * 0.06;
      ctx.globalAlpha = clamp(e * 1.5); ctx.translate(w / 2, h / 2); ctx.rotate(Math.sin(t * 3 + idx) * 0.12); ctx.scale(pop, pop);
      ctx.fillStyle = s.accent; for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + t * 2; const rr = w * (0.38 + 0.05 * Math.sin(t * 8 + i)); ctx.globalAlpha = clamp(e * 1.5) * 0.7; ctx.beginPath(); ctx.arc(Math.cos(a) * rr, Math.sin(a) * rr, 3, 0, Math.PI * 2); ctx.fill(); }
      ctx.globalAlpha = clamp(e * 1.5); ctx.font = `${h * 0.55}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(s.text, 0, 0);
    },
  })),
  {
    id: "speech-bubble", category: "sticker", name: "فقاعة كلام", nameEn: "Speech Bubble", baseW: 200, baseH: 100, defaultDuration: 3,
    defaults: D("شوف هذا!", "", "#111111", "#ffffff"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.4); const sc = t < 0.4 ? easeBack(t / 0.4) : 1; ctx.globalAlpha = clamp(e * 1.4);
      ctx.translate(w / 2, h / 2); ctx.scale(sc, sc); ctx.fillStyle = s.accent; ctx.strokeStyle = "#000"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.roundRect(-w * 0.44, -h * 0.4, w * 0.88, h * 0.6, 18); ctx.moveTo(-w * 0.15, h * 0.2); ctx.lineTo(-w * 0.25, h * 0.45); ctx.lineTo(-w * 0.02, h * 0.2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = s.color; ctx.font = font(s, h * 0.24); ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(s.text, 0, -h * 0.1);
    },
  },
  // ───────── KINETIC TYPOGRAPHY ─────────
  {
    id: "kinetic-headline", category: "kinetic", name: "عنوان حركي", nameEn: "Kinetic Headline", baseW: 240, baseH: 90, defaultDuration: 3.5,
    defaults: D("فكرة تبدأ الآن", "", "#ffffff", "#ffd400"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.45, 0.35);
      if (e <= 0) return;
      ctx.globalAlpha = e;
      const pad = h * 0.14;
      ctx.fillStyle = "rgba(8,10,18,0.72)";
      ctx.beginPath(); ctx.roundRect(w * 0.04, h * 0.14, w * 0.92, h * 0.72, h * 0.16); ctx.fill();
      const grow = easeOut(clamp(t / 0.55));
      ctx.fillStyle = s.accent;
      ctx.fillRect(w * 0.06, h * 0.74, (w * 0.88) * grow, h * 0.055);
      const words = (s.text || "").split(/\s+/).filter(Boolean);
      if (words.length === 0) return;
      const whole = words.join(" ");
      const size = fitFont(ctx, whole, w * 0.8, 900, h * 0.34);
      ctx.font = font(s, size, 900); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const widths = words.map((word) => ctx.measureText(word).width);
      const gap = size * 0.28;
      const total = widths.reduce((a, b) => a + b, 0) + gap * (words.length - 1);
      const rtl = /[\u0600-\u06FF]/.test(whole);
      let x = w / 2 - total / 2;
      const ordered = rtl ? [...words.keys()].reverse() : [...words.keys()];
      ordered.forEach((wi, order) => {
        const p = easeOut(clamp((t - 0.08 - order * 0.09) / 0.4));
        const offset = (1 - p) * h * 0.42;
        const cx = x + widths[wi] / 2;
        ctx.globalAlpha = clamp(p * 1.3) * e;
        ctx.lineWidth = Math.max(2, size * 0.1); ctx.strokeStyle = "rgba(0,0,0,0.55)"; ctx.lineJoin = "round";
        ctx.strokeText(words[wi], cx, h * 0.48 + offset);
        ctx.fillStyle = order === ordered.length - 1 && words.length > 1 ? s.accent : s.color;
        ctx.fillText(words[wi], cx, h * 0.48 + offset);
        x += widths[wi] + gap;
      });
    },
  },
  {
    id: "topic-banner", category: "kinetic", name: "بانر موضوع", nameEn: "Topic Banner", baseW: 240, baseH: 96, defaultDuration: 3.5,
    defaults: D("موضوع الفيديو", "عنوان رئيسي", "#ffffff", "#22d3ee"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.4, 0.35);
      if (e <= 0) return;
      const slide = easeOut(clamp(t / 0.55));
      ctx.globalAlpha = e;
      ctx.save();
      ctx.translate(-(1 - slide) * w * 0.35, 0);
      ctx.fillStyle = "rgba(8,10,18,0.72)";
      ctx.beginPath(); ctx.roundRect(w * 0.04, h * 0.1, w * 0.92, h * 0.8, h * 0.14); ctx.fill();
      ctx.fillStyle = s.accent;
      ctx.beginPath(); ctx.roundRect(w * 0.075, h * 0.19, Math.max(w * 0.2, ctx.measureText(s.text).width + 24), h * 0.24, h * 0.12); ctx.fill();
      ctx.font = font(s, h * 0.14, 800); ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillStyle = "#061018";
      ctx.fillText(s.text, w * 0.1, h * 0.315);
      const head = s.subText || s.text;
      fitFont(ctx, head, w * 0.82, 900, h * 0.3);
      ctx.font = font(s, h * 0.3, 900); ctx.textAlign = "center"; ctx.fillStyle = s.color;
      ctx.fillText(head, w / 2, h * 0.64);
      ctx.restore();
    },
  },
  {
    id: "quote-card", category: "kinetic", name: "بطاقة اقتباس", nameEn: "Quote Card", baseW: 220, baseH: 120, defaultDuration: 4,
    defaults: D("الجودة تبدأ من التفاصيل", "", "#ffffff", "#f59e0b"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.5, 0.4);
      if (e <= 0) return;
      const p = easeOut(clamp(t / 0.6));
      ctx.globalAlpha = e;
      ctx.fillStyle = "rgba(8,10,18,0.78)";
      ctx.beginPath(); ctx.roundRect(w * 0.06, h * 0.1, w * 0.88, h * 0.8, h * 0.12); ctx.fill();
      ctx.fillStyle = s.accent;
      ctx.fillRect(w * 0.09, h * 0.2, Math.max(4, w * 0.015), h * 0.6 * p);
      ctx.globalAlpha = e * 0.35; ctx.fillStyle = s.accent; ctx.font = `900 ${h * 0.5}px Georgia, serif`;
      ctx.textAlign = "left"; ctx.textBaseline = "top"; ctx.fillText("“", w * 0.13, h * 0.08);
      ctx.globalAlpha = e;
      const size = fitFont(ctx, s.text, w * 0.68, 800, h * 0.22);
      ctx.font = font(s, size, 800); ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = s.color;
      ctx.fillText(s.text, w * 0.54, s.subText ? h * 0.44 : h * 0.5);
      if (s.subText) {
        ctx.font = font(s, h * 0.11, 600); ctx.fillStyle = s.accent; ctx.fillText(s.subText, w * 0.54, h * 0.72);
      }
      ctx.globalAlpha = e * 0.8; ctx.fillStyle = s.accent;
      ctx.beginPath(); ctx.roundRect(w * 0.72, h * 0.82, w * 0.18 * p, h * 0.025, 8); ctx.fill();
    },
  },
  {
    id: "cta-card", category: "kinetic", name: "بطاقة دعوة", nameEn: "CTA Card", baseW: 220, baseH: 80, defaultDuration: 3,
    defaults: D("احفظ الفيديو", "تابع للمزيد", "#0b1020", "#ffd400"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.4, 0.35);
      if (e <= 0) return;
      const pop = easeBack(clamp(t / 0.5));
      const pulse = 1 + Math.sin(t * 5) * 0.025;
      ctx.globalAlpha = clamp(e * 1.4);
      ctx.save(); ctx.translate(w / 2, h / 2); ctx.scale(pop * pulse, pop * pulse);
      ctx.fillStyle = s.accent; ctx.beginPath(); ctx.roundRect(-w * 0.44, -h * 0.34, w * 0.88, h * 0.68, h * 0.34); ctx.fill();
      ctx.fillStyle = s.color; ctx.font = font(s, h * 0.26, 900); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const titleX = s.subText ? -w * 0.06 : 0;
      ctx.fillText(s.text, titleX, -h * 0.03);
      if (s.subText) {
        ctx.font = font(s, h * 0.14, 700); ctx.globalAlpha = clamp(e * 1.4) * 0.85;
        ctx.fillText(s.subText, titleX, h * 0.16);
      }
      ctx.globalAlpha = clamp(e * 1.4);
      const bx = w * 0.31, by = 0, br = h * 0.16;
      ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(bx, by, br, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = s.accent; ctx.lineWidth = Math.max(2, h * 0.045); ctx.lineCap = "round"; ctx.lineJoin = "round";
      const nudge = Math.sin(t * 6) * br * 0.12;
      ctx.beginPath(); ctx.moveTo(bx - br * 0.34, by + nudge); ctx.lineTo(bx + br * 0.34, by + nudge);
      ctx.moveTo(bx + br * 0.08, by - br * 0.26 + nudge); ctx.lineTo(bx + br * 0.36, by + nudge); ctx.lineTo(bx + br * 0.08, by + br * 0.26 + nudge); ctx.stroke();
      ctx.restore();
    },
  },
  // ───────── INFOGRAPHIC ─────────
  {
    id: "icon-badge", category: "infographic", name: "شارة موضوع", nameEn: "Topic Icon Badge", baseW: 150, baseH: 170, defaultDuration: 3,
    defaults: D("general", "موضوع", "#ffffff", "#22d3ee"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.45, 0.35);
      if (e <= 0) return;
      const cx = w / 2, cy = h * 0.4, r = w * 0.28;
      const pop = easeBack(clamp(t / 0.55));
      ctx.globalAlpha = e;
      for (let i = 0; i < 2; i++) {
        const p = ((t * 0.6 + i * 0.5) % 1);
        ctx.globalAlpha = e * (1 - p) * 0.5; ctx.strokeStyle = s.accent; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(cx, cy, r * (1 + p * 0.55), 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = e;
      ctx.save(); ctx.translate(cx, cy); ctx.scale(pop, pop);
      const g = ctx.createLinearGradient(-r, -r, r, r);
      g.addColorStop(0, s.accent); g.addColorStop(1, s.color);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.65)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = "rgba(8,10,18,0.85)"; ctx.fillStyle = "rgba(8,10,18,0.85)";
      drawTopicGlyph(ctx, s.text, r * 0.95);
      ctx.restore();
      const label = s.subText || s.text;
      const size = fitFont(ctx, label, w * 0.86, 800, h * 0.14);
      ctx.font = font(s, size, 800); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillStyle = "rgba(8,10,18,0.72)";
      const lw = Math.min(w * 0.9, ctx.measureText(label).width + 26);
      ctx.beginPath(); ctx.roundRect(w / 2 - lw / 2, h * 0.76, lw, h * 0.17, h * 0.085); ctx.fill();
      ctx.fillStyle = s.color; ctx.fillText(label, w / 2, h * 0.845);
    },
  },
  {
    id: "stat-counter", category: "infographic", name: "عداد إحصائي", nameEn: "Stat Counter", baseW: 180, baseH: 150, defaultDuration: 3.5,
    defaults: D("100%", "النتيجة", "#ffffff", "#22d3ee"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.4, 0.35);
      if (e <= 0) return;
      const p = easeOut(clamp(t / Math.max(0.6, Math.min(1.6, d * 0.55))));
      const { value, suffix } = parseLeadingNumber(s.text, 100);
      const frac = clamp(Math.abs(value) > 100 ? 1 : value / 100);
      const cx = w / 2, cy = h * 0.43, r = w * 0.31;
      ctx.globalAlpha = e;
      ctx.fillStyle = "rgba(8,10,18,0.74)";
      ctx.beginPath(); ctx.roundRect(w * 0.06, h * 0.05, w * 0.88, h * 0.9, h * 0.12); ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.14)"; ctx.lineWidth = r * 0.17;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = s.accent; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac * p); ctx.stroke();
      const shown = value * p;
      const label = `${Math.abs(shown) >= 10 ? Math.round(shown) : shown.toFixed(1).replace(/\.0$/, "")}${suffix.includes("%") ? "%" : ""}`;
      ctx.fillStyle = s.color; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.font = font(s, r * 0.62, 900); ctx.fillText(label, cx, cy + 1);
      const caption = (s.subText || "").trim();
      if (caption) {
        const size = fitFont(ctx, caption, w * 0.78, 700, h * 0.12);
        ctx.font = font(s, size, 700); ctx.fillStyle = "rgba(255,255,255,0.86)"; ctx.fillText(caption, cx, h * 0.84);
      }
    },
  },
  {
    id: "donut-progress", category: "infographic", name: "حلقة تقدم", nameEn: "Progress Ring", baseW: 180, baseH: 180, defaultDuration: 3.5,
    defaults: D("75%", "التقدم", "#ffffff", "#a855f7"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.4, 0.35);
      if (e <= 0) return;
      const p = easeOut(clamp(t / Math.max(0.6, Math.min(1.6, d * 0.55))));
      const { value } = parseLeadingNumber(s.text, 75);
      const target = clamp((s.text || "").includes("%") ? value / 100 : value > 1 ? value / 100 : value);
      const cx = w / 2, cy = h * 0.46, r = w * 0.34;
      ctx.globalAlpha = e;
      ctx.strokeStyle = "rgba(255,255,255,0.16)"; ctx.lineWidth = r * 0.2;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
      g.addColorStop(0, s.accent); g.addColorStop(1, s.color);
      ctx.strokeStyle = g; ctx.lineCap = "round";
      ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * target * p); ctx.stroke();
      ctx.fillStyle = s.color; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.font = font(s, r * 0.56, 900); ctx.fillText(`${Math.round(target * p * 100)}%`, cx, cy + 1);
      const caption = (s.subText || "").trim();
      if (caption) {
        const size = fitFont(ctx, caption, w * 0.8, 700, h * 0.1);
        ctx.font = font(s, size, 700); ctx.fillStyle = "rgba(255,255,255,0.86)"; ctx.fillText(caption, cx, h * 0.9);
      }
    },
  },
  {
    id: "bar-chart", category: "infographic", name: "مخطط أعمدة", nameEn: "Animated Bars", baseW: 240, baseH: 170, defaultDuration: 4,
    defaults: D("نمو", "البداية,الرحلة,الأثر", "#ffffff", "#34d399"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.45, 0.35);
      if (e <= 0) return;
      ctx.globalAlpha = e;
      ctx.fillStyle = "rgba(8,10,18,0.78)";
      ctx.beginPath(); ctx.roundRect(w * 0.05, h * 0.06, w * 0.9, h * 0.88, h * 0.1); ctx.fill();
      const title = (s.text || "").trim();
      if (title) {
        const size = fitFont(ctx, title, w * 0.72, 800, h * 0.14);
        ctx.font = font(s, size, 800); ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillStyle = s.color;
        ctx.fillText(title, w * 0.1, h * 0.17);
      }
      const labels = splitList(s.subText, 5);
      const count = Math.max(3, labels.length || 4);
      const values = [0.46, 0.68, 0.58, 0.9, 0.76].slice(0, count);
      const left = w * 0.13, right = w * 0.9, top = h * 0.3, bottom = labels.length ? h * 0.76 : h * 0.86;
      ctx.strokeStyle = "rgba(255,255,255,0.14)"; ctx.lineWidth = 1.5;
      for (let i = 0; i < 4; i++) {
        const gy = top + ((bottom - top) * i) / 3;
        ctx.beginPath(); ctx.moveTo(left, gy); ctx.lineTo(right, gy); ctx.stroke();
      }
      const gap = (right - left) / (count * 1.6);
      const bw = ((right - left) - gap * (count - 1)) / count;
      values.forEach((value, i) => {
        const p = easeOut(clamp((t - 0.12 - i * 0.12) / 0.55));
        const bh = (bottom - top) * value * p;
        const x = left + i * (bw + gap);
        const g = ctx.createLinearGradient(0, bottom - bh, 0, bottom);
        g.addColorStop(0, i % 2 ? s.color : s.accent); g.addColorStop(1, i % 2 ? s.accent : s.color);
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.roundRect(x, bottom - bh, bw, bh, Math.min(8, bw * 0.22)); ctx.fill();
        if (labels[i]) {
          ctx.fillStyle = "rgba(255,255,255,0.82)"; ctx.textAlign = "center"; ctx.textBaseline = "top";
          const size = fitFont(ctx, labels[i], bw * 1.25, 600, h * 0.087);
          ctx.font = font(s, size, 600);
          ctx.fillText(labels[i], x + bw / 2, bottom + h * 0.045);
        }
      });
    },
  },
  {
    id: "step-flow", category: "infographic", name: "خطوات متسلسلة", nameEn: "Step Flow", baseW: 250, baseH: 100, defaultDuration: 4,
    defaults: D("ابدأ,أكمل,شارك", "الخطوات", "#ffffff", "#38bdf8"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.45, 0.35);
      if (e <= 0) return;
      const items = splitList(s.text, 3);
      while (items.length < 3) items.push(String(items.length + 1));
      ctx.globalAlpha = e;
      ctx.fillStyle = "rgba(8,10,18,0.76)";
      ctx.beginPath(); ctx.roundRect(w * 0.04, h * 0.05, w * 0.92, h * 0.9, h * 0.14); ctx.fill();
      if (s.subText) {
        ctx.fillStyle = s.accent; ctx.textAlign = "left"; ctx.textBaseline = "middle";
        ctx.font = font(s, h * 0.11, 800); ctx.fillText(s.subText, w * 0.08, h * 0.18);
      }
      const cy = h * 0.52;
      const xs = [w * 0.19, w * 0.5, w * 0.81];
      const r = h * 0.17;
      const lineP = easeOut(clamp(t / 1.1));
      ctx.strokeStyle = "rgba(255,255,255,0.18)"; ctx.lineWidth = Math.max(3, h * 0.035); ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(xs[0], cy); ctx.lineTo(xs[2], cy); ctx.stroke();
      ctx.strokeStyle = s.accent;
      ctx.beginPath(); ctx.moveTo(xs[0], cy); ctx.lineTo(xs[0] + (xs[2] - xs[0]) * lineP, cy); ctx.stroke();
      xs.forEach((x, i) => {
        const p = easeBack(clamp((t - 0.12 - i * 0.24) / 0.4));
        ctx.save(); ctx.translate(x, cy); ctx.scale(Math.max(0.001, p), Math.max(0.001, p));
        ctx.fillStyle = i === 0 ? s.accent : "rgba(15,23,42,0.92)";
        ctx.strokeStyle = s.accent; ctx.lineWidth = Math.max(2, h * 0.03);
        ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = i === 0 ? "#061018" : s.color; ctx.font = font(s, r * 1.05, 900);
        ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(String(i + 1), 0, 1);
        ctx.restore();
        const label = items[i];
        const size = fitFont(ctx, label, w * 0.27, 700, h * 0.12);
        ctx.font = font(s, size, 700); ctx.fillStyle = s.color; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.globalAlpha = e * clamp((t - 0.25 - i * 0.24) / 0.3);
        ctx.fillText(label, x, h * 0.83);
        ctx.globalAlpha = e;
      });
    },
  },
  {
    id: "checklist", category: "infographic", name: "قائمة تحقق", nameEn: "Checklist", baseW: 230, baseH: 160, defaultDuration: 4,
    defaults: D("الفكرة,التنفيذ,النتيجة", "القائمة", "#ffffff", "#4ade80"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.45, 0.35);
      if (e <= 0) return;
      const items = splitList(s.text, 4);
      if (items.length === 0) items.push(s.text || "—");
      ctx.globalAlpha = e;
      ctx.fillStyle = "rgba(8,10,18,0.8)";
      ctx.beginPath(); ctx.roundRect(w * 0.05, h * 0.05, w * 0.9, h * 0.9, h * 0.09); ctx.fill();
      if (s.subText) {
        ctx.fillStyle = s.accent; ctx.font = font(s, h * 0.11, 800); ctx.textAlign = "left"; ctx.textBaseline = "middle";
        ctx.fillText(s.subText, w * 0.1, h * 0.16);
      }
      const startY = s.subText ? h * 0.32 : h * 0.2;
      const step = items.length > 1 ? (h * 0.62) / (items.length - 1) : 0;
      const box = Math.min(h * 0.12, 14);
      items.forEach((item, i) => {
        const y = startY + i * step;
        const p = easeOut(clamp((t - 0.2 - i * 0.28) / 0.35));
        ctx.globalAlpha = e * clamp(p * 1.4);
        const x = w * 0.1;
        ctx.strokeStyle = s.accent; ctx.lineWidth = 2; ctx.strokeRect(x, y - box / 2, box, box);
        if (p > 0.35) {
          const cp = clamp((p - 0.35) / 0.5);
          ctx.beginPath(); ctx.moveTo(x + box * 0.2, y); ctx.lineTo(x + box * 0.44, y + box * 0.24); ctx.lineTo(x + box * 0.2 + box * 0.62 * cp, y - box * 0.28 * cp);
          ctx.lineWidth = 2.6; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.stroke();
        }
        const tx = x + box + w * 0.045;
        const size = fitFont(ctx, item, w * 0.72 - box, 700, h * 0.115);
        ctx.font = font(s, size, 700); ctx.fillStyle = s.color; ctx.textAlign = "left"; ctx.textBaseline = "middle";
        ctx.fillText(item, tx, y);
      });
    },
  },
  {
    id: "comparison-split", category: "infographic", name: "مقارنة قبل وبعد", nameEn: "Comparison Split", baseW: 250, baseH: 150, defaultDuration: 4,
    defaults: D("قبل", "بعد", "#ffffff", "#f97316"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.45, 0.35);
      if (e <= 0) return;
      const p = easeOut(clamp(t / 0.6));
      ctx.globalAlpha = e;
      const leftW = w * 0.47, rightW = w * 0.47, top = h * 0.08, cardH = h * 0.82;
      ctx.save(); ctx.translate(-(1 - p) * leftW * 0.7, 0);
      ctx.fillStyle = "rgba(255,255,255,0.08)"; ctx.strokeStyle = "rgba(255,255,255,0.25)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(w * 0.03, top, leftW, cardH, h * 0.12); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,0.7)"; ctx.font = font(s, h * 0.12, 700); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("—", w * 0.03 + leftW / 2, top + cardH * 0.24);
      const leftSize = fitFont(ctx, s.text, leftW * 0.8, 800, h * 0.2);
      ctx.font = font(s, leftSize, 800); ctx.fillStyle = s.color;
      ctx.fillText(s.text, w * 0.03 + leftW / 2, top + cardH * 0.58);
      ctx.restore();
      ctx.save(); ctx.translate((1 - p) * rightW * 0.7, 0);
      const rx = w * 0.5;
      const g = ctx.createLinearGradient(rx, top, rx + rightW, top + cardH);
      g.addColorStop(0, s.accent); g.addColorStop(1, s.color);
      ctx.fillStyle = g; ctx.beginPath(); ctx.roundRect(rx, top, rightW, cardH, h * 0.12); ctx.fill();
      ctx.fillStyle = "rgba(8,10,18,0.72)"; ctx.font = font(s, h * 0.12, 700); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("✓", rx + rightW / 2, top + cardH * 0.24);
      const rightSize = fitFont(ctx, s.subText || "", rightW * 0.8, 800, h * 0.2);
      ctx.font = font(s, rightSize, 800); ctx.fillStyle = "#0b1020";
      ctx.fillText(s.subText, rx + rightW / 2, top + cardH * 0.58);
      ctx.restore();
      const vs = easeBack(clamp((t - 0.35) / 0.45));
      ctx.save(); ctx.translate(w / 2, h / 2); ctx.scale(Math.max(0.001, vs), Math.max(0.001, vs));
      ctx.fillStyle = s.accent; ctx.strokeStyle = "rgba(8,10,18,0.7)"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(0, 0, h * 0.14, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = "#0b1020"; ctx.font = font(s, h * 0.11, 900); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText("VS", 0, 1); ctx.restore();
    },
  },
  {
    id: "timeline-milestones", category: "infographic", name: "خط زمني", nameEn: "Timeline Milestones", baseW: 250, baseH: 120, defaultDuration: 4,
    defaults: D("البداية,الرحلة,الهدف", "", "#ffffff", "#c084fc"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.45, 0.35);
      if (e <= 0) return;
      const items = splitList(s.text, 4);
      if (items.length === 0) return;
      const dates = splitList(s.subText, 4);
      ctx.globalAlpha = e;
      ctx.fillStyle = "rgba(8,10,18,0.74)";
      ctx.beginPath(); ctx.roundRect(w * 0.04, h * 0.08, w * 0.92, h * 0.84, h * 0.1); ctx.fill();
      const y = h * 0.55, left = w * 0.13, right = w * 0.87;
      const p = easeOut(clamp(t / 1));
      ctx.strokeStyle = "rgba(255,255,255,0.2)"; ctx.lineWidth = 3; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke();
      ctx.strokeStyle = s.accent;
      ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(left + (right - left) * p, y); ctx.stroke();
      items.forEach((item, i) => {
        const ratio = items.length === 1 ? 0.5 : i / (items.length - 1);
        const x = left + (right - left) * ratio;
        const np = easeBack(clamp((t - 0.12 - i * 0.22) / 0.38));
        ctx.save(); ctx.translate(x, y); ctx.scale(Math.max(0.001, np), Math.max(0.001, np));
        ctx.fillStyle = i === items.length - 1 ? s.accent : s.color;
        ctx.beginPath(); ctx.arc(0, 0, h * 0.075, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "rgba(8,10,18,0.85)"; ctx.beginPath(); ctx.arc(0, 0, h * 0.032, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        if (dates[i]) {
          ctx.globalAlpha = e * clamp(np);
          ctx.font = font(s, h * 0.09, 700); ctx.fillStyle = s.accent; ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText(dates[i], x, y - h * 0.16);
          ctx.globalAlpha = e;
        }
        const labelY = dates[i] ? y + h * 0.17 : y + h * 0.17;
        const size = fitFont(ctx, item, Math.max(w * 0.2, (right - left) / Math.max(1, items.length) * 0.95), 700, h * 0.105);
        ctx.globalAlpha = e * clamp(np);
        ctx.font = font(s, size, 700); ctx.fillStyle = s.color; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(item, x, labelY);
        ctx.globalAlpha = e;
      });
    },
  },
  {
    id: "location-route", category: "infographic", name: "مسار وموقع", nameEn: "Location Route", baseW: 210, baseH: 190, defaultDuration: 4,
    defaults: D("الوجهة", "المسار", "#ffffff", "#f43f5e"),
    draw(ctx, s, t, d, w, h) {
      const e = envelope(t, d, 0.45, 0.35);
      if (e <= 0) return;
      ctx.globalAlpha = e;
      ctx.fillStyle = "rgba(8,10,18,0.78)";
      ctx.beginPath(); ctx.roundRect(w * 0.06, h * 0.05, w * 0.88, h * 0.9, h * 0.08); ctx.fill();
      ctx.save();
      ctx.beginPath(); ctx.roundRect(w * 0.06, h * 0.05, w * 0.88, h * 0.9, h * 0.08); ctx.clip();
      ctx.strokeStyle = "rgba(255,255,255,0.07)"; ctx.lineWidth = 1;
      for (let i = 1; i < 6; i++) {
        ctx.beginPath(); ctx.moveTo(w * 0.06 + ((w * 0.88) * i) / 6, h * 0.05); ctx.lineTo(w * 0.06 + ((w * 0.88) * i) / 6, h * 0.95); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(w * 0.06, h * 0.05 + ((h * 0.9) * i) / 6); ctx.lineTo(w * 0.94, h * 0.05 + ((h * 0.9) * i) / 6); ctx.stroke();
      }
      const sx = w * 0.22, sy = h * 0.78, ex = w * 0.7, ey = h * 0.38;
      const p = easeOut(clamp(t / Math.max(0.9, d * 0.55)));
      const cx = w * 0.26, cy = h * 0.38;
      ctx.strokeStyle = s.accent; ctx.lineWidth = Math.max(3, h * 0.022); ctx.lineCap = "round";
      ctx.setLineDash([h * 0.05, h * 0.035]); ctx.lineDashOffset = -t * 20;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo(cx, cy, sx + (ex - sx) * p, sy + (ey - sy) * p); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(sx, sy, h * 0.025, 0, Math.PI * 2); ctx.fill();
      const drop = easeBack(clamp((t - Math.min(1, d * 0.5)) / 0.4));
      const pinY = ey - (1 - drop) * h * 0.22;
      ctx.save(); ctx.translate(ex, pinY); ctx.scale(Math.max(0.001, drop + 0.001), Math.max(0.001, drop + 0.001));
      ctx.fillStyle = s.accent;
      ctx.beginPath(); ctx.moveTo(0, h * 0.02); ctx.bezierCurveTo(-w * 0.1, -h * 0.06, -w * 0.085, -h * 0.17, 0, -h * 0.17);
      ctx.bezierCurveTo(w * 0.085, -h * 0.17, w * 0.1, -h * 0.06, 0, h * 0.02); ctx.fill();
      ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(0, -h * 0.095, h * 0.035, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      ctx.restore();
      const label = s.text || "الموقع";
      const size = fitFont(ctx, label, w * 0.74, 800, h * 0.095);
      ctx.font = font(s, size, 800); ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillStyle = "rgba(8,10,18,0.82)";
      const lw = Math.min(w * 0.82, ctx.measureText(label).width + 22);
      ctx.beginPath(); ctx.roundRect(w / 2 - lw / 2, h * 0.8, lw, h * 0.12, h * 0.06); ctx.fill();
      ctx.fillStyle = s.color; ctx.fillText(label, w / 2, h * 0.86);
    },
  },
];

const byId = new Map(MOTION_PRESETS.map((p) => [p.id, p]));
export const getMotionPreset = (id?: string) => (id ? byId.get(id) : undefined);

export function motionBaseSize(spec?: MotionSpec): { w: number; h: number } {
  const p = getMotionPreset(spec?.preset);
  return p ? { w: p.baseW, h: p.baseH } : { w: 200, h: 200 };
}

/**
 * Draws a motion graphic into [0,0,w,h] of ctx at local time t (seconds since
 * the overlay started) for an overlay lasting d seconds. Shared by preview + export.
 */
export function drawMotionGraphic(ctx: CanvasRenderingContext2D, spec: MotionSpec, t: number, d: number, w: number, h: number) {
  const p = getMotionPreset(spec.preset);
  if (!p) return;
  const full = { ...p.defaults, ...Object.fromEntries(Object.entries(spec).filter(([, v]) => v !== undefined && v !== "")), preset: p.id } as Required<MotionSpec>;
  if (p.id === "lower-third" || p.id === "split-reveal" || p.id === "logo-reveal" || p.id === "cinematic-bars" || p.id === "subscribe") {
    full.subText = spec.subText ?? p.defaults.subText;
  }
  const sx = w / p.baseW, sy = h / p.baseH;
  ctx.save();
  ctx.scale(sx, sy);
  try { p.draw(ctx, full, Math.max(0, t), Math.max(0.1, d), p.baseW, p.baseH); } finally { ctx.restore(); }
}
