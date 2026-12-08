/**
 * Vireon Shared Core — Platform capabilities
 * ==========================================
 *
 * A single, serialisable description of what the current runtime can actually
 * do. The Web UI and the Android UI both read this model instead of probing
 * `window.VireonNative`, `Capacitor` or Kotlin directly.
 *
 * This module is intentionally dependency-free so it can run in a browser, in
 * a WebView, in a worker, in tests and (mirrored) inside Kotlin.
 */

/** Bumped whenever the JS <-> Kotlin message/response shape changes. */
export const BRIDGE_PROTOCOL_VERSION = 2;

export type RuntimePlatform = "web" | "android" | "ios";

export type PerformanceTier = "low" | "medium" | "high" | "flagship" | "unknown";

export interface DeviceCapabilities {
  sdkInt?: number;
  abis: string[];
  cpuCores: number;
  /** Android `ActivityManager.memoryClass` (MB of heap the app may use). */
  memoryClassMB: number;
  totalMemoryMB: number;
  availableMemoryMB: number;
  performanceTier: PerformanceTier;
}

export interface StorageCapabilities {
  freeBytes: number;
  totalBytes: number;
  /** True when MediaStore exports are implemented on this platform. */
  mediaStore: boolean;
}

export interface MediaCapabilities {
  nativeMetadata: boolean;
  nativeThumbnails: boolean;
  nativeFastPathExport: boolean;
  /** Reserved for a future native encoder; false until it exists. */
  nativeEncode: boolean;
  webRender: boolean;
}

export interface AICapabilities {
  /** A native Kotlin AI runtime is actually registered and callable. */
  nativeRuntime: boolean;
  onnx: boolean;
  mlkit: boolean;
  /** Native MediaPipe Tasks (segmentation, face detection) is registered. */
  mediapipe: boolean;
  whisperCpp: boolean;
  /** The ONNX/WASM providers in the web bundle can run. */
  webFallback: boolean;
}

export interface SystemCapabilities {
  edgeToEdge: boolean;
  systemBars: boolean;
  deepLinks: boolean;
  backgroundJobs: boolean;
  /** Signed APK update check/download through the system installer. */
  apkUpdater: boolean;
  /** Silent web-bundle swap. Stays false until a native loader is device-tested. */
  bundleOta: boolean;
}

export interface NativeCapabilities {
  platform: RuntimePlatform;
  native: boolean;
  protocolVersion: number;
  bridgeVersion: string;
  plugins: string[];
  device: DeviceCapabilities;
  storage: StorageCapabilities;
  media: MediaCapabilities;
  ai: AICapabilities;
  system: SystemCapabilities;
}

export const KNOWN_NATIVE_PLUGINS = [
  "VireonNative",
  "VireonMedia",
  "VireonFilesystem",
  "VireonShare",
  "VireonBrowser",
  "VireonHaptics",
  "VireonApp",
  "VireonSystem",
  "VireonUpdate",
] as const;

/** Safe defaults used on the web, during SSG, and before the bridge answers. */
export function createDefaultCapabilities(
  platform: RuntimePlatform = "web"
): NativeCapabilities {
  return {
    platform,
    native: platform !== "web",
    protocolVersion: platform === "web" ? 0 : 1,
    bridgeVersion: "web",
    plugins:
      platform === "web" ? [] : KNOWN_NATIVE_PLUGINS.filter((p) => p !== "VireonSystem"),
    device: {
      abis: [],
      cpuCores:
        typeof navigator !== "undefined" && navigator.hardwareConcurrency
          ? navigator.hardwareConcurrency
          : 0,
      memoryClassMB: 0,
      totalMemoryMB: 0,
      availableMemoryMB: 0,
      performanceTier: "unknown",
    },
    storage: { freeBytes: 0, totalBytes: 0, mediaStore: platform !== "web" },
    media: {
      nativeMetadata: platform !== "web",
      nativeThumbnails: platform !== "web",
      nativeFastPathExport: platform !== "web",
      nativeEncode: false,
      webRender: true,
    },
    ai: {
      nativeRuntime: false,
      onnx: true,
      mlkit: false,
      mediapipe: false,
      whisperCpp: false,
      webFallback: true,
    },
    system: {
      edgeToEdge: false,
      systemBars: false,
      deepLinks: platform !== "web",
      backgroundJobs: false,
      apkUpdater: false,
      bundleOta: false,
    },
  };
}

function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/**
 * Normalise the JSON payload returned by `VireonNative.getInfo()` /
 * `VireonSystem.getCapabilities()` into the canonical model.
 *
 * Unknown / missing fields fall back to conservative values so a v1 bridge
 * keeps working with a v2 front-end.
 */
