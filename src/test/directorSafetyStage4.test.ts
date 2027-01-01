import { describe, expect, it, vi } from "vitest";
import { parseBrief, parseFollowUpEdits, parseSpeedTarget } from "@/services/agent/brief";
import {
  applyPlanOverrides,
  planAgent,
  selectMusicTrack,
} from "@/services/agent/plan";
import { runDirector } from "@/services/agent/executor";
import { BUILTIN_TRACKS } from "@/lib/builtinMusic";
import type { Clip, MediaItem } from "@/context/MediaContext";

function mediaItem(id: string, name: string, duration: number): MediaItem {
  return {
    id,
    name,
    type: "video",
    url: `blob:${id}`,
    size: 1000,
    duration,
    width: 1920,
    height: 1080,
    file: new File(["x"], name, { type: "video/mp4" }),
  } as MediaItem;
}

function clip(id: string, mediaId: string, inPoint: number, outPoint: number): Clip {
  return { id, mediaId, in: inPoint, out: outPoint, speed: 1 } as Clip;
}

const library = [
  mediaItem("a", "beach.mp4", 10),
  mediaItem("b", "city.mp4", 8),
  mediaItem("c", "food.mp4", 6),
];
const clips = [clip("c1", "a", 0, 5), clip("c2", "b", 0, 4), clip("c3", "c", 0, 3)];

describe("playback speed is explicit and target-selected", () => {
  it("does not treat 'سريع'/'fast' in a montage request as playback speed", () => {
    for (const prompt of [
      "مونتاج سريع للعبة",
      "سوي ريلز سريع",
      "make a fast energetic montage",
    ]) {
      const brief = parseBrief(prompt);
      expect(brief.speedMode).toBe("none");
      const plan = planAgent(library, prompt);
      expect(plan.speedMode).toBe("none");
      expect(plan.steps.find((s) => s.id === "speed")?.enabled).toBe(false);
    }
  });

  it("parses explicit speed targets in Arabic and English", () => {
    expect(parseSpeedTarget("سوي سلو موشن للقطات")).toEqual({ scope: "all" });
    expect(parseSpeedTarget("سلو موشن على اللقطة الأولى")).toEqual({
      scope: "indexes",
      indexes: [0],
    });
    expect(parseSpeedTarget("slow motion on clip 2")).toEqual({
      scope: "indexes",
      indexes: [1],
    });
    expect(parseSpeedTarget("speed ramp on the last clip")).toEqual({ scope: "last" });
    expect(parseSpeedTarget("سلو موشن")).toBeUndefined();
  });

  it("refuses to apply an undirected speed request to all clips", () => {
    const brief = parseBrief("ريلز سينمائي وسلو موشن");
    expect(brief.speedMode).toBe("slow");
    expect(brief.speedTargetScope).toBeUndefined();
    const plan = planAgent(library, "ريلز سينمائي وسلو موشن");
    expect(plan.steps.find((s) => s.id === "speed")?.enabled).toBe(false);
    expect(plan.speedMode).toBe("none");
    expect(plan.warnings.some((w) => /لقطة/.test(w))).toBe(true);
  });

  it("applies speed only to the clip named by the user", async () => {
    const run = await runDirector({
      prompt: "سلو موشن على اللقطة الأولى",
      media: library,
      clips,
      deps: { analyzeVideo: async () => ({ analyzed: false, sampleCount: 0, sourceCount: 0, energyPoints: [], reason: "no_video" }) },
    });
    expect(run.plan.speedMode).toBe("slow");
    expect(run.plan.steps.find((s) => s.id === "speed")?.enabled).toBe(true);
    expect(run.plan.speedTargetScope).toBe("indexes");
    expect(run.plan.speedTargetIndexes).toEqual([0]);
    expect(run.output.speedApplied).toBe(1);
    const outClips = run.output.clips ?? [];
    expect(outClips[0].speed).toBe(0.55);
    expect(outClips[1].speed).toBe(1);
    expect(outClips[2].speed).toBe(1);
  });

  it("applies speed to all clips only when the user explicitly says all", async () => {
    const run = await runDirector({
      prompt: "سرّع كل اللقطات",
      media: library,
      clips,
      deps: { analyzeVideo: async () => ({ analyzed: false, sampleCount: 0, sourceCount: 0, energyPoints: [], reason: "no_video" }) },
    });
    expect(run.plan.speedTargetScope).toBe("all");
    expect(run.output.speedApplied).toBe(3);
    expect((run.output.clips ?? []).every((c) => c.speed === 1.7)).toBe(true);
  });

  it("applies follow-up speed only when a target is given or already known", () => {
    const base = planAgent(library, "سلو موشن على اللقطة الأولى");
    const follow = applyPlanOverrides(base, parseFollowUpEdits("سلو موشن على كل اللقطات"), {
      media: library,
    });
    expect(follow.speedTargetScope).toBe("all");
    expect(follow.speedMode).toBe("slow");

    const unTargeted = planAgent(library, "فيديو سينمائي");
    const badFollow = applyPlanOverrides(unTargeted, parseFollowUpEdits("سلو موشن"), {
      media: library,
    });
    expect(badFollow.steps.find((s) => s.id === "speed")?.enabled).toBe(false);
    expect(badFollow.warnings.some((w) => /لقطة/.test(w))).toBe(true);
  });

  it("a disabled speed step clears mode and target", () => {
    const base = planAgent(library, "سلو موشن على كل اللقطات");
    const next = applyPlanOverrides(base, { disabledStepIds: ["speed"] }, { media: library });
    expect(next.speedMode).toBe("none");
    expect(next.speedTargetScope).toBeUndefined();
    expect(next.steps.find((s) => s.id === "speed")?.enabled).toBe(false);
  });
});

