import { Capacitor } from "@/lib/native";
import type { MediaItem, Clip } from "@/context/MediaContext";
import type { NativeCapabilities } from "@/core/platform/capabilities";
import {
  selectVideoEngine,
  type ExportPathType,
  type NativeExportConfig,
} from "@/core/video/engine";

export type { ExportPathType } from "@/core/video/engine";

export interface ExportDecisionContext {
  clips: Clip[];
  media: MediaItem[];
  captions?: any[];
  filters?: any[];
  vfx?: any[];
  overlays?: any[];
  audioTracks?: any[];
  isNativePlatform?: boolean;
  /** Live device capabilities; defaults to the conservative web model. */
  capabilities?: NativeCapabilities;
}

export interface ExportDecision {
  pathType: ExportPathType;
  reason: string;
  nativeConfig?: NativeExportConfig;
}

/**
 * Backwards-compatible facade over the shared `selectVideoEngine()` decision.
 *
 * The decision logic now lives in `src/core/video/engine.ts` so the Android UI
 * and background jobs use exactly the same policy as the Web export dialog.
 */
export function resolveExportPath(context: ExportDecisionContext): ExportDecision {
  const isNative =
    context.isNativePlatform !== undefined
      ? context.isNativePlatform
      : Capacitor.isNativePlatform();

  const selection = selectVideoEngine(
    { ...context, isNativePlatform: isNative },
    context.capabilities
  );

  return {
    pathType: selection.pathType,
    reason: selection.reason,
    nativeConfig: selection.nativeConfig,
  };
}
