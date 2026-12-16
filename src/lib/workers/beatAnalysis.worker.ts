// Beat/BPM analysis worker.
//
// The spectral flux scan, tempo grid search and beat alignment are pure DSP, so
// they run here instead of on the UI thread. A three-minute track that used to
// block rendering now leaves the editor fully interactive.
import { analyzePcm } from "../beatDetector";

export interface BeatAnalysisWorkerRequest {
  type: "ANALYZE";
  id: string;
  pcm: Float32Array;
  sampleRate: number;
  duration: number;
}

self.onmessage = async (event: MessageEvent<BeatAnalysisWorkerRequest>) => {
  const data = event.data;
  if (!data || data.type !== "ANALYZE" || !data.id) return;

  try {
    const result = await analyzePcm(
      { pcm: data.pcm, sampleRate: data.sampleRate, duration: data.duration },
      {
        onProgress: (percent) => {
          self.postMessage({ type: "PROGRESS", id: data.id, percent });
        },
      }
    );
    self.postMessage({ type: "ANALYZE_SUCCESS", id: data.id, result });
  } catch (error: any) {
    self.postMessage({
      type: "ANALYZE_ERROR",
      id: data.id,
      error: error?.message || String(error),
    });
  }
};
