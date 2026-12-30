#!/usr/bin/env node
/**
 * Local, original royalty-free music library generator (CC0).
 *
 * Synthesizes every "Vireon Originals" track procedurally in pure Node and
 * encodes it to MP3 with @breezystack/lamejs — no Python, no ffmpeg, no remote
 * service and no samples. It also renders one distinct SVG cover per bundled
 * track so the library no longer repeats a single album cover.
 *
 * Usage:
 *   node scripts/generate-music-library.mjs            # new tracks + covers
 *   node scripts/generate-music-library.mjs --covers   # covers only
 *   node scripts/generate-music-library.mjs cafe-strings tech-pulse
 *   node scripts/generate-music-library.mjs --force    # overwrite existing mp3s
 */
import { Mp3Encoder } from "@breezystack/lamejs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "public", "audio", "music");
const COVER_DIR = path.join(ROOT, "public", "audio", "covers");
const SR = 44100;

// ───────────────────────────── helpers ─────────────────────────────

function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
const cents = (f, c) => f * Math.pow(2, c / 1200);

function createBuffer(duration) {
  const n = Math.ceil(duration * SR);
  return { L: new Float32Array(n), R: new Float32Array(n), n, duration };
}

function panGains(pan) {
  const p = clamp(pan, -1, 1);
  const a = ((p + 1) / 2) * Math.PI * 0.5;
  return [Math.cos(a), Math.sin(a)];
}

function osc(wave, phase) {
  const p = ((phase / (Math.PI * 2)) % 1 + 1) % 1;
  switch (wave) {
    case "sine": return Math.sin(phase);
    case "triangle": return 4 * Math.abs(p - 0.5) - 1;
    case "square": return p < 0.5 ? 1 : -1;
    case "saw": return 2 * p - 1;
    default: return Math.sin(phase);
  }
}

/** Additive tone voice with ADSR-ish envelope, optional glide, vibrato, filter and drive. */
function tone(buf, start, dur, freq, opts = {}) {
  const {
    gain = 0.2, wave = "sine", attack = 0.01, decay = 0, sustain = 1, release = 0.08,
    pan = 0, vibrato = 0, vibratoRate = 5, glideTo = null, drive = 0, cutoff = 0,
    phase0 = 0,
  } = opts;
  if (!(dur > 0) || !(freq > 0)) return;
  const i0 = Math.max(0, Math.round(start * SR));
  const i1 = Math.min(buf.n, Math.round((start + dur) * SR));
  if (i1 <= i0) return;
  const [gl, gr] = panGains(pan);
  const attackS = Math.max(0.0008, attack);
  const releaseS = Math.max(0.001, release);
  const lpCoef = cutoff > 0 ? 1 - Math.exp((-2 * Math.PI * cutoff) / SR) : 1;
  let phase = phase0;
  let lp = 0;
  for (let i = i0; i < i1; i++) {
    const t = (i - i0) / SR;
    const remain = (i1 - i) / SR;
    let env = 1;
    if (t < attackS) env = t / attackS;
    if (t > attackS && decay > 0) env *= sustain + (1 - sustain) * Math.exp(-(t - attackS) / decay);
    if (remain < releaseS) env *= remain / releaseS;
    let f = glideTo ? freq * Math.pow(glideTo / freq, clamp(t / dur, 0, 1)) : freq;
    if (vibrato > 0) f *= 1 + vibrato * Math.sin(2 * Math.PI * vibratoRate * t);
    phase += (2 * Math.PI * f) / SR;
    if (phase > Math.PI * 2) phase -= Math.PI * 2;
    let s = osc(wave, phase);
    if (cutoff > 0) { lp += lpCoef * (s - lp); s = lp; }
    if (drive > 0) s = Math.tanh(s * drive) / Math.tanh(drive);
    const out = s * env * gain;
    buf.L[i] += out * gl;
    buf.R[i] += out * gr;
  }
}

/** Karplus-Strong plucked string — used for guitar and oud. */
function pluck(buf, start, dur, freq, opts = {}) {
  const { gain = 0.22, pan = 0, brightness = 0.5, decay = 0.997, drive = 0, rng = Math.random } = opts;
  const i0 = Math.max(0, Math.round(start * SR));
  const count = Math.min(buf.n - i0, Math.round(dur * SR));
  if (count <= 0) return;
  const [gl, gr] = panGains(pan);
  const N = Math.max(2, Math.round(SR / freq));
  const delay = new Float32Array(N);
  let prev = 0;
  for (let i = 0; i < N; i++) {
    const w = rng() * 2 - 1;
    prev += brightness * (w - prev);
    delay[i] = prev;
  }
  const rel = Math.min(0.05, dur * 0.2);
  let idx = 0;
  for (let i = 0; i < count; i++) {
    const nextIdx = idx + 1 === N ? 0 : idx + 1;
    const cur = delay[idx];
    const v = (cur + delay[nextIdx]) * 0.5 * decay;
    delay[idx] = v;
    idx = nextIdx;
    const t = i / SR;
    const remain = (count - i) / SR;
    let env = 1;
    if (t < 0.004) env = t / 0.004;
    if (remain < rel) env *= remain / rel;
    let s = cur * env;
    if (drive > 0) s = Math.tanh(s * drive) / Math.tanh(drive);
    buf.L[i0 + i] += s * gain * gl;
    buf.R[i0 + i] += s * gain * gr;
  }
}

function padChord(buf, start, dur, notes, opts = {}) {
  const {
    gain = 0.024, cutoff = 1300, wave = "saw", attack = 0.5, release = 0.7,
    detune = 7, spread = 0.65, octave = 0,
  } = opts;
  notes.forEach((m, ni) => {
    const f = midi(m + octave);
    const pan = (ni % 2 === 0 ? -1 : 1) * spread;
    tone(buf, start, dur, cents(f, -detune), { wave, gain, attack, release, cutoff, pan: pan - 0.12 });
    tone(buf, start, dur, cents(f, detune), { wave, gain, attack, release, cutoff, pan: pan + 0.12 });
  });
}

// ───────────────────────────── drums ─────────────────────────────

function kick(buf, start, opts = {}) {
  const { gain = 0.5, f0 = 135, f1 = 44, dur = 0.34, pan = 0 } = opts;
  const i0 = Math.max(0, Math.round(start * SR));
  const i1 = Math.min(buf.n, Math.round((start + dur) * SR));
  const [gl, gr] = panGains(pan);
  let phase = 0;
  for (let i = i0; i < i1; i++) {
    const t = (i - i0) / SR;
    const f = f1 + (f0 - f1) * Math.exp(-t * 30);
    phase += (2 * Math.PI * f) / SR;
    const env = Math.exp(-t * 10) * Math.min(1, t / 0.0015) * Math.min(1, (dur - t) / 0.04);
    const click = Math.exp(-t * 260) * 0.3 * Math.sin(phase * 3);
    const s = Math.tanh((Math.sin(phase) + click) * 1.35) * 0.85;
    buf.L[i] += s * env * gain * gl;
    buf.R[i] += s * env * gain * gr;
  }
}

