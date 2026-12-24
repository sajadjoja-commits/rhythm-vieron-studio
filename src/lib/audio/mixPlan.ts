/**
 * Shared preview/export audio mix plan helpers.
 *
 * Both the live preview (HTML audio + video elements) and the offline export
 * renderer compute gains, ducking and fades through these pure helpers so the
 * exported mix matches what the editor plays.
 */

export const MUSIC_DUCK_RATIO = 0.42;
export const DUCK_RAMP_DOWN_SEC = 0.14;
export const DUCK_RAMP_UP_SEC = 0.35;
export const MICRO_FADE_SEC = 0.012;
export const SPEECH_THRESHOLD_DB = -40;
export const MAX_TRACK_BOOST_DB = 12;
export const SILENCE_GATE_RMS_DB = -45;

export interface TimeInterval {
  start: number;
  end: number;
}

export interface GainPoint {
  time: number;
  value: number;
}

export interface ChannelSourceLike {
  numberOfChannels: number;
  sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

/**
 * Gentle RMS gain compensation towards a target level. Silence/noise floor is
 * left untouched; quiet usable audio can be boosted by up to `maxBoostDb`.
 */
export function computeNormalizedGain(
  measuredRmsDb: number,
  targetRmsDb: number = -19,
  maxBoostDb: number = MAX_TRACK_BOOST_DB,
  maxCutDb: number = -8.0
): number {
  if (!Number.isFinite(measuredRmsDb) || measuredRmsDb <= SILENCE_GATE_RMS_DB) return 1.0;
  const deltaDb = targetRmsDb - measuredRmsDb;
  const clampedDeltaDb = Math.max(maxCutDb, Math.min(maxBoostDb, deltaDb));
  return Math.pow(10, clampedDeltaDb / 20);
}

export interface SpeechDetectionOptions {
  thresholdDb?: number;
  frameMs?: number;
  hopMs?: number;
  minSpeechMs?: number;
  mergeGapMs?: number;
}

/**
 * Detects speech-only intervals in a source buffer, mapped onto the timeline.
 * Silent / non-speech passages produce no intervals, so music is never ducked
 * for the whole duration of a clip that has no speech.
 */
export function detectSpeechIntervals(
  buffer: ChannelSourceLike,
  sourceStartSec: number,
  sourceDurationSec: number,
  timelineStartSec: number,
  speed: number = 1,
  options: SpeechDetectionOptions = {}
): TimeInterval[] {
  if (!buffer || buffer.numberOfChannels <= 0 || buffer.sampleRate <= 0) return [];
  const thresholdDb = options.thresholdDb ?? SPEECH_THRESHOLD_DB;
  const frameMs = options.frameMs ?? 40;
  const hopMs = options.hopMs ?? 20;
  const minSpeechSec = (options.minSpeechMs ?? 100) / 1000;
  const mergeGapSec = (options.mergeGapMs ?? 160) / 1000;
  const effectiveSpeed = speed > 0 && Number.isFinite(speed) ? speed : 1;

  const sr = buffer.sampleRate;
  const channels: Float32Array[] = [];
  let bufferLength = Infinity;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    channels.push(data);
    if (data.length < bufferLength) bufferLength = data.length;
  }
  const startSample = Math.max(0, Math.min(bufferLength, Math.floor(sourceStartSec * sr)));
  const maxDurationSamples = Math.max(0, Math.min(bufferLength - startSample, Math.round(sourceDurationSec * sr)));
  if (maxDurationSamples <= 0) return [];

  const frameLen = Math.max(1, Math.round((frameMs / 1000) * sr));
  const hopLen = Math.max(1, Math.round((hopMs / 1000) * sr));
  const endSample = startSample + maxDurationSamples;
  const thresholdLin = thresholdDb <= -90 ? 0 : Math.pow(10, thresholdDb / 20);

  const rawSourceIntervals: TimeInterval[] = [];
  let activeStart: number | null = null;
  let activeEnd: number | null = null;

  for (let offset = startSample; offset + frameLen <= endSample; offset += hopLen) {
    let sumSquares = 0;
    for (const ch of channels) {
      for (let i = 0; i < frameLen; i++) {
        const v = ch[offset + i];
        sumSquares += v * v;
      }
    }
    const rms = Math.sqrt(sumSquares / (frameLen * channels.length));
    const isVoiced = rms >= thresholdLin;
    const frameStartSec = sourceStartSec + (offset - startSample) / sr;
    const frameEndSec = sourceStartSec + (offset + frameLen - startSample) / sr;
    if (isVoiced) {
      if (activeStart === null) {
        activeStart = frameStartSec;
      }
      activeEnd = frameEndSec;
    } else if (activeStart !== null && activeEnd !== null) {
      rawSourceIntervals.push({ start: activeStart, end: activeEnd });
      activeStart = null;
      activeEnd = null;
    }
  }
  if (activeStart !== null && activeEnd !== null) {
    rawSourceIntervals.push({ start: activeStart, end: activeEnd });
  }

