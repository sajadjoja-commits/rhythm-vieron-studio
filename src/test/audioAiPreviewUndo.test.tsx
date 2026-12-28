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

const mediaMock = vi.hoisted(() => ({
  media: [] as any[],
  clips: [] as any[],
  overlays: [] as any[],
  audioBeats: [] as any[],
  audioTracks: [] as any[],
  addAudioTrack: vi.fn(),
  updateAudioTrack: vi.fn(),
  removeAudioTrack: vi.fn(),
  setClips: vi.fn(),
}));
vi.mock("@/context/MediaContext", () => ({
  useMedia: () => ({
    media: mediaMock.media,
    clips: mediaMock.clips,
    overlays: mediaMock.overlays,
    audioTracks: mediaMock.audioTracks,
    setClips: mediaMock.setClips,
    addFiles: vi.fn(),
    addAudioTrack: mediaMock.addAudioTrack,
    updateAudioTrack: mediaMock.updateAudioTrack,
    removeAudioTrack: mediaMock.removeAudioTrack,
    splitClipsAtBeats: vi.fn(),
    audioBeats: mediaMock.audioBeats,
    setAudioBeats: vi.fn(),
    selectedAudioTrackId: "track-1",
    setSelectedAudioTrackId: vi.fn(),
    videoMuted: false,
    setVideoMuted: vi.fn(),
    videoVolume: 1,
    setVideoVolume: vi.fn(),
    videoAudioFx: "none",
    setVideoAudioFx: vi.fn(),
    totalDuration: 30,
  }),
}));

const aiMock = vi.hoisted(() => ({
  execute: vi.fn(),
  getPlugin: vi.fn(),
  cacheGet: vi.fn(),
  cacheSet: vi.fn(),
  recordJob: vi.fn(),
}));
vi.mock("@/ai", () => ({
  aiManager: {
    cache: {
      generateHash: vi.fn(() => "hash_test"),
      get: aiMock.cacheGet,
      set: aiMock.cacheSet,
      delete: vi.fn(),
    },
  },
  aiRuntime: {
    historyManager: {
      getHistory: () => [],
      recordJob: aiMock.recordJob,
    },
    progressManager: {
      createProgress: vi.fn(),
      subscribe: () => () => {},
      updateProgress: vi.fn(),
    },
  },
  aiPlugins: {
    getPlugin: aiMock.getPlugin,
  },
}));

import MusicPanel from "@/components/editor/MusicPanel";

async function openAudioTools() {
  render(<MusicPanel open={true} onClose={() => {}} currentTime={2} />);
  fireEvent.click(screen.getByText("AI Audio"));
  await waitFor(() => expect(screen.getByText("Voice & Audio Noise Reduction")).toBeInTheDocument());
}

async function runFirstAudioTool() {
  const buttons = screen.getAllByRole("button", { name: /Apply AI Tool/i });
  fireEvent.click(buttons[0]);
}

