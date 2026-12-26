import { BasePlugin } from "./BasePlugin";
import {
  AIImagePayload,
  AIImageResult,
  ImageActionType,
} from "./types";
import { AICapability, AIJobOptions } from "../runtime/types";
import { AIResponse } from "../types/ai";
import { AIManager } from "../AIManager";
import { AICapabilityRegistry } from "../runtime/AICapabilityRegistry";
import { AIHistoryManager } from "../runtime/AIHistoryManager";
import { AIOutputVerifier } from "../utils/AIOutputVerifier";
import { PayloadValidator } from "../utils/PayloadValidator";
import { AIDebugLogger } from "../utils/AIDebugLogger";
import { imageAIEngine } from "../image/ImageAIEngine";

export class ImageEnhancementPlugin extends BasePlugin {
  public id = "plugin-image-enhancement";
  public name = "Unified Local Image AI Engine (MediaPipe Segmentation, Classical Upscale, Face-Aware Enhance & Inpainting)";
  public version = "2.0.0";
  public description = "Local image processing: MediaPipe background removal, classical sub-pixel upscaling, face-aware clarity, masked inpainting and bilateral denoise";
  public supportedActions = [
    "remove-background",
    "face-enhance",
    "object-remove",
    "enhance",
    "upscale",
    "denoise",
    "composite-enhance",
  ];

  public capabilities: AICapability[] = [
    {
      id: "ai-bg-removal",
      name: "Neural Background Removal (MediaPipe Segmentation)",
      taskType: "background-removal",
      domain: "image",
      executionMode: "auto",
      providerId: "plugin-image-enhancement",
      supportedInputFormats: ["png", "jpg", "jpeg", "webp"],
      supportedOutputFormats: ["png", "webp"],
      requiresWASM: true,
      estimatedRAMMB: 60,
      webSupported: true,
      androidSupported: true,
      description: "Neural foreground extraction with alpha matting and edge refinement",
    },
    {
      id: "ai-face-restore",
      name: "Face Detection & Portrait Detail Enhancement",
      taskType: "enhance-media",
      domain: "image",
      executionMode: "auto",
      providerId: "plugin-image-enhancement",
      supportedInputFormats: ["png", "jpg", "jpeg", "webp"],
      supportedOutputFormats: ["png", "jpg"],
      requiresWASM: true,
      estimatedRAMMB: 75,
      webSupported: true,
      androidSupported: true,
      description: "Detects faces and applies edge-preserving clarity and skin cleanup — not generative face restoration",
    },
    {
      id: "ai-object-removal",
      name: "Masked Object Removal & Texture Inpainting",
      taskType: "background-removal",
      domain: "image",
      executionMode: "auto",
      providerId: "plugin-image-enhancement",
      supportedInputFormats: ["png", "jpg", "jpeg", "webp"],
      supportedOutputFormats: ["png", "jpg", "webp"],
      requiresWASM: true,
      estimatedRAMMB: 70,
      webSupported: true,
      androidSupported: true,
      description: "Harmonic diffusion inpainting on user-masked object regions",
    },
    {
      id: "ai-image-upscale",
      name: "Classical Sub-Pixel Image Upscaling (2×/4×)",
      taskType: "enhance-media",
      domain: "image",
      executionMode: "auto",
      providerId: "plugin-image-enhancement",
      supportedInputFormats: ["png", "jpg", "jpeg", "webp"],
      supportedOutputFormats: ["png"],
      requiresWASM: false,
      estimatedRAMMB: 80,
      webSupported: true,
      androidSupported: true,
      description: "Edge-directed 2×/4× upscaling with real pixel interpolation — classical, not generative",
    },
    {
      id: "ai-image-denoise",
      name: "Bilateral Image Denoising",
      taskType: "noise-reduction",
      domain: "image",
      executionMode: "auto",
      providerId: "plugin-image-enhancement",
      supportedInputFormats: ["png", "jpg", "jpeg", "webp"],
      supportedOutputFormats: ["png", "jpg", "webp"],
      requiresWASM: true,
      estimatedRAMMB: 50,
      webSupported: true,
      androidSupported: true,
      description: "Removes digital noise and compression artifacts with edge-preserving bilateral filtering",
    },
  ];

  constructor() {
    super();
    this.registerCapabilities();
  }