function snare(buf, start, opts = {}) {
  const { gain = 0.26, dur = 0.2, pan = 0, rng = Math.random, brush = false, body = 190 } = opts;
  const i0 = Math.max(0, Math.round(start * SR));
  const i1 = Math.min(buf.n, Math.round((start + dur) * SR));
  const [gl, gr] = panGains(pan);
  const lpCoef = 1 - Math.exp((-2 * Math.PI * 6500) / SR);
  let lp = 0;
  let phase = 0;
  for (let i = i0; i < i1; i++) {
    const t = (i - i0) / SR;
    const w = rng() * 2 - 1;
    lp += lpCoef * (w - lp);
    const hp = w - lp;
    phase += (2 * Math.PI * body) / SR;
    const env = Math.exp(-t * (brush ? 16 : 22)) * Math.min(1, t / 0.002);
    let s = hp * (brush ? 0.55 : 0.85);
    if (!brush) s += Math.sin(phase) * 0.38 * Math.exp(-t * 42);
    buf.L[i] += s * env * gain * gl;
    buf.R[i] += s * env * gain * gr;
  }
}

function hat(buf, start, opts = {}) {
  const { gain = 0.11, dur = 0.05, open = false, pan = 0.22, rng = Math.random, cutoff = 7500 } = opts;
  const total = open ? Math.max(dur, 0.24) : dur;
  const i0 = Math.max(0, Math.round(start * SR));
  const i1 = Math.min(buf.n, Math.round((start + total) * SR));
  const [gl, gr] = panGains(pan);
  const lpCoef = 1 - Math.exp((-2 * Math.PI * cutoff) / SR);
  let lp = 0;
  for (let i = i0; i < i1; i++) {
    const t = (i - i0) / SR;
    const w = rng() * 2 - 1;
    lp += lpCoef * (w - lp);
    const hp = w - lp;
    const env = Math.exp(-t * (open ? 15 : 82)) * Math.min(1, t / 0.0006);
    buf.L[i] += hp * env * gain * gl;
    buf.R[i] += hp * env * gain * gr;
  }
}

function clap(buf, start, opts = {}) {
  const { gain = 0.24, pan = 0, rng = Math.random } = opts;
  const bursts = [0, 0.011, 0.022, 0.034];
  for (const offset of bursts) {
    const dur = 0.15;
    const i0 = Math.max(0, Math.round((start + offset) * SR));
    const i1 = Math.min(buf.n, Math.round((start + offset + dur) * SR));
    const [gl, gr] = panGains(pan);
    const coef = 1 - Math.exp((-2 * Math.PI * 3200) / SR);
    let lp = 0;
    for (let i = i0; i < i1; i++) {
      const t = (i - i0) / SR;
      const w = rng() * 2 - 1;
      lp += coef * (w - lp);
      const env = Math.exp(-t * 30) * Math.min(1, t / 0.001);
      const s = (w - lp * 0.5) * env * gain;
      buf.L[i] += s * gl;
      buf.R[i] += s * gr;
    }
  }
}

function crash(buf, start, opts = {}) {
  const { gain = 0.14, dur = 1.4, pan = -0.15, rng = Math.random } = opts;
  const i0 = Math.max(0, Math.round(start * SR));
  const i1 = Math.min(buf.n, Math.round((start + dur) * SR));
  const [gl, gr] = panGains(pan);
  const coef = 1 - Math.exp((-2 * Math.PI * 5200) / SR);
  let lp = 0;
  for (let i = i0; i < i1; i++) {
    const t = (i - i0) / SR;
    const w = rng() * 2 - 1;
    lp += coef * (w - lp);
    const hp = w - lp;
    const env = Math.exp(-t * 4.2) * Math.min(1, t / 0.004);
    buf.L[i] += hp * env * gain * gl;
    buf.R[i] += hp * env * gain * gr;
  }
}

function tom(buf, start, freq = 110, opts = {}) {
  const { gain = 0.34, dur = 0.26, pan = 0 } = opts;
  const i0 = Math.max(0, Math.round(start * SR));
  const i1 = Math.min(buf.n, Math.round((start + dur) * SR));
  const [gl, gr] = panGains(pan);
  let phase = 0;
  for (let i = i0; i < i1; i++) {
    const t = (i - i0) / SR;
    const f = freq * (1 + 0.55 * Math.exp(-t * 28));
    phase += (2 * Math.PI * f) / SR;
    const env = Math.exp(-t * 13) * Math.min(1, t / 0.002);
    const s = Math.tanh(Math.sin(phase) * 1.3) * 0.8;
    buf.L[i] += s * env * gain * gl;
    buf.R[i] += s * env * gain * gr;
  }
}

/** Filtered noise bed (rain, wind, vinyl crackle, riser). */
function noiseBed(buf, start, dur, opts = {}) {
  const { gain = 0.04, type = "rain", rng = Math.random, pan = 0 } = opts;
  const i0 = Math.max(0, Math.round(start * SR));
  const i1 = Math.min(buf.n, Math.round((start + dur) * SR));
  const [gl, gr] = panGains(pan);
  let lpL = 0, lpR = 0, lp2 = 0;
  const loCoef = 1 - Math.exp((-2 * Math.PI * 3800) / SR);
  const hiCoef = 1 - Math.exp((-2 * Math.PI * 1400) / SR);
  const windCoef = 1 - Math.exp((-2 * Math.PI * 480) / SR);
  for (let i = i0; i < i1; i++) {
    const t = (i - i0) / SR;
    const p = t / dur;
    let env = Math.min(1, t / 0.4) * Math.min(1, (dur - t) / 0.5);
    let wl = (rng() * 2 - 1) * gain;
    let wr = (rng() * 2 - 1) * gain;
    if (type === "rain") {
      wl = (rng() * 2 - 1) * (0.6 + 0.4 * Math.sin(t * 0.7 + 1));
      wr = (rng() * 2 - 1) * (0.6 + 0.4 * Math.sin(t * 0.9));
      lpL += loCoef * (wl - lpL);
      lpR += loCoef * (wr - lpR);
      wl = (wl - lpL) * gain; wr = (wr - lpR) * gain;
    } else if (type === "wind") {
      lpL += windCoef * (wl - lpL); lpR += windCoef * (wr - lpR);
      const sway = 0.6 + 0.4 * Math.sin(t * 0.5 + 0.7) * Math.sin(t * 0.23 + 1.1);
      wl = lpL * gain * 2.2 * sway; wr = lpR * gain * 2.2 * sway;
    } else if (type === "vinyl") {
      lp2 += hiCoef * (wl - lp2);
      const pop = rng() < 0.0006 ? (rng() * 2 - 1) * 6 : 0;
      wl = (lp2 * 0.5 + pop) * gain * 2.4; wr = wl;
    } else if (type === "riser") {
      lpL += loCoef * (wl - lpL);
      const swell = Math.pow(p, 2.2);
      wl = (wl - lpL * 0.2) * gain * swell * 2.5; wr = wl;
      env = Math.min(1, t / 0.1) * Math.min(1, (dur - t) / 0.04);
    }
    buf.L[i] += wl * env * gl;
    buf.R[i] += wr * env * gr;
  }
}

