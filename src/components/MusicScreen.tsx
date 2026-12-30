import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, Play, Pause, Upload, Music2, Headphones, Guitar, Film, Volume2, Trash2, Sparkles, Mic, Zap, Star, Drum, Globe2, Disc3 } from "lucide-react";
import { toast } from "sonner";
import { BUILTIN_TRACKS, BuiltinTrack, loadSavedMusicTracks, persistUploadedMusicTrack, removeSavedMusicTrack, getGenreCoverImage, loadBundledMusicTracks, generateSvgCoverFallback, MUSIC_GENRE_LABELS } from "@/lib/builtinMusic";
import { loadExtractedAudioTracks, removeExtractedAudioTrack } from "@/lib/extractedAudioLibrary";
import { createFileMediaUrl, isNativePlatform, pickNativeMedia } from "@/lib/nativeMediaPick";
import { matchesAccept } from "@/lib/mediaValidation";
import { getLang, t } from "@/lib/i18n";
import { playSfx } from "@/lib/soundFx";

const genres = [
  { id: "all", label: t("music.all"), labelEn: "All", icon: Music2 },
  { id: "featured", label: "مختارات فيريون", labelEn: "Vireon Picks", icon: Star },
  { id: "pop", label: "بوب / فلوج", labelEn: "Pop / Vlog", icon: Sparkles },
  { id: "cinematic", label: "سينمائي / حماسي", labelEn: "Cinematic / Epic", icon: Film },
  { id: "lofi", label: "عاطفي / لوفي", labelEn: "Emotional / Lofi", icon: Mic },
  { id: "acoustic", label: "أكوستيك / هادئ", labelEn: "Acoustic / Calm", icon: Guitar },
  { id: "electronic", label: "إلكتروني", labelEn: "Electronic", icon: Headphones },
  { id: "hiphop", label: "هيب هوب / غروف", labelEn: "Hip-Hop / Groove", icon: Drum },
  { id: "rock", label: "روك / حماسي", labelEn: "Rock / Energetic", icon: Zap },
  { id: "arabic", label: "شرقي / عربي", labelEn: "Eastern / Arabic", icon: Globe2 },
  { id: "other", label: "أخرى / هادئة", labelEn: "Other / Ambient", icon: Disc3 },
  { id: "extracted", label: "مستخرج من فيديو", labelEn: "Extracted from video", icon: Film },
];

const GENRE_LABELS = MUSIC_GENRE_LABELS;

interface UserTrack extends BuiltinTrack {
  isUser?: true;
}

const fmt = (s: number) => {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
};

interface TrackRowProps {
  track: UserTrack;
  index: number;
  en: boolean;
  isPlaying: boolean;
  canRemove: boolean;
  onToggle: (track: UserTrack) => void;
  onRemove: (trackId: string) => void;
}

/**
 * Memoized list row so playback progress/volume updates (which re-render the
 * screen) do not rebuild every track card.
 */
