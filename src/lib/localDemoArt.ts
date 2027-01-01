/** Photographic references shared by filter, VFX and transition cards. */
import portrait from "@/assets/editor/studio-portrait.webp.asset.json";
import nature from "@/assets/editor/alpine-lake.webp.asset.json";
import city from "@/assets/editor/neon-street.webp.asset.json";
export type DemoSceneVariant = "portrait" | "nature" | "city";
const scenes: Record<DemoSceneVariant, string> = { portrait: portrait.url, nature: nature.url, city: city.url };
export function localDemoScene(_seed: string, variant: DemoSceneVariant = "portrait"): string {
  return scenes[variant];
}
export const LOCAL_FILTER_PROMO_IMAGE = portrait.url;
export const LOCAL_TRANSITION_SAMPLE_A = nature.url;
export const LOCAL_TRANSITION_SAMPLE_B = city.url;
export const LOCAL_VFX_SCENE_IMAGE = portrait.url;
