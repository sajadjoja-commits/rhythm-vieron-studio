/**
 * Smart / published templates — fully local.
 *
 * Templates are stored in IndexedDB (`templates` store) and their view/use
 * counters in the `counters` store. There is no server: publishing keeps the
 * template on the device, and the share helpers export/import a portable JSON
 * file so a template can move between devices without any network call.
 */

import { PublishedTemplate, EditableProjectData } from "@/types/template";
import {
  STORE_TEMPLATES,
  STORE_COUNTERS,
  idbPut,
  idbGet,
  idbAll,
  idbDel,
} from "@/lib/idbStore";
import { getLocalCreatorName } from "@/lib/localProfile";

const LEGACY_LOCAL_STORAGE_KEY = "vireon_published_templates_v1";
const VIEWED_SESSION_PREFIX = "vireon_tpl_viewed_";
const LOCAL_USER_ID = "local-device";

export interface PublishTemplateResult extends PublishedTemplate {
  template: PublishedTemplate;
  /** True when the template was persisted to the local database. */
  saved: boolean;
  /** Kept for older callers; always undefined because nothing is remote. */
  remoteError?: string;
}

interface TemplateCounter {
  id: string;
  views: number;
  uses: number;
}

const MAX_TEMPLATE_ID_LENGTH = 120;
const MAX_TITLE_LENGTH = 160;
const MAX_CLIPS = 400;
const MAX_CAPTIONS = 300;
const MAX_OVERLAYS = 200;
const MAX_AUDIO_TRACKS = 60;
const MAX_FILTERS = 60;
const MAX_VFX = 60;
const MAX_MEDIA_ITEMS = 200;
const MAX_PROJECT_DURATION_SEC = 3600;

/** URLs inside an imported file may not carry executable schemes. */
function isSafeMediaUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 2_000_000) return false;
  const lower = value.trim().toLowerCase();
  if (lower.startsWith("javascript:") || lower.startsWith("vbscript:")) return false;
  if (lower.startsWith("data:") && !lower.startsWith("data:image/") && !lower.startsWith("data:audio/") && !lower.startsWith("data:video/")) {
    return false;
  }
  return true;
}

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/**
 * Bounds an untrusted `project_data` blob so a hand-edited or hostile template
 * file cannot flood the editor with unbounded clips, non-numeric ranges or
 * executable URLs.
 */
function sanitizeProjectData(raw: any): EditableProjectData {
  const src = raw && typeof raw === "object" ? raw : {};
  const list = (value: unknown, cap: number): any[] =>
    Array.isArray(value) ? value.filter((item) => item && typeof item === "object").slice(0, cap) : [];
  const safeUrl = (value: unknown): string => (isSafeMediaUrl(value) ? value : "");

  return {
    clips: list(src.clips, MAX_CLIPS)
      .filter((c) => typeof c.mediaId === "string" && c.mediaId.length > 0)
      .map((c) => ({
        ...c,
        mediaId: String(c.mediaId ?? ""),
        in: Math.max(0, finiteNumber(c.in)),
        out: Math.max(0, finiteNumber(c.out)),
        speed: Math.min(8, Math.max(0.1, finiteNumber(c.speed, 1))),
      })),
    captions: list(src.captions, MAX_CAPTIONS).map((c) => ({
      ...c,
      start: Math.max(0, finiteNumber(c.start)),
      end: Math.max(0, finiteNumber(c.end)),
    })),
    overlays: list(src.overlays, MAX_OVERLAYS).map((o) => ({
      ...o,
      url: safeUrl(o.url),
      start: Math.max(0, finiteNumber(o.start)),
      end: Math.max(0, finiteNumber(o.end)),
    })),
    audioTracks: list(src.audioTracks, MAX_AUDIO_TRACKS).map((a) => ({
      ...a,
      url: safeUrl(a.url),
      start: Math.max(0, finiteNumber(a.start)),
      duration: Math.max(0, finiteNumber(a.duration)),
    })),
    filters: list(src.filters, MAX_FILTERS).map((f) => ({
      ...f,
      start: Math.max(0, finiteNumber(f.start)),
      end: Math.max(0, finiteNumber(f.end)),
      intensity: Math.min(1, Math.max(0, finiteNumber(f.intensity, 0.5))),
    })),
    vfx: list(src.vfx, MAX_VFX).map((v) => ({
      ...v,
      start: Math.max(0, finiteNumber(v.start)),
      end: Math.max(0, finiteNumber(v.end)),
      intensity: Math.min(1, Math.max(0, finiteNumber(v.intensity, 0.5))),
    })),
    totalDuration: Math.min(MAX_PROJECT_DURATION_SEC, Math.max(0, finiteNumber(src.totalDuration))),
    activeRatio: typeof src.activeRatio === "number" && Number.isFinite(src.activeRatio) ? src.activeRatio : undefined,
    exportPreset: src.exportPreset,
    allowTextEditing: src.allowTextEditing === true,
    allowMusicMuting: src.allowMusicMuting === true,
    mediaItems: list(src.mediaItems, MAX_MEDIA_ITEMS)
      .map((m) => ({
        id: String(m.id ?? ""),
        url: safeUrl(m.url),
        type: m.type === "image" ? ("image" as const) : ("video" as const),
        name: String(m.name ?? "").slice(0, 200),
      }))
      .filter((m) => m.id.length > 0 && m.url.length > 0),
  };
}