  // Merge close intervals in timeline space, then drop very short blips.
  const timelineIntervals: TimeInterval[] = rawSourceIntervals
    .map((iv) => ({
      start: timelineStartSec + (iv.start - sourceStartSec) / effectiveSpeed,
      end: timelineStartSec + (iv.end - sourceStartSec) / effectiveSpeed,
    }))
    .map((iv) => ({
      start: Math.max(timelineStartSec, iv.start),
      end: Math.min(timelineStartSec + sourceDurationSec / effectiveSpeed, iv.end),
    }))
    .filter((iv) => iv.end > iv.start);

  const merged: TimeInterval[] = [];
  for (const iv of timelineIntervals) {
    const last = merged[merged.length - 1];
    if (last && iv.start - last.end <= mergeGapSec) {
      last.end = Math.max(last.end, iv.end);
    } else {
      merged.push({ ...iv });
    }
  }
  return merged.filter((iv) => iv.end - iv.start >= minSpeechSec);
}

export interface DuckOptions {
  duckRatio?: number;
  rampDownSec?: number;
  rampUpSec?: number;
}

/**
 * Returns the gain multiplier for a music/SFX track at a given timeline time
 * based on speech-only intervals (smooth ramps, never below duckRatio).
 */
export function computeDuckFactorAt(
  speechIntervals: TimeInterval[] | undefined,
  time: number,
  options: DuckOptions = {}
): number {
  if (!speechIntervals || speechIntervals.length === 0) return 1;
  const duckRatio = Math.max(0, Math.min(1, options.duckRatio ?? MUSIC_DUCK_RATIO));
  const rampDown = Math.max(0.001, options.rampDownSec ?? DUCK_RAMP_DOWN_SEC);
  const rampUp = Math.max(0.001, options.rampUpSec ?? DUCK_RAMP_UP_SEC);
  let factor = 1;
  for (const iv of speechIntervals) {
    if (time >= iv.end + rampUp || time <= iv.start - rampDown) continue;
    let local: number;
    if (time < iv.start) {
      local = 1 - (1 - duckRatio) * ((time - (iv.start - rampDown)) / rampDown);
    } else if (time <= iv.end) {
      local = duckRatio;
    } else {
      local = duckRatio + (1 - duckRatio) * ((time - iv.end) / rampUp);
    }
    local = Math.max(duckRatio, Math.min(1, local));
    if (local < factor) factor = local;
  }
  return factor;
}

export interface FadeOptions {
  fadeInSec?: number;
  fadeOutSec?: number;
  microFadeSec?: number;
}

/** Fade envelope for a placed track (user fades + click-free micro fades). */
export function computeFadeFactorAt(
  trackStart: number,
  trackEnd: number,
  time: number,
  options: FadeOptions = {}
): number {
  if (time <= trackStart || time >= trackEnd) return 0;
  const duration = Math.max(0.0001, trackEnd - trackStart);
  const fadeIn = Math.max(0, Math.min(options.fadeInSec ?? 0, duration / 2));
  const fadeOut = Math.max(0, Math.min(options.fadeOutSec ?? 0, duration / 2));
  const micro = Math.max(0, Math.min(options.microFadeSec ?? 0, duration / 4));
  let factor = 1;
  const elapsed = time - trackStart;
  const remaining = trackEnd - time;
  if (fadeIn > 0 && elapsed < fadeIn) factor = Math.min(factor, elapsed / fadeIn);
  if (fadeOut > 0 && remaining < fadeOut) factor = Math.min(factor, remaining / fadeOut);
  if (micro > 0) {
    if (elapsed < micro) factor = Math.min(factor, elapsed / micro);
    if (remaining < micro) factor = Math.min(factor, remaining / micro);
  }
  return Math.max(0, Math.min(1, factor));
}

/**
 * Maps speech intervals measured in source-media time onto the timeline for a
 * placed clip/track (speed-aware). Intervals outside the used range are dropped.
 */
