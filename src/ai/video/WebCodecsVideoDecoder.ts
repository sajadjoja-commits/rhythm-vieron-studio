/**
 * WebCodecs Hardware Video Decoder with demand-driven MP4 demuxing.
 *
 * Reads sample metadata from MP4Box and slices encoded sample bytes directly
 * from the original file buffer, then feeds WebCodecs VideoDecoder with bounded
 * queue depth. Avoids MP4Box's streaming extraction path (which can drop samples
 * when buffers are cleaned) and avoids lost-wakeup backpressure deadlocks.
 */

export interface DecodedVideoMeta {
  width: number;
  height: number;
  durationSeconds: number;
  fps: number;
  totalFrames: number;
  codec: string;
}

export interface DecodedFrameItem {
  frame: VideoFrame;
  timestampMicros: number;
  frameIndex: number;
  isKeyFrame: boolean;
}

export class VideoDecoderTimeoutError extends Error {
  public readonly code = "VIDEO_DECODER_TIMEOUT";
  constructor(message: string) {
    super(message);
    this.name = "VideoDecoderTimeoutError";
  }
}

interface SampleMeta {
  offset: number;
  size: number;
  timestampMicros: number;
  durationMicros: number;
  isSync: boolean;
}

interface FrameWaiter {
  resolve: (item: DecodedFrameItem | null) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
  signal?: AbortSignal;
  onAbort?: () => void;
}

function cleanupWaiter(waiter: FrameWaiter): void {
  if (waiter.timer !== null) {
    clearTimeout(waiter.timer);
    waiter.timer = null;
  }
  if (waiter.signal && waiter.onAbort) {
    try {
      waiter.signal.removeEventListener("abort", waiter.onAbort);
    } catch {}
  }
}

export interface PrepareDecoderOptions {
  timeoutMs?: number;
  fallbackFps?: number;
}

export class WebCodecsVideoDecoder {
  private decoder: VideoDecoder | null = null;
  private sourceBuffer: ArrayBuffer | null = null;
  private samples: SampleMeta[] = [];
  private nextSampleIndex = 0;
  private frameQueue: DecodedFrameItem[] = [];
  private waiters: FrameWaiter[] = [];
  private flushRequested = false;
  private isEnded = false;
  private decodeError: Error | null = null;
  private isClosed = false;
  private outputIndex = 0;
  private configuredMaxQueue = 4;
  private meta: DecodedVideoMeta | null = null;

  /**
   * Checks whether WebCodecs VideoDecoder is natively supported in the current runtime environment
   */
  public static isSupported(): boolean {
    return (
      typeof window !== "undefined" &&
      typeof VideoDecoder === "function" &&
      typeof EncodedVideoChunk === "function"
    );
  }

