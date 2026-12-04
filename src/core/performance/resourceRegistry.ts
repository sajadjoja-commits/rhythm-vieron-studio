/**
 * Vireon Shared Core — Project-scoped resource registry
 * ====================================================
 *
 * Long-lived caches (frame cache, decoder pools, tracked object URLs) register
 * a cleanup callback here. Switching or creating a project calls
 * `releaseProjectResources()` once, so memory is released deterministically
 * instead of waiting for the WebView to be destroyed.
 */

export type ProjectCleanup = () => void;

const cleanups = new Set<ProjectCleanup>();
let lastReleaseCount = 0;

/** Registers a cleanup and returns an unregister function. */
export function registerProjectCleanup(cleanup: ProjectCleanup): () => void {
  cleanups.add(cleanup);
  return () => {
    cleanups.delete(cleanup);
  };
}

/**
 * Runs every registered cleanup, swallowing individual failures so one broken
 * cache cannot block the project switch. Returns how many ran.
 */
export function releaseProjectResources(): number {
  let count = 0;
  for (const cleanup of Array.from(cleanups)) {
    try {
      cleanup();
      count++;
    } catch {
      // A failing cache must never break navigation.
    }
  }
  lastReleaseCount = count;
  return count;
}

export function projectCleanupCount(): number {
  return cleanups.size;
}

export function lastProjectReleaseCount(): number {
  return lastReleaseCount;
}

/** Test-only reset. */
export function _resetProjectCleanupsForTests(): void {
  cleanups.clear();
  lastReleaseCount = 0;
}
