export interface LibraryEffect {
  id: string;
  title: string;
  titleEn: string;
  category: "transition" | "impact" | "digital" | "accent";
  url: string;
  duration: number;
}

const effect = (id: string, title: string, titleEn: string, category: LibraryEffect["category"], duration: number): LibraryEffect =>
  ({ id, title, titleEn, category, duration, url: `/audio/sfx/${id}.mp3` });

export const LIBRARY_EFFECTS: LibraryEffect[] = [
  effect("whoosh", "انتقال سريع", "Whoosh", "transition", .8),
  effect("riser", "تصاعد", "Riser", "transition", 2.4),
  effect("reverse-sweep", "سحب عكسي", "Reverse Sweep", "transition", 1.2),
  effect("transition-hit", "ضربة انتقال", "Transition Hit", "transition", .9),
  effect("impact", "ضربة سينمائية", "Cinematic Impact", "impact", 1.8),
  effect("bass-drop", "هبوط جهير", "Bass Drop", "impact", 1.5),
  effect("glitch", "تشويش رقمي", "Glitch", "digital", .65),
  effect("typing", "كتابة", "Typing", "digital", 1.5),
  effect("sci-fi", "خيال علمي", "Sci-Fi", "digital", 1.8),
  effect("shutter", "غالق الكاميرا", "Camera Shutter", "accent", .3),
  effect("sparkle", "لمعة", "Sparkle", "accent", 1.5),
  effect("heartbeat", "نبض قلب", "Heartbeat", "accent", 1.4),
  effect("notification", "إشعار", "Notification", "accent", .8),
  effect("countdown", "عد تنازلي", "Countdown", "accent", 3),
];

/** Metadata reads cannot hang a job or create a zero-duration track. */
export function getAudioDuration(url: string, timeoutMs = 10000): Promise<number> {
  return new Promise((resolve, reject) => {
    const audio = new Audio();
    const cleanup = () => {
      clearTimeout(timer);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.removeAttribute("src");
      audio.load();
    };
    const fail = () => { cleanup(); reject(new Error("Audio metadata unavailable")); };
    const timer = setTimeout(fail, timeoutMs);
    audio.preload = "metadata";
    audio.onloadedmetadata = () => {
      const duration = audio.duration;
      if (!Number.isFinite(duration) || duration <= 0) { fail(); return; }
      cleanup(); resolve(duration);
    };
    audio.onerror = fail;
    audio.src = url;
  });
}