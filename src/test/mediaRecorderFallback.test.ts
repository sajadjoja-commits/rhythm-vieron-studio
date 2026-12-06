import { afterEach, describe, expect, it, vi } from "vitest";
import { recordCanvasWithMediaRecorder } from "@/lib/export/mediaRecorderFallback";

describe("Fallback export lifecycle", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  function setup() {
    vi.useFakeTimers();
    const stopTrack = vi.fn();
    const canvas = { captureStream: vi.fn(() => ({ getTracks: () => [{ stop: stopTrack }], addTrack: vi.fn() })) } as unknown as HTMLCanvasElement;
    class Recorder {
      static isTypeSupported = () => true;
      state = "inactive";
      mimeType = "video/mp4";
      onstop?: () => void;
      ondataavailable?: (event: { data: Blob }) => void;
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["video"]) }); this.onstop?.(); }
    }
    vi.stubGlobal("MediaRecorder", Recorder);
    return { canvas, stopTrack };
  }
  it("prepares the initial frame before capture and finishes within the timeline duration", async () => {
    const { canvas, stopTrack } = setup();
    const render = vi.fn(async () => {});
    const result = recordCanvasWithMediaRecorder(canvas, 3, 24, null, 2000000, vi.fn(), () => false, render);
    await vi.advanceTimersByTimeAsync(0);
    expect(render.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(canvas.captureStream).mock.invocationCallOrder[0]);
    await vi.advanceTimersByTimeAsync(3000);
    expect((await result).size).toBeGreaterThan(0);
    expect(stopTrack).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("cancels while frame rendering is stalled and releases capture tracks", async () => {
    const { canvas, stopTrack } = setup();
    let aborted = false;
    let calls = 0;
    const render = () => ++calls === 1 ? Promise.resolve() : new Promise<void>(() => {});
    const result = recordCanvasWithMediaRecorder(canvas, 3, 24, null, 2000000, vi.fn(), () => aborted, render);
    const assertion = expect(result).rejects.toThrow("Export cancelled");
    await vi.advanceTimersByTimeAsync(0);
    aborted = true;
    await vi.advanceTimersByTimeAsync(50);
    await assertion;
    expect(stopTrack).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("rejects a failed frame instead of returning a silently corrupted video", async () => {
    const { canvas, stopTrack } = setup();
    let calls = 0;
    const result = recordCanvasWithMediaRecorder(canvas, 3, 24, null, 2000000, vi.fn(), () => false, async () => { if (++calls > 1) throw new Error("seek failed"); });
    await expect(result).rejects.toThrow("seek failed");
    expect(stopTrack).toHaveBeenCalled();
  });
});