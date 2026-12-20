/**
 * Local FFmpeg WASM container normalization.
 *
 * WebM / MKV / unknown containers (and MP4/MOV files whose codec cannot be
 * decoded by the on-device WebCodecs path) are transcoded locally with the
 * bundled FFmpeg core into an H.264/AAC MP4 intermediate so the exact same
 * frame-accurate pipeline can run without any network dependency.
 */

export interface LocalTranscodeOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (message: string, ratio: number) => void;
}

const DEFAULT_TIMEOUT_MS = 180_000;

function abortError(): Error {
  const err = new Error("تم إلغاء تجهيز الفيديو.");
  err.name = "AbortError";
  return err;
}

async function readInputBytes(input: string | Blob | File, signal?: AbortSignal): Promise<Uint8Array> {
  if (typeof input === "string") {
    const response = await fetch(input, { signal });
    if (!response.ok) {
      throw new Error(`تعذر قراءة ملف الفيديو المدخل (${response.status}).`);
    }
    return new Uint8Array(await response.arrayBuffer());
  }
  return new Uint8Array(await input.arrayBuffer());
}

function inputFileName(input: string | Blob | File): string {
  let name = "";
  if (typeof input === "string") {
    if (input.startsWith("data:")) {
      const mime = input.slice(5, input.indexOf(","));
      if (/webm/i.test(mime)) name = "input.webm";
      else if (/quicktime/i.test(mime)) name = "input.mov";
      else if (/matroska/i.test(mime)) name = "input.mkv";
    } else {
      try {
        name = new URL(input, "http://localhost").pathname;
      } catch {}
    }
  } else {
    name = (input as File).name || "";
  }
  const lower = name.toLowerCase();
  if (lower.endsWith(".webm")) return "input.webm";
  if (lower.endsWith(".mkv")) return "input.mkv";
  if (lower.endsWith(".mov")) return "input.mov";
  if (lower.endsWith(".avi")) return "input.avi";
  return "input";
}

/**
 * Transcodes any locally playable clip into a standard H.264 + AAC MP4 Blob
 * using the bundled offline FFmpeg WASM core. Never references the network.
 */
export async function transcodeToMp4Blob(
  input: string | Blob | File,
  options: LocalTranscodeOptions = {}
): Promise<Blob> {
  if (options.signal?.aborted) throw abortError();

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const { FFmpeg } = await import("@ffmpeg/ffmpeg");
  const { loadLocalFFmpeg } = await import("@/lib/localFfmpeg");

  const ffmpeg = new FFmpeg();
  let terminated = false;
  const terminate = () => {
    if (terminated) return;
    terminated = true;
    try {
      ffmpeg.terminate();
    } catch {}
  };

  const abortListener = () => terminate();
  options.signal?.addEventListener("abort", abortListener, { once: true });

  try {
    try {
      await loadLocalFFmpeg(ffmpeg);
    } catch (cause) {
      console.error("[LocalTranscode] FFmpeg core load failed:", cause);
      throw new Error(
        "تعذر تشغيل محرك تجهيز الفيديو المحلي (FFmpeg) المضمّن في التطبيق. جرّب صيغة MP4 أو أعد فتح التطبيق."
      );
    }

    const inputBytes = await readInputBytes(input, options.signal);
    if (!inputBytes || inputBytes.byteLength < 64) {
      throw new Error("ملف الفيديو المدخل فارغ أو تالف.");
    }
    const inputName = inputFileName(input);
    await ffmpeg.writeFile(inputName, inputBytes);

    const args = [
      "-i", inputName,
      "-map", "0:v:0",
      "-map", "0:a:0?",
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-crf", "20",
      "-pix_fmt", "yuv420p",
      "-c:a", "aac",
      "-b:a", "128k",
      "-movflags", "+faststart",
      "-y", "output.mp4",
    ];

    options.onProgress?.("جاري تجهيز الفيديو محلياً (FFmpeg)...", 0.4);

    const execPromise = ffmpeg.exec(args);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        terminate();
        reject(new Error("تجاوز تجهيز الفيديو المحلي المهلة المسموحة. جرّب مقطعاً أقصر."));
      }, timeoutMs);
    });

    let code: number;
    try {
      code = await Promise.race([execPromise, timeoutPromise]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (options.signal?.aborted) throw abortError();
    if (code !== 0) {
      throw new Error("فشل تجهيز ملف الفيديو محلياً. تأكد من سلامة الملف أو جرّب صيغة MP4.");
    }

    const data = await ffmpeg.readFile("output.mp4");
    if (typeof data === "string" || !data || data.byteLength <= 0) {
      throw new Error("لم ينتج محرك FFmpeg المحلي ملف فيديو صالحاً.");
    }
    options.onProgress?.("تم تجهيز الفيديو محلياً.", 1);
    // Copy into a standalone ArrayBuffer before the WASM heap is torn down.
    const bytes = new Uint8Array(data.byteLength);
    bytes.set(data);
    return new Blob([bytes.buffer], { type: "video/mp4" });
  } catch (err: any) {
    if (options.signal?.aborted || err?.name === "AbortError") throw abortError();
    if (err?.message && (err.message.includes("FFmpeg") || err.message.includes("الفيديو") || err.message.includes("المهلة"))) {
      throw err;
    }
    console.error("[LocalTranscode] Failed:", err);
    throw new Error("تعذر تجهيز ملف الفيديو محلياً (FFmpeg). تأكد من أن الملف صالح أو جرّب صيغة MP4.");
  } finally {
    options.signal?.removeEventListener("abort", abortListener);
    terminate();
  }
}
