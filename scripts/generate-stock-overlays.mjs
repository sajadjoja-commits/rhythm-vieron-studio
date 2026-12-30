// Generates the bundled offline stock-overlay library (images, backgrounds,
// nature scenes, short ad videos and shapes) into public/audio/stock-overlays,
// then writes the manifest used by both the app bundle and the staging check.
//
// Everything is generated locally with sharp (vector -> PNG) and the bundled
// @ffmpeg/core WebAssembly build (PNG frames -> H.264 MP4). No network or
// system ffmpeg binary is required.

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "public", "audio", "stock-overlays");
const GENERATED_TS = path.join(ROOT, "src", "data", "stockOverlays.generated.ts");

const sharp = require("sharp");

function svg(w, h, body, defs = "") {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs>${defs}</defs>${body}</svg>`;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

async function renderPng(svgText, width, height, outPath) {
  ensureDir(path.dirname(outPath));
  await sharp(Buffer.from(svgText))
    .resize(width, height)
    .png({ compressionLevel: 9 })
    .toFile(outPath);
}

let corePromise = null;

async function getFfmpegCore() {
  if (corePromise) return corePromise;
  corePromise = (async () => {
    globalThis.self = globalThis;
    globalThis.location = globalThis.location || { href: "file:///" };
    const createFFmpegCore = require("@ffmpeg/core");
    const wasmBinary = fs.readFileSync(
      path.join(ROOT, "node_modules", "@ffmpeg", "core", "dist", "umd", "ffmpeg-core.wasm")
    );
    return createFFmpegCore({
      wasmBinary,
      locateFile: (p) =>
        path.join(ROOT, "node_modules", "@ffmpeg", "core", "dist", "umd", p),
      logger: () => {},
    });
  })();
  return corePromise;
}

async function encodeFramesToMp4(frameSvgs, width, height, fps, outPath, crf = 30) {
  const core = await getFfmpegCore();
  const tmp = `frames_${Math.random().toString(36).slice(2, 8)}`;
  core.FS.mkdir(tmp);
  try {
    for (let i = 0; i < frameSvgs.length; i++) {
      const png = await sharp(Buffer.from(frameSvgs[i]))
        .resize(width, height)
        .png({ compressionLevel: 3 })
        .toBuffer();
      core.FS.writeFile(`${tmp}/f_${String(i).padStart(3, "0")}.png`, new Uint8Array(png));
    }
    const outName = `${tmp}.mp4`;
    const ret = core.exec(
      "-framerate",
      String(fps),
      "-i",
      `${tmp}/f_%03d.png`,
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      String(crf),
      "-preset",
      "veryfast",
      "-movflags",
      "+faststart",
      outName
    );
    if (ret !== 0 || !core.FS.analyzePath(outName).exists) {
      throw new Error(`ffmpeg failed (code ${ret}) for ${outPath}`);
    }
    const bytes = core.FS.readFile(outName);
    ensureDir(path.dirname(outPath));
    fs.writeFileSync(outPath, Buffer.from(bytes));
    core.FS.unlink(outName);
  } finally {
    const names = [];
    core.FS.readdir(tmp).forEach((name) => {
      if (name !== "." && name !== "..") names.push(name);
    });
    names.forEach((name) => core.FS.unlink(`${tmp}/${name}`));
    core.FS.rmdir(tmp);
  }
}

/* -------------------------------------------------------------------------- */
/* Item registry                                                              */
/* -------------------------------------------------------------------------- */

const items = [];
const ROOT_URL = "/audio/stock-overlays";

function addItem(meta) {
  items.push(meta);
}

/* -------------------------------------------------------------------------- */
/* 1. Solid colours                                                           */
/* -------------------------------------------------------------------------- */

const COLORS = [
  { id: "black", ar: "أسود", en: "Black", hex: "#000000", tagsAr: ["لون", "خلفية", "داكن"], tagsEn: ["solid", "background", "dark"] },
  { id: "white", ar: "أبيض", en: "White", hex: "#ffffff", tagsAr: ["لون", "خلفية", "فاتح"], tagsEn: ["solid", "background", "light"] },
  { id: "red", ar: "أحمر", en: "Red", hex: "#ef4444", tagsAr: ["لون", "أحمر", "تحذير"], tagsEn: ["solid", "red", "alert"] },
  { id: "green", ar: "أخضر", en: "Green", hex: "#22c55e", tagsAr: ["لون", "أخضر", "طبيعة"], tagsEn: ["solid", "green", "nature"] },
  { id: "blue", ar: "أزرق", en: "Blue", hex: "#3b82f6", tagsAr: ["لون", "أزرق", "سماء"], tagsEn: ["solid", "blue", "sky"] },
  { id: "yellow", ar: "أصفر", en: "Yellow", hex: "#facc15", tagsAr: ["لون", "أصفر", "ساطع"], tagsEn: ["solid", "yellow", "bright"] },
  { id: "orange", ar: "برتقالي", en: "Orange", hex: "#f97316", tagsAr: ["لون", "برتقالي", "غروب"], tagsEn: ["solid", "orange", "sunset"] },
  { id: "purple", ar: "بنفسجي", en: "Purple", hex: "#8b5cf6", tagsAr: ["لون", "بنفسجي", "ملكي"], tagsEn: ["solid", "purple", "royal"] },
  { id: "pink", ar: "وردي", en: "Pink", hex: "#ec4899", tagsAr: ["لون", "وردي", "جميل"], tagsEn: ["solid", "pink", "cute"] },
  { id: "teal", ar: "فيروزي", en: "Teal", hex: "#14b8a6", tagsAr: ["لون", "فيروزي", "بحر"], tagsEn: ["solid", "teal", "ocean"] },
  { id: "gray", ar: "رمادي", en: "Gray", hex: "#6b7280", tagsAr: ["لون", "رمادي", "محايد"], tagsEn: ["solid", "gray", "neutral"] },
  { id: "navy", ar: "كحلي", en: "Navy", hex: "#0f172a", tagsAr: ["لون", "كحلي", "ليلي"], tagsEn: ["solid", "navy", "night"] },
];

for (const c of COLORS) {
  const rel = `colors/${c.id}.png`;
  await renderPng(
    svg(512, 512, `<rect width="512" height="512" fill="${c.hex}"/>`),
    512,
    512,
    path.join(OUT_DIR, rel)
  );
  addItem({
    id: `color-${c.id}`,
    category: "colors",
    type: "image",
    nameAr: `لون ${c.ar}`,
    nameEn: `${c.en} Solid`,
    src: `${ROOT_URL}/${rel}`,
    width: 512,
    height: 512,
    tagsAr: c.tagsAr,
    tagsEn: c.tagsEn,
  });
}

/* -------------------------------------------------------------------------- */
/* 2. Backgrounds                                                             */
/* -------------------------------------------------------------------------- */

const BG_W = 720;
const BG_H = 1280;

const backgrounds = [
  {
    id: "sunset-gradient",
    ar: "تدرج الغروب",
    en: "Sunset Gradient",
    tagsAr: ["تدرج", "غروب", "دافئ"],
    tagsEn: ["gradient", "sunset", "warm"],
    svg: () =>
      svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="url(#g)"/>
         <circle cx="520" cy="380" r="150" fill="#fff7ed" opacity="0.35"/>
         <path d="M0 940 Q180 860 360 940 T720 940 V1280 H0Z" fill="#7c2d12" opacity="0.55"/>
         <path d="M0 1040 Q200 980 420 1050 T720 1010 V1280 H0Z" fill="#431407" opacity="0.75"/>`,
        `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f97316"/><stop offset="0.45" stop-color="#db2777"/><stop offset="1" stop-color="#4c1d95"/></linearGradient>`
      ),
  },
  {
    id: "ocean-gradient",
    ar: "تدرج المحيط",
    en: "Ocean Gradient",
    tagsAr: ["تدرج", "بحر", "أزرق"],
    tagsEn: ["gradient", "ocean", "blue"],
    svg: () =>
      svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="url(#g)"/>
         <circle cx="150" cy="220" r="110" fill="#e0f2fe" opacity="0.25"/>
         <path d="M0 980 Q180 920 360 980 T720 960 V1280 H0Z" fill="#0c4a6e" opacity="0.55"/>
         <path d="M0 1100 Q240 1030 480 1110 T720 1080 V1280 H0Z" fill="#082f49" opacity="0.8"/>`,
        `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset="0.5" stop-color="#2563eb"/><stop offset="1" stop-color="#0f172a"/></linearGradient>`
      ),
  },
  {
    id: "aurora-gradient",
    ar: "تدرج الشفق",
    en: "Aurora Gradient",
    tagsAr: ["تدرج", "شفق", "ليلي"],
    tagsEn: ["gradient", "aurora", "night"],
    svg: () =>
      svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="url(#g)"/>
         <path d="M0 460 C220 260 360 560 720 300 V560 C420 720 260 460 0 640Z" fill="#34d399" opacity="0.28"/>
         <path d="M0 620 C260 480 420 720 720 520 V700 C440 840 220 700 0 780Z" fill="#22d3ee" opacity="0.22"/>
         <g fill="#fff" opacity="0.8"><circle cx="120" cy="120" r="2"/><circle cx="300" cy="80" r="1.5"/><circle cx="520" cy="160" r="2"/><circle cx="640" cy="90" r="1.5"/><circle cx="410" cy="220" r="1.5"/><circle cx="90" cy="300" r="1.5"/></g>`,
        `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#020617"/><stop offset="0.55" stop-color="#1e1b4b"/><stop offset="1" stop-color="#0f766e"/></linearGradient>`
      ),
  },
  {
    id: "violet-glow",
    ar: "وهج بنفسجي",
    en: "Violet Glow",
    tagsAr: ["تدرج", "بنفسجي", "نيون"],
    tagsEn: ["gradient", "violet", "neon"],
    svg: () =>
      svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="url(#g)"/>
         <circle cx="360" cy="520" r="280" fill="url(#r)" opacity="0.55"/>
         <circle cx="360" cy="520" r="150" fill="none" stroke="#e9d5ff" stroke-width="3" opacity="0.4"/>`,
        `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4c1d95"/><stop offset="1" stop-color="#1e1b4b"/></linearGradient>
         <radialGradient id="r"><stop offset="0" stop-color="#f0abfc"/><stop offset="1" stop-color="#a855f7" stop-opacity="0"/></radialGradient>`
      ),
  },
  {
    id: "gold-luxury",
    ar: "ذهبي فاخر",
    en: "Gold Luxury",
    tagsAr: ["تدرج", "ذهبي", "فخم"],
    tagsEn: ["gradient", "gold", "luxury"],
    svg: () =>
      svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="#0c0a09"/>
         <circle cx="360" cy="520" r="360" fill="url(#r)" opacity="0.7"/>
         <g stroke="#facc15" stroke-width="2" fill="none" opacity="0.55"><circle cx="360" cy="520" r="250"/><circle cx="360" cy="520" r="300"/></g>
         <g fill="#fde68a" opacity="0.8"><circle cx="140" cy="280" r="5"/><circle cx="560" cy="360" r="4"/><circle cx="220" cy="760" r="4"/><circle cx="520" cy="820" r="6"/><circle cx="620" cy="180" r="3"/></g>`,
        `<radialGradient id="r"><stop offset="0" stop-color="#fde68a"/><stop offset="0.5" stop-color="#d97706" stop-opacity="0.5"/><stop offset="1" stop-color="#0c0a09" stop-opacity="0"/></radialGradient>`
      ),
  },
  {
    id: "dark-grid",
    ar: "شبكة داكنة",
    en: "Dark Grid",
    tagsAr: ["شبكة", "تقني", "داكن"],
    tagsEn: ["grid", "tech", "dark"],
    svg: () => {
      let lines = "";
      for (let x = 0; x <= BG_W; x += 48) lines += `<line x1="${x}" y1="0" x2="${x}" y2="${BG_H}" stroke="#22d3ee" stroke-width="1" opacity="0.2"/>`;
      for (let y = 0; y <= BG_H; y += 48) lines += `<line x1="0" y1="${y}" x2="${BG_W}" y2="${y}" stroke="#22d3ee" stroke-width="1" opacity="0.2"/>`;
      return svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="#020617"/>${lines}
         <rect x="60" y="420" width="600" height="360" rx="36" fill="none" stroke="#22d3ee" stroke-width="4" opacity="0.65"/>`,
        `<linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0ea5e9" stop-opacity="0.25"/><stop offset="1" stop-color="#0ea5e9" stop-opacity="0"/></linearGradient>`
      );
    },
  },
  {
    id: "neon-lines",
    ar: "خطوط نيون",
    en: "Neon Lines",
    tagsAr: ["نيون", "خطوط", "عصري"],
    tagsEn: ["neon", "lines", "modern"],
    svg: () => {
      let lines = "";
      const cols = ["#f472b6", "#22d3ee", "#a78bfa", "#34d399"];
      for (let i = 0; i < 14; i++) {
        lines += `<rect x="${40 + i * 48}" y="${180 + (i % 4) * 60}" width="18" height="${520 + (i % 3) * 240}" rx="9" fill="${cols[i % cols.length]}" opacity="${0.35 + (i % 3) * 0.15}"/>`;
      }
      return svg(BG_W, BG_H, `<rect width="${BG_W}" height="${BG_H}" fill="#0b1020"/>${lines}`);
    },
  },
  {
    id: "pastel-wave",
    ar: "موجة باستيل",
    en: "Pastel Wave",
    tagsAr: ["باستيل", "موج", "ناعم"],
    tagsEn: ["pastel", "wave", "soft"],
    svg: () =>
      svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="url(#g)"/>
         <path d="M0 760 C160 640 260 880 420 760 S640 640 720 740 V1280 H0Z" fill="#fbcfe8" opacity="0.7"/>
         <path d="M0 900 C180 800 300 1020 480 900 S660 820 720 900 V1280 H0Z" fill="#c4b5fd" opacity="0.6"/>
         <path d="M0 1060 C200 960 360 1180 560 1060 S700 1000 720 1040 V1280 H0Z" fill="#93c5fd" opacity="0.65"/>`,
        `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fef3c7"/><stop offset="1" stop-color="#fce7f3"/></linearGradient>`
      ),
  },
  {
    id: "confetti-party",
    ar: "كونفيتي احتفالي",
    en: "Confetti Party",
    tagsAr: ["احتفال", "كونفيتي", "ملون"],
    tagsEn: ["party", "confetti", "colorful"],
    svg: () => {
      const cols = ["#f43f5e", "#facc15", "#22d3ee", "#a78bfa", "#34d399", "#fb923c"];
      let dots = "";
      for (let i = 0; i < 70; i++) {
        const x = (i * 97) % BG_W;
        const y = (i * 193) % BG_H;
        const w = 10 + (i % 5) * 4;
        const h = 6 + (i % 4) * 4;
        const rot = (i * 37) % 180;
        dots += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="${cols[i % cols.length]}" transform="rotate(${rot} ${x} ${y})" opacity="0.85"/>`;
      }
      return svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="#111827"/>${dots}`,
        `<radialGradient id="v" cx="0.5" cy="0.5" r="0.7"><stop offset="0" stop-color="#1f2937"/><stop offset="1" stop-color="#030712"/></radialGradient>`
      );
    },
  },
  {
    id: "bokeh-bokeh",
    ar: "أضواء ضبابية",
    en: "Warm Bokeh",
    tagsAr: ["بوكيه", "أضواء", "ضبابي"],
    tagsEn: ["bokeh", "lights", "blur"],
    svg: () => {
      const cols = ["#fbbf24", "#fb7185", "#f472b6", "#fde68a", "#fdba74"];
      let circles = "";
      for (let i = 0; i < 34; i++) {
        const x = (i * 211) % BG_W;
        const y = (i * 149) % BG_H;
        const r = 24 + (i % 6) * 22;
        circles += `<circle cx="${x}" cy="${y}" r="${r}" fill="${cols[i % cols.length]}" opacity="${0.1 + (i % 4) * 0.06}"/>`;
      }
      return svg(BG_W, BG_H, `<rect width="${BG_W}" height="${BG_H}" fill="#1c1012"/>${circles}`);
    },
  },
];