  private registerCapabilities(): void {
    this.capabilities.forEach((cap) => {
      AICapabilityRegistry.getInstance().register(cap);
    });
  }

  public async execute<TPayload = AIImagePayload, TResult = AIImageResult>(
    actionName: string,
    payload: TPayload,
    options?: AIJobOptions
  ): Promise<AIResponse<TResult>> {
    const startTime = Date.now();
    const debugLogger = AIDebugLogger.getInstance();
    debugLogger.logStage("Plugin Loaded: ImageEnhancementPlugin", { actionName });

    try {
      // Validate payload
      const validation = PayloadValidator.validate(payload, "image");
      if (!validation.valid) {
        debugLogger.logError("Payload Validation Failed in ImageEnhancementPlugin", validation.errors, { payload });
        return {
          success: false,
          error: this.createError("INVALID_PAYLOAD", validation.errors.join("; ") || "Image input (imageBase64OrUrl) is required"),
        };
      }

      const normalizedPayload = validation.normalizedPayload;
      const imgPayload: AIImagePayload = {
        ...(payload as any),
        ...normalizedPayload,
        inputMediaType: "image",
        imageBase64OrUrl: normalizedPayload.imageBase64OrUrl || "",
        videoBase64OrUrl: undefined,
        audioBase64OrUrl: undefined,
      };

      const action: ImageActionType = (actionName as ImageActionType) || imgPayload.action || "composite-enhance";
      if (!this.supportedActions.includes(action)) {
        return {
          success: false,
          error: this.createError(
            "UNSUPPORTED_ACTION",
            `ImageEnhancementPlugin does not implement action "${action}"`
          ),
        };
      }
      const historyTaskType =
        action === "remove-background" || action === "object-remove"
          ? "background-removal"
          : action === "denoise"
          ? "noise-reduction"
          : "enhance-media";

      // Cache lookup
      const inputHash = AIManager.getInstance().cache.generateHash(`plugin_image_${action}`, imgPayload);
      if (options?.enableCache !== false) {
        const cachedMatch = AIHistoryManager.getInstance().findMatch(historyTaskType, inputHash);
        if (cachedMatch && cachedMatch.resultData) {
          debugLogger.logStage("Cache Saved / Hit", { action, inputHash });
          return {
            success: true,
            data: cachedMatch.resultData as TResult,
            cached: true,
            executionTimeMs: 0,
          };
        }
      }

      debugLogger.logStage("Inference Started on ImageAIEngine", { action });
      let result: AIImageResult;

      switch (action) {
        case "remove-background":
          result = await this.runBackgroundRemoval(imgPayload, options);
          break;

        case "face-enhance":
          result = await this.runFaceEnhance(imgPayload, options);
          break;

        case "object-remove":
          result = await this.runObjectRemoval(imgPayload, options);
          break;

        case "enhance":
          result = await this.runEnhance(imgPayload, options);
          break;

        case "upscale":
          result = await this.runUpscale(imgPayload, options);
          break;

        case "denoise":
          result = await this.runDenoise(imgPayload, options);
          break;

        case "composite-enhance":
        default:
          result = await this.runCompositeEnhance(imgPayload, options);
          break;
      }

      result.executionTimeMs = Date.now() - startTime;
      debugLogger.logStage("Inference Finished", { action, executionTimeMs: result.executionTimeMs });

      const verification = AIOutputVerifier.verify(action, imgPayload, result, "image");
      if (!verification.passed) {
        console.warn(`[ImageEnhancementPlugin] Verification warning for action "${action}": ${verification.reason}`);
        return {
          success: false,
          error: this.createError("VERIFICATION_FAILED", verification.reason || "Image processing output failed verification"),
        };
      }
      debugLogger.logStage("Output Verified", { action });

      return {
        success: true,
        data: result as unknown as TResult,
        executionTimeMs: result.executionTimeMs,
      };
    } catch (err: any) {
      debugLogger.logError("ImageEnhancementPlugin Execution Exception", err, { actionName, payload });
      return {
        success: false,
        error: this.formatException(err),
      };
    }
  }

  // ---------------- Core Action Handlers via ImageAIEngine ----------------

