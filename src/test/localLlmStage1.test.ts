import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LocalLlmModelManager,
  assessLocalLlmDevice,
  hasLocalLlmConsent,
  setLocalLlmConsent,
} from "@/services/ai/localLlmModel";
import {
  createMemoryLlmFileStore,
  resetLocalLlmFileStore,
  setLocalLlmFileStore,
  type LocalLlmFileStore,
} from "@/services/ai/localLlm/fileStore";
import { DEFAULT_LOCAL_LLM_MODEL, LOCAL_LLM_MODELS } from "@/services/ai/localLlm/spec";
import {
  LOCAL_LLM_CONSENT_KEY,
  LOCAL_LLM_EVENT,
  LocalLlmError,
  type LocalLlmInferenceVerification,
  type LocalLlmModelSpec,
  type LocalLlmProgress,
} from "@/services/ai/localLlm/types";
import { resolveLlmCachePath, contentTypeForModelFile } from "@/services/ai/localLlm/cacheKeys";
import type { LocalLlmWorkerClient } from "@/services/ai/localLlm/workerClient";
import type { ResumableDownload } from "@/services/ai/modelDownloadStorage";
import { normalizeLlmOutput } from "@/lib/workers/localLlmWorkerHelpers";

const MB = 1024 * 1024;
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const encoder = new TextEncoder();

function makeFile(path: string, content: Uint8Array | string, urlName = path) {
  const bytes = typeof content === "string" ? encoder.encode(content) : content;
  return {
    path,
    bytes,
    file: {
      path,
      url: `https://example.invalid/repo/${urlName}`,
      sizeBytes: bytes.byteLength,
      sha256: sha256(bytes),
    },
  };
}

const CONFIG = makeFile("config.json", '{"model_type":"qwen2"}');
const WEIGHTS = makeFile(
  "onnx/model_quantized.onnx",
  new Uint8Array(Array.from({ length: 64 }, (_, i) => (i * 7 + 3) % 251))
);

function testSpec(overrides: Partial<LocalLlmModelSpec> = {}): LocalLlmModelSpec {
  const files = [CONFIG.file, WEIGHTS.file];
  return {
    id: "test-local-llm",
    name: "Test LLM",
    nameAr: "اختبار",
    version: "test-1",
    task: "chat",
    format: "onnx-transformers",
    runtime: "transformers.js-wasm",
    remoteId: "test/local-llm",
    revision: "main",
    files,
    sizeBytes: files.reduce((sum, f) => sum + f.sizeBytes, 0),
    license: "MIT",
    sourceUrl: "https://example.invalid/repo",
    minRamMB: 1024,
    recommendedRamMB: 2048,
    minFreeStorageMB: 50,
    contextTokens: 2048,
    descriptionAr: "test",
    descriptionEn: "test",
    ...overrides,
  };
}

const registered: LocalLlmModelSpec[] = [];
function registerSpec(spec: LocalLlmModelSpec): LocalLlmModelSpec {
  LOCAL_LLM_MODELS.push(spec);
  registered.push(spec);
  return spec;
}

function responseFor(bytes: Uint8Array, status = 200, statusText = "OK"): Response {
  return new Response(bytes as unknown as BodyInit, { status, statusText });
}

function bytesOfFetch(url: string): Uint8Array {
  if (url === CONFIG.file.url) return CONFIG.bytes;
  if (url === WEIGHTS.file.url) return WEIGHTS.bytes;
  throw new Error(`Unexpected fetch URL: ${url}`);
}

const eligible = {
  eligible: true,
  runtimeSupported: true,
  memoryMB: 8192,
  memoryKnown: true,
  freeStorageMB: 4096,
  storageKnown: true,
  requiredMemoryMB: 1024,
  requiredStorageMB: 50,
  reasons: [],
};

interface FakeWorker extends LocalLlmWorkerClient {
  calls: { load: number; generate: number; verify: number; unload: number; cancel: number };
}

