import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LOCAL_VISION_CONSENT_KEY,
  LOCAL_VISION_MODEL,
  LocalVisionError,
  __resetLocalVisionForTests,
  assessLocalVisionDevice,
  getLocalVisionModelStatus,
  grantLocalVisionConsent,
  hasLocalVisionConsent,
  installLocalVisionModel,
  removeLocalVisionModel,
  revokeLocalVisionConsent,
  runOptionalLocalVision,
} from "@/services/ai/localVisionModel";
import { LOCAL_VISION_LABELS } from "@/services/ai/localVisionLabels";
import { describeVisionModelStatus } from "@/services/agent/videoUnderstanding";
import type { DirectorUnderstanding } from "@/services/agent/types";

const MB = 1024 * 1024;

function stubDevice(options: { memoryGB?: number; quotaMB?: number; usageMB?: number }) {
  const nav: Record<string, unknown> = {};
  if (options.memoryGB !== undefined) nav.deviceMemory = options.memoryGB;
  if (options.quotaMB !== undefined) {
    nav.storage = {
      estimate: async () => ({
        quota: options.quotaMB! * MB,
        usage: (options.usageMB ?? 0) * MB,
      }),
    };
  }
  vi.stubGlobal("navigator", nav);
}

function highEndDevice() {
  stubDevice({ memoryGB: 4, quotaMB: 256, usageMB: 16 });
}

function tinySpec(bytes: Uint8Array) {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return {
    spec: { ...LOCAL_VISION_MODEL, sizeBytes: bytes.byteLength, sha256 },
    sha256,
  };
}

function frame() {
  return {
    time: 0,
    width: 1,
    height: 1,
    buffer: new Uint8Array([255, 0, 0, 255]).buffer as ArrayBuffer,
  };
}