  private async runBackgroundRemoval(
    payload: AIImagePayload,
    options?: AIJobOptions
  ): Promise<AIImageResult> {
    const src = payload.imageBase64OrUrl;
    const aiRes = await imageAIEngine.removeBackground(src, {
      edgeRefinement: true,
      featherRadius: 1,
      signal: options?.signal,
    });

    return {
      outputImageBase64OrUrl: aiRes.outputDataUrl,
      mimeType: "image/png",
      width: aiRes.width,
      height: aiRes.height,
      processingType: "remove-background",
      appliedEngine: aiRes.engineName,
      executionTimeMs: aiRes.executionTimeMs,
      qualityMetrics: {
        originalWidth: aiRes.originalWidth,
        originalHeight: aiRes.originalHeight,
        isLocalExecution: true,
        hasAlphaChannel: aiRes.metrics.hasAlphaChannel,
        executionProvider: aiRes.executionProvider,
      },
    };
  }

  private async runFaceEnhance(
    payload: AIImagePayload,
    options?: AIJobOptions
  ): Promise<AIImageResult> {
    const src = payload.imageBase64OrUrl;
    const aiRes = await imageAIEngine.enhanceFace(src, {
      enhanceFaceLevel: payload.enhanceFaceLevel ?? 0.85,
      signal: options?.signal,
    });

    return {
      outputImageBase64OrUrl: aiRes.outputDataUrl,
      mimeType: payload.mimeType || "image/png",
      width: aiRes.width,
      height: aiRes.height,
      processingType: "face-enhance",
      appliedEngine: aiRes.engineName,
      executionTimeMs: aiRes.executionTimeMs,
      qualityMetrics: {
        originalWidth: aiRes.originalWidth,
        originalHeight: aiRes.originalHeight,
        isLocalExecution: true,
        executionProvider: aiRes.executionProvider,
      },
    };
  }

  private async runObjectRemoval(
    payload: AIImagePayload,
    options?: AIJobOptions
  ): Promise<AIImageResult> {
    const src = payload.imageBase64OrUrl;
    const mask = String(payload.maskBase64OrUrl || (payload as any).mask || "").trim();
    if (!mask) {
      throw new Error(
        "OBJECT_REMOVE_MASK_REQUIRED: A brush mask highlighting the object to remove is required for inpainting."
      );
    }

    const aiRes = await imageAIEngine.removeObject(src, mask, {
      signal: options?.signal,
    });

    return {
      outputImageBase64OrUrl: aiRes.outputDataUrl,
      mimeType: payload.mimeType || "image/png",
      width: aiRes.width,
      height: aiRes.height,
      processingType: "object-remove",
      appliedEngine: aiRes.engineName,
      executionTimeMs: aiRes.executionTimeMs,
      qualityMetrics: {
        originalWidth: aiRes.originalWidth,
        originalHeight: aiRes.originalHeight,
        isLocalExecution: true,
        executionProvider: aiRes.executionProvider,
      },
    };
  }

  private async runEnhance(
    payload: AIImagePayload,
    options?: AIJobOptions
  ): Promise<AIImageResult> {
    const src = payload.imageBase64OrUrl;
    let aiRes = await imageAIEngine.enhanceImage(src, {
      denoiseIntensity: payload.denoiseIntensity ?? 0.75,
      contrastBoost: (payload as any).contrastBoost ?? 0.6,
      detailSharpen: (payload as any).detailSharpen ?? 0.5,
      signal: options?.signal,
    });

    // Optional face restoration if requested and present
    if ((payload as any).enhanceFace) {
      try {
        const faceRes = await imageAIEngine.enhanceFace(aiRes.outputDataUrl, {
          enhanceFaceLevel: (payload as any).enhanceFaceLevel ?? 0.85,
          signal: options?.signal,
        });
        aiRes = faceRes;
      } catch {
        // Continue with enhanced image if no face detected
      }
    }

    return {
      outputImageBase64OrUrl: aiRes.outputDataUrl,
      mimeType: payload.mimeType || "image/png",
      width: aiRes.width,
      height: aiRes.height,
      processingType: "enhance",
      appliedEngine: aiRes.engineName,
      executionTimeMs: aiRes.executionTimeMs,
      qualityMetrics: {
        originalWidth: aiRes.originalWidth,
        originalHeight: aiRes.originalHeight,
        isLocalExecution: true,
        executionProvider: aiRes.executionProvider,
      },
    };
  }

