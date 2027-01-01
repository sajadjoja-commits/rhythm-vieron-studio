import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/lib/soundFx", () => ({ playSfx: vi.fn() }));

import LocalLlmModelPanel from "@/components/ai/LocalLlmModelPanel";
import { DEFAULT_LOCAL_LLM_MODEL } from "@/services/ai/localLlm/spec";
import type { LocalLlmStatus } from "@/services/ai/localLlm/types";
import type { LocalLlmModelManager } from "@/services/ai/localLlmModel";

const spec = DEFAULT_LOCAL_LLM_MODEL;

function baseStatus(overrides: Partial<LocalLlmStatus> = {}): LocalLlmStatus {
  return {
    modelId: spec.id,
    stage: "not_installed",
    consent: false,
    installed: false,
    ready: false,
    loaded: false,
    meta: null,
    ...overrides,
  };
}

function makeManager(initial: LocalLlmStatus, overrides: Partial<LocalLlmModelManager> = {}) {
  let current = { ...initial };
  const manager = {
    getStatus: vi.fn(async () => ({ ...current })),
    install: vi.fn(async () => {
      current = {
        ...current,
        stage: "ready",
        installed: true,
        ready: true,
        meta: {
          id: spec.id,
          specVersion: spec.version,
          status: "ready",
          installedAt: 1,
          verifiedAt: 2,
          inferenceVerifiedAt: 2,
          verificationSample: "OK",
          loadMs: 120,
          inferenceMs: 45,
          totalBytes: spec.sizeBytes,
          files: [],
        },
      };
      return current.meta;
    }),
    verifyInstalledFiles: vi.fn(async () => {
      current = { ...current, stage: "installed_unverified", installed: true, ready: false };
      return { ...current.meta! };
    }),
    load: vi.fn(async () => {
      current = { ...current, loaded: true };
      return { loadMs: 99 };
    }),
    unload: vi.fn(async () => {
      current = { ...current, loaded: false };
    }),
    deleteModel: vi.fn(async () => {
      current = baseStatus({ consent: true });
    }),
    generate: vi.fn(),
    cancel: vi.fn(),
    ...overrides,
  };
  return manager;
}