for (const bg of backgrounds) {
  const rel = `backgrounds/${bg.id}.png`;
  await renderPng(bg.svg(), BG_W, BG_H, path.join(OUT_DIR, rel));
  addItem({
    id: `bg-${bg.id}`,
    category: "backgrounds",
    type: "image",
    nameAr: bg.ar,
    nameEn: bg.en,
    src: `${ROOT_URL}/${rel}`,
    width: BG_W,
    height: BG_H,
    tagsAr: bg.tagsAr,
    tagsEn: bg.tagsEn,
  });
}

/* -------------------------------------------------------------------------- */
/* 3. Nature scenes (images + animated loops)                                 */
/* -------------------------------------------------------------------------- */

function stars(count, w, h, seed = 7) {
  let out = "";
  let s = seed;
  for (let i = 0; i < count; i++) {
    s = (s * 9301 + 49297) % 233280;
    const x = Math.round((s / 233280) * w);
    s = (s * 9301 + 49297) % 233280;
    const y = Math.round((s / 233280) * h * 0.62);
    const r = 1 + (i % 3) * 0.7;
    out += `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" opacity="${0.45 + (i % 4) * 0.13}"/>`;
  }
  return out;
}

const natureImages = [
  {
    id: "mountains-dawn",
    ar: "جبال الفجر",
    en: "Dawn Mountains",
    tagsAr: ["جبال", "فجر", "طبيعة"],
    tagsEn: ["mountains", "dawn", "nature"],
    svg: () =>
      svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="url(#s)"/>
         <circle cx="500" cy="430" r="95" fill="#fff7ed" opacity="0.9"/>
         <path d="M0 800 L180 520 L320 720 L470 470 L620 760 L720 620 V1280 H0Z" fill="#7c2d12" opacity="0.75"/>
         <path d="M0 940 L220 680 L380 900 L540 720 L720 960 V1280 H0Z" fill="#431407"/>
         <path d="M470 470 L520 545 L430 545Z" fill="#fff" opacity="0.85"/>
         <path d="M180 520 L232 600 L138 600Z" fill="#fff" opacity="0.7"/>`,
        `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f97316"/><stop offset="0.45" stop-color="#fda4af"/><stop offset="0.8" stop-color="#c4b5fd"/></linearGradient>`
      ),
  },
  {
    id: "forest-mist",
    ar: "غابة ضبابية",
    en: "Misty Forest",
    tagsAr: ["غابة", "أشجار", "ضباب"],
    tagsEn: ["forest", "trees", "mist"],
    svg: () => {
      let trees = "";
      const positions = [90, 210, 340, 470, 610, 690];
      positions.forEach((x, i) => {
        const base = 900 + (i % 3) * 40;
        trees += `<polygon points="${x},${430 + (i % 2) * 80} ${x - 85},${base} ${x + 85},${base}" fill="${i % 2 ? "#052e16" : "#14532d"}" opacity="0.88"/>`;
        trees += `<polygon points="${x},${330 + (i % 2) * 70} ${x - 65},${base - 180} ${x + 65},${base - 180}" fill="#166534" opacity="0.8"/>`;
      });
      return svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="url(#s)"/>
         ${trees}
         <rect y="640" width="${BG_W}" height="150" fill="#ecfdf5" opacity="0.22"/>
         <rect y="930" width="${BG_W}" height="350" fill="#052e16"/>`,
        `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#99f6e4"/><stop offset="0.55" stop-color="#5eead4"/><stop offset="1" stop-color="#134e4a"/></linearGradient>`
      );
    },
  },
  {
    id: "desert-dunes",
    ar: "كثبان الصحراء",
    en: "Desert Dunes",
    tagsAr: ["صحراء", "رمال", "غروب"],
    tagsEn: ["desert", "dunes", "sunset"],
    svg: () =>
      svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="url(#s)"/>
         <circle cx="520" cy="410" r="120" fill="#fef3c7" opacity="0.85"/>
         <path d="M0 820 Q180 720 360 820 T720 780 V1280 H0Z" fill="#d97706"/>
         <path d="M0 940 Q220 820 440 960 T720 900 V1280 H0Z" fill="#b45309"/>
         <path d="M0 1080 Q260 960 480 1120 T720 1060 V1280 H0Z" fill="#78350f"/>`,
        `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fef3c7"/><stop offset="0.5" stop-color="#fdba74"/><stop offset="1" stop-color="#f97316"/></linearGradient>`
      ),
  },
  {
    id: "snowy-peaks",
    ar: "قمم ثلجية",
    en: "Snowy Peaks",
    tagsAr: ["ثلج", "جبال", "شتاء"],
    tagsEn: ["snow", "peaks", "winter"],
    svg: () => {
      let flakes = "";
      for (let i = 0; i < 45; i++) {
        flakes += `<circle cx="${(i * 131) % BG_W}" cy="${(i * 179) % BG_H}" r="${1.5 + (i % 3)}" fill="#fff" opacity="0.75"/>`;
      }
      return svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="url(#s)"/>
         <circle cx="160" cy="230" r="70" fill="#f8fafc" opacity="0.75"/>
         <path d="M0 840 L200 500 L380 800 L540 460 L720 760 V1280 H0Z" fill="#64748b"/>
         <path d="M0 1000 L180 720 L360 980 L560 680 L720 980 V1280 H0Z" fill="#e2e8f0"/>
         <path d="M540 460 L605 560 L475 560Z" fill="#f8fafc"/>
         <path d="M200 500 L262 600 L138 600Z" fill="#f8fafc"/>
         ${flakes}`,
        `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#bae6fd"/><stop offset="0.6" stop-color="#7dd3fc"/><stop offset="1" stop-color="#e0f2fe"/></linearGradient>`
      );
    },
  },
  {
    id: "sunset-beach",
    ar: "شاطئ الغروب",
    en: "Sunset Beach",
    tagsAr: ["شاطئ", "بحر", "غروب"],
    tagsEn: ["beach", "ocean", "sunset"],
    svg: () =>
      svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="url(#s)"/>
         <circle cx="360" cy="520" r="110" fill="#fff1c2" opacity="0.95"/>
         <rect y="700" width="${BG_W}" height="580" fill="#0e7490"/>
         <path d="M280 720 H440 L400 1080 H320Z" fill="#fde68a" opacity="0.35"/>
         <path d="M0 880 Q180 840 360 880 T720 870 V900 H0Z" fill="#67e8f9" opacity="0.3"/>
         <path d="M0 1010 Q180 970 360 1010 T720 1000 V1030 H0Z" fill="#a5f3fc" opacity="0.25"/>
         <path d="M90 1280 C80 1060 120 880 190 760" stroke="#3f2d1d" stroke-width="18" fill="none"/>
         <g fill="#166534"><ellipse cx="120" cy="740" rx="90" ry="26" transform="rotate(-28 120 740)"/><ellipse cx="240" cy="760" rx="90" ry="24" transform="rotate(28 240 760)"/><ellipse cx="190" cy="690" rx="80" ry="22"/></g>`,
        `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4c1d95"/><stop offset="0.45" stop-color="#f97316"/><stop offset="0.62" stop-color="#fde68a"/></linearGradient>`
      ),
  },
  {
    id: "tropical-palms",
    ar: "نخيل استوائي",
    en: "Tropical Palms",
    tagsAr: ["نخيل", "استوائي", "جزيرة"],
    tagsEn: ["palms", "tropical", "island"],
    svg: () =>
      svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="url(#s)"/>
         <circle cx="560" cy="240" r="90" fill="#fef9c3" opacity="0.9"/>
         <rect y="900" width="${BG_W}" height="380" fill="#0891b2"/>
         <path d="M0 900 Q160 820 360 900 T720 880 V960 H0Z" fill="#fde68a"/>
         <path d="M160 1280 C150 1040 170 880 230 700" stroke="#5b3a1e" stroke-width="20" fill="none"/>
         <g fill="#15803d"><ellipse cx="140" cy="680" rx="110" ry="30" transform="rotate(-30 140 680)"/><ellipse cx="310" cy="700" rx="110" ry="28" transform="rotate(26 310 700)"/><ellipse cx="225" cy="620" rx="95" ry="28"/></g>
         <path d="M560 1280 C550 1120 560 1000 590 900" stroke="#5b3a1e" stroke-width="14" fill="none"/>
         <g fill="#166534"><ellipse cx="520" cy="880" rx="80" ry="22" transform="rotate(-28 520 880)"/><ellipse cx="660" cy="890" rx="80" ry="22" transform="rotate(28 660 890)"/></g>`,
        `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset="0.55" stop-color="#a5f3fc"/><stop offset="0.8" stop-color="#fef3c7"/></linearGradient>`
      ),
  },
  {
    id: "aurora-sky",
    ar: "سماء الشفق",
    en: "Aurora Sky",
    tagsAr: ["شفق", "ليل", "نجوم"],
    tagsEn: ["aurora", "night", "stars"],
    svg: () =>
      svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="url(#s)"/>
         ${stars(70, BG_W, BG_H, 11)}
         <path d="M0 520 C180 340 320 640 720 360 V620 C420 800 220 580 0 720Z" fill="#34d399" opacity="0.34"/>
         <path d="M0 700 C240 560 420 800 720 600 V760 C420 900 200 760 0 840Z" fill="#22d3ee" opacity="0.26"/>
         <path d="M0 1020 L140 820 L280 1010 L430 760 L580 1020 L720 860 V1280 H0Z" fill="#020617"/>`,
        `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#020617"/><stop offset="0.5" stop-color="#1e1b4b"/><stop offset="0.8" stop-color="#0f766e"/><stop offset="1" stop-color="#020617"/></linearGradient>`
      ),
  },
  {
    id: "rainy-clouds",
    ar: "غيوم ممطرة",
    en: "Rainy Clouds",
    tagsAr: ["مطر", "غيوم", "شتاء"],
    tagsEn: ["rain", "clouds", "weather"],
    svg: () => {
      let rain = "";
      for (let i = 0; i < 80; i++) {
        const x = (i * 73) % BG_W;
        const y = 430 + ((i * 127) % 700);
        rain += `<line x1="${x}" y1="${y}" x2="${x - 12}" y2="${y + 34}" stroke="#bae6fd" stroke-width="2" opacity="0.4"/>`;
      }
      return svg(
        BG_W,
        BG_H,
        `<rect width="${BG_W}" height="${BG_H}" fill="url(#s)"/>
         <g fill="#334155"><ellipse cx="200" cy="330" rx="180" ry="70"/><ellipse cx="420" cy="290" rx="190" ry="80"/><ellipse cx="580" cy="360" rx="150" ry="60"/></g>
         <g fill="#475569"><ellipse cx="320" cy="410" rx="220" ry="70"/></g>
         ${rain}
         <path d="M0 1100 L160 960 L320 1100 L500 920 L720 1120 V1280 H0Z" fill="#1e293b"/>`,
        `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#64748b"/><stop offset="0.6" stop-color="#94a3b8"/><stop offset="1" stop-color="#334155"/></linearGradient>`
      );
    },
  },
];

