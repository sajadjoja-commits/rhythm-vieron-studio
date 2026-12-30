import { describe, expect, it, vi } from "vitest";
import { applyOfflineFxChain, attachFxChain } from "@/lib/audioFx";
import {
  AUDIO_FX_GROUPS,
  AUDIO_FX_OPTIONS,
  findAudioFxOption,
} from "@/lib/audioFxOptions";
import type { AudioFxType } from "@/context/MediaContext";

interface FakeNode {
  kind: string;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  [key: string]: any;
}

function createFakeAudioContext(sampleRate = 48000) {
  const nodes: FakeNode[] = [];
  const track = (kind: string, extra: Record<string, any> = {}): FakeNode => {
    const node: FakeNode = {
      kind,
      connect: vi.fn((target: any) => target),
      disconnect: vi.fn(),
      ...extra,
    };
    nodes.push(node);
    return node;
  };

  const param = (value = 0) => ({
    value,
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  });

  const ctx: any = {
    sampleRate,
    destination: track("destination"),
    createGain: vi.fn(() => track("gain", { gain: param(1) })),
    createBiquadFilter: vi.fn(() =>
      track("biquad", { type: "lowpass", frequency: param(350), Q: param(1), gain: param(0) })
    ),
    createDelay: vi.fn((max?: number) => track("delay", { delayTime: param(0), maxDelay: max })),
    createOscillator: vi.fn(() =>
      track("oscillator", { type: "sine", frequency: param(440), start: vi.fn(), stop: vi.fn() })
    ),
    createConvolver: vi.fn(() => track("convolver", { buffer: null })),
    createDynamicsCompressor: vi.fn(() =>
      track("compressor", {
        threshold: param(-24),
        knee: param(30),
        ratio: param(12),
        attack: param(0.003),
        release: param(0.25),
      })
    ),
    createWaveShaper: vi.fn(() => track("waveshaper", { curve: null, oversample: "none" })),
    createMediaElementSource: vi.fn(() => track("media-source")),
    createBuffer: vi.fn((channels: number, length: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData: (channel: number) => data[channel],
      };
    }),
    createBufferSource: vi.fn(() => track("buffer-source")),
  };
  return { ctx, nodes };
}

const ALL_FX = AUDIO_FX_OPTIONS.map((o) => o.id);

describe("unified audio FX library metadata", () => {
  it("exposes one unique option for every AudioFxType and valid groups", () => {
    expect(new Set(ALL_FX).size).toBe(ALL_FX.length);
    expect(ALL_FX).toContain("none");
    // New shared effects for music, voice and extracted video audio.
    for (const id of [
      "bass-boost",
      "treble",
      "distortion",
      "chorus",
      "flanger",
      "lofi",
      "podcast",
      "stadium",
      "warm",
      "vocal-boost",
    ]) {
      expect(ALL_FX).toContain(id);
      const option = findAudioFxOption(id);
      expect(option).toBeTruthy();
      expect(option!.label.length).toBeGreaterThan(0);
      expect(option!.labelEn.length).toBeGreaterThan(0);
      expect(option!.descAr.length).toBeGreaterThan(0);
      expect(option!.descEn.length).toBeGreaterThan(0);
      expect(option!.icon.length).toBeGreaterThan(0);
    }
    const groupIds = AUDIO_FX_GROUPS.map((g) => g.id);
    for (const option of AUDIO_FX_OPTIONS) {
      expect(groupIds).toContain(option.group);
    }
    expect(findAudioFxOption("does-not-exist")).toBeUndefined();
    expect(findAudioFxOption(undefined)).toBeUndefined();
  });
});

