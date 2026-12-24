import { describe, it, expect } from "vitest";
import {
  measureLoudnessLUFS,
  measureTruePeakDb,
  masterChannels,
  masterAudioBuffer,
  applyMicroFades,
  MASTER_TARGET_LUFS,
  TRUE_PEAK_CEILING_DB,
  MAX_LOUDNESS_BOOST_DB,
} from "@/lib/audio/loudness";
import {
  computeNormalizedGain,
  detectSpeechIntervals,
  mapSpeechIntervalsToTimeline,
  measureBufferRmsDb,
  computeDuckFactorAt,
  buildDuckGainPoints,
  applyFadeEnvelope,
  computePlacedTrackGain,
  evaluateGainPointsAt,
  mergeIntervals,
  MUSIC_DUCK_RATIO,
  DUCK_RAMP_DOWN_SEC,
  DUCK_RAMP_UP_SEC,
} from "@/lib/audio/mixPlan";
import { getPreviewAutoGain } from "@/lib/audio/previewAudioAnalysis";
import { placeAddButtonOppositePlayhead } from "@/lib/editorAddButton";

function sine(
  length: number,
  sampleRate: number,
  freq: number,
  amplitude: number
): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = Math.sin((2 * Math.PI * freq * i) / sampleRate) * amplitude;
  }
  return out;
}

function fakeBuffer(channels: Float32Array[], sampleRate: number) {
  return {
    numberOfChannels: channels.length,
    length: channels[0].length,
    sampleRate,
    duration: channels[0].length / sampleRate,
    getChannelData: (c: number) => channels[c],
  };
}

describe("Shared mastering (LUFS / true peak / limiter)", () => {
  it("measures loudness monotonically and reports silence as -Infinity", () => {
    const sr = 44100;
    const n = sr; // 1s
    const quiet = measureLoudnessLUFS([sine(n, sr, 1000, 0.05)], sr);
    const loud = measureLoudnessLUFS([sine(n, sr, 1000, 0.5)], sr);
    expect(Number.isFinite(quiet)).toBe(true);
    expect(Number.isFinite(loud)).toBe(true);
    expect(loud - quiet).toBeGreaterThan(18);
    expect(loud - quiet).toBeLessThan(22);
    expect(measureLoudnessLUFS([new Float32Array(n)], sr)).toBe(-Infinity);
  });

  it("measures inter-sample true peak in dBTP", () => {
    const sr = 44100;
    const peakDb = measureTruePeakDb([sine(sr, sr, 1000, 0.5)], sr);
    expect(peakDb).toBeGreaterThan(-7);
    expect(peakDb).toBeLessThan(-5.5);
  });

  it("normalizes to -14 LUFS, enforces -1 dBTP and preserves stereo + duration", () => {
    const sr = 44100;
    const n = sr;
    const left = sine(n, sr, 440, 0.12);
    const right = sine(n, sr, 660, 0.06);
    const leftRmsBefore = measureBufferRmsDb(fakeBuffer([left], sr));
    const rightRmsBefore = measureBufferRmsDb(fakeBuffer([right], sr));
    const report = masterChannels([left, right], sr);
    expect(report.silent).toBe(false);
    expect(left.length).toBe(n);
    expect(right.length).toBe(n);
    expect(Math.abs(report.lufsAfter - MASTER_TARGET_LUFS)).toBeLessThan(2.5);
    expect(report.truePeakAfterDb).toBeLessThanOrEqual(TRUE_PEAK_CEILING_DB + 0.1);
    // Stereo-linked gain preserves the L/R balance (no channel collapse).
    const leftRmsAfter = measureBufferRmsDb(fakeBuffer([left], sr));
    const rightRmsAfter = measureBufferRmsDb(fakeBuffer([right], sr));
    expect(leftRmsAfter - rightRmsAfter).toBeCloseTo(leftRmsBefore - rightRmsBefore, 0);
  });

  it("caps automatic boost at +12 dB and never boosts silence", () => {
    const sr = 44100;
    const n = sr;
    const quiet = sine(n, sr, 440, 0.004);
    const report = masterChannels([quiet], sr);
    expect(report.silent).toBe(false);
    expect(report.gainDb).toBeCloseTo(MAX_LOUDNESS_BOOST_DB, 2);
    expect(report.lufsAfter).toBeLessThan(-30);

    const silent = new Float32Array(n);
    const silentReport = masterChannels([silent], sr);
    expect(silentReport.silent).toBe(true);
    expect(silentReport.gainDb).toBe(0);
    expect(silent.every((v) => v === 0)).toBe(true);
  });

  it("limits hot signals under the -1 dBTP true-peak ceiling", () => {
    const sr = 44100;
    const n = sr;
    const hot = sine(n, sr, 997, 0.96);
    const report = masterChannels([hot], sr, { targetLufs: -14, ceilingDb: -1 });
    expect(report.silent).toBe(false);
    expect(report.truePeakAfterDb).toBeLessThanOrEqual(-0.85);
    expect(report.truePeakReductionDb).toBeGreaterThanOrEqual(0);
  });

  it("applies click-free micro-fades at both ends", () => {
    const ch = new Float32Array(1000).fill(1);
    applyMicroFades([ch], 1000, 4);
    expect(ch[0]).toBe(0);
    expect(ch[ch.length - 1]).toBe(0);
    expect(ch[2]).toBeCloseTo(0.5, 5);
    expect(ch[500]).toBe(1);
    expect(ch[997]).toBeCloseTo(0.5, 5);
  });

  it("masterAudioBuffer wraps planar buffers and keeps channel count/length", () => {
    const sr = 44100;
    const buf = fakeBuffer([sine(sr, sr, 440, 0.1), sine(sr, sr, 440, 0.1)], sr);
    const report = masterAudioBuffer(buf, { targetLufs: -14 });
    expect(report.silent).toBe(false);
    expect(buf.numberOfChannels).toBe(2);
    expect(buf.length).toBe(sr);
    expect(Math.abs(report.lufsAfter - -14)).toBeLessThan(2.5);
  });
});

