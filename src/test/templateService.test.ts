import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  generateTemplateShareUrl,
  publishTemplate,
  fetchPublishedTemplates,
  fetchTemplateById,
  incrementTemplateViews,
  incrementTemplateUses,
  deletePublishedTemplate,
  importTemplateFromJson,
  exportTemplateToJson,
} from "@/services/templateService";
import type { EditableProjectData } from "@/types/template";

const mem = vi.hoisted(() => {
  const stores = new Map<string, Map<any, any>>();
  const get = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name)!;
  };
  return { stores, get };
});

vi.mock("@/lib/idbStore", () => ({
  STORE_TEMPLATES: "templates",
  STORE_COUNTERS: "counters",
  idbPut: vi.fn(async (store: string, key: any, val: any) => {
    mem.get(store).set(key === undefined ? val.id : key, val);
  }),
  idbGet: vi.fn(async (store: string, key: any) => mem.get(store).get(key)),
  idbAll: vi.fn(async (store: string) => Array.from(mem.get(store).values())),
  idbDel: vi.fn(async (store: string, key: any) => {
    mem.get(store).delete(key);
  }),
}));

const sampleProjectData: EditableProjectData = {
  clips: [],
  captions: [],
  overlays: [],
  audioTracks: [],
  filters: [],
  vfx: [],
  totalDuration: 15,
  allowTextEditing: true,
  allowMusicMuting: true,
};

describe("templateService (local database)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    localStorage.clear();
    sessionStorage.clear();
    mem.stores.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("builds a share URL from the configured public origin", () => {
    vi.stubEnv("VITE_PUBLIC_WEB_URL", "https://custom.vireon.app///");
    expect(generateTemplateShareUrl("tpl_999")).toBe("https://custom.vireon.app/?templateId=tpl_999");
  });

  it("falls back to the current origin when no public URL is configured", () => {
    vi.stubEnv("VITE_PUBLIC_WEB_URL", "");
    const url = generateTemplateShareUrl("tpl_abc 123");
    expect(url).toContain("/?templateId=tpl_abc%20123");
    expect(url.startsWith(window.location.origin)).toBe(true);
  });

  it("publishes to IndexedDB and reports saved:true", async () => {
    const result = await publishTemplate("My Test Template", ["vireon", "#cut"], "", sampleProjectData);

    expect(result.saved).toBe(true);
    expect(result.template.title).toBe("My Test Template");
    expect(result.template.hashtags).toEqual(["#vireon", "#cut"]);
    expect(result.template.user_id).toBe("local-device");

    const all = await fetchPublishedTemplates();
    expect(all).toHaveLength(1);
    expect(all[0].id).toBe(result.id);
  });

  it("counts unique views per session and every use", async () => {
    const template = await publishTemplate("Counted", [], "", sampleProjectData);

    expect(await incrementTemplateViews(template.id)).toBe(true);
    expect(await incrementTemplateViews(template.id)).toBe(false);
    expect(await incrementTemplateUses(template.id)).toBe(true);
    expect(await incrementTemplateUses(template.id)).toBe(true);

    const fetched = await fetchTemplateById(template.id);
    expect(fetched?.views_count).toBe(1);
    expect(fetched?.uses_count).toBe(2);
  });

  it("deletes a template and its counter", async () => {
    const template = await publishTemplate("To Delete", [], "", sampleProjectData);
    expect(await deletePublishedTemplate(template.id)).toBe(true);
    expect(await fetchTemplateById(template.id)).toBeNull();
  });

  it("round-trips a template through a portable JSON file", async () => {
    const template = await publishTemplate("Portable", ["#vireon"], "", sampleProjectData);
    const json = exportTemplateToJson(template.template);
    const imported = await importTemplateFromJson(json);
    expect(imported.title).toBe("Portable");
    expect(await fetchPublishedTemplates()).toHaveLength(2);
  });

  it("rejects an invalid template file", async () => {
    await expect(importTemplateFromJson("not json")).rejects.toThrow("Invalid template file");
    await expect(importTemplateFromJson(JSON.stringify({ nope: true }))).rejects.toThrow(
      "Invalid template file"
    );
  });
});
