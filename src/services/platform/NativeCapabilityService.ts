/**
 * Native capability service
 * =========================
 *
 * The single integration point between the dependency-free capability model in
 * `src/core/platform` and the real Android bridge. Everything else in the app
 * reads capabilities from here (or from the model directly in pure code).
 */

import { Capacitor, callNative, getNativeInfo, isPluginAvailable } from "@/lib/native";
import {
  createDefaultCapabilities,
  normalizeCapabilities,
  type NativeCapabilities,
} from "@/core/platform/capabilities";

let cached: NativeCapabilities | null = null;
let inflight: Promise<NativeCapabilities> | null = null;
const subscribers = new Set<(caps: NativeCapabilities) => void>();

function baseFromBootstrap(): NativeCapabilities {
  if (!Capacitor.isNativePlatform()) return createDefaultCapabilities("web");
  const info = getNativeInfo();
  if (!info) return createDefaultCapabilities("android");
  return normalizeCapabilities(
    {
      native: true,
      platform: info.platform,
      protocolVersion: info.protocolVersion,
      bridgeVersion: info.bridgeVersion,
      plugins: info.plugins,
      sdkInt: info.sdkInt,
      freeStorageBytes: info.freeStorageBytes,
      capabilities: info.capabilities,
    },
    createDefaultCapabilities("android")
  );
}

/** Synchronous snapshot from the bootstrap payload (no bridge round-trip). */
export function getCachedCapabilities(): NativeCapabilities {
  if (cached) return cached;
  cached = baseFromBootstrap();
  return cached;
}

/**
 * Full capabilities. On Android this asks `VireonSystem` for live device data
 * (memory, storage, ABI) and falls back to the synchronous bootstrap block.
 * Results are cached; pass `force` to re-probe after a plugin loads.
 */
export async function getCapabilities(force = false): Promise<NativeCapabilities> {
  const base = baseFromBootstrap();
  if (base.platform === "web") {
    cached = base;
    return base;
  }
  if (cached && !force) return cached;
  if (inflight && !force) return inflight;

  inflight = (async () => {
    try {
      const raw = isPluginAvailable("VireonSystem")
        ? await callNative("VireonSystem", "getCapabilities", {}, { timeoutMs: 8_000 })
        : isPluginAvailable("VireonNative")
          ? await callNative("VireonNative", "getCapabilities", {}, { timeoutMs: 8_000 })
          : null;
      const merged = raw ? normalizeCapabilities(raw, base) : base;
      cached = merged;
      subscribers.forEach((fn) => {
        try {
          fn(merged);
        } catch (err) {
          console.warn("[Capabilities] subscriber threw:", err);
        }
      });
      return merged;
    } catch (err) {
      console.warn("[Capabilities] probe failed, using bootstrap data:", err);
      cached = base;
      return base;
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}

/** Subscribe to capability refreshes. Returns an unsubscribe function. */
export function onCapabilitiesChanged(
  handler: (caps: NativeCapabilities) => void
): () => void {
  subscribers.add(handler);
  return () => subscribers.delete(handler);
}

/** Reset caches (tests / after a plugin registration). */
export function resetCapabilitiesCache(): void {
  cached = null;
  inflight = null;
}
