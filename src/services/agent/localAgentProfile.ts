/**
 * Device-profile-aware performance budgets for the on-device director.
 *
 * The 0.5B chat model runs on WASM and costs roughly 0.5s per generated token
 * on a single CPU thread. Planning must stay bounded on phones, so the prompt
 * size, history window and maximum generated tokens are derived from a
 * conservative device tier instead of always using desktop budgets.
 */

export type LocalAgentDeviceTier = "low" | "balanced" | "high";

export interface LocalAgentDeviceHints {
  /** `navigator.deviceMemory` (GB), when the browser exposes it. */
  deviceMemoryGB?: number;
  /** `navigator.hardwareConcurrency`, when the browser exposes it. */
  hardwareConcurrency?: number;
  /** True when SharedArrayBuffer/WASM threads are usable. */
  crossOriginIsolated?: boolean;
}

export interface LocalAgentDeviceProfile {
  tier: LocalAgentDeviceTier;
  deviceMemoryGB?: number;
  hardwareConcurrency?: number;
  singleThread: boolean;
  reasonAr: string;
  reasonEn: string;
}

export interface LocalAgentPlannerBudget {
  /** Hard cap for generated tokens in a planning turn. */
  maxNewTokens: number;
  /** Recent chat messages included in the planning prompt. */
  historyMessages: number;
  /** Per-message character cap for history lines. */
  historyChars: number;
  /** Character cap for the measured understanding summary. */
  understandingChars: number;
}

function readNavigatorHints(): LocalAgentDeviceHints {
  if (typeof navigator === "undefined") return {};
  const nav = navigator as unknown as {
    deviceMemory?: number;
    hardwareConcurrency?: number;
  };
  return {
    deviceMemoryGB: typeof nav.deviceMemory === "number" ? nav.deviceMemory : undefined,
    hardwareConcurrency:
      typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : undefined,
    crossOriginIsolated:
      typeof crossOriginIsolated !== "undefined" ? crossOriginIsolated === true : false,
  };
}

export function getLocalAgentDeviceProfile(
  hints: LocalAgentDeviceHints = readNavigatorHints()
): LocalAgentDeviceProfile {
  const memory = Number.isFinite(hints.deviceMemoryGB) ? hints.deviceMemoryGB : undefined;
  const cores = Number.isFinite(hints.hardwareConcurrency) ? hints.hardwareConcurrency : undefined;
  const singleThread = hints.crossOriginIsolated !== true;

  let tier: LocalAgentDeviceTier = "balanced";
  if ((memory !== undefined && memory <= 2) || (cores !== undefined && cores <= 2)) {
    tier = "low";
  } else if (memory !== undefined && cores !== undefined && memory >= 6 && cores >= 6) {
    tier = "high";
  }
  // Without WASM threads, cap the high tier to balanced so planning stays bounded.
  if (singleThread && tier === "high") tier = "balanced";

  const memoryLabel = memory !== undefined ? `${memory} GB RAM` : "RAM unknown";
  const coresLabel = cores !== undefined ? `${cores} cores` : "cores unknown";
  const reasonEn = `${memoryLabel}, ${coresLabel}, ${singleThread ? "single-thread WASM" : "2-thread WASM"} → ${tier} profile.`;
  const reasonAr =
    tier === "low"
      ? "جهاز محدود؛ خطة التخطيط مقيدة لتجنب البطء أو نفاد الذاكرة."
      : tier === "high"
        ? "جهاز قوي مع خيوط WASM؛ ميزانية تخطيط أوسع قليلًا."
        : "ملف متوازن؛ ميزانية تخطيط متوسطة مناسبة للهواتف.";
  return {
    tier,
    ...(memory !== undefined ? { deviceMemoryGB: memory } : {}),
    ...(cores !== undefined ? { hardwareConcurrency: cores } : {}),
    singleThread,
    reasonAr,
    reasonEn,
  };
}

export function getLocalAgentPlannerBudget(
  profile: LocalAgentDeviceProfile = getLocalAgentDeviceProfile()
): LocalAgentPlannerBudget {
  switch (profile.tier) {
    case "low":
      return {
        maxNewTokens: 72,
        historyMessages: 2,
        historyChars: 120,
        understandingChars: 140,
      };
    case "high":
      return {
        maxNewTokens: 120,
        historyMessages: 6,
        historyChars: 200,
        understandingChars: 260,
      };
    default:
      return {
        maxNewTokens: 96,
        historyMessages: 4,
        historyChars: 160,
        understandingChars: 220,
      };
  }
}
