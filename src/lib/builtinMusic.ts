// Royalty-Free Background Music Library for Vireon AI.
export interface BuiltinTrack {
  id: string;
  title: string;
  titleEn: string;
  artist: string;
  url: string;
  coverUrl?: string;
  bpm: number;
  duration?: number;
  genre: "electronic" | "acoustic" | "cinematic" | "hiphop" | "lofi" | "rock" | "arabic" | "pop" | "other";
  color: string;
}

export const DEFAULT_MUSIC_COVER = "/music_album_cover.jpg";

export const GENRE_COVERS: Record<string, string> = {
  arabic: "/music_album_cover.jpg",
  pop: "/music_album_cover.jpg",
  electronic: "/music_album_cover.jpg",
  acoustic: "/music_album_cover.jpg",
  cinematic: "/music_album_cover.jpg",
  hiphop: "/music_album_cover.jpg",
  lofi: "/music_album_cover.jpg",
  rock: "/music_album_cover.jpg",
  other: "/music_album_cover.jpg",
};

export function generateSvgCoverFallback(title: string = "Music Track", genre: string = "cinematic"): string {
  const colors: Record<string, [string, string]> = {
    cinematic: ["#1e1b4b", "#3b82f6"],
    rock: ["#450a0a", "#ef4444"],
    pop: ["#831843", "#ec4899"],
    lofi: ["#311042", "#a855f7"],
    electronic: ["#022c22", "#10b981"],
    acoustic: ["#14532d", "#84cc16"],
    arabic: ["#78350f", "#f59e0b"],
    hiphop: ["#172554", "#6366f1"],
    other: ["#18181b", "#6366f1"],
  };
  const [c1, c2] = colors[genre] || colors.cinematic;
  const cleanTitle = title.replace(/[<>&"]/g, "").slice(0, 20);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 300 300">
    <defs>
      <linearGradient id="g" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${c1}"/>
        <stop offset="100%" stop-color="${c2}"/>
      </linearGradient>
    </defs>
    <rect width="300" height="300" rx="24" fill="url(#g)"/>
    <circle cx="150" cy="150" r="70" fill="white" fill-opacity="0.08" stroke="white" stroke-opacity="0.2" stroke-width="2"/>
    <circle cx="150" cy="150" r="28" fill="white" fill-opacity="0.15"/>
    <path d="M142 135v30m16-30v25m-16-25c0-4 16-8 16-8v8" stroke="white" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    <text x="150" y="255" fill="white" font-family="system-ui, sans-serif" font-size="14" font-weight="bold" text-anchor="middle" fill-opacity="0.9">${cleanTitle}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function getGenreCoverImage(genre?: string, title?: string): string {
  const t = (title || "").toLowerCase();
  if (t.includes("عرب") || t.includes("شرق") || t.includes("عود") || t.includes("طرب") || t.includes("أغني") || t.includes("موسيق")) return GENRE_COVERS.arabic;
  if (t.includes("روك") || t.includes("rock") || t.includes("power") || t.includes("pressure")) return GENRE_COVERS.rock;
  if (t.includes("باب") || t.includes("pop") || t.includes("calor") || t.includes("vlog") || t.includes("energetic")) return GENRE_COVERS.pop;
  if (t.includes("سينما") || t.includes("film") || t.includes("cinematic") || t.includes("gravity") || t.includes("epic")) return GENRE_COVERS.cinematic;
  if (t.includes("هيب") || t.includes("hip") || t.includes("rap")) return GENRE_COVERS.hiphop;
  if (t.includes("لوفي") || t.includes("lofi") || t.includes("chill") || t.includes("stillness") || t.includes("dawn") || t.includes("breathing") || t.includes("ambient")) return GENRE_COVERS.lofi;
  if (t.includes("الكترون") || t.includes("dj") || t.includes("dance")) return GENRE_COVERS.electronic;
  if (t.includes("أكوستيك") || t.includes("acoustic") || t.includes("calm") || t.includes("below")) return GENRE_COVERS.acoustic;
  
  if (genre && genre !== "other" && GENRE_COVERS[genre]) {
    return GENRE_COVERS[genre];
  }
  return GENRE_COVERS.cinematic || DEFAULT_MUSIC_COVER;
}

// Bundled music remains available offline; no network listing is performed.
export const BUNDLED_TRACKS: BuiltinTrack[] = [
  { id: "local-cinematic", title: "سينمائي", titleEn: "Cinematic", artist: "Vireon Music", url: "/audio/music/cinematic.mp3", coverUrl: GENRE_COVERS.cinematic, bpm: 110, genre: "cinematic", color: "#3b82f6" },
  { id: "local-chill", title: "هادئ", titleEn: "Chill", artist: "Vireon Music", url: "/audio/music/chill.mp3", coverUrl: GENRE_COVERS.lofi, bpm: 85, genre: "lofi", color: "#8b5cf6" },
  { id: "local-upbeat", title: "حماسي", titleEn: "Upbeat", artist: "Vireon Music", url: "/audio/music/upbeat.mp3", coverUrl: GENRE_COVERS.pop, bpm: 124, genre: "pop", color: "#ec4899" },
];

export const ORIGINAL_TRACKS: BuiltinTrack[] = [
  { id: "original-midnight-lofi", title: "لوفي منتصف الليل", titleEn: "Midnight Lofi", artist: "Vireon Originals · CC0", url: "/audio/music/midnight-lofi.mp3", coverUrl: DEFAULT_MUSIC_COVER, bpm: 80, duration: 24, genre: "lofi", color: "#3b82f6" },
  { id: "original-neon-drive", title: "قيادة نيون", titleEn: "Neon Drive", artist: "Vireon Originals · CC0", url: "/audio/music/neon-drive.mp3", coverUrl: DEFAULT_MUSIC_COVER, bpm: 128, duration: 15, genre: "electronic", color: "#3b82f6" },
  { id: "original-warm-piano", title: "مفاتيح دافئة", titleEn: "Warm Keys", artist: "Vireon Originals · CC0", url: "/audio/music/warm-piano.mp3", coverUrl: DEFAULT_MUSIC_COVER, bpm: 72, duration: 26.666667, genre: "acoustic", color: "#3b82f6" },
  { id: "original-desert-pulse", title: "نبض الصحراء", titleEn: "Desert Pulse", artist: "Vireon Originals · CC0", url: "/audio/music/desert-pulse.mp3", coverUrl: DEFAULT_MUSIC_COVER, bpm: 100, duration: 19.2, genre: "arabic", color: "#3b82f6" },
  { id: "original-documentary-bed", title: "وثائقي هادئ", titleEn: "Documentary Bed", artist: "Vireon Originals · CC0", url: "/audio/music/documentary-bed.mp3", coverUrl: DEFAULT_MUSIC_COVER, bpm: 90, duration: 21.333333, genre: "cinematic", color: "#3b82f6" },
  { id: "original-bright-vlog", title: "فلوج مشرق", titleEn: "Bright Vlog", artist: "Vireon Originals · CC0", url: "/audio/music/bright-vlog.mp3", coverUrl: DEFAULT_MUSIC_COVER, bpm: 120, duration: 16, genre: "pop", color: "#3b82f6" },
];

export const BUILTIN_TRACKS: BuiltinTrack[] = [...BUNDLED_TRACKS, ...ORIGINAL_TRACKS];

/**
 * Return the complete bundled music library. Kept async for callers that used
 * to await a remote listing; the audio files themselves ship with the app.
 */
export async function loadBundledMusicTracks(): Promise<BuiltinTrack[]> {
  return BUILTIN_TRACKS;
}

const LS_KEY = "vireon_custom_music_library";

export function getSavedLibraryTracks(): BuiltinTrack[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Blob URLs die with the page that created them, and they carry no audio
    // after a reload. Dropping them keeps the library free of dead entries.
    return parsed.filter(
      (t: any) => t && typeof t.url === "string" && t.url.length > 0 && !t.url.startsWith("blob:")
    ) as BuiltinTrack[];
  } catch {
    return [];
  }
}

export function saveLibraryTrack(track: BuiltinTrack): BuiltinTrack[] {
  if (typeof localStorage === "undefined") return [track];
  // Session-only sources cannot be restored, so they are never persisted.
  if (typeof track.url === "string" && track.url.startsWith("blob:")) {
    return [track, ...getSavedLibraryTracks()];
  }
  try {
    const current = getSavedLibraryTracks();
    const updated = [track, ...current.filter((t) => t.id !== track.id)];
    localStorage.setItem(LS_KEY, JSON.stringify(updated.slice(0, 100)));
    return updated;
  } catch {
    return [track];
  }
}

export function removeLibraryTrack(trackId: string): BuiltinTrack[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const current = getSavedLibraryTracks();
    const updated = current.filter((t) => t.id !== trackId);
    localStorage.setItem(LS_KEY, JSON.stringify(updated));
    return updated;
  } catch {
    return [];
  }
}


