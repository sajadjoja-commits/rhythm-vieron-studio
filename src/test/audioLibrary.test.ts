import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { LIBRARY_EFFECTS, getAudioDuration } from "@/lib/audioLibrary";
import { ORIGINAL_TRACKS } from "@/lib/builtinMusic";

describe("Bundled editing audio", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it("ships every music/effect entry as an actual local file with unique IDs", () => {
    const entries = [...LIBRARY_EFFECTS, ...ORIGINAL_TRACKS];
    expect(ORIGINAL_TRACKS).toHaveLength(6);
    expect(LIBRARY_EFFECTS).toHaveLength(14);
    expect(new Set(entries.map(e => e.id)).size).toBe(entries.length);
    for (const entry of entries) { expect(entry.url.startsWith("/audio/")).toBe(true); expect(existsSync(`public${entry.url}`)).toBe(true); expect(entry.duration).toBeGreaterThan(0); }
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