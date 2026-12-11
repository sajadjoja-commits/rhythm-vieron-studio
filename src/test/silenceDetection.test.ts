import { afterEach, describe, expect, it, vi } from "vitest";
import { detectSilenceCutPoints, detectSilenceSegments } from "@/lib/videoUtils";

const SAMPLE_RATE = 1000;

function makeBuffer(channels: Float32Array[]): AudioBuffer {
  return {
    sampleRate: SAMPLE_RATE,
    length: channels[0].length,
    duration: channels[0].length / SAMPLE_RATE,
    numberOfChannels: channels.length,
    getChannelData: (index: number) => channels[index],
  } as unknown as AudioBuffer;
}

function installAudioContext(buffer: AudioBuffer) {
  class FakeAudioContext {
    decodeAudioData = (_data: ArrayBuffer, resolve: (b: AudioBuffer) => void) => {
      resolve(buffer);
    };
    close = vi.fn(async () => {});
  }
  (window as any).AudioContext = FakeAudioContext;
}

function fakeFile(): File {
  return {
    name: "clip.wav",
    type: "audio/wav",
    arrayBuffer: async () => new ArrayBuffer(8),
  } as unknown as File;
}

function sine(len: number, amplitude = 0.5): Float32Array {
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) out[i] = Math.sin((i / 20) * Math.PI) * amplitude;
  return out;
}

describe("detectSilenceSegments", () => {
  afterEach(() => {
    delete (window as any).AudioContext;
    vi.restoreAllMocks();
  });

  it("finds a silent gap on the audio channel even when another channel is silent", async () => {
    const len = SAMPLE_RATE * 5; // 5s
    const left = new Float32Array(len);
    const right = new Float32Array(len);
    right.set(sine(SAMPLE_RATE * 2), 0);
    right.set(sine(SAMPLE_RATE * 2), SAMPLE_RATE * 3);
    installAudioContext(makeBuffer([left, right]));

    const file = fakeFile();
    const segments = await detectSilenceSegments(file, {
      thresholdDb: -42,
      minSilenceMs: 300,
      paddingMs: 0,
    });

    expect(segments).toHaveLength(1);
    expect(segments[0].start).toBeCloseTo(2, 1);
    expect(segments[0].end).toBeCloseTo(3, 1);
  });

  it("trims leading and trailing silence to the media edges", async () => {
    const len = SAMPLE_RATE * 4;
    const audio = new Float32Array(len);
    audio.set(sine(SAMPLE_RATE), SAMPLE_RATE); // 1s..2s audible
    installAudioContext(makeBuffer([audio]));

    const file = fakeFile();
    const segments = await detectSilenceSegments(file, {
      thresholdDb: -42,
      minSilenceMs: 200,
      paddingMs: 70,
    });

    expect(segments).toHaveLength(2);
    expect(segments[0].start).toBe(0);
    expect(segments[0].end).toBeCloseTo(0.93, 1); // 1s minus padding
    expect(segments[1].start).toBeCloseTo(2.07, 1); // 2s plus padding
    expect(segments[1].end).toBeCloseTo(4, 1);
  });

  it("keeps the legacy cut-point API as silent-range midpoints", async () => {
    const len = SAMPLE_RATE * 4;
    const audio = new Float32Array(len);
    audio.set(sine(len), 0);
    const silenceStart = SAMPLE_RATE * 1.5;
    const silenceEnd = SAMPLE_RATE * 2.5;
    audio.fill(0, silenceStart, silenceEnd);
    installAudioContext(makeBuffer([audio]));

    const file = fakeFile();
    const cuts = await detectSilenceCutPoints(file, { minSilenceMs: 200, paddingMs: 0 });

    expect(cuts).toHaveLength(1);
    expect(cuts[0]).toBeCloseTo(2, 1);
  });
});

