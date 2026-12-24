/**
 * Shared loudness + true-peak mastering utilities for preview/export parity.
 *
 * - ITU-R BS.1770 style K-weighted integrated loudness (LUFS) with gating
 * - 4x oversampled true-peak measurement (dBTP)
 * - Look-ahead true-peak limiter with stereo-linked gain (preserves imaging)
 * - Loudness normalization targeting -14 LUFS with up to +12 dB boost
 * - Short edge micro-fades to remove boundary clicks
 *
 * Pure DSP, no Web Audio nodes required, so it runs off the main thread and in tests.
 */

export const MASTER_TARGET_LUFS = -14;
export const TRUE_PEAK_CEILING_DB = -1;
export const MAX_LOUDNESS_BOOST_DB = 12;
export const MICRO_FADE_MS = 10;

export interface ChannelBufferLike {
  numberOfChannels: number;
  length: number;
  sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

export interface MasterOptions {
  targetLufs?: number;
  ceilingDb?: number;
  maxBoostDb?: number;
  microFadeMs?: number;
  /** Below this integrated loudness the source is treated as silence and left untouched. */
  silenceLufs?: number;
}

export interface MasterReport {
  silent: boolean;
  gainDb: number;
  lufsBefore: number;
  lufsAfter: number;
  truePeakBeforeDb: number;
  truePeakAfterDb: number;
  truePeakReductionDb: number;
}

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

export function linearToDb(linear: number): number {
  return linear > 0 ? 20 * Math.log10(linear) : -Infinity;
}

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/** RBJ high-shelf biquad. */
function designHighShelf(fc: number, gainDb: number, q: number, sampleRate: number): BiquadCoeffs {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * fc) / sampleRate;
  const cosW = Math.cos(w0);
  const sinW = Math.sin(w0);
  const alpha = sinW / (2 * q);
  const beta = 2 * Math.sqrt(A) * alpha;
  const b0 = A * (A + 1 + (A - 1) * cosW + beta);
  const b1 = -2 * A * (A - 1 + (A + 1) * cosW);
  const b2 = A * (A + 1 + (A - 1) * cosW - beta);
  const a0 = A + 1 - (A - 1) * cosW + beta;
  const a1 = 2 * (A - 1 - (A + 1) * cosW);
  const a2 = A + 1 - (A - 1) * cosW - beta;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** RBJ high-pass biquad. */
function designHighPass(fc: number, q: number, sampleRate: number): BiquadCoeffs {
  const w0 = (2 * Math.PI * fc) / sampleRate;
  const cosW = Math.cos(w0);
  const sinW = Math.sin(w0);
  const alpha = sinW / (2 * q);
  const b0 = (1 + cosW) / 2;
  const b1 = -(1 + cosW);
  const b2 = (1 + cosW) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW;
  const a2 = 1 - alpha;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

const K_WEIGHT_STAGE1 = { fc: 1681.974450955533, gainDb: 3.999843853973347, q: 0.7071752369554196 };
const K_WEIGHT_STAGE2 = { fc: 38.13547087602444, q: 0.5003270373238773 };

/**
 * Measures integrated loudness (LUFS) of planar channel data following the
 * BS.1770 K-weighting + 400ms/100ms block gating model. Returns -Infinity for silence.
 */
export function measureLoudnessLUFS(channels: Float32Array[], sampleRate: number): number {
  if (!channels || channels.length === 0 || sampleRate <= 0) return -Infinity;
  const length = channels.reduce((min, ch) => Math.min(min, ch.length), Infinity);
  if (!Number.isFinite(length) || length <= 0) return -Infinity;

  const s1 = designHighShelf(K_WEIGHT_STAGE1.fc, K_WEIGHT_STAGE1.gainDb, K_WEIGHT_STAGE1.q, sampleRate);
  const s2 = designHighPass(K_WEIGHT_STAGE2.fc, K_WEIGHT_STAGE2.q, sampleRate);

  const chunkLen = Math.max(1, Math.round(sampleRate * 0.1)); // 100ms hop
  const chunkCount = Math.floor(length / chunkLen);
  if (chunkCount <= 0) {
    // Very short clip: measure whole buffer K-weighted mean square in one block.
    let total = 0;
    for (const ch of channels) {
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      let x3 = 0, x4 = 0, y3 = 0, y4 = 0;
      for (let i = 0; i < length; i++) {
        const x = ch[i];
        const y = s1.b0 * x + s1.b1 * x1 + s1.b2 * x2 - s1.a1 * y1 - s1.a2 * y2;
        x2 = x1; x1 = x; y2 = y1; y1 = y;
        const z = s2.b0 * y + s2.b1 * x3 + s2.b2 * x4 - s2.a1 * y3 - s2.a2 * y4;
        x4 = x3; x3 = y; y4 = y3; y3 = z;
        total += z * z;
      }
    }
    const energy = total / (length * channels.length);
    if (!(energy > 0)) return -Infinity;
    return -0.691 + 10 * Math.log10(energy);
  }

  // Mean square per 100ms chunk, per channel.
  const chunkEnergy: number[] = new Array(chunkCount).fill(0);
  const sampleLimit = chunkCount * chunkLen;
  for (const ch of channels) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    let x3 = 0, x4 = 0, y3 = 0, y4 = 0;
    for (let i = 0; i < sampleLimit; i++) {
      const x = ch[i];
      const y = s1.b0 * x + s1.b1 * x1 + s1.b2 * x2 - s1.a1 * y1 - s1.a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      const z = s2.b0 * y + s2.b1 * x3 + s2.b2 * x4 - s2.a1 * y3 - s2.a2 * y4;
      x4 = x3; x3 = y; y4 = y3; y3 = z;
      chunkEnergy[Math.floor(i / chunkLen)] += z * z;
    }
  }

  // Normalize per-chunk mean square and build 400ms blocks (4 consecutive chunks).
  const blockEnergy: number[] = [];
  for (let b = 0; b + 4 <= chunkCount; b++) {
    let energy = 0;
    for (let c = 0; c < 4; c++) {
      energy += chunkEnergy[b + c];
    }
    // Each chunk sums 100ms across channels -> divide by 4*chunkLen*channels.
    blockEnergy.push(energy / (4 * chunkLen * channels.length));
  }
  if (blockEnergy.length === 0) return -Infinity;

  const ABS_GATE = -70;
  const absGated: number[] = [];
  let absMeanEnergy = 0;
  for (const e of blockEnergy) {
    if (!(e > 0)) continue;
    const loudness = -0.691 + 10 * Math.log10(e);
    if (loudness > ABS_GATE) {
      absGated.push(e);
      absMeanEnergy += e;
    }
  }
  if (absGated.length === 0) return -Infinity;
  absMeanEnergy /= absGated.length;
  const relativeGate = -0.691 + 10 * Math.log10(absMeanEnergy) - 10;

  let finalSum = 0;
  let finalCount = 0;
  for (const e of absGated) {
    const loudness = -0.691 + 10 * Math.log10(e);
    if (loudness > relativeGate) {
      finalSum += e;
      finalCount++;
    }
  }
  if (finalCount === 0) return -Infinity;
  return -0.691 + 10 * Math.log10(finalSum / finalCount);
}

// 4x polyphase Lanczos-4 interpolation kernels for true peak estimation.
const TP_PHASES = 4;
const TP_TAPS = 8;
const TP_KERNELS: Float32Array[] = (() => {
  const kernels: Float32Array[] = [];
  const sinc = (x: number) => {
    if (Math.abs(x) < 1e-9) return 1;
    const px = Math.PI * x;
    return Math.sin(px) / px;
  };
  for (let phase = 0; phase < TP_PHASES; phase++) {
    const t = phase / TP_PHASES;
    const k = new Float32Array(TP_TAPS);
    let sum = 0;
    for (let tap = 0; tap < TP_TAPS; tap++) {
      const offset = tap - (TP_TAPS / 2 - 1) - t;
      const w = Math.abs(offset) < 4 ? sinc(offset) * sinc(offset / 4) : 0;
      k[tap] = w;
      sum += w;
    }
    if (sum !== 0) for (let tap = 0; tap < TP_TAPS; tap++) k[tap] /= sum;
    kernels.push(k);
  }
  return kernels;
})();

/** Computes interpolated peak value between base samples around `index` (4x oversampled). */
function interpolatedPeakAround(channels: Float32Array[], index: number, length: number): number {
  let peak = 0;
  const half = TP_TAPS / 2;
  for (const ch of channels) {
    for (let phase = 1; phase < TP_PHASES; phase++) {
      const k = TP_KERNELS[phase];
      let acc = 0;
      for (let tap = 0; tap < TP_TAPS; tap++) {
        const idx = index + tap - (half - 1);
        if (idx >= 0 && idx < length) {
          acc += ch[idx] * k[tap];
        }
      }
      const abs = Math.abs(acc);
      if (abs > peak) peak = abs;
    }
  }
  return peak;
}

/** Measures inter-sample true peak in dBTP using 4x oversampling. */
export function measureTruePeakDb(channels: Float32Array[], sampleRate?: number): number {
  if (!channels || channels.length === 0) return -Infinity;
  const length = channels.reduce((min, ch) => Math.min(min, ch.length), Infinity);
  if (!Number.isFinite(length) || length <= 0) return -Infinity;
  let peak = 0;
  for (let i = 0; i < length; i++) {
    for (const ch of channels) {
      const v = Math.abs(ch[i]);
      if (v > peak) peak = v;
    }
    const interp = interpolatedPeakAround(channels, i, length);
    if (interp > peak) peak = interp;
  }
  return linearToDb(peak);
}

function slidingMin(values: Float32Array, radius: number): Float32Array {
  const n = values.length;
  const out = new Float32Array(n);
  if (radius <= 0 || n === 0) {
    out.set(values);
    return out;
  }
  const deque: number[] = new Array(n);
  let head = 0;
  let tail = 0;
  let nextAdd = 0;
  for (let i = 0; i < n; i++) {
    const windowEnd = Math.min(n - 1, i + radius);
    while (nextAdd <= windowEnd) {
      while (tail > head && values[deque[tail - 1]] >= values[nextAdd]) tail--;
      deque[tail++] = nextAdd++;
    }
    const windowStart = i - radius;
    while (tail > head && deque[head] < windowStart) head++;
    out[i] = values[deque[head]];
  }
  return out;
}

function slidingAverage(values: Float32Array, radius: number): Float32Array {
  const n = values.length;
  const out = new Float32Array(n);
  if (radius <= 0 || n === 0) {
    out.set(values);
    return out;
  }
  let sum = 0;
  let count = 0;
  let addIdx = 0;
  let removeIdx = 0;
  for (let i = 0; i < n; i++) {
    const windowEnd = Math.min(n - 1, i + radius);
    while (addIdx <= windowEnd) {
      sum += values[addIdx++];
      count++;
    }
    const windowStart = i - radius;
    while (removeIdx < windowStart) {
      sum -= values[removeIdx++];
      count--;
    }
    out[i] = count > 0 ? sum / count : values[i];
  }
  return out;
}

/**
 * Applies stereo-linked look-ahead true-peak limiting in place.
 * Returns the maximum gain reduction in dB (>= 0).
 */
export function limitTruePeak(
  channels: Float32Array[],
  sampleRate: number,
  ceilingDb: number = TRUE_PEAK_CEILING_DB
): number {
  if (!channels || channels.length === 0 || sampleRate <= 0) return 0;
  const length = channels.reduce((min, ch) => Math.min(min, ch.length), Infinity);
  if (!Number.isFinite(length) || length <= 0) return 0;

  const ceilingLin = dbToLinear(ceilingDb);
  const localPeak = new Float32Array(length);
  let maxPeak = 0;
  for (let i = 0; i < length; i++) {
    let p = 0;
    for (const ch of channels) {
      const v = Math.abs(ch[i]);
      if (v > p) p = v;
    }
    const interp = interpolatedPeakAround(channels, i, length);
    if (interp > p) p = interp;
    localPeak[i] = p;
    if (p > maxPeak) maxPeak = p;
  }
  if (maxPeak <= ceilingLin * 1.000001) return 0;

  const targetGain = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const p = localPeak[i];
    targetGain[i] = p > ceilingLin ? ceilingLin / p : 1;
  }

