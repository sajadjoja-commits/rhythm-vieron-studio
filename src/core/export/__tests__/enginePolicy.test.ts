import { describe, it, expect } from "vitest";
import {
  canStartExport,
  chooseBitrate,
  chooseExportFormat,
  chooseExportProfile,
  estimateExportBytes,
} from "../enginePolicy";
import { createDefaultCapabilities } from "@/core/platform/capabilities";

const webCaps = createDefaultCapabilities("web");
const androidCaps = {
  ...createDefaultCapabilities("android"),
  device: { ...createDefaultCapabilities("android").device, performanceTier: "low" as const },
};

describe("export engine policy", () => {
  it("defaults to MP4 and honours explicit WebM", () => {
    expect(chooseExportFormat("auto", webCaps).format).toBe("mp4");
    expect(chooseExportFormat("mp4", webCaps).format).toBe("mp4");
    expect(chooseExportFormat("webm", webCaps).format).toBe("webm");
  });

  it("falls back to MP4 when WebM is requested without a renderer", () => {
    const noRenderer = {
      ...webCaps,
      media: { ...webCaps.media, webRender: false, nativeEncode: false },
    };
    const chosen = chooseExportFormat("webm", noRenderer);
    expect(chosen.format).toBe("mp4");
    expect(chosen.reason).toContain("no renderer");
  });

  it("computes a clamped, rounded bitrate", () => {
    const low = chooseBitrate(1280, 720, 30, "low", "draft");
    const high = chooseBitrate(3840, 2160, 60, "flagship", "high");
    expect(low).toBeGreaterThanOrEqual(1_000_000);
    expect(high).toBeLessThanOrEqual(40_000_000);
    expect(high).toBeGreaterThan(low);
    expect(low % 100_000).toBe(0);
  });

  it("caps low-tier exports at 30fps and uses a baseline codec", () => {
    const profile = chooseExportProfile(
      { width: 1920, height: 1080, fps: 60, quality: "high" },
      androidCaps
    );
    expect(profile.fps).toBe(30);
    expect(profile.codec).toBe("avc1.42E01E");
    expect(profile.format).toBe("mp4");
    expect(profile.reason).toContain("fps capped at 30");
  });

  it("keeps high-tier 60fps and selects High profile", () => {
    const caps = {
      ...webCaps,
      device: { ...webCaps.device, performanceTier: "high" as const },
    };
    const profile = chooseExportProfile({ width: 1920, height: 1080, fps: 60 }, caps);
    expect(profile.fps).toBe(60);
    expect(profile.codec).toBe("avc1.640028");
  });

  it("estimates output size from bitrate and duration", () => {
    const profile = chooseExportProfile({ width: 1920, height: 1080, fps: 30 }, webCaps);
    const bytes = estimateExportBytes(profile, 10);
    expect(bytes).toBe(Math.ceil((profile.bitrate / 8) * 10));
  });

  it("refuses an export that would fill the disk and keeps 25% headroom", () => {
    expect(canStartExport(100, 1000).ok).toBe(true);

    const tight = canStartExport(1000, 1100);
    expect(tight.ok).toBe(false);
    expect(tight.requiredBytes).toBe(1250);
    expect(tight.reason).toContain("Not enough storage");

    const unknown = canStartExport(100, 0);
    expect(unknown.ok).toBe(false);
    expect(unknown.reason).toContain("unknown");
  });
});
