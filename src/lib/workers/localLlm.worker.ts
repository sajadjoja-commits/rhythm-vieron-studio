/**
 * Dedicated on-device chat LLM worker (transformers.js + ONNX Runtime WASM).
 *
 * - Strictly offline: `allowRemoteModels = false`, custom cache only, and the
 *   runtime fetch is disabled. transformers.js requires `allowLocalModels` to
 *   be true to enter its local-file branch, but every cache lookup is served
 *   from the verified IndexedDB model store before the local branch is reached;
 *   if a file is missing the offline guard fails the load explicitly instead of
 *   reaching the network.
 * - Uses the bundled WASM runtime under `/wasm/transformers/` with
 *   single-thread fallback for non-isolated Android WebViews.
 * - The main thread terminates this worker to cancel a running generation or
 *   to free the model's WASM memory.
 */

import { pipeline, env } from "@huggingface/transformers";
import { normalizeLlmOutput } from "./localLlmWorkerHelpers";
import { contentTypeForModelFile, resolveLlmCachePath } from "../../services/ai/localLlm/cacheKeys";
import { readLlmFileBlob } from "../../services/ai/localLlm/idbStore";
import type {
  LocalLlmChatMessage,
  LocalLlmInferenceVerification,
  LocalLlmModelSpec,
} from "../../services/ai/localLlm/types";
import type {
  LocalLlmWorkerRequest,
  LocalLlmWorkerResponse,
} from "../../services/ai/localLlm/workerProtocol";

const scope = self as any;

type Generator = any;
let loadedModelId: string | null = null;
let loadedPipeline: Generator | null = null;

function post(message: LocalLlmWorkerResponse): void {
  scope.postMessage(message);
}

function configureRuntime(model: LocalLlmModelSpec): void {
  // transformers.js rejects the load when both allowLocalModels and
  // allowRemoteModels are false. It is safe to enable the local branch because:
  //  - the custom cache answers first from verified IndexedDB blobs, and
  //  - env.fetch is disabled below, so no local or remote HTTP request can ever
  //    be issued if a file is missing.
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.useBrowserCache = false;
  env.useCustomCache = true;
  (env as any).useWasmCache = true;
  env.localModelPath = "/models/";
  const baseHref =
    scope.location?.origin || scope.location?.href || `${"http"}://${"localhost"}/`;
  const wasmBase = "/wasm/transformers/";
  const wasmMjs = new URL(`${wasmBase}ort-wasm-simd-threaded.jsep.mjs`, baseHref).href;
  const wasmBinaryUrl = new URL(`${wasmBase}ort-wasm-simd-threaded.jsep.wasm`, baseHref).href;
  // The only permitted fetch is the bundled local ONNX WASM runtime; every
  // other request (models, remote assets) is refused inside the worker.
  (env as any).fetch = async (url: string, init?: RequestInit) => {
    const target = String(url);
    if (target === wasmMjs || target === wasmBinaryUrl) {
      return await globalThis.fetch(target, init);
    }
    throw new Error(`Offline local LLM loader refused a network request for ${target}`);
  };

  const allowed = new Map(model.files.map((file) => [file.path, file]));
  const cache = {
    async match(key: string): Promise<Response | undefined> {
      const path = resolveLlmCachePath(String(key), model.remoteId);
      if (!path) return undefined;
      const file = allowed.get(path);
      if (!file) return undefined;
      const blob = await readLlmFileBlob(model.id, path);
      if (!blob) return undefined;
      if (blob.size !== file.sizeBytes) return undefined;
      const headers = new Headers();
      headers.set("content-length", String(blob.size));
      headers.set("content-type", contentTypeForModelFile(path));
      // Reading the blob can transiently fail right after a stored file is
      // committed; retry a couple of times before failing the offline load.
      let bytes: ArrayBuffer | null = null;
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          bytes = await blob.arrayBuffer();
          break;
        } catch (error) {
          lastError = error;
          if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
        }
      }
      if (!bytes) {
        throw new Error(
          `Unable to read stored model file ${path}: ${(lastError as Error | undefined)?.message ?? String(lastError)}`
        );
      }
      return new Response(bytes, { headers });
    },
    async put(): Promise<void> {
      // Files are already persisted and verified in IndexedDB.
    },
    async delete(): Promise<boolean> {
      return false;
    },
  };
  env.customCache = cache as any;

  const wasm = env.backends.onnx.wasm;
  if (!wasm) throw new Error("ONNX WASM runtime is unavailable");
  // Explicit asset URLs let transformers.js preload the local WASM binary via
  // its own cache path (no CDN, no network) instead of ORT resolving one.
  wasm.wasmPaths = {
    mjs: `${wasmBase}ort-wasm-simd-threaded.jsep.mjs`,
    wasm: `${wasmBase}ort-wasm-simd-threaded.jsep.wasm`,
  };
  const hasSharedArrayBuffer =
    typeof SharedArrayBuffer !== "undefined" &&
    typeof crossOriginIsolated !== "undefined" &&
    crossOriginIsolated === true;
  wasm.numThreads = hasSharedArrayBuffer ? 2 : 1;
  wasm.proxy = false;
}

