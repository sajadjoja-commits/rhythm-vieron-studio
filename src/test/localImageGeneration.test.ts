import { describe, expect, it } from "vitest";
import { localImageCrop, localImageDeviceFailure, LOCAL_IMAGE_MODEL_BYTES } from "@/ai/image/localGenerationPolicy";

describe("On-device image generation", () => {
  it("fails explicitly without a GPU rather than falling back to cloud", () => {
    expect(localImageDeviceFailure(false, 8)).toBe("gpu");
    expect(localImageDeviceFailure(true, 8, undefined, true)).toBeNull();
  });
  it("rejects WebGPU adapters without the half-precision shaders required by SD-Turbo before downloading", () => {
    expect(localImageDeviceFailure(true, 8, undefined, false)).toBe("gpu");
  });
  it("rejects devices below the safe memory threshold", () => {
    expect(localImageDeviceFailure(true, 2, undefined, true)).toBe("memory");
    expect(localImageDeviceFailure(true, 4, undefined, true)).toBeNull();
  });
  it("rejects insufficient model storage", () => {
    expect(localImageDeviceFailure(true, 8, LOCAL_IMAGE_MODEL_BYTES, true)).toBe("storage");
    expect(localImageDeviceFailure(true, 8, LOCAL_IMAGE_MODEL_BYTES + 256 * 1024 * 1024, true)).toBeNull();
  });
  it("preserves the requested ratio by cropping native 512px output", () => {
    expect(localImageCrop("1:1")).toEqual({ width: 512, height: 512, x: 0, y: 0 });
    expect(localImageCrop("16:9")).toEqual({ width: 512, height: 288, x: 0, y: 112 });
    expect(localImageCrop("9:16")).toEqual({ width: 288, height: 512, x: 112, y: 0 });
  });
});