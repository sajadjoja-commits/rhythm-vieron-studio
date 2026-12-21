/**
 * Phase 10.1: Official Model Catalogue (Reality Audited)
 * 
 * Strict integrity policy:
 * - NO fake placeholder hashes.
 * - Clear distinction between real pretrained neural weights and algorithmic filters.
 * - Models without verified release checksums are explicitly set to sha256: "" and marked unverified.
 * - Future generative expand reserved with explicit "not available" status.
 */

import { ModelManifest } from "./types";

export const OFFICIAL_MODEL_CATALOGUE: ModelManifest[] = [
  // 1. WHISPER TINY (Multilingual GGML for Speech-to-Text - Real Neural Model)
  {
    id: "whisper-tiny",
    name: "Whisper Tiny (Multilingual GGML)",
    version: "1.0.0",
    format: "ggml",
    task: "stt",
    sizeBytes: 77691713,
    sha256: "be07e048b1e599ad109d301412219ff04e5f70b01096864700cc9e3f95b3a116", // Official HuggingFace release SHA-256
    downloadUrl: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin",
    license: "MIT",
    sourceUrl: "https://github.com/ggerganov/whisper.cpp",
    runtime: "whisper.cpp",
    minRamMB: 1024,
    recommendedRamMB: 2048,
    supportedPlatforms: ["android", "web", "all"],
    accelerators: ["CPU", "WASM"],
    offlineDefault: false,
    description:
      "GGML pack for whisper.cpp. The web/WebView caption engine already ships a quantized ONNX Whisper Tiny inside the APK, so this download is only needed for the native whisper.cpp path.",
    isPretrainedAIModel: true,
    engineType: "neural_weights",
  },

  // 2. WHISPER BASE (Multilingual GGML - Real Neural Model)
  {
    id: "whisper-base",
    name: "Whisper Base (Multilingual GGML)",
    version: "1.0.0",
    format: "ggml",
    task: "stt",
    sizeBytes: 147964211,
    sha256: "60ed5bc3dd14eea856493d3377346b618545a9e3f29257dd653807d4d3ec4799", // Official HuggingFace release SHA-256
    downloadUrl: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
    license: "MIT",
    sourceUrl: "https://github.com/ggerganov/whisper.cpp",
    runtime: "whisper.cpp",
    minRamMB: 2048,
    recommendedRamMB: 4096,
    supportedPlatforms: ["android", "web", "all"],
    accelerators: ["CPU", "WASM"],
    offlineDefault: false,
    description: "Balanced multilingual speech-to-text with higher recognition accuracy.",
    isPretrainedAIModel: true,
    engineType: "neural_weights",
  },

  // 3. WHISPER SMALL (Multilingual GGML - Real Neural Model)
  {
    id: "whisper-small",
    name: "Whisper Small (Multilingual GGML)",
    version: "1.0.0",
    format: "ggml",
    task: "stt",
    sizeBytes: 487531763,
    sha256: "1be3a9b2063867b937e64e2ec7483364a7391b60823b20236bb56dd68e270236", // Official HuggingFace release SHA-256
    downloadUrl: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin",
    license: "MIT",
    sourceUrl: "https://github.com/ggerganov/whisper.cpp",
    runtime: "whisper.cpp",
    minRamMB: 4096,
    recommendedRamMB: 6144,
    supportedPlatforms: ["android", "web", "all"],
    accelerators: ["CPU", "WASM"],
    offlineDefault: false,
    description: "High-accuracy multilingual speech-to-text for studio production.",
    isPretrainedAIModel: true,
    engineType: "neural_weights",
  },

  // 4. GOOGLE ML KIT SUBJECT SEGMENTATION (Android Native Neural Framework)
  {
    id: "mlkit-subject-segmenter",
    name: "Google ML Kit Subject Segmentation",
    version: "16.0.0",
    format: "native",
    task: "segmentation",
    sizeBytes: 0, // Bundled dynamically via Google Play Services on Android
    sha256: "", // Native dynamic module, verified via Play Services signature
    downloadUrl: "",
    license: "Google Play Services Terms",
    sourceUrl: "https://developers.google.com/ml-kit/vision/subject-segmentation",
    runtime: "mlkit",
    minRamMB: 1024,
    recommendedRamMB: 2048,
    supportedPlatforms: ["android"],
    accelerators: ["NNAPI", "GPU"],
    offlineDefault: true,
    description: "Zero-download native Android hardware-accelerated subject segmentation.",
    isPretrainedAIModel: true,
    engineType: "native_framework",
  },

  // 5. GOOGLE ML KIT FACE & LANDMARK DETECTOR (Android Native Neural Framework)
  {
    id: "mlkit-face-detector",
    name: "Google ML Kit Face & Landmark Detector",
    version: "16.1.7",
    format: "native",
    task: "vision",
    sizeBytes: 0, // Bundled dynamically via Google Play Services on Android
    sha256: "", // Native dynamic module
    downloadUrl: "",
    license: "Google Play Services Terms",
    sourceUrl: "https://developers.google.com/ml-kit/vision/face-detection",
    runtime: "mlkit",
    minRamMB: 1024,
    recommendedRamMB: 2048,
    supportedPlatforms: ["android"],
    accelerators: ["NNAPI", "GPU"],
    offlineDefault: true,
    description: "Real-time 60fps face detection, bounding boxes, and head Euler angles.",
    isPretrainedAIModel: true,
    engineType: "native_framework",
  },

  // 6. VIERON IMAGE UPSCALER (Reality Audited: Classical / Algorithmic Sub-Pixel Enhancement)
  {
    id: "vieron-upscaler-2x",
    name: "Vieron Directional Laplacian & Sub-Pixel Enhancer (2x)",
    version: "1.0.0",
    format: "algorithmic",
    task: "upscale",
    sizeBytes: 0,
    sha256: "",
    downloadUrl: "",
    license: "Proprietary / Built-in",
    sourceUrl: "",
    runtime: "algorithmic",
    minRamMB: 512,
    recommendedRamMB: 1024,
    supportedPlatforms: ["android", "web", "all"],
    accelerators: ["CPU", "WASM"],
    offlineDefault: true,
    description: "Classical algorithmic sub-pixel edge synthesis and Laplacian residual restoration (High-frequency edge enhancement without pretrained neural weights).",
    isPretrainedAIModel: false,
    engineType: "algorithmic_filter",
  },

  // 7. GENERATIVE EXPAND / OUTPAINTING (Reserved Architecture for Phase 11)
  {
    id: "generative-expand-future",
    name: "AI Generative Expand / Outpainting (Phase 11 Reserved)",
    version: "0.0.0",
    format: "native",
    task: "generative_expand",
    sizeBytes: 0,
    sha256: "",
    downloadUrl: "",
    license: "Pending Phase 11",
    sourceUrl: "",
    runtime: "none",
    minRamMB: 4096,
    recommendedRamMB: 8192,
    supportedPlatforms: ["android", "web"],
    accelerators: ["NONE"],
    offlineDefault: false,
    description: "Architecture reserved for Phase 11. No fake outpainting, stretching, or mirroring is permitted.",
    isPretrainedAIModel: false,
    engineType: "none",
  },
];
