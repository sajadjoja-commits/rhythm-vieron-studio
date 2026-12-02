import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  callNative: vi.fn(),
  isPluginAvailable: vi.fn(),
  isNativePlatform: vi.fn(),
}));

vi.mock("@/lib/native", () => ({
  Capacitor: { isNativePlatform: mocks.isNativePlatform },
  isPluginAvailable: mocks.isPluginAvailable,
  callNative: mocks.callNative,
}));

import {
  getNativeProjectIndex,
  isNativeProjectIndexAvailable,
  normalizeProjectMeta,
  projectMetaFromRecord,
  removeNativeProject,
  resetNativeProjectIndexCache,
  syncNativeProjectIndex,
  upsertNativeProject,
} from "@/services/platform/NativeProjectIndex";
import type { ProjectMeta } from "@/core/projects/types";

const meta = (overrides: Partial<ProjectMeta> = {}): ProjectMeta => ({
  id: "1700000000000-abc123",
  name: "Launch video",
  updatedAt: 1_700_000_000_000,
  duration: 12.5,
  preset: "reels-30",
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  resetNativeProjectIndexCache();
  mocks.isNativePlatform.mockReturnValue(false);
  mocks.isPluginAvailable.mockReturnValue(false);
});

describe("project metadata normalisation", () => {
  it("accepts a valid record", () => {
    expect(normalizeProjectMeta(meta())).toEqual(meta());
  });

  it("rejects unsafe or malformed ids", () => {
    expect(normalizeProjectMeta({ ...meta(), id: "" })).toBeNull();
    expect(normalizeProjectMeta({ ...meta(), id: "../../etc/passwd" })).toBeNull();
    expect(normalizeProjectMeta({ ...meta(), id: "a".repeat(129) })).toBeNull();
    expect(normalizeProjectMeta(null)).toBeNull();
    expect(normalizeProjectMeta("nope")).toBeNull();
  });

  it("trims and caps the name, and falls back to a safe preset", () => {
    const result = normalizeProjectMeta({
      ...meta(),
      name: `  ${"x".repeat(260)}  `,
      preset: "not-a-preset",
      duration: Number.NaN,
      updatedAt: -5,
    });
    expect(result?.name).toHaveLength(200);
    expect(result?.preset).toBe("full");
    expect(result?.duration).toBe(0);
    expect(result?.updatedAt).toBe(0);
  });

  it("keeps only small image data-url thumbnails", () => {
    expect(normalizeProjectMeta({ ...meta(), thumb: "data:image/png;base64,AAAA" })?.thumb).toBe(
      "data:image/png;base64,AAAA"
    );
    expect(normalizeProjectMeta({ ...meta(), thumb: "https://evil.example/x.png" })?.thumb).toBeUndefined();
    expect(
      normalizeProjectMeta({ ...meta(), thumb: `data:image/png;base64,${"A".repeat(70_000)}` })?.thumb
    ).toBeUndefined();
  });

  it("derives duration from autosave clips", () => {
    const result = projectMetaFromRecord({
      projectId: "1700000000001-new",
      projectName: "Autosaved",
      updatedAt: 123,
      exportPreset: "story-60",
      clips: [
        { in: 2, out: 8 },
        { in: 10, out: 14.5 },
        { in: 4, out: 3 },
        { in: "bad", out: 5 },
      ],
    });
    expect(result).toMatchObject({
      id: "1700000000001-new",
      name: "Autosaved",
      updatedAt: 123,
      duration: 10.5,
      preset: "story-60",
    });
  });
});

describe("native availability", () => {
  it("is unavailable on the web and never calls the bridge", async () => {
    expect(isNativeProjectIndexAvailable()).toBe(false);
    await expect(getNativeProjectIndex()).resolves.toEqual([]);
    await expect(syncNativeProjectIndex([meta()])).resolves.toBe(0);
    expect(mocks.callNative).not.toHaveBeenCalled();
  });

  it("is available only when Android reports the plugin", () => {
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.isPluginAvailable.mockReturnValue(false);
    expect(isNativeProjectIndexAvailable()).toBe(false);

    mocks.isPluginAvailable.mockReturnValue(true);
    expect(isNativeProjectIndexAvailable()).toBe(true);
  });
});

describe("native project index", () => {
  beforeEach(() => {
    mocks.isNativePlatform.mockReturnValue(true);
    mocks.isPluginAvailable.mockReturnValue(true);
  });

  it("reads, normalises and sorts projects by recency", async () => {
    mocks.callNative.mockResolvedValue({
      projects: [
        meta({ id: "old", updatedAt: 10 }),
        meta({ id: "new", updatedAt: 20 }),
        { id: "bad id" },
      ],
    });

    const result = await getNativeProjectIndex();
    expect(result.map((item) => item.id)).toEqual(["new", "old"]);
    expect(mocks.callNative).toHaveBeenCalledWith(
      "VireonProjects",
      "getIndex",
      {},
      expect.objectContaining({ timeoutMs: 8_000 })
    );
  });

  it("returns an empty list when the native read fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.callNative.mockRejectedValue(new Error("boom"));

    await expect(getNativeProjectIndex()).resolves.toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("replaces the mirror with normalised metadata only", async () => {
    mocks.callNative.mockImplementation(async (_plugin, _method, args) => ({
      projects: args.projects,
    }));

    const count = await syncNativeProjectIndex([meta(), { ...meta(), id: "bad id" }]);
    expect(count).toBe(1);

    const [, , args] = mocks.callNative.mock.calls[0];
    expect(args.projects).toHaveLength(1);
    expect(args.projects[0]).toEqual(meta());
  });

  it("upserts once, then skips identical content", async () => {
    mocks.callNative.mockResolvedValue({ success: true });

    await expect(upsertNativeProject(meta())).resolves.toBe(true);
    await expect(upsertNativeProject(meta({ updatedAt: meta().updatedAt + 1_000 }))).resolves.toBe(false);
    expect(mocks.callNative).toHaveBeenCalledTimes(1);

    await expect(upsertNativeProject(meta({ name: "Renamed" }))).resolves.toBe(true);
    expect(mocks.callNative).toHaveBeenCalledTimes(2);
  });

  it("does not report success when the native upsert fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mocks.callNative.mockRejectedValue(new Error("disk full"));

    await expect(upsertNativeProject(meta())).resolves.toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("removes a project only when the native side confirms it existed", async () => {
    mocks.callNative.mockResolvedValueOnce({ removed: true });
    await expect(removeNativeProject(meta().id)).resolves.toBe(true);

    mocks.callNative.mockResolvedValueOnce({ removed: false });
    await expect(removeNativeProject("1700000000002-missing")).resolves.toBe(false);

    mocks.callNative.mockClear();
    await expect(removeNativeProject("bad id")).resolves.toBe(false);
    expect(mocks.callNative).not.toHaveBeenCalled();
  });
});
