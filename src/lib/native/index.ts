/**
 * Vireon Native Bridge
 * ====================
 *
 * This module is the single replacement for the Capacitor runtime that the app
 * used to depend on. It exposes a very small, purpose-built subset of the
 * Capacitor API surface that Vireon actually needs:
 *
 *   - Capacitor  (platform detection, plugin registration, file src conversion)
 *   - Filesystem (native file access, in-memory fallback on the web)
 *   - App        (deep links / appUrlOpen events)
 *   - Browser    (external browser for OAuth)
 *   - Share      (system share sheet, files only)
 *   - Haptics    (vibration feedback)
 *
 * On Android the module talks to the Kotlin `VireonBridge` through a single
 * `@JavascriptInterface` object called `VireonNative`. Requests and responses
 * are JSON messages; large binaries are always written in chunks and never
 * serialized as one giant Base64 string.
 *
 * On the web (and in tests) every API degrades to a safe browser equivalent so
 * that the same application code runs in both environments.
 */

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export type NativePlatform = "android" | "ios" | "web";

export interface VireonNativeInterface {
  /** Fire-and-forget / async request entry point. */
  postMessage(message: string): void;
  /** Synchronous bootstrap info (JSON string). */
  getInfo(): string;
  /** Synchronous path -> WebView-servable URL conversion. */
  webPathFor(path: string): string;
}

/**
 * Protocol version implemented by this TypeScript bridge.
 *
 * v1: `{id, plugin, method, args}` requests, positional resolve callbacks.
 * v2: adds `protocol` + `operationId`, structured errors, capability discovery,
 *     progress events and real cancellation. v1 devices keep working because
 *     every new field is optional on the Kotlin side.
 */
export const NATIVE_PROTOCOL_VERSION = 2;

interface NativeInfo {
  native: boolean;
  platform: string;
  version: string;
  versionCode: number;
  plugins: string[];
  sdkInt?: number;
  mediaDir?: string;
  filesDir?: string;
  cacheDir?: string;
  protocolVersion?: number;
  bridgeVersion?: string;
  capabilities?: Record<string, any>;
  freeStorageBytes?: number;
}

export interface NativeOperationProgress {
  operationId: string;
  /** 0..1 when a total is known; null for indeterminate work. */
  ratio: number | null;
  processed: number;
  total: number;
  stage: string;
  message?: string;
}

/* -------------------------------------------------------------------------- */
/* Bridge core                                                                */
/* -------------------------------------------------------------------------- */

const DEFAULT_TIMEOUT_MS = 180_000;

let requestCounter = 0;
const pending = new Map<
  number,
  {
    resolve: (value: any) => void;
    reject: (reason: any) => void;
    timer: ReturnType<typeof setTimeout> | null;
    operationId?: string;
    onProgress?: (progress: NativeOperationProgress) => void;
  }
>();

/** operationId -> request id, so cancels and progress can find the call. */
const operationIndex = new Map<string, number>();

const listeners = new Map<string, Set<(payload: any) => void>>();

/** Hard ceiling for a single bridge message (chunks are ~2.7 MB base64). */
const MAX_MESSAGE_BYTES = 32 * 1024 * 1024;

const UNSAFE_METHODS = new Set(["exec", "eval", "shell", "readRawFile", "writeRawFile", "loadLibrary"]);

function getNative(): VireonNativeInterface | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as any).VireonNative as VireonNativeInterface | undefined;
  if (!candidate || typeof candidate.postMessage !== "function") return null;
  return candidate;
}

let cachedInfo: NativeInfo | null = null;

function readNativeInfo(): NativeInfo | null {
  if (cachedInfo) return cachedInfo;
  const native = getNative();
  if (!native) return null;
  try {
    const raw = native.getInfo();
    const parsed = JSON.parse(raw);
    if (parsed && parsed.native) {
      cachedInfo = {
        native: true,
        platform: parsed.platform || "android",
        version: parsed.version || "1.0.0",
        versionCode: Number(parsed.versionCode) || 0,
        plugins: Array.isArray(parsed.plugins) ? parsed.plugins : [],
        sdkInt: parsed.sdkInt,
        mediaDir: parsed.mediaDir,
        filesDir: parsed.filesDir,
        cacheDir: parsed.cacheDir,
        protocolVersion: Number(parsed.protocolVersion) || 1,
        bridgeVersion: typeof parsed.bridgeVersion === "string" ? parsed.bridgeVersion : "unknown",
        capabilities: parsed.capabilities && typeof parsed.capabilities === "object" ? parsed.capabilities : undefined,
        freeStorageBytes: Number(parsed.freeStorageBytes) || 0,
      };
      return cachedInfo;
    }
  } catch (err) {
    console.warn("[Native] Could not read native bootstrap info:", err);
  }
  return null;
}