/** Simple stereo echo applied to a sub-mix by copying delayed taps into the destination. */
function echo(src, dst, delaySec, feedback = 0.35, mix = 0.35) {
  const d = Math.round(delaySec * SR);
  for (let i = d; i < src.n; i++) {
    dst.L[i] += src.R[i - d] * mix + dst.R[i - d] * feedback;
    dst.R[i] += src.L[i - d] * mix + dst.L[i - d] * feedback;
  }
}

function normalize(buf, peakTarget = 0.9) {
  let peak = 0;
  for (let i = 0; i < buf.n; i++) peak = Math.max(peak, Math.abs(buf.L[i]), Math.abs(buf.R[i]));
  if (peak < 1e-6) return buf;
  const scale = peakTarget / peak;
  const fadeIn = Math.round(0.015 * SR);
  const fadeOut = Math.round(0.08 * SR);
  for (let i = 0; i < buf.n; i++) {
    let g = scale;
    if (i < fadeIn) g *= i / fadeIn;
    if (i > buf.n - fadeOut) g *= (buf.n - i) / fadeOut;
    buf.L[i] *= g;
    buf.R[i] *= g;
  }
  return buf;
}

function encodeMp3(buf, kbps = 128) {
  const encoder = new Mp3Encoder(2, SR, kbps);
  const left = new Int16Array(buf.n);
  const right = new Int16Array(buf.n);
  for (let i = 0; i < buf.n; i++) {
    left[i] = Math.round(clamp(buf.L[i], -1, 1) * 32767);
    right[i] = Math.round(clamp(buf.R[i], -1, 1) * 32767);
  }
  const chunks = [];
  const block = 1152 * 8;
  for (let i = 0; i < buf.n; i += block) {
    const out = encoder.encodeBuffer(left.subarray(i, i + block), right.subarray(i, i + block));
    if (out.length > 0) chunks.push(Buffer.from(out));
  }
  const tail = encoder.flush();
  if (tail.length > 0) chunks.push(Buffer.from(tail));
  return Buffer.concat(chunks);
}

/** Convert a MIDI chord to frequencies. */
const chord = (notes) => notes.map(midi);

// ───────────────────────────── tracks ─────────────────────────────

/**
 * Each builder returns { buffer, bpm, duration }.
 * All tracks are original compositions generated from scratch.
 */
