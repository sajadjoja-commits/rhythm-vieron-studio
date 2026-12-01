import { registerPlugin } from "@/lib/native";

// All screens and services share one plugin registration.
let plugin: unknown;

export function getNativeMediaPlugin<T = any>(): T {
  if (!plugin) plugin = registerPlugin("VireonMedia");
  return plugin as T;
}
