import { describe, it, expect } from "vitest";
import { verifyExportArtifact } from "../verification";

describe("export artifact verification", () => {
  it("accepts a healthy artifact", () => {
    const result = verifyExportArtifact({
      size: 5_000_000,
      mimeType: "video/mp4",
      durationSeconds: 10,
      expectedDurationSeconds: 10,
      width: 1920,
      height: 1080,
      hasVideo: true,
      hasAudio: true,
      expectedAudio: true,
      videoSampleCount: 300,
      audioSampleCount: 430,
    });
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it("rejects an empty or tiny file", () => {
    expect(verifyExportArtifact({ size: 0 }).ok).toBe(false);
    const tiny = verifyExportArtifact({ size: 512, mimeType: "video/mp4" });
    expect(tiny.ok).toBe(false);
    expect(tiny.issues.join(" ")).toContain("too small");
  });

  it("rejects an image disguised as video", () => {
    const result = verifyExportArtifact({ size: 2_000_000, mimeType: "image/png" });
    expect(result.ok).toBe(false);
    expect(result.issues.join(" ")).toContain("image");
  });

  it("rejects missing video and missing expected audio", () => {
    const noVideo = verifyExportArtifact({ size: 2_000_000, hasVideo: false });
    expect(noVideo.ok).toBe(false);
    expect(noVideo.issues.join(" ")).toContain("no video stream");

    const noAudio = verifyExportArtifact({
      size: 2_000_000,
      hasVideo: true,
      hasAudio: false,
      expectedAudio: true,
    });
    expect(noAudio.ok).toBe(false);
    expect(noAudio.issues.join(" ")).toContain("audio");
  });

  it("rejects duration mismatch beyond tolerance", () => {
    const result = verifyExportArtifact({
      size: 2_000_000,
      durationSeconds: 5,
      expectedDurationSeconds: 10,
    });
    expect(result.ok).toBe(false);
    expect(result.issues.join(" ")).toContain("Duration mismatch");
  });

  it("warns on a suspiciously low bitrate", () => {
    const result = verifyExportArtifact({
      size: 100_000,
      durationSeconds: 100,
      hasVideo: true,
    });
    expect(result.ok).toBe(true);
    expect(result.warnings.join(" ")).toContain("low bitrate");
  });

  it("fails when zero encoded samples are reported", () => {
    const result = verifyExportArtifact({
      size: 2_000_000,
      hasVideo: true,
      videoSampleCount: 0,
    });
    expect(result.ok).toBe(false);
    expect(result.issues.join(" ")).toContain("samples");
  });
});
