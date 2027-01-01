import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => {
  type MockFrame = {
    timestamp: number;
    duration: number;
    canvas: { width: number; height: number };
  };
  const state = {
    frames: [] as MockFrame[],
    firstTimestamp: 0,
    canDecode: true,
    hasVideoTrack: true,
    hasAudioTrack: true,
    getCanvasError: null as Error | null,
    framesError: null as Error | null,
    sinkOptions: null as { poolSize?: number; alpha?: boolean } | null,
    inputDisposed: 0,
    generatorReturned: 0,
    getCanvasCalls: [] as number[],
    generatorStarts: [] as number[],
  };

  function frame(timestamp: number, duration = 0.5): MockFrame {
    return {
      timestamp,
      duration,
      canvas: { width: 64, height: 36 },
    };
  }

  return { state, frame };
});

vi.mock("mediabunny", () => {
  const { state } = mock;

  class Input {
    async getPrimaryVideoTrack() {
      if (!state.hasVideoTrack) return null;
      return {
        canDecode: async () => state.canDecode,
      };
    }
    async getPrimaryAudioTrack() {
      return state.hasAudioTrack ? { canDecode: async () => true } : null;
    }
    async getFirstTimestamp() {
      return state.firstTimestamp;
    }
    dispose() {
      state.inputDisposed++;
    }
  }

  class BlobSource {
    constructor(public blob: Blob) {}
  }

  class CanvasSink {
    constructor(_track: unknown, options: { poolSize?: number; alpha?: boolean }) {
      state.sinkOptions = options;
    }
    async getCanvas(timestamp: number) {
      state.getCanvasCalls.push(timestamp);
      if (state.getCanvasError) throw state.getCanvasError;
      let found: (typeof state.frames)[number] | null = null;
      for (const item of state.frames) {
        if (item.timestamp <= timestamp + 1e-9) found = item;
      }
      return found;
    }
    canvases(start: number) {
      state.generatorStarts.push(start);
      if (state.framesError) {
        return {
          async next() {
            throw state.framesError;
          },
          async return() {
            return { done: true, value: undefined };
          },
          [Symbol.asyncIterator]() {
            return this;
          },
        };
      }
      const items = state.frames.filter((item) => item.timestamp >= start - 1e-9);
      let index = 0;
      const generator = {
        async next() {
          if (index >= items.length) return { done: true, value: undefined };
          return { done: false, value: items[index++] };
        },
        async return() {
          state.generatorReturned++;
          index = items.length;
          return { done: true, value: undefined };
        },
        async throw(error: unknown) {
          throw error;
        },
        [Symbol.asyncIterator]() {
          return this;
        },
      };
      return generator;
    }
  }

  return {
    ALL_FORMATS: [],
    BlobSource,
    CanvasSink,
    Input,
  };
});

import { MediaReadError, VideoFrameReader, mayHaveAudio } from "@/lib/export/videoFrameSource";

