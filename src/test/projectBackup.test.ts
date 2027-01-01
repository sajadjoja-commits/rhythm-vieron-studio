import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  buildProjectBackup,
  serializeVieronBackup,
  backupFilename,
  importProjectBackupText,
  VIERON_BACKUP_FORMAT,
  VIERON_BACKUP_EXTENSION,
} from "@/services/projectBackup";

const mem = vi.hoisted(() => {
  const stores = new Map<string, Map<any, any>>();
  const get = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name)!;
  };
  return { stores, get };
});

vi.mock("@/lib/idbStore", () => ({
  STORE_PROJECTS: "projects",
  STORE_FILES: "files",
  STORE_TRASH: "trash",
  idbPut: vi.fn(async (store: string, key: any, val: any) => {
    mem.get(store).set(key === undefined ? val.id : key, val);
  }),
  idbGet: vi.fn(async (store: string, key: any) => mem.get(store).get(key)),
  idbAll: vi.fn(async (store: string) => Array.from(mem.get(store).values())),
  idbDel: vi.fn(async (store: string, key: any) => {
    mem.get(store).delete(key);
  }),
}));

const SOURCE_PROJECT = {

  id: "proj-source",
  name: "Backup Test",
  updatedAt: 1000,
  media: [{ id: "media-1", fileKey: "media:media-1", name: "clip.mp4" }],
  clips: [{ id: "clip-1", mediaId: "media-1", trimStart: 0, trimEnd: 5 }],
  audioTracks: [{ id: "audio-1", fileKey: "audio:audio-1", name: "music.mp3" }],
  overlays: [{ id: "overlay-1", fileKey: "overlay:overlay-1", src: "blob:old" }],
  captions: [{ id: "cap-1", text: "hello" }],
};

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

describe(".vieron project backup", () => {
  beforeEach(() => {
    mem.stores.clear();
    mem.get("projects").set(SOURCE_PROJECT.id, SOURCE_PROJECT);
    mem.get("files").set("media:media-1", new Blob(["video-bytes"], { type: "video/mp4" }));
    mem.get("files").set("audio:audio-1", new Blob(["audio-bytes"], { type: "audio/mpeg" }));
    mem.get("files").set("overlay:overlay-1", new Blob(["overlay-bytes"], { type: "image/png" }));
  });

  it("exports the project record with all media blobs and imports it as a fresh copy", async () => {
    const backup = await buildProjectBackup(SOURCE_PROJECT.id);
    expect(backup.format).toBe(VIERON_BACKUP_FORMAT);
    expect(Object.keys(backup.files).sort()).toEqual([
      "audio:audio-1",
      "media:media-1",
      "overlay:overlay-1",
    ]);
    const json = serializeVieronBackup(backup);

    const result = await importProjectBackupText(json);
    expect(result.projectId).not.toBe(SOURCE_PROJECT.id);
    expect(result.name).toBe("Backup Test");
    expect(result.restoredFiles).toBe(3);

    const imported = mem.get("projects").get(result.projectId);
    expect(imported.media).toHaveLength(1);
    expect(imported.media[0].id).not.toBe("media-1");
    expect(imported.clips[0].mediaId).toBe(imported.media[0].id);
    expect(imported.clips[0].trimEnd).toBe(5);
    expect(imported.captions).toEqual([{ id: "cap-1", text: "hello" }]);

    const restoredBlob = mem.get("files").get(imported.media[0].fileKey);
    expect(restoredBlob).toBeInstanceOf(Blob);
    expect(await readBlob(restoredBlob)).toBe("video-bytes");
    expect(await readBlob(mem.get("files").get(imported.audioTracks[0].fileKey))).toBe("audio-bytes");
    expect(await readBlob(mem.get("files").get(imported.overlays[0].fileKey))).toBe("overlay-bytes");

    // The original project and files remain untouched.
    expect(mem.get("projects").get(SOURCE_PROJECT.id)).toEqual(SOURCE_PROJECT);
    expect(await readBlob(mem.get("files").get("media:media-1"))).toBe("video-bytes");
  });

  it("rejects malformed or unrelated files without writing anything", async () => {
    await expect(importProjectBackupText("not json")).rejects.toThrow(/Invalid/);
    await expect(importProjectBackupText(JSON.stringify({ format: "other", project: {} }))).rejects.toThrow(/Invalid/);
    await expect(buildProjectBackup("missing-project")).rejects.toThrow(/not found/);
    expect(mem.get("projects").size).toBe(1);
  });

  it("builds safe portable filenames", () => {
    const name = backupFilename('My / "Project": 2026', Date.UTC(2026, 0, 2));
    expect(name.endsWith(VIERON_BACKUP_EXTENSION)).toBe(true);
    expect(name).toContain("2026-01-02");
    expect(["/", ":", "*", "?", '"'].some((ch) => name.includes(ch))).toBe(false);
  });
});