for (const n of natureImages) {
  const rel = `nature/${n.id}.png`;
  await renderPng(n.svg(), BG_W, BG_H, path.join(OUT_DIR, rel));
  addItem({
    id: `nature-${n.id}`,
    category: "nature",
    type: "image",
    nameAr: n.ar,
    nameEn: n.en,
    src: `${ROOT_URL}/${rel}`,
    width: BG_W,
    height: BG_H,
    tagsAr: n.tagsAr,
    tagsEn: n.tagsEn,
  });
}

// Animated nature loop 1: ocean waves
{
  const frames = [];
  const totalFrames = 24;
  const fps = 12;
  for (let f = 0; f < totalFrames; f++) {
    const p = (f / totalFrames) * Math.PI * 2;
    const wave1 = 760 + Math.sin(p) * 26;
    const wave2 = 880 + Math.sin(p + 1.2) * 34;
    const wave3 = 1010 + Math.sin(p + 2.4) * 40;
    frames.push(
      svg(
        360,
        640,
        `<rect width="360" height="640" fill="url(#s)"/>
         <circle cx="250" cy="210" r="62" fill="#fff7ed" opacity="0.92"/>
         <path d="M0 ${wave1} Q90 ${wave1 - 40} 180 ${wave1} T360 ${wave1 - 10} V640 H0Z" fill="#0e7490"/>
         <path d="M0 ${wave2} Q90 ${wave2 - 46} 180 ${wave2} T360 ${wave2 - 14} V640 H0Z" fill="#0891b2" opacity="0.95"/>
         <path d="M0 ${wave3} Q90 ${wave3 - 40} 180 ${wave3} T360 ${wave3 - 18} V640 H0Z" fill="#22d3ee" opacity="0.8"/>
         <path d="M120 ${wave1 + 10} H250" stroke="#fde68a" stroke-width="4" opacity="0.5"/>`,
        `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4c1d95"/><stop offset="0.42" stop-color="#f97316"/><stop offset="0.6" stop-color="#fde68a"/></linearGradient>`
      )
    );
  }
  const rel = "nature/ocean-waves-loop.mp4";
  await encodeFramesToMp4(frames, 360, 640, fps, path.join(OUT_DIR, rel), 30);
  addItem({
    id: "nature-ocean-waves-loop",
    category: "nature",
    type: "video",
    nameAr: "أمواج المحيط (فيديو)",
    nameEn: "Ocean Waves Loop",
    src: `${ROOT_URL}/${rel}`,
    width: 360,
    height: 640,
    duration: totalFrames / fps,
    tagsAr: ["بحر", "أمواج", "فيديو", "خلفية متحركة"],
    tagsEn: ["ocean", "waves", "video", "animated background"],
  });
}

