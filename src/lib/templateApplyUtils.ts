import type { Clip } from "@/context/MediaContext";

/** Timeline seconds occupied by a clip (source span divided by constant speed). */
export function clipSimulatedSeconds(clip: Pick<Clip, "in" | "out" | "speed">): number {
  const span = Math.max(0, clip.out - clip.in);
  const speed = clip.speed && clip.speed > 0 ? clip.speed : 1;
  return span / speed;
}
