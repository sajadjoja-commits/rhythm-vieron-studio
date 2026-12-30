import { extractVideoAudioFile } from "@/lib/extractVideoAudio";
import { getAudioDuration } from "@/lib/audioLibrary";
import { getGenreCoverImage, type BuiltinTrack } from "@/lib/builtinMusic";
import { persistExtractedAudioTrack } from "@/lib/extractedAudioLibrary";
import type { MediaInput } from "@/lib/mediaInput";

export interface ExtractAndSaveVideoAudioOptions {
  /** Any media descriptor accepted by mediaInput.ts (File, native handle, URL...). */
  source: MediaInput;
  /** Original video file name, used for the track title and metadata. */
  sourceVideoName?: string;
  en?: boolean;
  idPrefix?: string;
  color?: string;
  /** Optional 0-100 encoding progress callback (chunked WAV conversion). */
  onProgress?: (progress: number) => void;
}

export interface ExtractedVideoAudioResult {
  file: File;
  track: BuiltinTrack;
  playableUrl: string;
  persisted: boolean;
  duration: number;
  title: string;
  titleEn: string;
  coverUrl: string;
}

/**
 * Decode a video's audio track into a WAV file and a ready-to-use timeline track.
 *
 * This function never writes to the music library. The caller can add
 * `playableUrl`/`file` to the timeline, and the user can explicitly save the
 * result later through `saveExtractedAudioToLibrary` (which also revokes the
 * temporary object URL if persistence changes it).
 */
export async function extractVideoAudio(
  options: ExtractAndSaveVideoAudioOptions
): Promise<ExtractedVideoAudioResult> {
  const {
    source,
    sourceVideoName = "video",
    en = false,
    idPrefix = "extract",
    color = "#10b981",
  } = options;

  const baseName = (sourceVideoName || "video").replace(/\.[^/.]+$/, "") || "video";
  const file = await extractVideoAudioFile(source, `${baseName}-audio.wav`, {
    onProgress: options.onProgress,
  });

  const blobUrl = URL.createObjectURL(file);
  let duration = 0;
  try {
    duration = await getAudioDuration(blobUrl);
  } catch {
    duration = 0;
  }

  const title = en ? `Audio from ${baseName}` : `صوت ${baseName}`;
  const titleEn = `Audio from ${baseName}`;
  const coverUrl = getGenreCoverImage("other", title);
  const track: BuiltinTrack = {
    id: `${idPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title,
    titleEn,
    artist: en ? "Extracted from video" : "مستخرج من فيديو",
    url: blobUrl,
    coverUrl,
    bpm: 0,
    duration,
    genre: "other",
    color,
    source: "extracted",
    sourceVideoName,
  };

  return {
    file,
    track,
    playableUrl: blobUrl,
    persisted: false,
    duration,
    title,
    titleEn,
    coverUrl,
  };
}

/**
 * Explicitly persist a previously extracted video audio result to the local
 * music library. Never auto-called by extraction UI.
 */
export async function saveExtractedAudioToLibrary(
  result: ExtractedVideoAudioResult
): Promise<ExtractedVideoAudioResult> {
  if (result.persisted) return result;

  const { track: savedTrack, persisted } = await persistExtractedAudioTrack(result.track, result.file);
  const playableUrl = savedTrack.url || result.playableUrl;
  if (playableUrl !== result.playableUrl && result.playableUrl.startsWith("blob:")) {
    try {
      URL.revokeObjectURL(result.playableUrl);
    } catch {
      // ignore
    }
  }

  return {
    ...result,
    track: savedTrack,
    playableUrl,
    persisted,
  };
}

/**
 * Decode a video's audio track and explicitly save it as an "extracted" track
 * in the local music library. Kept for flows that intentionally persist in one
 * step; the editor extraction UI uses `extractVideoAudio` + an explicit user
 * save action instead.
 */
export async function extractAndSaveVideoAudio(
  options: ExtractAndSaveVideoAudioOptions
): Promise<ExtractedVideoAudioResult> {
  const extracted = await extractVideoAudio(options);
  return saveExtractedAudioToLibrary(extracted);
}