const TRACKS = {
  "cafe-strings": {
    bpm: 92,
    color: "#f59e0b",
    accent: "#fde68a",
    genre: "acoustic",
    motif: "waves",
    builder() {
      const bpm = 92, beat = 60 / bpm, rng = createRng(101);
      const bars = 9;
      const buf = createBuffer(bars * 4 * beat + 0.55);
      const prog = [
        [45, 52, 57, 60, 64], // Am
        [41, 48, 53, 57, 60], // F
        [48, 55, 60, 64, 67], // C
        [43, 50, 55, 59, 62], // G
      ];
      const arp = [0, 2, 3, 4, 2, 4, 3, 2];
      for (let bar = 0; bar < bars; bar++) {
        const tones = prog[bar % 4];
        const barStart = bar * 4 * beat;
        // Warm string pad under the guitar
        padChord(buf, barStart, 4 * beat + 0.2, tones.slice(0, 4), { gain: 0.017, cutoff: 1100, attack: 0.55, release: 0.6, wave: "saw" });
        // Plucked guitar arpeggio (8th notes)
        for (let step = 0; step < 8; step++) {
          const m = tones[arp[step]] + (arp[step] === 2 ? 12 : 0);
          pluck(buf, barStart + step * (beat / 2) + (step % 2 ? 0.012 : 0), 2.4, midi(m), {
            gain: 0.2, pan: step % 2 ? 0.3 : -0.3, brightness: 0.55, decay: 0.9975, rng,
          });
        }
        // Soft shaker on offbeats
        for (let s = 0; s < 8; s++) {
          if (s % 2 === 1) hat(buf, barStart + s * (beat / 2), { gain: 0.028, dur: 0.035, cutoff: 6000, pan: -0.25, rng });
        }
        // Gentle round bass
        tone(buf, barStart, beat * 1.8, midi(tones[0] - 12), { wave: "sine", gain: 0.22, attack: 0.02, decay: 0.5, sustain: 0.4, release: 0.2 });
        tone(buf, barStart + beat * 2, beat * 1.7, midi(tones[0] - 12), { wave: "triangle", gain: 0.12, attack: 0.02, decay: 0.45, sustain: 0.3, release: 0.2 });
      }
      return buf;
    },
  },

  "sunset-drive": {
    bpm: 118,
    color: "#fb7185",
    accent: "#fdba74",
    genre: "electronic",
    motif: "sun",
    builder() {
      const bpm = 118, beat = 60 / bpm, rng = createRng(202);
      const bars = 10;
      const buf = createBuffer(bars * 4 * beat + 0.35);
      const prog = [
        { root: 45, chord: [57, 60, 64, 69] }, // Am
        { root: 41, chord: [53, 57, 60, 65] }, // F
        { root: 48, chord: [60, 64, 67, 72] }, // C
        { root: 43, chord: [55, 59, 62, 67] }, // G
      ];
      const lead = [
        [0, 76, 1], [1, 74, 1], [2, 72, 2],
        [4, 69, 1.5], [5.5, 72, 0.5], [6, 74, 2],
        [8, 76, 1], [9, 79, 1], [10, 76, 2],
        [12, 74, 1], [13, 72, 1], [14, 71, 2],
        [16, 76, 1], [17, 74, 1], [18, 72, 1], [19, 69, 1],
        [20, 65, 2], [22, 69, 2],
        [24, 72, 1], [25, 76, 1], [26, 79, 2],
        [28, 74, 2], [30, 71, 2],
      ];
      for (let bar = 0; bar < bars; bar++) {
        const { root, chord: tones } = prog[bar % 4];
        const barStart = bar * 4 * beat;
        // Drums
        for (let b = 0; b < 4; b++) kick(buf, barStart + b * beat, { gain: 0.5 });
        snare(buf, barStart + beat, { gain: 0.22, rng });
        snare(buf, barStart + 3 * beat, { gain: 0.24, rng });
        for (let s = 0; s < 8; s++) {
          hat(buf, barStart + s * (beat / 2), { gain: s % 2 ? 0.085 : 0.05, open: s === 7 && bar % 2 === 1, pan: s % 2 ? -0.22 : 0.22, rng });
        }
        crash(buf, barStart, { gain: 0.07, dur: 1.1, rng });
        // Pad
        padChord(buf, barStart, 4 * beat + 0.1, tones, { gain: 0.022, cutoff: 1500, attack: 0.08, release: 0.25, wave: "saw" });
        // Arp 16ths
        for (let s = 0; s < 16; s++) {
          const m = tones[s % tones.length] + 12;
          tone(buf, barStart + s * (beat / 4), beat / 4, midi(m), {
            wave: "saw", gain: 0.055, attack: 0.004, decay: 0.11, sustain: 0.1, release: 0.04,
            cutoff: s % 4 === 0 ? 2800 : 1900, drive: 1.2, pan: s % 2 ? 0.3 : -0.3,
          });
        }
        // Bass 8ths
        for (let s = 0; s < 8; s++) {
          const m = s === 6 ? root + 7 : root - 12;
          tone(buf, barStart + s * (beat / 2), beat / 2 - 0.015, midi(m), {
            wave: "saw", gain: 0.2, attack: 0.005, decay: 0.16, sustain: 0.55, release: 0.04, cutoff: 420, drive: 1.6,
          });
        }
      }
      // Lead melody over the second half
      const leadStart = 2 * 4 * beat;
      for (const [b, m, len] of lead) {
        const t = leadStart + b * beat;
        if (t > buf.duration - 0.4) continue;
        tone(buf, t, len * beat * 0.92, midi(m), {
          wave: "saw", gain: 0.075, attack: 0.015, decay: 0.3, sustain: 0.55, release: 0.12,
          cutoff: 3200, drive: 1.1, vibrato: 0.006, vibratoRate: 5.5, pan: -0.05,
        });
      }
      return buf;
    },
  },

  "epic-trailer": {
    bpm: 100,
    color: "#f97316",
    accent: "#fde047",
    genre: "cinematic",
    motif: "mountains",
    builder() {
      const bpm = 100, beat = 60 / bpm, rng = createRng(303);
      const bars = 9;
      const buf = createBuffer(bars * 4 * beat + 0.7);
      // Low drone swells
      tone(buf, 0, bars * 4 * beat, midi(33), { wave: "saw", gain: 0.08, attack: 0.8, release: 1.1, cutoff: 180, drive: 1.2 });
      tone(buf, 0, bars * 4 * beat, cents(midi(33), 7), { wave: "saw", gain: 0.06, attack: 1.0, release: 1.1, cutoff: 200, pan: 0.25 });
      tone(buf, 0, bars * 4 * beat, midi(45), { wave: "triangle", gain: 0.05, attack: 1.4, release: 1.0, cutoff: 600, pan: -0.2 });
      // Ostinato spiccato strings
      const ost = [45, 45, 48, 45, 52, 45, 50, 45];
      const chordHits = [
        [45, 52, 57, 60], [45, 52, 57, 60], [41, 48, 57, 60], [41, 48, 57, 60],
        [43, 50, 55, 59], [43, 50, 55, 59], [45, 52, 57, 64], [45, 52, 57, 64], [45, 52, 57, 69],
      ];
      for (let bar = 0; bar < bars; bar++) {
        const barStart = bar * 4 * beat;
        const active = bar >= 2;
        if (active) {
          for (let s = 0; s < 8; s++) {
            const m = ost[s] + (bar >= 6 ? 0 : 0);
            tone(buf, barStart + s * (beat / 2), beat / 2 * 0.7, midi(m), {
              wave: "saw", gain: 0.065, attack: 0.008, decay: 0.12, sustain: 0.15, release: 0.05,
              cutoff: 2000, pan: s % 2 ? 0.35 : -0.35,
            });
            tone(buf, barStart + s * (beat / 2), beat / 2 * 0.7, midi(m + 12), {
              wave: "saw", gain: 0.025, attack: 0.01, decay: 0.1, sustain: 0.12, release: 0.05, cutoff: 2600,
            });
          }
          // Low string pulse
          for (let b = 0; b < 4; b++) tone(buf, barStart + b * beat, beat * 0.8, midi(33 + (bar >= 4 ? 0 : 0)), { wave: "saw", gain: 0.13, attack: 0.01, decay: 0.25, sustain: 0.3, release: 0.08, cutoff: 280, drive: 1.4 });
        }
        // Brass / horn stabs on bar starts
        if ([2, 4, 5, 6, 7, 8].includes(bar)) {
          const tones = chordHits[bar];
          for (const m of tones) {
            tone(buf, barStart, beat * 2.4, midi(m), { wave: "saw", gain: 0.035, attack: 0.12, decay: 0.7, sustain: 0.45, release: 0.35, cutoff: 950, drive: 1.3, pan: (m % 3 - 1) * 0.25 });
          }
        }
        // Big trailer impacts on bars 2, 6, 8
        if (bar === 2 || bar === 6 || bar === 8) {
          kick(buf, barStart, { gain: 0.7, f0: 95, f1: 28, dur: 0.7 });
          crash(buf, barStart, { gain: 0.16, dur: 2.0, rng });
          noiseBed(buf, barStart, 1.1, { gain: 0.07, type: "wind", rng });
        }
        // Marching toms on bars 5, 6, 7
        if (bar >= 4 && bar <= 7) {
          for (let s = 0; s < 8; s += (bar === 7 ? 1 : 2)) {
            tom(buf, barStart + s * (beat / 2), s % 2 ? 96 : 74, { gain: 0.2 + (bar === 7 ? 0.05 : 0), pan: s % 2 ? 0.3 : -0.3 });
          }
        }
      }
      // Riser into final hit
      noiseBed(buf, 8 * 4 * beat - 2 * beat, 2 * beat + 0.05, { gain: 0.16, type: "riser", rng });
      // Final sustained tonic chord
      const endT = 8 * 4 * beat;
      for (const m of [45, 52, 57, 64, 69]) {
        tone(buf, endT, 4 * beat + 0.4, midi(m), { wave: "saw", gain: 0.045, attack: 0.06, decay: 3, sustain: 0.3, release: 0.5, cutoff: 1700, drive: 1.2 });
      }
      return buf;
    },
  },

  "street-groove": {
    bpm: 90,
    color: "#8b5cf6",
    accent: "#22d3ee",
    genre: "hiphop",
    motif: "bars",
    builder() {
      const bpm = 90, beat = 60 / bpm, rng = createRng(404);
      const bars = 8;
      const buf = createBuffer(bars * 4 * beat + 0.45);
      const chords = [
        [50, 53, 57, 60, 62], // Dm9-ish
        [43, 47, 50, 53, 57], // G based
        [48, 52, 55, 59, 62], // Cmaj7/9
        [45, 48, 52, 55, 59], // Am7/9
      ];
      const swing = 0.018;
      for (let bar = 0; bar < bars; bar++) {
        const barStart = bar * 4 * beat;
        const tones = chords[bar % 4] || chords[0];
        const chordName = tones;
        const step16 = beat / 4;
        const timeAt = (step) => barStart + step * step16 + ((step & 1) ? swing : 0);
        // Boom-bap kick/snare pattern
        const kicks = bar % 2 === 0 ? [0, 7, 10] : [0, 6, 10, 11];
        for (const k of kicks) kick(buf, timeAt(k), { gain: 0.5, f0: 120, f1: 44, dur: 0.32 });
        snare(buf, timeAt(4), { gain: 0.3, rng });
        snare(buf, timeAt(12), { gain: 0.32, rng });
        for (let s = 0; s < 16; s++) {
          if (s % 2 === 0 || s === 15) hat(buf, timeAt(s), { gain: s % 4 === 2 ? 0.07 : 0.035, dur: 0.035, pan: 0.2, rng });
        }
        // Electric keys stabs
        for (const s of [0, 6, 10]) {
          for (let ni = 0; ni < 4; ni++) {
            const m = chordName[ni];
            tone(buf, timeAt(s), beat * 1.3, midi(m), { wave: "sine", gain: 0.075, attack: 0.008, decay: 0.55, sustain: 0.18, release: 0.2, pan: ni % 2 ? 0.28 : -0.28 });
            tone(buf, timeAt(s), beat * 0.9, midi(m + 12), { wave: "triangle", gain: 0.022, attack: 0.005, decay: 0.35, sustain: 0.08, release: 0.15, pan: ni % 2 ? -0.2 : 0.2 });
          }
        }
        // Sub bass
        const rootMidi = chordName[0] - 12;
        for (const [s, len, off] of [[0, 5, 0], [7, 3, 0], [10, 4, 7]]) {
          tone(buf, timeAt(s), len * step16 * 0.92, midi(rootMidi + off), { wave: "sine", gain: 0.32, attack: 0.012, decay: 0.6, sustain: 0.55, release: 0.08 });
        }
      }
      // Vinyl crackle bed
      noiseBed(buf, 0, buf.duration, { gain: 0.02, type: "vinyl", rng });
      return buf;
    },
  },

  "open-road": {
    bpm: 140,
    color: "#ef4444",
    accent: "#fb923c",
    genre: "rock",
    motif: "bolt",
    builder() {
      const bpm = 140, beat = 60 / bpm, rng = createRng(505);
      const bars = 10;
      const buf = createBuffer(bars * 4 * beat + 0.55);
      const roots = [
        { root: 40, fifth: 47, oct: 52 }, // E5
        { root: 43, fifth: 50, oct: 55 }, // G5
        { root: 38, fifth: 45, oct: 50 }, // D5
        { root: 45, fifth: 52, oct: 57 }, // A5
        { root: 40, fifth: 47, oct: 52 },
        { root: 43, fifth: 50, oct: 55 },
        { root: 38, fifth: 45, oct: 50 },
        { root: 45, fifth: 52, oct: 57 },
        { root: 40, fifth: 47, oct: 52 },
        { root: 40, fifth: 47, oct: 52 },
      ];
      for (let bar = 0; bar < bars; bar++) {
        const { root, fifth, oct } = roots[bar];
        const barStart = bar * 4 * beat;
        const last = bar === bars - 1;
        // Driving drums
        for (let b = 0; b < 4; b++) {
          if (last && b > 0) break;
          kick(buf, barStart + b * beat, { gain: 0.46, f0: 140, f1: 50, dur: 0.28 });
          if (b === 1 || b === 3) snare(buf, barStart + b * beat, { gain: 0.32, rng, body: 205 });
          hat(buf, barStart + b * beat + beat / 2, { gain: 0.07, open: b === 3, pan: 0.22, rng });
          hat(buf, barStart + b * beat + beat / 4, { gain: 0.04, dur: 0.03, pan: -0.2, rng });
        }
        if (bar % 2 === 0 || last) crash(buf, barStart, { gain: 0.11, dur: 1.2, rng });
        // Palm-muted power chord chugs (8ths)
        for (let s = 0; s < 8; s++) {
          const accent = s === 0 || s === 3 || s === 6;
          const dur = last ? 2.4 : (beat / 2) * (accent ? 0.92 : 0.72);
          if (last && s > 0) continue;
          for (const [idx, m] of [root, fifth, oct].entries()) {
            tone(buf, barStart + s * (beat / 2), dur, cents(midi(m), idx === 0 ? -3 : 3), {
              wave: "saw", gain: accent ? 0.062 : 0.045, attack: 0.004,
              decay: last ? 1.8 : 0.14, sustain: last ? 0.35 : 0.25, release: last ? 0.5 : 0.04,
              cutoff: accent ? 3600 : 2600, drive: 3.4, pan: idx === 1 ? 0.3 : idx === 2 ? -0.3 : 0,
            });
          }
        }
        // Bass guitar 8ths
        for (let s = 0; s < 8; s++) {
          if (last && s > 0) continue;
          tone(buf, barStart + s * (beat / 2), (last ? 2.4 : beat / 2) * 0.9, midi(root - 12), {
            wave: "saw", gain: 0.16, attack: 0.006, decay: last ? 1.8 : 0.2, sustain: last ? 0.3 : 0.45,
            release: 0.06, cutoff: 480, drive: 1.7,
          });
        }
      }
      return buf;
    },
  },

  "oud-night": {
    bpm: 96,
    color: "#d97706",
    accent: "#facc15",
    genre: "arabic",
    motif: "dunes",
    builder() {
      const bpm = 96, beat = 60 / bpm, rng = createRng(606);
      const bars = 9;
      const buf = createBuffer(bars * 4 * beat + 0.65);
      // Hijaz on D: D Eb F# G A Bb C D
      const ph1 = [
        [0, 62, 1], [1, 63, 0.5], [1.5, 62, 0.5], [2, 66, 1.5], [3.5, 67, 0.5],
        [4, 69, 1], [5, 70, 0.5], [5.5, 69, 0.5], [6, 67, 1], [7, 66, 1],
        [8, 62, 1.5], [9.5, 63, 0.5], [10, 66, 1], [11, 63, 1],
        [12, 62, 2], [14, 57, 1], [15, 62, 1],
      ];
      const ph2 = [
        [0, 74, 1], [1, 72, 0.5], [1.5, 70, 0.5], [2, 69, 1], [3, 67, 1],
        [4, 66, 1], [5, 67, 0.5], [5.5, 69, 0.5], [6, 70, 1], [7, 69, 1],
        [8, 66, 1], [9, 67, 0.5], [9.5, 66, 0.5], [10, 63, 1], [11, 62, 1],
        [12, 62, 1.5], [13.5, 63, 0.5], [14, 66, 1], [15, 62, 1],
      ];
      // Melody bars 2-5 (ph1) and 6-8 (ph2), plus intro/outro taqsim-like phrases
      const phrase = (notes, startBar) => {
        const base = startBar * 4 * beat;
        for (const [b, m, len] of notes) {
          const t = base + b * beat;
          if (t > buf.duration - 0.5) continue;
          pluck(buf, t, len * beat + 0.5, midi(m), { gain: 0.26, pan: -0.12, brightness: 0.62, decay: 0.9968, rng });
          // Soft qanun-like octave shimmer
          pluck(buf, t + 0.012, len * beat + 0.3, midi(m + 12), { gain: 0.06, pan: 0.35, brightness: 0.75, decay: 0.994, rng });
        }
      };
      phrase(ph1, 1);
      phrase(ph2, 5);
      // Intro arpeggio bars 0
      for (const [i, m] of [50, 57, 62, 66, 69, 66, 62, 57].entries()) {
        pluck(buf, i * (beat / 2), 1.6, midi(m), { gain: 0.2, pan: -0.2, brightness: 0.58, decay: 0.997, rng });
      }
      // Outro chord bar 8
      for (const m of [50, 57, 62, 66, 69]) {
        pluck(buf, 8 * 4 * beat, 3.0, midi(m), { gain: 0.18, pan: (m % 5 - 2) * 0.15, brightness: 0.55, decay: 0.9972, rng });
      }
      // Drone
      tone(buf, 0, buf.duration - 0.2, midi(38), { wave: "saw", gain: 0.055, attack: 0.9, release: 1.2, cutoff: 230, drive: 1.1 });
      tone(buf, 0, buf.duration - 0.2, midi(50), { wave: "triangle", gain: 0.045, attack: 1.2, release: 1.2, cutoff: 600, pan: 0.3 });
      // Darbuka-style frame drum (dum-tak) bars 1-8
      for (let bar = 1; bar < bars; bar++) {
        const barStart = bar * 4 * beat;
        const pattern = bar === 8 ? ["D", "_", "_", "_", "T", "_", "T", "_"] : ["D", "_", "T", "T", "_", "D", "_", "T"];
        pattern.forEach((hit, s) => {
          const t = barStart + s * (beat / 2);
          if (hit === "D") {
            kick(buf, t, { gain: 0.34, f0: 105, f1: 56, dur: 0.24 });
            kick(buf, t, { gain: 0.14, f0: 180, f1: 90, dur: 0.09 });
          } else if (hit === "T") {
            hat(buf, t, { gain: 0.12, dur: 0.06, cutoff: 4200, pan: 0.3, rng });
            snare(buf, t, { gain: 0.06, dur: 0.06, rng, brush: true, body: 320 });
          }
        });
      }
      return buf;
    },
  },

  "rainy-lofi": {
    bpm: 76,
    color: "#6366f1",
    accent: "#c084fc",
    genre: "lofi",
    motif: "rain",
    builder() {
      const bpm = 76, beat = 60 / bpm, rng = createRng(707);
      const bars = 7;
      const buf = createBuffer(bars * 4 * beat + 0.6);
      const chords = [
        [53, 57, 60, 64], // Fmaj7
        [52, 55, 59, 62], // Em7
        [50, 53, 57, 60], // Dm7
        [48, 52, 55, 59], // Cmaj7
        [53, 57, 60, 64],
        [52, 55, 59, 62],
        [50, 53, 57, 60],
      ];
      const melody = [
        [0, 72, 2], [2, 76, 1], [3, 74, 1], [4, 72, 1], [5, 69, 2], [7, 67, 1],
        [8, 71, 2], [10, 74, 1], [11, 76, 1], [12, 74, 2], [14, 71, 2],
        [16, 69, 2], [18, 72, 1], [19, 74, 1], [20, 76, 2], [22, 72, 2],
        [24, 76, 3], [27, 74, 1],
      ];
      const swing = 0.02;
      for (let bar = 0; bar < bars; bar++) {
        const barStart = bar * 4 * beat;
        const tones = chords[bar];
        const step = beat / 4;
        // Lazy electric-piano chord with rolled voicing
        for (let ni = 0; ni < tones.length; ni++) {
          const m = tones[ni];
          const t = barStart + ni * 0.045;
          tone(buf, t, 4 * beat, midi(m), { wave: "sine", gain: 0.075, attack: 0.025, decay: 1.8, sustain: 0.3, release: 0.5, pan: ni % 2 ? 0.25 : -0.25 });
          tone(buf, t, 4 * beat, midi(m), { wave: "triangle", gain: 0.028, attack: 0.03, decay: 1.2, sustain: 0.15, release: 0.4, pan: ni % 2 ? -0.15 : 0.15 });
        }
        // Soft lofi drums
        kick(buf, barStart, { gain: 0.4, f0: 105, f1: 42, dur: 0.36 });
        kick(buf, barStart + 2.5 * beat + swing, { gain: 0.3, f0: 100, f1: 42, dur: 0.32 });
        if (bar % 2 === 1) kick(buf, barStart + 3.5 * beat, { gain: 0.24, f0: 96, f1: 42, dur: 0.28 });
        snare(buf, barStart + beat + swing, { gain: 0.15, brush: true, dur: 0.22, rng });
        snare(buf, barStart + 3 * beat + swing, { gain: 0.17, brush: true, dur: 0.22, rng });
        for (let s = 0; s < 8; s++) {
          hat(buf, barStart + s * (beat / 2) + (s % 2 ? swing : 0), { gain: s % 2 ? 0.03 : 0.045, dur: 0.04, cutoff: 5200, pan: 0.18, rng });
        }
        // Warm sub bass
        const rootMidi = tones[0] - 24;
        tone(buf, barStart, beat * 2.6, midi(rootMidi), { wave: "sine", gain: 0.3, attack: 0.03, decay: 0.9, sustain: 0.55, release: 0.25 });
        tone(buf, barStart + 2.5 * beat, beat * 1.4, midi(rootMidi), { wave: "sine", gain: 0.24, attack: 0.03, decay: 0.7, sustain: 0.5, release: 0.2 });
      }
      // Bell melody
      for (const [b, m, len] of melody) {
        const t = 2 * 4 * beat + b * beat;
        if (t > buf.duration - 0.6) continue;
        tone(buf, t, len * beat + 0.3, midi(m), { wave: "sine", gain: 0.095, attack: 0.015, decay: 0.9, sustain: 0.12, release: 0.4, pan: 0.12 });
        tone(buf, t, len * beat * 0.6, midi(m + 12), { wave: "sine", gain: 0.025, attack: 0.01, decay: 0.5, sustain: 0.05, release: 0.3, pan: -0.2 });
      }
      // Rain + vinyl crackle + distant wind
      noiseBed(buf, 0, buf.duration, { gain: 0.05, type: "rain", rng });
      noiseBed(buf, 0, buf.duration, { gain: 0.018, type: "vinyl", rng });
      noiseBed(buf, 0, buf.duration, { gain: 0.04, type: "wind", rng });
      return buf;
    },
  },

  "tech-pulse": {
    bpm: 124,
    color: "#06b6d4",
    accent: "#38bdf8",
    genre: "electronic",
    motif: "grid",
    builder() {
      const bpm = 124, beat = 60 / bpm, rng = createRng(808);
      const bars = 9;
      const buf = createBuffer(bars * 4 * beat + 0.4);
      const prog = [
        { root: 29, chord: [53, 56, 60, 65] }, // Fm
        { root: 32, chord: [56, 60, 63, 68] }, // Ab
        { root: 27, chord: [51, 55, 58, 63] }, // Eb
        { root: 34, chord: [58, 61, 65, 70] }, // Bb
      ];
      // Echo sub-mix for the pluck arp
      const arpBuf = createBuffer(buf.duration);
      for (let bar = 0; bar < bars; bar++) {
        const { root, chord: tones } = prog[bar % 4];
        const barStart = bar * 4 * beat;
        const lastBar = bar === bars - 1;
        for (let b = 0; b < 4; b++) kick(buf, barStart + b * beat, { gain: lastBar ? 0.36 : 0.48, f0: 128, f1: 46, dur: 0.3 });
        for (const s of [4, 12]) {
          if (!lastBar) clap(buf, barStart + s * (beat / 4), { gain: 0.2, rng });
        }
        for (let s = 0; s < 16; s++) {
          if (lastBar && s > 3) break;
          hat(buf, barStart + s * (beat / 4), { gain: s % 4 === 2 ? 0.065 : s % 2 === 0 ? 0.035 : 0.02, dur: 0.024, cutoff: 8500, pan: s % 2 ? 0.35 : -0.35, rng });
        }
        // Pulsing bass 16ths
        for (let s = 0; s < 16; s++) {
          if (lastBar && s > 7) break;
          const m = s % 8 === 6 ? root + 12 : root;
          tone(buf, barStart + s * (beat / 4), beat / 4 * 0.82, midi(m), {
            wave: "saw", gain: 0.18, attack: 0.003, decay: 0.08, sustain: 0.35, release: 0.02, cutoff: 360, drive: 1.5,
          });
        }
        // Pluck arp in its own buffer for echo
        for (let s = 0; s < 16; s++) {
          if (lastBar && s > 7) break;
          const pattern = [0, 2, 1, 3, 2, 1, 3, 0];
          const m = tones[pattern[s % pattern.length]] + (s % 4 === 0 ? 12 : 0);
          tone(arpBuf, barStart + s * (beat / 4), beat / 4, midi(m), {
            wave: "square", gain: 0.045, attack: 0.004, decay: 0.09, sustain: 0.12, release: 0.04, cutoff: 2600, pan: s % 2 ? -0.25 : 0.25,
          });
        }
        // Airy pad
        padChord(buf, barStart, 4 * beat + 0.1, tones, { gain: 0.018, cutoff: 1700, attack: 0.25, release: 0.2, wave: "saw" });
        // Sweep every 4 bars
        if (bar % 4 === 3) noiseBed(buf, barStart + 2 * beat, 2 * beat, { gain: 0.09, type: "riser", rng });
      }
      echo(arpBuf, buf, (beat * 3) / 4, 0.36, 0.42);
      for (let i = 0; i < buf.n; i++) { buf.L[i] += arpBuf.L[i] * 0.8; buf.R[i] += arpBuf.R[i] * 0.8; }
      // Final shimmer chord
      const endT = 8 * 4 * beat;
      padChord(buf, endT, 4 * beat + 0.2, prog[2].chord, { gain: 0.04, cutoff: 2200, attack: 0.05, release: 0.35, wave: "saw" });
      return buf;
    },
  },

  "quiet-horizon": {
    bpm: 80,
    color: "#10b981",
    accent: "#7dd3fc",
    genre: "other",
    motif: "stars",
    builder() {
      const bpm = 80, beat = 60 / bpm, rng = createRng(909);
      const bars = 8;
      const buf = createBuffer(bars * 4 * beat + 1.1);
      const prog = [
        [48, 55, 62, 64, 67], // Cadd9
        [47, 54, 59, 62, 67], // G/B
        [45, 52, 57, 60, 64], // Am7
        [41, 48, 53, 57, 60, 64], // Fmaj9
        [48, 55, 62, 64, 67],
        [47, 54, 59, 62, 67],
        [45, 52, 57, 60, 64],
        [41, 48, 53, 57, 60, 64],
      ];
      for (let bar = 0; bar < bars; bar++) {
        const barStart = bar * 4 * beat;
        const tones = prog[bar];
        padChord(buf, barStart, 4 * beat + 0.4, tones, { gain: 0.02, cutoff: 1250, attack: 0.9, release: 1.0, wave: "saw", spread: 0.8 });
        // Long sub bass
        tone(buf, barStart, 4 * beat + 0.2, midi(tones[0] - 24), { wave: "sine", gain: 0.2, attack: 0.25, release: 0.8 });
        if (bar % 2 === 0) crash(buf, barStart, { gain: 0.035, dur: 3.2, rng });
      }
      // Sparse pentatonic bells over C major: C D E G A
      const bells = [
        [0, 76, 1.5], [1.5, 79, 1], [2.5, 81, 1.5], [4, 76, 1], [5, 74, 1], [6, 72, 2],
        [8, 84, 1.5], [9.5, 81, 1], [10.5, 79, 1.5], [12, 76, 1], [13, 79, 1], [14, 84, 2],
        [16, 88, 1], [17, 86, 1], [18, 84, 1], [19, 79, 1], [20, 76, 2], [22, 72, 2],
        [24, 74, 1.5], [25.5, 76, 1], [26.5, 79, 2], [28, 81, 1], [29, 79, 1], [30, 76, 2],
      ];
      for (const [b, m, len] of bells) {
        const t = b * beat + 0.2;
        if (t > buf.duration - 1.4) continue;
        tone(buf, t, Math.min(3.2, len * beat + 1.2), midi(m), { wave: "sine", gain: 0.11, attack: 0.006, decay: 1.3, sustain: 0.05, release: 0.7, pan: b % 2 ? 0.32 : -0.32 });
        tone(buf, t, Math.min(2.2, len * beat + 0.6), midi(m + 12), { wave: "sine", gain: 0.03, attack: 0.004, decay: 0.7, sustain: 0.02, release: 0.4, pan: b % 2 ? -0.2 : 0.2 });
      }
      // Soft wind bed
      noiseBed(buf, 0, buf.duration, { gain: 0.055, type: "wind", rng });
      // Gentle heartbeat pulse
      for (let bar = 0; bar < bars; bar++) {
        const barStart = bar * 4 * beat;
        kick(buf, barStart, { gain: 0.16, f0: 85, f1: 40, dur: 0.32 });
        if (bar % 2 === 1) kick(buf, barStart + 2 * beat, { gain: 0.1, f0: 80, f1: 40, dur: 0.28 });
      }
      return buf;
    },
  },
};