async function loadPipeline(model: LocalLlmModelSpec): Promise<{ generator: Generator; loadMs: number }> {
  if (loadedPipeline && loadedModelId === model.id) {
    return { generator: loadedPipeline, loadMs: 0 };
  }
  loadedPipeline = null;
  loadedModelId = null;
  configureRuntime(model);
  const started = performance.now();
  try {
    const generator = await pipeline("text-generation", model.remoteId, {
      dtype: "q8",
      device: "wasm",
      local_files_only: true,
      revision: model.revision,
    } as any);
    loadedPipeline = generator;
    loadedModelId = model.id;
    return { generator, loadMs: performance.now() - started };
  } catch (error) {
    loadedPipeline = null;
    loadedModelId = null;
    throw error;
  }
}

function extractGeneratedText(output: any): string {
  const first = Array.isArray(output) ? output[0] : output;
  const generated = first?.generated_text;
  if (Array.isArray(generated)) {
    for (let i = generated.length - 1; i >= 0; i--) {
      const item = generated[i];
      if (item && item.role === "assistant" && typeof item.content === "string") {
        return item.content;
      }
    }
    return "";
  }
  if (typeof generated === "string") return generated;
  return "";
}

async function runGenerate(
  generator: Generator,
  messages: LocalLlmChatMessage[],
  options: {
    maxNewTokens?: number;
    temperature?: number;
    topP?: number;
    doSample?: boolean;
    repetitionPenalty?: number;
  }
): Promise<{ text: string; tokens?: number; durationMs: number }> {
  const started = performance.now();
  const doSample = options.doSample === true;
  const generationOptions: Record<string, unknown> = {
    max_new_tokens: Math.max(1, Math.min(1024, Math.round(options.maxNewTokens ?? 256))),
    do_sample: doSample,
    return_full_text: false,
  };
  if (doSample) {
    generationOptions.temperature = options.temperature ?? 0.7;
    generationOptions.top_p = options.topP ?? 0.9;
  }
  if (typeof options.repetitionPenalty === "number") {
    generationOptions.repetition_penalty = options.repetitionPenalty;
  }
  const output = await generator(messages, generationOptions);
  const text = normalizeLlmOutput(extractGeneratedText(output));
  let tokens: number | undefined;
  try {
    if (generator?.tokenizer?.encode && text) {
      const encoded = generator.tokenizer.encode(text);
      tokens = Array.isArray(encoded) ? encoded.length : undefined;
    }
  } catch {
    tokens = undefined;
  }
  return { text, tokens, durationMs: performance.now() - started };
}

async function handleRequest(request: LocalLlmWorkerRequest): Promise<void> {
  const { id } = request;
  try {
    if (request.type === "load") {
      try {
        const { loadMs } = await loadPipeline(request.model);
        post({ id, type: "result", result: { kind: "load", loadMs } });
      } catch (error: any) {
        post({
          id,
          type: "error",
          code: "LLM_LOAD_FAILED",
          message: String(error?.message || error || "Failed to load local model"),
        });
      }
      return;
    }

    if (request.type === "generate") {
      if (!loadedPipeline || loadedModelId !== request.modelId) {
        post({
          id,
          type: "error",
          code: "LLM_LOAD_FAILED",
          message: "Local model is not loaded",
        });
        return;
      }
      try {
        const result = await runGenerate(loadedPipeline, request.messages, request.options);
        post({
          id,
          type: "result",
          result: {
            kind: "generate",
            text: result.text,
            tokens: result.tokens,
            durationMs: result.durationMs,
            modelId: request.modelId,
          },
        });
      } catch (error: any) {
        post({
          id,
          type: "error",
          code: "LLM_GENERATION_FAILED",
          message: String(error?.message || error || "Local generation failed"),
        });
      }
      return;
    }

    if (request.type === "verify") {
      let verification: LocalLlmInferenceVerification;
      try {
        const { generator, loadMs } = await loadPipeline(request.model);
        const started = performance.now();
        const result = await runGenerate(
          generator,
          [
            { role: "system", content: "You are a helpful assistant. Reply briefly." },
            { role: "user", content: "Reply with OK." },
          ],
          { maxNewTokens: 4, doSample: false }
        );
        const inferenceMs = performance.now() - started;
        const sample = result.text.trim();
        verification = {
          ok: sample.length > 0,
          sample,
          loadMs: Math.round(loadMs),
          inferenceMs: Math.round(inferenceMs),
          error: sample.length > 0 ? undefined : "Model returned empty output",
        };
      } catch (error: any) {
        verification = {
          ok: false,
          sample: "",
          loadMs: 0,
          inferenceMs: 0,
          error: String(error?.message || error || "Verification failed"),
        };
      }
      post({ id, type: "result", result: { kind: "verify", verification } });
      return;
    }

    if (request.type === "unload") {
      try {
        loadedPipeline?.model?.dispose?.();
      } catch {
        /* ignore */
      }
      loadedPipeline = null;
      loadedModelId = null;
      post({ id, type: "result", result: { kind: "unload" } });
    }
  } catch (error: any) {
    post({
      id,
      type: "error",
      code: "LLM_GENERATION_FAILED",
      message: String(error?.message || error || "Local model worker error"),
    });
  }
}

scope.onmessage = (event: MessageEvent<LocalLlmWorkerRequest>) => {
  void handleRequest(event.data);
};