export function mapSpeechIntervalsToTimeline(
  sourceIntervals: TimeInterval[],
  sourceStartSec: number,
  sourceDurationSec: number,
  timelineStartSec: number,
  speed: number = 1
): TimeInterval[] {
  if (!sourceIntervals || sourceIntervals.length === 0) return [];
  const effectiveSpeed = speed > 0 && Number.isFinite(speed) ? speed : 1;
  const sourceEnd = sourceStartSec + Math.max(0, sourceDurationSec);
  const timelineDuration = Math.max(0, sourceDurationSec) / effectiveSpeed;
  const out: TimeInterval[] = [];
  for (const iv of sourceIntervals) {
    const clampedStart = Math.max(sourceStartSec, iv.start);
    const clampedEnd = Math.min(sourceEnd, iv.end);
    if (clampedEnd <= clampedStart) continue;
    out.push({
      start: timelineStartSec + (clampedStart - sourceStartSec) / effectiveSpeed,
      end: timelineStartSec + (clampedEnd - sourceStartSec) / effectiveSpeed,
    });
  }
  return out.filter((iv) => iv.end > iv.start && iv.start < timelineStartSec + timelineDuration + 0.001);
}

/** Measures RMS level (dBFS) of an AudioBuffer-like source over an optional range. */
export function measureBufferRmsDb(
  buffer: ChannelSourceLike,
  startSec: number = 0,
  durationSec?: number
): number {
  if (!buffer || buffer.numberOfChannels <= 0 || buffer.sampleRate <= 0) return -Infinity;
  const sr = buffer.sampleRate;
  let minLength = Infinity;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const len = buffer.getChannelData(c).length;
    if (len < minLength) minLength = len;
  }
  if (!Number.isFinite(minLength) || minLength <= 0) return -Infinity;
  const start = Math.max(0, Math.min(minLength, Math.floor(startSec * sr)));
  const count =
    durationSec === undefined
      ? minLength - start
      : Math.max(0, Math.min(minLength - start, Math.round(durationSec * sr)));
  if (count <= 0) return -Infinity;
  let sumSquares = 0;
  let total = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c);
    const stride = count > 400000 ? 4 : 1;
    for (let i = start; i < start + count; i += stride) {
      const v = ch[i];
      if (Number.isFinite(v)) {
        sumSquares += v * v;
        total++;
      }
    }
  }
  if (total === 0) return -Infinity;
  const rms = Math.sqrt(sumSquares / total);
  if (rms <= 0) return -Infinity;
  return 20 * Math.log10(rms);
}

/**
 * Computes the live-preview gain for a placed track at a timeline time using
 * the same auto-level, fades and speech-only ducking plan as export.
 */
export function computePlacedTrackGain(params: {
  trackStart: number;
  trackEnd: number;
  volume: number;
  muted?: boolean;
  autoGain?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  microFadeSec?: number;
  isSpeechSource?: boolean;
  speechIntervals?: TimeInterval[];
  time: number;
}): number {
  const {
    trackStart,
    trackEnd,
    volume,
    muted = false,
    autoGain = 1,
    fadeInSec = 0,
    fadeOutSec = 0,
    microFadeSec = MICRO_FADE_SEC,
    isSpeechSource = false,
    speechIntervals,
    time,
  } = params;
  if (muted || volume <= 0 || trackEnd <= trackStart) return 0;
  const nominalGain = volume * autoGain;
  const duckPoints = buildDuckGainPoints({
    trackStart,
    trackEnd,
    nominalGain,
    speechIntervals: isSpeechSource ? undefined : speechIntervals,
  });
  const envelope = applyFadeEnvelope(duckPoints, {
    trackStart,
    trackEnd,
    fadeInSec,
    fadeOutSec,
    microFadeSec,
  });
  return Math.max(0, evaluateGainPointsAt(envelope, time));
}

/** Piecewise-linear lookup into a gain envelope produced by buildDuckGainPoints/applyFadeEnvelope. */
export function evaluateGainPointsAt(points: GainPoint[], time: number): number {
  return interpolateGainPoints(points, time);
}

/** Merges overlapping timeline intervals into sorted, plain intervals. */
export function mergeIntervals(intervals: TimeInterval[], mergeGapSec: number = 0.02): TimeInterval[] {
  if (!intervals || intervals.length === 0) return [];
  const sorted = intervals
    .filter((iv) => iv.end > iv.start)
    .slice()
    .sort((a, b) => a.start - b.start);
  const merged: TimeInterval[] = [];
  for (const iv of sorted) {
    const last = merged[merged.length - 1];
    if (last && iv.start <= last.end + mergeGapSec) {
      last.end = Math.max(last.end, iv.end);
    } else {
      merged.push({ start: iv.start, end: iv.end });
    }
  }
  return merged;
}