// Tracks that already ship and must keep their existing audio files untouched.
const EXISTING = [
  "midnight-lofi", "neon-drive", "warm-piano", "desert-pulse", "documentary-bed", "bright-vlog",
];

// Existing generated mp3 metadata (kept so covers can be rendered for them too).
const COVER_SPECS = [
  { id: "local-cinematic", title: "Cinematic", genre: "cinematic", color: "#1e1b4b", accent: "#60a5fa", motif: "mountains" },
  { id: "local-chill", title: "Chill", genre: "lofi", color: "#3b0764", accent: "#c084fc", motif: "rain" },
  { id: "local-upbeat", title: "Upbeat", genre: "pop", color: "#831843", accent: "#fb7185", motif: "sun" },
  { id: "midnight-lofi", title: "Midnight Lofi", genre: "lofi", color: "#312e81", accent: "#a78bfa", motif: "stars" },
  { id: "neon-drive", title: "Neon Drive", genre: "electronic", color: "#0f172a", accent: "#22d3ee", motif: "grid" },
  { id: "warm-piano", title: "Warm Keys", genre: "acoustic", color: "#78350f", accent: "#fbbf24", motif: "waves" },
  { id: "desert-pulse", title: "Desert Pulse", genre: "arabic", color: "#713f12", accent: "#f59e0b", motif: "dunes" },
  { id: "documentary-bed", title: "Documentary Bed", genre: "cinematic", color: "#1e293b", accent: "#94a3b8", motif: "mountains" },
  { id: "bright-vlog", title: "Bright Vlog", genre: "pop", color: "#be185d", accent: "#fde047", motif: "sun" },
  ...Object.entries(TRACKS).map(([id, t]) => ({ id, title: id, genre: t.genre, color: t.color, accent: t.accent, motif: t.motif })),
];
COVER_SPECS.find((s) => s.id === "cafe-strings").title = "Cafe Strings";
COVER_SPECS.find((s) => s.id === "sunset-drive").title = "Sunset Drive";
COVER_SPECS.find((s) => s.id === "epic-trailer").title = "Epic Trailer";
COVER_SPECS.find((s) => s.id === "street-groove").title = "Street Groove";
COVER_SPECS.find((s) => s.id === "open-road").title = "Open Road";
COVER_SPECS.find((s) => s.id === "oud-night").title = "Oud Night";
COVER_SPECS.find((s) => s.id === "rainy-lofi").title = "Rainy Lofi";
COVER_SPECS.find((s) => s.id === "tech-pulse").title = "Tech Pulse";
COVER_SPECS.find((s) => s.id === "quiet-horizon").title = "Quiet Horizon";

