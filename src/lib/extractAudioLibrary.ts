import { extractVideoAudioFile } from "@/lib/extractVideoAudio";
import { getAudioDuration } from "@/lib/audioLibrary";
import {
  getGenreCoverImage,
  persistUploadedMusicTrack,
  type BuiltinTrack,
} from "@/lib/builtinMusic";
import type { MediaInput } from "@/lib/mediaInput";

export interface ExtractAndSaveVideoAudioOptions {
  /** Any media descriptor accepted by mediaInput.ts (File, native handle, URL...). */
  source: MediaInput;
  /** Original video file name, used for the track title and metadata. */
  sourceVideoName?: string;
  en?: boolean;
  idPrefix?: string;
  color?: string;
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
 * Decode a video's audio track and persist it as an "extracted" track in the
 * local music library. The caller can immediately add `playableUrl`/`file` to
 * the timeline, and the user can delete the saved track from the library later
 * (which also revokes its stored blob URL and IndexedDB bytes).
 */
export async function extractAndSaveVideoAudio(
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
  const file = await extractVideoAudioFile(source, `${baseName}-audio.wav`);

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

  const { track: savedTrack, persisted } = await persistUploadedMusicTrack(track, file);
  const playableUrl = savedTrack.url || blobUrl;
  if (playableUrl !== blobUrl) {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch {
      // ignore
    }
  }

  return {
    file,
    track: savedTrack,
    playableUrl,
    persisted,
    duration,
    title,
    titleEn,
    coverUrl,
  };
}
