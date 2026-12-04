/**
 * Vireon Shared Core — Export artifact verification
 * =================================================
 *
 * Pure structural checks shared by the Web validator and the native path.
 * A caller must only report success when `ok === true`: size, container type,
 * duration, dimensions, stream presence and sample counts are all checked.
 */

export interface ExportArtifact {
  size: number;
  mimeType?: string;
  durationSeconds?: number;
  expectedDurationSeconds?: number;
  width?: number;
  height?: number;
  hasVideo?: boolean;
  hasAudio?: boolean;
  expectedAudio?: boolean;
  videoSampleCount?: number;
  audioSampleCount?: number;
}

export interface ExportVerification {
  ok: boolean;
  issues: string[];
  warnings: string[];
}

const MIN_BYTES = 1024;
const DURATION_TOLERANCE_RATIO = 0.03;
const DURATION_TOLERANCE_MIN = 0.5;

/**
 * Verifies an exported artifact. Missing optional fields are treated as
 * "unknown" and do not fail the check, except `hasVideo === false`, which is
 * always a hard failure because every video export must contain video.
 */
export function verifyExportArtifact(artifact: ExportArtifact): ExportVerification {
  const issues: string[] = [];
  const warnings: string[] = [];

  if (!artifact || !Number.isFinite(artifact.size) || artifact.size <= 0) {
    issues.push("Output file is empty");
    return { ok: false, issues, warnings };
  }
  if (artifact.size < MIN_BYTES) {
    issues.push(`Output file is too small (${artifact.size} bytes)`);
  }

  const mime = (artifact.mimeType || "").toLowerCase();
  if (mime.startsWith("image/")) {
    issues.push(`Output is an image (${mime}), not a video`);
  }
  if (mime && !mime.startsWith("video/") && mime !== "application/octet-stream") {
    warnings.push(`Unexpected MIME type: ${mime}`);
  }

  if (artifact.hasVideo === false) {
    issues.push("Output has no video stream");
  }
  if (artifact.expectedAudio === true && artifact.hasAudio === false) {
    issues.push("Output is missing the expected audio stream");
  }

  const duration = artifact.durationSeconds;
  if (duration !== undefined) {
    if (!Number.isFinite(duration) || duration <= 0) {
      issues.push(`Invalid duration: ${duration}`);
    } else if (
      artifact.expectedDurationSeconds !== undefined &&
      artifact.expectedDurationSeconds > 0
    ) {
      const expected = artifact.expectedDurationSeconds;
      const tolerance = Math.max(
        DURATION_TOLERANCE_MIN,
        expected * DURATION_TOLERANCE_RATIO
      );
      if (Math.abs(duration - expected) > tolerance) {
        issues.push(
          `Duration mismatch: expected ${expected.toFixed(2)}s, got ${duration.toFixed(2)}s`
        );
      }
    }

    if (duration > 0) {
      const bytesPerSecond = artifact.size / duration;
      if (bytesPerSecond < 1500) {
        warnings.push(
          `Very low bitrate (${Math.round(bytesPerSecond)} B/s); output may be corrupt`
        );
      }
    }
  }

  if (artifact.width !== undefined && artifact.width <= 0) {
    issues.push(`Invalid width: ${artifact.width}`);
  }
  if (artifact.height !== undefined && artifact.height <= 0) {
    issues.push(`Invalid height: ${artifact.height}`);
  }

  if (artifact.videoSampleCount !== undefined && artifact.videoSampleCount <= 0) {
    issues.push("No encoded video samples");
  }
  if (
    artifact.expectedAudio === true &&
    artifact.audioSampleCount !== undefined &&
    artifact.audioSampleCount <= 0
  ) {
    issues.push("No encoded audio samples");
  }

  return { ok: issues.length === 0, issues, warnings };
}
