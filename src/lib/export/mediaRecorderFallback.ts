/** Real-time fallback; all exit paths release tracks, timers, and audio. */
export async function recordCanvasWithMediaRecorder(
  canvas: HTMLCanvasElement, totalDuration: number, fps: number,
  audioBuffer: AudioBuffer | null, bitrate: number,
  onProgress: (progress: number) => void, isAborted: () => boolean,
  renderFrame?: (time: number) => Promise<void>,
): Promise<Blob> {
  if (isAborted()) throw new Error("Export cancelled");
  if (!Number.isFinite(totalDuration) || totalDuration <= 0) throw new Error("Invalid export duration");
  // Complete initial seek before recording begins so the first frame isn't blank.
  await renderFrame?.(0);
  if (isAborted()) throw new Error("Export cancelled");
  const stream = canvas.captureStream(fps);
  let audioContext: AudioContext | undefined;
  let audioSource: AudioBufferSourceNode | undefined;
  let renderTimer: ReturnType<typeof setTimeout> | undefined;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  let cancelTimer: ReturnType<typeof setInterval> | undefined;
  let settled = false;
  const cleanup = () => {
    clearTimeout(renderTimer); clearTimeout(stopTimer); clearInterval(cancelTimer);
    try { audioSource?.stop(); } catch { /* source may not have started */ }
    stream.getTracks().forEach(track => track.stop());
    void audioContext?.close().catch(() => {});
  };
  try {
    if (audioBuffer) {
      audioContext = new AudioContext({ sampleRate: audioBuffer.sampleRate });
      const destination = audioContext.createMediaStreamDestination();
      audioSource = audioContext.createBufferSource();
      audioSource.buffer = audioBuffer;
      audioSource.connect(destination);
      destination.stream.getAudioTracks().forEach(track => stream.addTrack(track));
      await audioContext.resume();
    }
    if (isAborted()) throw new Error("Export cancelled");
    const mimeType = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find(type => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, { videoBitsPerSecond: bitrate, ...(mimeType ? { mimeType } : {}) });
    const captureInactive = () => recorder.state === "inactive";
    return await new Promise<Blob>((resolve, reject) => {
      const chunks: Blob[] = [];
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        try { if (recorder.state !== "inactive") recorder.stop(); } catch { /* already stopped */ }
        chunks.length = 0; cleanup(); reject(error);
      };
      recorder.ondataavailable = event => { if (!settled && event.data.size) chunks.push(event.data); };
      recorder.onerror = () => fail(new Error("Video recording failed"));
      recorder.onstop = () => {
        if (settled) return;
        if (isAborted()) { fail(new Error("Export cancelled")); return; }
        const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || "video/webm" });
        if (!blob.size) { fail(new Error("Empty video output")); return; }
        settled = true; chunks.length = 0; cleanup(); resolve(blob);
      };
      const stop = () => {
        if (settled || recorder.state === "inactive") return;
        try { recorder.stop(); } catch (error) { fail(error); }
      };
      try {
        recorder.start(100);
        audioSource?.start();
        const started = performance.now();
        stopTimer = setTimeout(stop, Math.ceil(totalDuration * 1000));
        // Cancellation also works while a slow frame seek is awaiting completion.
        cancelTimer = setInterval(() => { if (isAborted()) fail(new Error("Export cancelled")); }, 50);
        const step = async () => {
          if (settled || captureInactive()) return;
          const time = Math.min(totalDuration, (performance.now() - started) / 1000);
          try {
            await renderFrame?.(time);
            if (settled || captureInactive()) return;
            onProgress(.85 + .14 * time / totalDuration);
            if (time >= totalDuration) stop();
            else renderTimer = setTimeout(() => void step(), Math.max(1, 1000 / fps - (performance.now() - started - time * 1000)));
          } catch (error) { fail(error); }
        };
        void step();
      } catch (error) { fail(error); }
    });
  } catch (error) { cleanup(); throw error; }
}