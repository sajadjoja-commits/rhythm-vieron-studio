import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/lib/soundFx", () => ({ playSfx: vi.fn() }));

const nativeFlags = vi.hoisted(() => ({
  isNative: vi.fn(() => false),
  convertFileSrc: vi.fn((p: string) => `capacitor://localhost/_capacitor_file_${p}`),
}));
vi.mock("@/lib/native", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    Capacitor: {
      ...(actual.Capacitor || {}),
      isNativePlatform: nativeFlags.isNative,
      convertFileSrc: nativeFlags.convertFileSrc,
    },
  };
});

const idbMock = vi.hoisted(() => {
  const map = new Map<string, any>();
  return {
    map,
    idbPut: vi.fn(async (store: string, key: any, val: any) => {
      map.set(`${store}:${key}`, val);
    }),
    idbGet: vi.fn(async (store: string, key: any) => map.get(`${store}:${key}`)),
    idbDel: vi.fn(async (store: string, key: any) => {
      map.delete(`${store}:${key}`);
    }),
  };
});
vi.mock("@/lib/idbStore", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    idbPut: idbMock.idbPut,
    idbGet: idbMock.idbGet,
    idbDel: idbMock.idbDel,
  };
});

vi.mock("@/lib/audioLibrary", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    getAudioDuration: vi.fn(async () => 12.5),
  };
});

import {
  VideoAudioExtractError,
  audioBufferToWavBlob,
  describeVideoAudioError,
  extractVideoAudioFile,
} from "@/lib/extractVideoAudio";
import { extractAndSaveVideoAudio, extractVideoAudio, saveExtractedAudioToLibrary } from "@/lib/extractAudioLibrary";
import { loadSavedMusicTracks } from "@/lib/builtinMusic";
import {
  EXTRACTED_AUDIO_LS_KEY,
  loadExtractedAudioTracks,
  removeExtractedAudioTrack,
} from "@/lib/extractedAudioLibrary";
import AIStudioScreen, { AI_STUDIO_TOOLS } from "@/components/AIStudioScreen";
import { aiPlugins } from "@/ai/plugins";
import { TEXT_TEMPLATES, applyTemplateToCaption } from "@/lib/textTemplatesLibrary";

function makeAudioBuffer(length: number, sampleRate = 48000, channels = 1) {
  return {
    length,
    sampleRate,
    numberOfChannels: channels,
    getChannelData: (_channel: number) => {
      const data = new Float32Array(length);
      data.fill(0.25);
      return data;
    },
  } as unknown as AudioBuffer;
}

function installAudioContext(impl: (buffer: ArrayBuffer) => AudioBuffer) {
  const decode = vi.fn(async (buffer: ArrayBuffer) => impl(buffer));
  class FakeAudioContext {
    decodeAudioData = (buffer: ArrayBuffer) => decode(buffer);
    close = vi.fn(async () => {});
  }
  (window as any).AudioContext = FakeAudioContext;
  return decode;
}

