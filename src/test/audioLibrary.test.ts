import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, statSync } from "node:fs";
import { LIBRARY_EFFECTS, getAudioDuration } from "@/lib/audioLibrary";
import { GENRE_COVERS, ORIGINAL_TRACKS } from "@/lib/builtinMusic";

describe("Bundled editing audio", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it("ships every music/effect entry as an actual local file with unique IDs", () => {
    const entries = [...LIBRARY_EFFECTS, ...ORIGINAL_TRACKS];
    expect(ORIGINAL_TRACKS).toHaveLength(15);
    expect(LIBRARY_EFFECTS).toHaveLength(14);
    expect(new Set(entries.map(e => e.id)).size).toBe(entries.length);
    expect(new Set(entries.map(e => e.url)).size).toBe(entries.length);
    for (const entry of entries) {
      expect(entry.url.startsWith("/audio/")).toBe(true);
      expect(existsSync(`public${entry.url}`)).toBe(true);
      expect(existsSync(`public${entry.url}`) ? statSync(`public${entry.url}`).size : 0).toBeGreaterThan(1000);
      expect(entry.duration).toBeGreaterThan(0);
    }
  });

  it("gives each original track distinct bundled cover art and broad genre coverage", () => {
    const covers = new Set(ORIGINAL_TRACKS.map((track) => track.coverUrl));
    expect(covers.size).toBe(ORIGINAL_TRACKS.length);
    for (const track of ORIGINAL_TRACKS) {
      expect(track.coverUrl?.startsWith("/audio/covers/")).toBe(true);
      expect(existsSync(`public${track.coverUrl}`)).toBe(true);
    }
    const genres = new Set(ORIGINAL_TRACKS.map((track) => track.genre));
    for (const genre of ["acoustic", "electronic", "cinematic", "hiphop", "rock", "arabic", "lofi", "other"]) {
      expect(genres.has(genre as any)).toBe(true);
    }
    for (const cover of Object.values(GENRE_COVERS)) {
      expect(existsSync(`public${cover}`)).toBe(true);
    }
  });
  it("rejects unavailable metadata after the deadline and clears the audio resource", async () => {
    vi.useFakeTimers();
    const release = vi.fn();
    vi.stubGlobal("Audio", class { removeAttribute = release; load = vi.fn(); });
    const result = getAudioDuration("/audio/missing.mp3", 100);
    const assertion = expect(result).rejects.toThrow("Audio metadata unavailable");
    await vi.advanceTimersByTimeAsync(100);
    await assertion;
    expect(release).toHaveBeenCalledWith("src");
    expect(vi.getTimerCount()).toBe(0);
  });
});