// UI click/sound effects are intentionally disabled in VIERON: there is no
// interface-sound setting and no UI sound is played. The exported API stays as
// silent no-ops so existing call sites keep compiling without touching every
// component.
export type SfxName =
  | "click" | "success" | "error" | "pop" | "swipe" | "applause"
  | "whoosh" | "camera-shutter" | "glitch" | "sparkle" | "heartbeat" | "notification" | "tap" | "select" | "ding";

export const SFX_PATHS: Record<SfxName, string> = {
  click: "/audio/sfx/click.mp3",
  success: "/audio/sfx/success.mp3",
  error: "/audio/sfx/error.mp3",
  pop: "/audio/sfx/pop.mp3",
  swipe: "/audio/sfx/swipe.mp3",
  applause: "/audio/sfx/applause.mp3",
  whoosh: "/audio/sfx/whoosh.mp3",
  "camera-shutter": "/audio/sfx/shutter.mp3",
  glitch: "/audio/sfx/glitch.mp3",
  sparkle: "/audio/sfx/sparkle.mp3",
  heartbeat: "/audio/sfx/heartbeat.mp3",
  notification: "/audio/sfx/notification.mp3",
  tap: "/audio/sfx/click.mp3",
  select: "/audio/sfx/pop.mp3",
  ding: "/audio/sfx/notification.mp3",
};

/** Interface sounds are always off. */
export function isSfxEnabled(): boolean {
  return false;
}

/** Kept for API compatibility; interface sounds cannot be enabled. */
export function setSfxEnabled(_on: boolean) {
  /* no-op: UI sounds are disabled */
}

export function getSfxVolume(): number {
  return 0;
}

export function setSfxVolume(_v: number) {
  /* no-op: UI sounds are disabled */
}

export function preloadSfx() {
  /* no-op: UI sounds are disabled */
}

export function playSfx(_name: SfxName) {
  /* no-op: UI sounds are disabled */
}
