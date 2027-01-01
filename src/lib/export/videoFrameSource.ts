import { ALL_FORMATS, BlobSource, CanvasSink, Input, type WrappedCanvas } from "mediabunny";

/** A frame or audio track that should exist could not be read: the export must stop. */
export class MediaReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaReadError";
  }
}

const EPSILON = 0.001;
/** Forward jumps larger than this restart decoding from the nearest key frame. */
const RESTART_GAP_SEC = 2;

/** Sequential, timestamp-accurate frame reader for one video source. */
export class VideoFrameReader {
  private frames: AsyncGenerator<WrappedCanvas, void, unknown> | null = null;
  private current: WrappedCanvas | null = null;
  private next: WrappedCanvas | null = null;

  private constructor(
    private input: Input,
    private sink: CanvasSink,
    private start: number,
  ) {}

  /** Returns null when this device cannot decode the source with WebCodecs. */
  static async open(url: string): Promise<VideoFrameReader | null> {
    let input: Input | null = null;
    try {
      const response = await fetch(url);
      if (!response.ok) return null;
      input = new Input({ formats: ALL_FORMATS, source: new BlobSource(await response.blob()) });
      const track = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode())) {
        input.dispose();
        return null;
      }
      // Pooled canvases keep memory flat; 3 keeps `current` and `next` intact.
      const sink = new CanvasSink(track, { poolSize: 3, alpha: true });
      return new VideoFrameReader(input, sink, await input.getFirstTimestamp());
    } catch {
      input?.dispose();
      return null;
    }
  }

  private async pull(): Promise<WrappedCanvas | null> {
    const result = await this.frames!.next();
    return result.done ? null : (result.value as WrappedCanvas);
  }

  private async restart(target: number): Promise<void> {
    await this.frames?.return();
    // getCanvas resolves the frame whose timestamp is <= target; canvases()
    // streams frames from target onward so successive calls decode forward.
    this.current = await this.sink.getCanvas(target);
    this.frames = this.sink.canvases(target);
    this.next = this.current ? await this.pull() : null;
  }

  /** The frame on screen at `time` seconds from the start of the file. */
  async frameAt(time: number): Promise<HTMLCanvasElement | OffscreenCanvas> {
    const target = this.start + Math.max(0, time);
    try {
      const restart =
        !this.current ||
        target < this.current.timestamp - EPSILON ||
        target > this.current.timestamp + this.current.duration + RESTART_GAP_SEC;
      if (restart) {
        await this.restart(target);
      }
      while (this.next && this.next.timestamp <= target + EPSILON) {
        this.current = this.next;
        this.next = await this.pull();
      }
    } catch (error) {
      this.current = null;
      this.next = null;
      if (error instanceof MediaReadError) throw error;
      throw new MediaReadError(`تعذرت قراءة الفريم عند الثانية ${time.toFixed(2)}: ${String(error)}`);
    }
    if (!this.current) {
      throw new MediaReadError(`ماكو فريم عند الثانية ${time.toFixed(2)}`);
    }
    return this.current.canvas;
  }

  async dispose(): Promise<void> {
    try {
      await this.frames?.return();
    } finally {
      this.input.dispose();
    }
  }
}

/** True unless the file is confirmed to contain no audio track. */
export async function mayHaveAudio(url: string): Promise<boolean> {
  let input: Input | null = null;
  try {
    const blob = await (await fetch(url)).blob();
    input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
    return (await input.getPrimaryAudioTrack()) !== null;
  } catch {
    return true;
  } finally {
    input?.dispose();
  }
}
