import { STORE_FILES, idbDel, idbGet, idbPut } from "@/lib/idbStore";
import { resolveNativeFileUrl } from "@/lib/nativeMediaPick";
import type { BuiltinTrack } from "@/lib/builtinMusic";

/**
 * Dedicated local library for audio extracted from the user's videos.
 *
 * It is intentionally kept separate from the music/upload library
 * (`vireon_custom_music_library`): extracted clips have their own storage
 * record, IndexedDB key prefix (`extracted-audio:`) and UI section so they
 * never mix with the bundled or uploaded music collection.
 */

export const EXTRACTED_AUDIO_LS_KEY = "vireon_extracted_audio_library_v1";
export const EXTRACTED_AUDIO_KEY_PREFIX = "extracted-audio:";

const hydratedExtractedUrls = new Map<string, string>();

function readStoredExtractedTracks(): BuiltinTrack[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(EXTRACTED_AUDIO_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (t): t is BuiltinTrack =>
        Boolean(t) && typeof t.id === "string" && typeof t.title === "string"
    );
  } catch {
    return [];
  }
}

function writeStoredExtractedTracks(tracks: BuiltinTrack[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(EXTRACTED_AUDIO_LS_KEY, JSON.stringify(tracks.slice(0, 100)));
  } catch {
    // storage unavailable — caller falls back to session-only behavior
  }
}

function isRestorableExtractedTrack(track: BuiltinTrack): boolean {
  if (typeof track.url === "string" && track.url.length > 0 && !track.url.startsWith("blob:")) return true;
  return Boolean(track.sourceKey || track.nativePath || track.nativeUri);
}

export function getSavedExtractedAudioTracks(): BuiltinTrack[] {
  return readStoredExtractedTracks().filter(isRestorableExtractedTrack);
}

export function saveExtractedAudioRecord(track: BuiltinTrack): BuiltinTrack[] {
  if (
    typeof track.url === "string" &&
    track.url.startsWith("blob:") &&
    !track.sourceKey &&
    !track.nativePath &&
    !track.nativeUri
  ) {
    return [track, ...getSavedExtractedAudioTracks()];
  }
  const current = getSavedExtractedAudioTracks();
  const updated = [track, ...current.filter((t) => t.id !== track.id)];
  writeStoredExtractedTracks(updated);
  return updated;
}

export function removeExtractedAudioRecord(trackId: string): BuiltinTrack[] {
  const current = getSavedExtractedAudioTracks();
  const updated = current.filter((t) => t.id !== trackId);
  writeStoredExtractedTracks(updated);
  return updated;
}

function hydrateExtractedUrl(track: BuiltinTrack): BuiltinTrack | null {
  if (track.sourceKey) {
    return hydratedExtractedUrls.has(track.sourceKey)
      ? { ...track, url: hydratedExtractedUrls.get(track.sourceKey)! }
      : null;
  }
  if (track.nativePath || track.nativeUri) {
    const url = resolveNativeFileUrl(track.nativePath, track.nativeUri);
    return url ? { ...track, url } : null;
  }
  if (typeof track.url === "string" && track.url.length > 0 && !track.url.startsWith("blob:")) {
    return track;
  }
  return null;
}

/** Restore saved extracted audio tracks with playable URLs. */
export async function loadExtractedAudioTracks(): Promise<BuiltinTrack[]> {
  const stored = readStoredExtractedTracks();
  const restored: BuiltinTrack[] = [];
  for (const track of stored) {
    if (track.sourceKey) {
      let url = hydratedExtractedUrls.get(track.sourceKey);
      if (!url) {
        try {
          const blob = await idbGet<Blob>(STORE_FILES, track.sourceKey);
          if (!blob || blob.size <= 0) continue;
          url = URL.createObjectURL(blob);
          hydratedExtractedUrls.set(track.sourceKey, url);
        } catch {
          continue;
        }
      }
      restored.push({ ...track, url });
    } else {
      const hydrated = hydrateExtractedUrl(track);
      if (hydrated) restored.push(hydrated);
    }
  }
  return restored;
}

export interface PersistExtractedAudioResult {
  track: BuiltinTrack;
  persisted: boolean;
}

/** Persist extracted audio locally (native path or IndexedDB bytes). */
export async function persistExtractedAudioTrack(
  track: BuiltinTrack,
  file?: File | null
): Promise<PersistExtractedAudioResult> {
  const anyFile = file as any;
  const nativePath = track.nativePath || (anyFile?.nativePath as string | undefined);
  const nativeUri = track.nativeUri || (anyFile?.nativeUri as string | undefined);

  if (nativePath || nativeUri) {
    const url = resolveNativeFileUrl(nativePath, nativeUri) || track.url;
    const record: BuiltinTrack = {
      ...track,
      source: "extracted",
      url: "",
      nativePath,
      nativeUri,
      sourceKey: undefined,
    };
    const rest = readStoredExtractedTracks().filter((t) => t.id !== track.id);
    writeStoredExtractedTracks([record, ...rest]);
    return { track: { ...record, url }, persisted: true };
  }

  if (file && file.size > 0) {
    const sourceKey = `${EXTRACTED_AUDIO_KEY_PREFIX}${track.id}`;
    try {
      await idbPut(STORE_FILES, sourceKey, file);
    } catch {
      return { track, persisted: false };
    }
    const sessionUrl =
      track.url && track.url.startsWith("blob:") ? track.url : URL.createObjectURL(file);
    hydratedExtractedUrls.set(sourceKey, sessionUrl);
    const record: BuiltinTrack = { ...track, source: "extracted", url: "", sourceKey };
    const rest = readStoredExtractedTracks().filter((t) => t.id !== track.id);
    writeStoredExtractedTracks([record, ...rest]);
    return { track: { ...record, url: sessionUrl }, persisted: true };
  }

  const saved = saveExtractedAudioRecord(track);
  return { track, persisted: saved.some((t) => t.id === track.id) };
}

/** Remove a saved extracted track and delete its stored bytes. */
export async function removeExtractedAudioTrack(trackId: string): Promise<BuiltinTrack[]> {
  const stored = readStoredExtractedTracks();
  const target = stored.find((t) => t.id === trackId);
  if (target?.sourceKey) {
    const key = target.sourceKey;
    const cached = hydratedExtractedUrls.get(key);
    if (cached && cached.startsWith("blob:")) {
      try { URL.revokeObjectURL(cached); } catch {}
    }
    hydratedExtractedUrls.delete(key);
    try { await idbDel(STORE_FILES, key); } catch {}
  }
  writeStoredExtractedTracks(stored.filter((t) => t.id !== trackId));
  return loadExtractedAudioTracks();
}
