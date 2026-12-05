import { afterEach, describe, expect, it, vi } from "vitest";
import { projectMetadata, saveCloudProject, deleteCloudProject } from "@/lib/projectCloud";
import { supabase } from "@/integrations/supabase/client";

afterEach(() => vi.restoreAllMocks());

describe("Cloud project metadata privacy", () => {
  it("keeps edits and motion but never uploads original media, thumbnails or device paths", () => {
    const result = projectMetadata({ id: "project", name: "Edit", updatedAt: 123,
      coverImage: "data:image/png;base64,PRIVATE", media: [{ id: "m1", name: "original.mp4", fileKey: "media:m1", file: new Blob(["PRIVATE"]), url: "blob:PRIVATE", nativePath: "/private/video", thumbnail: "data:PRIVATE" }],
      clips: [{ mediaId: "m1", in: 2, out: 5, speed: 2 }], overlays: [{ type: "motion", motion: { presetId: "pop-title", text: "Title" } }],
    });
    expect(result).toEqual({ id: "project", name: "Edit", updatedAt: 123, media: [{ id: "m1", name: "original.mp4", fileKey: "media:m1" }], clips: [{ mediaId: "m1", in: 2, out: 5, speed: 2 }], overlays: [{ type: "motion", motion: { presetId: "pop-title", text: "Title" } }] });
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
  });
  it("retains bundled music references but removes external and inline media URLs", () => {
    const result = projectMetadata({ id: "p", name: "Music", updatedAt: 1, audioTracks: [{ url: "/audio/music/midnight-lofi.mp3" }, { url: "https://example.com/private.mp3" }, { url: "data:audio/mp3;base64,private" }] });
    expect(result).toEqual({ id: "p", name: "Music", updatedAt: 1, audioTracks: [{ url: "/audio/music/midnight-lofi.mp3" }, {}, {}] });
  });
  it("refuses writes and deletions for another account", async () => {
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({ data: { session: { user: { id: "owner-a" } } }, error: null } as any);
    const from = vi.spyOn(supabase, "from");
    expect(await saveCloudProject({ id: "p", name: "Private", updatedAt: 1, ownerId: "owner-b" })).toBe(false);
    await expect(deleteCloudProject("p", "owner-b")).rejects.toThrow("Connect to delete");
    expect(from).not.toHaveBeenCalled();
  });
  it("keeps offline edits pending rather than attempting a cloud write", async () => {
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({ data: { session: { user: { id: "owner-a" } } }, error: null } as any);
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const from = vi.spyOn(supabase, "from");
    expect(await saveCloudProject({ id: "p", name: "Offline", updatedAt: 1, ownerId: "owner-a" })).toBe(false);
    expect(from).not.toHaveBeenCalled();
  });
  it("saves only metadata for the session owner with speed-aware duration", async () => {
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({ data: { session: { user: { id: "owner-a" } } }, error: null } as any);
    const upsert = vi.fn().mockResolvedValue({ error: null });
    vi.spyOn(supabase, "from").mockReturnValue({ upsert } as any);
    expect(await saveCloudProject({ id: "p", name: "Saved", updatedAt: 1000, ownerId: "owner-a", media: [{ file: new Blob(["PRIVATE"]) }], clips: [{ in: 0, out: 8, speed: 2 }] })).toBe(true);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: "owner-a", duration: 4, cover_image: null, project_data: { id: "p", name: "Saved", updatedAt: 1000, media: [{}], clips: [{ in: 0, out: 8, speed: 2 }] } }));
  });
});