  // Erode then smooth so the gain reduction ramps in/out around each peak without clicks.
  const erodeRadius = Math.max(1, Math.round(sampleRate * 0.003));
  const smoothRadius = Math.max(1, Math.round(erodeRadius / 2));
  const eroded = slidingMin(targetGain, erodeRadius);
  const smoothed = slidingAverage(eroded, smoothRadius);

  let minGain = 1;
  for (let i = 0; i < length; i++) {
    const g = Math.max(0, Math.min(1, smoothed[i]));
    if (g < minGain) minGain = g;
    if (g >= 0.999999) continue;
    for (const ch of channels) {
      ch[i] *= g;
    }
  }

  // Guarantee the ceiling even after interpolation ripple.
  const afterDb = measureTruePeakDb(channels, sampleRate);
  if (afterDb > ceilingDb) {
    const safety = ceilingLin / dbToLinear(afterDb);
    const g = Math.max(0, Math.min(1, safety)) * 0.99995;
    for (const ch of channels) {
      for (let i = 0; i < ch.length; i++) ch[i] *= g;
    }
    minGain *= g;
  }

  return minGain > 0 ? Math.abs(linearToDb(minGain)) : 120;
}

/** Applies linear fade-in/out micro-fades in place. */
export function applyMicroFades(
  channels: Float32Array[],
  sampleRate: number,
  fadeMs: number = MICRO_FADE_MS
): void {
  if (!channels || channels.length === 0 || sampleRate <= 0 || fadeMs <= 0) return;
  const length = channels.reduce((min, ch) => Math.min(min, ch.length), Infinity);
  if (!Number.isFinite(length) || length <= 2) return;
  const requested = Math.round((fadeMs / 1000) * sampleRate);
  const fade = Math.max(1, Math.min(requested, Math.floor(length / 4)));
  for (const ch of channels) {
    for (let i = 0; i < fade; i++) {
      const g = i / fade;
      ch[i] *= g;
      ch[length - 1 - i] *= g;
    }
  }
}