// Animated nature loop 2: starry night with a shooting star
{
  const frames = [];
  const totalFrames = 24;
  const fps = 12;
  for (let f = 0; f < totalFrames; f++) {
    const p = f / totalFrames;
    const sx = 40 + p * 260;
    const sy = 120 + p * 110;
    const opacity = Math.sin(p * Math.PI);
    frames.push(
      svg(
        360,
        640,
        `<rect width="360" height="640" fill="url(#s)"/>
         ${stars(46, 360, 640, 23)}
         <circle cx="${sx}" cy="${sy}" r="4" fill="#fff" opacity="${opacity}"/>
         <path d="M${sx} ${sy} L${sx - 60} ${sy - 26}" stroke="#fff" stroke-width="3" opacity="${opacity * 0.7}"/>
         <path d="M0 540 L90 430 L180 540 L260 400 L360 550 V640 H0Z" fill="#020617"/>`,
        `<linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#020617"/><stop offset="0.55" stop-color="#1e1b4b"/><stop offset="1" stop-color="#0f766e"/></linearGradient>`
      )
    );
  }
  const rel = "nature/starry-night-loop.mp4";
  await encodeFramesToMp4(frames, 360, 640, fps, path.join(OUT_DIR, rel), 30);
  addItem({
    id: "nature-starry-night-loop",
    category: "nature",
    type: "video",
    nameAr: "ليل نجوم (فيديو)",
    nameEn: "Starry Night Loop",
    src: `${ROOT_URL}/${rel}`,
    width: 360,
    height: 640,
    duration: totalFrames / fps,
    tagsAr: ["ليل", "نجوم", "فيديو", "خلفية متحركة"],
    tagsEn: ["night", "stars", "video", "animated background"],
  });
}

