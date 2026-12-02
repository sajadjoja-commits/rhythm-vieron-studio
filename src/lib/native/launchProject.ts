/**
 * Native launch contract
 * ======================
 *
 * The Android launcher opens the editor with a small, validated query:
 *
 *   ?projectId=<id>&open=editor     open a saved project
 *   ?newProject=1&open=editor       start a fresh project
 *   ?newProject=1&aspect=9_16&resolution=1080&fps=30&source=blank[&panel=<tool>][&export=1][&exportQuality=<px>][&exportFps=<fps>][&projectName=<name>]
 *
 * The creation block and the editor deep-link block are validated here so the
 * WebView never trusts arbitrary values coming from a native Intent. The query
 * is consumed once on mount and removed from the URL so a later reload falls
 * back to the normal active-project storage.
 */

const PROJECT_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const ASPECT_ID_PATTERN = /^[0-9]{1,3}_[0-9]{1,3}$/;
const RESOLUTIONS = [480, 720, 1080, 1440, 2160];
const FPS_VALUES = [24, 30, 60];

export const EDITOR_PANEL_IDS = [
  "transition",
  "caption",
  "music",
  "filter",
  "vfx",
  "ratio",
  "overlay",
  "speed",
  "cover",
  "ai",
  "keyframe",
  "mask",
] as const;

export type EditorPanelId = (typeof EDITOR_PANEL_IDS)[number];

export type NativeSourceKind = "blank" | "media";

export interface NativeLaunchRequest {
  projectId?: string;
  newProject: boolean;
  openEditor: boolean;
  aspect?: string;
  resolution?: number;
  fps?: number;
  source?: NativeSourceKind;
  panel?: EditorPanelId;
  export?: boolean;
  exportQuality?: number;
  exportFps?: number;
  projectName?: string;
}

export function isValidProjectId(value: unknown): value is string {
  return typeof value === "string" && PROJECT_ID_PATTERN.test(value.trim());
}

function isPanelId(value: unknown): value is EditorPanelId {
  return typeof value === "string" && (EDITOR_PANEL_IDS as readonly string[]).includes(value);
}

export function readLaunchRequest(
  search: string = typeof window !== "undefined" ? window.location.search : ""
): NativeLaunchRequest {
  const params = new URLSearchParams(search);
  const rawId = params.get("projectId");
  const rawAspect = params.get("aspect");
  const rawResolution = params.get("resolution");
  const rawFps = params.get("fps");
  const rawSource = params.get("source");
  const rawPanel = params.get("panel");
  const rawExport = params.get("export");
  const rawExportQuality = params.get("exportQuality");
  const rawExportFps = params.get("exportFps");
  const rawName = params.get("projectName");

  const aspect =
    typeof rawAspect === "string" && ASPECT_ID_PATTERN.test(rawAspect.trim())
      ? rawAspect.trim()
      : undefined;

  const resolutionNumber = Number(rawResolution);
  const resolution =
    typeof rawResolution === "string" && RESOLUTIONS.includes(resolutionNumber) && Number.isFinite(resolutionNumber)
      ? resolutionNumber
      : undefined;

  const fpsNumber = Number(rawFps);
  const fps =
    typeof rawFps === "string" && FPS_VALUES.includes(fpsNumber) && Number.isFinite(fpsNumber)
      ? fpsNumber
      : undefined;

  const source: NativeSourceKind | undefined =
    rawSource === "media" ? "media" : rawSource === "blank" ? "blank" : undefined;

  const exportNumber = Number(rawExport);
  const exportRequested = rawExport === "1" || exportNumber === 1;

  const exportQualityNumber = Number(rawExportQuality);
  const exportQuality =
    typeof rawExportQuality === "string" && RESOLUTIONS.includes(exportQualityNumber)
      ? exportQualityNumber
      : undefined;

  const exportFpsNumber = Number(rawExportFps);
  const exportFps =
    typeof rawExportFps === "string" && FPS_VALUES.includes(exportFpsNumber) ? exportFpsNumber : undefined;

  const panel = isPanelId(rawPanel) ? rawPanel : undefined;

  const projectName =
    typeof rawName === "string" && rawName.trim().length > 0 ? rawName.trim().slice(0, 80) : undefined;

  return {
    projectId: isValidProjectId(rawId) ? rawId.trim() : undefined,
    newProject: params.get("newProject") === "1",
    openEditor: params.get("open") === "editor",
    aspect,
    resolution,
    fps,
    source,
    panel,
    export: exportRequested,
    exportQuality,
    exportFps,
    projectName,
  };
}

/** Remove launcher-only parameters while preserving every other query value. */
export function clearLaunchParams(): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  let changed = false;
  const keys = ["projectId", "newProject", "open", "aspect", "resolution", "fps", "source", "panel", "export", "exportQuality", "exportFps", "projectName"];
  for (const key of keys) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }
  if (changed) {
    window.history.replaceState(window.history.state, "", url.toString());
  }
}