beforeEach(() => {
  __resetLocalVisionForTests();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

afterEach(() => {
  __resetLocalVisionForTests();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Stage 3 optional local vision model", () => {
  it("ships a real local-only mobile vision spec and bundled labels/runtime", () => {
    expect(LOCAL_VISION_MODEL.id).toBe("local-vision-mobilenet");
    expect(LOCAL_VISION_MODEL.runtime).toBe("onnxruntime-web");
    expect(LOCAL_VISION_MODEL.sizeBytes).toBeGreaterThan(10 * MB);
    expect(LOCAL_VISION_MODEL.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(LOCAL_VISION_MODEL.inputSize).toBe(224);
    expect(LOCAL_VISION_MODEL.labelsCount).toBe(1000);
    expect(LOCAL_VISION_MODEL.minRamMB).toBeGreaterThan(0);
    expect(LOCAL_VISION_MODEL.minFreeStorageMB).toBeGreaterThan(0);

    expect(LOCAL_VISION_LABELS).toHaveLength(1000);
    expect(LOCAL_VISION_LABELS[0]).toBe("tench");
    const bundledLabels = JSON.parse(
      readFileSync(resolve(process.cwd(), "public/models/local-vision-mobilenet/labels.json"), "utf8")
    ) as string[];
    expect(bundledLabels).toEqual(LOCAL_VISION_LABELS);

    // Worker runtime is bundled locally and never pulls weights/runtime over the network.
    const workerSource = readFileSync(
      resolve(process.cwd(), "src/lib/workers/localVision.worker.ts"),
      "utf8"
    );
    expect(workerSource).toContain("/wasm/ort-1.27/");
    expect(workerSource).not.toMatch(/https?:\/\//);
    expect(workerSource).not.toContain("fetch(");

    // The optional model is never auto-installed or silently wired to a cloud fallback.
    const modelSource = readFileSync(resolve(process.cwd(), "src/services/ai/localVisionModel.ts"), "utf8");
    expect(modelSource).toContain("VISION_CONSENT_REQUIRED");
    expect(modelSource).toContain("getNativeInfo");
    expect(modelSource).toContain("freeStorageBytes");
    expect(modelSource).not.toMatch(/api[_-]?key|openai|gemini|anthropic|replicate/i);

    // Analysis integrates the optional model and keeps honest statuses.
    const understandingSource = readFileSync(
      resolve(process.cwd(), "src/services/agent/videoUnderstanding.ts"),
      "utf8"
    );
    expect(understandingSource).toContain("runOptionalLocalVision");
    expect(understandingSource).toContain('visionModelStatus: visionRun?.status ?? "not_run"');
    expect(understandingSource).toContain("visionRun?.status === \"neural\"");

    // UI gates download behind explicit consent + device eligibility.
    const uiSource = readFileSync(
      resolve(process.cwd(), "src/components/ai/LocalAILabModal.tsx"),
      "utf8"
    );
    expect(uiSource).toContain('data-testid="vision-consent-checkbox"');
    expect(uiSource).toContain('data-testid="vision-download-button"');
    expect(uiSource).toContain("disabled={visionBusy || !visionConsent || !(visionDevice?.eligible ?? false)}");
    expect(uiSource).toContain("installLocalVisionModel");
  });

  it("requires explicit consent before download or inference", async () => {
    highEndDevice();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    expect(hasLocalVisionConsent()).toBe(false);
    expect(localStorage.getItem(LOCAL_VISION_CONSENT_KEY)).toBeNull();

    const skipped = await runOptionalLocalVision([frame()]);
    expect(skipped).toEqual({
      status: "not_run",
      labels: [],
      reason: "consent_required",
      frameCount: 1,
    });

    await expect(installLocalVisionModel()).rejects.toMatchObject({
      code: "VISION_CONSENT_REQUIRED",
    });
    await expect(installLocalVisionModel()).rejects.toBeInstanceOf(LocalVisionError);
    expect(fetchSpy).not.toHaveBeenCalled();

    grantLocalVisionConsent();
    expect(hasLocalVisionConsent()).toBe(true);
    expect(localStorage.getItem(LOCAL_VISION_CONSENT_KEY)).toBe("granted");

    revokeLocalVisionConsent();
    expect(hasLocalVisionConsent()).toBe(false);
    await expect(installLocalVisionModel()).rejects.toMatchObject({
      code: "VISION_CONSENT_REQUIRED",
    });
  });

  it("checks device memory, free storage and WebAssembly support before download", async () => {
    stubDevice({ memoryGB: 0.5, quotaMB: 20, usageMB: 0 });
    const lowMemory = await assessLocalVisionDevice();
    expect(lowMemory.memoryMB).toBe(512);
    expect(lowMemory.eligible).toBe(false);
    expect(lowMemory.reasons).toContain("low_memory");

    grantLocalVisionConsent();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    await expect(installLocalVisionModel()).rejects.toMatchObject({
      code: "VISION_DEVICE_MEMORY_INSUFFICIENT",
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    stubDevice({ memoryGB: 4, quotaMB: 10, usageMB: 0 });
    const lowStorage = await assessLocalVisionDevice();
    expect(lowStorage.eligible).toBe(false);
    expect(lowStorage.reasons).toContain("low_storage");
    await expect(installLocalVisionModel()).rejects.toMatchObject({
      code: "VISION_DEVICE_STORAGE_INSUFFICIENT",
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    stubDevice({ memoryGB: 4, quotaMB: 256, usageMB: 250 });
    const nearlyFull = await assessLocalVisionDevice();
    expect(nearlyFull.eligible).toBe(false);
    expect(nearlyFull.freeStorageMB).toBe(6);
    expect(nearlyFull.reasons).toContain("low_storage");

    stubDevice({ memoryGB: 4, quotaMB: 256, usageMB: 16 });
    const eligible = await assessLocalVisionDevice();
    expect(eligible).toMatchObject({
      eligible: true,
      memoryKnown: true,
      storageKnown: true,
      memoryMB: 4096,
      freeStorageMB: 240,
      requiredMemoryMB: LOCAL_VISION_MODEL.minRamMB,
      requiredStorageMB: LOCAL_VISION_MODEL.minFreeStorageMB,
    });
    expect(eligible.reasons).toEqual([]);

    vi.stubGlobal("WebAssembly", undefined);
    const noWasm = await assessLocalVisionDevice();
    expect(noWasm.eligible).toBe(false);
    expect(noWasm.reasons).toContain("no_wasm");
  });

  it("treats unknown device measurements as warnings, not fabricated capability", async () => {
    stubDevice({});
    const unknown = await assessLocalVisionDevice();
    expect(unknown.eligible).toBe(true);
    expect(unknown.memoryKnown).toBe(false);
    expect(unknown.storageKnown).toBe(false);
    expect(unknown.memoryMB).toBeNull();
    expect(unknown.freeStorageMB).toBeNull();
    expect(unknown.reasons).toEqual(["unknown_memory", "unknown_storage"]);
    expect(unknown.reasons).not.toContain("low_memory");
    expect(unknown.reasons).not.toContain("low_storage");
  });

  it("reports unavailable honestly without inventing labels when the model or worker is missing", async () => {
    highEndDevice();
    grantLocalVisionConsent();

    const empty = await runOptionalLocalVision([]);
    expect(empty).toEqual({ status: "not_run", labels: [], reason: "no_frames", frameCount: 0 });

    const controller = new AbortController();
    controller.abort();
    const cancelled = await runOptionalLocalVision([frame()], controller.signal);
    expect(cancelled).toEqual({
      status: "not_run",
      labels: [],
      reason: "cancelled",
      frameCount: 1,
    });

    // jsdom has no Worker — availability fails honestly.
    const noWorker = await runOptionalLocalVision([frame()]);
    expect(noWorker.status).toBe("unavailable");
    expect(noWorker.labels).toEqual([]);
    expect(noWorker.reason).toBe("worker_unavailable");
    expect(noWorker.modelId).toBe(LOCAL_VISION_MODEL.id);

    // With a Worker available but no stored model, it still reports unavailable.
    class FakeWorker {
      onmessage: unknown = null;
      onerror: unknown = null;
      onmessageerror: unknown = null;
      postMessage() {}
      terminate() {}
    }
    vi.stubGlobal("Worker", FakeWorker);
    const noModel = await runOptionalLocalVision([frame()]);
    expect(noModel.status).toBe("unavailable");
    expect(noModel.labels).toEqual([]);
    expect(noModel.reason).toBe("model_unavailable");
    expect(noModel.frameCount).toBe(1);
  });

  it("verifies size and SHA-256 before installing and reports real progress", async () => {
    highEndDevice();
    grantLocalVisionConsent();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const { spec } = tinySpec(bytes);
    const progress: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(bytes, { status: 200 }))
    );

    const meta = await installLocalVisionModel({
      model: spec,
      onProgress: (p) => progress.push(`${p.stage}:${p.percent}`),
    });
    expect(meta).toMatchObject({
      id: spec.id,
      version: spec.version,
      sha256: spec.sha256,
      sizeBytes: 4,
      persistent: false,
    });
    expect(progress[0]).toBe("downloading:0");
    expect(progress.some((s) => s.startsWith("verifying:"))).toBe(true);
    expect(progress.some((s) => s.startsWith("installing:"))).toBe(true);
    expect(progress[progress.length - 1]).toBe("installed:100");

    const status = await getLocalVisionModelStatus(spec);
    expect(status).toMatchObject({ consent: true, installed: true, verified: true });
    expect(status.meta?.sha256).toBe(spec.sha256);

    await removeLocalVisionModel();
    const removed = await getLocalVisionModelStatus(spec);
    expect(removed.installed).toBe(false);
    expect(removed.meta).toBeNull();
  });

  it("rejects a size mismatch, checksum mismatch, HTTP failure and network error", async () => {
    highEndDevice();
    grantLocalVisionConsent();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const { spec } = tinySpec(bytes);

    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));
    await expect(installLocalVisionModel({ model: spec })).rejects.toMatchObject({
      code: "VISION_SIZE_MISMATCH",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Uint8Array([9, 9, 9, 9])))
    );
    await expect(installLocalVisionModel({ model: spec })).rejects.toMatchObject({
      code: "VISION_CHECKSUM_MISMATCH",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("nope", { status: 503, statusText: "Unavailable" }))
    );
    await expect(installLocalVisionModel({ model: spec })).rejects.toMatchObject({
      code: "VISION_DOWNLOAD_FAILED",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      })
    );
    await expect(installLocalVisionModel({ model: spec })).rejects.toMatchObject({
      code: "VISION_DOWNLOAD_FAILED",
    });

    const status = await getLocalVisionModelStatus(spec);
    expect(status.installed).toBe(false);
    expect(status.meta).toBeNull();
  });

  it("describes optional vision results honestly in Arabic and English", () => {
    const base: DirectorUnderstanding = {
      analyzed: true,
      sampleCount: 4,
      sourceCount: 1,
      energyPoints: [],
    };

    expect(describeVisionModelStatus(undefined, "en")).toBeNull();
    expect(
      describeVisionModelStatus({ ...base, analyzed: false, reason: "no_video" }, "en")
    ).toBeNull();
    expect(
      describeVisionModelStatus({ ...base, visionModelStatus: "not_run" }, "en")
    ).toBeNull();

    const unavailableEn = describeVisionModelStatus(
      { ...base, visionModelStatus: "unavailable" },
      "en"
    );
    expect(unavailableEn).toContain("unavailable");
    expect(unavailableEn).toContain("no labels were invented");
    const unavailableAr = describeVisionModelStatus(
      { ...base, visionModelStatus: "unavailable" },
      "ar"
    );
    expect(unavailableAr).toContain("غير متاح");

    const neuralEn = describeVisionModelStatus(
      {
        ...base,
        visionModelStatus: "neural",
        visionModelId: LOCAL_VISION_MODEL.id,
        visionLabels: [
          { label: "seashore", confidence: 0.82, time: 1.2 },
          { label: "studio", confidence: 0.4, time: 2.5 },
        ],
      },
      "en"
    );
    expect(neuralEn).toContain("seashore (82%)");
    expect(neuralEn).toContain("studio (40%)");

    const neuralEmpty = describeVisionModelStatus(
      { ...base, visionModelStatus: "neural", visionLabels: [] },
      "en"
    );
    expect(neuralEmpty).toContain("no confident labels");
  });
});
