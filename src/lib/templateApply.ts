/**
 * Applies a published user template (style recipe + cut rhythm) to the
 * media files the current user picks. Template media itself is never carried
 * over: clips reference the user's own media ids, and overlays/audio that
 * pointed at the author's private files are dropped.
 */

import type {
  AudioTrackItem,
  Caption,
  Clip,
  FilterItem,
  OverlayItem,
  VfxItem,
} from "@/context/MediaContext";
import type { PublishedTemplate } from "@/types/template";
import { clipSimulatedSeconds } from "@/lib/templateApplyUtils";

export interface TemplateMediaInput {
  id: string;
  type: "video" | "image";
  duration: number;
}

export interface AppliedTemplateProject {
  clips: Clip[];
  captions: Caption[];
  overlays: OverlayItem[];
  audioTracks: AudioTrackItem[];
  filters: FilterItem[];
  vfx: VfxItem[];
  totalDuration: number;
  activeRatio: number;
  dropped: {
    overlays: number;
    audioTracks: number;
  };
}

const uid = (prefix: string) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

function safeScaleWindow(start: number, end: number, factor: number, total: number) {
  const s = clamp(start * factor, 0, total);
  const e = clamp(end * factor, s + 0.05, total);
  return { start: s, end: e };
}

/** Only self-contained overlays (procedural motion layers, inline SVG/data art) travel in templates. */
function isPortableOverlay(overlay: OverlayItem): boolean {
  if (overlay.type === "motion" && overlay.motion) return true;
  const url = typeof overlay.url === "string" ? overlay.url.trim() : "";
  if (!url) return false;
  return /^data:(image|video)\//i.test(url);
}

/** Bundled audio tracks use local asset paths; blob/remote/user recordings stay with their author. */
function isPortableAudio(track: AudioTrackItem): boolean {
  const url = typeof track.url === "string" ? track.url.trim() : "";
  if (!url) return false;
  const lower = url.toLowerCase();
  if (lower.startsWith("blob:") || lower.startsWith("javascript:") || lower.startsWith("vbscript:")) return false;
  if (lower.startsWith("http://") || lower.startsWith("https://")) return false;
  return true;
}

