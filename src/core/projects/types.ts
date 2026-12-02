/**
 * Vireon Shared Core — Project model
 * ==================================
 *
 * Stable project metadata shared by the project list (Web and, later, the
 * Android launcher) without importing React or IndexedDB.
 *
 * Persistence stays in `src/context/MediaContext.tsx` for now; moving it behind
 * a repository interface is the next slice and must not change this shape.
 */

export type ExportPreset = "reels-15" | "reels-30" | "reels-60" | "story-60" | "full";

export interface ProjectMeta {
  id: string;
  name: string;
  updatedAt: number;
  duration: number;
  preset: ExportPreset;
  thumb?: string;
  coverImage?: string | null;
}

/** A stored media reference, independent of the browser Blob implementation. */
export interface ProjectMediaRef {
  id: string;
  fileKey: string;
  type: "video" | "image";
  name: string;
  mime: string;
  size: number;
  duration: number;
}

/** Minimal persistence envelope understood by both UIs. */
export interface ProjectRecord {
  id: string;
  name: string;
  exportPreset: ExportPreset;
  updatedAt?: number;
  media?: ProjectMediaRef[];
  [key: string]: unknown;
}