function fakeWorker(
  options: {
    verify?: (
      model: LocalLlmModelSpec,
      signal?: AbortSignal
    ) => Promise<LocalLlmInferenceVerification>;
    generate?: LocalLlmWorkerClient["generate"];
  } = {}
): FakeWorker {
  let loaded: string | null = null;
  const calls = { load: 0, generate: 0, verify: 0, unload: 0, cancel: 0 };
  const client: FakeWorker = {
    calls,
    isLoaded: (id) => loaded === id,
    loadedModelId: () => loaded,
    async load(model) {
      calls.load++;
      loaded = model.id;
      return { loadMs: 4 };
    },
    async generate(modelId, messages, genOptions) {
      calls.generate++;
      if (options.generate) return await options.generate(modelId, messages, genOptions);
      const last = messages[messages.length - 1]?.content ?? "";
      return { text: `echo:${last}`, durationMs: 2, modelId };
    },
    async verify(model, signal) {
      calls.verify++;
      if (options.verify) return await options.verify(model, signal);
      return { ok: true, sample: "OK", loadMs: 12, inferenceMs: 6 };
    },
    async unload() {
      calls.unload++;
      loaded = null;
    },
    cancel() {
      calls.cancel++;
      loaded = null;
    },
  };
  return client;
}

interface MemoryResumable extends ResumableDownload {
  readonly data: Uint8Array;
  readonly discarded: boolean;
  readonly closed: boolean;
}

function createMemoryResumable(initial?: Uint8Array): MemoryResumable {
  let data = initial ? new Uint8Array(initial) : new Uint8Array(0);
  let closed = false;
  let discarded = false;
  return {
    get data() {
      return data;
    },
    get discarded() {
      return discarded;
    },
    get closed() {
      return closed;
    },
    get existingBytes() {
      return data.length;
    },
    async append(chunk) {
      if (closed) throw new Error("Resumable download already closed");
      const next = new Uint8Array(data.length + chunk.byteLength);
      next.set(data, 0);
      next.set(chunk, data.length);
      data = next;
    },
    async readAll() {
      closed = true;
      return data.slice().buffer;
    },
    async toBlob() {
      closed = true;
      return new Blob([data.slice()]);
    },
    async readChunks(onChunk) {
      closed = true;
      onChunk(data.slice());
    },
    async close() {
      closed = true;
    },
    async discard() {
      closed = true;
      discarded = true;
      data = new Uint8Array(0);
    },
  };
}

function resumableFactory() {
  const parts = new Map<string, MemoryResumable>();
  const calls: string[] = [];
  return {
    parts,
    calls,
    open: async (key: string, options?: { discardExisting?: boolean }) => {
      calls.push(options?.discardExisting ? `${key}:discard` : key);
      let part = parts.get(key);
      if (options?.discardExisting) {
        if (part) await part.discard();
        part = createMemoryResumable();
        parts.set(key, part);
        return part;
      }
      if (!part) {
        part = createMemoryResumable();
        parts.set(key, part);
      }
      return part;
    },
  };
}

function managerFor(
  spec: LocalLlmModelSpec,
  deps: Partial<ConstructorParameters<typeof LocalLlmModelManager>[0]> = {}
) {
  return new LocalLlmModelManager({
    fileStore: createMemoryLlmFileStore(),
    worker: fakeWorker(),
    assessDevice: async () => eligible,
    getConsent: () => true,
    fetchImpl: vi.fn(async (input: any) => responseFor(bytesOfFetch(String(input)))) as any,
    openResumable: async () => null,
    ...deps,
  });
}

beforeEach(() => {
  localStorage.clear();
  resetLocalLlmFileStore();
});

