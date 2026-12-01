import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

interface RecordedCall {
  id: number;
  plugin: string;
  method: string;
  args: Record<string, any>;
}

/**
 * These tests drive the real bridge shim (src/lib/native) and the real
 * NativeService streaming code against a fake Kotlin endpoint. They verify the
 * JS side of the protocol: request/response correlation, chunk ordering,
 * cancellation and error propagation — the parts that would otherwise only be
 * testable on a physical Android device.
 */
describe("Vireon native bridge (JS side)", () => {
  let calls: RecordedCall[];
  let respond: (call: RecordedCall) => { ok: boolean; payload: any } | null;

  beforeEach(() => {
    calls = [];
    respond = () => null;

    (window as any).VireonNative = {
      getInfo: () =>
        JSON.stringify({
          native: true,
          platform: "android",
          version: "1.0.0",
          versionCode: 9,
          plugins: ["VireonNative", "VireonMedia", "VireonFilesystem", "VireonShare"],
        }),
      webPathFor: (p: string) => `https://appassets.androidplatform.net/files/${p.split("/").pop()}`,
      postMessage: (message: string) => {
        const parsed = JSON.parse(message);
        const call: RecordedCall = {
          id: parsed.id,
          plugin: parsed.plugin,
          method: parsed.method,
          args: parsed.args || {},
        };
        calls.push(call);

        const custom = respond(call);
        const outcome =
          custom ||
          {
            ok: true,
            payload:
              call.method === "beginSaveFile"
                ? { sessionId: "session-1", uri: "content://media/1" }
                : call.method === "finishSaveFile"
                  ? { success: true, uri: "content://media/1", size: 4, verified: true }
                  : { ok: true },
          };

        setTimeout(() => {
          (window as any).__vireonBridge.resolve(
            call.id,
            outcome.ok,
            JSON.stringify(outcome.payload)
          );
        }, 0);
      },
    };

    vi.resetModules();
  });

  afterEach(() => {
    delete (window as any).VireonNative;
    delete (window as any).__vireonBridge;
  });

  async function loadNative() {
    return await import("@/lib/native");
  }

  it("detects the Android platform from the synchronous bootstrap payload", async () => {
    const native = await loadNative();
    expect(native.isNativePlatform()).toBe(true);
    expect(native.getPlatform()).toBe("android");
    expect(native.isPluginAvailable("VireonMedia")).toBe(true);
    expect(native.isPluginAvailable("VireonAI")).toBe(false);
  });

  it("rejects when a plugin is not installed on the device", async () => {
    const native = await loadNative();
    const ai = native.registerPlugin("VireonAI");
    await expect(ai.getAICapabilities()).rejects.toMatchObject({ code: "plugin_not_installed" });
    expect(calls.length).toBe(0);
  });

  it("correlates concurrent requests by id", async () => {
    respond = (call) => {
      if (call.method === "getMediaMetadata") {
        return { ok: true, payload: { success: true, width: 1920, height: 1080 } };
      }
      if (call.method === "generateThumbnail") {
        return { ok: true, payload: { success: true, width: 320, height: 180 } };
      }
      return null;
    };

    const native = await loadNative();
    const media = native.registerPlugin("VireonMedia");
    const [meta, thumb] = await Promise.all([
      media.getMediaMetadata({ uri: "/a.mp4" }),
      media.generateThumbnail({ uri: "/a.mp4" }),
    ]);
    expect(meta).toMatchObject({ width: 1920, height: 1080 });
    expect(thumb).toMatchObject({ width: 320, height: 180 });
  });

  it("propagates native error codes", async () => {
    respond = () => ({ ok: false, payload: { code: "VERIFY_FAILED", message: "Saved file is empty" } });
    const native = await loadNative();
    const media = native.registerPlugin("VireonMedia");
    await expect(media.finishSaveFile({ sessionId: "x" })).rejects.toMatchObject({
      code: "VERIFY_FAILED",
      message: "Saved file is empty",
    });
  });

  it("streams a blob in ordered chunks and finalises the session", async () => {
    const payload = new Uint8Array([1, 2, 3, 4]);
    const fakeBlob = {
      size: 4,
      type: "video/mp4",
      slice: (start: number, end: number) => ({
        arrayBuffer: async () => payload.slice(start, end).buffer,
      }),
    } as unknown as Blob;

    const { streamBlobToNative } = await import("@/services/NativeService");
    const result = await streamBlobToNative(fakeBlob, {
      fileName: "clip.mp4",
      mimeType: "video/mp4",
      target: "gallery",
    });

    expect(result).toMatchObject({ success: true, verified: true, size: 4 });
    expect(calls.map((c) => c.method)).toEqual([
      "beginSaveFile",
      "writeChunk",
      "finishSaveFile",
    ]);
    expect(calls[1].args).toMatchObject({ sessionId: "session-1", index: 0, totalChunks: 1 });
    expect(calls[1].args.data).toBe("AQIDBA==");
    expect(calls[2].args).toMatchObject({ sessionId: "session-1", expectedBytes: 4 });
  });

  it("cancels the native session when the user aborts", async () => {
    let chunkCount = 0;
    const bigChunk = new Uint8Array(2 * 1024 * 1024);
    const fakeBlob = {
      size: bigChunk.length * 3,
      type: "video/mp4",
      slice: () => ({ arrayBuffer: async () => bigChunk.buffer }),
    } as unknown as Blob;

    const { streamBlobToNative } = await import("@/services/NativeService");
    await expect(
      streamBlobToNative(fakeBlob, {
        fileName: "big.mp4",
        isCancelled: () => ++chunkCount > 1,
      })
    ).rejects.toMatchObject({ cancelled: true });

    const methods = calls.map((c) => c.method);
    expect(methods).toContain("beginSaveFile");
    expect(methods).toContain("cancelSaveFile");
    expect(methods).not.toContain("finishSaveFile");
  });
});