/**
 * Builds piecewise-linear ducking gain points for a placed track.
 */
export function buildDuckGainPoints(params: {
  trackStart: number;
  trackEnd: number;
  nominalGain: number;
  speechIntervals?: TimeInterval[];
  duckRatio?: number;
  rampDownSec?: number;
  rampUpSec?: number;
}): GainPoint[] {
  const { trackStart, trackEnd, nominalGain, speechIntervals } = params;
  const duckRatio = params.duckRatio ?? MUSIC_DUCK_RATIO;
  const rampDown = params.rampDownSec ?? DUCK_RAMP_DOWN_SEC;
  const rampUp = params.rampUpSec ?? DUCK_RAMP_UP_SEC;
  if (trackEnd <= trackStart) return [];
  if (!speechIntervals || speechIntervals.length === 0) {
    return [{ time: trackStart, value: nominalGain }];
  }
  const times = new Set<number>([trackStart, trackEnd]);
  const add = (t: number) => {
    if (t > trackStart + 0.004 && t < trackEnd - 0.004) times.add(t);
  };
  for (const iv of speechIntervals) {
    if (iv.end <= trackStart || iv.start >= trackEnd) continue;
    add(Math.max(trackStart, iv.start - rampDown));
    add(Math.max(trackStart, iv.start));
    add(Math.min(trackEnd, iv.end));
    add(Math.min(trackEnd, iv.end + rampUp));
  }
  const sorted = Array.from(times).sort((a, b) => a - b);
  const points: GainPoint[] = [];
  for (const t of sorted) {
    const value = nominalGain * computeDuckFactorAt(sorted.length ? speechIntervals : [], t, {
      duckRatio,
      rampDownSec: rampDown,
      rampUpSec: rampUp,
    });
    const last = points[points.length - 1];
    if (last && Math.abs(last.time - t) <= 0.004) {
      last.value = value;
    } else {
      points.push({ time: t, value });
    }
  }
  return points;
}

function interpolateGainPoints(points: GainPoint[], time: number): number {
  if (points.length === 0) return 0;
  if (time <= points[0].time) return points[0].value;
  const last = points[points.length - 1];
  if (time >= last.time) return last.value;
  for (let i = 1; i < points.length; i++) {
    const b = points[i];
    if (time <= b.time) {
      const a = points[i - 1];
      const span = b.time - a.time;
      if (span <= 1e-6) return b.value;
      return a.value + ((b.value - a.value) * (time - a.time)) / span;
    }
  }
  return last.value;
}

/**
 * Merges ducking points with fade envelopes (user fades + micro fades).
 */
export function applyFadeEnvelope(
  points: GainPoint[],
  params: {
    trackStart: number;
    trackEnd: number;
    fadeInSec?: number;
    fadeOutSec?: number;
    microFadeSec?: number;
  }
): GainPoint[] {
  const { trackStart, trackEnd, fadeInSec = 0, fadeOutSec = 0, microFadeSec = 0 } = params;
  if (trackEnd <= trackStart) return [];
  const basePoints = points.length > 0 ? points : [{ time: trackStart, value: 1 }];
  const duration = trackEnd - trackStart;
  const fIn = Math.max(0, Math.min(fadeInSec, duration / 2));
  const fOut = Math.max(0, Math.min(fadeOutSec, duration / 2));
  const micro = Math.max(0, Math.min(microFadeSec, duration / 4));
  const times = new Set<number>([trackStart, trackEnd]);
  const add = (t: number) => {
    if (t > trackStart + 0.004 && t < trackEnd - 0.004) times.add(t);
  };
  for (const p of basePoints) add(p.time);
  if (fIn > 0) {
    add(trackStart + fIn);
  }
  if (fOut > 0) {
    add(trackEnd - fOut);
  }
  if (micro > 0) {
    add(trackStart + micro);
    add(trackEnd - micro);
  }
  const sorted = Array.from(times).sort((a, b) => a - b);
  const out: GainPoint[] = [];
  for (const t of sorted) {
    const duckValue = interpolateGainPoints(basePoints, t);
    const fade = computeFadeFactorAt(trackStart, trackEnd, t, {
      fadeInSec: fadeInSec,
      fadeOutSec: fadeOutSec,
      microFadeSec: microFadeSec,
    });
    const value = duckValue * fade;
    const last = out[out.length - 1];
    if (last && Math.abs(last.time - t) <= 0.004) {
      last.value = value;
    } else {
      out.push({ time: t, value });
    }
  }
  return out;
}
