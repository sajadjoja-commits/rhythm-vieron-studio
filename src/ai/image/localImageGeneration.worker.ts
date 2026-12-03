/// <reference lib="webworker" />
import { LOCAL_IMAGE_MODEL_BYTES, localImageCrop, type LocalImageRequest, type LocalImageOutput, type LocalImageWorkerMessage } from "./localGenerationPolicy";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const send = (message: LocalImageWorkerMessage) => scope.postMessage(message);
let busy = false;
scope.onmessage = async (event: MessageEvent<LocalImageRequest>) => {
  if (busy) { send({ type: "error", message: "An image job is already running" }); return; }
  busy = true;
  let unload: (() => Promise<void>) | undefined;
  try {
    const request = event.data;
    if (!request.prompt.trim()) throw new Error("Empty image prompt");
    const gpu = (scope.navigator as WorkerNavigator & { gpu?: { requestAdapter(): Promise<{ features: { has(feature: string): boolean } } | null> } }).gpu;
    const adapter = await gpu?.requestAdapter();
    if (!adapter?.features.has("shader-f16")) throw new Error("LOCAL_GPU_UNSUPPORTED");
    const diffusion = await import("web-txt2img");
    unload = () => diffusion.unloadModel("sd-turbo");
    const { AutoTokenizer, pipeline, env } = await import("@huggingface/transformers");
    // Tokenization and Arabic translation run here, not through a translation service.
    env.allowLocalModels = false;
    env.allowRemoteModels = true;
    env.useBrowserCache = true;
    const wasm = env.backends.onnx.wasm;
    if (!wasm) throw new Error("Local translation runtime unavailable");
    wasm.wasmPaths = "/wasm/transformers/";
    wasm.numThreads = 1;
    let prompt = request.prompt.trim();
    if (/[\u0600-\u06ff]/.test(prompt)) {
      send({ type: "progress", percent: 1, stage: "translation" });
      const translator = await pipeline("translation", "Xenova/opus-mt-ar-en", { dtype: "q8", device: "wasm" });
      try {
        const translated = await translator(prompt) as { translation_text: string }[];
        if (!translated[0]?.translation_text) throw new Error("Arabic translation failed");
        prompt = translated[0].translation_text;
      } finally { await translator.dispose(); }
    }
    const loaded = await diffusion.loadModel("sd-turbo", {
      backendPreference: ["webgpu"],
      wasmPaths: "/wasm/ort-1.27/",
      wasmNumThreads: 1,
      approxTotalBytes: LOCAL_IMAGE_MODEL_BYTES,
      tokenizerProvider: async () => {
        const tokenizer = await AutoTokenizer.from_pretrained("Xenova/clip-vit-base-patch16");
        tokenizer.pad_token_id = 0;
        return async (text: string) => {
          const tokens = tokenizer(text, { padding: "max_length", max_length: 77, truncation: true });
          return { input_ids: Array.from(tokens.input_ids.data, Number) };
        };
      },
      onProgress: p => send({ type: "progress", percent: Math.min(65, Math.round((p.pct ?? 0) * 0.65)), stage: "loading" }),
    });
    if (!loaded.ok) throw new Error("message" in loaded ? loaded.message || "Local model could not load" : "Local model could not load");
    const images: LocalImageOutput[] = [];
    const count = Math.max(1, Math.min(4, Math.floor(request.count)));
    for (let i = 0; i < count; i++) {
      const result = await diffusion.generateImage({
        model: "sd-turbo", prompt: `${prompt}${request.styleSuffix}`, seed: request.seed + i, width: 512, height: 512,
        onProgress: p => send({ type: "progress", percent: Math.min(94, Math.round(65 + (i + (p.pct ?? 0) / 100) / count * 29)), stage: "generation" }),
      });
      if (!result.ok) throw new Error("message" in result ? result.message || "Local image generation failed" : "Local image generation failed");
      send({ type: "progress", percent: 95, stage: "verification" });
      const bitmap = await createImageBitmap(result.blob);
      try {
        if (bitmap.width !== 512 || bitmap.height !== 512) throw new Error("Invalid decoded image dimensions");
        const crop = localImageCrop(request.aspectRatio);
        const canvas = new OffscreenCanvas(crop.width, crop.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Image canvas unavailable");
        ctx.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
        const blob = await canvas.convertToBlob({ type: `image/${request.outputFormat}`, quality: 0.95 });
        if (!blob.size || !blob.type.startsWith("image/")) throw new Error("Invalid local image output");
        images.push({ blob, width: crop.width, height: crop.height, seed: request.seed + i, timeMs: result.timeMs });
      } finally { bitmap.close(); }
    }
    send({ type: "complete", images });
  } catch (error) {
    send({ type: "error", message: error instanceof Error ? error.message : "Local generation failed" });
  } finally {
    try { await unload?.(); } catch { /* Worker termination releases remaining resources. */ }
    busy = false;
  }
};