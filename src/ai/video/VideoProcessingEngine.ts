/**
 * Video Processing Engine
 * Master Coordinator for Local Real Video AI Processing:
 * - Neural Video Background Removal with MediaPipe & Temporal Stabilization
 * - Multi-scale Adaptive CLAHE & Edge-Preserving Video Enhancement
 * - Streaming WebCodecs / MP4 & WebM Muxer Encoding
 * - Zero Frame-Accumulation Memory Management
 */

import {
  VideoAITaskType,
  VideoAIOptions,
  VideoAIResult,
  VideoProgressEvent,
  VideoCapabilityProfile,
  VideoResourceAssessment,
  VideoProcessingMode,
} from "./types";
import { VideoCapabilityDetector } from "./VideoCapabilityDetector";
import { VideoResourceManager } from "./VideoResourceManager";
import { VideoMemoryManager } from "./VideoMemoryManager";
import { VideoFrameExtractor } from "./VideoFrameExtractor";
import { VideoEnhancementEngine } from "./VideoEnhancementEngine";
import { VideoSegmentationEngine, MaskOrientationPolicy } from "./VideoSegmentationEngine";
import { VideoEncoderEngine } from "./VideoEncoderEngine";
import { VideoOutputVerifier, VideoSampleFrame } from "./VideoOutputVerifier";
import { VideoWorkerManager } from "./VideoWorkerManager";
import { WebCodecsVideoDecoder, VideoDecoderTimeoutError } from "./WebCodecsVideoDecoder";
import type { DecodedFrameItem, DecodedVideoMeta } from "./WebCodecsVideoDecoder";
import { processingDimensions } from "./videoProcessingPolicy";
import { detectVideoContainer, isWebCodecsDecodeContainer } from "./videoContainer";
import { transcodeToMp4Blob } from "./localFfmpegTranscode";

const FRAME_DECODE_TIMEOUT_MS = 8000;

export class VideoProcessingEngine {
  private static instance: VideoProcessingEngine;

  private capabilityDetector = VideoCapabilityDetector.getInstance();
  private resourceManager = VideoResourceManager.getInstance();
  private memoryManager = VideoMemoryManager.getInstance();
  private frameExtractor = VideoFrameExtractor.getInstance();
  private enhancementEngine = VideoEnhancementEngine.getInstance();
  private segmentationEngine = VideoSegmentationEngine.getInstance();
  private encoderEngine = VideoEncoderEngine.getInstance();
  private verifier = VideoOutputVerifier.getInstance();
  private get workerManager(): VideoWorkerManager {
    return VideoWorkerManager.getInstance();
  }

  private activeJobs = new Map<string, { abortController: AbortController }>();

  public static getInstance(): VideoProcessingEngine {
    if (!VideoProcessingEngine.instance) {
      VideoProcessingEngine.instance = new VideoProcessingEngine();
    }
    return VideoProcessingEngine.instance;
  }

  /**
   * Pre-check resource requirements before starting a job.
   */
  public async assessVideo(videoInput: string | Blob | File): Promise<VideoResourceAssessment> {
    const profile = await this.capabilityDetector.detect();
    return this.resourceManager.assessVideo(videoInput, profile);
  }

  /**
   * Cancels an ongoing video AI job.
   */
  public cancelJob(jobId: string): void {
    const job = this.activeJobs.get(jobId);
    if (job) {
      job.abortController.abort();
      this.activeJobs.delete(jobId);
    }
  }

  // --------------------------------------------------------------------------
  // 1. VIDEO ENHANCEMENT
  // --------------------------------------------------------------------------
  public async enhanceVideo(
    videoInput: string | Blob | File,
    options?: VideoAIOptions
  ): Promise<VideoAIResult> {
    return this.executeVideoPipeline("enhance-video", videoInput, options);
  }

  // --------------------------------------------------------------------------
  // 2. TEMPORAL VIDEO DENOISE (distinct from enhance)
  // --------------------------------------------------------------------------
  public async denoiseVideo(
    videoInput: string | Blob | File,
    options?: VideoAIOptions
  ): Promise<VideoAIResult> {
    return this.executeVideoPipeline("video-denoise", videoInput, {
      ...options,
      processingMode: "denoise",
    });
  }

  // --------------------------------------------------------------------------
  // 3. AUTO VIDEO COLOR & DYNAMIC TONE (distinct from enhance/denoise)
  // --------------------------------------------------------------------------
  public async autoColorVideo(
    videoInput: string | Blob | File,
    options?: VideoAIOptions
  ): Promise<VideoAIResult> {
    return this.executeVideoPipeline("video-autocolor", videoInput, {
      ...options,
      processingMode: "autocolor",
    });
  }

  // --------------------------------------------------------------------------
  // 4. VIDEO BACKGROUND REMOVAL
  // --------------------------------------------------------------------------
  public async removeVideoBackground(
    videoInput: string | Blob | File,
    options?: VideoAIOptions
  ): Promise<VideoAIResult> {
    return this.executeVideoPipeline("remove-video-background", videoInput, {
      ...options,
      backgroundColor: options?.backgroundColor || "transparent",
      outputFormat: options?.outputFormat || (options?.backgroundColor && options.backgroundColor !== "transparent" ? "mp4" : "webm"),
    });
  }

