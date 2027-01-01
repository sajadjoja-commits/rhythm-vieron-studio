/**
 * IndexedDB storage for verified local LLM files.
 *
 * Files are staged first, then committed atomically to the `files` store. The
 * dedicated inference worker reads the same store through a small offline
 * cache adapter, so weights never pass through a network fetch during load.
 */

import { openDB, type IDBPDatabase } from "idb";

export const LOCAL_LLM_DB_NAME = "vieron_local_llm_v1";
const DB_VERSION = 2;
const FILES_STORE = "files";
const STAGING_STORE = "staging";
const META_STORE = "meta";

export interface StoredLlmFileRecord {
  key: string;
  modelId: string;
  path: string;
  blob: Blob;
  size: number;
  sha256: string;
}

function recordKey(modelId: string, path: string): string {
  return `${modelId}/${path}`;
}

let dbPromise: Promise<IDBPDatabase | null> | null = null;

async function getDb(): Promise<IDBPDatabase | null> {
  if (typeof indexedDB === "undefined") return null;
  if (!dbPromise) {
    dbPromise = openDB(LOCAL_LLM_DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(FILES_STORE)) {
          db.createObjectStore(FILES_STORE, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(STAGING_STORE)) {
          db.createObjectStore(STAGING_STORE, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE, { keyPath: "id" });
        }
      },
    }).catch(() => null);
  }
  return dbPromise;
}

export async function putLlmStagedFile(record: StoredLlmFileRecord): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("IndexedDB is unavailable for local LLM storage");
  await db.put(STAGING_STORE, record);
}

export async function getLlmStagedFile(
  modelId: string,
  path: string
): Promise<StoredLlmFileRecord | null> {
  const db = await getDb();
  if (!db) return null;
  const record = (await db.get(STAGING_STORE, recordKey(modelId, path))) as
    | StoredLlmFileRecord
    | undefined;
  return record ?? null;
}

export async function deleteLlmStagedFile(modelId: string, path: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.delete(STAGING_STORE, recordKey(modelId, path));
}

/** Copy verified staged files into the live store; caller persists meta only after this resolves. */
export async function commitLlmStagedFiles(modelId: string, paths: string[]): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("IndexedDB is unavailable for local LLM storage");
  const tx = db.transaction([STAGING_STORE, FILES_STORE], "readwrite");
  const staging = tx.objectStore(STAGING_STORE);
  const files = tx.objectStore(FILES_STORE);
  try {
    for (const path of paths) {
      const key = recordKey(modelId, path);
      const record = (await staging.get(key)) as StoredLlmFileRecord | undefined;
      if (!record) throw new Error(`Missing staged file: ${path}`);
      await files.put(record);
      await staging.delete(key);
    }
    await tx.done;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* already aborted */
    }
    throw error;
  }
}

export async function readLlmFileBlob(modelId: string, path: string): Promise<Blob | null> {
  const db = await getDb();
  if (!db) return null;
  const record = (await db.get(FILES_STORE, recordKey(modelId, path))) as
    | StoredLlmFileRecord
    | undefined;
  if (!record || !record.blob) return null;
  return record.blob;
}

export async function readLlmFileRecord(
  modelId: string,
  path: string
): Promise<StoredLlmFileRecord | null> {
  const db = await getDb();
  if (!db) return null;
  const record = (await db.get(FILES_STORE, recordKey(modelId, path))) as
    | StoredLlmFileRecord
    | undefined;
  return record ?? null;
}

export async function listLlmStoredPaths(modelId: string): Promise<string[]> {
  const db = await getDb();
  if (!db) return [];
  const keys = (await db.getAllKeys(FILES_STORE)) as string[];
  const prefix = `${modelId}/`;
  return keys.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
}

export async function deleteLlmModelFiles(modelId: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const tx = db.transaction([FILES_STORE, STAGING_STORE], "readwrite");
  const prefix = `${modelId}/`;
  for (const storeName of [FILES_STORE, STAGING_STORE]) {
    const store = tx.objectStore(storeName);
    const keys = (await store.getAllKeys()) as string[];
    for (const key of keys) {
      if (typeof key === "string" && key.startsWith(prefix)) {
        await store.delete(key);
      }
    }
  }
  await tx.done;
}

/** Delete only staged files (used when resetting a failed install). */
export async function clearLlmStagedFiles(modelId: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const tx = db.transaction(STAGING_STORE, "readwrite");
  const store = tx.objectStore(STAGING_STORE);
  const keys = (await store.getAllKeys()) as string[];
  const prefix = `${modelId}/`;
  for (const key of keys) {
    if (typeof key === "string" && key.startsWith(prefix)) {
      await store.delete(key);
    }
  }
  await tx.done;
}

export async function getLlmMeta(modelId: string): Promise<any | null> {
  const db = await getDb();
  if (!db) return null;
  const value = await db.get(META_STORE, modelId);
  return value ?? null;
}

export async function putLlmMeta(meta: any): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("IndexedDB is unavailable for local LLM metadata");
  await db.put(META_STORE, meta);
}

export async function deleteLlmMeta(modelId: string): Promise<void> {
  const db = await getDb();
  if (!db) return;
  await db.delete(META_STORE, modelId);
}

export function __resetLocalLlmIdbForTests(): void {
  dbPromise = null;
}
