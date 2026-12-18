/**
 * Local-only project recycle bin backed by IndexedDB.
 *
 * Moving a project to trash keeps its original media blobs in STORE_FILES and
 * stores the full project record under STORE_TRASH. Restoring re-inserts the
 * project unchanged; deleting forever removes both the project record's blobs
 * and the trash entry. Items expire automatically after 7 days.
 */

import {
  STORE_PROJECTS,
  STORE_FILES,
  STORE_TRASH,
  idbAll,
  idbDel,
  idbGet,
  idbPut,
} from "./idbStore";

export const TRASH_RETENTION_DAYS = 7;
export const TRASH_RETENTION_MS = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;
/** Legacy localStorage key that held trash metadata before IndexedDB. */
export const LEGACY_TRASH_KEY = "vireon:trash";

export interface TrashRecord {
  id: string;
  trashedAt: number;
  project: any;
}

const genId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

export function collectProjectFileKeys(project: any): string[] {
  const keys = new Set<string>();
  if (!project) return [];
  for (const m of project.media || []) {
    if (m?.fileKey) keys.add(m.fileKey);
  }
  for (const a of project.audioTracks || []) {
    if (a?.fileKey) keys.add(a.fileKey);
  }
  for (const o of project.overlays || []) {
    if (o?.fileKey) keys.add(o.fileKey);
  }
  return Array.from(keys);
}

export function clearLegacyTrashStorage(): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.removeItem(LEGACY_TRASH_KEY);
  } catch {
    /* ignore */
  }
}

async function removeTrashRecord(record: TrashRecord): Promise<void> {
  for (const fileKey of collectProjectFileKeys(record.project)) {
    await idbDel(STORE_FILES, fileKey);
  }
  await idbDel(STORE_TRASH, record.id);
}

/** Remove trash entries older than 7 days together with their media blobs. */
export async function purgeExpiredTrash(
  now = Date.now(),
  retentionMs = TRASH_RETENTION_MS
): Promise<number> {
  clearLegacyTrashStorage();
  let purged = 0;
  try {
    const records = await idbAll<TrashRecord>(STORE_TRASH);
    const cutoff = now - retentionMs;
    for (const record of records) {
      if (!record || typeof record.trashedAt !== "number" || record.trashedAt <= cutoff) {
        if (record?.id) await removeTrashRecord(record);
        purged++;
      }
    }
  } catch {
    /* storage unavailable */
  }
  return purged;
}

export async function moveProjectToTrash(id: string, now = Date.now()): Promise<boolean> {
  if (!id) return false;
  const project = await idbGet<any>(STORE_PROJECTS, id);
  if (!project) return false;
  const record: TrashRecord = { id, trashedAt: now, project };
  // Write trash first, then remove from projects, so a crash never loses data.
  await idbPut(STORE_TRASH, undefined, record);
  await idbDel(STORE_PROJECTS, id);
  return true;
}

export async function listTrashRecords(now = Date.now()): Promise<TrashRecord[]> {
  await purgeExpiredTrash(now);
  try {
    const records = await idbAll<TrashRecord>(STORE_TRASH);
    return records
      .filter((r) => r && r.id && r.project)
      .sort((a, b) => b.trashedAt - a.trashedAt);
  } catch {
    return [];
  }
}

export async function restoreProjectFromTrash(id: string): Promise<any | null> {
  const record = await idbGet<TrashRecord>(STORE_TRASH, id);
  if (!record || !record.project) return null;
  const project = { ...record.project, id: record.project.id || id };
  await idbPut(STORE_PROJECTS, undefined, project);
  await idbDel(STORE_TRASH, id);
  return project;
}

