/**
 * Verified local chat model catalogue.
 *
 * Every file below carries the real byte size and SHA-256 published by the
 * official Hugging Face repository. A model is never marked ready until every
 * file matches these values AND a real load + greedy inference check succeeds
 * inside the app's dedicated worker.
 */

import type { LocalLlmFileSpec, LocalLlmModelSpec } from "./types";

const HF_BASE = "https://huggingface.co/onnx-community/Qwen2.5-0.5B-Instruct/resolve/main";

const FILE_LIST: Array<Omit<LocalLlmFileSpec, "url">> = [
  {
    path: "config.json",
    sizeBytes: 678,
    sha256: "777e01f0fbb3346eb229cb6fb278ed6533c1e4dcb9ebf4bed0f6e94ef17fa1b5",
  },
  {
    path: "tokenizer_config.json",
    sizeBytes: 7849,
    sha256: "6a14243f0ae04884e597b3f032c05e15de9f417318fdcac24ab4e2680e691430",
  },
  {
    path: "tokenizer.json",
    sizeBytes: 7031673,
    sha256: "a8506e7111b80c6d8635951a02eab0f4e1a8e4e5772da83846579e97b16f61bf",
  },
  {
    path: "generation_config.json",
    sizeBytes: 242,
    sha256: "f7e7ce458658b2d40d9eb213b91b77a8bf698845ab89360976722d7ac46928a3",
  },
  {
    path: "special_tokens_map.json",
    sizeBytes: 613,
    sha256: "76862e765266b85aa9459767e33cbaf13970f327a0e88d1c65846c2ddd3a1ecd",
  },
  {
    // `dtype: "q8"` maps to this ONNX file in transformers.js.
    path: "onnx/model_quantized.onnx",
    sizeBytes: 512096557,
    sha256: "41834041ab1b29eff9fc592f1a29a1844133aea35832ea9fa91682be13016100",
  },
];

const FILES: LocalLlmFileSpec[] = FILE_LIST.map((file) => ({
  ...file,
  url: `${HF_BASE}/${file.path}`,
}));

export const LOCAL_LLM_MODELS: LocalLlmModelSpec[] = [
  {
    id: "qwen2.5-0.5b-instruct-onnx-q8",
    name: "Qwen2.5 0.5B Instruct (ONNX q8, on-device)",
    nameAr: "Qwen2.5 0.5B Instruct (محلي، ONNX q8)",
    version: "1.0.0",
    task: "chat",
    format: "onnx-transformers",
    runtime: "transformers.js-wasm",
    remoteId: "onnx-community/Qwen2.5-0.5B-Instruct",
    revision: "main",
    files: FILES,
    sizeBytes: FILES.reduce((sum, file) => sum + file.sizeBytes, 0),
    license: "Apache-2.0",
    sourceUrl: "https://huggingface.co/onnx-community/Qwen2.5-0.5B-Instruct",
    minRamMB: 3072,
    recommendedRamMB: 6144,
    minFreeStorageMB: 1200,
    contextTokens: 4096,
    descriptionAr:
      "نموذج محادثة صغير يعمل بالكامل داخل الجهاز عبر Web Worker و WASM بدون أي اتصال بالإنترنت بعد التثبيت.",
    descriptionEn:
      "Small instruction-tuned chat model that runs fully on device in a Web Worker over WASM, with no network access after install.",
  },
];

export const DEFAULT_LOCAL_LLM_MODEL = LOCAL_LLM_MODELS[0];

export function getLocalLlmSpec(modelId: string): LocalLlmModelSpec | undefined {
  return LOCAL_LLM_MODELS.find((model) => model.id === modelId);
}
