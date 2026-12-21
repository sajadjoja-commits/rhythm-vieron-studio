/**
 * Portable local project backup (.vieron).
 *
 * A `.vieron` file is a self-contained JSON document with the project record
 * and every stored media/audio/overlay blob encoded as base64. It never
 * touches the network: users export it from one device and import it on
 * another to move a project together with its originals.
 */

import { STORE_PROJECTS, STORE_FILES, idbGet, idbPut } from "@/lib/idbStore";
import { collectProjectFileKeys } from "@/lib/projectTrash";

export const VIERON_BACKUP_FORMAT = "vireon-project";
export const VIERON_BACKUP_VERSION = 1;
export const VIERON_BACKUP_EXTENSION = ".vieron";

export interface VieronBackupEntry {
  mime: string;
  base64: string;
}

export interface VieronBackup {
  format: typeof VIERON_BACKUP_FORMAT;
  version: number;
  exportedAt: number;
  project: any;
  files: Record<string, VieronBackupEntry>;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    try {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || "");
        const comma = result.indexOf(",");
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.onerror = () => reject(reader.error || new Error("Failed to read media blob"));
      reader.readAsDataURL(blob);
    } catch (err) {
      reject(err);
    }
  });
}

function base64ToBlob(base64: string, mime: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime || "application/octet-stream" });
}

function mintId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/** Collect a project and all of its stored binaries into a serialisable backup. */
export async function buildProjectBackup(projectId: string): Promise<VieronBackup> {
  const project = await idbGet<any>(STORE_PROJECTS, projectId);
  if (!project) throw new Error("Project not found");
  const files: Record<string, VieronBackupEntry> = {};
  for (const fileKey of collectProjectFileKeys(project)) {
    const blob = await idbGet<Blob>(STORE_FILES, fileKey);
    if (!blob) continue;
    files[fileKey] = {
      mime: blob.type || "application/octet-stream",
      base64: await blobToBase64(blob),
    };
  }
  return {
    format: VIERON_BACKUP_FORMAT,
    version: VIERON_BACKUP_VERSION,
    exportedAt: Date.now(),
    project: JSON.parse(JSON.stringify(project)),
    files,
  };
}

export function serializeVieronBackup(backup: VieronBackup): string {
  return JSON.stringify(backup);
}

export function backupFilename(projectName: string, exportedAt = Date.now()): string {
  const safe = (projectName || "project").replace(/[^\w\u0600-\u06FF-]+/g, "-").slice(0, 48) || "project";
  return `${safe}-${new Date(exportedAt).toISOString().slice(0, 10)}${VIERON_BACKUP_EXTENSION}`;
}

/** Import a `.vieron` backup as a brand-new project (never overwrites existing ids). */
export async function importProjectBackupText(text: string): Promise<{ projectId: string; name: string; restoredFiles: number }> {
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Invalid .vieron backup file");
  }
  if (!parsed || parsed.format !== VIERON_BACKUP_FORMAT || typeof parsed.project !== "object" || !parsed.project) {
    throw new Error("Invalid .vieron backup file");
  }
  const source = parsed.project;
  const sourceFiles: Record<string, VieronBackupEntry> =
    parsed.files && typeof parsed.files === "object" ? parsed.files : {};

  const newProjectId = mintId("proj");
  const mediaIdMap = new Map<string, string>();
  const audioIdMap = new Map<string, string>();
  const overlayIdMap = new Map<string, string>();
  let restoredFiles = 0;

  const writeMappedFile = async (oldKey: string | null | undefined, newKey: string): Promise<string | null> => {
    if (!oldKey) return null;
    const entry = sourceFiles[oldKey];
    if (!entry || typeof entry.base64 !== "string") return null;
    const blob = base64ToBlob(entry.base64, entry.mime);
    await idbPut(STORE_FILES, newKey, blob);
    restoredFiles++;
    return newKey;
  };

  const project: any = { ...source, id: newProjectId, updatedAt: Date.now() };
  project.name = `${source.name || "Project"}`;

  const media = Array.isArray(source.media) ? source.media : [];
  project.media = [];
  for (const m of media) {
    if (!m || !m.id) continue;
    const newId = mintId("media");
    mediaIdMap.set(m.id, newId);
    const fileKey = await writeMappedFile(m.fileKey, `media:${newId}`);
    project.media.push({ ...m, id: newId, fileKey: fileKey || m.fileKey || null });
  }

  project.clips = (Array.isArray(source.clips) ? source.clips : []).map((c: any) => ({
    ...c,
    mediaId: mediaIdMap.get(c.mediaId) || c.mediaId,
  }));

  project.audioTracks = [];
  for (const a of Array.isArray(source.audioTracks) ? source.audioTracks : []) {
    if (!a || !a.id) continue;
    const newId = mintId("audio");
    audioIdMap.set(a.id, newId);
    const fileKey = await writeMappedFile(a.fileKey, `audio:${newId}`);
    project.audioTracks.push({ ...a, id: newId, fileKey: fileKey || a.fileKey || null });
  }

  project.overlays = [];
  for (const o of Array.isArray(source.overlays) ? source.overlays : []) {
    if (!o || !o.id) continue;
    const newId = mintId("overlay");
    overlayIdMap.set(o.id, newId);
    const fileKey = await writeMappedFile(o.fileKey, `overlay:${newId}`);
    project.overlays.push({ ...o, id: newId, fileKey: fileKey || o.fileKey || null });
  }

  await idbPut(STORE_PROJECTS, undefined, project);
  return { projectId: newProjectId, name: project.name, restoredFiles };
}
