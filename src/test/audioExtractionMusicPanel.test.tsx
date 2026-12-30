import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/lib/soundFx", () => ({ playSfx: vi.fn() }));

const nativeFlags = vi.hoisted(() => ({
  isNative: vi.fn(() => false),
  convertFileSrc: vi.fn((p: string) => `capacitor://localhost/_capacitor_file_${p}`),
  pickVideo: vi.fn(),
}));
vi.mock("@/lib/native", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    Capacitor: {
      ...(actual.Capacitor || {}),
      isNativePlatform: nativeFlags.isNative,
      convertFileSrc: nativeFlags.convertFileSrc,
    },
  };
});
vi.mock("@/services/nativeMediaPlugin", () => ({
  getNativeMediaPlugin: () => ({ pickVideo: nativeFlags.pickVideo }),
}));

const idbMock = vi.hoisted(() => {
  const map = new Map<string, any>();
  return {
    map,
    idbPut: vi.fn(async (store: string, key: any, val: any) => {
      map.set(`${store}:${key}`, val);
    }),
    idbGet: vi.fn(async (store: string, key: any) => map.get(`${store}:${key}`)),
    idbDel: vi.fn(async (store: string, key: any) => {
      map.delete(`${store}:${key}`);
    }),
  };
});
vi.mock("@/lib/idbStore", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    idbPut: idbMock.idbPut,
    idbGet: idbMock.idbGet,
    idbDel: idbMock.idbDel,
  };
});
vi.mock("@/lib/audioLibrary", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    getAudioDuration: vi.fn(async () => 12.5),
  };
});

const mediaMock = vi.hoisted(() => ({
  media: [] as any[],
  audioTracks: [] as any[],
  addAudioTrack: vi.fn(),
}));
vi.mock("@/context/MediaContext", () => ({
  useMedia: () => ({
    media: mediaMock.media,
    clips: [],
    overlays: [],
    audioTracks: mediaMock.audioTracks,
    setClips: vi.fn(),
    addFiles: vi.fn(),
    addAudioTrack: mediaMock.addAudioTrack,
    updateAudioTrack: vi.fn(),
    splitClipsAtBeats: vi.fn(),
    audioBeats: [],
    setAudioBeats: vi.fn(),
    selectedAudioTrackId: null,
    setSelectedAudioTrackId: vi.fn(),
    videoMuted: false,
    setVideoMuted: vi.fn(),
    videoVolume: 1,
    setVideoVolume: vi.fn(),
    videoAudioFx: "none",
    setVideoAudioFx: vi.fn(),
    totalDuration: 0,
  }),
}));

import MusicPanel from "@/components/editor/MusicPanel";

function makeAudioBuffer(length: number, sampleRate = 48000) {
  return {
    length,
    sampleRate,
    numberOfChannels: 1,
    getChannelData: () => {
      const data = new Float32Array(length);
      data.fill(0.25);
      return data;
    },
  } as unknown as AudioBuffer;
}

function installAudioContext() {
  const decode = vi.fn(async (_buffer: ArrayBuffer) => makeAudioBuffer(100, 48000));
  class FakeAudioContext {
    decodeAudioData = (buffer: ArrayBuffer) => decode(buffer);
    close = vi.fn(async () => {});
  }
  (window as any).AudioContext = FakeAudioContext;
  return decode;
}