function escapeXml(v) {
  return String(v).replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c]));
}

function motifSvg(motif, accent) {
  const a = accent;
  switch (motif) {
    case "waves":
      return `<g fill="none" stroke="${a}" stroke-opacity="0.75" stroke-width="5" stroke-linecap="round">
        <path d="M30 150 Q70 120 110 150 T190 150 T270 150 T350 150"/>
        <path d="M30 190 Q70 160 110 190 T190 190 T270 190 T350 190" stroke-opacity="0.45"/>
        <path d="M30 230 Q70 200 110 230 T190 230 T270 230 T350 230" stroke-opacity="0.25"/>
      </g>`;
    case "sun":
      return `<g><circle cx="200" cy="170" r="88" fill="${a}" fill-opacity="0.85"/>
        <g stroke="${a}" stroke-width="6" stroke-linecap="round" stroke-opacity="0.7">
          <path d="M200 40v30M200 270v30M70 170h30M300 170h30M108 78l21 21M271 241l21 21M292 78l-21 21M129 241l-21 21"/>
        </g></g>`;
    case "mountains":
      return `<g fill="${a}" fill-opacity="0.78"><path d="M20 290 L120 140 L175 215 L235 110 L380 290 Z"/><path d="M20 290 L95 205 L150 255 L205 180 L330 290 Z" fill-opacity="0.45"/></g>`;
    case "bars":
      return `<g fill="${a}" fill-opacity="0.85">${[50, 95, 135, 175, 215, 260, 305, 340].map((x, i) => `<rect x="${x - 8}" y="${280 - (40 + ((i * 53) % 130))}" width="16" height="${40 + ((i * 53) % 130)}" rx="6"/>`).join("")}</g>`;
    case "bolt":
      return `<path d="M225 35 L120 190 H195 L165 320 L300 145 H220 Z" fill="${a}" fill-opacity="0.9"/>`;
    case "dunes":
      return `<g fill="${a}"><circle cx="275" cy="110" r="46" fill-opacity="0.9"/><path d="M0 290 Q110 190 230 265 T400 245 V400 H0 Z" fill-opacity="0.75"/><path d="M0 330 Q140 250 280 315 T400 295 V400 H0 Z" fill-opacity="0.4"/></g>`;
    case "rain":
      return `<g stroke="${a}" stroke-width="5" stroke-linecap="round" stroke-opacity="0.7">${[60, 110, 160, 210, 260, 310, 350].map((x, i) => `<path d="M${x} ${50 + (i % 3) * 30} l-18 46"/><path d="M${x} ${180 + (i % 2) * 20} l-18 46"/>`).join("")}</g>
        <circle cx="200" cy="150" r="74" fill="none" stroke="${a}" stroke-opacity="0.45" stroke-width="6"/>`;
    case "grid":
      return `<g stroke="${a}" stroke-opacity="0.6" stroke-width="3" fill="none">${[70, 120, 170, 220, 270, 320].map((y) => `<path d="M30 ${y} H370"/>`).join("")}${[80, 140, 200, 260, 320].map((x) => `<path d="M${x} 50 V320"/>`).join("")}</g>
        <circle cx="200" cy="185" r="52" fill="${a}" fill-opacity="0.8"/>`;
    case "stars":
      return `<g fill="${a}">${[[60, 70, 4], [110, 130, 3], [160, 60, 5], [230, 110, 3], [300, 70, 4], [340, 150, 3], [90, 220, 3], [330, 230, 5], [200, 190, 6]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r * 3}" fill-opacity="0.25"/><circle cx="${x}" cy="${y}" r="${r}"/>`).join("")}</g>`;
    default:
      return `<circle cx="200" cy="170" r="80" fill="${a}" fill-opacity="0.7"/>`;
  }
}

function makeCover(spec) {
  const title = escapeXml(spec.title);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${spec.color}"/>
      <stop offset="1" stop-color="#06070f"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.75" cy="0.2" r="0.8">
      <stop offset="0" stop-color="${spec.accent}" stop-opacity="0.35"/>
      <stop offset="1" stop-color="${spec.accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="400" height="400" rx="28" fill="url(#bg)"/>
  <rect width="400" height="400" rx="28" fill="url(#glow)"/>
  ${motifSvg(spec.motif, spec.accent)}
  <rect x="0" y="300" width="400" height="100" fill="#000" fill-opacity="0.38"/>
  <text x="28" y="338" fill="#ffffff" font-family="Cairo, system-ui, sans-serif" font-size="26" font-weight="800">${title}</text>
  <text x="28" y="368" fill="${spec.accent}" font-family="Cairo, system-ui, sans-serif" font-size="13" font-weight="700" letter-spacing="1.6">VIREON ORIGINALS</text>
</svg>
`;
}