export function normalizeCapabilities(
  raw: any,
  fallback: NativeCapabilities = createDefaultCapabilities("android")
): NativeCapabilities {
  if (!raw || typeof raw !== "object") return fallback;

  const platform: RuntimePlatform =
    raw.platform === "android" || raw.platform === "ios" || raw.platform === "web"
      ? raw.platform
      : fallback.platform;

  const plugins = strings(raw.plugins).length
    ? strings(raw.plugins)
    : fallback.plugins;

  const rawCaps = raw.capabilities && typeof raw.capabilities === "object" ? raw.capabilities : {};
  const device = rawCaps.device && typeof rawCaps.device === "object" ? rawCaps.device : {};
  const storage = rawCaps.storage && typeof rawCaps.storage === "object" ? rawCaps.storage : {};
  const media = rawCaps.media && typeof rawCaps.media === "object" ? rawCaps.media : {};
  const ai = rawCaps.ai && typeof rawCaps.ai === "object" ? rawCaps.ai : {};
  const system = rawCaps.system && typeof rawCaps.system === "object" ? rawCaps.system : {};

  const native = bool(raw.native, typeof raw.native === "boolean" ? raw.native : platform !== "web");
  const hasPlugin = (name: string) => plugins.includes(name);

  return {
    platform,
    native,
    protocolVersion: num(raw.protocolVersion, native ? 1 : 0),
    bridgeVersion: typeof raw.bridgeVersion === "string" ? raw.bridgeVersion : "unknown",
    plugins,
    device: {
      sdkInt: raw.sdkInt != null ? num(raw.sdkInt) : device.sdkInt != null ? num(device.sdkInt) : undefined,
      abis: strings(device.abis).length ? strings(device.abis) : fallback.device.abis,
      cpuCores: num(device.cpuCores, fallback.device.cpuCores),
      memoryClassMB: num(device.memoryClassMB, fallback.device.memoryClassMB),
      totalMemoryMB: num(device.totalMemoryMB, fallback.device.totalMemoryMB),
      availableMemoryMB: num(device.availableMemoryMB, fallback.device.availableMemoryMB),
      performanceTier:
        device.performanceTier === "low" ||
        device.performanceTier === "medium" ||
        device.performanceTier === "high" ||
        device.performanceTier === "flagship"
          ? device.performanceTier
          : fallback.device.performanceTier,
    },
    storage: {
      freeBytes: num(raw.freeStorageBytes, num(storage.freeBytes, fallback.storage.freeBytes)),
      totalBytes: num(storage.totalBytes, fallback.storage.totalBytes),
      mediaStore: bool(storage.mediaStore, hasPlugin("VireonMedia")),
    },
    media: {
      // A v1 bridge still implements these media methods, so derive them from
      // the plugin list when the explicit capability block is missing.
      nativeMetadata: bool(media.nativeMetadata, hasPlugin("VireonMedia")),
      nativeThumbnails: bool(media.nativeThumbnails, hasPlugin("VireonMedia")),
      nativeFastPathExport: bool(media.nativeFastPathExport, hasPlugin("VireonMedia")),
      nativeEncode: bool(media.nativeEncode, false),
      webRender: bool(media.webRender, true),
    },
    ai: {
      nativeRuntime: bool(ai.nativeRuntime, hasPlugin("VireonAI")),
      onnx: bool(ai.onnx, fallback.ai.onnx),
      // Never infer ML Kit or whisper.cpp from the plugin presence: they are
      // separate runtimes and must be reported explicitly by the bridge.
      mlkit: bool(ai.mlkit, false),
      mediapipe: bool(ai.mediapipe, hasPlugin("VireonAI")),
      whisperCpp: bool(ai.whisperCpp, false),
      webFallback: bool(ai.webFallback, true),
    },
    system: {
      edgeToEdge: bool(system.edgeToEdge, platform === "android"),
      systemBars: bool(system.systemBars, hasPlugin("VireonSystem")),
      deepLinks: bool(system.deepLinks, hasPlugin("VireonApp")),
      backgroundJobs: bool(system.backgroundJobs, false),
      apkUpdater: bool(system.apkUpdater, hasPlugin("VireonUpdate")),
      bundleOta: bool(system.bundleOta, false),
    },
  };
}

/** Shallow-merge a capability patch, keeping nested groups intact. */
export function mergeCapabilities(
  base: NativeCapabilities,
  patch: Partial<NativeCapabilities>
): NativeCapabilities {
  return {
    ...base,
    ...patch,
    device: { ...base.device, ...(patch.device || {}) },
    storage: { ...base.storage, ...(patch.storage || {}) },
    media: { ...base.media, ...(patch.media || {}) },
    ai: { ...base.ai, ...(patch.ai || {}) },
    system: { ...base.system, ...(patch.system || {}) },
  };
}

/** True when the front-end understands the bridge it is talking to. */
export function isBridgeCompatible(caps: NativeCapabilities): boolean {
  return !caps.native || caps.protocolVersion >= BRIDGE_PROTOCOL_VERSION;
}