function sanitizeChannel(ch: Float32Array): void {
  for (let i = 0; i < ch.length; i++) {
    const v = ch[i];
    if (!Number.isFinite(v)) ch[i] = 0;
  }
}

export interface MasterChannelsOptions extends MasterOptions {}

/**
 * Normalizes a planar mix to target LUFS (bounded boost), applies micro-fades,
 * then enforces the true-peak ceiling. Mutates channel data in place.
 */
export function masterChannels(
  channels: Float32Array[],
  sampleRate: number,
  options: MasterChannelsOptions = {}
): MasterReport {
  const targetLufs = options.targetLufs ?? MASTER_TARGET_LUFS;
  const ceilingDb = options.ceilingDb ?? TRUE_PEAK_CEILING_DB;
  const maxBoostDb = options.maxBoostDb ?? MAX_LOUDNESS_BOOST_DB;
  const microFadeMs = options.microFadeMs ?? MICRO_FADE_MS;
  const silenceLufs = options.silenceLufs ?? -60;

  const report: MasterReport = {
    silent: true,
    gainDb: 0,
    lufsBefore: -Infinity,
    lufsAfter: -Infinity,
    truePeakBeforeDb: -Infinity,
    truePeakAfterDb: -Infinity,
    truePeakReductionDb: 0,
  };
  if (!channels || channels.length === 0 || sampleRate <= 0) return report;

  channels.forEach(sanitizeChannel);
  report.lufsBefore = measureLoudnessLUFS(channels, sampleRate);
  report.truePeakBeforeDb = measureTruePeakDb(channels, sampleRate);
  const isSilent = !Number.isFinite(report.truePeakBeforeDb) || report.truePeakBeforeDb < -80 || !Number.isFinite(report.lufsBefore) || report.lufsBefore < silenceLufs;
  if (isSilent) {
    report.lufsAfter = report.lufsBefore;
    report.truePeakAfterDb = report.truePeakBeforeDb;
    return report;
  }
  report.silent = false;

  let gainDb = targetLufs - report.lufsBefore;
  // Allow cuts as needed but never boost beyond maxBoostDb above source loudness.
  gainDb = Math.min(maxBoostDb, Math.max(-36, gainDb));
  report.gainDb = gainDb;

  if (Math.abs(gainDb) > 1e-4) {
    const linear = dbToLinear(gainDb);
    for (const ch of channels) {
      for (let i = 0; i < ch.length; i++) ch[i] *= linear;
    }
  }

  applyMicroFades(channels, sampleRate, microFadeMs);
  report.truePeakReductionDb = limitTruePeak(channels, sampleRate, ceilingDb);
  applyMicroFades(channels, sampleRate, Math.min(microFadeMs, 6));

  report.lufsAfter = measureLoudnessLUFS(channels, sampleRate);
  report.truePeakAfterDb = measureTruePeakDb(channels, sampleRate);
  return report;
}

/** Convenience wrapper for Web Audio AudioBuffer-like objects. */
export function masterAudioBuffer(
  buffer: ChannelBufferLike,
  options: MasterOptions = {}
): MasterReport {
  if (!buffer || buffer.numberOfChannels <= 0 || buffer.length <= 0) {
    return {
      silent: true,
      gainDb: 0,
      lufsBefore: -Infinity,
      lufsAfter: -Infinity,
      truePeakBeforeDb: -Infinity,
      truePeakAfterDb: -Infinity,
      truePeakReductionDb: 0,
    };
  }
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }
  return masterChannels(channels, buffer.sampleRate, options);
}
