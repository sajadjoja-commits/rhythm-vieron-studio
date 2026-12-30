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
vi.mock("@/components/editor/MotionLibrary", () => ({ default: () => <div data-testid="motion-library-stub" /> }));
vi.mock("@/lib/nativeMediaPick", () => ({
  isNativePlatform: () => false,
  pickNativeMedia: vi.fn(),
}));

const mediaMock = vi.hoisted(() => ({
  current: null as any,
}));
vi.mock("@/context/MediaContext", () => ({
  useMedia: () => mediaMock.current,
}));

import OverlayPanel from "@/components/editor/OverlayPanel";

function makeMedia(overrides: Record<string, any> = {}) {
  return {
    overlays: [],
    addOverlay: vi.fn(async (_file: File) => "ov-stock-1"),
    updateOverlay: vi.fn(),
    removeOverlay: vi.fn(),
    setOverlays: vi.fn(),
    totalDuration: 10,
    clips: [],
    media: [],
    resolveTimelineTime: vi.fn(() => null),
    removeClip: vi.fn(),
    ...overrides,
  };
}

function blobOfSize(bytes: number, type: string) {
  return new Blob([new Uint8Array(bytes)], { type });
}

describe("OverlayPanel bundled stock overlay library", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("vireon:lang", "en");
    toastMock.success.mockClear();
    toastMock.error.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("opens a searchable, categorized stock tab with a download arrow on every item", () => {
    mediaMock.current = makeMedia();
    render(<OverlayPanel open onClose={() => {}} currentTime={2} />);

    fireEvent.click(screen.getByTestId("overlay-tab-stock"));
    expect(screen.getByTestId("stock-overlay-library")).toBeInTheDocument();
    expect(screen.getByTestId("stock-grid").children.length).toBe(44);

    // Every card exposes a dedicated download/add arrow button with an accessible name.
    const addButtons = screen.getAllByRole("button", { name: /Download and add .* as overlay/i });
    expect(addButtons).toHaveLength(44);

    // Categories filter the grid.
    fireEvent.click(screen.getByTestId("stock-category-ads"));
    expect(screen.getByTestId("stock-item-ad-neon-sale")).toBeInTheDocument();
    expect(screen.queryByTestId("stock-item-color-red")).not.toBeInTheDocument();
    expect(screen.queryByTestId("stock-item-nature-ocean-waves-loop")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("stock-category-nature"));
    expect(screen.getByTestId("stock-item-nature-ocean-waves-loop")).toBeInTheDocument();
    expect(screen.queryByTestId("stock-item-ad-neon-sale")).not.toBeInTheDocument();

    // Search works across languages and hides non-matching items.
    fireEvent.click(screen.getByTestId("stock-category-all"));
    const search = screen.getByTestId("stock-search-input");
    fireEvent.change(search, { target: { value: "red" } });
    expect(screen.getByTestId("stock-item-color-red")).toBeInTheDocument();
    expect(screen.queryByTestId("stock-item-color-green")).not.toBeInTheDocument();

    // Searching in Arabic finds the same item.
    fireEvent.change(search, { target: { value: "أحمر" } });
    expect(screen.getByTestId("stock-item-color-red")).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "zzzz-no-match" } });
    expect(screen.queryByTestId("stock-grid")).not.toBeInTheDocument();
    expect(screen.getByText("No stock items match your search")).toBeInTheDocument();
  });

  it("adds a bundled image overlay at the playhead with a friendly name and default duration", async () => {
    const addOverlay = vi.fn(async (_file: File) => "ov-stock-1");
    const updateOverlay = vi.fn();
    mediaMock.current = makeMedia({ addOverlay, updateOverlay, totalDuration: 10 });
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      blob: async () => blobOfSize(64, "image/png"),
    }));
    vi.stubGlobal("fetch", fetchMock);

    render(<OverlayPanel open onClose={() => {}} currentTime={2} />);
    fireEvent.click(screen.getByTestId("overlay-tab-stock"));
    fireEvent.click(screen.getByTestId("stock-add-color-red"));

    await waitFor(() => expect(addOverlay).toHaveBeenCalledTimes(1));
    const file = addOverlay.mock.calls[0][0] as File;
    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe("Red Solid.png");
    expect(file.type).toBe("image/png");
    expect(fetchMock).toHaveBeenCalledWith("/audio/stock-overlays/colors/red.png");

    await waitFor(() => expect(updateOverlay).toHaveBeenCalled());
    expect(updateOverlay).toHaveBeenCalledWith("ov-stock-1", {
      start: 2,
      end: 6,
      scale: 0.55,
      name: "Red Solid",
    });
    expect(toastMock.success).toHaveBeenCalledWith("Red Solid added as overlay");
    // The button stops spinning once the asset is added.
    await waitFor(() =>
      expect(screen.getByTestId("stock-add-color-red")).not.toBeDisabled()
    );
  });

  it("adds a bundled ad video overlay using its real duration and clamps near the timeline end", async () => {
    const addOverlay = vi.fn(async (_file: File) => "ov-ad-1");
    const updateOverlay = vi.fn();
    mediaMock.current = makeMedia({ addOverlay, updateOverlay, totalDuration: 4 });
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      blob: async () => blobOfSize(128, "video/mp4"),
    }));
    vi.stubGlobal("fetch", fetchMock);

    render(<OverlayPanel open onClose={() => {}} currentTime={2} />);
    fireEvent.click(screen.getByTestId("overlay-tab-stock"));
    fireEvent.click(screen.getByTestId("stock-category-ads"));
    fireEvent.click(screen.getByTestId("stock-add-ad-neon-sale"));

    await waitFor(() => expect(addOverlay).toHaveBeenCalledTimes(1));
    const file = addOverlay.mock.calls[0][0] as File;
    expect(file.type).toBe("video/mp4");
    expect(file.name).toBe("Neon Sale Promo.mp4");
    expect(fetchMock).toHaveBeenCalledWith("/audio/stock-overlays/ads/neon-sale.mp4");

    await waitFor(() =>
      expect(updateOverlay).toHaveBeenCalledWith("ov-ad-1", {
        start: 2,
        end: 4,
        scale: 0.55,
        name: "Neon Sale Promo",
      })
    );
  });

  it("shows an honest error and adds nothing when a bundled asset cannot be loaded", async () => {
    const addOverlay = vi.fn(async () => "never");
    const updateOverlay = vi.fn();
    mediaMock.current = makeMedia({ addOverlay, updateOverlay });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 404, blob: async () => new Blob() }))
    );
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    render(<OverlayPanel open onClose={() => {}} currentTime={2} />);
    fireEvent.click(screen.getByTestId("overlay-tab-stock"));
    fireEvent.click(screen.getByTestId("stock-add-color-black"));

    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith(
        "Could not load this stock asset. Please try again."
      )
    );
    expect(addOverlay).not.toHaveBeenCalled();
    expect(updateOverlay).not.toHaveBeenCalled();
    expect(toastMock.success).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
  });
});
