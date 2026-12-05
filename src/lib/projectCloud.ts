import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";

export interface SavedProject {
  id: string;
  name: string;
  updatedAt: number;
  ownerId?: string;
  cloudPending?: boolean;
  [key: string]: any;
}

// Only catalog assets may carry URLs. User media and native paths never leave the device.
export function projectMetadata(project: SavedProject): Json {
  const clean = (value: unknown, key = ""): Json | undefined => {
    if (["file", "thumbnail", "coverImage", "ownerId", "cloudPending", "nativePath", "nativeUri", "processedUrl", "originalUrl"].includes(key)) return undefined;
    if (value instanceof Blob) return undefined;
    if (typeof value === "string") {
      if (/^(blob:|data:|file:|content:|capacitor:)/i.test(value)) return undefined;
      if (key === "url" && !/^\/audio\/(music|sfx)\/[\w.-]+$/.test(value)) return undefined;
      return value;
    }
    if (value === null) return null;
    if (typeof value === "boolean") return value;
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (Array.isArray(value)) return value.map(item => clean(item) ?? null);
    if (value && typeof value === "object") {
      const result: Record<string, Json> = {};
      for (const [name, item] of Object.entries(value)) {
        const filtered = clean(item, name);
        if (filtered !== undefined) result[name] = filtered;
      }
      return result;
    }
    return undefined;
  };
  return clean(project) ?? {};
}

export async function projectOwner(): Promise<string | undefined> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id;
}

// Serialize writes so an older edit cannot complete after a newer edit or deletion.
let writes: Promise<unknown> = Promise.resolve();
export function saveCloudProject(project: SavedProject): Promise<boolean> {
  const job = writes.catch(() => {}).then(async () => {
    const owner = await projectOwner();
    if (!owner || owner !== project.ownerId || !navigator.onLine) return false;
    const { error } = await supabase.from("projects").upsert({
      id: project.id, user_id: owner, name: project.name,
      project_data: projectMetadata(project), updated_at: new Date(project.updatedAt).toISOString(),
      export_preset: project.exportPreset || "full", cover_image: null,
      duration: (project.clips || []).reduce((sum: number, clip: any) => sum + Math.max(0, clip.out - clip.in) / (clip.speed > 0 ? clip.speed : 1), 0),
    });
    if (error) throw error;
    return true;
  });
  writes = job;
  return job;
}

export async function listCloudProjects(): Promise<SavedProject[]> {
  const owner = await projectOwner();
  if (!owner || !navigator.onLine) return [];
  const { data, error } = await supabase.from("projects").select("id,name,project_data,updated_at").eq("user_id", owner);
  if (error) throw error;
  return (data || []).map(row => ({
    ...(row.project_data && typeof row.project_data === "object" && !Array.isArray(row.project_data) ? row.project_data : {}),
    id: row.id, name: row.name, ownerId: owner, updatedAt: Date.parse(row.updated_at),
  }));
}

export function deleteCloudProject(id: string, ownerId?: string): Promise<void> {
  const job = writes.catch(() => {}).then(async () => {
    const owner = await projectOwner();
    if (!ownerId) return;
    if (!owner || owner !== ownerId || !navigator.onLine) throw new Error("Connect to delete a synced project");
    const { error } = await supabase.from("projects").delete().eq("id", id).eq("user_id", owner);
    if (error) throw error;
  });
  writes = job;
  return job;
}

/** Missing originals are selected locally; never replace a timeline with an empty project. */
export async function selectProjectOriginals(missing: Array<{ name: string; size?: number; fileKey: string }>): Promise<Map<string, File> | null> {
  return new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file"; input.multiple = true; input.accept = "video/*,image/*,audio/*";
    input.hidden = true;
    document.body.appendChild(input);
    const finish = (result: Map<string, File> | null) => { input.remove(); resolve(result); };
    input.oncancel = () => finish(null);
    input.onchange = () => {
      const files = Array.from(input.files || []);
      const matches = new Map<string, File>();
      for (const source of missing) {
        const file = files.find(item => item.name === source.name && (!source.size || item.size === source.size));
        if (!file) { finish(null); return; }
        matches.set(source.fileKey, file);
      }
      finish(matches);
    };
    input.click();
  });
}