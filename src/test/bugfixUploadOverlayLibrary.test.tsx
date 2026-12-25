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

const pickerMock = vi.hoisted(() => ({ getNativeMediaPlugin: vi.fn() }));
vi.mock("@/services/nativeMediaPlugin", () => ({
  getNativeMediaPlugin: pickerMock.getNativeMediaPlugin,
}));

const mediaStub = vi.hoisted(() => ({
  filters: [] as any[],
  addFilter: vi.fn(),
  setFilters: vi.fn(),
  updateFilter: vi.fn(),
  removeFilter: vi.fn(),
  totalDuration: 10,
  overlays: [] as any[],
  addOverlay: vi.fn(),
  updateOverlay: vi.fn(),
  removeOverlay: vi.fn(),
  setOverlays: vi.fn(),
  clips: [] as any[],
  media: [] as any[],
  resolveTimelineTime: (t: number) => t,
}));
vi.mock("@/context/MediaContext", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return { ...actual, useMedia: () => mediaStub };
});

import {
  classifyMediaFile,
  isAudioFile,
  isValidImageFile,
  matchesAccept,
  matchesMediaKind,
} from "@/lib/mediaValidation";
import {
  createFileMediaUrl,
  createNativeFileHandle,
  pickNativeMedia,
} from "@/lib/nativeMediaPick";
import {
  getSavedLibraryTracks,
  loadSavedMusicTracks,
  persistUploadedMusicTrack,
  removeSavedMusicTrack,
  saveLibraryTrack,
} from "@/lib/builtinMusic";
import FilterPanel from "@/components/editor/FilterPanel";
import { PanelErrorBoundary } from "@/components/PanelErrorBoundary";
import ErrorBoundary from "@/components/ErrorBoundary";

describe("media validation for uploads", () => {
  it("classifies video/image/audio even when MIME type is empty", () => {
    expect(classifyMediaFile({ type: "", name: "clip.MP4" })).toBe("video");
    expect(classifyMediaFile({ type: "", name: "photo.JPEG" })).toBe("image");
    expect(classifyMediaFile({ type: "", name: "song.mp3" })).toBeNull();
    expect(isAudioFile({ type: "", name: "song.m4a" })).toBe(true);
    expect(isAudioFile({ type: "audio/mpeg", name: "no-extension" })).toBe(true);
    expect(isValidImageFile({ type: "image/png", name: "x" })).toBe(true);
    expect(matchesAccept({ type: "", name: "sticker.webp" }, "image")).toBe(true);
    expect(matchesAccept({ type: "", name: "sticker.webp" }, "audio")).toBe(false);
    expect(matchesAccept({ type: "", name: "track.wav" }, "audio")).toBe(true);
    expect(matchesMediaKind({ type: "", name: "clip.mov" }, "video")).toBe(true);
    expect(matchesMediaKind({ type: "audio/mpeg", name: "clip.mp4" }, "video")).toBe(false);
  });
});

