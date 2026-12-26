import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const mockToast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: mockToast }));
vi.mock("@/lib/soundFx", () => ({ playSfx: vi.fn() }));

const nativeFlags = vi.hoisted(() => ({
  isNative: vi.fn(() => true),
  convertFileSrc: vi.fn((p: string) => `capacitor://localhost/_capacitor_file_${p}`),
}));

vi.mock("@/lib/native", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/native")>();
  return {
    ...actual,
    Capacitor: {
      ...(actual as any).Capacitor,
      isNativePlatform: nativeFlags.isNative,
      convertFileSrc: nativeFlags.convertFileSrc,
    },
  };
});

const detectSilenceMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/videoUtils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/videoUtils")>();
  return {
    ...actual,
    detectSilenceSegments: detectSilenceMock,
  };
});

import { resolveMediaSource, fetchMediaArrayBuffer } from "@/lib/mediaInput";
import { AudioSourceResolver } from "@/ai/audio/AudioSourceResolver";
import { transcribeLocally } from "@/lib/localTranscribe";
import CameraScreen from "@/components/CameraScreen";
import ClipThumbnails from "@/components/editor/ClipThumbnails";

function stubCanvas() {
  const ctx = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "createLinearGradient" || prop === "createRadialGradient") {
          return () => ({ addColorStop: () => {} });
        }
        if (prop === "getImageData") return () => ({ data: new Uint8ClampedArray(4) });
        if (prop === "canvas") return { width: 200, height: 112 };
        return () => {};
      },
      set() {
        return true;
      },
    }
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as any);
}

describe("mediaInput native handles and honest empty/no-source errors", () => {
  beforeEach(() => {
    nativeFlags.isNative.mockReturnValue(true);
    nativeFlags.convertFileSrc.mockImplementation(
      (p: string) => `capacitor://localhost/_capacitor_file_${p}`
    );
    vi.clearAllMocks();
  });

  it("resolves Android zero-RAM files with nativePath to a fetchable local URL", () => {
    const synthetic = {
      size: 4096,
      arrayBuffer: vi.fn(async () => new ArrayBuffer(0)),
      nativePath: "/data/user/0/com.vireon.ai/files/clip.mp4",
    };
    const resolved = resolveMediaSource(synthetic as any);
    expect(resolved).toBe(
      "capacitor://localhost/_capacitor_file_/data/user/0/com.vireon.ai/files/clip.mp4"
    );

    const mediaItem = {
      file: {
        size: 4096,
        arrayBuffer: vi.fn(async () => new ArrayBuffer(0)),
        nativePath: "/storage/emulated/0/video.mp4",
      },
      url: "http://localhost/clip.mp4",
    };
    expect(resolveMediaSource(mediaItem as any)).toBe(
      "capacitor://localhost/_capacitor_file_/storage/emulated/0/video.mp4"
    );
  });

  it("rejects empty files and missing sources with coded errors", async () => {
    await expect(fetchMediaArrayBuffer(new Blob([]))).rejects.toMatchObject({
      code: "empty_media",
    });
    await expect(fetchMediaArrayBuffer(null)).rejects.toMatchObject({
      code: "no_source",
    });
  });
});

describe("AudioSourceResolver clip offsets and native handles", () => {
  it("maps a placed clip to its real timeline start, source offset and duration", () => {
    const resolver = AudioSourceResolver.getInstance();
    const clips: any[] = [
      { id: "c1", mediaId: "m1", in: 0, out: 4, speed: 1 },
      { id: "c2", mediaId: "m2", in: 1, out: 6, speed: 2, processedAudioUrl: "blob:audio2" },
    ];
    const media: any[] = [
      { id: "m1", type: "image", url: "blob:img" },
      {
        id: "m2",
        type: "video",
        url: "blob:video2",
        nativePath: "/data/clip2.mp4",
        file: { nativeUri: "/data/clip2.mp4" },
      },
    ];
    const resolved = resolver.resolve({
      clips,
      selectedClipId: "c2",
      media,
      audioTracks: [],
      overlays: [],
    } as any);
    expect(resolved).not.toBeNull();
    expect(resolved!.type).toBe("clip-video-audio");
    expect(resolved!.start).toBeCloseTo(4, 3);
    expect(resolved!.offset).toBe(1);
    expect(resolved!.duration).toBeCloseTo(2.5, 3);
    expect(resolved!.nativePath).toBe("/data/clip2.mp4");
    expect(resolved!.nativeUri).toBe("/data/clip2.mp4");
    expect(resolved!.url).toBe("blob:audio2");
  });

  it("selects the clip under the playhead, falling back to last past the end and first before the start", () => {
    const resolver = AudioSourceResolver.getInstance();
    const clips: any[] = [
      { id: "c1", mediaId: "m1", in: 0, out: 4, speed: 1 },
      { id: "c2", mediaId: "m2", in: 0, out: 6, speed: 2 },
      { id: "c3", mediaId: "m3", in: 0, out: 2, speed: 1 },
    ];
    const media: any[] = [
      { id: "m1", type: "video", url: "blob:v1" },
      { id: "m2", type: "video", url: "blob:v2" },
      { id: "m3", type: "video", url: "blob:v3" },
    ];
    const base = { clips, media, audioTracks: [], overlays: [] } as any;

    const atStart = resolver.resolve({ ...base, currentTime: 1 });
    expect(atStart?.associatedClipId).toBe("c1");
    expect(atStart?.start).toBeCloseTo(0, 3);

    const atSecond = resolver.resolve({ ...base, currentTime: 5 });
    expect(atSecond?.associatedClipId).toBe("c2");
    expect(atSecond?.start).toBeCloseTo(4, 3);
    expect(atSecond?.duration).toBeCloseTo(3, 3);

    const atThird = resolver.resolve({ ...base, currentTime: 7.5 });
    expect(atThird?.associatedClipId).toBe("c3");
    expect(atThird?.start).toBeCloseTo(7, 3);

    const pastEnd = resolver.resolve({ ...base, currentTime: 500 });
    expect(pastEnd?.associatedClipId).toBe("c3");

    const beforeStart = resolver.resolve({ ...base, currentTime: -1 });
    expect(beforeStart?.associatedClipId).toBe("c1");

    const explicit = resolver.resolve({ ...base, currentTime: 1, selectedClipId: "c2" });
    expect(explicit?.associatedClipId).toBe("c2");
  });
});

