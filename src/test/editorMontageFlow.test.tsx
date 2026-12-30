import React, { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MediaProvider, useMedia } from "@/context/MediaContext";
import TransitionPanel from "@/components/editor/TransitionPanel";
import { buildPreloadPlan } from "@/lib/export/preloadPlan";
import { resetIdbConnection } from "@/lib/idbStore";

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/lib/soundFx", () => ({ playSfx: vi.fn() }));
vi.mock("@/lib/videoSeeking", () => ({
  robustSeekVideo: vi.fn(async () => true),
}));

/* -------------------------------------------------------------------------- */
/* Minimal in-memory IndexedDB so MediaProvider can autosave without failing  */
/* -------------------------------------------------------------------------- */

function createFakeIndexedDB() {
  const stores = new Map<string, Map<any, any>>();
  const fakeIndexedDB = {
    open: vi.fn(() => {
      const req: any = {
        result: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        const db: any = {
          onclose: null,
          onversionchange: null,
          objectStoreNames: {
            contains: (n: string) => stores.has(n),
          },
          createObjectStore: (n: string) => {
            if (!stores.has(n)) stores.set(n, new Map());
            return {};
          },
          close: vi.fn(),
          transaction: (storeName: string) => ({
            objectStore: () => {
              const map = stores.get(storeName) ?? new Map();
              stores.set(storeName, map);
              return {
                put: (val: any, key?: any) => {
                  const effectiveKey = key !== undefined ? key : val?.id;
                  map.set(effectiveKey, val);
                  const r: any = { onsuccess: null, onerror: null };
                  queueMicrotask(() => r.onsuccess?.());
                  return r;
                },
                get: (key: any) => {
                  const r: any = { result: map.get(key), onsuccess: null, onerror: null };
                  queueMicrotask(() => r.onsuccess?.());
                  return r;
                },
                getAll: () => {
                  const r: any = { result: Array.from(map.values()), onsuccess: null, onerror: null };
                  queueMicrotask(() => r.onsuccess?.());
                  return r;
                },
                delete: (key: any) => {
                  map.delete(key);
                  const r: any = { onsuccess: null, onerror: null };
                  queueMicrotask(() => r.onsuccess?.());
                  return r;
                },
                clear: () => {
                  map.clear();
                  const r: any = { onsuccess: null, onerror: null };
                  queueMicrotask(() => r.onsuccess?.());
                  return r;
                },
              };
            },
          }),
        };
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    }),
  };
  return { fakeIndexedDB, stores };
}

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
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,thumbdata");
}

/* -------------------------------------------------------------------------- */
/* Flow harness: real MediaProvider + real TransitionPanel                    */
/* -------------------------------------------------------------------------- */

let ctxRef: ReturnType<typeof useMedia> | null = null;
let setPanelClipId: ((id: string | null) => void) | null = null;

function FlowRoot() {
  const ctx = useMedia();
  ctxRef = ctx;
  const [panelClipId, setPanelClipIdState] = useState<string | null>(null);
  setPanelClipId = setPanelClipIdState;
  return (
    <div>
      <div data-testid="flow-summary">
        {ctx.clips.length} clips · {ctx.totalDuration.toFixed(2)}s
      </div>
      <TransitionPanel
        open={panelClipId !== null}
        clipId={panelClipId}
        onClose={() => setPanelClipIdState(null)}
      />
    </div>
  );
}