// ───────────────────────────── main ─────────────────────────────

const args = process.argv.slice(2);
const force = args.includes("--force");
const coversOnly = args.includes("--covers");
const only = args.filter((a) => !a.startsWith("--"));

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(COVER_DIR, { recursive: true });

// 1. Covers for every bundled track (deterministic, no network).
for (const spec of COVER_SPECS) {
  fs.writeFileSync(path.join(COVER_DIR, `${spec.id}.svg`), makeCover(spec), "utf8");
}
console.log(`covers: wrote ${COVER_SPECS.length} SVG covers to ${path.relative(ROOT, COVER_DIR)}`);

// 2. Synthesize new tracks.
if (!coversOnly) {
  const summary = [];
  for (const [id, def] of Object.entries(TRACKS)) {
    if (only.length > 0 && !only.includes(id)) continue;
    const outPath = path.join(OUT_DIR, `${id}.mp3`);
    if (fs.existsSync(outPath) && !force) {
      console.log(`skip ${id} (already exists, use --force to rebuild)`);
      continue;
    }
    const started = Date.now();
    const buffer = def.builder();
    const duration = buffer.n / SR;
    normalize(buffer);
    const mp3 = encodeMp3(buffer, 128);
    fs.writeFileSync(outPath, mp3);
    summary.push({ id, bpm: def.bpm, duration: Number(duration.toFixed(3)), bytes: mp3.length, color: def.color, genre: def.genre });
    console.log(`wrote ${id}.mp3 — ${duration.toFixed(2)}s, ${(mp3.length / 1024).toFixed(0)} KB, ${Date.now() - started} ms`);
  }
  if (summary.length > 0) {
    const metaPath = path.join(ROOT, "scripts", "music-library.generated.json");
    const existing = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, "utf8")) : {};
    for (const entry of summary) existing[entry.id] = entry;
    fs.writeFileSync(metaPath, JSON.stringify(existing, null, 2) + "\n", "utf8");
    console.log(`metadata: ${path.relative(ROOT, metaPath)}`);
  }
}
