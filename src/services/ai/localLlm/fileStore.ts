/**
 * Injectable file-store façade for the local LLM lifecycle.
 *
 * The production store uses IndexedDB (idbStore.ts). Tests can swap in the
 * in-memory implementation below without touching the persistence layer.
 */

import { createSHA256 } from "hash-wasm";
import {
  clearLlmStagedFiles,
  commitLlmStagedFiles,
  deleteLlmMeta,
  deleteLlmModelFiles,
  deleteLlmStagedFile,
  getLlmMeta,
  getLlmStagedFile,
  putLlmMeta,
  putLlmStagedFile,
  readLlmFileRecord,
  type StoredLlmFileRecord,
} from "./idbStore";
import type { LocalLlmMeta } from "./types";

export type { StoredLlmFileRecord };

export interface LocalLlmFileStore {
  getStaged(modelId: string, path: string): Promise<StoredLlmFileRecord | null>;
  putStaged(record: StoredLlmFileRecord): Promise<void>;
  deleteStaged(modelId: string, path: string): Promise<void>;
  clearStaged(modelId: string): Promise<void>;
  commit(modelId: string, paths: string[]): Promise<void>;
  readRecord(modelId: string, path: string): Promise<StoredLlmFileRecord | null>;
  deleteModel(modelId: string): Promise<void>;
  getMeta(modelId: string): Promise<LocalLlmMeta | null>;
  putMeta(meta: LocalLlmMeta): Promise<void>;
  deleteMeta(modelId: string): Promise<void>;
}

const indexedDbFileStore: LocalLlmFileStore = {
  getStaged: getLlmStagedFile,
  putStaged: putLlmStagedFile,
  deleteStaged: deleteLlmStagedFile,
  clearStaged: clearLlmStagedFiles,
  commit: commitLlmStagedFiles,
  readRecord: readLlmFileRecord,
  deleteModel: deleteLlmModelFiles,
  getMeta: getLlmMeta,
  putMeta: putLlmMeta,
  deleteMeta: deleteLlmMeta,
};

export function createMemoryLlmFileStore(): LocalLlmFileStore {
  const files = new Map<string, StoredLlmFileRecord>();
  const staged = new Map<string, StoredLlmFileRecord>();
  const metas = new Map<string, LocalLlmMeta>();
  const keyOf = (modelId: string, path: string) => `${modelId}/${path}`;
  return {
    async getStaged(modelId, path) {
      return staged.get(keyOf(modelId, path)) ?? null;
    },
    async putStaged(record) {
      staged.set(record.key, record);
    },
    async deleteStaged(modelId, path) {
      staged.delete(keyOf(modelId, path));
    },
    async clearStaged(modelId) {
      for (const key of Array.from(staged.keys())) {
        if (key.startsWith(`${modelId}/`)) staged.delete(key);
      }
    },
    async commit(modelId, paths) {
      for (const path of paths) {
        const key = keyOf(modelId, path);
        const record = staged.get(key);
        if (!record) throw new Error(`Missing staged file: ${path}`);
        files.set(key, record);
        staged.delete(key);
      }
    },
    async readRecord(modelId, path) {
      return files.get(keyOf(modelId, path)) ?? null;
    },
    async deleteModel(modelId) {
      for (const store of [files, staged]) {
        for (const key of Array.from(store.keys())) {
          if (key.startsWith(`${modelId}/`)) store.delete(key);
        }
      }
    },
    async getMeta(modelId) {
      const meta = metas.get(modelId);
      return meta ? { ...meta, files: meta.files.map((f) => ({ ...f })) } : null;
    },
    async putMeta(meta) {
      metas.set(meta.id, { ...meta, files: meta.files.map((f) => ({ ...f })) });
    },
    async deleteMeta(modelId) {
      metas.delete(modelId);
    },
  };
}

let activeFileStore: LocalLlmFileStore = indexedDbFileStore;

export function getLocalLlmFileStore(): LocalLlmFileStore {
  return activeFileStore;
}

export function setLocalLlmFileStore(store: LocalLlmFileStore): void {
  activeFileStore = store;
}

export function resetLocalLlmFileStore(): void {
  activeFileStore = indexedDbFileStore;
}

export async function readBlobBytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof (blob as any).arrayBuffer === "function") {
    return await (blob as any).arrayBuffer();
  }
  if (typeof FileReader !== "undefined") {
    return await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error ?? new Error("Failed to read blob"));
      reader.readAsArrayBuffer(blob);
    });
  }
  return await new Response(blob).arrayBuffer();
}

/** Stream a Blob through hash-wasm so large model files are never copied at once. */
export async function hashBlobSha256(blob: Blob): Promise<string> {
  const hasher = await createSHA256();
  hasher.init();
  const stream = (blob as any).stream as (() => ReadableStream<Uint8Array>) | undefined;
  if (typeof stream === "function") {
    const reader = stream.call(blob).getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) hasher.update(value);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        /* ignore */
      }
    }
  } else {
    hasher.update(new Uint8Array(await readBlobBytes(blob)));
  }
  return hasher.digest("hex");
}