function normaliseTemplate(raw: any): PublishedTemplate | null {
  if (!raw || typeof raw !== "object" || !raw.id) return null;
  return {
    id: String(raw.id).slice(0, MAX_TEMPLATE_ID_LENGTH),
    user_id: typeof raw.user_id === "string" ? raw.user_id.slice(0, MAX_TEMPLATE_ID_LENGTH) : LOCAL_USER_ID,
    title: typeof raw.title === "string" ? raw.title.slice(0, MAX_TITLE_LENGTH) : "Untitled Template",
    hashtags: Array.isArray(raw.hashtags)
      ? raw.hashtags.filter((tag: unknown) => typeof tag === "string").map((tag: string) => tag.slice(0, 40)).slice(0, 5)
      : [],
    cover_url: isSafeMediaUrl(raw.cover_url) ? raw.cover_url : "",
    creator_name: typeof raw.creator_name === "string" ? raw.creator_name.slice(0, 80) : "Vireon Creator",
    creator_email: typeof raw.creator_email === "string" ? raw.creator_email.slice(0, 160) : "",
    created_at: typeof raw.created_at === "string" ? raw.created_at : new Date().toISOString(),
    views_count: Number.isFinite(raw.views_count) ? Number(raw.views_count) : 0,
    uses_count: Number.isFinite(raw.uses_count) ? Number(raw.uses_count) : 0,
    project_data: sanitizeProjectData(raw.project_data),
  };
}

/** Move templates saved by older versions out of localStorage exactly once. */
let migrated = false;
async function migrateLegacyTemplates(): Promise<void> {
  if (migrated) return;
  migrated = true;
  try {
    if (typeof localStorage === "undefined") return;
    const raw = localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        const template = normaliseTemplate(item);
        if (template) await idbPut(STORE_TEMPLATES, undefined, template);
      }
    }
    localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
  } catch {
    // A corrupt legacy cache must never block the app from starting.
  }
}

async function getCounter(id: string): Promise<TemplateCounter> {
  const existing = await idbGet<TemplateCounter>(STORE_COUNTERS, id);
  return existing || { id, views: 0, uses: 0 };
}

async function writeCounter(counter: TemplateCounter): Promise<void> {
  await idbPut(STORE_COUNTERS, undefined, counter);
}

export async function incrementTemplateViews(templateId: string): Promise<boolean> {
  if (!templateId) return false;
  const sessionKey = `${VIEWED_SESSION_PREFIX}${templateId}`;
  try {
    if (typeof sessionStorage !== "undefined" && sessionStorage.getItem(sessionKey) === "1") {
      return false;
    }
    const counter = await getCounter(templateId);
    counter.views += 1;
    await writeCounter(counter);
    if (typeof sessionStorage !== "undefined") sessionStorage.setItem(sessionKey, "1");
    return true;
  } catch {
    return false;
  }
}