/* -------------------------------------------------------------------------- */
/* 4. Short vertical ad videos                                                */
/* -------------------------------------------------------------------------- */

const AD_W = 360;
const AD_H = 640;
const AD_FPS = 12;
const AD_FRAMES = 30;

function adText(text, x, y, size, color, opacity = 1, extra = "") {
  return `<text x="${x}" y="${y}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="900" font-size="${size}" fill="${color}" opacity="${opacity}" ${extra}>${text}</text>`;
}

const adVideos = [
  {
    id: "neon-sale",
    ar: "إعلان تخفيضات نيون",
    en: "Neon Sale Promo",
    tagsAr: ["إعلان", "تخفيض", "نيون", "فيديو"],
    tagsEn: ["ad", "sale", "neon", "video"],
    frame: (f) => {
      const p = f / AD_FRAMES;
      const pulse = 1 + Math.sin(p * Math.PI * 4) * 0.04;
      const slide = Math.round(160 - Math.min(1, p * 3) * 160);
      return svg(
        AD_W,
        AD_H,
        `<rect width="${AD_W}" height="${AD_H}" fill="url(#g)"/>
         <circle cx="180" cy="300" r="${120 * pulse}" fill="none" stroke="#f472b6" stroke-width="8" opacity="0.7"/>
         <circle cx="180" cy="300" r="${160 * pulse}" fill="none" stroke="#22d3ee" stroke-width="3" opacity="0.5"/>
         ${adText("SALE", 180 + slide, 290, 76, "#fdf2f8")}
         ${adText("50% OFF", 180 - slide, 380, 44, "#22d3ee")}
         ${adText("SHOP NOW", 180, 520, 26, "#fbcfe8", p > 0.25 ? 1 : 0.45)}`,
        `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1e1b4b"/><stop offset="0.55" stop-color="#7e22ce"/><stop offset="1" stop-color="#0f172a"/></linearGradient>`
      );
    },
  },
  {
    id: "flash-promo",
    ar: "إعلان عرض سريع",
    en: "Flash Promo",
    tagsAr: ["إعلان", "عرض", "برتقالي", "فيديو"],
    tagsEn: ["ad", "promo", "orange", "video"],
    frame: (f) => {
      const p = f / AD_FRAMES;
      const shift = (f * 18) % 120;
      const stripes = Array.from({ length: 10 }, (_, i) =>
        `<rect x="${-120 + i * 120 + shift}" y="-120" width="52" height="900" fill="#fff7ed" opacity="0.12" transform="rotate(18 180 320)"/>`
      ).join("");
      return svg(
        AD_W,
        AD_H,
        `<rect width="${AD_W}" height="${AD_H}" fill="url(#g)"/>${stripes}
         <circle cx="180" cy="220" r="${60 + Math.sin(p * Math.PI * 2) * 6}" fill="#fef08a"/>
         ${adText("NEW", 180, 305, 82, "#fff7ed")}
         ${adText("COLLECTION", 180, 355, 30, "#fff7ed")}
         ${adText("ORDER TODAY", 180, 520, 24, "#ffedd5", p > 0.2 ? 1 : 0.5)}`,
        `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b91c1c"/><stop offset="0.55" stop-color="#f97316"/><stop offset="1" stop-color="#7c2d12"/></linearGradient>`
      );
    },
  },
  {
    id: "minimal-reveal",
    ar: "إعلان بسيط أنيق",
    en: "Minimal Reveal",
    tagsAr: ["إعلان", "بسيط", "أنيق", "فيديو"],
    tagsEn: ["ad", "minimal", "elegant", "video"],
    frame: (f) => {
      const p = f / AD_FRAMES;
      const reveal = Math.min(1, p * 2.2);
      const lineW = Math.round(reveal * 220);
      const txtY = Math.round(360 + (1 - Math.min(1, p * 2.4)) * 24);
      return svg(
        AD_W,
        AD_H,
        `<rect width="${AD_W}" height="${AD_H}" fill="#faf7f2"/>
         <rect x="${180 - lineW / 2}" y="288" width="${lineW}" height="4" fill="#111827"/>
         ${adText("VIERON", 180, txtY, 58, "#111827", reveal)}
         ${adText("CREATE YOUR STORY", 180, txtY + 44, 20, "#6b7280", Math.max(0, p * 2.6 - 0.6))}
         <circle cx="180" cy="520" r="34" fill="none" stroke="#111827" stroke-width="3" opacity="${p > 0.45 ? 1 : 0.2}"/>
         <path d="M172 506 L194 520 L172 534Z" fill="#111827" opacity="${p > 0.5 ? 1 : 0.2}"/>`
      );
    },
  },
  {
    id: "tech-launch",
    ar: "إعلان إطلاق تقني",
    en: "Tech Launch",
    tagsAr: ["إعلان", "تقنية", "إطلاق", "فيديو"],
    tagsEn: ["ad", "tech", "launch", "video"],
    frame: (f) => {
      const p = f / AD_FRAMES;
      const ring = 80 + p * 90;
      const ringOpacity = 1 - Math.min(1, p * 1.4);
      let grid = "";
      for (let x = 0; x <= AD_W; x += 40) grid += `<line x1="${x}" y1="0" x2="${x}" y2="${AD_H}" stroke="#22d3ee" stroke-width="1" opacity="0.16"/>`;
      for (let y = 0; y <= AD_H; y += 40) grid += `<line x1="0" y1="${y}" x2="${AD_W}" y2="${y}" stroke="#22d3ee" stroke-width="1" opacity="0.16"/>`;
      return svg(
        AD_W,
        AD_H,
        `<rect width="${AD_W}" height="${AD_H}" fill="#020617"/>${grid}
         <circle cx="180" cy="300" r="${ring}" fill="none" stroke="#22d3ee" stroke-width="5" opacity="${ringOpacity}"/>
         <circle cx="180" cy="300" r="54" fill="#0ea5e9" opacity="0.85"/>
         ${adText("LAUNCH", 180, 400, 60, "#e0f2fe")}
         ${adText("NEXT GEN · 2027", 180, 446, 22, "#22d3ee", 0.9)}`,
        `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0f172a"/><stop offset="1" stop-color="#082f49"/></linearGradient>`
      );
    },
  },
];