describe("realtime audio FX chains (attachFxChain)", () => {
  it("builds every effect without throwing and connects the gain to the destination", () => {
    const el = {} as HTMLMediaElement;
    for (const fx of ALL_FX) {
      const { ctx } = createFakeAudioContext();
      const handle = attachFxChain(ctx, el, fx as AudioFxType, 0.75, false);
      expect(handle.gain.gain.value).toBe(0.75);
      expect(handle.gain.connect).toHaveBeenCalledWith(ctx.destination);
      expect(() => handle.cleanup()).not.toThrow();
    }
  });

  it("mutes gain when muted and caches the media element source across re-attaches", () => {
    const el = {} as HTMLMediaElement;
    const { ctx } = createFakeAudioContext();
    const muted = attachFxChain(ctx, el, "bass-boost", 0.9, true);
    expect(muted.gain.gain.value).toBe(0);

    const second = attachFxChain(ctx, el, "podcast", 0.4, false);
    expect(ctx.createMediaElementSource).toHaveBeenCalledTimes(1);
    expect(second.gain.gain.value).toBe(0.4);
    second.cleanup();
  });

  it("wires the new creative/tone effects with real audio nodes", () => {
    const el = {} as HTMLMediaElement;

    // Distortion: pre-gain → waveshaper → lowpass.
    {
      const { ctx, nodes } = createFakeAudioContext();
      attachFxChain(ctx, el, "distortion", 1, false);
      const shaper = nodes.find((n) => n.kind === "waveshaper")!;
      expect(shaper).toBeTruthy();
      expect(shaper.oversample).toBe("2x");
      expect(shaper.curve).toBeInstanceOf(Float32Array);
      expect(nodes.filter((n) => n.kind === "biquad")).toHaveLength(1);
      expect(ctx.createOscillator).not.toHaveBeenCalled();
    }

    // Chorus: modulated delay oscillator.
    {
      const { ctx, nodes } = createFakeAudioContext();
      attachFxChain(ctx, el, "chorus", 1, false);
      const osc = nodes.find((n) => n.kind === "oscillator")!;
      expect(osc).toBeTruthy();
      expect(osc.start).toHaveBeenCalled();
      expect(ctx.createDelay).toHaveBeenCalledWith(0.1);
    }

    // Flanger: modulated delay with feedback.
    {
      const { ctx, nodes } = createFakeAudioContext();
      attachFxChain(ctx, el, "flanger", 1, false);
      const osc = nodes.find((n) => n.kind === "oscillator")!;
      expect(osc).toBeTruthy();
      expect(osc.start).toHaveBeenCalled();
      // delay → feedback gain → delay
      const delay = nodes.find((n) => n.kind === "delay")!;
      const feedbackTargets = nodes.filter((n) => n.kind === "gain" && n.connect.mock.calls.some((c) => c[0] === delay));
      expect(feedbackTargets.length).toBeGreaterThanOrEqual(1);
    }

    // Podcast / vocal boost use dynamics compression.
    for (const fx of ["podcast", "vocal-boost"]) {
      const { ctx, nodes } = createFakeAudioContext();
      attachFxChain(ctx, el, fx as AudioFxType, 1, false);
      expect(nodes.some((n) => n.kind === "compressor")).toBe(true);
    }

    // Stadium combines convolution reverb + delay ambience.
    {
      const { ctx, nodes } = createFakeAudioContext();
      attachFxChain(ctx, el, "stadium", 1, false);
      expect(nodes.some((n) => n.kind === "convolver")).toBe(true);
      expect(nodes.some((n) => n.kind === "delay")).toBe(true);
    }

    // Bass boost, treble, lofi and warm are pure filter tone shaping.
    for (const fx of ["bass-boost", "treble", "lofi", "warm"]) {
      const { ctx, nodes } = createFakeAudioContext();
      attachFxChain(ctx, el, fx as AudioFxType, 1, false);
      expect(nodes.filter((n) => n.kind === "biquad").length).toBeGreaterThanOrEqual(2);
      expect(nodes.some((n) => n.kind === "delay")).toBe(false);
    }
  });
});

describe("offline audio FX chains (applyOfflineFxChain)", () => {
  it("returns the input node unchanged for none", () => {
    const { ctx, nodes } = createFakeAudioContext();
    const input = nodes[0];
    expect(applyOfflineFxChain(ctx, input as any, "none")).toBe(input);
  });

  it("renders every effect to an output node", () => {
    for (const fx of ALL_FX) {
      if (fx === "none") continue;
      const { ctx } = createFakeAudioContext();
      const input: any = { connect: vi.fn((target: any) => target) };
      const out = applyOfflineFxChain(ctx, input, fx as AudioFxType);
      expect(out).toBeTruthy();
      expect(input.connect).toHaveBeenCalled();
    }
  });

  it("supports modulation oscillators and starts them for chorus/flanger", () => {
    for (const fx of ["chorus", "flanger"]) {
      const { ctx, nodes } = createFakeAudioContext();
      const input: any = { connect: vi.fn((target: any) => target) };
      applyOfflineFxChain(ctx, input, fx as AudioFxType);
      const osc = nodes.find((n) => n.kind === "oscillator")!;
      expect(osc).toBeTruthy();
      expect(osc.start).toHaveBeenCalled();
    }
  });

  it("creates impulse responses for reverb-style effects", () => {
    for (const fx of ["studio", "reverb", "stadium"]) {
      const { ctx, nodes } = createFakeAudioContext();
      const input: any = { connect: vi.fn((target: any) => target) };
      applyOfflineFxChain(ctx, input, fx as AudioFxType);
      const conv = nodes.find((n) => n.kind === "convolver")!;
      expect(conv).toBeTruthy();
      expect(conv.buffer).toBeTruthy();
      expect(conv.buffer.numberOfChannels).toBe(2);
    }
  });
});
