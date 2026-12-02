/**
 * Native launch contract
 * ======================
 *
 * The Android launcher opens the editor with a small, validated query:
 *
 *   ?projectId=<id>&open=editor     open a saved project
 *   ?newProject=1&open=editor       start a fresh project
 *
 * Parsing and validation live here so the WebView never trusts arbitrary
 * values from an Intent. The query is consumed once on mount and removed from
 * the URL so a later reload falls back to the normal active-project storage.
 */

const PROJECT_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export interface NativeLaunchRequest {
  projectId?: string;
  newProject: boolean;
  openEditor: boolean;
}

export function isValidProjectId(value: unknown): value is string {
  return typeof value === "string" && PROJECT_ID_PATTERN.test(value.trim());
}

export function readLaunchRequest(
  search: string = typeof window !== "undefined" ? window.location.search : ""
): NativeLaunchRequest {
  const params = new URLSearchParams(search);
  const rawId = params.get("projectId");
  return {
    projectId: isValidProjectId(rawId) ? rawId.trim() : undefined,
    newProject: params.get("newProject") === "1",
    openEditor: params.get("open") === "editor",
  };
}

/** Remove launcher-only parameters while preserving every other query value. */
export function clearLaunchParams(): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  let changed = false;
  for (const key of ["projectId", "newProject", "open"]) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }
  if (changed) {
    window.history.replaceState(window.history.state, "", url.toString());
  }
}