describe("MusicPanel phone video picker and explicit library save", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("vireon:lang", "en");
    idbMock.map.clear();
    idbMock.idbPut.mockClear();
    nativeFlags.isNative.mockReturnValue(false);
    nativeFlags.pickVideo.mockReset();
    mediaMock.audioTracks = [];
    mediaMock.addAudioTrack.mockClear();
    mediaMock.media = [
      {
        id: "v1",
        name: "timeline-clip.mp4",
        type: "video",
        url: "blob:timeline-video",
        duration: 5,
        file: new File([new Uint8Array([1, 2, 3])], "timeline-clip.mp4", { type: "video/mp4" }),
      },
    ];
    toastMock.success.mockClear();
    toastMock.error.mockClear();
    toastMock.info.mockClear();
    if (typeof URL.createObjectURL !== "function") {
      Object.defineProperty(URL, "createObjectURL", {
        writable: true,
        value: vi.fn(() => `blob:music-panel-${Math.random().toString(36).slice(2)}`),
      });
    } else {
      vi.spyOn(URL, "createObjectURL").mockImplementation(
        () => `blob:music-panel-${Math.random().toString(36).slice(2)}`
      );
    }
    if (typeof URL.revokeObjectURL !== "function") {
      Object.defineProperty(URL, "revokeObjectURL", { writable: true, value: vi.fn() });
    } else {
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    }
    installAudioContext();
  });

  afterEach(() => {
    cleanup();
    delete (window as any).AudioContext;
    vi.restoreAllMocks();
  });

  it("offers a web video input for phone-stored videos and extracts to timeline without auto-saving", async () => {
    render(<MusicPanel open={true} onClose={() => {}} currentTime={3} />);

    expect(screen.getByText("Video from phone gallery")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Video from phone gallery"));

    const input = document.querySelector('[data-testid="music-video-picker-input"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.accept).toBe("video/*");

    const video = new File([new Uint8Array([1, 2, 3, 4])], "phone-clip.mp4", { type: "video/mp4" });
    fireEvent.change(input, { target: { files: [video] } });

    await waitFor(() => expect(mediaMock.addAudioTrack).toHaveBeenCalledTimes(1));
    const added = mediaMock.addAudioTrack.mock.calls[0][0];
    expect(added.name).toBe("Audio from phone-clip");
    expect(added.kind).toBe("video-audio");
    expect(added.start).toBe(3);
    expect(added.duration).toBe(12.5);
    expect(added.file.name).toBe("phone-clip-audio.wav");

    expect(toastMock.success).toHaveBeenCalledWith(
      "Audio extracted from phone-clip.mp4 — added to timeline"
    );
    expect(JSON.parse(localStorage.getItem("vireon_custom_music_library") || "[]")).toHaveLength(0);
    expect(idbMock.idbPut).not.toHaveBeenCalled();
    expect(screen.getByTestId("pending-extracted-bar")).toHaveTextContent(
      "1 extracted track ready"
    );

    fireEvent.click(screen.getByRole("button", { name: /Save to library/i }));

    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith("Saved 1 extracted track to your library")
    );
    const stored = JSON.parse(localStorage.getItem("vireon_extracted_audio_library_v1") || "[]");
    expect(stored).toHaveLength(1);
    expect(stored[0].source).toBe("extracted");
    expect(stored[0].sourceVideoName).toBe("phone-clip.mp4");
    expect(localStorage.getItem("vireon_custom_music_library") || "[]").toBe("[]");
    expect(idbMock.idbPut).toHaveBeenCalledTimes(1);
    expect(idbMock.idbPut).toHaveBeenCalledWith(
      "files",
      expect.stringMatching(/^extracted-audio:extract-/),
      expect.any(File)
    );
    expect(screen.queryByTestId("pending-extracted-bar")).not.toBeInTheDocument();

    // The saved track appears in the dedicated extracted-audio library, not the music list.
    await waitFor(() => expect(screen.getByTestId("extracted-audio-list")).toBeInTheDocument());
    expect(screen.getByTestId("extracted-audio-list")).toHaveTextContent("Audio from phone-clip");

    fireEvent.click(screen.getByTestId("music-library-tab"));
    expect(screen.getByTestId("music-library-list")).not.toHaveTextContent("Audio from phone-clip");
  });

  it("uses the native video picker on Android and still requires explicit save", async () => {
    nativeFlags.isNative.mockReturnValue(true);
    nativeFlags.pickVideo.mockResolvedValue({
      success: true,
      files: [
        {
          path: "/storage/emulated/0/Movies/phone-native.mp4",
          webPath: "capacitor://localhost/_capacitor_file_/storage/emulated/0/Movies/phone-native.mp4",
          name: "phone-native.mp4",
          size: 4,
          mimeType: "video/mp4",
        },
      ],
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    } as any);

    render(<MusicPanel open={true} onClose={() => {}} currentTime={0} />);

    fireEvent.click(screen.getByText("Video from phone gallery"));

    await waitFor(() => expect(nativeFlags.pickVideo).toHaveBeenCalledWith({ multiple: false }));
    await waitFor(() => expect(mediaMock.addAudioTrack).toHaveBeenCalledTimes(1));
    expect(mediaMock.addAudioTrack.mock.calls[0][0].name).toBe("Audio from phone-native");
    expect(JSON.parse(localStorage.getItem("vireon_custom_music_library") || "[]")).toHaveLength(0);
    expect(screen.getByTestId("pending-extracted-bar")).toBeInTheDocument();
  });
});