describe("Local caption transcription error reporting", () => {
  it("reports a coded no_source error instead of returning empty success", async () => {
    await expect(transcribeLocally({} as any)).rejects.toMatchObject({
      code: "no_source",
    });
  });

  it("reports a coded decode_error error for unreadable audio", async () => {
    delete (window as any).AudioContext;
    delete (window as any).webkitAudioContext;
    await expect(transcribeLocally(new Blob([new Uint8Array([1, 2, 3])]))).rejects.toMatchObject({
      code: "decode_error",
    });
  });
});

describe("CameraScreen lifecycle, errors and capture readiness", () => {
  beforeEach(() => {
    localStorage.setItem("vireon:lang", "en");
    vi.clearAllMocks();
    stubCanvas();
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows a loading state while opening and can recover from an error with Try Again", async () => {
    let rejectFirst: (e: any) => void = () => {};
    const first = new Promise((_res, rej) => {
      rejectFirst = rej;
    });
    const stream = {
      getTracks: () => [],
      getVideoTracks: () => [],
      getAudioTracks: () => [],
    };
    const getUserMedia = vi
      .fn()
      .mockImplementationOnce(() => first)
      .mockResolvedValueOnce(stream);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });

    render(<CameraScreen onClose={() => {}} />);
    expect(screen.getByText(/Starting camera/i)).toBeInTheDocument();

    rejectFirst({ name: "NotFoundError" });
    await waitFor(() => {
      expect(screen.getByText(/No camera was found on this device/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Try Again/i }));
    await waitFor(() => {
      expect(screen.queryByText(/Starting camera/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/No camera was found/i)).not.toBeInTheDocument();
    });
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });

  it("stops a stale stream that resolves after unmount or a newer request", async () => {
    const stop = vi.fn();
    let resolveMedia: (s: any) => void = () => {};
    const pending = new Promise((res) => {
      resolveMedia = res;
    });
    const getUserMedia = vi.fn().mockReturnValueOnce(pending);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });

    const { unmount } = render(<CameraScreen onClose={() => {}} />);
    unmount();
    resolveMedia({ getTracks: () => [{ stop }] });
    await waitFor(() => {
      expect(stop).toHaveBeenCalledTimes(1);
    });
  });

  it("refuses to capture while no frame is ready and does not open a blank preview", async () => {
    const stream = {
      getTracks: () => [],
      getVideoTracks: () => [],
      getAudioTracks: () => [],
    };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn().mockResolvedValue(stream) },
    });

    const { container } = render(<CameraScreen onClose={() => {}} />);
    await waitFor(() => {
      expect(screen.getByTitle(/Portrait Vignette Frame/i)).toBeInTheDocument();
    });
    const stillStarting = screen.queryByText(/Starting camera/i);
    expect(stillStarting).not.toBeInTheDocument();

    const shutter = container.querySelector("button.w-20.h-20") as HTMLButtonElement;
    expect(shutter).toBeTruthy();
    fireEvent.click(shutter);
    expect(mockToast.error).toHaveBeenCalledWith(expect.stringMatching(/still starting/i));
  });
});