for (const ad of adVideos) {
  const frames = [];
  for (let f = 0; f < AD_FRAMES; f++) frames.push(ad.frame(f));
  const rel = `ads/${ad.id}.mp4`;
  await encodeFramesToMp4(frames, AD_W, AD_H, AD_FPS, path.join(OUT_DIR, rel), 29);
  addItem({
    id: `ad-${ad.id}`,
    category: "ads",
    type: "video",
    nameAr: ad.ar,
    nameEn: ad.en,
    src: `${ROOT_URL}/${rel}`,
    width: AD_W,
    height: AD_H,
    duration: AD_FRAMES / AD_FPS,
    tagsAr: ad.tagsAr,
    tagsEn: ad.tagsEn,
  });
}

/* -------------------------------------------------------------------------- */
/* 5. Shape stickers (transparent PNGs)                                       */
/* -------------------------------------------------------------------------- */

const shapeSize = 512;
const shapes = [
  {
    id: "circle-badge",
    ar: "شارة دائرية حمراء",
    en: "Red Circle Badge",
    tagsAr: ["شكل", "دائرة", "شارة"],
    tagsEn: ["shape", "circle", "badge"],
    svg: () =>
      svg(
        shapeSize,
        shapeSize,
        `<circle cx="256" cy="256" r="220" fill="url(#g)"/>
         <circle cx="256" cy="256" r="190" fill="none" stroke="#fff" stroke-width="14" opacity="0.85"/>`,
        `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f87171"/><stop offset="1" stop-color="#dc2626"/></linearGradient>`
      ),
  },
  {
    id: "gold-star",
    ar: "نجمة ذهبية",
    en: "Gold Star",
    tagsAr: ["شكل", "نجمة", "ذهبي"],
    tagsEn: ["shape", "star", "gold"],
    svg: () => {
      const pts = [];
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? 220 : 95;
        const a = (Math.PI / 5) * i - Math.PI / 2;
        pts.push(`${256 + Math.cos(a) * r},${256 + Math.sin(a) * r}`);
      }
      return svg(
        shapeSize,
        shapeSize,
        `<polygon points="${pts.join(" ")}" fill="url(#g)" stroke="#fef3c7" stroke-width="12" stroke-linejoin="round"/>`,
        `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fde68a"/><stop offset="1" stop-color="#f59e0b"/></linearGradient>`
      );
    },
  },
  {
    id: "speech-bubble",
    ar: "فقاعة حوار",
    en: "Speech Bubble",
    tagsAr: ["شكل", "حوار", "فقاعة"],
    tagsEn: ["shape", "speech", "bubble"],
    svg: () =>
      svg(
        shapeSize,
        shapeSize,
        `<rect x="56" y="96" width="400" height="250" rx="90" fill="#fff" stroke="#111827" stroke-width="16"/>
         <path d="M170 340 L140 456 L260 340Z" fill="#fff" stroke="#111827" stroke-width="16" stroke-linejoin="round"/>
         <rect x="72" y="112" width="368" height="218" rx="74" fill="#fff"/>`
      ),
  },
  {
    id: "arrow-badge",
    ar: "سهم مميز",
    en: "Arrow Badge",
    tagsAr: ["شكل", "سهم", "إشارة"],
    tagsEn: ["shape", "arrow", "pointer"],
    svg: () =>
      svg(
        shapeSize,
        shapeSize,
        `<path d="M64 256 L300 96 L300 192 L448 192 L448 320 L300 320 L300 416Z" fill="url(#g)" stroke="#fff" stroke-width="12" stroke-linejoin="round"/>`,
        `<linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#22d3ee"/><stop offset="1" stop-color="#2563eb"/></linearGradient>`
      ),
  },
  {
    id: "play-button",
    ar: "زر تشغيل",
    en: "Play Button",
    tagsAr: ["شكل", "تشغيل", "فيديو"],
    tagsEn: ["shape", "play", "video"],
    svg: () =>
      svg(
        shapeSize,
        shapeSize,
        `<circle cx="256" cy="256" r="220" fill="#111827" opacity="0.85"/>
         <circle cx="256" cy="256" r="220" fill="none" stroke="#fff" stroke-width="14"/>
         <path d="M210 160 L370 256 L210 352Z" fill="#fff" stroke="#fff" stroke-width="18" stroke-linejoin="round"/>`
      ),
  },
  {
    id: "subscribe-pill",
    ar: "زر اشتراك أحمر",
    en: "Subscribe Pill",
    tagsAr: ["شكل", "اشتراك", "يوتيوب"],
    tagsEn: ["shape", "subscribe", "pill"],
    svg: () =>
      svg(
        shapeSize,
        shapeSize,
        `<rect x="36" y="176" width="440" height="160" rx="80" fill="#dc2626"/>
         <path d="M150 222 L206 256 L150 290Z" fill="#fff"/>
         <text x="280" y="276" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="900" font-size="62" fill="#fff">SUBSCRIBE</text>`
      ),
  },
  {
    id: "price-tag",
    ar: "بطاقة سعر",
    en: "Price Tag",
    tagsAr: ["شكل", "سعر", "تخفيض"],
    tagsEn: ["shape", "price", "tag"],
    svg: () =>
      svg(
        shapeSize,
        shapeSize,
        `<path d="M84 196 H300 L436 256 L300 316 H84 A40 40 0 0 1 44 276 V236 A40 40 0 0 1 84 196Z" fill="#f59e0b"/>
         <circle cx="128" cy="256" r="22" fill="#fff"/>
         <text x="290" y="278" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="900" font-size="70" fill="#111827">$9</text>`
      ),
  },
  {
    id: "photo-frame",
    ar: "إطار صورة",
    en: "Photo Frame",
    tagsAr: ["شكل", "إطار", "صورة"],
    tagsEn: ["shape", "frame", "border"],
    svg: () =>
      svg(
        shapeSize,
        shapeSize,
        `<rect x="36" y="36" width="440" height="440" rx="28" fill="none" stroke="#fff" stroke-width="26"/>
         <rect x="70" y="70" width="372" height="372" rx="12" fill="none" stroke="#f472b6" stroke-width="8" opacity="0.9"/>`
      ),
  },
];

