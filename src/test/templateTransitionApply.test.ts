import { describe, expect, it } from "vitest";
import { applyTemplateToMedia } from "@/lib/templateApply";
import type { PublishedTemplate } from "@/types/template";

function makeTemplate(clips: any[], totalDuration = 10): PublishedTemplate {
  return {
    id: "tpl-1",
    user_id: "user-1",
    title: "Transition template",
    hashtags: [],
    cover_url: "",
    created_at: "2026-01-01T00:00:00.000Z",
    project_data: {
      clips,
      captions: [],
      overlays: [],
      audioTracks: [],
      filters: [],
      vfx: [],
      totalDuration,
      activeRatio: 9 / 16,
      allowTextEditing: true,
      allowMusicMuting: true,
    },
  };
}

const media = [
  { id: "m1", type: "video" as const, duration: 8 },
  { id: "m2", type: "video" as const, duration: 8 },
  { id: "m3", type: "video" as const, duration: 8 },
  { id: "m4", type: "video" as const, duration: 8 },
];

describe("templateApply entry/exit transition propagation", () => {
  it("carries both transitionIn and transitionOut from template slots", () => {
    const template = makeTemplate([
      {
        id: "c1",
        mediaId: "author-1",
        in: 0,
        out: 3,
        transitionIn: { type: "fade", duration: 0.3 },
        transitionOut: { type: "glitch", duration: 0.45 },
      },
      {
        id: "c2",
        mediaId: "author-2",
        in: 0,
        out: 3,
        transitionIn: { type: "zoom-in", duration: 0.6 },
        transitionOut: { type: "gsap-vortex-portal", duration: 0.7 },
      },
    ]);

    const result = applyTemplateToMedia(template, media.slice(0, 2));
    expect(result.clips).toHaveLength(2);
    // Template media ids are never carried over.
    expect(result.clips.map((c) => c.mediaId)).toEqual(["m1", "m2"]);
    expect(result.clips[0].transitionIn).toEqual({ type: "fade", duration: 0.3 });
    expect(result.clips[0].transitionOut).toEqual({ type: "glitch", duration: 0.45 });
    expect(result.clips[1].transitionIn).toEqual({ type: "zoom-in", duration: 0.6 });
    expect(result.clips[1].transitionOut).toEqual({ type: "gsap-vortex-portal", duration: 0.7 });
    // Copies must be independent objects, not shared references.
    expect(result.clips[1].transitionOut).not.toBe(template.project_data.clips[1].transitionOut);
  });

  it("copies the last slot's transitions onto extra user media clips", () => {
    const template = makeTemplate([
      {
        id: "c1",
        mediaId: "author-1",
        in: 0,
        out: 4,
        transitionIn: { type: "fade", duration: 0.3 },
        transitionOut: { type: "whip-pan", duration: 0.5 },
      },
    ]);

    const result = applyTemplateToMedia(template, media);
    expect(result.clips).toHaveLength(4);
    expect(result.clips[0].transitionOut).toEqual({ type: "whip-pan", duration: 0.5 });
    for (let i = 1; i < 4; i++) {
      expect(result.clips[i].transitionIn).toEqual({ type: "fade", duration: 0.3 });
      expect(result.clips[i].transitionOut).toEqual({ type: "whip-pan", duration: 0.5 });
    }
  });

  it("falls back to a fade entry and no exit for slots without transitions", () => {
    const template = makeTemplate([
      { id: "c1", mediaId: "author-1", in: 0, out: 4 },
    ]);

    const result = applyTemplateToMedia(template, media.slice(0, 3));
    expect(result.clips[0].transitionIn).toBeUndefined();
    expect(result.clips[0].transitionOut).toBeUndefined();
    expect(result.clips[1].transitionIn).toEqual({ type: "fade", duration: 0.4 });
    expect(result.clips[1].transitionOut).toBeUndefined();
    expect(result.clips[2].transitionIn).toEqual({ type: "fade", duration: 0.4 });
    expect(result.clips[2].transitionOut).toBeUndefined();
  });
});
