import { describe, it, expect } from "vitest";
import { engineForPathType, selectVideoEngine } from "../engine";
import { createDefaultCapabilities, mergeCapabilities } from "@/core/platform/capabilities";
import type { Clip, MediaItem } from "@/core/media/types";

const clip: Clip = { id: "c1", mediaId: "m1", in: 2, out: 8, speed: 1 };
const mediaItem: MediaItem = {
  id: "m1",
  url: "blob:x",
  type: "video",
  name: "sample.mp4",
  size: 100,
  duration: 10,
  file: {} as File,
  nativePath: "/storage/sample.mp4",
  nativeUri: "content://media/1",
};

const android = createDefaultCapabilities("android");

describe("shared core video engine selection", () => {
  it("uses the web renderer outside Android", () => {
    const selection = selectVideoEngine({ clips: [clip], media: [mediaItem] }, createDefaultCapabilities("web"));
    expect(selection.engine).toBe("web-render");
    expect(selection.pathType).toBe("WEB_RENDER_PATH");
    expect(selection.reason).toContain("Web");
  });

  it("selects the native fast path for a single trim-only video", () => {
    const selection = selectVideoEngine({ clips: [clip], media: [mediaItem] }, android);
    expect(selection.engine).toBe("native-fast-path");
    expect(selection.pathType).toBe("NATIVE_FAST_PATH");
    expect(selection.nativeConfig).toMatchObject({
      inputUri: "/storage/sample.mp4",
      startTime: 2,
      endTime: 8,
    });
    expect(selection.requiresReEncode).toBe(false);
  });

  it("falls back to the web renderer when the device has no fast path", () => {
    const caps = mergeCapabilities(android, {
      media: { ...android.media, nativeFastPathExport: false },
    });
    const selection = selectVideoEngine({ clips: [clip], media: [mediaItem] }, caps);
    expect(selection.engine).toBe("web-render");
    expect(selection.reason).toContain("not available");
  });

  it("does not claim a native encoder that is not registered", () => {
    const selection = selectVideoEngine(
      { clips: [clip, { ...clip, id: "c2" }], media: [mediaItem] },
      android
    );
    expect(selection.engine).toBe("web-render");
    expect(selection.reason).toContain("multiple clips");
  });

  it("can route complex timelines to a future native encoder", () => {
    const caps = mergeCapabilities(android, {
      media: { ...android.media, nativeEncode: true },
    });
    const selection = selectVideoEngine({ clips: [clip], media: [mediaItem], captions: [{}] }, caps);
    expect(selection.engine).toBe("native-render");
    expect(selection.reason).toContain("native encoder");
  });

  it("maps legacy path types explicitly", () => {
    expect(engineForPathType("NATIVE_FAST_PATH")).toBe("native-fast-path");
    expect(engineForPathType("WEB_RENDER_PATH")).toBe("web-render");
  });
});