describe("AI audio tools preview, apply and undo", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("vireon:lang", "en");
    mediaMock.audioTracks = [
      {
        id: "track-1",
        name: "Original Voice",
        url: "blob:original-track",
        file: new File([new Uint8Array([1, 2, 3])], "voice.wav", { type: "audio/wav" }),
        start: 0,
        offset: 0,
        duration: 20,
        sourceDuration: 20,
        volume: 1,
        muted: false,
        fx: "none",
        kind: "music",
      },
    ];
    mediaMock.addAudioTrack.mockReset();
    mediaMock.addAudioTrack.mockImplementation(() => "new-track-id");
    mediaMock.updateAudioTrack.mockReset();
    mediaMock.removeAudioTrack.mockReset();
    aiMock.execute.mockReset();
    aiMock.getPlugin.mockReset();
    aiMock.cacheGet.mockReset();
    aiMock.cacheGet.mockReturnValue(null);
    aiMock.cacheSet.mockReset();
    aiMock.recordJob.mockReset();
    aiMock.getPlugin.mockReturnValue({ execute: aiMock.execute });
    toastMock.success.mockReset();
    toastMock.error.mockReset();
    toastMock.info.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("stages the denoise result for preview instead of overwriting the track, then applies and undoes", async () => {
    aiMock.execute.mockImplementation(async (_action: string, _payload: any, options: any) => {
      options?.onProgress?.({ progress: 0.5, message: "Cleaning spectrum..." });
      return {
        success: true,
        providerUsed: "local-worker",
        data: {
          enhancedAudioUrlOrBase64: "data:audio/wav;base64,PROCESSED",
          processedAudioUrlOrBase64: "data:audio/wav;base64,PROCESSED",
          metrics: { noiseReductionDb: 6.4, processingTimeMs: 1200, isLocalExecution: true },
        },
      };
    });

    await openAudioTools();
    await runFirstAudioTool();

    await waitFor(() => expect(screen.getByTestId("audio-ai-preview-bar")).toBeInTheDocument());
    // Non-destructive until the user explicitly chooses an action.
    expect(mediaMock.updateAudioTrack).not.toHaveBeenCalled();
    const audio = screen.getByTestId("audio-ai-preview-audio") as HTMLAudioElement;
    expect(audio.getAttribute("src")).toBe("data:audio/wav;base64,PROCESSED");
    expect(screen.getByTestId("audio-ai-preview-bar")).toHaveTextContent("6.4 dB");
    expect(screen.getByTestId("ai-tool-outcome")).toHaveTextContent("6.4 dB noise-floor drop");

    fireEvent.click(screen.getByTestId("audio-ai-apply-track"));
    expect(mediaMock.updateAudioTrack).toHaveBeenCalledWith("track-1", {
      url: "data:audio/wav;base64,PROCESSED",
    });
    expect(screen.queryByTestId("audio-ai-preview-bar")).not.toBeInTheDocument();
    expect(screen.getByTestId("audio-ai-undo-bar")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("audio-ai-undo-button"));
    expect(mediaMock.updateAudioTrack).toHaveBeenLastCalledWith("track-1", {
      url: "blob:original-track",
    });
    expect(screen.queryByTestId("audio-ai-undo-bar")).not.toBeInTheDocument();
  });

  it("lets the user pick a stem to preview and apply as a new track, with undo removing it", async () => {
    aiMock.execute.mockResolvedValue({
      success: true,
      providerUsed: "local-worker",
      data: {
        enhancedAudioUrlOrBase64: "data:audio/wav;base64,VOCALS",
        stems: {
          vocals: "data:audio/wav;base64,VOCALS",
          instrumental: "data:audio/wav;base64,INSTRUMENTAL",
          drums: "data:audio/wav;base64,DRUMS",
        },
        metrics: { noiseReductionDb: 0, isLocalExecution: true },
      },
    });

    await openAudioTools();
    await runFirstAudioTool();
    await waitFor(() => expect(screen.getByTestId("audio-ai-preview-bar")).toBeInTheDocument());

    expect(screen.queryByTestId("audio-ai-source-vocals")).not.toBeInTheDocument();
    expect(screen.getByTestId("audio-ai-source-instrumental")).toBeInTheDocument();
    expect(screen.getByTestId("audio-ai-source-drums")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("audio-ai-source-instrumental"));
    expect(screen.getByTestId("audio-ai-preview-audio").getAttribute("src")).toBe(
      "data:audio/wav;base64,INSTRUMENTAL"
    );

    fireEvent.click(screen.getByTestId("audio-ai-add-track"));
    expect(mediaMock.addAudioTrack).toHaveBeenCalledTimes(1);
    expect(mediaMock.addAudioTrack.mock.calls[0][0].url).toBe("data:audio/wav;base64,INSTRUMENTAL");
    expect(mediaMock.updateAudioTrack).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("audio-ai-undo-button"));
    expect(mediaMock.removeAudioTrack).toHaveBeenCalledWith("new-track-id");
  });

  it("does not overwrite the track when the engine reports no noise worth cleaning", async () => {
    aiMock.execute.mockResolvedValue({
      success: true,
      providerUsed: "local-worker",
      data: {
        enhancedAudioUrlOrBase64: "data:audio/wav;base64,SAME",
        unchanged: true,
        message: "لم تُكتشف ضوضاء تستحق التنقية",
        metrics: { noiseReductionDb: 0, isLocalExecution: true },
      },
    });

    await openAudioTools();
    await runFirstAudioTool();

    await waitFor(() => expect(screen.getByTestId("ai-tool-outcome")).toHaveTextContent("لم تُكتشف ضوضاء تستحق التنقية"));
    expect(screen.queryByTestId("audio-ai-preview-bar")).not.toBeInTheDocument();
    expect(mediaMock.updateAudioTrack).not.toHaveBeenCalled();
    expect(aiMock.cacheSet).not.toHaveBeenCalled();
  });

  it("offers a 4-stem mode and sends stemsCount to the audio plugin", async () => {
    aiMock.execute.mockResolvedValue({
      success: true,
      providerUsed: "local-worker",
      data: {
        enhancedAudioUrlOrBase64: "data:audio/wav;base64,VOCALS",
        stems: { vocals: "data:audio/wav;base64,VOCALS", instrumental: "data:audio/wav;base64,INST" },
        metrics: { noiseReductionDb: 0, isLocalExecution: true },
      },
    });

    await openAudioTools();
    fireEvent.click(screen.getByTestId("stems-count-4"));
    // Second audio card = Vocal & Music Isolation
    const buttons = screen.getAllByRole("button", { name: /Apply AI Tool/i });
    fireEvent.click(buttons[1]);

    await waitFor(() => expect(aiMock.execute).toHaveBeenCalledTimes(1));
    const payload = aiMock.execute.mock.calls[0][1];
    expect(aiMock.execute.mock.calls[0][0]).toBe("separate");
    expect(payload.stemsCount).toBe(4);
    expect(payload.separationMode).toBe("extract-vocals");
  });
});
