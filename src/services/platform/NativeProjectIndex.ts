/**
 * Native project index
 * ====================
 *
 * Mirrors the shared `ProjectMeta` list into the Android launcher without
 * moving project content out of IndexedDB. The native side only stores
 * metadata (id, name, updated time, duration, preset), so the launcher can
 * list real saved projects and open them.
 *
 * Every function is a no-op on the web and fails closed when the bridge is
 * missing. Nothing here reports success unless the native write actually ran.
 */

import { Capacitor, callNative, isPluginAvailable } from "@/lib/native";
import type { ExportPreset, ProjectMeta } from "@/core/projects/types";

const PRESETS: readonly ExportPreset[] = ["reels-15", "reels-30", "reels-60", "story-60", "full"];
const PROJECT_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const MAX_NAME_CHARS = 200;
const MAX_THUMB_CHARS = 64 * 1024;
const UPSERT_MIN_INTERVAL_MS = 4_000;

const lastContentSignature = new Map<string, string>();
const lastUpsertAt = new Map<string, number>();

export function isValidProjectId(value: unknown): value is string {
  return typeof value === "string" && PROJECT_ID_PATTERN.test(value.trim());
}

/** Normalise untrusted metadata into the shared `ProjectMeta` contract. */
export function normalizeProjectMeta(raw: unknown): ProjectMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;

  const id = typeof source.id === "string" ? source.id.trim() : "";
  if (!isValidProjectId(id)) return null;

  const name = typeof source.name === "string" ? source.name.trim().slice(0, MAX_NAME_CHARS) : "";

  const updatedAtRaw = Number(source.updatedAt);
  const updatedAt = Number.isFinite(updatedAtRaw) && updatedAtRaw > 0 ? Math.floor(updatedAtRaw) : 0;

  const durationRaw = Number(source.duration);
  const duration = Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : 0;

  const preset = PRESETS.includes(source.preset as ExportPreset)
    ? (source.preset as ExportPreset)
    : "full";

  const meta: ProjectMeta = {
    id,
    name: name || "Untitled project",
    updatedAt,
    duration,
    preset,
  };

  if (
    typeof source.thumb === "string" &&
    source.thumb.startsWith("data:image/") &&
    source.thumb.length <= MAX_THUMB_CHARS
  ) {
    meta.thumb = source.thumb;
  }

  return meta;
}

/** Build metadata from the autosave payload without touching media blobs. */
export function projectMetaFromRecord(record: unknown): ProjectMeta | null {
  if (!record || typeof record !== "object") return null;
  const source = record as Record<string, unknown>;
  const clips = Array.isArray(source.clips) ? source.clips : [];
  const duration = clips.reduce((total, clip) => {
    if (!clip || typeof clip !== "object") return total;
    const item = clip as Record<string, unknown>;
    const start = Number(item.in);
    const end = Number(item.out);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return total;
    return total + Math.max(0, end - start);
  }, 0);

  return normalizeProjectMeta({
    id: source.id ?? source.projectId,
    name: source.name ?? source.projectName,
    updatedAt: source.updatedAt,
    duration,
    preset: source.exportPreset,
  });
}

export function isNativeProjectIndexAvailable(): boolean {
  return Capacitor.isNativePlatform() && isPluginAvailable("VireonProjects");
}

function sortProjects(projects: ProjectMeta[]): ProjectMeta[] {
  return projects.slice().sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Read the native mirror. Returns an empty list on web or on bridge failure. */
export async function getNativeProjectIndex(): Promise<ProjectMeta[]> {
  if (!isNativeProjectIndexAvailable()) return [];
  try {
    const response = await callNative("VireonProjects", "getIndex", {}, { timeoutMs: 8_000 });
    const raw = Array.isArray(response?.projects) ? response.projects : [];
    const projects = raw
      .map((item: unknown) => normalizeProjectMeta(item))
      .filter((item: ProjectMeta | null): item is ProjectMeta => item !== null);
    return sortProjects(projects);
  } catch (error) {
    console.warn("[ProjectIndex] native read failed:", error);
    return [];
  }
}

/**
 * Replace the native mirror with the authoritative web list. Returns the number
 * of projects the native side accepted, or 0 when the bridge is unavailable.
 */
export async function syncNativeProjectIndex(projects: ProjectMeta[]): Promise<number> {
  if (!isNativeProjectIndexAvailable()) return 0;
  const normalized = projects
    .map((item) => normalizeProjectMeta(item))
    .filter((item: ProjectMeta | null): item is ProjectMeta => item !== null);

  try {
    const response = await callNative(
      "VireonProjects",
      "syncIndex",
      { projects: normalized },
      { timeoutMs: 8_000 }
    );
    const savedRaw = Array.isArray(response?.projects) ? response.projects : normalized;
    const saved = savedRaw
      .map((item: unknown) => normalizeProjectMeta(item))
      .filter((item: ProjectMeta | null): item is ProjectMeta => item !== null);
    const now = Date.now();
    for (const project of saved) {
      lastContentSignature.set(project.id, contentSignature(project));
      lastUpsertAt.set(project.id, now);
    }
    return saved.length;
  } catch (error) {
    console.warn("[ProjectIndex] native sync failed:", error);
    return 0;
  }
}

function contentSignature(project: ProjectMeta): string {
  return JSON.stringify({
    id: project.id,
    name: project.name,
    duration: project.duration,
    preset: project.preset,
  });
}

/**
 * Insert or update one project. Identical content is skipped, and a project
 * whose only change is `updatedAt` is written at most once every few seconds,
 * so autosave does not hammer the index file.
 */
export async function upsertNativeProject(project: ProjectMeta): Promise<boolean> {
  if (!isNativeProjectIndexAvailable()) return false;
  const normalized = normalizeProjectMeta(project);
  if (!normalized) return false;

  const signature = contentSignature(normalized);
  const now = Date.now();
  const previous = lastContentSignature.get(normalized.id);
  const previousAt = lastUpsertAt.get(normalized.id) ?? 0;
  if (previous === signature && now - previousAt < UPSERT_MIN_INTERVAL_MS) return false;

  try {
    await callNative("VireonProjects", "upsert", { project: normalized }, { timeoutMs: 8_000 });
    lastContentSignature.set(normalized.id, signature);
    lastUpsertAt.set(normalized.id, now);
    return true;
  } catch (error) {
    console.warn("[ProjectIndex] native upsert failed:", error);
    return false;
  }
}

/** Remove one project from the native mirror. */
export async function removeNativeProject(id: string): Promise<boolean> {
  if (!isNativeProjectIndexAvailable() || !isValidProjectId(id)) return false;
  try {
    const response = await callNative(
      "VireonProjects",
      "remove",
      { id: id.trim() },
      { timeoutMs: 8_000 }
    );
    lastContentSignature.delete(id.trim());
    lastUpsertAt.delete(id.trim());
    return response?.removed === true;
  } catch (error) {
    console.warn("[ProjectIndex] native remove failed:", error);
    return false;
  }
}

/** Test helper: clear the in-memory dedupe state. */
export function resetNativeProjectIndexCache(): void {
  lastContentSignature.clear();
  lastUpsertAt.clear();
}