export async function deleteProjectForever(id: string): Promise<boolean> {
  const record = await idbGet<TrashRecord>(STORE_TRASH, id);
  if (!record) {
    // Also allow purging an orphaned project record if it exists.
    const orphan = await idbGet<any>(STORE_PROJECTS, id);
    if (!orphan) return false;
    for (const fileKey of collectProjectFileKeys(orphan)) {
      await idbDel(STORE_FILES, fileKey);
    }
    await idbDel(STORE_PROJECTS, id);
    return true;
  }
  await removeTrashRecord(record);
  return true;
}

async function cloneBlob(blob: Blob): Promise<Blob> {
  try {
    return typeof blob.slice === "function"
      ? blob.slice(0, blob.size, blob.type)
      : blob;
  } catch {
    return blob;
  }
}

async function copyBlobKey(oldKey: string, newKey: string): Promise<boolean> {
  const blob = await idbGet<Blob>(STORE_FILES, oldKey);
  if (!blob) return false;
  await idbPut(STORE_FILES, newKey, await cloneBlob(blob));
  return true;
}

/**
 * Duplicate a saved project (record + cloned media blobs) under new IDs.
 * Returns the new project record, or null when the source does not exist.
 */
export async function duplicateProjectRecord(sourceId: string, copySuffix: string): Promise<any | null> {
  const original = await idbGet<any>(STORE_PROJECTS, sourceId);
  if (!original) return null;

  // Deep clone plain metadata without sharing nested objects with the source.
  const copy: any = JSON.parse(JSON.stringify(original));
  const newProjectId = genId();
  copy.id = newProjectId;
  copy.name = `${original.name || "Untitled"} (${copySuffix})`;
  copy.updatedAt = Date.now();

  const mediaIdMap = new Map<string, string>();
  const media = Array.isArray(copy.media) ? copy.media : [];
  for (const m of media) {
    if (!m) continue;
    const oldId = m.id;
    const newMediaId = genId();
    mediaIdMap.set(oldId, newMediaId);
    const oldKey = m.fileKey || `media:${oldId}`;
    m.id = newMediaId;
    m.fileKey = `media:${newMediaId}`;
    await copyBlobKey(oldKey, m.fileKey);
  }
  copy.media = media;

  const clips = Array.isArray(copy.clips) ? copy.clips : [];
  for (const clip of clips) {
    if (!clip) continue;
    if (clip.mediaId && mediaIdMap.has(clip.mediaId)) {
      clip.mediaId = mediaIdMap.get(clip.mediaId);
    }
    if (clip.id) clip.id = genId();
  }
  copy.clips = clips;

  const audioTracks = Array.isArray(copy.audioTracks) ? copy.audioTracks : [];
  for (const a of audioTracks) {
    if (!a) continue;
    const oldId = a.id;
    const newAudioId = genId();
    const oldKey = a.fileKey || `audio:${oldId}`;
    a.id = newAudioId;
    if (a.fileKey) {
      a.fileKey = `audio:${newAudioId}`;
      await copyBlobKey(oldKey, a.fileKey);
    }
  }
  copy.audioTracks = audioTracks;

  const overlays = Array.isArray(copy.overlays) ? copy.overlays : [];
  for (const o of overlays) {
    if (!o) continue;
    const oldId = o.id;
    const newOverlayId = genId();
    const oldKey = o.fileKey || `overlay:${oldId}`;
    o.id = newOverlayId;
    if (o.fileKey) {
      o.fileKey = `overlay:${newOverlayId}`;
      await copyBlobKey(oldKey, o.fileKey);
    }
  }
  copy.overlays = overlays;

  await idbPut(STORE_PROJECTS, undefined, copy);
  return copy;
}

export async function renameProjectRecord(id: string, name: string): Promise<any | null> {
  const trimmed = String(name || "").trim().slice(0, 120);
  if (!id || !trimmed) return null;
  const project = await idbGet<any>(STORE_PROJECTS, id);
  if (!project) return null;
  const updated = { ...project, name: trimmed, updatedAt: Date.now() };
  await idbPut(STORE_PROJECTS, undefined, updated);
  return updated;
}