export function applyTemplateToMedia(
  template: PublishedTemplate,
  media: TemplateMediaInput[]
): AppliedTemplateProject {
  const data = template.project_data;
  const usableMedia = media.filter((m) => m.id && m.duration > 0);
  if (usableMedia.length === 0) {
    return {
      clips: [],
      captions: [],
      overlays: [],
      audioTracks: [],
      filters: [],
      vfx: [],
      totalDuration: 0,
      activeRatio: data.activeRatio ?? 0,
      dropped: { overlays: 0, audioTracks: 0 },
    };
  }

  const rawClips = Array.isArray(data.clips) ? data.clips : [];
  const slotCount = Math.max(1, rawClips.length);
  const clips: Clip[] = [];

  for (let i = 0; i < slotCount; i++) {
    const slot = rawClips[i];
    const source = usableMedia[i % usableMedia.length];
    const slotSpeed = slot && typeof slot.speed === "number" && slot.speed > 0 ? clamp(slot.speed, 0.1, 8) : 1;
    const slotSpanRaw = slot ? slot.out - slot.in : 5;
    const slotSourceSpan = Number.isFinite(slotSpanRaw) && slotSpanRaw > 0.05 ? slotSpanRaw : 5;
    const mediaDuration = Math.max(0.1, source.duration);

    let out: number;
    if (source.type === "image") {
      out = Math.max(0.1, slotSourceSpan);
    } else {
      out = Math.max(0.1, Math.min(slotSourceSpan, mediaDuration));
    }

    const base: Clip = {
      id: uid("clip"),
      mediaId: source.id,
      in: 0,
      out,
      speed: slotSpeed,
    };

    if (slot) {
      if (slot.transitionIn) base.transitionIn = { ...slot.transitionIn };
      if (slot.transitionOut) base.transitionOut = { ...slot.transitionOut };
      if (typeof slot.scale === "number") base.scale = slot.scale;
      if (typeof slot.panX === "number") base.panX = slot.panX;
      if (typeof slot.panY === "number") base.panY = slot.panY;
      if (typeof slot.flipH === "boolean") base.flipH = slot.flipH;
      if (typeof slot.flipV === "boolean") base.flipV = slot.flipV;
      if (typeof slot.rotation === "number") base.rotation = slot.rotation;
      if (typeof slot.opacity === "number") base.opacity = slot.opacity;
      if (typeof slot.volume === "number") base.volume = slot.volume;
      if (slot.cropW && slot.cropH && slot.cropW > 0 && slot.cropH > 0) {
        base.cropX = slot.cropX;
        base.cropY = slot.cropY;
        base.cropW = slot.cropW;
        base.cropH = slot.cropH;
      }
    }
    clips.push(base);
  }

  // Extra user media beyond the template slots keeps the template look with a
  // simple alternating transition copied from the last slot.
  for (let i = slotCount; i < usableMedia.length; i++) {
    const source = usableMedia[i];
    const lastSlot = rawClips[rawClips.length - 1];
    const out = source.type === "image" ? 5 : Math.max(0.1, Math.min(5, source.duration));
    const extra: Clip = {
      id: uid("clip"),
      mediaId: source.id,
      in: 0,
      out,
      speed: lastSlot?.speed && lastSlot.speed > 0 ? clamp(lastSlot.speed, 0.1, 8) : 1,
      transitionIn: lastSlot?.transitionIn
        ? { ...lastSlot.transitionIn }
        : { type: "fade", duration: 0.4 },
      ...(lastSlot?.transitionOut ? { transitionOut: { ...lastSlot.transitionOut } } : {}),
    };
    clips.push(extra);
  }

  const totalDuration = clips.reduce((sum, c) => sum + clipSimulatedSeconds(c), 0);
  const oldDuration = data.totalDuration > 0 ? data.totalDuration : totalDuration;
  const factor = totalDuration > 0 && oldDuration > 0 ? totalDuration / oldDuration : 1;

  const filters: FilterItem[] = (Array.isArray(data.filters) ? data.filters : []).map((f) => {
    const win = safeScaleWindow(f.start, f.end, factor, totalDuration);
    return { ...f, id: uid("flt"), ...win };
  });

  const vfx: VfxItem[] = (Array.isArray(data.vfx) ? data.vfx : []).map((v) => {
    const win = safeScaleWindow(v.start, v.end, factor, totalDuration);
    return { ...v, id: uid("vfx"), ...win };
  });

  const captions: Caption[] = data.allowTextEditing !== false
    ? (Array.isArray(data.captions) ? data.captions : []).map((c) => {
        const win = safeScaleWindow(c.start, c.end, factor, totalDuration);
        return { ...c, id: uid("cap"), ...win };
      })
    : [];

  let droppedOverlays = 0;
  const overlays: OverlayItem[] = [];
  for (const o of Array.isArray(data.overlays) ? data.overlays : []) {
    if (!isPortableOverlay(o)) {
      droppedOverlays++;
      continue;
    }
    const win = safeScaleWindow(o.start, o.end, factor, totalDuration);
    const next: OverlayItem = {
      ...o,
      id: uid("ovl"),
      ...win,
      file: undefined,
    };
    overlays.push(next);
  }

  let droppedAudio = 0;
  const audioTracks: AudioTrackItem[] = [];
  for (const a of Array.isArray(data.audioTracks) ? data.audioTracks : []) {
    if (!isPortableAudio(a)) {
      droppedAudio++;
      continue;
    }
    const duration = clamp(a.duration * factor, 0.1, totalDuration);
    const start = clamp(a.start * factor, 0, Math.max(0, totalDuration - 0.1));
    audioTracks.push({
      ...a,
      id: uid("aud"),
      url: a.url,
      file: undefined,
      start,
      offset: 0,
      duration,
      sourceDuration: Math.max(duration, a.sourceDuration || duration),
    });
  }

  return {
    clips,
    captions,
    overlays,
    audioTracks,
    filters,
    vfx,
    totalDuration,
    activeRatio: data.activeRatio ?? 0,
    dropped: { overlays: droppedOverlays, audioTracks: droppedAudio },
  };
}
