/**
 * Shared media-file validation used by the picker, upload boxes and the media
 * context. Video/image classification is shared across every upload surface so
 * files with an empty or generic MIME type still resolve through their extension.
 */

const VIDEO_EXT_RE = /\.(mp4|mov|avi|m4v|webm|mkv|3gp|ts|mts|m2ts)$/i;
const IMAGE_EXT_RE = /\.(jpg|jpeg|png|gif|webp|heic|heif|bmp|tiff|avif)$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|aac|ogg|oga|flac|opus|weba|wma|aif|aiff|m4b)$/i;

export type MediaKind = "video" | "image" | "audio";
export type MediaAccept = "video" | "image" | "both" | "audio";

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

export function isAudioFile(file: Pick<File, "type" | "name">): boolean {
  const type = (file.type || "").toLowerCase();
  if (type.startsWith("audio/")) return true;
  if (type.startsWith("video/") || type.startsWith("image/")) return false;
  return AUDIO_EXT_RE.test((file.name || "").toLowerCase());
}

export function isValidMediaFile(file: Pick<File, "type" | "name">): boolean {
  return classifyMediaFile(file) !== null;
}

export function isValidImageFile(file: Pick<File, "type" | "name">): boolean {
  return classifyMediaFile(file) === "image";
}

export function matchesMediaKind(file: Pick<File, "type" | "name">, kind: MediaKind): boolean {
  if (kind === "audio") return isAudioFile(file);
  return classifyMediaFile(file) === kind;
}

/** True when the file is valid media and accepted by the picker's mode. */
export function matchesAccept(file: Pick<File, "type" | "name">, accept: MediaAccept): boolean {
  if (accept === "audio") return isAudioFile(file);
  const kind = classifyMediaFile(file);
  if (!kind) return false;
  if (accept === "both") return true;
  return kind === accept;
}
