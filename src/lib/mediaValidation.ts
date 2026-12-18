/**
 * Shared media-file validation used by the picker and the media context.
 * Audio files are deliberately rejected: Vireon's media timeline only accepts
 * video and image sources.
 */

const VIDEO_EXT_RE = /\.(mp4|mov|avi|m4v|webm|mkv|3gp|ts|mts|m2ts)$/i;
const IMAGE_EXT_RE = /\.(jpg|jpeg|png|gif|webp|heic|heif|bmp|tiff|avif)$/i;

export type MediaAccept = "video" | "image" | "both";

export function classifyMediaFile(file: Pick<File, "type" | "name">): "video" | "image" | null {
  const type = (file.type || "").toLowerCase();
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("audio/")) return null;
  const name = (file.name || "").toLowerCase();
  if (VIDEO_EXT_RE.test(name)) return "video";
  if (IMAGE_EXT_RE.test(name)) return "image";
  return null;
}

export function isValidMediaFile(file: Pick<File, "type" | "name">): boolean {
  return classifyMediaFile(file) !== null;
}

/** True when the file is valid media and accepted by the picker's mode. */
export function matchesAccept(file: Pick<File, "type" | "name">, accept: MediaAccept): boolean {
  const kind = classifyMediaFile(file);
  if (!kind) return false;
  if (accept === "both") return true;
  return kind === accept;
}