const TrackRow = React.memo(function TrackRow({
  track,
  index,
  en,
  isPlaying,
  canRemove,
  onToggle,
  onRemove,
}: TrackRowProps) {
  const coverSrc = track.coverUrl || getGenreCoverImage(track.genre, track.title);
  return (
    <div
      className={`p-3 rounded-2xl border transition-all animate-fade-in ${
        isPlaying ? "bg-primary/10 border-primary/40 shadow-md" : "bg-card border-border hover:border-primary/30"
      }`}
      style={{ animationDelay: `${Math.min(index, 12) * 0.03}s` }}
    >
      <div className="flex items-center gap-3">
        {/* Cover Image + Overlaid Play/Pause button */}
        <div className="relative w-12 h-12 rounded-xl overflow-hidden bg-secondary border border-border shrink-0 group flex items-center justify-center shadow-inner">
          <img
            src={coverSrc}
            alt={track.title}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={(e) => {
              e.currentTarget.onerror = null;
              e.currentTarget.src = generateSvgCoverFallback(track.title, track.genre);
            }}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
          />

          <button
            onClick={() => onToggle(track)}
            className="absolute inset-0 bg-black/40 hover:bg-black/60 flex items-center justify-center transition-all opacity-90 group-hover:opacity-100"
            title={en ? "Play / Pause Preview" : "زر الاستماع وتشغيل الصوت"}
          >
            {isPlaying ? (
              <Pause className="w-5 h-5 text-white animate-pulse" />
            ) : (
              <Play className="w-5 h-5 text-white fill-white ml-0.5" />
            )}
          </button>
        </div>

        {/* Title & Artist */}
        <div className="flex-1 min-w-0 text-start space-y-0.5">
          <p className="text-sm font-semibold text-foreground truncate flex items-center gap-1.5">
            <span className="truncate">{en ? track.titleEn || track.title : track.title}</span>
            {track.source === "extracted" && (
              <span className="shrink-0 text-[8px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 font-bold">
                {en ? "From video" : "من فيديو"}
              </span>
            )}
            {track.id.startsWith("original-") && (
              <span className="shrink-0 text-[8px] px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 font-bold">
                {en ? "Original" : "أصلي"}
              </span>
            )}
          </p>
          <p className="text-[10px] text-muted-foreground truncate">{track.artist}</p>
          <div className="flex items-center gap-1.5 pt-0.5 flex-wrap">
            {GENRE_LABELS[track.genre] && (
              <span className="text-[8px] px-1.5 py-0.5 rounded-md bg-secondary text-secondary-foreground font-semibold">
                {en ? GENRE_LABELS[track.genre].en : GENRE_LABELS[track.genre].ar}
              </span>
            )}
            {track.bpm > 0 && (
              <span className="text-[8px] px-1.5 py-0.5 rounded-md bg-secondary/70 text-muted-foreground font-semibold" dir="ltr">
                {track.bpm} BPM
              </span>
            )}
            {typeof track.duration === "number" && track.duration > 0 && (
              <span className="text-[8px] px-1.5 py-0.5 rounded-md bg-secondary/70 text-muted-foreground font-semibold" dir="ltr">
                {fmt(track.duration)}
              </span>
            )}
          </div>
        </div>
        {canRemove && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onRemove(track.id); }}
            className="p-2 rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors shrink-0"
            title={en ? "Remove from library" : "إزالة من المكتبة"}
            aria-label={en ? "Remove from library" : "إزالة من المكتبة"}
          >
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
});