export function isNativePlatform(): boolean {
  return readNativeInfo() !== null;
}

export function getPlatform(): NativePlatform {
  const info = readNativeInfo();
  if (!info) return "web";
  return info.platform === "android" ? "android" : "ios";
}

export function getNativeInfo(): NativeInfo | null {
  return readNativeInfo();
}

/** Protocol version reported by the attached Kotlin bridge (1 on legacy builds). */
export function getProtocolVersion(): number {
  return readNativeInfo()?.protocolVersion ?? 0;
}

/** Raw capability block reported by the native bridge, if any. */
export function getRawNativeCapabilities(): Record<string, any> | null {
  return readNativeInfo()?.capabilities ?? null;
}

export function isBridgeV2(): boolean {
  return getProtocolVersion() >= NATIVE_PROTOCOL_VERSION;
}

export function isPluginAvailable(name: string): boolean {
  const info = readNativeInfo();
  if (!info) return false;
  return info.plugins.includes(name);
}

/** Register a native event listener. Returns a handle with `remove()`. */
export function addNativeListener(event: string, handler: (payload: any) => void) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event)!.add(handler);
  return {
    remove: async () => {
      listeners.get(event)?.delete(handler);
    },
  };
}

function emitEvent(event: string, payload: any) {
  listeners.get(event)?.forEach((handler) => {
    try {
      handler(payload);
    } catch (err) {
      console.warn(`[Native] Listener for "${event}" threw:`, err);
    }
  });
}

export interface NativeCallOptions {
  timeoutMs?: number;
  /** Stable id used for progress events and cancellation. */
  operationId?: string;
  onProgress?: (progress: NativeOperationProgress) => void;
}

/**
 * Call a native plugin method. Resolves with the parsed response payload.
 * Rejects with `{ code, message, details }` if the native side reports an error.
 *
 * v2 additions (all optional, v1 bridges ignore them):
 *  - `protocol` tells Kotlin which front-end contract sent the request.
 *  - `operationId` enables progress events + real cancellation.
 */
export function callNative(
  plugin: string,
  method: string,
  args: Record<string, any> = {},
  options: NativeCallOptions = {}
): Promise<any> {
  const native = getNative();
  if (!native) {
    return Promise.reject(
      Object.assign(new Error(`Native bridge is not available (${plugin}.${method})`), {
        code: "BRIDGE_UNAVAILABLE",
      })
    );
  }

  if (!plugin || typeof plugin !== "string") {
    return Promise.reject(Object.assign(new Error("Native plugin name is required"), { code: "INVALID_ARGS" }));
  }
  if (typeof method !== "string" || !method || method.startsWith("_") || UNSAFE_METHODS.has(method)) {
    return Promise.reject(
      Object.assign(new Error(`Refusing unsafe native method: ${plugin}.${method}`), { code: "UNSAFE_METHOD" })
    );
  }
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return Promise.reject(Object.assign(new Error("Native args must be a plain object"), { code: "INVALID_ARGS" }));
  }

  const id = ++requestCounter;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // Accept an operationId inside args as well, so existing call sites that
  // already send `{ operationId }` get progress + cancellation for free.
  const operationId =
    options.operationId ||
    (typeof (args as any).operationId === "string" ? (args as any).operationId : undefined);

  return new Promise((resolve, reject) => {
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            pending.delete(id);
            if (operationId) operationIndex.delete(operationId);
            reject(
              Object.assign(new Error(`Native call timed out: ${plugin}.${method}`), {
                code: "TIMEOUT",
              })
            );
          }, timeoutMs)
        : null;

    pending.set(id, { resolve, reject, timer, operationId, onProgress: options.onProgress });
    if (operationId) operationIndex.set(operationId, id);

    let message: string;
    try {
      message = JSON.stringify({
        id,
        plugin,
        method,
        args,
        protocol: NATIVE_PROTOCOL_VERSION,
        ...(operationId ? { operationId } : {}),
      });
    } catch (err: any) {
      pending.delete(id);
      if (timer) clearTimeout(timer);
      if (operationId) operationIndex.delete(operationId);
      reject(Object.assign(new Error(err?.message || "Native arguments are not serialisable"), { code: "INVALID_ARGS" }));
      return;
    }

    if (message.length > MAX_MESSAGE_BYTES) {
      pending.delete(id);
      if (timer) clearTimeout(timer);
      if (operationId) operationIndex.delete(operationId);
      reject(
        Object.assign(new Error(`Native message exceeds ${MAX_MESSAGE_BYTES} bytes`), {
          code: "MESSAGE_TOO_LARGE",
        })
      );
      return;
    }

    try {
      native.postMessage(message);
    } catch (err: any) {
      pending.delete(id);
      if (timer) clearTimeout(timer);
      if (operationId) operationIndex.delete(operationId);
      reject(Object.assign(new Error(err?.message || "Failed to post native message"), { code: "POST_FAILED" }));
    }
  });
}