afterEach(() => {
  while (registered.length > 0) {
    const spec = registered.pop()!;
    const index = LOCAL_LLM_MODELS.indexOf(spec);
    if (index >= 0) LOCAL_LLM_MODELS.splice(index, 1);
  }
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase 1 local LLM model catalogue and offline contract", () => {
  it("ships verified Qwen2.5 catalogue entries with real hashes and a bundled WASM runtime", () => {
    const spec = DEFAULT_LOCAL_LLM_MODEL;
    expect(spec.id).toBe("qwen2.5-0.5b-instruct-onnx-q8");
    expect(spec.remoteId).toBe("onnx-community/Qwen2.5-0.5B-Instruct");
    const paths = spec.files.map((f) => f.path);
    expect(paths).toEqual([
      "config.json",
      "tokenizer_config.json",
      "tokenizer.json",
      "generation_config.json",
      "special_tokens_map.json",
      "onnx/model_quantized.onnx",
    ]);
    for (const file of spec.files) {
      expect(file.url.startsWith("https://huggingface.co/onnx-community/Qwen2.5-0.5B-Instruct/")).toBe(
        true
      );
      expect(file.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(file.sizeBytes).toBeGreaterThan(0);
    }
    expect(spec.sizeBytes).toBe(spec.files.reduce((sum, f) => sum + f.sizeBytes, 0));
    expect(spec.sizeBytes).toBeGreaterThan(480 * MB);
    expect(spec.minRamMB).toBeGreaterThan(0);
    expect(spec.minFreeStorageMB).toBeGreaterThan(spec.files.reduce((s, f) => s + f.sizeBytes, 0) / MB);

    // The worker is strictly offline: no fetch, remote models disabled, custom cache only.
    const workerSource = readFileSync(
      resolve(process.cwd(), "src/lib/workers/localLlm.worker.ts"),
      "utf8"
    );
    expect(workerSource).toContain("allowRemoteModels = false");
    expect(workerSource).toContain("allowLocalModels = true");
    expect(workerSource).toContain("useCustomCache = true");
    expect(workerSource).toContain("Offline local LLM loader refused a network request");
    expect(workerSource).toContain('const wasmBase = "/wasm/transformers/"');
    expect(workerSource).toContain("wasm.wasmPaths = {");
    expect(workerSource).toContain("ort-wasm-simd-threaded.jsep.mjs");
    expect(workerSource).toContain("ort-wasm-simd-threaded.jsep.wasm");
    expect(workerSource).toMatch(/target === wasmMjs \|\| target === wasmBinaryUrl/);
    expect(workerSource).not.toMatch(/https?:\/\//);

    for (const wasm of [
      "ort-wasm-simd-threaded.wasm",
      "ort-wasm-simd-threaded.mjs",
      "ort-wasm-simd-threaded.asyncify.wasm",
      "ort-wasm-simd-threaded.jsep.wasm",
      "ort-wasm-simd-threaded.jsep.mjs",
    ]) {
      const bytes = readFileSync(resolve(process.cwd(), "public/wasm/transformers", wasm));
      expect(bytes.byteLength, wasm).toBeGreaterThan(1000);
    }
  });

  it("maps transformers.js cache keys back to verified model-relative paths", () => {
    const repo = "onnx-community/Qwen2.5-0.5B-Instruct";
    expect(resolveLlmCachePath(`/models/${repo}/config.json`, repo)).toBe("config.json");
    expect(
      resolveLlmCachePath(
        `https://huggingface.co/${repo}/resolve/main/onnx/model_quantized.onnx`,
        repo
      )
    ).toBe("onnx/model_quantized.onnx");
    expect(
      resolveLlmCachePath(`https://huggingface.co/${repo}/blob/main/tokenizer.json?x=1`, repo)
    ).toBe("tokenizer.json");
    expect(resolveLlmCachePath(`/models/other/repo/config.json`, repo)).toBeNull();
    expect(resolveLlmCachePath(`/models/${repo}/../secret.json`, repo)).toBeNull();
    expect(resolveLlmCachePath("", repo)).toBeNull();
    expect(contentTypeForModelFile("config.json")).toBe("application/json");
    expect(contentTypeForModelFile("onnx/model_quantized.onnx")).toBe("application/octet-stream");
  });

  it("normalises real model output without inventing text", () => {
    expect(normalizeLlmOutput("  OK\u0000 \n")).toBe("OK");
    expect(normalizeLlmOutput("")).toBe("");
    expect(normalizeLlmOutput("\u0000  ")).toBe("");
  });
});

describe("Phase 1 local LLM lifecycle", () => {
  it("requires explicit consent before any download", async () => {
    const spec = registerSpec(testSpec());
    const fetchSpy = vi.fn();
    const manager = managerFor(spec, {
      getConsent: () => false,
      fetchImpl: fetchSpy as any,
    });
    expect(hasLocalLlmConsent()).toBe(false);
    await expect(manager.install(spec.id)).rejects.toMatchObject({
      code: "LLM_CONSENT_REQUIRED",
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    const events: string[] = [];
    const listener = (event: Event) => events.push((event as CustomEvent).detail.modelId);
    window.addEventListener(LOCAL_LLM_EVENT, listener);
    setLocalLlmConsent(true);
    expect(hasLocalLlmConsent()).toBe(true);
    expect(localStorage.getItem(LOCAL_LLM_CONSENT_KEY)).toBe("1");
    expect(events).toContain(DEFAULT_LOCAL_LLM_MODEL.id);
    setLocalLlmConsent(false);
    expect(hasLocalLlmConsent()).toBe(false);
    window.removeEventListener(LOCAL_LLM_EVENT, listener);
  });

  it("checks real device memory, storage and runtime support before download", async () => {
    vi.stubGlobal("navigator", {
      deviceMemory: 2,
      storage: { estimate: async () => ({ quota: 100 * MB, usage: 10 * MB }) },
    });
    const low = await assessLocalLlmDevice(DEFAULT_LOCAL_LLM_MODEL);
    expect(low.eligible).toBe(false);
    expect(low.memoryMB).toBe(2048);
    expect(low.reasons).toContain("low_memory");

    vi.stubGlobal("navigator", {
      deviceMemory: 8,
      storage: { estimate: async () => ({ quota: 100 * MB, usage: 10 * MB }) },
    });
    const lowStorage = await assessLocalLlmDevice(DEFAULT_LOCAL_LLM_MODEL);
    expect(lowStorage.eligible).toBe(false);
    expect(lowStorage.reasons).toContain("low_storage");

    vi.stubGlobal("Worker", class {});
    vi.stubGlobal("navigator", {
      deviceMemory: 8,
      storage: { estimate: async () => ({ quota: 4096 * MB, usage: 10 * MB }) },
    });
    const ok = await assessLocalLlmDevice(DEFAULT_LOCAL_LLM_MODEL);
    expect(ok.eligible).toBe(true);
    expect(ok.reasons).toEqual([]);

    const spec = registerSpec(testSpec());
    const fetchSpy = vi.fn();
    const manager = managerFor(spec, {
      assessDevice: async () => ({
        ...eligible,
        eligible: false,
        reasons: ["low_memory"],
      }),
      fetchImpl: fetchSpy as any,
    });
    await expect(manager.install(spec.id)).rejects.toMatchObject({
      code: "LLM_DEVICE_MEMORY_INSUFFICIENT",
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    const storageManager = managerFor(spec, {
      assessDevice: async () => ({
        ...eligible,
        eligible: false,
        reasons: ["low_storage"],
      }),
      fetchImpl: fetchSpy as any,
    });
    await expect(storageManager.install(spec.id)).rejects.toMatchObject({
      code: "LLM_DEVICE_STORAGE_INSUFFICIENT",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("installs with staged SHA-256 verification and marks ready only after real inference verification", async () => {
    const spec = registerSpec(testSpec());
    const store = createMemoryLlmFileStore();
    const worker = fakeWorker();
    const progress: LocalLlmProgress[] = [];
    const fetchSpy = vi.fn(async (input: any) => responseFor(bytesOfFetch(String(input))));
    const manager = managerFor(spec, {
      fileStore: store,
      worker,
      fetchImpl: fetchSpy as any,
    });

    expect((await manager.getStatus(spec.id)).stage).toBe("not_installed");

    const meta = await manager.install(spec.id, { onProgress: (p) => progress.push(p) });
    expect(meta.status).toBe("ready");
    expect(meta.verificationSample).toBe("OK");
    expect(meta.inferenceVerifiedAt).toBeGreaterThan(0);
    expect(meta.files).toHaveLength(2);
    expect(worker.calls.verify).toBe(1);
    expect(worker.calls.unload).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const stages = progress.map((p) => p.stage);
    expect(stages).toContain("downloading");
    expect(stages).toContain("verifying_files");
    expect(stages).toContain("installing");
    expect(stages).toContain("verifying_inference");
    expect(stages[stages.length - 1]).toBe("verifying_inference");
    const last = progress[progress.length - 1];
    expect(last.percent).toBe(100);

    // Every file is committed to the installed store and staging is empty.
    for (const file of spec.files) {
      const record = await store.readRecord(spec.id, file.path);
      expect(record?.sha256).toBe(file.sha256);
      expect(record?.size).toBe(file.sizeBytes);
      expect(await store.getStaged(spec.id, file.path)).toBeNull();
    }

    const status = await manager.getStatus(spec.id);
    expect(status).toMatchObject({
      stage: "ready",
      installed: true,
      ready: true,
      loaded: false,
      consent: true,
    });

    // Reinstalling an already ready model is a no-op with no network.
    fetchSpy.mockClear();
    const again = await manager.install(spec.id);
    expect(again.status).toBe("ready");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects HTTP failures, size mismatches and checksum mismatches without installing", async () => {
    const spec = registerSpec(testSpec());

    const httpFail = managerFor(spec, {
      fetchImpl: vi.fn(async () =>
        responseFor(new Uint8Array([1]), 503, "Unavailable")
      ) as any,
    });
    await expect(httpFail.install(spec.id)).rejects.toMatchObject({
      code: "LLM_DOWNLOAD_FAILED",
    });
    expect((await httpFail.getStatus(spec.id)).installed).toBe(false);

    const sizeFail = managerFor(spec, {
      fetchImpl: vi.fn(async (input: any) => {
        const bytes = bytesOfFetch(String(input));
        // First file oversized.
        return responseFor(
          new Uint8Array([...bytes, 1, 2, 3]),
          200
        );
      }) as any,
    });
    await expect(sizeFail.install(spec.id)).rejects.toMatchObject({
      code: "LLM_SIZE_MISMATCH",
    });
    expect((await sizeFail.getStatus(spec.id)).installed).toBe(false);

    const checksumStore = createMemoryLlmFileStore();
    const locate = (path: string) => (path === CONFIG.file.path ? CONFIG : WEIGHTS);
    const checksumFail = managerFor(spec, {
      fileStore: checksumStore,
      fetchImpl: vi.fn(async (input: any) => {
        const file = locate(new URL(String(input)).pathname.split("/repo/")[1]);
        const bad = new Uint8Array(file.bytes);
        bad[0] ^= 0xff;
        return responseFor(bad);
      }) as any,
    });
    await expect(checksumFail.install(spec.id)).rejects.toMatchObject({
      code: "LLM_CHECKSUM_MISMATCH",
    });
    expect(await checksumStore.getStaged(spec.id, CONFIG.file.path)).toBeNull();
    expect((await checksumFail.getStatus(spec.id)).installed).toBe(false);
  });

  it("detects corruption introduced between staging and the atomic commit", async () => {
    const spec = registerSpec(testSpec());
    const base = createMemoryLlmFileStore();
    let corrupt = true;
    const store: LocalLlmFileStore = {
      ...base,
      async getStaged(modelId, path) {
        const record = await base.getStaged(modelId, path);
        if (!record || !corrupt || path !== WEIGHTS.file.path) return record;
        // The verification pass asks for staged files after download; return a
        // same-size tampered blob to prove the second hash check is real.
        corrupt = false;
        const bad = new Uint8Array(record.size).fill(9);
        return { ...record, blob: new Blob([bad]) };
      },
    };
    const manager = managerFor(spec, { fileStore: store });
    await expect(manager.install(spec.id)).rejects.toMatchObject({
      code: "LLM_CHECKSUM_MISMATCH",
    });
    expect(await base.getStaged(spec.id, WEIGHTS.file.path)).toBeNull();
    expect(await base.readRecord(spec.id, WEIGHTS.file.path)).toBeNull();
    expect((await manager.getStatus(spec.id)).installed).toBe(false);
  });

  it("resumes partial OPFS downloads with Range and restarts when the server ignores Range", async () => {
    const spec = registerSpec(testSpec());
    const prefix = WEIGHTS.bytes.slice(0, 20);

    // Case 1: server honours Range with 206.
    const resumable = resumableFactory();
    resumable.parts.set(
      `llm_${spec.id}_${spec.version}_${WEIGHTS.file.path}`,
      createMemoryResumable(prefix)
    );
    const headersSeen: Array<Record<string, string>> = [];
    const fetchSpy = vi.fn(async (input: any, init?: RequestInit) => {
      const url = String(input);
      headersSeen.push({ ...(init?.headers as Record<string, string>) });
      if (url === WEIGHTS.file.url) {
        if ((init?.headers as Record<string, string>)?.Range) {
          return responseFor(WEIGHTS.bytes.slice(prefix.length), 206, "Partial Content");
        }
        return responseFor(WEIGHTS.bytes, 200);
      }
      return responseFor(bytesOfFetch(url));
    });
    const manager = managerFor(spec, {
      fetchImpl: fetchSpy as any,
      openResumable: resumable.open,
    });
    const meta = await manager.install(spec.id);
    expect(meta.status).toBe("ready");
    const weightCall = headersSeen[1];
    expect(weightCall.Range).toBe(`bytes=${prefix.length}-`);
    const part = resumable.parts.get(`llm_${spec.id}_${spec.version}_${WEIGHTS.file.path}`)!;
    // The partial file is cleaned up only after the verified bytes are staged.
    expect(part.discarded).toBe(true);
    expect(part.existingBytes).toBe(0);

    // Case 2: server ignores Range and returns 200 for the full body.
    const resumable2 = resumableFactory();
    resumable2.parts.set(
      `llm_${spec.id}_${spec.version}_${WEIGHTS.file.path}`,
      createMemoryResumable(prefix)
    );
    const fetchSpy2 = vi.fn(async (input: any) => {
      const url = String(input);
      if (url === WEIGHTS.file.url) return responseFor(WEIGHTS.bytes, 200);
      return responseFor(bytesOfFetch(url));
    });
    const store2 = createMemoryLlmFileStore();
    const manager2 = managerFor(spec, {
      fileStore: store2,
      fetchImpl: fetchSpy2 as any,
      openResumable: resumable2.open,
    });
    const meta2 = await manager2.install(spec.id);
    expect(meta2.status).toBe("ready");
    expect(resumable2.calls.some((c) => c.endsWith(":discard"))).toBe(true);
    const record = await store2.readRecord(spec.id, WEIGHTS.file.path);
    expect(record?.sha256).toBe(WEIGHTS.file.sha256);
  });

  it("cancels an in-flight download, keeps partial bytes for resume, and ignores late downloads", async () => {
    const spec = registerSpec(testSpec());
    const controller = new AbortController();
    const resumable = resumableFactory();
    let releaseRead: (() => void) | null = null;
    const fetchSpy = vi.fn(async (input: any, init?: RequestInit) => {
      if (String(input) === WEIGHTS.file.url) {
        const body = new ReadableStream<Uint8Array>({
          start(streamController) {
            streamController.enqueue(WEIGHTS.bytes.slice(0, 10));
            releaseRead = () => {
              try {
                streamController.close();
              } catch {
                /* stream already cancelled by abort */
              }
            };
          },
        });
        return new Response(body, { status: 200 });
      }
      return responseFor(bytesOfFetch(String(input)));
    });
    const store = createMemoryLlmFileStore();
    const manager = managerFor(spec, {
      fileStore: store,
      fetchImpl: fetchSpy as any,
      openResumable: resumable.open,
    });
    const installPromise = manager.install(spec.id, { signal: controller.signal });
    // Wait until the weights fetch has moved to reading the stream.
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => {
      const key = `llm_${spec.id}_${spec.version}_${WEIGHTS.file.path}`;
      expect(resumable.parts.get(key)?.existingBytes ?? 0).toBeGreaterThan(0);
    });
    controller.abort();
    await expect(installPromise).rejects.toMatchObject({ code: "LLM_CANCELLED" });
    const key = `llm_${spec.id}_${spec.version}_${WEIGHTS.file.path}`;
    const part = resumable.parts.get(key)!;
    expect(part.existingBytes).toBe(10);
    expect(part.discarded).toBe(false);
    expect(await store.readRecord(spec.id, WEIGHTS.file.path)).toBeNull();
    expect((await manager.getStatus(spec.id)).installed).toBe(false);

    // Pre-aborted signal never touches the network.
    const preAborted = new AbortController();
    preAborted.abort();
    fetchSpy.mockClear();
    await expect(manager.install(spec.id, { signal: preAborted.signal })).rejects.toMatchObject({
      code: "LLM_CANCELLED",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    // Unblock the first stream so the test process can exit cleanly.
    releaseRead?.();
  });

  it("never marks the model ready when inference verification fails and reuses files on retry", async () => {
    const spec = registerSpec(testSpec());
    const store = createMemoryLlmFileStore();
    const fetchSpy = vi.fn(async (input: any) => responseFor(bytesOfFetch(String(input))));
    let verifyOk = false;
    const worker = fakeWorker({
      verify: async () => ({
        ok: verifyOk,
        sample: verifyOk ? "OK" : "",
        loadMs: 10,
        inferenceMs: 4,
        error: verifyOk ? undefined : "Model returned empty output",
      }),
    });
    const manager = managerFor(spec, {
      fileStore: store,
      worker,
      fetchImpl: fetchSpy as any,
    });

    await expect(manager.install(spec.id)).rejects.toMatchObject({
      code: "LLM_INFERENCE_VERIFICATION_FAILED",
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const unverified = await manager.getStatus(spec.id);
    expect(unverified).toMatchObject({
      stage: "installed_unverified",
      installed: true,
      ready: false,
    });
    expect(unverified.meta?.status).toBe("installed");
    expect(unverified.meta?.lastError).toContain("empty output");
    await expect(
      manager.generate([{ role: "user", content: "hi" }], { modelId: spec.id })
    ).rejects.toMatchObject({ code: "LLM_NOT_READY" });

    // Retry: same verified bytes are reused (no re-download), and a successful
    // inference verification finally marks the model ready.
    verifyOk = true;
    const meta = await manager.install(spec.id);
    expect(meta.status).toBe("ready");
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(worker.calls.verify).toBe(2);
  });

  it("cancels inference verification without promoting the model to ready", async () => {
    const spec = registerSpec(testSpec());
    const store = createMemoryLlmFileStore();
    const controller = new AbortController();
    const worker = fakeWorker({
      verify: async (_model, signal) => {
        await new Promise<void>((resolvePromise, reject) => {
          const abort = () => reject(new LocalLlmError("LLM_CANCELLED", "cancelled"));
          if (signal?.aborted) abort();
          signal?.addEventListener("abort", abort, { once: true });
        });
        return { ok: true, sample: "OK", loadMs: 1, inferenceMs: 1 };
      },
    });
    const manager = managerFor(spec, { fileStore: store, worker });
    const pending = manager.install(spec.id, { signal: controller.signal });
    await vi.waitFor(() => expect(worker.calls.verify).toBe(1));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "LLM_CANCELLED" });
    const status = await manager.getStatus(spec.id);
    expect(status.installed).toBe(true);
    expect(status.ready).toBe(false);
    expect(status.stage).toBe("installed_unverified");
  });

  it("detects corrupted or missing installed files and flips the status to corrupt", async () => {
    const spec = registerSpec(testSpec());
    const base = createMemoryLlmFileStore();
    let corruptPath: string | null = null;
    const store: LocalLlmFileStore = {
      ...base,
      async readRecord(modelId, path) {
        const record = await base.readRecord(modelId, path);
        if (!record || path !== corruptPath) return record;
        const bad = new Uint8Array(record.size).fill(4);
        return { ...record, blob: new Blob([bad]) };
      },
    };
    const manager = managerFor(spec, { fileStore: store, worker: fakeWorker() });
    expect((await manager.install(spec.id)).status).toBe("ready");

    // Same-size corruption is caught by full re-verification.
    corruptPath = WEIGHTS.file.path;
    await expect(manager.verifyInstalledFiles(spec.id)).rejects.toMatchObject({
      code: "LLM_CHECKSUM_MISMATCH",
    });
    const marked = await manager.getStatus(spec.id);
    expect(marked.stage).toBe("corrupt");
    expect(marked.ready).toBe(false);
    expect(marked.meta?.lastError).toContain("SHA-256");

    // Missing installed files are detected by status without rehashing.
    await base.deleteModel(spec.id);
    const missingStatus = await manager.getStatus(spec.id);
    expect(missingStatus.ready).toBe(false);
    expect(missingStatus.stage).toBe("corrupt");
    expect(missingStatus.lastError).toBeTruthy();
  });

  it("loads, generates, cancels and unloads through the worker client", async () => {
    const spec = registerSpec(testSpec());
    const worker = fakeWorker();
    const manager = managerFor(spec, { worker });
    await manager.install(spec.id);
    // install verification unloads the worker, so load happens on first generate
    expect(worker.calls.load).toBe(0);
    const result = await manager.generate([{ role: "user", content: "مرحبا" }], {
      modelId: spec.id,
      maxNewTokens: 16,
    });
    expect(result.text).toBe("echo:مرحبا");
    expect(worker.calls.load).toBe(1);
    expect(worker.calls.generate).toBe(1);
    expect(worker.isLoaded(spec.id)).toBe(true);
    expect((await manager.getStatus(spec.id)).loaded).toBe(true);

    // Once loaded, generation does not reload.
    await manager.generate([{ role: "user", content: "second" }], { modelId: spec.id });
    expect(worker.calls.load).toBe(1);

    await manager.unload(spec.id);
    expect(worker.isLoaded(spec.id)).toBe(false);

    // A cancelled generation surfaces LLM_CANCELLED, not a generic failure.
    const cancelWorker = fakeWorker({
      generate: async () => {
        throw new LocalLlmError("LLM_CANCELLED", "cancelled");
      },
    });
    const manager2 = managerFor(spec, {
      fileStore: createMemoryLlmFileStore(),
      worker: cancelWorker,
    });
    await manager2.install(spec.id);
    await expect(
      manager2.generate([{ role: "user", content: "x" }], { modelId: spec.id })
    ).rejects.toMatchObject({ code: "LLM_CANCELLED" });
  });

  it("deletes model files, metadata and partial downloads", async () => {
    const spec = registerSpec(testSpec());
    const store = createMemoryLlmFileStore();
    const resumable = resumableFactory();
    const worker = fakeWorker();
    const manager = managerFor(spec, {
      fileStore: store,
      worker,
      openResumable: resumable.open,
    });
    await manager.install(spec.id);
    resumable.parts.set(
      `llm_${spec.id}_${spec.version}_${CONFIG.file.path}`,
      createMemoryResumable(new Uint8Array([1, 2]))
    );
    // Pause the model to check unload happens on delete.
    await manager.load(spec.id);
    expect(worker.isLoaded(spec.id)).toBe(true);

    await manager.deleteModel(spec.id);
    expect(worker.isLoaded(spec.id)).toBe(false);
    for (const file of spec.files) {
      expect(await store.readRecord(spec.id, file.path)).toBeNull();
    }
    expect(await store.getMeta(spec.id)).toBeNull();
    const part = resumable.parts.get(
      `llm_${spec.id}_${spec.version}_${CONFIG.file.path}`
    )!;
    expect(part.discarded).toBe(true);
    expect(await manager.getStatus(spec.id)).toMatchObject({
      stage: "not_installed",
      installed: false,
      ready: false,
    });
  });

  it("refuses unknown model ids and unverified installs", async () => {
    const manager = managerFor(registerSpec(testSpec()));
    await expect(manager.install("missing-model")).rejects.toMatchObject({
      code: "LLM_MODEL_NOT_FOUND",
    });
    await expect(manager.load("missing-model")).rejects.toMatchObject({
      code: "LLM_MODEL_NOT_FOUND",
    });
    await expect(manager.load()).rejects.toMatchObject({ code: "LLM_NOT_READY" });
  });

  it("persists through the injectable IndexedDB-style store interface", async () => {
    const spec = registerSpec(testSpec());
    const store = createMemoryLlmFileStore();
    setLocalLlmFileStore(store);
    expect(store).toBeTruthy();
    const manager = managerFor(spec, { fileStore: store });
    const meta = await manager.install(spec.id);
    expect(meta.status).toBe("ready");
    // A fresh manager over the same store still sees the verified model.
    const second = managerFor(spec, { fileStore: store });
    expect((await second.getStatus(spec.id)).ready).toBe(true);
  });
});