function stubFetch(ok = true) {
  const fetchMock = vi.fn(async () => ({
    ok,
    blob: async () => new Blob(["video"]),
  }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("VideoFrameReader", () => {
  beforeEach(() => {
    const { state } = mock;
    state.frames = [];
    state.firstTimestamp = 0;
    state.canDecode = true;
    state.hasVideoTrack = true;
    state.hasAudioTrack = true;
    state.getCanvasError = null;
    state.framesError = null;
    state.sinkOptions = null;
    state.inputDisposed = 0;
    state.generatorReturned = 0;
    state.getCanvasCalls = [];
    state.generatorStarts = [];
    vi.unstubAllGlobals();
    stubFetch(true);
  });

  it("returns the frame on screen before target when starting inside the file", async () => {
    const { state, frame } = mock;
    state.firstTimestamp = 2;
    state.frames = [frame(2, 0.5), frame(2.5, 0.5), frame(3, 0.5)];
    stubFetch();

    const reader = await VideoFrameReader.open("blob:video");
    expect(reader).not.toBeNull();
    expect(state.sinkOptions).toEqual({ poolSize: 3, alpha: true });

    // Target lands between the first and second frames; the first is on screen.
    expect(await reader!.frameAt(0.2)).toBe(state.frames[0].canvas);
    expect(await reader!.frameAt(0.4)).toBe(state.frames[0].canvas);
    expect(await reader!.frameAt(0.6)).toBe(state.frames[1].canvas);
    expect(await reader!.frameAt(1.1)).toBe(state.frames[2].canvas);

    // Only the initial open seeks; playback then decodes forward.
    expect(state.getCanvasCalls).toEqual([2.2]);
    expect(state.generatorStarts).toEqual([2.2]);
    expect(state.inputDisposed).toBe(0);

    await reader!.dispose();
    expect(state.generatorReturned).toBe(1);
    expect(state.inputDisposed).toBe(1);
  });

  it("restarts on backward jumps and gaps larger than the restart threshold", async () => {
    const { state, frame } = mock;
    state.frames = [frame(0), frame(1), frame(2), frame(3), frame(4), frame(5)];

    const reader = await VideoFrameReader.open("blob:video");
    expect(await reader!.frameAt(0.1)).toBe(state.frames[0].canvas);
    expect(await reader!.frameAt(0.9)).toBe(state.frames[0].canvas);
    expect(await reader!.frameAt(1.1)).toBe(state.frames[1].canvas);

    // Forward jump beyond current duration + 2s restarts the iterator.
    expect(await reader!.frameAt(4.2)).toBe(state.frames[4].canvas);
    expect(await reader!.frameAt(4.9)).toBe(state.frames[4].canvas);
    expect(await reader!.frameAt(5.05)).toBe(state.frames[5].canvas);

    // Backward jump restarts too.
    expect(await reader!.frameAt(1.1)).toBe(state.frames[1].canvas);
    expect(state.getCanvasCalls).toEqual([0.1, 4.2, 1.1]);

    await reader!.dispose();
  });

  it("throws MediaReadError with the requested time when no frame can be read", async () => {
    const { state } = mock;
    const reader = await VideoFrameReader.open("blob:video");
    expect(reader).not.toBeNull();
    await expect(reader!.frameAt(1.25)).rejects.toThrow(MediaReadError);
    await expect(reader!.frameAt(1.25)).rejects.toThrow("1.25");
    await reader!.dispose();
  });

  it("throws MediaReadError when decoding fails and stops the reader", async () => {
    const { state, frame } = mock;
    state.frames = [frame(0)];
    state.framesError = new Error("decode boom");

    const reader = await VideoFrameReader.open("blob:video");
    await expect(reader!.frameAt(0.1)).rejects.toThrow(MediaReadError);
    await expect(reader!.frameAt(0.2)).rejects.toThrow("decode boom");
    await reader!.dispose();
  });

  it("returns null when the source cannot be fetched, has no video, or cannot decode", async () => {
    stubFetch(false);
    expect(await VideoFrameReader.open("blob:missing")).toBeNull();

    stubFetch(true);
    const { state } = mock;
    state.hasVideoTrack = false;
    expect(await VideoFrameReader.open("blob:no-video")).toBeNull();
    expect(state.inputDisposed).toBe(1);

    state.hasVideoTrack = true;
    state.canDecode = false;
    expect(await VideoFrameReader.open("blob:codec")).toBeNull();
    expect(state.inputDisposed).toBe(2);
  });
});

describe("mayHaveAudio", () => {
  beforeEach(() => {
    mock.state.hasAudioTrack = true;
    vi.unstubAllGlobals();
  });

  it("is false only when the file is confirmed to have no audio track", async () => {
    stubFetch(true);
    mock.state.hasAudioTrack = false;
    expect(await mayHaveAudio("blob:silent")).toBe(false);
    mock.state.hasAudioTrack = true;
    expect(await mayHaveAudio("blob:with-audio")).toBe(true);
  });

  it("is conservative when the file cannot be inspected", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network");
      })
    );
    expect(await mayHaveAudio("blob:broken")).toBe(true);
  });
});