describe("native media pick helpers", () => {
  beforeEach(() => {
    nativeFlags.isNative.mockReturnValue(false);
    pickerMock.getNativeMediaPlugin.mockReset();
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("builds a zero-RAM File handle that keeps real size and native paths", async () => {
    const file = createNativeFileHandle({
      path: "/data/user/0/app/media/clip.mp4",
      webPath: "file:///data/user/0/app/media/clip.mp4",
      name: "clip.mp4",
      mimeType: "video/mp4",
      size: 5_000_000,
    });
    expect(file.name).toBe("clip.mp4");
    expect(file.size).toBe(5_000_000);
    expect((file as any).nativePath).toBe("/data/user/0/app/media/clip.mp4");
    expect((file as any).nativeUri).toBe("file:///data/user/0/app/media/clip.mp4");
    expect(file.type).toBe("video/mp4");
    expect(typeof file.slice).toBe("function");
  });

  it("distinguishes native picker cancellation, errors and picked files", async () => {
    const pickAudio = vi.fn();
    pickerMock.getNativeMediaPlugin.mockReturnValue({ pickAudio });

    pickAudio.mockResolvedValueOnce({ success: false, message: "CANCELLED", files: [] });
    expect(await pickNativeMedia("audio", false)).toEqual({ status: "cancelled" });

    pickAudio.mockResolvedValueOnce({ success: false, message: "PERMISSION_DENIED", files: [] });
    expect((await pickNativeMedia("audio", false)).status).toBe("error");

    pickAudio.mockResolvedValueOnce({
      success: true,
      files: [{ path: "/a/song.mp3", webPath: "file:///a/song.mp3", name: "song.mp3", mimeType: "audio/mpeg", size: 42 }],
    });
    const picked = await pickNativeMedia("audio", false);
    expect(picked.status).toBe("picked");
    if (picked.status === "picked") {
      expect(picked.files[0].name).toBe("song.mp3");
      expect(picked.files[0].size).toBe(42);
    }
  });

  it("uses the native URL instead of creating an in-memory blob URL on Android", () => {
    nativeFlags.isNative.mockReturnValue(true);
    const file = createNativeFileHandle({
      path: "/data/media/pic.png",
      webPath: "https://localhost/_capacitor_file_/data/media/pic.png",
      name: "pic.png",
      mimeType: "image/png",
      size: 10,
    });
    const result = createFileMediaUrl(file);
    expect(result.isBlob).toBe(false);
    expect(result.url).toBe("https://localhost/_capacitor_file_/data/media/pic.png");
  });
});

describe("uploaded music library persistence", () => {
  const blobUrlMock = vi.fn(() => `blob:music-test-${Math.random().toString(36).slice(2)}`);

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
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("stores uploaded audio bytes in IndexedDB and restores a playable URL on reload", async () => {
    const file = new File(["audio-bytes"], "my-song.mp3", { type: "audio/mpeg" });
    const track = {
      id: "unit-upload-1",
      title: "my-song",
      titleEn: "my-song",
      artist: "Uploaded Track",
      url: "blob:session-only",
      bpm: 120,
      duration: 3,
      genre: "other" as const,
      color: "#a855f7",
    };

    const result = await persistUploadedMusicTrack(track, file);
    expect(result.persisted).toBe(true);
    expect(idbMock.idbPut).toHaveBeenCalledWith("files", "music:unit-upload-1", file);
    expect(JSON.parse(localStorage.getItem("vireon_custom_music_library") || "[]")[0].url).toBe("");
    expect(getSavedLibraryTracks().some((t) => t.id === "unit-upload-1" && t.sourceKey === "music:unit-upload-1")).toBe(true);

    const restored = await loadSavedMusicTracks();
    const restoredTrack = restored.find((t) => t.id === "unit-upload-1");
    expect(restoredTrack).toBeTruthy();
    expect(restoredTrack!.url.startsWith("blob:")).toBe(true);

    const remaining = await removeSavedMusicTrack("unit-upload-1");
    expect(remaining.some((t) => t.id === "unit-upload-1")).toBe(false);
    expect(idbMock.idbDel).toHaveBeenCalledWith("files", "music:unit-upload-1");
    expect(getSavedLibraryTracks().some((t) => t.id === "unit-upload-1")).toBe(false);
  });

  it("persists Android native audio paths without copying bytes into IndexedDB", async () => {
    nativeFlags.isNative.mockReturnValue(true);
    const nativeFile = createNativeFileHandle({
      path: "/storage/emulated/0/Music/native.mp3",
      webPath: "https://localhost/_capacitor_file_/storage/emulated/0/Music/native.mp3",
      name: "native.mp3",
      mimeType: "audio/mpeg",
      size: 2048,
    });
    const track = {
      id: "unit-upload-native-1",
      title: "native",
      titleEn: "native",
      artist: "Uploaded Track",
      url: createFileMediaUrl(nativeFile).url,
      bpm: 120,
      duration: 4,
      genre: "other" as const,
      color: "#a855f7",
      nativePath: (nativeFile as any).nativePath as string,
      nativeUri: (nativeFile as any).nativeUri as string,
    };

    const result = await persistUploadedMusicTrack(track, nativeFile);
    expect(result.persisted).toBe(true);
    expect(idbMock.idbPut).not.toHaveBeenCalled();
    const stored = getSavedLibraryTracks().find((t) => t.id === "unit-upload-native-1");
    expect(stored?.nativePath).toBe("/storage/emulated/0/Music/native.mp3");

    const restored = await loadSavedMusicTracks();
    const restoredTrack = restored.find((t) => t.id === "unit-upload-native-1");
    expect(restoredTrack?.url).toBe("https://localhost/_capacitor_file_/storage/emulated/0/Music/native.mp3");
  });

  it("does not persist dead session-only blob URLs", () => {
    const saved = saveLibraryTrack({
      id: "unit-session-only",
      title: "session",
      titleEn: "session",
      artist: "x",
      url: "blob:dead-on-reload",
      bpm: 0,
      genre: "other",
      color: "#fff",
    });
    expect(saved.some((t) => t.id === "unit-session-only")).toBe(true);
    expect(localStorage.getItem("vireon_custom_music_library")).toBeNull();
    expect(getSavedLibraryTracks().some((t) => t.id === "unit-session-only")).toBe(false);
  });
});

describe("filter promo art", () => {
  afterEach(() => {
    cleanup();
  });

  it("gives every colour preset its own local promo image and toggles to a unified reference", async () => {
    const { container } = render(<FilterPanel open onClose={() => {}} currentTime={0} />);
    const images = Array.from(container.querySelectorAll("img"));
    expect(images.length).toBe(30);
    const uniqueSources = new Set(images.map((img) => img.getAttribute("src")));
    expect(uniqueSources.size).toBe(30);

    const toggle = screen.getByTitle(/Switch between custom promo photos/i);
    fireEvent.click(toggle);
    await waitFor(() => {
      const after = Array.from(container.querySelectorAll("img"));
      expect(new Set(after.map((img) => img.getAttribute("src"))).size).toBe(1);
    });
  });
});

describe("editor error containment", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows a friendly panel fallback without leaking the error message", () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const Broken = () => {
      throw new Error("SECRET_PANEL_STACK_DETAIL");
    };
    render(
      <PanelErrorBoundary resetKey="test">
        <Broken />
      </PanelErrorBoundary>
    );
    expect(screen.getByText(/تعذر فتح هذه الأداة|This tool could not be opened/)).toBeInTheDocument();
    expect(screen.queryByText(/SECRET_PANEL_STACK_DETAIL/)).not.toBeInTheDocument();
    expect(consoleSpy).toHaveBeenCalled();
  });

  it("hides raw stack traces from the app-level error screen", () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const BrokenApp = () => {
      throw new Error("SECRET_APP_STACK_DETAIL");
    };
    const { container } = render(
      <ErrorBoundary>
        <BrokenApp />
      </ErrorBoundary>
    );
    expect(screen.getByText(/حدث خطأ غير متوقع|Something went wrong/)).toBeInTheDocument();
    expect(container.textContent).not.toContain("SECRET_APP_STACK_DETAIL");
    expect(container.textContent).not.toContain("Error Log");
    expect(container.textContent).not.toContain("Component Stack");
    expect(container.textContent).not.toContain("إعادة تعيين كاملة");
    expect(consoleSpy).toHaveBeenCalled();
  });
});