  /**
   * Parses an MP4/MOV container and configures a hardware VideoDecoder.
   * Throws VideoDecoderTimeoutError if preparation exceeds timeoutMs.
   */
  public async prepare(
    videoInput: string | Blob | File | ArrayBuffer,
    options: PrepareDecoderOptions = {}
  ): Promise<DecodedVideoMeta> {
    if (!WebCodecsVideoDecoder.isSupported()) {
      throw new Error("[WebCodecsVideoDecoder] WebCodecs VideoDecoder is not supported in this browser.");
    }
    const timeoutMs = options.timeoutMs ?? 8000;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(
          new VideoDecoderTimeoutError(
            `[WebCodecsVideoDecoder] Preparation timed out after ${timeoutMs}ms.`
          )
        );
      }, timeoutMs);
    });

    try {
      return await Promise.race([
        this.prepareInternal(videoInput, options.fallbackFps ?? 30),
        timeoutPromise,
      ]);
    } catch (err) {
      this.close();
      throw err;
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  private async prepareInternal(
    videoInput: string | Blob | File | ArrayBuffer,
    fallbackFps: number
  ): Promise<DecodedVideoMeta> {
    let arrayBuffer: ArrayBuffer;
    if (videoInput instanceof ArrayBuffer) {
      arrayBuffer = videoInput;
    } else if (typeof videoInput === "string") {
      const resp = await fetch(videoInput);
      if (!resp.ok) {
        throw new Error(`[WebCodecsVideoDecoder] Failed to load video (${resp.status}).`);
      }
      arrayBuffer = await resp.arrayBuffer();
    } else {
      arrayBuffer = await (videoInput as Blob).arrayBuffer();
    }

    if (!arrayBuffer || arrayBuffer.byteLength < 16) {
      throw new Error("[WebCodecsVideoDecoder] Video data is empty.");
    }

    const MP4BoxModule = await import("mp4box");
    const mp4box =
      (MP4BoxModule as any)?.createFile
        ? (MP4BoxModule as any)
        : (MP4BoxModule as any)?.default || MP4BoxModule;
    const mp4File = mp4box.createFile();
    let trackId = -1;
    let rawTrack: any = null;
    let infoTrack: any = null;

    try {
      const ready = new Promise<any>((resolve, reject) => {
        mp4File.onError = (err: any) => {
          reject(new Error(`[WebCodecsVideoDecoder] MP4 demuxing error: ${err}`));
        };
        mp4File.onReady = (info: any) => {
          if (!info || !info.videoTracks || info.videoTracks.length === 0) {
            reject(new Error("[WebCodecsVideoDecoder] No video tracks found in container."));
            return;
          }
          resolve(info);
        };
      });

      (arrayBuffer as any).fileStart = 0;
      mp4File.appendBuffer(arrayBuffer);
      const info = await ready;
      infoTrack = info.videoTracks[0];
      trackId = infoTrack.id;
      rawTrack = mp4File.getTrackById?.(trackId) || null;

      const rawSamples = mp4File.getTrackSamplesInfo?.(trackId);
      if (!rawSamples || rawSamples.length === 0) {
        throw new Error("[WebCodecsVideoDecoder] No video samples found in container.");
      }

      const timescale =
        rawTrack?.mdia?.mdhd?.timescale || infoTrack.timescale || info.timescale || 1000;
      let minCts = Infinity;
      let maxEnd = -Infinity;
      for (const s of rawSamples) {
        if (typeof s.cts === "number" && s.cts < minCts) minCts = s.cts;
        const end = (s.cts || 0) + (s.duration || 0);
        if (end > maxEnd) maxEnd = end;
      }
      if (!Number.isFinite(minCts)) minCts = 0;
      if (!Number.isFinite(maxEnd)) maxEnd = 0;

      const samples: SampleMeta[] = [];
      for (const s of rawSamples) {
        const size = s.size | 0;
        const offset = s.offset | 0;
        if (size <= 0 || offset < 0 || offset + size > arrayBuffer.byteLength) continue;
        const tsTicks = (s.cts || 0) - minCts;
        const durTicks = s.duration || 0;
        samples.push({
          offset,
          size,
          timestampMicros: Math.max(0, Math.round((1_000_000 * tsTicks) / timescale)),
          durationMicros: Math.max(0, Math.round((1_000_000 * durTicks) / timescale)),
          isSync: Boolean(s.is_sync),
        });
      }
      if (samples.length === 0) {
        throw new Error("[WebCodecsVideoDecoder] Sample offsets are outside the file bounds.");
      }
      // Decode order must be monotonic in decode timestamps where available; keep MP4Box order.
      this.samples = samples;
      this.sourceBuffer = arrayBuffer;

      const width = infoTrack.video?.width || infoTrack.track_width || 1280;
      const height = infoTrack.video?.height || infoTrack.track_height || 720;
      const durationSeconds = Math.max(0.001, (maxEnd - minCts) / timescale);
      const measuredFps = samples.length / durationSeconds;
      const fps =
        Number.isFinite(measuredFps) && measuredFps >= 5 && measuredFps <= 120
          ? Math.max(5, Math.min(120, Math.round(measuredFps)))
          : Math.max(5, Math.min(120, Math.round(fallbackFps || 30)));

      this.meta = {
        width,
        height,
        durationSeconds,
        fps,
        totalFrames: samples.length,
        codec: infoTrack.codec,
      };

      const description = this.extractCodecDescription(rawTrack, mp4box);
      const decoderConfig: VideoDecoderConfig = {
        codec: infoTrack.codec,
        codedWidth: width,
        codedHeight: height,
        hardwareAcceleration: "prefer-hardware",
        ...(description ? { description } : {}),
      };

      const support = await VideoDecoder.isConfigSupported(decoderConfig);
      if (!support || !support.supported) {
        throw new Error(`[WebCodecsVideoDecoder] VideoDecoder does not support codec ${infoTrack.codec}.`);
      }

      this.decoder = new VideoDecoder({
        output: (videoFrame: VideoFrame) => this.handleDecodedFrame(videoFrame),
        error: (e: any) => {
          this.handleDecodeError(e instanceof Error ? e : new Error(String(e)));
        },
      });
      this.decoder.configure(decoderConfig);

      return this.meta;
    } finally {
      // MP4Box metadata is consumed; samples are read straight from sourceBuffer.
      try {
        mp4File.stop?.();
      } catch {}
    }
  }

  private handleDecodedFrame(videoFrame: VideoFrame): void {
    if (this.isClosed || this.decodeError) {
      try {
        videoFrame.close();
      } catch {}
      return;
    }
    const item: DecodedFrameItem = {
      frame: videoFrame,
      timestampMicros: videoFrame.timestamp,
      frameIndex: this.outputIndex++,
      isKeyFrame: false,
    };
    const waiter = this.waiters.shift();
    if (waiter) {
      this.settleWaiter(waiter, item);
      // Keep the decoder pipeline fed while frames are being consumed.
      this.feedDecoder();
    } else {
      this.frameQueue.push(item);
    }
  }

  private handleDecodeError(error: Error): void {
    if (this.decodeError) return;
    this.decodeError = error;
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      cleanupWaiter(waiter);
      waiter.reject(error);
    }
  }

  private settleWaiter(waiter: FrameWaiter, item: DecodedFrameItem | null): void {
    cleanupWaiter(waiter);
    waiter.resolve(item);
  }

  private feedDecoder(): void {
    if (!this.decoder || this.isClosed || this.decodeError) return;
    try {
      while (
        this.decoder.decodeQueueSize < this.configuredMaxQueue &&
        this.nextSampleIndex < this.samples.length
      ) {
        const sample = this.samples[this.nextSampleIndex++];
        if (!this.sourceBuffer) break;
        const data = new Uint8Array(this.sourceBuffer, sample.offset, sample.size);
        const chunk = new EncodedVideoChunk({
          type: sample.isSync ? "key" : "delta",
          timestamp: sample.timestampMicros,
          duration: sample.durationMicros || undefined,
          data,
        });
        this.decoder.decode(chunk);
      }

      if (
        !this.flushRequested &&
        this.nextSampleIndex >= this.samples.length &&
        this.samples.length > 0 &&
        this.decoder.state === "configured"
      ) {
        this.flushRequested = true;
        this.decoder
          .flush()
          .then(() => {
            this.isEnded = true;
            this.drainWaitersWithEnd();
          })
          .catch((err: any) => {
            this.handleDecodeError(err instanceof Error ? err : new Error(String(err)));
          });
      }
    } catch (err: any) {
      this.handleDecodeError(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private drainWaitersWithEnd(): void {
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      const queued = this.frameQueue.shift() || null;
      this.settleWaiter(waiter, queued);
    }
  }

  /**
   * Retrieves the next decoded VideoFrame.
   * Returns null only when the stream has genuinely ended.
   * Throws VideoDecoderTimeoutError if timeoutMs elapses without a frame (never masks a stall as EOS).
   */
  public async getNextFrame(
    timeoutMs?: number,
    signal?: AbortSignal
  ): Promise<DecodedFrameItem | null> {
    if (this.decodeError) {
      throw this.decodeError;
    }
    if (signal?.aborted) {
      const abortErr = new Error("Video decode aborted by user.");
      abortErr.name = "AbortError";
      throw abortErr;
    }
    if (this.isClosed) {
      return null;
    }

    if (this.frameQueue.length > 0) {
      const item = this.frameQueue.shift()!;
      this.feedDecoder();
      return item;
    }

    if (this.isEnded) {
      return null;
    }

    this.feedDecoder();
    if (this.decodeError) throw this.decodeError;
    if (this.frameQueue.length > 0) {
      const item = this.frameQueue.shift()!;
      this.feedDecoder();
      return item;
    }

    if (this.isEnded) {
      return null;
    }

    return new Promise<DecodedFrameItem | null>((resolve, reject) => {
      const waiter: FrameWaiter = { resolve, reject, timer: null, signal };
      if (typeof timeoutMs === "number" && timeoutMs > 0) {
        waiter.timer = setTimeout(() => {
          const idx = this.waiters.indexOf(waiter);
          if (idx >= 0) this.waiters.splice(idx, 1);
          cleanupWaiter(waiter);
          reject(
            new VideoDecoderTimeoutError(
              `[WebCodecsVideoDecoder] Timed out waiting for a decoded frame (${timeoutMs}ms).`
            )
          );
        }, timeoutMs);
      }
      if (signal) {
        waiter.onAbort = () => {
          const idx = this.waiters.indexOf(waiter);
          if (idx >= 0) this.waiters.splice(idx, 1);
          cleanupWaiter(waiter);
          const abortErr = new Error("Video decode aborted by user.");
          abortErr.name = "AbortError";
          reject(abortErr);
        };
        signal.addEventListener("abort", waiter.onAbort, { once: true });
      }
      this.waiters.push(waiter);
      // Frames may have arrived between the queue check and waiter registration.
      if (this.frameQueue.length > 0) {
        const idx = this.waiters.indexOf(waiter);
        if (idx >= 0) this.waiters.splice(idx, 1);
        this.settleWaiter(waiter, this.frameQueue.shift()!);
        this.feedDecoder();
      } else if (this.isEnded) {
        const idx = this.waiters.indexOf(waiter);
        if (idx >= 0) this.waiters.splice(idx, 1);
        this.settleWaiter(waiter, null);
      }
    });
  }

  public getMeta(): DecodedVideoMeta | null {
    return this.meta;
  }

  public getQueueLength(): number {
    return this.frameQueue.length;
  }

  /**
   * Disposes decoder, closes all queued VideoFrames, and unblocks waiters.
   */
  public close(): void {
    if (this.isClosed) return;
    this.isClosed = true;

    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      this.settleWaiter(waiter, null);
    }

    for (const item of this.frameQueue) {
      try {
        item.frame.close();
      } catch {}
    }
    this.frameQueue = [];

    if (this.decoder) {
      try {
        if (this.decoder.state !== "closed") {
          this.decoder.close();
        }
      } catch {}
      this.decoder = null;
    }
    this.sourceBuffer = null;
    this.samples = [];
  }

  /**
   * Extracts avcC/hvcC/vpcC/av1C box payload (AVCDecoderConfigurationRecord etc.)
   * from the raw track's sample description.
   */
  private extractCodecDescription(rawTrack: any, mp4box: any): Uint8Array | undefined {
    try {
      const stsd = rawTrack?.mdia?.minf?.stbl?.stsd;
      if (!stsd || !stsd.entries || !stsd.entries[0]) return undefined;
      const entry = stsd.entries[0];
      const box = entry.avcC || entry.hvcC || entry.vpcC || entry.av1C;
      if (!box) return undefined;
      const stream = new (mp4box as any).DataStream(
        undefined,
        0,
        (mp4box as any).DataStream.BIG_ENDIAN
      );
      box.write(stream);
      const totalSize = Number.isFinite(box.size) ? box.size : stream.buffer.byteLength;
      const payloadLength = Math.max(0, Math.min(totalSize, stream.buffer.byteLength) - 8);
      if (payloadLength <= 0) return undefined;
      // Copy into a tightly-sized Uint8Array (DataStream buffer may hold extra capacity).
      const out = new Uint8Array(payloadLength);
      out.set(new Uint8Array(stream.buffer, 8, payloadLength));
      return out;
    } catch (err) {
      console.warn("[WebCodecsVideoDecoder] Could not parse codec configuration box:", err);
      return undefined;
    }
  }
}
