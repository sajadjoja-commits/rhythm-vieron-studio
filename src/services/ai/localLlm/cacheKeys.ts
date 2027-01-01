/**
 * Pure helpers mapping transformers.js cache keys back to model-relative paths.
 *
 * transformers.js asks its custom cache for either the local path
 * (`/models/<repo>/<file>`) or the remote URL
 * (`https://huggingface.co/<repo>/resolve/<rev>/<file>`). Both are mapped back
 * to the file path we verified and stored in IndexedDB.
 */

export function resolveLlmCachePath(key: string, remoteId: string): string | null {
  if (!key || !remoteId) return null;
  const normalized = String(key).split("?")[0].replace(/\\/g, "/");
  const marker = `/${remoteId}/`;
  const index = normalized.indexOf(marker);
  if (index < 0) return null;
  let rest = normalized.slice(index + marker.length);
  if (!rest) return null;
  if (rest.startsWith("resolve/") || rest.startsWith("blob/")) {
    const parts = rest.split("/");
    // <resolve|blob>/<revision>/<path...>
    if (parts.length < 3) return null;
    rest = parts.slice(2).join("/");
  }
  const cleaned = rest.replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("..")) return null;
  return cleaned;
}

export function contentTypeForModelFile(path: string): string {
  if (path.endsWith(".json") || path.endsWith(".jsonl")) return "application/json";
  if (path.endsWith(".onnx")) return "application/octet-stream";
  if (path.endsWith(".txt") || path.endsWith(".jinja")) return "text/plain";
  return "application/octet-stream";
}
