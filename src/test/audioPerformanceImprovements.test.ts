import { describe, expect, it, vi } from "vitest";
import { audioBufferToWavBlob, audioBufferToWavBlobAsync } from "@/lib/extractVideoAudio";
import { AudioSourceResolver } from "@/ai/audio/AudioSourceResolver";
import {
  calculateNoiseFloorReductionDb,
  calculateNoiseFloorReductionFromBeforeDb,
  calculateQuietestWindowsRmsDb,
} from "@/ai/audio/engines/NoiseReductionEngine";

function makeAudioBuffer(length: number, sampleRate = 48000, channels = 1): AudioBuffer {
  const channelData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) {
    const data = new Float32Array(length);
    for (let i = 0; i < length; i++) data[i] = Math.sin((i + c) * 0.01) * 0.5;
    channelData.push(data);
  }
  return {
    length,
    sampleRate,
    numberOfChannels: channels,
    duration: length / sampleRate,
    getChannelData: (c: number) => channelData[c],
  } as unknown as AudioBuffer;
}

async function readBlob(blob: Blob): Promise<ArrayBuffer> {
  return await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

describe("audio extraction performance helpers", () => {
  it("chunked WAV encoding yields, reports progress, and matches the synchronous encoder byte-for-byte", async () => {
    const buffer = makeAudioBuffer(2500, 48000, 2);
    const syncBlob = audioBufferToWavBlob(buffer);
    const syncBytes = new Uint8Array(await readBlob(syncBlob));

    const progress: number[] = [];
    const asyncBlob = await audioBufferToWavBlobAsync(
      buffer,
      (p) => progress.push(p),
      512
    );
    const asyncBytes = new Uint8Array(await readBlob(asyncBlob));

    expect(asyncBlob.size).toBe(syncBlob.size);
    expect(asyncBlob.type).toBe("audio/wav");
    expect(Array.from(asyncBytes)).toEqual(Array.from(syncBytes));
    expect(progress.length).toBeGreaterThan(1);
    expect(progress[progress.length - 1]).toBe(100);
  });

  it("passes full audio/video sources straight to the DSP engines without a WAV re-encode round-trip", async () => {
    const resolver = AudioSourceResolver.getInstance();

    const track = await resolver.prepareAudioForProcessing({
      type: "audio-track",
      sourceId: "a1",
      name: "song",
      url: "blob:already-audio",
      start: 0,
      duration: 42,
      offset: 0,
    });
    expect(track.audioUrl).toBe("blob:already-audio");
    expect(track.audioBlob).toBeNull();
    expect(track.duration).toBe(42);

    const clip = await resolver.prepareAudioForProcessing({
      type: "clip-video-audio",
      sourceId: "c1",
      name: "clip",
      url: "blob:video-clip",
      start: 0,
      duration: 8,
      offset: 0,
    });
    expect(clip.audioUrl).toBe("blob:video-clip");
    expect(clip.audioBlob).toBeNull();
  });

  it("measures noise-floor reduction consistently when the pre-transfer metric is reused", () => {
    const sampleRate = 8000;
    const before = new Float32Array(sampleRate);
    const after = new Float32Array(sampleRate);
    let seed = 12345;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0xffffffff;
    };
    for (let i = 0; i < sampleRate; i++) {
      before[i] = (rand() - 0.5) * 0.5;
      after[i] = before[i] * 0.15;
    }

    const beforeDb = calculateQuietestWindowsRmsDb(before, sampleRate, 50, 0.1);
    const expected = calculateNoiseFloorReductionDb(before, after, sampleRate);
    const actual = calculateNoiseFloorReductionFromBeforeDb(beforeDb, after, sampleRate);

    expect(actual).toBe(expected);
    expect(actual).toBeGreaterThan(0);
  });
});