/**
 * Ask the native side to stop a long-running operation. The originating
 * `callNative()` promise rejects with `{ code: "CANCELLED", cancelled: true }`
 * once Kotlin confirms, so callers never have to poll for cancellation.
 */
export async function cancelNativeOperation(operationId: string): Promise<{ cancelled: boolean }> {
  if (!operationId) return { cancelled: false };
  if (!isNativePlatform()) return { cancelled: false };
  try {
    return await callNative("VireonMedia", "cancelMediaOperation", { operationId }, { timeoutMs: 10_000 });
  } catch (err) {
    console.warn("[Native] cancel failed:", err);
    return { cancelled: false };
  }
}

/** Resolve a native file path to a URL the WebView can load. */
export function convertFileSrc(path: string): string {
  if (!path) return "";
  if (/^(https?:|data:|blob:|content:)/i.test(path)) {
    // content:// URIs are returned as-is; the native side serves them through
    // its own file handler when a WebView-renderable URL is required.
    return path;
  }
  // file:// paths must also go through the asset loader: the WebView has
  // file access disabled and can only read the virtual https origin.
  const plain = path.replace(/^file:\/\//i, "");
  const native = getNative();
  if (native && typeof native.webPathFor === "function") {
    try {
      const mapped = native.webPathFor(plain);
      if (mapped) return mapped;
    } catch {
      /* ignore */
    }
  }
  return path;
}

/* -------------------------------------------------------------------------- */
/* Global callback surface used by Kotlin                                     */
/* -------------------------------------------------------------------------- */

if (typeof window !== "undefined") {
  (window as any).__vireonBridge = {
    resolve(id: number, ok: boolean, payloadJson: string) {
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      if (entry.timer) clearTimeout(entry.timer);
      if (entry.operationId) operationIndex.delete(entry.operationId);
      let payload: any = null;
      try {
        payload = payloadJson ? JSON.parse(payloadJson) : null;
      } catch (err) {
        entry.reject(Object.assign(new Error("Malformed native response"), { code: "BAD_RESPONSE" }));
        return;
      }
      if (ok) {
        entry.resolve(payload);
      } else {
        const cancelled = payload?.cancelled === true || payload?.code === "CANCELLED";
        entry.reject(
          Object.assign(new Error(payload?.message || "Native call failed"), {
            code: payload?.code || "NATIVE_ERROR",
            details: payload,
            ...(cancelled ? { cancelled: true } : {}),
          })
        );
      }
    },
    event(name: string, payloadJson: string) {
      let payload: any = null;
      try {
        payload = payloadJson ? JSON.parse(payloadJson) : null;
      } catch {
        payload = payloadJson;
      }

      if (name === "operationProgress" && payload && typeof payload === "object") {
        const operationId = String(payload.operationId || "");
        const requestId = operationId ? operationIndex.get(operationId) : undefined;
        const entry = requestId != null ? pending.get(requestId) : undefined;
        if (entry?.onProgress) {
          const processed = Number(payload.processed) || 0;
          const total = Number(payload.total) || 0;
          const ratio =
            typeof payload.ratio === "number"
              ? payload.ratio
              : total > 0
                ? Math.min(1, Math.max(0, processed / total))
                : null;
          entry.onProgress({
            operationId,
            ratio,
            processed,
            total,
            stage: String(payload.stage || "working"),
            message: payload.message ? String(payload.message) : undefined,
          });
        }
      }

      emitEvent(name, payload);
      if (name === "operationProgress") emitEvent("progress", payload);
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Plugin registration                                                        */
/* -------------------------------------------------------------------------- */

const pluginCache = new Map<string, any>();

/**
 * Mirrors Capacitor's `registerPlugin`. Returns a proxy whose methods are
 * marshalled to the native bridge. Calls to unknown plugins fail loudly with
 * the same `plugin_not_installed` style error Capacitor used, so existing
 * capability checks keep working.
 */
export function registerPlugin<T = any>(name: string): T {
  if (pluginCache.has(name)) return pluginCache.get(name);

  const proxy = new Proxy(
    {},
    {
      get(_target, prop: string) {
        if (prop === "$$name") return name;
        if (prop === "addListener") {
          return async (event: string, handler: (payload: any) => void) => {
            if (!isPluginAvailable(name)) {
              throw Object.assign(new Error(`Plugin "${name}" is not installed`), {
                code: "plugin_not_installed",
              });
            }
            return addNativeListener(event, handler);
          };
        }
        if (prop === "removeAllListeners") {
          return async () => {
            listeners.clear();
          };
        }
        if (prop === "removeListener") {
          return async () => ({});
        }
        if (typeof prop !== "string") return undefined;

        return (args: Record<string, any> = {}, callOptions: NativeCallOptions = {}) => {
          if (!isPluginAvailable(name)) {
            return Promise.reject(
              Object.assign(new Error(`Plugin "${name}" is not installed`), {
                code: "plugin_not_installed",
              })
            );
          }
          // Long running operations get a longer window.
          const timeoutMs =
            prop === "transcribe" || prop === "generateProxyVideo" || prop === "exportMediaNatively" || prop === "generateWaveform"
              ? 0
              : DEFAULT_TIMEOUT_MS;
          return callNative(name, prop, args, {
            timeoutMs,
            operationId: callOptions.operationId,
            onProgress: callOptions.onProgress,
          });
        };
      },
    }
  );

  pluginCache.set(name, proxy);
  return proxy as T;
}

/* -------------------------------------------------------------------------- */
/* Filesystem shim                                                            */
/* -------------------------------------------------------------------------- */

export const Directory = {
  Documents: "DOCUMENTS",
  Data: "DATA",
  Cache: "CACHE",
  External: "EXTERNAL",
  ExternalStorage: "EXTERNAL_STORAGE",
  Temporary: "CACHE",
} as const;

export type DirectoryType = (typeof Directory)[keyof typeof Directory];

export const Encoding = {
  UTF8: "utf8",
  ASCII: "ascii",
  BASE64: "base64",
} as const;

interface WriteFileOptions {
  path: string;
  data: string;
  directory?: string;
  encoding?: string;
  recursive?: boolean;
}

interface ReadFileOptions {
  path: string;
  directory?: string;
  encoding?: string;
}

interface FilePathOptions {
  path: string;
  directory?: string;
}

const webFileStore = new Map<string, string>();

function webKey(opts: FilePathOptions): string {
  return `${opts.directory || Directory.Documents}/${opts.path}`.replace(/\/+/g, "/");
}

function base64ToBlobUrl(base64: string, mime: string): string {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return URL.createObjectURL(new Blob([bytes], { type: mime }));
  } catch {
    return "";
  }
}

function guessMime(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() || "";
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    mp4: "video/mp4",
    webm: "video/webm",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    m4a: "audio/mp4",
    json: "application/json",
    txt: "text/plain",
    html: "text/html",
  };
  return map[ext] || "application/octet-stream";
}

const FilesystemImpl = {
  async writeFile(options: WriteFileOptions) {
    if (isNativePlatform()) {
      return callNative("VireonFilesystem", "writeFile", options);
    }
    const data =
      options.encoding === Encoding.BASE64
        ? base64ToBlobUrl(options.data, guessMime(options.path))
        : `data:text/plain;charset=utf-8,${encodeURIComponent(options.data)}`;
    webFileStore.set(webKey(options), data);
    return { uri: data };
  },

  async appendFile(options: WriteFileOptions) {
    if (isNativePlatform()) {
      return callNative("VireonFilesystem", "appendFile", options);
    }
    const existing = webFileStore.get(webKey(options)) || "";
    webFileStore.set(webKey(options), existing);
    return { uri: existing };
  },

  async readFile(options: ReadFileOptions) {
    if (isNativePlatform()) {
      return callNative("VireonFilesystem", "readFile", options);
    }
    const value = webFileStore.get(webKey(options)) || "";
    return { data: value };
  },

  async deleteFile(options: FilePathOptions) {
    if (isNativePlatform()) {
      return callNative("VireonFilesystem", "deleteFile", options);
    }
    webFileStore.delete(webKey(options));
    return {};
  },

  async mkdir(options: FilePathOptions & { recursive?: boolean }) {
    if (isNativePlatform()) {
      return callNative("VireonFilesystem", "mkdir", options);
    }
    return {};
  },

  async stat(options: FilePathOptions) {
    if (isNativePlatform()) {
      return callNative("VireonFilesystem", "stat", options);
    }
    const value = webFileStore.get(webKey(options));
    return {
      type: value ? "file" : "directory",
      size: value ? value.length : 0,
      mtime: Date.now(),
      uri: value || "",
    };
  },

  async readdir(options: FilePathOptions) {
    if (isNativePlatform()) {
      return callNative("VireonFilesystem", "readdir", options);
    }
    const prefix = `${options.directory || Directory.Documents}/`;
    const files = Array.from(webFileStore.keys())
      .filter((k) => k.startsWith(prefix) && k !== prefix)
      .map((k) => {
        const name = k.slice(prefix.length);
        return { name, type: "file", size: 0, mtime: Date.now(), uri: webFileStore.get(k) || "" };
      });
    return { files };
  },

  async getUri(options: FilePathOptions) {
    if (isNativePlatform()) {
      return callNative("VireonFilesystem", "getUri", options);
    }
    return { uri: webFileStore.get(webKey(options)) || "" };
  },
};

export const Filesystem = FilesystemImpl;

/* -------------------------------------------------------------------------- */
/* Share / Browser / App / Haptics shims                                      */
/* -------------------------------------------------------------------------- */

export interface ShareOptions {
  title?: string;
  text?: string;
  url?: string;
  files?: string[];
  dialogTitle?: string;
}

export const Share = {
  async share(options: ShareOptions) {
    if (isNativePlatform()) {
      return callNative("VireonShare", "share", options as any);
    }
    const nav = typeof navigator !== "undefined" ? (navigator as any) : null;
    if (nav?.share) {
      await nav.share({
        title: options.title,
        text: options.text,
        url: options.files?.[0] || options.url,
      });
      return {};
    }
    if (options.text && nav?.clipboard) {
      await nav.clipboard.writeText(options.text);
    }
    return {};
  },
};

export const Browser = {
  async open(options: { url: string; presentationStyle?: string }) {
    if (isNativePlatform()) {
      return callNative("VireonBrowser", "open", options as any);
    }
    if (typeof window !== "undefined") {
      window.open(options.url, "_blank", "noopener,noreferrer");
    }
    return {};
  },
  async close() {
    // External browsers cannot be closed programmatically; the user simply
    // returns to the app through the deep link.
    return {};
  },
};

export const App = {
  async addListener(event: string, handler: (payload: any) => void) {
    if (event === "appUrlOpen" && isNativePlatform()) {
      return addNativeListener("appUrlOpen", handler);
    }
    return { remove: async () => {} };
  },
  async getLaunchUrl() {
    if (isNativePlatform()) {
      try {
        const res = await callNative("VireonApp", "getLaunchUrl", {});
        if (res && res.url) return { url: res.url };
      } catch {
        /* ignore */
      }
    }
    return null;
  },
};

export const ImpactStyle = {
  Heavy: "HEAVY",
  Medium: "MEDIUM",
  Light: "LIGHT",
} as const;

export const NotificationType = {
  Success: "SUCCESS",
  Warning: "WARNING",
  Error: "ERROR",
} as const;

function webVibrate(pattern: number | number[]) {
  try {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      (navigator as any).vibrate(pattern);
    }
  } catch {
    /* ignore */
  }
}

export const Haptics = {
  async impact(options: { style?: string }) {
    if (isNativePlatform()) {
      return callNative("VireonHaptics", "impact", options as any);
    }
    webVibrate(10);
    return {};
  },
  async selectionStart() {
    return {};
  },
  async selectionChanged() {
    if (isNativePlatform()) {
      return callNative("VireonHaptics", "selection", {});
    }
    webVibrate(5);
    return {};
  },
  async selectionEnd() {
    return {};
  },
  async notification(options: { type?: string }) {
    if (isNativePlatform()) {
      return callNative("VireonHaptics", "notification", options as any);
    }
    webVibrate([8, 40, 8]);
    return {};
  },
};

/* -------------------------------------------------------------------------- */
/* Capacitor-compatible facade                                                */
/* -------------------------------------------------------------------------- */

export const Capacitor = {
  isNativePlatform,
  isNative: isNativePlatform,
  getPlatform,
  isPluginAvailable,
  convertFileSrc,
  registerPlugin,
  getPlatformInfo: async () => ({ platform: getPlatform(), native: isNativePlatform() }),
};

export const ALL_NATIVE_PLUGINS = [
  "VireonNative",
  "VireonMedia",
  "VireonFilesystem",
  "VireonShare",
  "VireonBrowser",
  "VireonHaptics",
  "VireonApp",
  "VireonSystem",
  "VireonProjects",
  "VireonEditor",
  "VireonUpdate",
] as const;

export default Capacitor;