const MusicScreen = () => {
  const en = getLang() === "en";
  const [playing, setPlaying] = useState<string | null>(null);
  const [activeGenre, setActiveGenre] = useState("all");
  const [query, setQuery] = useState("");
  const [savedTracks, setSavedTracks] = useState<BuiltinTrack[]>([]);
  const [extractedTracks, setExtractedTracks] = useState<BuiltinTrack[]>([]);
  const [bundledTracks, setBundledTracks] = useState<BuiltinTrack[]>(() => BUILTIN_TRACKS);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastProgressPushRef = useRef(0);

  useEffect(() => {
    let active = true;
    loadBundledMusicTracks().then((tracks) => {
      if (active) setBundledTracks(tracks);
    });
    loadSavedMusicTracks().then((tracks) => {
      if (active) setSavedTracks(tracks);
    }).catch(() => {});
    loadExtractedAudioTracks().then((tracks) => {
      if (active) setExtractedTracks(tracks);
    }).catch(() => {});
    return () => {
      active = false;
      audioRef.current?.pause();
      audioRef.current = null;
    };
  }, []);

  const all = useMemo<UserTrack[]>(() => {
    const trackMap = new Map<string, BuiltinTrack>();
    [...savedTracks, ...bundledTracks].forEach((tr) => trackMap.set(tr.id, tr));
    return Array.from(trackMap.values());
  }, [savedTracks, bundledTracks]);

  const builtinIds = useMemo(() => new Set(BUILTIN_TRACKS.map((b) => b.id)), []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Extracted video audio is a dedicated library, not part of the music library.
    const source = activeGenre === "extracted" ? extractedTracks : all;
    return source.filter((tr) => {
      const okGenre =
        activeGenre === "all" ||
        activeGenre === "extracted" ||
        (activeGenre === "featured" ? tr.id.startsWith("original-") : tr.genre === activeGenre);
      if (!okGenre) return false;
      if (!q) return true;
      const name = (en ? tr.titleEn || tr.title : tr.title).toLowerCase();
      return (
        name.includes(q) ||
        (tr.artist && tr.artist.toLowerCase().includes(q)) ||
        (tr.sourceVideoName && tr.sourceVideoName.toLowerCase().includes(q))
      );
    });
  }, [all, extractedTracks, activeGenre, query, en]);

  const playingTrack = useMemo(
    () => all.find((tr) => tr.id === playing) || extractedTracks.find((tr) => tr.id === playing),
    [all, extractedTracks, playing]
  );
  const extractedIds = useMemo(() => new Set(extractedTracks.map((t) => t.id)), [extractedTracks]);

  const toggle = useCallback((track: UserTrack) => {
    playSfx("click");
    if (playing === track.id) {
      audioRef.current?.pause();
      setPlaying(null);
      return;
    }
    audioRef.current?.pause();
    const a = new Audio(track.url);
    a.volume = Math.max(0, Math.min(1, volume));
    lastProgressPushRef.current = 0;
    a.ontimeupdate = () => {
      const now = performance.now();
      // Throttle UI progress updates (~8 Hz) so rows aren't re-rendered per frame.
      if (now - lastProgressPushRef.current < 120) return;
      lastProgressPushRef.current = now;
      setProgress(a.currentTime);
      setDuration(a.duration || 0);
    };
    a.onloadedmetadata = () => setDuration(a.duration || 0);
    a.onended = () => setPlaying(null);
    audioRef.current = a;
    void a.play().catch(() => {});
    setPlaying(track.id);
    setProgress(0);
    setDuration(track.duration || 0);
  }, [playing, volume]);

  const addUploadedFiles = async (files: File[]) => {
    if (files.length === 0) return;
    let added = 0;
    let ignored = 0;
    let notPersisted = 0;
    for (const file of files) {
      if (!matchesAccept(file, "audio")) {
        ignored++;
        continue;
      }
      try {
        const cleanTitle = file.name.replace(/\.[^/.]+$/, "");
        const uploadGenre = activeGenre !== "all" && activeGenre !== "extracted" ? activeGenre : "other";
        const iconicCover = getGenreCoverImage(uploadGenre, cleanTitle);
        const media = createFileMediaUrl(file);
        const anyFile = file as any;
        const newTrack: BuiltinTrack = {
          id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          title: cleanTitle,
          titleEn: cleanTitle,
          artist: en ? "My Library" : "مكتبتي الخاصة",
          url: media.url,
          coverUrl: iconicCover,
          bpm: 0,
          genre: uploadGenre as any,
          color: "#f59e0b",
          source: "upload",
          ...(anyFile.nativePath ? { nativePath: anyFile.nativePath as string } : {}),
          ...(anyFile.nativeUri ? { nativeUri: anyFile.nativeUri as string } : {}),
        };
        const { persisted } = await persistUploadedMusicTrack(newTrack, file);
        if (persisted) added++;
        else notPersisted++;
      } catch {
        ignored++;
      }
    }
    setSavedTracks(await loadSavedMusicTracks());
    if (ignored > 0) {
      toast.error(
        en
          ? `${ignored} unsupported file${ignored > 1 ? "s were" : " was"} ignored. Choose valid audio files.`
          : `تم تجاهل ${ignored} ملف غير مدعوم. اختر ملفات صوت صالحة.`
      );
    }
    if (notPersisted > 0) {
      toast.error(
        en
          ? `${notPersisted} file${notPersisted > 1 ? "s" : ""} could not be saved on this device`
          : `تعذر حفظ ${notPersisted} ملف على هذا الجهاز`
      );
    }
    if (added > 0) {
      playSfx("success");
      toast.success(
        en
          ? `${added} track${added > 1 ? "s" : ""} added to your library`
          : `تمت إضافة ${added} مقطع إلى مكتبتك`
      );
    }
  };

  const onUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    await addUploadedFiles(files);
  };

  const handleNativeUpload = async () => {
    if (isNativePlatform()) {
      const result = await pickNativeMedia("audio", true);
      if (result.status === "cancelled") return;
      if (result.status === "error") {
        toast.error(en ? "Could not open the file picker. Please try again." : "تعذر فتح منتقي الملفات. حاول مرة أخرى.");
        if (fileRef.current) {
          fileRef.current.value = "";
          fileRef.current.click();
        }
        return;
      }
      await addUploadedFiles(result.files);
    } else {
      if (fileRef.current) {
        fileRef.current.value = "";
        fileRef.current.click();
      }
    }
  };

  const handleRemoveTrack = useCallback(async (trackId: string) => {
    if (playing === trackId) {
      audioRef.current?.pause();
      audioRef.current = null;
      setPlaying(null);
    }
    try {
      if (extractedIds.has(trackId)) {
        const remaining = await removeExtractedAudioTrack(trackId);
        setExtractedTracks(remaining);
        playSfx("click");
        toast.success(en ? "Extracted audio removed" : "تمت إزالة الصوت المستخرج");
        return;
      }
      const saved = await removeSavedMusicTrack(trackId);
      setSavedTracks(saved);
      playSfx("click");
      toast.success(en ? "Track removed from library" : "تمت إزالة المقطع من المكتبة");
    } catch {
      toast.error(en ? "Could not remove the track" : "تعذرت إزالة المقطع");
    }
  }, [playing, en, extractedIds]);

  const seek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = parseFloat(e.target.value);
    if (audioRef.current) audioRef.current.currentTime = v;
    setProgress(v);
  };

  const changeVolume = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = Math.max(0, Math.min(1, parseFloat(e.target.value) || 0));
    setVolume(v);
    if (audioRef.current) audioRef.current.volume = v;
  };

  return (
    <div className="min-h-screen pb-40 px-4 pt-6" dir={en ? "ltr" : "rtl"}>
      <h1 className="font-heading text-2xl font-bold text-foreground mb-5">{t("music.title")}</h1>

      {/* Search */}
      <div className="relative mb-4">
        <Search className={`absolute ${en ? "left-3" : "right-3"} top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground`} />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("music.search")}
          className={`w-full bg-card border border-border rounded-xl py-3 ${en ? "pl-10 pr-4" : "pr-10 pl-4"} text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary transition-colors`}
        />
      </div>

      {/* Upload button */}
      <button
        onClick={handleNativeUpload}
        className="w-full flex items-center justify-between p-3.5 mb-5 rounded-2xl bg-card border border-border hover:border-primary/50 shadow-sm transition-all group"
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl gradient-primary text-white flex items-center justify-center shadow-md group-hover:scale-105 transition-transform">
            <Upload className="w-5 h-5 text-white" />
          </div>
          <div className="text-start">
            <p className="text-sm font-bold text-foreground">{en ? "Upload Music / Song" : "رفع أغنية أو موسيقى جديدة"}</p>
            <p className="text-[10px] text-muted-foreground">MP3, WAV, AAC, M4A</p>
          </div>
        </div>
        <span className="text-xs font-semibold px-3 py-1 rounded-full bg-secondary text-primary">
          {en ? "+ Add" : "+ إضافة"}
        </span>
      </button>
      <input ref={fileRef} type="file" accept="audio/*" hidden onChange={onUpload} />

      {/* Genres */}
      <div className="flex gap-2 mb-5 overflow-x-auto no-scrollbar">
        {genres.map((g) => (
          <button
            key={g.id}
            onClick={() => setActiveGenre(g.id)}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-all ${
              activeGenre === g.id
                ? "gradient-primary text-primary-foreground glow-primary-sm"
                : "bg-card border border-border text-muted-foreground"
            }`}
          >
            <g.icon className="w-3.5 h-3.5" />
            {en ? g.labelEn : g.label}
          </button>
        ))}
      </div>

      {/* Track List */}
      <div className="space-y-2">
        {filtered.map((track, i) => (
          <TrackRow
            key={track.id}
            track={track}
            index={i}
            en={en}
            isPlaying={playing === track.id}
            canRemove={!builtinIds.has(track.id)}
            onToggle={toggle}
            onRemove={handleRemoveTrack}
          />
        ))}

        {filtered.length === 0 && (
          <div className="text-center py-10 px-4 rounded-2xl bg-card/40 border border-dashed border-border space-y-2" data-testid="music-screen-empty">
            {activeGenre === "extracted" ? (
              <Film className="w-8 h-8 text-muted-foreground/40 mx-auto" />
            ) : (
              <Music2 className="w-8 h-8 text-muted-foreground/40 mx-auto" />
            )}
            <p className="text-xs font-semibold text-foreground">
              {activeGenre === "extracted" ? (en ? "No extracted video audio yet" : "لا يوجد صوت مستخرج من فيديو بعد") : t("music.empty")}
            </p>
            <p className="text-[10px] text-muted-foreground">
              {activeGenre === "extracted"
                ? (en
                  ? "Extract audio from any video in AI Studio → Extract Audio, then save it to this separate library."
                  : "استخرج الصوت من أي فيديو عبر الاستوديو الذكي ← استخراج الصوت ثم احفظه في هذه المكتبة المنفصلة.")
                : (en ? "Upload your tracks and songs above to start building your library." : "قم برفع مقاطعك وأغانيكم أعلاه للبدء في بناء مكتبتك الموسيقية الخاصة.")}
            </p>
          </div>
        )}
      </div>

      {/* Now playing bar */}
      {playing && playingTrack && (
        <div className="fixed bottom-20 inset-x-0 px-4 z-40">
          <div className="mx-auto max-w-md rounded-2xl bg-popover/95 backdrop-blur border border-border shadow-2xl p-3 space-y-2 animate-fade-in">
            <div className="flex items-center gap-2.5">
              <img
                src={playingTrack.coverUrl || getGenreCoverImage(playingTrack.genre, playingTrack.title)}
                alt={playingTrack.title}
                className="w-10 h-10 rounded-lg object-cover border border-border shrink-0"
                onError={(e) => {
                  e.currentTarget.onerror = null;
                  e.currentTarget.src = generateSvgCoverFallback(playingTrack.title, playingTrack.genre);
                }}
              />
              <div className="flex-1 min-w-0 text-start">
                <p className="text-xs font-bold text-foreground truncate">{en ? playingTrack.titleEn || playingTrack.title : playingTrack.title}</p>
                <p className="text-[10px] text-muted-foreground truncate">{playingTrack.artist}</p>
              </div>
              <button
                type="button"
                onClick={() => toggle(playingTrack)}
                className="w-9 h-9 rounded-full gradient-primary text-primary-foreground flex items-center justify-center shrink-0"
                aria-label={en ? "Pause preview" : "إيقاف المعاينة"}
              >
                <Pause className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] text-muted-foreground w-9 text-center">{fmt(progress)}</span>
              <input
                type="range"
                min={0}
                max={duration || 0}
                step={0.1}
                value={progress}
                onChange={seek}
                className="flex-1 accent-primary"
              />
              <span className="text-[10px] text-muted-foreground w-9 text-center">{fmt(duration)}</span>
            </div>
            <div className="flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-muted-foreground shrink-0" />
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={volume}
                onChange={changeVolume}
                className="flex-1 accent-primary"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MusicScreen;