export async function incrementTemplateUses(templateId: string): Promise<boolean> {
  if (!templateId) return false;
  try {
    const counter = await getCounter(templateId);
    counter.uses += 1;
    await writeCounter(counter);
    return true;
  } catch {
    return false;
  }
}

export async function publishTemplate(
  title: string,
  hashtags: string[],
  coverUrl: string,
  projectData: EditableProjectData
): Promise<PublishTemplateResult> {
  const template: PublishedTemplate = {
    id: `tpl_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
    user_id: LOCAL_USER_ID,
    title: title.trim() || "Untitled Template",
    hashtags: hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).slice(0, 5),
    cover_url: coverUrl || "",
    creator_name: getLocalCreatorName(),
    created_at: new Date().toISOString(),
    views_count: 0,
    uses_count: 0,
    project_data: projectData,
  };

  await idbPut(STORE_TEMPLATES, undefined, template);
  await writeCounter({ id: template.id, views: 0, uses: 0 });

  return { ...template, template, saved: true };
}

export async function fetchPublishedTemplates(): Promise<PublishedTemplate[]> {
  await migrateLegacyTemplates();
  try {
    const templates = await idbAll<PublishedTemplate>(STORE_TEMPLATES);
    const counters = new Map((await idbAll<TemplateCounter>(STORE_COUNTERS)).map((c) => [c.id, c]));
    return templates
      .map((tpl) => {
        const counter = counters.get(tpl.id);
        return {
          ...tpl,
          views_count: counter ? counter.views : tpl.views_count || 0,
          uses_count: counter ? counter.uses : tpl.uses_count || 0,
        };
      })
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  } catch {
    return [];
  }
}

export async function fetchTemplateById(id: string): Promise<PublishedTemplate | null> {
  await migrateLegacyTemplates();
  if (!id) return null;
  try {
    const template = await idbGet<PublishedTemplate>(STORE_TEMPLATES, id);
    if (!template) return null;
    const counter = await getCounter(id);
    await incrementTemplateViews(id);
    return {
      ...template,
      views_count: counter.views,
      uses_count: counter.uses,
    };
  } catch {
    return null;
  }
}

export async function deletePublishedTemplate(id: string): Promise<boolean> {
  if (!id) return false;
  try {
    await idbDel(STORE_TEMPLATES, id);
    await idbDel(STORE_COUNTERS, id);
    return true;
  } catch {
    return false;
  }
}

/**
 * Build a deep link to a template saved in this device's IndexedDB.
 * The template record never leaves the device, so the link resolves only in
 * the same browser; portable sharing uses `exportTemplateToJson`.
 */
export function generateTemplateShareUrl(templateId: string): string {
  const envUrl = import.meta.env.VITE_PUBLIC_WEB_URL;
  const origin =
    typeof envUrl === "string" && envUrl.trim().length > 0
      ? envUrl.trim()
      : typeof window !== "undefined"
        ? window.location.origin
        : "";
  const base = origin.replace(/\/+$/, "");
  return `${base}/?templateId=${encodeURIComponent(templateId)}`;
}

/** Serialise a template into a portable file that can be shared offline. */
export function exportTemplateToJson(template: PublishedTemplate): string {
  return JSON.stringify({ format: "vireon-template", version: 1, template }, null, 2);
}

/** Parse and persist a template file produced by `exportTemplateToJson`. */
export async function importTemplateFromJson(text: string): Promise<PublishedTemplate> {
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Invalid template file");
  }
  const candidate = parsed?.template ?? parsed;
  const template = normaliseTemplate(candidate);
  if (!template) throw new Error("Invalid template file");
  // Keep the id stable when updating the same template, otherwise mint a new
  // one so two templates with the same id never overwrite each other.
  const existing = await idbGet<PublishedTemplate>(STORE_TEMPLATES, template.id);
  if (existing && existing.created_at === template.created_at) {
    template.id = `tpl_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  }
  await idbPut(STORE_TEMPLATES, undefined, template);
  return template;
}
