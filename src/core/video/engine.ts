/**
 * Vireon Shared Core — Unified video engine selection
 * ==================================================
 *
 * One decision point for every render/export request. The Web UI, the Android
 * UI and background jobs all call `selectVideoEngine()` instead of each
 * re-implementing "can I stream-copy this or must I re-encode?".
 *
 * Engines
 * -------
 *  - `native-fast-path` : MediaExtractor/MediaMuxer remux or trim, no re-encode
 *                         and no JS heap pressure. Implemented in VireonBridge.
 *  - `native-render`    : Reserved for a future native encoder. Only selected
 *                         when the device explicitly reports `nativeEncode`.
 *  - `web-render`       : Canvas/WebCodecs composition on the main thread.
 *
 * There is no "pretend" fallback: an engine is only returned if the
 * capabilities say it is actually available. When in doubt we choose the web
 * renderer, which is the proven path.
 */

import type { Clip, MediaItem } from "@/core/media/types";
import {
  createDefaultCapabilities,
  type NativeCapabilities,
} from "@/core/platform/capabilities";

export type VideoEngineId = "native-fast-path" | "native-render" | "web-render";

export type ExportPathType = "NATIVE_FAST_PATH" | "WEB_RENDER_PATH";

export interface NativeExportConfig {
  inputUri: string;
  startTime?: number;
  endTime?: number;
  outputFileName?: string;
}

export interface VideoEngineRequest {
  clips: Clip[];
  media: MediaItem[];
  captions?: unknown[];
  filters?: unknown[];
  vfx?: unknown[];
  overlays?: unknown[];
  audioTracks?: unknown[];
  /** Explicit override; otherwise taken from capabilities. */
  isNativePlatform?: boolean;
  outputFileName?: string;
}

export interface VideoEngineSelection {
  engine: VideoEngineId;
  /** Legacy name used by the export pipeline and the UI. */
  pathType: ExportPathType;
  reason: string;
  requiresReEncode: boolean;
  nativeConfig?: NativeExportConfig;
}

function trimmedClipConfig(
  clip: Clip,
  mediaItem: MediaItem,
  outputFileName?: string
): NativeExportConfig {
  return {
    inputUri: (mediaItem.nativePath || mediaItem.nativeUri)!,
    startTime: clip.in,
    endTime: clip.out,
    ...(outputFileName ? { outputFileName } : {}),
  };
}

/**
 * Decide which engine must handle this timeline.
 *
 * `capabilities` defaults to the web model, which means `isNativePlatform`
 * must be passed (or capabilities must report `native: true`) to ever get a
 * native engine.
 */
export function selectVideoEngine(
  request: VideoEngineRequest,
  capabilities: NativeCapabilities = createDefaultCapabilities(
    request.isNativePlatform ? "android" : "web"
  )
): VideoEngineSelection {
  const isNative =
    request.isNativePlatform !== undefined ? request.isNativePlatform : capabilities.native;

  if (!isNative) {
    return {
      engine: "web-render",
      pathType: "WEB_RENDER_PATH",
      reason: "Running in Web/Browser environment",
      requiresReEncode: true,
    };
  }

  if (!request.clips || request.clips.length === 0) {
    return {
      engine: "web-render",
      pathType: "WEB_RENDER_PATH",
      reason: "Timeline is empty",
      requiresReEncode: true,
    };
  }

  if (!capabilities.media.nativeFastPathExport) {
    return {
      engine: "web-render",
      pathType: "WEB_RENDER_PATH",
      reason: "Native fast path is not available on this device",
      requiresReEncode: true,
    };
  }

  if (request.clips.length > 1) {
    return complexTimeline(
      "Timeline contains multiple clips requiring cross-clip composition/transitions",
      capabilities
    );
  }

  if (request.captions && request.captions.length > 0) {
    return complexTimeline(
      "Timeline contains captions/text that require per-frame rendering",
      capabilities
    );
  }

  if (request.filters && request.filters.length > 0) {
    return complexTimeline("Timeline contains visual color filters", capabilities);
  }

  if (request.vfx && request.vfx.length > 0) {
    return complexTimeline("Timeline contains VFX effects", capabilities);
  }

  if (request.overlays && request.overlays.length > 0) {
    return complexTimeline("Timeline contains overlays or stickers", capabilities);
  }

  if (request.audioTracks && request.audioTracks.length > 0) {
    return complexTimeline(
      "Timeline contains multiple background audio tracks",
      capabilities
    );
  }

  const singleClip = request.clips[0];
  const mediaItem = request.media.find((m) => m.id === singleClip.mediaId);

  if (!mediaItem) {
    return {
      engine: "web-render",
      pathType: "WEB_RENDER_PATH",
      reason: "Clip media item not found",
      requiresReEncode: true,
    };
  }

  if (mediaItem.type !== "video") {
    return {
      engine: "web-render",
      pathType: "WEB_RENDER_PATH",
      reason: "Clip is a static image, requires video generation via canvas",
      requiresReEncode: true,
    };
  }

  if (!mediaItem.nativePath && !mediaItem.nativeUri) {
    return {
      engine: "web-render",
      pathType: "WEB_RENDER_PATH",
      reason: "Media item does not have a native file path or content URI",
      requiresReEncode: true,
    };
  }

  if (
    (singleClip.transitionIn && singleClip.transitionIn.type !== "none") ||
    (singleClip.transitionOut && singleClip.transitionOut.type !== "none")
  ) {
    return complexTimeline("Clip has transition effect", capabilities);
  }

  if (singleClip.speed && singleClip.speed !== 1) {
    return complexTimeline(
      "Clip has speed modification requiring sample resampling",
      capabilities
    );
  }

  return {
    engine: "native-fast-path",
    pathType: "NATIVE_FAST_PATH",
    reason: "Single video clip with stream copy or trim; no frame rendering needed",
    requiresReEncode: false,
    nativeConfig: trimmedClipConfig(singleClip, mediaItem, request.outputFileName),
  };
}

/**
 * A timeline that cannot be stream-copied. Use a native encoder only if the
 * device really exposes one; otherwise the web renderer is the only safe
 * execution path.
 */
function complexTimeline(
  reason: string,
  capabilities: NativeCapabilities
): VideoEngineSelection {
  if (capabilities.media.nativeEncode) {
    return {
      engine: "native-render",
      pathType: "WEB_RENDER_PATH",
      reason: `${reason} (native encoder requested)`,
      requiresReEncode: true,
    };
  }
  return {
    engine: "web-render",
    pathType: "WEB_RENDER_PATH",
    reason,
    requiresReEncode: true,
  };
}

/**
 * The reverse mapping used by callers that only know the legacy path type.
 * Kept explicit so an unknown path never silently becomes native.
 */
export function engineForPathType(pathType: ExportPathType): VideoEngineId {
  return pathType === "NATIVE_FAST_PATH" ? "native-fast-path" : "web-render";
}
