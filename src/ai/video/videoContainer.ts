/**
 * Video container format gate.
 *
 * Decides which local pipeline can safely decode a clip:
 * - MP4 / MOV (ISO BMFF) -> WebCodecs hardware decoder (with bounded timeouts)
 * - WebM / MKV (EBML) and unknown containers -> sequential local extractor + local FFmpeg encoder
 *
 * Detection sniffs file magic bytes first, then falls back to MIME type / file extension.
 */

export type VideoContainerKind = "mp4" | "webm" | "unknown";

const EBML_MAGIC = [0x1a, 0x45, 0xdf, 0xa3];
const ISO_BOX_TYPES = new Set(["ftyp", "moov", "mdat", "wide", "free", "skip", "pnot"]);

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let i = start; i < start + length && i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function classifyHeader(header: Uint8Array | null, mime: string, name: string): VideoContainerKind {
  if (header && header.length >= 4) {
    if (
      header[0] === EBML_MAGIC[0] &&
      header[1] === EBML_MAGIC[1] &&
      header[2] === EBML_MAGIC[2] &&
      header[3] === EBML_MAGIC[3]
    ) {
      return "webm";
    }
  }
  if (header && header.length >= 8) {
    const boxType = ascii(header, 4, 4);
    if (ISO_BOX_TYPES.has(boxType)) {
      return "mp4";
    }
  }

  const normalizedMime = (mime || "").toLowerCase();
  if (/webm|x-matroska|matroska/.test(normalizedMime)) return "webm";
  if (/mp4|quicktime|m4v/.test(normalizedMime)) return "mp4";

  const normalizedName = (name || "").toLowerCase().split(/[?#]/)[0];
  if (/\.(webm|mkv)$/.test(normalizedName)) return "webm";
  if (/\.(mp4|mov|m4v)$/.test(normalizedName)) return "mp4";

  return "unknown";
}

function decodeDataUrlHeader(dataUrl: string): { header: Uint8Array | null; mime: string } {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return { header: null, mime: "" };
  const meta = dataUrl.slice(0, comma);
  const mime = meta.slice(5).split(";")[0] || "";
  if (!/;base64/i.test(meta)) return { header: null, mime };
  try {
    const payload = dataUrl.slice(comma + 1, comma + 1 + 160).replace(/[^A-Za-z0-9+/=]/g, "");
    const safeLength = Math.floor(payload.length / 4) * 4;
    if (safeLength <= 0) return { header: null, mime };
    const binary = atob(payload.slice(0, safeLength));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return { header: bytes, mime };
  } catch {
    return { header: null, mime };
  }
}

async function readUrlHeader(url: string): Promise<Uint8Array | null> {
  try {
    const response = await fetch(url, { headers: { Range: "bytes=0-63" } });
    if (!response.ok && response.status !== 206) return null;

    // Prefer streaming only the first chunk so large local clips are not fully buffered.
    const reader = (response as any).body?.getReader?.();
    if (reader) {
      try {
        const chunk = await reader.read();
        const value: Uint8Array | undefined = chunk?.value;
        return value ? value.slice(0, 64) : null;
      } finally {
        try {
          await reader.cancel();
        } catch {}
      }
    }
    const buffer = await response.arrayBuffer();
    return new Uint8Array(buffer, 0, Math.min(64, buffer.byteLength)).slice();
  } catch {
    return null;
  }
}

export async function detectVideoContainer(input: string | Blob | File): Promise<VideoContainerKind> {
  let header: Uint8Array | null = null;
  let mime = "";
  let name = "";

  try {
    if (typeof input !== "string") {
      mime = input.type || "";
      name = (input as File).name || "";
      const buffer = await input.slice(0, 64).arrayBuffer();
      header = new Uint8Array(buffer);
    } else {
      const trimmed = input.trim();
      if (trimmed.startsWith("data:")) {
        const decoded = decodeDataUrlHeader(trimmed);
        header = decoded.header;
        mime = decoded.mime;
      } else {
        try {
          name = new URL(trimmed, typeof location !== "undefined" ? location.href : "http://localhost").pathname;
        } catch {}
        header = await readUrlHeader(trimmed);
      }
    }
  } catch {
    // Fall through to mime/extension hints
  }

  return classifyHeader(header, mime, name);
}

/** WebCodecs hardware decode is only attempted for ISO BMFF (MP4/MOV) containers. */
export function isWebCodecsDecodeContainer(kind: VideoContainerKind): boolean {
  return kind === "mp4";
}

/** WebM/MKV/unknown inputs use the local FFmpeg software encoder path only. */
export function requiresLocalFfmpegEncoder(kind: VideoContainerKind): boolean {
  return kind !== "mp4";
}
