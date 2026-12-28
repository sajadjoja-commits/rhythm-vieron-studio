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
vi.mock("@/lib/autoMontage", () => ({ runAutoMontage: vi.fn() }));
vi.mock("@/lib/videoUtils", () => ({ detectSilenceSegments: vi.fn() }));
vi.mock("@/services/caption/CaptionService", () => ({
  captionService: { transcribe: vi.fn() },
}));
vi.mock("@/lib/builtinMusic", () => ({ BUILTIN_TRACKS: [] }));

const mediaMock = vi.hoisted(() => {
  const file = (name: string) => new File(["x"], name, { type: "video/mp4" });
  const media = [
    { id: "v1", name: "street.mp4", type: "video", url: "blob:v1", size: 1, duration: 12, width: 1920, height: 1080, file: file("street.mp4") },
    { id: "v2", name: "city.mp4", type: "video", url: "blob:v2", size: 1, duration: 10, width: 1920, height: 1080, file: file("city.mp4") },
  ];
  return {
    media,
    clips: [{ id: "c1", mediaId: "v1", in: 0, out: 5, speed: 1 }],
    captions: [] as any[],
    overlays: [] as any[],
    audioTracks: [] as any[],
    setClips: vi.fn(),
    setFilters: vi.fn(),
    setVfx: vi.fn(),
    setOverlays: vi.fn(),
    setCaptions: vi.fn(),
    setCaptionStyle: vi.fn(),
    setAudioTracks: vi.fn(),
    undo: vi.fn(),
  };
});
vi.mock("@/context/MediaContext", () => ({
  useMedia: () => mediaMock,
}));

const runDirectorMock = vi.hoisted(() => vi.fn());
vi.mock("@/services/agent/executor", () => ({ runDirector: runDirectorMock }));

import AgentPanel from "@/components/editor/AgentPanel";
import { AGENT_CHAT_STORAGE_KEY } from "@/services/agent/chat";
import { applyPlanOverrides, planAgent } from "@/services/agent/plan";

describe("AgentPanel local chat, editable plan and clarifications", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("vireon:lang", "ar");
    mediaMock.setClips.mockReset();
    mediaMock.setFilters.mockReset();
    mediaMock.setVfx.mockReset();
    mediaMock.setOverlays.mockReset();
    mediaMock.setCaptions.mockReset();
    mediaMock.setCaptionStyle.mockReset();
    mediaMock.setAudioTracks.mockReset();
    mediaMock.undo.mockReset();
    runDirectorMock.mockReset();
    toastMock.success.mockReset();
    toastMock.error.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it("clarifies, edits the plan, runs with overrides, persists chat and offers follow-ups", async () => {
    runDirectorMock.mockImplementation(async (input: any) => {
      const plan = applyPlanOverrides(
        planAgent(input.media, input.prompt),
        input.planOverrides,
        { media: input.media }
      );
      return {
        output: {
          summary: { mediaCount: 2, videoCount: 2, imageCount: 0, audioCount: 0, totalVideoSec: 22, longestVideoSec: 12, shortVideos: 0, lowResolution: 0, portraitSources: 0 },
          clips: [],
          captions: [],
          overlays: [],
          filters: [],
          brollInserted: 0,
          silenceRemoved: 0,
          captionsCreated: 0,
          sourcesTranscribed: 0,
          filtersApplied: 0,
          transitionsApplied: 0,
          speedApplied: 0,
          titlesCreated: 0,
          motionApplied: 0,
          shapesApplied: 0,
          zoomApplied: 0,
          keyframesApplied: 0,
          openExport: false,
          messages: { ar: "طبقت المونتاج المطلوب", en: "Applied the requested cut" },
          warnings: [],
          understanding: { analyzed: false, sampleCount: 0, sourceCount: 0, energyPoints: [], reason: "no_video" },
        },
        plan,
      };
    });

    render(<AgentPanel open={true} onClose={() => {}} onApplyAspect={() => {}} onOpenExport={() => {}} />);

    const input = screen.getByTestId("agent-prompt-input") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "سوي لي مونتاج" } });

    await waitFor(() => expect(screen.getByTestId("agent-clarifying-questions")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("clarify-duration-15"));
    await waitFor(() => expect(input.value).toContain("15 ثانية"));
    expect(screen.queryByTestId("clarify-duration-15")).not.toBeInTheDocument();

    // Plan preview exposes explainable decisions and lets the user disable a step.
    expect(screen.getByTestId("agent-explain-decisions")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("agent-step-toggle-captions")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("agent-step-toggle-captions"));
    await waitFor(() => expect(screen.getByText(/معطّلة يدويًا/)).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("agent-send-button"));
    await waitFor(() => expect(runDirectorMock).toHaveBeenCalledTimes(1));
    const callArg = runDirectorMock.mock.calls[0][0];
    expect(callArg.prompt).toContain("15 ثانية");
    expect(callArg.planOverrides.disabledStepIds).toContain("captions");

    await waitFor(() => expect(screen.getByTestId("agent-chat-history")).toBeInTheDocument());
    expect(screen.getByTestId("agent-chat-history")).toHaveTextContent("سوي لي مونتاج");
    expect(screen.getByTestId("agent-chat-history")).toHaveTextContent("طبقت المونتاج المطلوب");
    expect(screen.getByTestId("agent-followup-suggestions")).toBeInTheDocument();
    expect(localStorage.getItem(AGENT_CHAT_STORAGE_KEY)).toContain("طبقت المونتاج المطلوب");

    // Picking a follow-up suggestion starts a contextual follow-up draft.
    const musicFollowUp = screen.getAllByTestId("agent-followup-suggestion").find((b) =>
      b.textContent?.includes("بدون موسيقى")
    );
    expect(musicFollowUp).toBeTruthy();
    fireEvent.click(musicFollowUp!);
    await waitFor(() => expect(input.value).toBe("بدون موسيقى"));
    expect(screen.getByText("متابعة للطلب السابق")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("agent-chat-clear"));
    await waitFor(() => expect(screen.queryByTestId("agent-chat-history")).not.toBeInTheDocument());
    expect(localStorage.getItem(AGENT_CHAT_STORAGE_KEY)).not.toContain("طبقت المونتاج المطلوب");
  });
});