  // --------------------------------------------------------------------------
  // UNIFIED EXECUTION PIPELINE
  // --------------------------------------------------------------------------
  private async executeVideoPipeline(
    taskType: VideoAITaskType,
    videoInput: string | Blob | File,
    options?: VideoAIOptions
  ): Promise<VideoAIResult> {
    const startTime = Date.now();
    const jobId = options?.jobId || `vieron_vid_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const abortController = new AbortController();
    this.activeJobs.set(jobId, { abortController });

    const abortFromCaller = () => abortController.abort();
    options?.abortSignal?.addEventListener("abort", abortFromCaller, { once: true });
    if (options?.abortSignal?.aborted) abortController.abort();
    const cleanupTasks: (() => void)[] = [];
    let progressHighWater = 0;
    let processingStartedAt = 0;

    const logStage = (stage: string, meta?: Record<string, any>) => {
      console.log(`[VIDEO-AI] [${stage}] jobId: ${jobId} | task: ${taskType}`, meta ? JSON.stringify(meta) : "");
    };

    logStage("INIT", { timestamp: new Date().toISOString() });

    let sourceVideoFps = options?.targetFps || 30;

    const emitProgress = (
      stage: VideoProgressEvent["stage"],
      percentage: number,
      currentFrame: number,
      totalFrames: number,
      message: string
    ) => {
      if (abortController.signal.aborted || options?.isAborted?.() || options?.abortSignal?.aborted) return;

      const elapsedMs = Date.now() - startTime;
      const framesDone = Math.max(1, currentFrame);
      const processingMs = processingStartedAt ? Date.now() - processingStartedAt : 0;
      const msPerFrame = processingMs / framesDone;
      const remainingFrames = Math.max(0, totalFrames - currentFrame);
      const etaSeconds = Math.round((remainingFrames * msPerFrame) / 1000);
      const processingFps = processingMs > 0 && currentFrame > 0 ? Number((currentFrame / (processingMs / 1000)).toFixed(1)) : 0;
      progressHighWater = Math.max(progressHighWater, Math.min(100, Math.max(0, Math.round(percentage))));

      options?.onProgress?.({
        jobId,
        taskType,
        stage,
        percentage: progressHighWater,
        currentFrame,
        totalFrames,
        sourceFps: sourceVideoFps,
        processingFps,
        fps: sourceVideoFps,
        elapsedMs,
        etaSeconds,
        message,
      });
    };

    try {
      logStage("INPUT", { inputType: typeof videoInput === "string" ? "url/base64" : "blob/file" });
      emitProgress("PREPARING", 3, 0, 100, "جاري فحص خصائص الفيديو وتهيئة المعالج...");

      // 1. Detect Capabilities
      const profile = await this.capabilityDetector.detect();
      logStage("CAPABILITIES", {
        hasWebCodecs: profile.hasWebCodecs,
        hasWASM: profile.hasWASM,
        deviceMemoryGB: profile.deviceMemoryGB,
        recommendedEncoder: profile.recommendedEncoder,
      });

      // 1.1 Container format gate:
      // - MP4/MOV (ISO BMFF): WebCodecs decode with bounded timeouts + preflight
      // - WebM/MKV/unknown: local FFmpeg WASM normalization to H.264 MP4
      // - MP4 whose decoder preflight fails: local FFmpeg normalization retried once
      const containerKind = await detectVideoContainer(videoInput);
      logStage("CONTAINER_DETECTED", { containerKind });
      let effectiveInput: string | Blob | File = videoInput;
      let decodedAttempt: {
        decoder: WebCodecsVideoDecoder;
        meta: DecodedVideoMeta;
        firstFrame: DecodedFrameItem;
      } | null = null;

      const attemptHardwareDecoder = async (
        input: string | Blob | File
      ): Promise<{
        decoder: WebCodecsVideoDecoder;
        meta: DecodedVideoMeta;
        firstFrame: DecodedFrameItem;
      } | null> => {
        if (!profile.hasVideoDecoder || !WebCodecsVideoDecoder.isSupported()) return null;
        const decoder = new WebCodecsVideoDecoder();
        try {
          const decMeta = await decoder.prepare(input, { timeoutMs: FRAME_DECODE_TIMEOUT_MS });
          const first = await decoder.getNextFrame(FRAME_DECODE_TIMEOUT_MS);
          if (!first) {
            decoder.close();
            return null;
          }
          return { decoder, meta: decMeta, firstFrame: first };
        } catch (decErr) {
          try {
            decoder.close();
          } catch {}
          console.warn("[VideoProcessingEngine] WebCodecs decoder preflight failed:", decErr);
          return null;
        }
      };

      const normalizeWithLocalFfmpeg = async (reason: string): Promise<Blob> => {
        logStage("LOCAL_FFMPEG_NORMALIZE", { containerKind, reason });
        emitProgress("PREPARING", 4, 0, 100, "جاري تجهيز صيغة الفيديو...");
        return transcodeToMp4Blob(videoInput, {
          timeoutMs: 180_000,
          signal: abortController.signal,
          onProgress: (message) => {
            emitProgress("PREPARING", 5, 0, 100, message);
          },
        });
      };

      if (!isWebCodecsDecodeContainer(containerKind)) {
        // WebM / MKV / unknown containers must be normalized locally (no CDN, no cloud).
        effectiveInput = await normalizeWithLocalFfmpeg("non-mp4-container");
        decodedAttempt = await attemptHardwareDecoder(effectiveInput);
      } else {
        decodedAttempt = await attemptHardwareDecoder(effectiveInput);
        if (!decodedAttempt) {
          // MP4/MOV: retry once after local FFmpeg transcode to H.264 MP4.
          try {
            const normalized = await normalizeWithLocalFfmpeg("decoder-preflight-failed");
            effectiveInput = normalized;
            decodedAttempt = await attemptHardwareDecoder(normalized);
          } catch (transcodeErr) {
            if (abortController.signal.aborted || options?.abortSignal?.aborted) {
              throw transcodeErr;
            }
            console.warn(
              "[VideoProcessingEngine] Local FFmpeg normalization failed; falling back to last-resort sequential extractor:",
              transcodeErr
            );
          }
          if (!decodedAttempt) {
            console.warn(
              "[VideoProcessingEngine] Hardware decoder unavailable after normalization; using last-resort sequential frame extractor."
            );
          }
        }
      }

      let webCodecsDecoder: WebCodecsVideoDecoder | null = decodedAttempt?.decoder ?? null;
      let preflightFrame: DecodedFrameItem | null = decodedAttempt?.firstFrame ?? null;
      const decoderMeta: DecodedVideoMeta | null = decodedAttempt?.meta ?? null;
      if (webCodecsDecoder) {
        cleanupTasks.push(() => {
          try {
            webCodecsDecoder?.close();
          } catch {}
        });
      }
      if (preflightFrame) {
        const frameToRelease = preflightFrame;
        cleanupTasks.push(() => {
          try {
            frameToRelease.frame.close();
          } catch {}
        });
      }

      // 2. Prepare video and metadata (from normalized input when transcoded)
      const targetFps = options?.targetFps || 30;
      const { video, meta, cleanup: cleanupSourceVideo } = await this.frameExtractor.prepareVideo(
        effectiveInput,
        targetFps
      );
      cleanupTasks.push(cleanupSourceVideo);

      let width = meta.width;
      let height = meta.height;
      let totalFrames = meta.totalFrames;
      let durationSeconds = meta.durationSeconds;
      let fps = meta.fps;
      sourceVideoFps = fps;

      // 2.1 Apply exact hardware demuxer metadata if available
      if (decoderMeta) {
        if (decoderMeta.width > 0 && decoderMeta.height > 0) {
          width = decoderMeta.width;
          height = decoderMeta.height;
        }
        if (decoderMeta.fps > 0) {
          fps = decoderMeta.fps;
          sourceVideoFps = fps;
        }
        if (decoderMeta.durationSeconds > 0) {
          durationSeconds = decoderMeta.durationSeconds;
        }
        if (decoderMeta.totalFrames > 0) {
          totalFrames = decoderMeta.totalFrames;
        }
        logStage("WEBCODECS_DECODER_READY", {
          width,
          height,
          fps,
          totalFrames,
          durationSeconds,
          hardwareAccelerated: true,
        });
      }

      logStage("DECODER_READY", { width, height, durationSeconds, fps, totalFrames, hasAudio: meta.hasAudio, useWebCodecs: !!webCodecsDecoder, containerKind });

      const originalWidth = width;
      const originalHeight = height;
      const unchangedResult = (): VideoAIResult => ({
        outputUrl: typeof videoInput === "string" ? videoInput : this.memoryManager.createTrackedObjectUrl(videoInput),
        blob: typeof videoInput === "string" ? undefined : videoInput,
        mimeType: typeof videoInput === "string" ? "" : videoInput.type,
        width: originalWidth,
        height: originalHeight,
        outputWidth: originalWidth,
        outputHeight: originalHeight,
        originalWidth,
        originalHeight,
        originalFps: fps,
        downscaled: false,
        durationSeconds,
        fps,
        frameCount: totalFrames,
        sizeMB: typeof videoInput === "string" ? 0 : videoInput.size / (1024 * 1024),
        executionTimeMs: Date.now() - startTime,
        taskType,
        appliedEngine: "bypass-unchanged",
        verified: true,
        unchanged: true,
      });
      const dims = processingDimensions(width, height, profile, options);
      width = dims.width;
      height = dims.height;
      const outputWidth = dims.outputWidth;
      const outputHeight = dims.outputHeight;
      const downscaled = dims.downscaled;

      // 3. Setup Processing Canvas & Buffers
      const processCanvas = this.memoryManager.createCanvas(width, height);
      cleanupTasks.push(() => this.memoryManager.disposeCanvas(processCanvas));
      const ctx = processCanvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;

      if (!ctx) {
        if (webCodecsDecoder) {
          try { webCodecsDecoder.close(); } catch {}
        }
        cleanupSourceVideo();
        throw new Error("فشل إنشاء سياق المعالجة ثنائي الأبعاد (Canvas 2D Context).");
      }

      // Pre-warm the neural model and calibrate the subject-mask orientation.
      // Calibration is best-effort on purpose: many clips open on a title card,
      // a wide shot or a fade, so "no subject on frame 0" must not fail the job.
      // We re-calibrate on later frames and only fail if the whole clip has none.
      let orientationPolicy: MaskOrientationPolicy | null = null;
      if (taskType === "remove-video-background") {
        logStage("MODEL_LOADING", { model: "mediapipe-selfie-segmenter" });
        emitProgress("LOADING", 8, 0, totalFrames, "جاري تحميل محرك الذكاء الاصطناعي للفصل...");
        await this.segmentationEngine.getSegmenter();
        logStage("MODEL_READY");

        emitProgress("PROCESSING", 9, 0, totalFrames, "جاري فحص قناع الشخص وتأكيد اتجاه العزل...");

        const calibrateAt = async (timeSec: number): Promise<MaskOrientationPolicy | null> => {
          try {
            await this.frameExtractor.seekToTimestamp(video, timeSec);
            ctx.clearRect(0, 0, width, height);
            ctx.drawImage(video, 0, 0, width, height);
            const policy = await this.segmentationEngine.calibrateOrientation(processCanvas);
            return policy.stats.isValid && policy.stats.foregroundPercentage >= 0.5 ? policy : null;
          } catch (err) {
            console.warn("[VideoProcessingEngine] Mask calibration probe failed:", err);
            return null;
          }
        };

        orientationPolicy = await calibrateAt(0);
        if (!orientationPolicy) {
          for (const ratio of [0.25, 0.5, 0.75]) {
            const probeTime = Math.max(0, Math.min(durationSeconds - 0.05, durationSeconds * ratio));
            if (probeTime <= 0) continue;
            orientationPolicy = await calibrateAt(probeTime);
            if (orientationPolicy) break;
          }
          if (!webCodecsDecoder) {
            await this.frameExtractor.seekToTimestamp(video, 0);
          }
        }

        logStage("MASK_CALIBRATED", {
          personMaskIndex: orientationPolicy?.personMaskIndex,
          useCategoryMask: orientationPolicy?.useCategoryMask,
          invertConfidence: orientationPolicy?.invertConfidence,
          foregroundPct: orientationPolicy?.stats.foregroundPercentage,
          centerFgRatio: orientationPolicy?.stats.centerForegroundRatio,
          edgeFgRatio: orientationPolicy?.stats.edgeForegroundRatio,
          isValid: orientationPolicy?.stats.isValid ?? false,
          deferred: orientationPolicy === null,
        });
      }

      // 4. Initialize Streaming Encoder
      const outputFormat = options?.outputFormat || (taskType === "remove-video-background" && (!options?.backgroundColor || options.backgroundColor === "transparent") ? "webm" : "mp4");
      
      const encoderSession = await this.encoderEngine.createEncoderSession({
        width,
        height,
        fps,
        format: outputFormat,
        audioBuffer: meta.audioBuffer,
        profile,
        options,
      });
      cleanupTasks.push(() => encoderSession.cancel());

      logStage("ENCODER_READY", { format: outputFormat, width, height, fps });
      emitProgress("PROCESSING", 10, 0, totalFrames, "بدء معالجة الإطارات بدقة الذكاء الاصطناعي...");

      // Buffers for temporal stabilization
      let prevLuminanceBuffer: Float32Array | null = null;
      let prevAlphaBuffer: Float32Array | null = null;
      const inputSampleFrames: VideoSampleFrame[] = [];

      // Sample frames at 0%, 25%, 50%, 75%, 100%
      const sampleIndices = new Set([
        0,
        Math.floor(totalFrames * 0.25),
        Math.floor(totalFrames * 0.5),
        Math.floor(totalFrames * 0.75),
        Math.max(0, totalFrames - 1),
      ]);

      let maxMeanDiff = 0;
      let maxChangedPct = 0;
      let minAlphaMean = 255;
      let maxTransparentPct = 0;
      let totalForegroundPixelsAllFrames = 0;
      let maxForegroundPct = 0;
      const earlyForegroundCheckFrame = Math.min(totalFrames, Math.max(15, Math.ceil(fps)));
      let silentEmptyMaskWarned = false;

      // 5. High-Performance Frame Processing Loop
      const processingMode: VideoProcessingMode =
        taskType === "video-denoise" ? "denoise" : taskType === "video-autocolor" ? "autocolor" : "enhance";
      const taskStageLabel =
        taskType === "remove-video-background"
          ? "عزل الخلفية"
          : taskType === "video-denoise"
          ? "تنقية الفيديو زمنياً"
          : taskType === "video-autocolor"
          ? "موازنة ألوان الفيديو"
          : "تحسين وضوح الفيديو";
      let pendingAddFrame: Promise<void> | null = null;
      let nextFramePromise: ReturnType<WebCodecsVideoDecoder["getNextFrame"]> | null = null;
      let cachedMaskInfo: Awaited<ReturnType<typeof this.segmentationEngine.segmentImageSource>> | null = null;
      const earlyEnhanceCheckFrame = Math.max(40, Math.ceil(totalFrames * 0.1));

      try {
        logStage("PROCESSING", { totalFrames, engine: webCodecsDecoder ? "WebCodecs Hardware" : "Sequential Extractor" });
        let lastFrameTimestamp = Date.now();
        let movingAvgFps = fps;
        processingStartedAt = Date.now();

        for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
          // Abort / Cancellation check
          if (abortController.signal.aborted || options?.isAborted?.() || options?.abortSignal?.aborted) {
            encoderSession.cancel();
            throw new Error("تم إلغاء عملية المعالجة بواسطة المستخدم.");
          }

          // Encoder health check
          if (encoderSession.state === "ERROR" || encoderSession.state === "CANCELLED" || encoderSession.state === "CLOSED") {
            const encErr = encoderSession.getError() || new Error(`مشفر الفيديو في حالة غير صالحة: ${encoderSession.state}`);
            throw encErr;
          }

          let sourceImage: CanvasImageSource;
          let timestampMicros: number;
          let activeVideoFrame: VideoFrame | null = null;

          if (webCodecsDecoder) {
            let frameItem: DecodedFrameItem | null = null;
            try {
              if (frameIdx === 0 && preflightFrame) {
                frameItem = preflightFrame;
                preflightFrame = null;
              } else if (nextFramePromise) {
                frameItem = await nextFramePromise;
              } else {
                frameItem = await webCodecsDecoder.getNextFrame(FRAME_DECODE_TIMEOUT_MS);
              }
            } catch (frameErr) {
              if (frameErr instanceof VideoDecoderTimeoutError) {
                throw new Error(
                  `تجاوز فك ترميز إطار الفيديو المهلة المحددة (${FRAME_DECODE_TIMEOUT_MS / 1000} ثوانٍ). أعد المحاولة أو استخدم مقطعاً أقصر.`
                );
              }
              throw frameErr;
            }
            if (!frameItem) {
              // Decoder reached end of stream cleanly
              break;
            }
            activeVideoFrame = frameItem.frame;
            sourceImage = frameItem.frame;
            timestampMicros = frameItem.timestampMicros;

            // Prefetch next frame while processing current frame (max 2 open frames)
            if (frameIdx + 1 < totalFrames) {
              const prefetched = webCodecsDecoder.getNextFrame(FRAME_DECODE_TIMEOUT_MS);
              // Mark as handled early to avoid unhandled-rejection noise; we still await it.
              prefetched.catch(() => {});
              nextFramePromise = prefetched;
            } else {
              nextFramePromise = null;
            }
          } else {
            const timestampSeconds = (frameIdx / fps);
            timestampMicros = Math.round(timestampSeconds * 1_000_000);
            await this.frameExtractor.seekToTimestamp(video, timestampSeconds);
            sourceImage = video;
          }

          try {
          // Draw current frame into processing canvas
          ctx.clearRect(0, 0, width, height);
          ctx.drawImage(sourceImage, 0, 0, width, height);

          // Fetch ImageData
          const imageData = ctx.getImageData(0, 0, width, height);

          // Sample frames (0%, 25%, 50%, 75%, 100%) for authentic verification
          const isSampleFrame = sampleIndices.has(frameIdx);
          const origDataCopy = isSampleFrame ? new Uint8ClampedArray(imageData.data) : null;
          if (isSampleFrame && inputSampleFrames.length < 5) {
            inputSampleFrames.push({
              timestampSeconds: timestampMicros / 1_000_000,
              data: new Uint8ClampedArray(imageData.data),
              width,
              height,
            });
          }

          // Apply task-specific processing via Dedicated Worker / Accelerated Model pipeline
          if (taskType === "enhance-video" || taskType === "video-denoise" || taskType === "video-autocolor") {
            let enhancedPixels: Uint8ClampedArray;
            try {
              const res = await this.workerManager.processEnhanceFrame(
                width,
                height,
                imageData,
                options,
                prevLuminanceBuffer,
                origDataCopy,
                processingMode
              );
              prevLuminanceBuffer = res.currentLuminance;
              enhancedPixels = res.data;

              if (isSampleFrame && res.metrics) {
                if (res.metrics.meanPixelDifference > maxMeanDiff) maxMeanDiff = res.metrics.meanPixelDifference;
                if (res.metrics.changedPixelPercentage > maxChangedPct) maxChangedPct = res.metrics.changedPixelPercentage;
                console.log(
                  `[VideoProcessingEngine] Frame ${frameIdx + 1}/${totalFrames} [${processingMode}]: meanDiff=${res.metrics.meanPixelDifference.toFixed(2)}, changed%=${res.metrics.changedPixelPercentage.toFixed(1)}%, lum=[${res.metrics.luminanceOriginal.toFixed(1)}->${res.metrics.luminanceProcessed.toFixed(1)}], contrast=[${res.metrics.contrastOriginal.toFixed(1)}->${res.metrics.contrastProcessed.toFixed(1)}]`
                );
              }
            } catch (enhErr) {
              console.warn("[VideoProcessingEngine] Enhance worker warning, falling back to local engine:", enhErr);
              const validImageData =
                imageData.data.byteLength > 0 ? imageData : ctx.getImageData(0, 0, width, height);
              const validPrevLum =
                prevLuminanceBuffer && prevLuminanceBuffer.byteLength > 0 ? prevLuminanceBuffer : null;
              const fallbackRes = this.enhancementEngine.processFrame(
                validImageData,
                options,
                validPrevLum,
                processingMode
              );
              prevLuminanceBuffer = fallbackRes.currentLuminance;
              enhancedPixels = validImageData.data;
            }

            // Early check: if at threshold frames and no difference found, return unchanged early
            if (
              taskType === "enhance-video" &&
              frameIdx + 1 === earlyEnhanceCheckFrame &&
              maxMeanDiff < 0.15 &&
              maxChangedPct < 0.35
            ) {
              logStage("UNCHANGED_BYPASS", { earlyFrame: frameIdx + 1, maxMeanDiff, maxChangedPct });
              emitProgress("COMPLETED", 100, frameIdx + 1, totalFrames, "الفيديو جيد أصلاً ولا يحتاج تحسيناً");

              if (pendingAddFrame) {
                try { await pendingAddFrame; } catch {}
                pendingAddFrame = null;
              }
              if (nextFramePromise) {
                try {
                  const prefetched = await nextFramePromise;
                  prefetched?.frame?.close();
                } catch {}
                nextFramePromise = null;
              }
              encoderSession.cancel();
              if (webCodecsDecoder) {
                try { (webCodecsDecoder as WebCodecsVideoDecoder).close(); } catch {}
                webCodecsDecoder = null;
              }
              cleanupSourceVideo();
              this.memoryManager.disposeCanvas(processCanvas);

              return unchangedResult();
            }

            const outImageData =
              imageData.data.byteLength > 0 && enhancedPixels.buffer === imageData.data.buffer
                ? imageData
                : new ImageData(
                    new Uint8ClampedArray(enhancedPixels.buffer as ArrayBuffer, enhancedPixels.byteOffset, enhancedPixels.length),
                    width,
                    height
                  );
            ctx.clearRect(0, 0, width, height);
            ctx.putImageData(outImageData, 0, 0);
          } else if (taskType === "remove-video-background") {
            let outputPixels: Uint8ClampedArray;
            let maskInfo: Awaited<ReturnType<typeof this.segmentationEngine.segmentImageSource>> | null = null;
            try {
              // Re-calibrate lazily while no subject-orientation is known yet.
              if (!orientationPolicy && frameIdx % 3 === 0) {
                try {
                  const candidate = await this.segmentationEngine.calibrateOrientation(processCanvas);
                  if (candidate.stats.isValid && candidate.stats.foregroundPercentage >= 0.5) {
                    orientationPolicy = candidate;
                    logStage("MASK_CALIBRATED_LATE", {
                      frame: frameIdx,
                      foregroundPct: candidate.stats.foregroundPercentage,
                    });
                  }
                } catch {}
              }
              // 1. High-speed 256x256 segmentation (reuse previous mask if fps > 45 on odd frames)
              const reuseMask = fps > 45 && frameIdx % 2 !== 0 && cachedMaskInfo !== null;
              if (reuseMask) {
                maskInfo = cachedMaskInfo;
              } else {
                maskInfo = await this.segmentationEngine.segmentImageSource(
                  sourceImage,
                  orientationPolicy || undefined,
                  frameIdx
                );
                cachedMaskInfo = maskInfo;
              }

              if (!maskInfo) throw new Error("Video segmentation did not produce a mask");
              totalForegroundPixelsAllFrames += maskInfo.stats.foregroundPixelCount;
              if (maskInfo.stats.foregroundPercentage > maxForegroundPct) {
                maxForegroundPct = maskInfo.stats.foregroundPercentage;
              }

              // 2. Offload alpha composition and bilinear edge feathering to Web Worker
              const compRes = await this.workerManager.processSegmentationComposition(
                width,
                height,
                imageData,
                maskInfo.maskData,
                maskInfo.maskWidth,
                maskInfo.maskHeight,
                { ...options, frameIndex: frameIdx },
                prevAlphaBuffer,
                origDataCopy
              );
              prevAlphaBuffer = compRes.currentAlpha;
              outputPixels = compRes.data;

              if (isSampleFrame && compRes.stats) {
                const s = compRes.stats;
                if (s.alphaMean < minAlphaMean) minAlphaMean = s.alphaMean;
                if (s.transparentPercentage > maxTransparentPct) maxTransparentPct = s.transparentPercentage;
                console.log(
                  `[VideoProcessingEngine] Frame ${frameIdx + 1}/${totalFrames} [Segmentation]: alphaMean=${s.alphaMean.toFixed(1)}, transparent=${s.transparentPercentage.toFixed(1)}%, foreground=${s.foregroundPercentage.toFixed(1)}%`
                );
              }
            } catch (segErr) {
              console.warn("[VideoProcessingEngine] Segmenter execution warning, falling back to engine:", segErr);
              const validImageData =
                imageData.data.byteLength > 0 ? imageData : ctx.getImageData(0, 0, width, height);
              const validPrevAlpha =
                prevAlphaBuffer && prevAlphaBuffer.byteLength > 0 ? prevAlphaBuffer : null;

              if (maskInfo) {
                const activeMaskInfo =
                  maskInfo.maskData.byteLength > 0
                    ? maskInfo
                    : await this.segmentationEngine.segmentImageSource(
                        sourceImage,
                        orientationPolicy || undefined,
                        frameIdx
                      );
                const compFallback = await this.workerManager.processSegmentationComposition(
                  width,
                  height,
                  validImageData,
                  activeMaskInfo.maskData,
                  activeMaskInfo.maskWidth,
                  activeMaskInfo.maskHeight,
                  { ...options, frameIndex: frameIdx },
                  validPrevAlpha,
                  origDataCopy && origDataCopy.byteLength > 0 ? origDataCopy : null
                );
                prevAlphaBuffer = compFallback.currentAlpha;
                outputPixels = compFallback.data;
                if (isSampleFrame && compFallback.stats) {
                  if (compFallback.stats.alphaMean < minAlphaMean) minAlphaMean = compFallback.stats.alphaMean;
                  if (compFallback.stats.transparentPercentage > maxTransparentPct) {
                    maxTransparentPct = compFallback.stats.transparentPercentage;
                  }
                }
              } else {
                const res = await this.segmentationEngine.processFrame(
                  processCanvas,
                  validImageData,
                  { ...options, frameIndex: frameIdx } as typeof options & { frameIndex: number },
                  validPrevAlpha
                );
                prevAlphaBuffer = res.currentAlphaBuffer;
                outputPixels = validImageData.data;
                if (res.stats) {
                  totalForegroundPixelsAllFrames += res.stats.foregroundPixelCount;
                  if (res.stats.foregroundPercentage > maxForegroundPct) {
                    maxForegroundPct = res.stats.foregroundPercentage;
                  }
                  if (isSampleFrame) {
                    const estAlphaMean = res.stats.mean * 255;
                    if (estAlphaMean < minAlphaMean) minAlphaMean = estAlphaMean;
                    if (res.stats.transparentPercentage > maxTransparentPct) {
                      maxTransparentPct = res.stats.transparentPercentage;
                    }
                  }
                }
              }
            }

            if (
              !silentEmptyMaskWarned &&
              frameIdx + 1 >= earlyForegroundCheckFrame &&
              (totalForegroundPixelsAllFrames === 0 || maxForegroundPct < 0.5)
            ) {
              silentEmptyMaskWarned = true;
              console.warn(
                "[VideoProcessingEngine] No subject mask detected in the first frames; continuing to scan the full clip."
              );
            }

            const outImageData =
              imageData.data.byteLength > 0 && outputPixels.buffer === imageData.data.buffer
                ? imageData
                : new ImageData(
                    new Uint8ClampedArray(outputPixels.buffer as ArrayBuffer, outputPixels.byteOffset, outputPixels.length),
                    width,
                    height
                  );
            // Clear canvas completely before putting modified image data so no original frame remnants exist underneath
            ctx.clearRect(0, 0, width, height);
            ctx.putImageData(outImageData, 0, 0);
          }

          // Release active hardware VideoFrame immediately to guarantee zero memory accumulation
          } finally {
            try { activeVideoFrame?.close(); } catch {}
          }

          // Stream encoded frame into muxer with exact presentation timestamp (max 1 pending addFrame)
          if (pendingAddFrame) {
            await pendingAddFrame;
            pendingAddFrame = null;
          }
          pendingAddFrame = encoderSession.addFrame(processCanvas, timestampMicros, frameIdx === 0);

          // Update moving average FPS calculation
          const now = Date.now();
          const frameElapsed = now - lastFrameTimestamp;
          lastFrameTimestamp = now;
          if (frameElapsed > 0) {
            const instantFps = 1000 / frameElapsed;
            movingAvgFps = movingAvgFps * 0.85 + instantFps * 0.15;
          }

          // Update Progress
          const percent = 10 + Math.round(((frameIdx + 1) / totalFrames) * 78);
          if (frameIdx % Math.max(1, Math.floor(fps / 3)) === 0 || frameIdx === totalFrames - 1) {
            emitProgress(
              "PROCESSING",
              percent,
              frameIdx + 1,
              totalFrames,
              `جاري ${taskStageLabel}: الإطار ${frameIdx + 1} من ${totalFrames} (${movingAvgFps.toFixed(1)} FPS)...`
            );
          }
        }

        // Await final pending encoded frame and drain prefetched decoder frame
        if (pendingAddFrame) {
          await pendingAddFrame;
          pendingAddFrame = null;
        }
        if (nextFramePromise) {
          try {
            const prefetched = await nextFramePromise;
            prefetched?.frame?.close();
          } catch {}
          nextFramePromise = null;
        }

        // VALIDATION CHECK BEFORE COMPLETION:
        if (taskType === "remove-video-background") {
          const isTransparent = !options?.backgroundColor || options.backgroundColor === "transparent";
          if (totalForegroundPixelsAllFrames === 0 || maxForegroundPct < 0.5) {
            throw new Error(
              "لم يتم العثور على شخص في الفيديو. أداة تفريغ الخلفية تعمل على الأشخاص فقط؛ تأكد أن الشخص ظاهر بوضوح في المقطع."
            );
          }
          if (isTransparent && minAlphaMean >= 253 && maxTransparentPct < 1.0) {
            throw new Error("PROCESSING_FAILED: فحص إزالة الخلفية فشل - لم يتم رصد أي تفريغ لقناة الشفافية (Alpha ظلت 255 في جميع الإطارات المختبرة).");
          }
        } else if (taskType === "enhance-video") {
          if (maxMeanDiff < 0.15 && maxChangedPct < 0.35) {
            logStage("UNCHANGED_BYPASS", { maxMeanDiff, maxChangedPct });
            emitProgress("COMPLETED", 100, totalFrames, totalFrames, "الفيديو جيد أصلاً ولا يحتاج تحسيناً");
            encoderSession.cancel();
            if (webCodecsDecoder) {
              try { (webCodecsDecoder as WebCodecsVideoDecoder).close(); } catch {}
              webCodecsDecoder = null;
            }
            cleanupSourceVideo();
            this.memoryManager.disposeCanvas(processCanvas);

            return unchangedResult();
          }
        }

        // 6. Finalize Encoding
        logStage("FINALIZING");
        emitProgress("ENCODING", 90, totalFrames, totalFrames, "جاري إتمام ترميز وضغط الفيديو النهائي...");
        const outputBlob = await encoderSession.finish();
        if (abortController.signal.aborted) throw new Error("تم إلغاء معالجة الفيديو.");

        // Clean source resources
        if (webCodecsDecoder) {
          try { webCodecsDecoder.close(); } catch {}
          webCodecsDecoder = null;
        }
        cleanupSourceVideo();
        this.memoryManager.disposeCanvas(processCanvas);

        // 7. Verify Output
        logStage("VERIFYING", { sizeBytes: outputBlob.size, sampleFramesCount: inputSampleFrames.length });
        emitProgress("VERIFYING", 95, totalFrames, totalFrames, "جاري التحقق من سلامة الفيديو المُنتج ومطابقة الإطارات...");
        const verification = await this.verifier.verify(outputBlob, {
          expectedDuration: durationSeconds,
          expectedWidth: width,
          expectedHeight: height,
          taskType: taskType as any,
          expectedAlpha: taskType === "remove-video-background" && options?.backgroundColor === "transparent",
          inputSampleFrames,
        });

        if (!verification.valid) {
          throw new Error(verification.error || "فشل التحقق من صحة ملف الفيديو النهائي.");
        }

        const outputUrl = this.memoryManager.createTrackedObjectUrl(outputBlob);
        const executionTimeMs = Date.now() - startTime;
        const sizeMB = Number((outputBlob.size / (1024 * 1024)).toFixed(2));

        const hasAlpha = taskType === "remove-video-background" && (!options?.backgroundColor || options.backgroundColor === "transparent");
        const baseEngine = profile.hasWebCodecs
          ? "WebCodecs Hardware AI Pipeline"
          : "Optimized Media Muxer AI Pipeline";
        const appliedEngine =
          taskType === "video-denoise"
            ? `${baseEngine} (Temporal Bilateral Denoise)`
            : taskType === "video-autocolor"
            ? `${baseEngine} (Auto Levels & White Balance)`
            : taskType === "remove-video-background"
            ? `${baseEngine} (MediaPipe Neural Cutout)`
            : `${baseEngine} (Adaptive CLAHE Enhance)`;

        logStage("COMPLETED", { outputUrl, sizeMB, executionTimeMs, hasAlpha, appliedEngine });
        emitProgress("COMPLETED", 100, totalFrames, totalFrames, "اكتملت معالجة الفيديو بنجاح!");

        return {
          outputUrl,
          blob: outputBlob,
          mimeType: outputBlob.type || `video/${outputFormat}`,
          width,
          height,
          outputWidth,
          outputHeight,
          originalWidth,
          originalHeight,
          originalFps: fps,
          downscaled,
          durationSeconds,
          fps,
          frameCount: totalFrames,
          sizeMB,
          executionTimeMs,
          taskType,
          appliedEngine,
          verified: true,
          hasAlpha,
        };
      } catch (loopErr) {
        if (pendingAddFrame) {
          try { await pendingAddFrame; } catch {}
          pendingAddFrame = null;
        }
        if (nextFramePromise) {
          try {
            const prefetched = await nextFramePromise;
            prefetched?.frame?.close();
          } catch {}
          nextFramePromise = null;
        }
        if (webCodecsDecoder) {
          try { (webCodecsDecoder as WebCodecsVideoDecoder).close(); } catch {}
          webCodecsDecoder = null;
        }
        encoderSession.cancel();
        cleanupSourceVideo();
        this.memoryManager.disposeCanvas(processCanvas);
        throw loopErr;
      }
    } catch (err: any) {
      logStage("FAILED", { error: err?.message || String(err) });
      emitProgress("FAILED", 0, 0, 0, `خطأ في المعالجة: ${err?.message || String(err)}`);
      throw err;
    } finally {
      options?.abortSignal?.removeEventListener("abort", abortFromCaller);
      for (const cleanup of cleanupTasks.reverse()) { try { cleanup(); } catch {} }
      this.activeJobs.delete(jobId);
    }
  }
}