describe("ClipThumbnails frozen layout during trim interactions", () => {
  const media: any = {
    id: "m1",
    type: "image",
    url: "blob:thumb-image",
    mediaRevision: 0,
  };
  const makeClip = (input: number, out: number): any => ({
    id: "c1",
    mediaId: "m1",
    in: input,
    out,
  });

  it("keeps fixed slot width when the clip is resized while interacting", async () => {
    // 400px wide -> 6 tier slots (300..699 range)
    const { container, rerender } = render(
      <ClipThumbnails clip={makeClip(0, 4)} media={media} pxPerSec={100} isInteracting={false} />
    );
    let imgs = container.querySelectorAll("img");
    expect(imgs.length).toBe(6);
    const initialSlot = (imgs[0] as HTMLElement).style.width;
    expect(initialSlot).toBe(`${400 / 6}px`);

    // Trim hand drags out: duration shrinks to 2.5s while isInteracting is true.
    rerender(
      <ClipThumbnails clip={makeClip(0, 2.5)} media={media} pxPerSec={100} isInteracting={true} />
    );
    imgs = container.querySelectorAll("img");
    expect(imgs.length).toBe(6);
    expect((imgs[0] as HTMLElement).style.width).toBe(initialSlot);
    expect((imgs[0] as HTMLElement).style.minWidth).toBe(initialSlot);
    expect((imgs[0] as HTMLElement).style.maxWidth).toBe(initialSlot);

    // Releasing the interaction recomputes slots for the new 250px width (3 slots, < 300px).
    rerender(
      <ClipThumbnails clip={makeClip(0, 2.5)} media={media} pxPerSec={100} isInteracting={false} />
    );
    await waitFor(() => {
      imgs = container.querySelectorAll("img");
      expect(imgs.length).toBe(3);
    });
    expect((imgs[0] as HTMLElement).style.width).toBe(`${250 / 3}px`);
  });
});

describe("SmartCutOverlay is free and honest", () => {
  const setClips = vi.fn();
  const setCaptions = vi.fn((fn: any) => (typeof fn === "function" ? fn([]) : fn));
  const setOverlays = vi.fn((fn: any) => (typeof fn === "function" ? fn([]) : fn));
  const setAudioTracks = vi.fn((fn: any) => (typeof fn === "function" ? fn([]) : fn));
  const setFilters = vi.fn((fn: any) => (typeof fn === "function" ? fn([]) : fn));
  const setVfx = vi.fn((fn: any) => (typeof fn === "function" ? fn([]) : fn));
  const mediaStub = {
    clips: [
      { id: "c1", mediaId: "m1", in: 0, out: 4, speed: 1 },
      { id: "c2", mediaId: "m2", in: 0, out: 2, speed: 1 },
    ],
    captions: [],
    overlays: [],
    filters: [],
    vfx: [],
    audioTracks: [],
    setClips,
    setCaptions,
    setOverlays,
    setFilters,
    setVfx,
    setAudioTracks,
    getMediaById: (id: string) => {
      if (id === "m1" || id === "m2") return { id, name: id, type: "video", url: `blob:${id}` };
      return undefined;
    },
  };

  beforeEach(() => {
    localStorage.setItem("vireon:lang", "en");
    vi.clearAllMocks();
  });

  it("uses the real silence analysis without any paywall and trims the silent range", async () => {
    vi.resetModules();
    vi.doMock("@/context/MediaContext", async (importOriginal) => {
      const actual = await importOriginal<typeof import("@/context/MediaContext")>();
      return { ...actual, useMedia: () => mediaStub };
    });
    detectSilenceMock.mockReset();
    // m1 has silence 1..2s; m2 has no silence.
    detectSilenceMock
      .mockResolvedValueOnce([{ start: 1, end: 2 }])
      .mockResolvedValueOnce([]);

    const SmartCut = (await import("@/components/editor/SmartCutOverlay")).default;
    const { container } = render(<SmartCut open onClose={() => {}} />);
    // Config screen has only one primary analyze button.
    const runButton = container.querySelector("button.w-full.py-3") as HTMLButtonElement;
    expect(runButton).toBeTruthy();
    fireEvent.click(runButton);

    await waitFor(() => {
      expect(setClips).toHaveBeenCalledTimes(1);
    });
    expect(detectSilenceMock).toHaveBeenCalledTimes(2);
    const nextClips = setClips.mock.calls[0][0] as any[];
    // 0..1 and 2..4 survive from c1, c2 unchanged.
    expect(nextClips.length).toBe(3);
    expect(nextClips[0]).toMatchObject({ id: "c1", in: 0, out: 1 });
    expect(nextClips[1]).toMatchObject({ in: 2, out: 4 });
    expect(nextClips[2]).toMatchObject({ id: "c2" });
    expect(mockToast.success).toHaveBeenCalled();
    expect(mockToast.error).not.toHaveBeenCalled();
    expect(document.querySelector("input[placeholder*='TX']")).toBeNull();
  });

  it("surfaces an honest error when every analysis fails instead of fabricating cuts", async () => {
    vi.resetModules();
    vi.doMock("@/context/MediaContext", async (importOriginal) => {
      const actual = await importOriginal<typeof import("@/context/MediaContext")>();
      return { ...actual, useMedia: () => mediaStub };
    });
    detectSilenceMock.mockReset();
    detectSilenceMock.mockRejectedValue(new Error("decode failed"));

    const SmartCut = (await import("@/components/editor/SmartCutOverlay")).default;
    const { container } = render(<SmartCut open onClose={() => {}} />);
    const runButton = container.querySelector("button.w-full.py-3") as HTMLButtonElement;
    fireEvent.click(runButton);

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        expect.stringMatching(/Could not analyze the audio/i)
      );
    });
    expect(setClips).not.toHaveBeenCalled();
  });
});