describe("LocalLlmModelPanel in-chat model manager", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("vireon:lang", "en");
    (globalThis as any).Worker = class FakeWorker {
      postMessage() {}
      terminate() {}
      addEventListener() {}
      removeEventListener() {}
      dispatchEvent() {
        return false;
      }
    };
  });
  afterEach(() => {
    cleanup();
    delete (globalThis as any).Worker;
  });

  it("requires explicit consent before anything is downloaded", async () => {
    const manager = makeManager(baseStatus({ consent: false }));
    render(
      <LocalLlmModelPanel manager={manager as unknown as LocalLlmModelManager} />
    );

    await waitFor(() => expect(screen.getByTestId("local-llm-consent")).toBeInTheDocument());
    expect(screen.queryByTestId("local-llm-download")).not.toBeInTheDocument();
    expect(screen.getByTestId("local-llm-consent-agree")).toBeDisabled();
    expect(manager.install).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("local-llm-consent-checkbox"));
    expect(screen.getByTestId("local-llm-consent-agree")).not.toBeDisabled();
    fireEvent.click(screen.getByTestId("local-llm-consent-agree"));

    await waitFor(() => expect(screen.getByTestId("local-llm-download")).toBeInTheDocument());
    // Agreeing records consent but must not start a download by itself.
    expect(manager.install).not.toHaveBeenCalled();
  });

  it("streams progress during install, verifies inference before ready and shows real sample", async () => {
    let progressCb: ((p: any) => void) | undefined;
    const manager = makeManager(baseStatus({ consent: true }), {
      install: vi.fn(async (_id: string, options: any) => {
        progressCb = options.onProgress;
        options.onProgress?.({
          modelId: spec.id,
          stage: "downloading",
          filePath: "onnx/model_quantized.onnx",
          fileIndex: 5,
          fileCount: 6,
          receivedBytes: 100 * 1024 * 1024,
          totalBytes: spec.sizeBytes,
          percent: 20,
          speedMBps: 10.5,
          etaSeconds: 38,
        });
        return new Promise<any>((resolve) => {
          (globalThis as any).__resolveInstall = () =>
            resolve({
              id: spec.id,
              specVersion: spec.version,
              status: "ready",
              installedAt: 1,
              verifiedAt: 2,
              inferenceVerifiedAt: 2,
              verificationSample: "OK",
              loadMs: 100,
              inferenceMs: 30,
              totalBytes: spec.sizeBytes,
              files: [],
            });
        });
      }),
      getStatus: vi.fn(async () => {
        if ((globalThis as any).__installDone) {
          return baseStatus({
            stage: "ready",
            consent: true,
            installed: true,
            ready: true,
            meta: {
              id: spec.id,
              specVersion: spec.version,
              status: "ready",
              installedAt: 1,
              verifiedAt: 2,
              inferenceVerifiedAt: 2,
              verificationSample: "OK",
              loadMs: 100,
              inferenceMs: 30,
              totalBytes: spec.sizeBytes,
              files: [],
            },
          });
        }
        return baseStatus({ consent: true });
      }),
    });

    render(<LocalLlmModelPanel manager={manager as unknown as LocalLlmModelManager} />);
    await waitFor(() => expect(screen.getByTestId("local-llm-download")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("local-llm-download"));

    await waitFor(() => expect(screen.getByTestId("local-llm-progress")).toBeInTheDocument());
    expect(screen.getByTestId("local-llm-progress")).toHaveTextContent("20%");
    expect(screen.getByTestId("local-llm-progress")).toHaveTextContent("10.50 MB/s");
    expect(progressCb).toBeTruthy();
    // Not ready before the real inference verification resolves.
    expect(screen.getByTestId("local-llm-stage").getAttribute("data-stage")).toBe("downloading");

    (globalThis as any).__installDone = true;
    (globalThis as any).__resolveInstall();
    await waitFor(() => expect(screen.getByTestId("local-llm-verification")).toBeInTheDocument());
    expect(screen.getByTestId("local-llm-verification")).toHaveTextContent("OK");
    expect(screen.getByTestId("local-llm-stage").getAttribute("data-stage")).toBe("ready");
    delete (globalThis as any).__installDone;
    delete (globalThis as any).__resolveInstall;
  });

  it("cancels an in-flight download and reports the real cancellation error", async () => {
    let capturedSignal: AbortSignal | undefined;
    const manager = makeManager(baseStatus({ consent: true }), {
      install: vi.fn(async (_id: string, options: any) => {
        capturedSignal = options.signal;
        return new Promise<any>((_resolve, reject) => {
          options.signal.addEventListener("abort", () => {
            reject(Object.assign(new Error("Local model download was cancelled"), { name: "AbortError" }));
          });
        });
      }),
    });
    render(<LocalLlmModelPanel manager={manager as unknown as LocalLlmModelManager} />);
    await waitFor(() => expect(screen.getByTestId("local-llm-download")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("local-llm-download"));
    await waitFor(() => expect(screen.getByTestId("local-llm-cancel")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("local-llm-cancel"));
    await waitFor(() => expect(screen.getByTestId("local-llm-error")).toBeInTheDocument());
    expect(capturedSignal?.aborted).toBe(true);
    expect(manager.cancel).toHaveBeenCalled();
    expect(screen.getByTestId("local-llm-stage").getAttribute("data-stage")).toBe("not_installed");
  });

  it("blocks download on ineligible devices with the real reason", async () => {
    const manager = makeManager(baseStatus({ consent: true }));
    const originalMemory = (navigator as any).deviceMemory;
    Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: 1 });
    try {
      render(<LocalLlmModelPanel manager={manager as unknown as LocalLlmModelManager} />);
      await waitFor(() => expect(screen.getByTestId("local-llm-ineligible")).toBeInTheDocument());
      expect(screen.getByTestId("local-llm-download")).toBeDisabled();
    } finally {
      Object.defineProperty(navigator, "deviceMemory", { configurable: true, value: originalMemory });
    }
  });

  it("loads/unloads, requires delete confirmation and removes the model", async () => {
    const readyMeta = {
      id: spec.id,
      specVersion: spec.version,
      status: "ready" as const,
      installedAt: 1,
      verifiedAt: 2,
      inferenceVerifiedAt: 2,
      verificationSample: "OK",
      loadMs: 120,
      inferenceMs: 45,
      totalBytes: spec.sizeBytes,
      files: [],
    };
    const manager = makeManager(
      baseStatus({
        consent: true,
        stage: "ready",
        installed: true,
        ready: true,
        meta: readyMeta,
      })
    );
    render(<LocalLlmModelPanel manager={manager as unknown as LocalLlmModelManager} />);
    await waitFor(() => expect(screen.getByTestId("local-llm-load")).toBeInTheDocument());

    fireEvent.click(screen.getByTestId("local-llm-load"));
    await waitFor(() => expect(screen.getByTestId("local-llm-unload")).toBeInTheDocument());
    expect(manager.load).toHaveBeenCalledWith(spec.id, expect.objectContaining({ signal: expect.any(AbortSignal) }));

    fireEvent.click(screen.getByTestId("local-llm-unload"));
    await waitFor(() => expect(screen.getByTestId("local-llm-load")).toBeInTheDocument());
    expect(manager.unload).toHaveBeenCalledWith(spec.id);

    fireEvent.click(screen.getByTestId("local-llm-delete"));
    expect(screen.getByTestId("local-llm-confirm-delete")).toBeInTheDocument();
    expect(manager.deleteModel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("local-llm-confirm-delete-no"));
    expect(screen.queryByTestId("local-llm-confirm-delete")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("local-llm-delete"));
    fireEvent.click(screen.getByTestId("local-llm-confirm-delete-yes"));
    await waitFor(() => expect(manager.deleteModel).toHaveBeenCalledWith(spec.id));
    await waitFor(() =>
      expect(screen.getByTestId("local-llm-stage").getAttribute("data-stage")).toBe("not_installed")
    );
  });

  it("shows corrupt state and last error honestly, and allows file re-verification", async () => {
    const manager = makeManager(
      baseStatus({
        consent: true,
        stage: "corrupt",
        installed: false,
        ready: false,
        lastError: "SHA-256 mismatch for onnx/model_quantized.onnx",
        meta: {
          id: spec.id,
          specVersion: spec.version,
          status: "corrupt",
          installedAt: 1,
          totalBytes: spec.sizeBytes,
          files: [],
        },
      })
    );
    render(<LocalLlmModelPanel manager={manager as unknown as LocalLlmModelManager} />);
    await waitFor(() => expect(screen.getByTestId("local-llm-corrupt")).toBeInTheDocument());
    expect(screen.getByTestId("local-llm-corrupt")).toHaveTextContent("SHA-256 mismatch");
    expect(screen.queryByTestId("local-llm-load")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("local-llm-verify"));
    await waitFor(() => expect(manager.verifyInstalledFiles).toHaveBeenCalledWith(spec.id));
    await waitFor(() =>
      expect(screen.getByTestId("local-llm-stage").getAttribute("data-stage")).toBe("installed_unverified")
    );
  });
});