for (const s of shapes) {
  const rel = `shapes/${s.id}.png`;
  await renderPng(s.svg(), shapeSize, shapeSize, path.join(OUT_DIR, rel));
  addItem({
    id: `shape-${s.id}`,
    category: "shapes",
    type: "image",
    nameAr: s.ar,
    nameEn: s.en,
    src: `${ROOT_URL}/${rel}`,
    width: shapeSize,
    height: shapeSize,
    tagsAr: s.tagsAr,
    tagsEn: s.tagsEn,
  });
}

/* -------------------------------------------------------------------------- */
/* Manifest + generated TS module                                             */
/* -------------------------------------------------------------------------- */

const manifest = {
  version: 1,
  generatedAt: "2026-12-29",
  license: "Original Vireon generated artwork — free to use in any Vireon project.",
  categories: [
    { id: "colors", nameAr: "ألوان سادة", nameEn: "Solid Colors" },
    { id: "backgrounds", nameAr: "خلفيات", nameEn: "Backgrounds" },
    { id: "nature", nameAr: "مناظر طبيعية", nameEn: "Nature" },
    { id: "ads", nameAr: "فيديوهات إعلانية", nameEn: "Ad Videos" },
    { id: "shapes", nameAr: "أشكال وملصقات", nameEn: "Shapes & Stickers" },
  ],
  items,
};

ensureDir(OUT_DIR);
fs.writeFileSync(path.join(OUT_DIR, "manifest.json"), JSON.stringify(manifest, null, 2));

ensureDir(path.dirname(GENERATED_TS));
fs.writeFileSync(
  GENERATED_TS,
  `// AUTO-GENERATED by scripts/generate-stock-overlays.mjs — do not edit manually.\n` +
    `export const STOCK_OVERLAYS_MANIFEST = ${JSON.stringify(manifest, null, 2)} as const;\n`
);

console.log(
  `Generated ${items.length} stock overlay assets (${items.filter((i) => i.type === "video").length} videos) in ${path.relative(ROOT, OUT_DIR)}`
);