describe("Shared mix plan (auto gain, speech-only ducking, fades)", () => {
  it("auto-normalizes up to +12 dB and leaves silence at unity", () => {
    expect(computeNormalizedGain(-30, -20, 12, -7)).toBeCloseTo(Math.pow(10, 10 / 20), 4);
    // Wants +24 dB, capped at +12 dB.
    expect(computeNormalizedGain(-44, -20, 12, -7)).toBeCloseTo(Math.pow(10, 12 / 20), 4);
    // Noise-floor / silence gate stays at unity.
    expect(computeNormalizedGain(-45.5, -20, 12, -7)).toBe(1);
    expect(computeNormalizedGain(-Infinity, -20, 12, -7)).toBe(1);
    expect(computeNormalizedGain(-2, -20, 12, -6)).toBeCloseTo(Math.pow(10, -6 / 20), 4);
  });

  it("adds preview auto gain using shared loudness rules", () => {
    const gain = getPreviewAutoGain(
      {
        url: "blob:a",
        duration: 5,
        sampleRate: 44100,
        channels: 1,
        rmsDb: -30,
        lufs: -30,
        speechSourceIntervals: [],
      },
      -20,
      -7.5
    );
    expect(gain).toBeCloseTo(Math.pow(10, 10 / 20), 4);
    expect(getPreviewAutoGain(null)).toBe(1);
  });

  it("detects speech-only ranges and maps them onto the timeline with speed/offset", () => {
    const sr = 1000;
    const n = 4000; // 4s
    const ch = new Float32Array(n);
    // Speech-like energy only between 1s and 3s.
    const talk = sine(2000, sr, 25, 0.5);
    ch.set(talk, 1000);
    const buf = fakeBuffer([ch], sr);

    const intervals = detectSpeechIntervals(buf, 0, 4, 0, 1);
    expect(intervals.length).toBe(1);
    expect(intervals[0].start).toBeGreaterThan(0.9);
    expect(intervals[0].start).toBeLessThan(1.15);
    expect(intervals[0].end).toBeGreaterThan(2.85);
    expect(intervals[0].end).toBeLessThan(3.15);

    // All-silent / non-speech source produces no speech intervals.
    expect(detectSpeechIntervals(fakeBuffer([new Float32Array(n)], sr), 0, 4, 0, 1)).toEqual([]);

    // Speed 2 compresses 4s source to 2s timeline and maps at timelineStart 10s.
    const mapped = detectSpeechIntervals(buf, 0, 4, 10, 2);
    expect(mapped.length).toBe(1);
    expect(mapped[0].start).toBeGreaterThanOrEqual(10.4);
    expect(mapped[0].start).toBeLessThanOrEqual(10.6);
    expect(mapped[0].end).toBeGreaterThanOrEqual(11.4);
    expect(mapped[0].end).toBeLessThanOrEqual(11.6);

    // Source range mapping helper clips to the used window.
    const clipped = mapSpeechIntervalsToTimeline([{ start: 1, end: 3 }], 2, 1, 5, 1);
    expect(clipped).toEqual([{ start: 5, end: 6 }]);
    expect(mapSpeechIntervalsToTimeline([], 0, 4, 0)).toEqual([]);
  });

  it("computes smooth speech-only ducking with ramps and never ducks without speech", () => {
    const speech = [{ start: 5, end: 7 }];
    expect(computeDuckFactorAt(undefined, 5.5)).toBe(1);
    expect(computeDuckFactorAt([], 5.5)).toBe(1);
    // Just before speech: half-way down the down-ramp.
    const halfway = computeDuckFactorAt(speech, 5 - DUCK_RAMP_DOWN_SEC / 2);
    expect(halfway).toBeCloseTo(1 - (1 - MUSIC_DUCK_RATIO) / 2, 4);
    // Inside speech: full duck ratio.
    expect(computeDuckFactorAt(speech, 6)).toBeCloseTo(MUSIC_DUCK_RATIO, 4);
    // Half-way through the release ramp.
    const releasing = computeDuckFactorAt(speech, 7 + DUCK_RAMP_UP_SEC / 2);
    expect(releasing).toBeCloseTo(MUSIC_DUCK_RATIO + (1 - MUSIC_DUCK_RATIO) / 2, 4);
    // Far outside speech: unity.
    expect(computeDuckFactorAt(speech, 12)).toBe(1);
  });

  it("builds gain points, applies fades/micro-fades and preserves the speech boost-skip rule", () => {
    const speech = [{ start: 2, end: 4 }];
    const points = buildDuckGainPoints({
      trackStart: 0,
      trackEnd: 10,
      nominalGain: 0.8,
      speechIntervals: speech,
    });
    expect(points.length).toBeGreaterThan(1);
    expect(evaluateGainPointsAt(points, 0)).toBeCloseTo(0.8, 4);
    expect(evaluateGainPointsAt(points, 3)).toBeCloseTo(0.8 * MUSIC_DUCK_RATIO, 4);
    expect(evaluateGainPointsAt(points, 10)).toBeCloseTo(0.8, 4);

    const env = applyFadeEnvelope(points, {
      trackStart: 0,
      trackEnd: 10,
      fadeInSec: 1,
      fadeOutSec: 1,
      microFadeSec: 0.012,
    });
    expect(evaluateGainPointsAt(env, 0)).toBe(0);
    expect(evaluateGainPointsAt(env, 10)).toBe(0);
    expect(evaluateGainPointsAt(env, 0.5)).toBeGreaterThan(0.1);
    expect(evaluateGainPointsAt(env, 0.5)).toBeLessThan(0.5);
    expect(evaluateGainPointsAt(env, 9.5)).toBeLessThan(0.5);

    // Music ducks during speech, boosted by auto gain.
    const musicGain = computePlacedTrackGain({
      trackStart: 0,
      trackEnd: 10,
      volume: 0.5,
      autoGain: 2,
      isSpeechSource: false,
      speechIntervals: speech,
      time: 3,
    });
    expect(musicGain).toBeCloseTo(0.5 * 2 * MUSIC_DUCK_RATIO, 4);

    // Voice tracks are speech sources themselves and must not duck.
    const voiceGain = computePlacedTrackGain({
      trackStart: 0,
      trackEnd: 10,
      volume: 0.5,
      autoGain: 2,
      isSpeechSource: true,
      speechIntervals: speech,
      time: 3,
    });
    expect(voiceGain).toBeCloseTo(0.5 * 2, 4);

    expect(
      computePlacedTrackGain({
        trackStart: 0,
        trackEnd: 10,
        volume: 1,
        muted: true,
        time: 3,
      })
    ).toBe(0);
  });

  it("merges overlapping speech intervals and measures buffer RMS", () => {
    expect(
      mergeIntervals([
        { start: 0, end: 1 },
        { start: 1.01, end: 2 },
        { start: 3, end: 4 },
      ])
    ).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 4 },
    ]);
    const sr = 1000;
    const quiet = sine(sr, sr, 25, 0.01);
    const rms = measureBufferRmsDb(fakeBuffer([quiet], sr));
    expect(rms).toBeGreaterThan(-44);
    expect(rms).toBeLessThan(-39);
    expect(measureBufferRmsDb(fakeBuffer([new Float32Array(sr)], sr))).toBe(-Infinity);
  });
});

describe("Timeline add-media (+) button placement", () => {
  it("sits opposite (left of) the playhead with a farther gap", () => {
    const placement = placeAddButtonOppositePlayhead({ playheadPx: 400, totalPx: 2000 });
    expect(placement.side).toBe("left");
    expect(placement.left).toBe(400 - 74 - 44);
    expect(placement.gapToPlayhead).toBe(74);
  });

  it("flips to the right with the same wider gap near the timeline start", () => {
    const placement = placeAddButtonOppositePlayhead({ playheadPx: 10, totalPx: 2000 });
    expect(placement.side).toBe("right");
    expect(placement.left).toBe(10 + 74);
    expect(placement.gapToPlayhead).toBeGreaterThanOrEqual(74);
  });

  it("clamps inside the timeline bounds and preserves gap far from cursor", () => {
    const placement = placeAddButtonOppositePlayhead({ playheadPx: 1990, totalPx: 2000 });
    expect(placement.side).toBe("left");
    expect(placement.gapToPlayhead).toBeGreaterThanOrEqual(50);
    expect(placement.left).toBeGreaterThanOrEqual(0);
  });
});