  private async runUpscale(
    payload: AIImagePayload,
    options?: AIJobOptions
  ): Promise<AIImageResult> {
    const src = payload.imageBase64OrUrl;
    const rawScale = Number((payload as any).upscaleFactor ?? (payload as any).scale ?? 2);
    const scale: 2 | 4 = rawScale === 4 ? 4 : 2;
    const aiRes = await imageAIEngine.upscaleImage(src, scale, {
      denoiseIntensity: payload.denoiseIntensity,
      detailSharpen: (payload as any).detailSharpen,
      signal: options?.signal,
      onProgress: (p) => {
        options?.onProgress?.({
          jobId: options?.jobId || "img_upscale",
          percentage: Math.round((p.progress ?? 0) * 100),
          currentStage: p.stage,
          status: "processing",
          taskId: options?.jobId || "img_upscale",
          taskType: "enhance-media",
          stage: p.stage as any,
          progress: p.progress ?? 0,
          message: p.message,
        });
      },
    });

    return {
      outputImageBase64OrUrl: aiRes.outputDataUrl,
      mimeType: aiRes.mimeType || "image/png",
      width: aiRes.width,
      height: aiRes.height,
      processingType: "upscale",
      appliedEngine: aiRes.engineName,
      executionTimeMs: aiRes.executionTimeMs,
      qualityMetrics: {
        scaleFactor: aiRes.width / Math.max(1, aiRes.originalWidth || aiRes.width),
        originalWidth: aiRes.originalWidth,
        originalHeight: aiRes.originalHeight,
        isLocalExecution: true,
        executionProvider: aiRes.executionProvider,
      },
    };
  }

  private async runDenoise(
    payload: AIImagePayload,
    options?: AIJobOptions
  ): Promise<AIImageResult> {
    const src = payload.imageBase64OrUrl;
    const aiRes = await imageAIEngine.enhanceImage(src, {
      denoiseIntensity: payload.denoiseIntensity ?? 0.7,
      // Pure denoise: do not shift contrast or sharpening on this action.
      contrastBoost: 0,
      detailSharpen: 0,
      signal: options?.signal,
    });

    return {
      outputImageBase64OrUrl: aiRes.outputDataUrl,
      mimeType: payload.mimeType || "image/png",
      width: aiRes.width,
      height: aiRes.height,
      processingType: "denoise",
      appliedEngine: aiRes.engineName,
      executionTimeMs: aiRes.executionTimeMs,
      qualityMetrics: {
        originalWidth: aiRes.originalWidth,
        originalHeight: aiRes.originalHeight,
        isLocalExecution: true,
        executionProvider: aiRes.executionProvider,
      },
    };
  }

  private async runCompositeEnhance(
    payload: AIImagePayload,
    options?: AIJobOptions
  ): Promise<AIImageResult> {
    const startTime = Date.now();
    let currentImg = payload.imageBase64OrUrl;

    // Step 1: Denoise & enhance dynamic range
    const denoiseRes = await this.runDenoise({ ...payload, imageBase64OrUrl: currentImg }, options);
    currentImg = denoiseRes.outputImageBase64OrUrl;

    // Step 2: Attempt face enhancement if face present
    try {
      const faceRes = await this.runFaceEnhance({ ...payload, imageBase64OrUrl: currentImg }, options);
      currentImg = faceRes.outputImageBase64OrUrl;
    } catch {
      // If no face found in image, proceed smoothly
    }

    // Step 3: Adaptive HDR contrast & detail sharpen
    const enhanceRes = await this.runEnhance({ ...payload, imageBase64OrUrl: currentImg, contrastBoost: 0.65, detailSharpen: 0.7 }, options);

    return {
      outputImageBase64OrUrl: enhanceRes.outputImageBase64OrUrl,
      mimeType: payload.mimeType || "image/png",
      width: enhanceRes.width,
      height: enhanceRes.height,
      processingType: "composite-enhance",
      appliedEngine: "Unified Pipeline (Denoise -> Face-Aware Detail -> Adaptive HDR Contrast)",
      executionTimeMs: Date.now() - startTime,
      qualityMetrics: {
        originalWidth: denoiseRes.qualityMetrics?.originalWidth ?? denoiseRes.width,
        originalHeight: denoiseRes.qualityMetrics?.originalHeight ?? denoiseRes.height,
        isLocalExecution: true,
        executionProvider: enhanceRes.qualityMetrics?.executionProvider,
      },
    };
  }
}