describe("music selection uses real library metadata", () => {
  const trackIds = new Set(BUILTIN_TRACKS.map((t) => t.id));

  it("chooses a real track matching mood/style/BPM and explains why", () => {
    const chill = parseBrief("فيديو هادي مع موسيقى");
    const pick = selectMusicTrack(chill, { targetDuration: 24 });
    expect(pick).toBeTruthy();
    expect(trackIds.has(pick!.track.id)).toBe(true);
    expect(pick!.track.genre).toBe("lofi");
    expect(pick!.reason).toContain(`${pick!.track.bpm} BPM`);
    expect(pick!.reasonEn).toContain(`${pick!.track.bpm} BPM`);

    const upbeat = parseBrief("فيديو حماسي رياضي مع موسيقى");
    const upbeatPick = selectMusicTrack(upbeat, { targetDuration: 20 });
    expect(upbeatPick).toBeTruthy();
    expect(["electronic", "rock", "pop", "hiphop"]).toContain(upbeatPick!.track.genre);
    expect(upbeatPick!.track.bpm).toBeGreaterThanOrEqual(100);

    const arabic = parseBrief("فيديو شرقي مع موسيقى");
    const arabicPick = selectMusicTrack(arabic, { targetDuration: 20 });
    expect(arabicPick?.track.genre).toBe("arabic");
  });

  it("avoids repeating a track when an exclusion list is provided", () => {
    const brief = parseBrief("فيديو هادي مع موسيقى");
    const first = selectMusicTrack(brief, { targetDuration: 24 });
    const second = selectMusicTrack(brief, {
      targetDuration: 24,
      excludeTrackIds: [first!.track.id],
    });
    expect(second).toBeTruthy();
    expect(second!.track.id).not.toBe(first!.track.id);
  });

  it("produces a plan with music reason and ducking intent", () => {
    const plan = planAgent(library, "فيديو سينمائي 20 ثانية مع موسيقى وكابشن");
    expect(plan.musicTrackId).toBeTruthy();
    expect(trackIds.has(plan.musicTrackId!)).toBe(true);
    expect(plan.musicReason).toContain("BPM");
    expect(plan.musicReasonEn).toContain("BPM");
    expect(plan.musicDuckDuringSpeech).toBe(true);
  });

  it("never adds music when it was not requested or explicitly excluded", () => {
    const plan = planAgent(library, "فيديو سينمائي بدون موسيقى");
    expect(plan.musicTrackId).toBeUndefined();
    expect(plan.steps.find((s) => s.id === "music")?.enabled).toBe(false);
  });

  it("executes music with fades, ducking and honest duration handling", async () => {
    const deps = {
      analyzeVideo: async () => ({
        analyzed: false as const,
        sampleCount: 0,
        sourceCount: 0,
        energyPoints: [],
        reason: "no_video" as const,
      }),
      runMontage: vi.fn(async (_media, _template, inputClips) => ({
        clips: inputClips,
        totalDuration: 12,
        overlays: [],
      })),
    } as any;
    const run = await runDirector({
      prompt: "فيديو سينمائي 12 ثانية مع موسيقى وكابشن",
      media: library,
      clips,
      deps,
    });
    expect(run.output.music).toBeTruthy();
    const music = run.output.music!;
    expect(trackIds.has(music.trackId)).toBe(true);
    expect(music.volume).toBeLessThan(0.2);
    expect(music.duckDuringSpeech).toBe(true);
    expect(music.fadeIn).toBeGreaterThan(0);
    expect(music.fadeOut).toBeGreaterThan(0);
    expect(music.reason).toBeTruthy();
    expect(music.duration).toBeLessThanOrEqual(12);
    expect(run.output.messages.en).toMatch(/music|track/i);
    expect(run.output.messages.en).toMatch(/Reason:/);
  });

  it("does not add music unless the plan asks for it", async () => {
    const run = await runDirector({
      prompt: "فيديو سينمائي بدون موسيقى",
      media: library,
      clips,
      deps: {
        analyzeVideo: async () => ({
          analyzed: false,
          sampleCount: 0,
          sourceCount: 0,
          energyPoints: [],
          reason: "no_video",
        }),
      },
    });
    expect(run.output.music).toBeUndefined();
  });
});