describe("video audio extraction", () => {
  beforeEach(() => {
    nativeFlags.isNative.mockReturnValue(false);
    nativeFlags.convertFileSrc.mockClear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    delete (window as any).AudioContext;
    vi.restoreAllMocks();
  });

  it("reads a native zero-byte video handle through its converted native path", async () => {
    nativeFlags.isNative.mockReturnValue(true);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    } as any);
    const decode = installAudioContext(() => makeAudioBuffer(480, 48000, 1));

    const nativeFile = new File([], "clip.mp4", { type: "video/mp4" });
    Object.defineProperty(nativeFile, "nativePath", { value: "/data/media/clip.mp4" });

    const wav = await extractVideoAudioFile({ file: nativeFile }, "clip-audio.wav");

    expect(nativeFlags.convertFileSrc).toHaveBeenCalledWith("/data/media/clip.mp4");
    expect(fetchSpy).toHaveBeenCalledWith("capacitor://localhost/_capacitor_file_/data/media/clip.mp4");
    expect(decode).toHaveBeenCalled();
    expect(wav.name).toBe("clip-audio.wav");
    expect(wav.type).toBe("audio/wav");
    expect(wav.size).toBe(44 + 480 * 2);
    const bytes = await new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(wav);
    });
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...bytes.slice(8, 12))).toBe("WAVE");
  });

  it("decodes an in-memory browser video File without network access", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    installAudioContext(() => makeAudioBuffer(200, 16000, 2));

    const file = new File([new Uint8Array([1, 2, 3, 4])], "holiday.mp4", { type: "video/mp4" });
    const wav = await extractVideoAudioFile(file, "holiday-audio.wav");

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(wav.size).toBe(44 + 200 * 2);
    expect(wav.name).toBe("holiday-audio.wav");
  });

  it("fails honestly for empty videos and videos without an audio track", async () => {
    installAudioContext(() => makeAudioBuffer(0, 48000, 1));

    const empty = new File([], "empty.mp4", { type: "video/mp4" });
    await expect(extractVideoAudioFile(empty)).rejects.toMatchObject({ code: "empty_media" });

    const silent = new File([new Uint8Array([1, 2, 3])], "silent.mp4", { type: "video/mp4" });
    const err = await extractVideoAudioFile(silent).catch((e) => e);
    expect(err).toBeInstanceOf(VideoAudioExtractError);
    expect(err.code).toBe("no_audio");
    expect(describeVideoAudioError(err, true)).toMatch(/no audio/i);
    expect(describeVideoAudioError(err, false)).toMatch(/مسار صوتي/);
  });

  it("writes a mono 16-bit PCM WAV header", () => {
    const blob = audioBufferToWavBlob(makeAudioBuffer(100, 44100, 2));
    expect(blob.size).toBe(44 + 100 * 2);
    expect(blob.type).toBe("audio/wav");
  });
});

describe("extracted audio explicit save and removal", () => {
  const blobUrlMock = vi.fn(() => `blob:extracted-test-${Math.random().toString(36).slice(2)}`);

  beforeEach(() => {
    localStorage.clear();
    idbMock.map.clear();
    idbMock.idbPut.mockClear();
    idbMock.idbGet.mockClear();
    idbMock.idbDel.mockClear();
    nativeFlags.isNative.mockReturnValue(false);
    if (typeof URL.createObjectURL !== "function") {
      Object.defineProperty(URL, "createObjectURL", { writable: true, value: blobUrlMock });
    } else {
      vi.spyOn(URL, "createObjectURL").mockImplementation(blobUrlMock as any);
    }
    if (typeof URL.revokeObjectURL !== "function") {
      Object.defineProperty(URL, "revokeObjectURL", { writable: true, value: vi.fn() });
    } else {
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    }
    installAudioContext(() => makeAudioBuffer(100, 48000, 1));
  });

  afterEach(() => {
    delete (window as any).AudioContext;
    vi.restoreAllMocks();
  });

  it("extracts without touching the library, then persists only on explicit save and lets the user delete it", async () => {
    const video = new File([new Uint8Array([1, 2, 3, 4])], "holiday.mp4", { type: "video/mp4" });

    const extracted = await extractVideoAudio({
      source: video,
      sourceVideoName: "holiday.mp4",
      en: false,
    });

    expect(extracted.persisted).toBe(false);
    expect(extracted.track.source).toBe("extracted");
    expect(extracted.track.sourceVideoName).toBe("holiday.mp4");
    expect(extracted.track.artist).toBe("مستخرج من فيديو");
    expect(extracted.title).toBe("صوت holiday");
    expect(extracted.duration).toBe(12.5);
    expect(extracted.playableUrl.startsWith("blob:")).toBe(true);
    expect(idbMock.idbPut).not.toHaveBeenCalled();
    expect(localStorage.getItem("vireon_custom_music_library") || "[]").toBe("[]");

    const result = await saveExtractedAudioToLibrary(extracted);

    expect(result.persisted).toBe(true);
    expect(result.track.source).toBe("extracted");
    expect(idbMock.idbPut).toHaveBeenCalledWith(
      "files",
      `extracted-audio:${result.track.id}`,
      result.file
    );

    // Extracted audio lives in its own dedicated library, not the music library.
    expect(JSON.parse(localStorage.getItem(EXTRACTED_AUDIO_LS_KEY) || "[]")).toHaveLength(1);
    expect(localStorage.getItem("vireon_custom_music_library") || "[]").toBe("[]");
    expect(await loadSavedMusicTracks()).toEqual([]);

    const restored = await loadExtractedAudioTracks();
    const savedTrack = restored.find((t) => t.id === result.track.id);
    expect(savedTrack).toBeTruthy();
    expect(savedTrack?.source).toBe("extracted");
    expect(savedTrack?.sourceVideoName).toBe("holiday.mp4");
    expect(savedTrack?.url.startsWith("blob:")).toBe(true);

    const remaining = await removeExtractedAudioTrack(result.track.id);
    expect(remaining.some((t) => t.id === result.track.id)).toBe(false);
    expect(idbMock.idbDel).toHaveBeenCalledWith("files", `extracted-audio:${result.track.id}`);
  });

  it("extractAndSaveVideoAudio remains an explicit one-step extract + persist helper", async () => {
    const video = new File([new Uint8Array([1, 2, 3, 4])], "holiday.mp4", { type: "video/mp4" });
    const result = await extractAndSaveVideoAudio({ source: video, sourceVideoName: "holiday.mp4", en: true });
    expect(result.persisted).toBe(true);
    expect(result.title).toBe("Audio from holiday");
  });

  it("reports a failed save without losing the extracted audio result", async () => {
    idbMock.idbPut.mockRejectedValueOnce(new Error("quota"));
    const video = new File([new Uint8Array([1, 2, 3])], "clip.mp4", { type: "video/mp4" });

    const extracted = await extractVideoAudio({ source: video, sourceVideoName: "clip.mp4", en: true });
    const result = await saveExtractedAudioToLibrary(extracted);

    expect(result.persisted).toBe(false);
    expect(result.playableUrl.startsWith("blob:")).toBe(true);
    expect(result.title).toBe("Audio from clip");
  });
});

