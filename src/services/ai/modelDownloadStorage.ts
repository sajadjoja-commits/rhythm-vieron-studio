/**
 * Resumable model downloads backed by the Origin Private File System.
 *
 * A 150–1000 MB pack fetched straight into RAM cannot survive a dropped
 * connection or a backgrounded app: the download restarts from zero and the
 * peak heap is the whole model. OPFS gives us a real file to append to, so a
 * cancelled or interrupted install keeps its bytes and the next attempt resumes
 * with an HTTP `Range` request instead of starting over.
 *
 * Everything degrades to `null` when OPFS is unavailable (older WebViews,
 * private modes, tests), and the caller then uses the in-memory path.
 */

export interface ResumableDownload {
  /** Bytes already stored from a previous attempt. */
  existingBytes: number;
  append(chunk: Uint8Array): Promise<void>;
  /** Reads the stored bytes back for hash verification / install. */
  readAll(): Promise<ArrayBuffer>;
  /** Returns a Blob backed by the stored file without copying all bytes into RAM. */
  toBlob?(): Promise<Blob>;
  /** Streams the stored bytes in chunks, for incremental hashing. */
  readChunks(onChunk: (chunk: Uint8Array) => void, chunkSize?: number): Promise<void>;
  /** Flushes and closes the writer, keeping the bytes for a later resume. */
  close(): Promise<void>;
  /** Deletes the partial file. */
  discard(): Promise<void>;
}

const PART_SUFFIX = ".part";

async function getOpfsRoot(): Promise<any | null> {
  try {
    if (typeof navigator === "undefined") return null;
    const storage: any = (navigator as any).storage;
    if (!storage || typeof storage.getDirectory !== "function") return null;
    return await storage.getDirectory();
  } catch {
    return null;
  }
}

/** True when resumable OPFS downloads are usable in this runtime. */
export async function isResumableDownloadSupported(): Promise<boolean> {
  return (await getOpfsRoot()) !== null;
}

/**
 * Opens (or creates) the partial file for a model pack.
 * Returns null when OPFS cannot be used, so callers fall back to memory.
 */
export async function openResumableDownload(
  key: string,
  options?: { discardExisting?: boolean }
): Promise<ResumableDownload | null> {
  const root = await getOpfsRoot();
  if (!root) return null;

  const fileName = `${key.replace(/[^\w.-]/g, "_")}${PART_SUFFIX}`;

  try {
    if (options?.discardExisting) {
      try {
        await root.removeEntry(fileName);
      } catch {
        /* nothing to remove */
      }
    }

    const handle = await root.getFileHandle(fileName, { create: true });
    const file = await handle.getFile();
    let existingBytes = file.size;

    const writer: any = await handle.createWritable({ keepExistingData: existingBytes > 0 });
    let offset = existingBytes;
    let closed = false;

    const close = async () => {
      if (closed) return;
      closed = true;
      try {
        await writer.close();
      } catch {
        /* already closed */
      }
    };

    return {
      get existingBytes() {
        return existingBytes;
      },
      async append(chunk: Uint8Array) {
        if (closed) throw new Error("Resumable download already closed");
        // Copy because the caller may reuse its buffer.
        const data = new Uint8Array(chunk);
        await writer.write({ type: "write", position: offset, data });
        offset += data.byteLength;
        existingBytes = offset;
      },
      async readAll() {
        await close();
        const stored = await handle.getFile();
        return await stored.arrayBuffer();
      },
      async toBlob() {
        await close();
        return await handle.getFile();
      },
      async readChunks(onChunk, chunkSize = 4 * 1024 * 1024) {
        await close();
        const stored = await handle.getFile();
        let position = 0;
        while (position < stored.size) {
          const end = Math.min(stored.size, position + chunkSize);
          const slice = await stored.slice(position, end).arrayBuffer();
          onChunk(new Uint8Array(slice));
          position = end;
        }
      },
      async close() {
        await close();
      },
      async discard() {
        await close();
        try {
          await root.removeEntry(fileName);
        } catch {
          /* ignore */
        }
        existingBytes = 0;
      },
    };
  } catch {
    return null;
  }
}
