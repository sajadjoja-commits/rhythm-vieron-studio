/**
 * Local FFmpeg WASM bootstrap.
 *
 * The bundled `ffmpeg-core.js` is an Emscripten UMD build. `@ffmpeg/ffmpeg`
 * loads its worker as an ES module and dynamically imports the core, which only
 * works when the core exposes a default export. We therefore wrap the bundled
 * UMD file in a tiny ES module at runtime (no extra 32MB asset, no network).
 *
 * The explicit worker URL is also required: in Vite dev the package's own
 * `new URL("./worker.js", import.meta.url)` resolves to a missing prebundled
 * path, which leaves `ffmpeg.load()` pending forever.
 */

import type { FFmpeg } from "@ffmpeg/ffmpeg";
import { toBlobURL } from "@ffmpeg/util";
import ffmpegWorkerUrl from "./ffmpegWorker.js?worker&url";

let cachedEsmCoreUrl: string | null = null;

async function getLocalEsmCoreUrl(): Promise<string> {
  if (cachedEsmCoreUrl) return cachedEsmCoreUrl;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const response = await fetch(`${origin}/ffmpeg/ffmpeg-core.js`);
  if (!response.ok) {
    throw new Error("تعذر قراءة محرك معالجة الفيديو المضمّن في التطبيق.");
  }
  const coreText = await response.text();
  const blob = new Blob([coreText, "\nexport default createFFmpegCore;\n"], {
    type: "text/javascript",
  });
  cachedEsmCoreUrl = URL.createObjectURL(blob);
  return cachedEsmCoreUrl;
}

/** Loads the bundled FFmpeg core into an existing FFmpeg instance, fully offline. */
export async function loadLocalFFmpeg(ffmpeg: FFmpeg): Promise<void> {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const [coreURL, wasmURL] = await Promise.all([
    getLocalEsmCoreUrl(),
    toBlobURL(`${origin}/ffmpeg/ffmpeg-core.wasm`, "application/wasm"),
  ]);
  await ffmpeg.load({
    classWorkerURL: ffmpegWorkerUrl,
    coreURL,
    wasmURL,
  });
}
