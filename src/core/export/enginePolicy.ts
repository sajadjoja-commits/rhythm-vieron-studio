/**
 * Vireon Shared Core — Export policy
 * ==================================
 *
 * Chooses container, codec, bitrate, FPS and hardware preference from the
 * device capability model. It never claims a native encoder: when the device
 * only has the Web renderer, the policy still returns an honest WebCodecs
 * profile. Format support (MP4/WebM) is derived from what the renderer can
 * actually mux.
 */

import type {
  NativeCapabilities,
  PerformanceTier,
} from "@/core/platform/capabilities";

export type ExportFormat = "mp4" | "webm";
export type ExportQuality = "draft" | "standard" | "high";
export type PreferredFormat = "auto" | "mp4" | "webm";

export interface ExportPolicyRequest {
  width: number;
  height: number;
  fps: number;
  quality?: ExportQuality;
  preferFormat?: PreferredFormat;
}

export interface ExportProfile {
  format: ExportFormat;
  codec: string;
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  hardwareAcceleration: "prefer-hardware" | "prefer-software" | "no-preference";
  audioCodec: string;
  reason: string;
}

const QUALITY_MULTIPLIER: Record<ExportQuality, number> = {
  draft: 0.6,
  standard: 1,
  high: 1.4,
};

const TIER_MULTIPLIER: Record<PerformanceTier, number> = {
  low: 0.7,
  medium: 0.85,
  high: 1,
  flagship: 1.15,
  unknown: 0.8,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * MP4 is the safest default. WebM is selected only when explicitly requested
 * and the renderer is available to mux VP9/Opus.
 */
export function chooseExportFormat(
  preferred: PreferredFormat,
  capabilities: NativeCapabilities
): { format: ExportFormat; reason: string } {
  const canRender = capabilities.media.webRender !== false || capabilities.media.nativeEncode;
  if (preferred === "webm") {
    if (!canRender) {
      return { format: "mp4", reason: "WebM requested but no renderer is available; using MP4" };
    }
    return { format: "webm", reason: "WebM requested and the renderer can mux VP9/Opus" };
  }
  if (preferred === "mp4") {
    return { format: "mp4", reason: "MP4 requested" };
  }
  return {
    format: "mp4",
    reason: canRender
      ? "Auto: MP4 has the widest player support"
      : "Auto: MP4 selected (no renderer reported)",
  };
}

/**
 * Bits-per-pixel-per-frame heuristic, clamped to a sane range and rounded to
 * 100 kbps. This is a starting point that the encoder negotiation can refine.
 */
export function chooseBitrate(
  width: number,
  height: number,
  fps: number,
  tier: PerformanceTier,
  quality: ExportQuality = "standard"
): number {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  const safeFps = clamp(fps || 30, 1, 120);
  const raw = safeW * safeH * safeFps * 0.09;
  const scaled = raw * (TIER_MULTIPLIER[tier] ?? 0.8) * (QUALITY_MULTIPLIER[quality] ?? 1);
  const clamped = clamp(scaled, 1_000_000, 40_000_000);
  return Math.round(clamped / 100_000) * 100_000;
}

function chooseCodec(format: ExportFormat, tier: PerformanceTier): string {
  if (format === "webm") return "vp09.00.10.08";
  // Baseline on low-end devices avoids High-profile decode/encode mismatches.
  return tier === "low" ? "avc1.42E01E" : "avc1.640028";
}

/** Full profile derived from the capability model. */
export function chooseExportProfile(
  request: ExportPolicyRequest,
  capabilities: NativeCapabilities
): ExportProfile {
  const tier = capabilities.device.performanceTier;
  const quality = request.quality ?? "standard";
  const { format, reason } = chooseExportFormat(
    request.preferFormat ?? "auto",
    capabilities
  );

  // Low-tier devices cap at 30 fps unless the caller asked for less.
  const requestedFps = request.fps || 30;
  const fps = clamp(tier === "low" ? Math.min(requestedFps, 30) : requestedFps, 1, 60);

  const width = Math.max(1, Math.round(request.width));
  const height = Math.max(1, Math.round(request.height));
  const bitrate = chooseBitrate(width, height, fps, tier, quality);

  const hardwareAcceleration: ExportProfile["hardwareAcceleration"] =
    capabilities.media.webRender || capabilities.media.nativeEncode
      ? "prefer-hardware"
      : "no-preference";

  return {
    format,
    codec: chooseCodec(format, tier),
    width,
    height,
    fps,
    bitrate,
    hardwareAcceleration,
    audioCodec: format === "webm" ? "opus" : "mp4a.40.2",
    reason:
      `${reason}; tier=${tier}; quality=${quality}` +
      (tier === "low" ? "; fps capped at 30 for low-tier device" : ""),
  };
}

/** Rough output size estimate used to warn before a disk-space failure. */
export function estimateExportBytes(profile: ExportProfile, durationSeconds: number): number {
  const seconds = Math.max(0, durationSeconds);
  return Math.ceil((profile.bitrate / 8) * seconds);
}

export interface ExportSpaceCheck {
  ok: boolean;
  requiredBytes: number;
  freeBytes: number;
  reason: string;
}

/**
 * Pre-flight disk check. Keeps a 25% headroom (container overhead, muxer
 * rewrites, thumbnail) and treats an unknown free-space value (0) as "cannot
 * prove there is room" rather than assuming success.
 */
export function canStartExport(
  estimatedOutputBytes: number,
  freeBytes: number,
  headroomRatio = 1.25
): ExportSpaceCheck {
  const requiredBytes = Math.ceil(Math.max(0, estimatedOutputBytes) * Math.max(1, headroomRatio));
  const free = Math.max(0, Math.floor(freeBytes));
  if (free <= 0) {
    return {
      ok: false,
      requiredBytes,
      freeBytes: free,
      reason: "Free storage is unknown; refusing to start an export that may fill the disk",
    };
  }
  if (requiredBytes > free) {
    return {
      ok: false,
      requiredBytes,
      freeBytes: free,
      reason: `Not enough storage: need ${requiredBytes} bytes, ${free} free`,
    };
  }
  return { ok: true, requiredBytes, freeBytes: free, reason: "Enough storage for the export" };
}