describe("rebuilt caption templates and AI Studio tool", () => {
  it("ships the five caption groups using only renderer-supported fields", () => {
    for (const category of ["clean", "boxed", "animated", "stacked", "emphasis"] as const) {
      expect(TEXT_TEMPLATES.filter((t) => t.category === category).length).toBeGreaterThanOrEqual(4);
    }

    const ids = TEXT_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);

    for (const template of TEXT_TEMPLATES) {
      expect(template.name.length).toBeGreaterThan(2);
      expect(template.nameEn.length).toBeGreaterThan(2);
      expect(template.typography.fontFamily.length).toBeGreaterThan(0);
      expect(template.typography.fontSize).toBeGreaterThan(0);
      expect(template.sampleTextAr.length).toBeGreaterThan(0);
      expect(template.sampleTextEn.length).toBeGreaterThan(0);
      // The caption renderer does not support gradient fills; templates
      // must stay honest and rely on solid fills, stroke, shadow and background.
      expect(template.fill.gradient).toBeUndefined();
      expect(template.background.enabled).toBeTypeOf("boolean");
      expect(template.id.toLowerCase()).not.toContain("capcut");
      expect(template.name).not.toContain("كاب كات");
      expect(template.nameEn.toLowerCase()).not.toContain("capcut");

      const caption = applyTemplateToCaption(
        template,
        { id: `cap-${template.id}`, start: 0, end: 2, text: "اختبار" },
        2
      );
      expect(caption.templateId).toBe(template.id);
      expect(caption.presetCategory).toBe(template.category);
      expect(caption.stackWords).toBe(template.layout.stackWords === true);
      expect(caption.keyframes).toBeUndefined();
    }
  });

  it("registers the extract-audio tool in AI Studio as a local audio tool taking video", () => {
    const tool = AI_STUDIO_TOOLS.find((t) => t.id === "aud-extract-video");
    expect(tool).toBeTruthy();
    expect(tool?.category).toBe("audio");
    expect(tool?.actionName).toBe("extract-audio");
    expect(tool?.accept).toBe("video");
    expect(tool?.executionModeLabel).toBe("Local");
    const ids = AI_STUDIO_TOOLS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("registers the honest image/video tool catalog with real plugin actions and payloads", () => {
    const byId = new Map(AI_STUDIO_TOOLS.map((t) => [t.id, t]));
    expect(byId.get("img-super-res")?.actionName).toBe("upscale");
    expect(byId.get("img-face-enhance")?.actionName).toBe("face-enhance");
    expect(byId.get("img-denoise")?.actionName).toBe("denoise");
    expect(byId.get("img-denoise")?.taskType).toBe("noise-reduction");
    expect(byId.get("img-composite-enhance")?.actionName).toBe("composite-enhance");
    expect(byId.get("vid-denoise")?.actionName).toBe("video-denoise");
    expect(byId.get("vid-denoise")?.payload).toEqual({ denoiseIntensity: 0.7 });
    expect(byId.get("vid-autocolor")?.actionName).toBe("composite-video-enhance");
    expect(byId.get("vid-autocolor")?.payload).toEqual({ autoColor: true });

    for (const tool of AI_STUDIO_TOOLS) {
      // extract-audio is handled by the dedicated extraction path, not a plugin action.
      if (tool.id === "aud-extract-video") continue;
      const plugin = aiPlugins.getPlugin(tool.pluginId);
      expect(plugin, `plugin for ${tool.id}`).toBeTruthy();
      const supported = (plugin as any).supportedActions as string[] | undefined;
      if (supported) {
        expect(supported, `${tool.id} -> ${tool.actionName}`).toContain(tool.actionName);
      }
    }
  });
});

describe("AI Studio extract-audio UI flow", () => {
  const blobUrlMock = vi.fn(() => `blob:ai-studio-test-${Math.random().toString(36).slice(2)}`);

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("vireon:lang", "en");
    idbMock.map.clear();
    idbMock.idbPut.mockClear();
    idbMock.idbGet.mockClear();
    idbMock.idbDel.mockClear();
    nativeFlags.isNative.mockReturnValue(false);
    toastMock.success.mockClear();
    toastMock.error.mockClear();
    if (typeof URL.createObjectURL !== "function") {
      Object.defineProperty(URL, "createObjectURL", { writable: true, value: blobUrlMock });
    } else {
      vi.spyOn(URL, "createObjectURL").mockImplementation(blobUrlMock as any);
    }
    if (typeof URL.revokeObjectURL !== "function") {
      Object.defineProperty(URL, "revokeObjectURL", { writable: true, value: vi.fn() });
    } else {
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    }
    installAudioContext(() => makeAudioBuffer(100, 48000, 1));
  });

  afterEach(() => {
    cleanup();
    delete (window as any).AudioContext;
    vi.restoreAllMocks();
  });

  it("extracts audio from a picked video without auto-saving, then saves only when the user confirms", async () => {
    render(<AIStudioScreen />);

    fireEvent.click(screen.getByText("Extract Audio from Video"));

    const fileInput = document.querySelector("#ai-studio-file-input") as HTMLInputElement;
    expect(fileInput).toBeTruthy();
    expect(fileInput.accept).toBe("video/*");

    const video = new File([new Uint8Array([1, 2, 3, 4])], "clip.mp4", { type: "video/mp4" });
    fireEvent.change(fileInput, { target: { files: [video] } });

    await waitFor(() => expect(screen.getByText("clip.mp4")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /Run AI Tool/i }));

    await waitFor(() => expect(screen.getByText("Audio Extracted!")).toBeInTheDocument());
    expect(screen.getByText("Ready for this session — not saved to library")).toBeInTheDocument();
    expect(toastMock.success).toHaveBeenCalledWith(
      "Audio extracted — ready to use (not saved to your library yet)"
    );
    expect(JSON.parse(localStorage.getItem("vireon_custom_music_library") || "[]")).toHaveLength(0);
    expect(idbMock.idbPut).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save to library" }));

    await waitFor(() =>
      expect(screen.getByText("Saved to extracted audio library")).toBeInTheDocument()
    );
    expect(toastMock.success).toHaveBeenCalledWith("Extracted audio saved to your library");

    const stored = JSON.parse(localStorage.getItem(EXTRACTED_AUDIO_LS_KEY) || "[]");
    expect(stored).toHaveLength(1);
    expect(stored[0].source).toBe("extracted");
    expect(stored[0].sourceVideoName).toBe("clip.mp4");
    expect(JSON.parse(localStorage.getItem("vireon_custom_music_library") || "[]")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Remove from library" }));

    await waitFor(() => expect(screen.queryByText("Audio Extracted!")).not.toBeInTheDocument());
    expect(JSON.parse(localStorage.getItem(EXTRACTED_AUDIO_LS_KEY) || "[]")).toHaveLength(0);
    expect(toastMock.success).toHaveBeenCalledWith("Extracted audio removed from your library");
  });
});