describe("Editor montage flow (MediaContext + real panels)", () => {
  const origIndexedDB = (globalThis as any).indexedDB;
  const origCreateElement = document.createElement.bind(document);
  let idbEnv: ReturnType<typeof createFakeIndexedDB>;
  let blobCounter = 0;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("vireon:lang", "en");
    resetIdbConnection();
    idbEnv = createFakeIndexedDB();
    (globalThis as any).indexedDB = idbEnv.fakeIndexedDB;
    blobCounter = 0;
    if (typeof URL.createObjectURL !== "function") {
      Object.defineProperty(URL, "createObjectURL", {
        writable: true,
        value: vi.fn(() => `blob:mock-${++blobCounter}`),
      });
    } else {
      vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:mock-${++blobCounter}`);
    }
    if (typeof URL.revokeObjectURL !== "function") {
      Object.defineProperty(URL, "revokeObjectURL", {
        writable: true,
        value: vi.fn(),
      });
    } else {
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    }
    stubCanvas();
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 1);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    if (!(globalThis as any).ResizeObserver) {
      (globalThis as any).ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }

    // Deterministic fake <video> used by metadata + thumbnail extraction.
    vi.spyOn(document, "createElement").mockImplementation(((tagName: string, options?: any) => {
      if (tagName.toLowerCase() === "video") {
        const fakeVideo: any = {
          preload: "",
          muted: false,
          playsInline: false,
          duration: 20,
          videoWidth: 1280,
          videoHeight: 720,
          currentTime: 0,
          onloadedmetadata: null,
          onloadeddata: null,
          onerror: null,
          _src: "",
          load: vi.fn(),
          removeAttribute: vi.fn(),
        };
        Object.defineProperty(fakeVideo, "src", {
          get() {
            return this._src;
          },
          set(val: string) {
            this._src = val;
            if (!val) return;
            const preload = this.preload;
            queueMicrotask(() => {
              if (preload === "metadata") this.onloadedmetadata?.();
              else this.onloadeddata?.();
            });
          },
        });
        return fakeVideo;
      }
      return origCreateElement(tagName, options);
    }) as any);

    ctxRef = null;
    setPanelClipId = null;
    toastMock.success.mockClear();
    toastMock.error.mockClear();
  });

  afterEach(() => {
    cleanup();
    resetIdbConnection();
    (globalThis as any).indexedDB = origIndexedDB;
    vi.restoreAllMocks();
  });

  it("runs a complete montage edit flow: media → split/trim/speed → in/out transitions → audio FX → filter/VFX → overlay → export preload plan", async () => {
    render(
      <MediaProvider>
        <FlowRoot />
      </MediaProvider>
    );
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(ctxRef).not.toBeNull();

    /* 1. Import two phone clips ------------------------------------------------ */
    const files = [
      new File([new Uint8Array([1, 2, 3])], "intro.mp4", { type: "video/mp4" }),
      new File([new Uint8Array([4, 5, 6])], "outro.mp4", { type: "video/mp4" }),
    ];
    await act(async () => {
      await ctxRef!.addFiles(files);
    });
    // Video metadata resolves asynchronously and updates durations + clips.
    await waitFor(() => {
      expect(ctxRef!.media).toHaveLength(2);
      expect(ctxRef!.media.every((m) => m.duration === 20)).toBe(true);
      expect(ctxRef!.clips.map((c) => c.out)).toEqual([20, 20]);
    });
    expect(ctxRef!.media[0].width).toBe(1280);
    expect(ctxRef!.media[0].height).toBe(720);
    expect(ctxRef!.totalDuration).toBe(40);
    expect(screen.getByTestId("flow-summary")).toHaveTextContent("2 clips · 40.00s");

    /* 2. Mark entry/exit transitions on clip A, split it, and verify the split
          keeps entry on the left and moves exit to the right.                    */
    const clipA = ctxRef!.clips[0];
    const clipB = ctxRef!.clips[1];
    act(() => {
      ctxRef!.setTransition(clipA.id, { type: "fade", duration: 0.6 });
      ctxRef!.setTransitionOut(clipA.id, { type: "glitch", duration: 0.4 });
    });
    act(() => {
      ctxRef!.splitClipAt(clipA.id, 6);
    });
    expect(ctxRef!.clips).toHaveLength(3);
    const left = ctxRef!.clips[0];
    const right = ctxRef!.clips[1];
    expect(left.in).toBe(0);
    expect(left.out).toBe(6);
    expect(right.in).toBe(6);
    expect(right.out).toBe(20);
    expect(left.transitionIn).toEqual({ type: "fade", duration: 0.6 });
    expect(left.transitionOut).toBeUndefined();
    expect(right.transitionIn).toBeUndefined();
    expect(right.transitionOut).toEqual({ type: "glitch", duration: 0.4 });
    // Split must not change the montage length.
    expect(ctxRef!.totalDuration).toBeCloseTo(40, 5);

    /* 3. Trim both edges + speed change ---------------------------------------- */
    act(() => {
      ctxRef!.trimClip(right.id, "out", 15); // 6..15 = 9s source
    });
    act(() => {
      ctxRef!.trimClip(left.id, "in", 1); // 1..6 = 5s
    });
    expect(ctxRef!.totalDuration).toBeCloseTo(34, 5);
    act(() => {
      ctxRef!.setClipSpeed(right.id, 2); // 9s / 2 = 4.5s on the timeline
    });
    expect(ctxRef!.totalDuration).toBeCloseTo(5 + 4.5 + 20, 5);
    // Trimming past the source duration clamps to the real media length.
    act(() => {
      ctxRef!.trimClip(clipB.id, "out", 999);
    });
    expect(ctxRef!.clips[2].out).toBe(20);
    // Timeline resolution points to the right clip after trims/speed.
    const resolved = ctxRef!.resolveTimelineTime(7);
    expect(resolved?.clip.id).toBe(right.id);
    expect(resolved?.clipStart).toBeCloseTo(5, 5);
    expect(resolved?.clip).toBeTruthy();

    /* 4. Entry/exit transition panel: direction-aware slider + apply all ------- */
    const clipC = ctxRef!.clips[2];
    act(() => {
      ctxRef!.setTransition(clipC.id, { type: "gsap-elastic-zoom", duration: 0.5 });
      ctxRef!.setTransitionOut(clipC.id, { type: "fade", duration: 0.8 });
    });
    act(() => {
      setPanelClipId!(clipC.id);
    });
    expect(screen.getByTestId("transition-in-tab")).toBeInTheDocument();
    expect(screen.getByTestId("transition-out-tab")).toBeInTheDocument();
    const inSlider = screen.getByRole("slider") as HTMLInputElement;
    expect(inSlider.value).toBe("0.5");
    fireEvent.change(inSlider, { target: { value: "1.2" } });
    expect(ctxRef!.clips[2].transitionIn).toEqual({ type: "gsap-elastic-zoom", duration: 1.2 });
    expect(ctxRef!.clips[2].transitionOut).toEqual({ type: "fade", duration: 0.8 });

    // Switch to Exit: the slider now controls transitionOut, not transitionIn.
    fireEvent.click(screen.getByTestId("transition-out-tab"));
    const outSlider = screen.getByRole("slider") as HTMLInputElement;
    expect(outSlider.value).toBe("0.8");
    fireEvent.change(outSlider, { target: { value: "1.5" } });
    expect(ctxRef!.clips[2].transitionOut).toEqual({ type: "fade", duration: 1.5 });
    expect(ctxRef!.clips[2].transitionIn).toEqual({ type: "gsap-elastic-zoom", duration: 1.2 });

    // Pick a concrete transition card — it must save as an exit transition with
    // the current exit duration, leaving the entry transition untouched.
    fireEvent.click(screen.getByRole("button", { name: /Cyber Datamosh/i }));
    expect(ctxRef!.clips[2].transitionOut).toEqual({ type: "cyber-datamosh-glitch", duration: 1.5 });
    expect(ctxRef!.clips[2].transitionIn).toEqual({ type: "gsap-elastic-zoom", duration: 1.2 });

    // Apply All (Out) skips the last clip.
    fireEvent.click(document.getElementById("transition-apply-all-btn")!);
    expect(ctxRef!.clips[0].transitionOut).toEqual({ type: "cyber-datamosh-glitch", duration: 1.5 });
    expect(ctxRef!.clips[1].transitionOut).toEqual({ type: "cyber-datamosh-glitch", duration: 1.5 });
    expect(ctxRef!.clips[2].transitionOut).toEqual({ type: "cyber-datamosh-glitch", duration: 1.5 });

    // Apply All (In) skips the first clip and preserves the left clip's entry.
    fireEvent.click(screen.getByTestId("transition-in-tab"));
    fireEvent.click(document.getElementById("transition-apply-all-btn")!);
    expect(ctxRef!.clips[0].transitionIn).toEqual({ type: "fade", duration: 0.6 });
    expect(ctxRef!.clips[1].transitionIn).toEqual({ type: "gsap-elastic-zoom", duration: 1.2 });
    expect(ctxRef!.clips[2].transitionIn).toEqual({ type: "gsap-elastic-zoom", duration: 1.2 });

    act(() => {
      setPanelClipId!(null);
    });

    /* 5. Audio: add a music track, apply one of the new shared FX, add fades --- */
    let audioId = "";
    act(() => {
      audioId = ctxRef!.addAudioTrack({
        name: "Montage Beat",
        url: "blob:mock-audio",
        start: 0,
        offset: 0,
        duration: 30,
        sourceDuration: 30,
        volume: 0.8,
        muted: false,
        fx: "none",
        color: "#a855f7",
        kind: "music",
      });
    });
    expect(ctxRef!.audioTracks).toHaveLength(1);
    expect(ctxRef!.audioTracks[0]).toMatchObject({
      id: audioId,
      name: "Montage Beat",
      start: 0,
      duration: 30,
      kind: "music",
      fx: "none",
    });
    act(() => {
      ctxRef!.updateAudioTrack(audioId, { fx: "bass-boost", fadeIn: 1.5, fadeOut: 2 });
      ctxRef!.setVideoAudioFx("podcast");
      ctxRef!.setVideoVolume(0.6);
    });
    expect(ctxRef!.audioTracks[0].fx).toBe("bass-boost");
    expect(ctxRef!.audioTracks[0].fadeIn).toBe(1.5);
    expect(ctxRef!.audioTracks[0].fadeOut).toBe(2);
    expect(ctxRef!.videoAudioFx).toBe("podcast");
    expect(ctxRef!.videoVolume).toBe(0.6);

    /* 6. Filters & VFX --------------------------------------------------------- */
    act(() => {
      ctxRef!.addFilter({ type: "golden-hour", start: 0, end: 10, intensity: 70 });
      ctxRef!.addVfx({ type: "aurora-borealis", start: 0, end: 6, intensity: 55 });
    });
    expect(ctxRef!.filters).toHaveLength(1);
    expect(ctxRef!.vfx).toHaveLength(1);
    const filterId = ctxRef!.filters[0].id;
    const vfxId = ctxRef!.vfx[0].id;
    expect(filterId).toBeTruthy();
    expect(vfxId).toBeTruthy();
    act(() => {
      ctxRef!.updateFilter(filterId, { intensity: 85 });
      ctxRef!.updateVfx(vfxId, { intensity: 80 });
    });
    expect(ctxRef!.filters[0].intensity).toBe(85);
    expect(ctxRef!.vfx[0].intensity).toBe(80);

    /* 7. Add an overlay and position it ---------------------------------------- */
    let overlayId = "";
    await act(async () => {
      overlayId = await ctxRef!.addOverlay(
        new File([new Uint8Array([9, 9, 9])], "logo.png", { type: "image/png" })
      );
    });
    act(() => {
      ctxRef!.updateOverlay(overlayId, {
        start: 2,
        end: 8,
        x: 80,
        y: 20,
        scale: 0.35,
        opacity: 0.9,
        blend: "screen",
      });
    });
    expect(ctxRef!.overlays).toHaveLength(1);
    expect(ctxRef!.overlays[0]).toMatchObject({
      id: overlayId,
      name: "logo.png",
      type: "image",
      start: 2,
      end: 8,
      x: 80,
      y: 20,
      scale: 0.35,
      opacity: 0.9,
      blend: "screen",
    });

    /* 8. Export preload plan uses the final clips, media and overlays ---------- */
    const plan = buildPreloadPlan(ctxRef!.clips, ctxRef!.media, ctxRef!.overlays);
    expect(plan).toHaveLength(3); // 2 source videos + 1 overlay
    expect(plan.some((p) => p.type === "video" && p.aliases.includes(left.id))).toBe(true);
    expect(plan.some((p) => p.aliases.includes(overlayId))).toBe(true);
    // Both directions of transitions survive into the export-stage clip state.
    expect(ctxRef!.clips[0].transitionIn).toEqual({ type: "fade", duration: 0.6 });
    expect(ctxRef!.clips.every((c) => c.transitionOut?.type === "cyber-datamosh-glitch")).toBe(true);
    expect(ctxRef!.clips.every((c) => c.transitionOut?.duration === 1.5)).toBe(true);

    /* 9. Undo sanity: removing a VFX is undoable after history commit ---------- */
    // The history snapshot commits on a 450ms debounce; commit the current
    // edited state first so undo restores this montage rather than the initial
    // empty project.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 520));
      await Promise.resolve();
    });
    act(() => {
      ctxRef!.removeVfx(vfxId);
    });
    expect(ctxRef!.vfx).toHaveLength(0);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 520));
      await Promise.resolve();
    });
    expect(ctxRef!.canUndo).toBe(true);
    act(() => {
      ctxRef!.undo();
    });
    await waitFor(() => expect(ctxRef!.vfx).toHaveLength(1));
    expect(ctxRef!.vfx[0].id).toBe(vfxId);
    expect(ctxRef!.filters).toHaveLength(1);
    expect(ctxRef!.overlays).toHaveLength(1);
    expect(ctxRef!.audioTracks).toHaveLength(1);
  }, 30000);
});
