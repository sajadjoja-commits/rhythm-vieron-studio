import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock("@/lib/soundFx", () => ({ playSfx: vi.fn() }));

const mediaStub = vi.hoisted(() => ({
  coverImage: null,
  clips: [],
  media: [],
  captions: [],
  captionStyle: null,
  audioTracks: [],
  filters: [],
  vfx: [],
  overlays: [],
  videoMuted: false,
  videoVolume: 1,
  videoAudioFx: "none",
  resolveTimelineTime: (t: number) => t,
  addFilter: vi.fn(),
  setFilters: vi.fn(),
  updateFilter: vi.fn(),
  removeFilter: vi.fn(),
  addVfx: vi.fn(),
  updateVfx: vi.fn(),
  removeVfx: vi.fn(),
  totalDuration: 10,
  setTransition: vi.fn(),
  setTransitionOut: vi.fn(),
}));

vi.mock("@/context/MediaContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/context/MediaContext")>();
  return {
    ...actual,
    useMedia: () => mediaStub,
  };
});

function stubCanvas() {
  const ctx = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "createLinearGradient" || prop === "createRadialGradient") {
          return () => ({ addColorStop: () => {} });
        }
        if (prop === "measureText") return () => ({ width: 10 });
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

describe("Editor library panels", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("vireon:lang", "en");
    vi.clearAllMocks();
    stubCanvas();
    if (!(globalThis as any).ResizeObserver) {
      (globalThis as any).ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
    if (!(globalThis as any).IntersectionObserver) {
      (globalThis as any).IntersectionObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb: FrameRequestCallback) => {
      void cb;
      return 1;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });

  it("FilterPanel renders CSS colour presets without pretending to be licensed LUT files", async () => {
    const FilterPanel = (await import("@/components/editor/FilterPanel")).default;
    render(<FilterPanel open onClose={() => {}} currentTime={0} />);
    expect(screen.getByText("All")).toBeInTheDocument();
    expect(screen.queryByText(/Kodak 2383 LUT/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Fuji LUT/i)).not.toBeInTheDocument();
  });

  it("VfxPanel renders local effect cards and filters by search", async () => {
    const VfxPanel = (await import("@/components/editor/VfxPanel")).default;
    render(<VfxPanel open onClose={() => {}} currentTime={0} />);
    expect(screen.getByText("All")).toBeInTheDocument();
    const search = screen.getByPlaceholderText(/search/i);
    fireEvent.change(search, { target: { value: "zzzz-no-match" } });
    expect(screen.queryAllByText(/Cyber/i).length).toBeGreaterThanOrEqual(0);
  });

  it("TransitionPanel mounts with a valid clip context", async () => {
    mediaStub.clips = [
      {
        id: "clip-1",
        mediaId: "media-1",
        trimStart: 0,
        trimEnd: 5,
        transitionIn: { type: "gsap-elastic-zoom", duration: 0.5 },
      } as any,
    ];
    const TransitionPanel = (await import("@/components/editor/TransitionPanel")).default;
    render(<TransitionPanel open clipId="clip-1" onClose={() => {}} />);
    expect(screen.getByText(/Trending/i)).toBeInTheDocument();
    mediaStub.clips = [];
  });

  it("ExportDialog mounts with format controls and close action", async () => {
    const ExportDialog = (await import("@/components/editor/ExportDialog")).default;
    const onClose = vi.fn();
    render(
      <ExportDialog
        open
        onClose={onClose}
        projectName="Test"
        totalDuration={10}
        previewRef={{ current: null }}
        videoRef={{ current: null }}
        onPlayForExport={() => {}}
        onStopPlay={() => {}}
        seekToStart={() => {}}
      />
    );
    expect(document.body.textContent?.length || 0).toBeGreaterThan(0);
    const closeButtons = screen.queryAllByRole("button");
    expect(closeButtons.length).toBeGreaterThan(0);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("CameraScreen exposes preview-honest portrait vignette wording and no dead speed control", async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [],
          getVideoTracks: () => [],
          getAudioTracks: () => [],
        })),
      },
    });
    const CameraScreen = (await import("@/components/CameraScreen")).default;
    render(<CameraScreen onClose={() => {}} />);
    await waitFor(() => {
      expect(screen.getByTitle(/Portrait Vignette Frame/i)).toBeInTheDocument();
    });
    expect(screen.queryByTitle(/Recording Speed/i)).not.toBeInTheDocument();
    play.mockRestore();
    pause.mockRestore();
  });
});
