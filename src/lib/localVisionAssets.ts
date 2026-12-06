// Single local asset policy shared by montage analysis and video cutout.
export const LOCAL_VISION_ASSETS = {
  wasm: "/wasm/mediapipe",
  face: "/models/mediapipe/blaze_face_short_range.tflite",
  hands: "/models/mediapipe/hand_landmarker.task",
  selfie: "/models/mediapipe/selfie_segmenter.tflite",
  selfieLandscape: "/models/mediapipe/selfie_segmenter_landscape.tflite",
} as const;

export async function localVisionAssetAvailable(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(5000) });
    return response.ok && !response.headers.get("content-type")?.includes("text/html");
  } catch {
    return false;
  }
}