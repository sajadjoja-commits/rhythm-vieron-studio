/**
 * Vireon Shared Core — Benchmark harness
 * ======================================
 *
 * Dependency-free timing helpers used by the engine micro-benchmarks and by
 * the report. It never claims device performance: it only measures the code
 * that runs in the current JS runtime.
 */

export interface BenchmarkStats {
  iterations: number;
  totalMs: number;
  meanMs: number;
  medianMs: number;
  minMs: number;
  p95Ms: number;
}

/** High-resolution clock with a safe fallback. */
export function nowMs(): number {
  const perf = typeof globalThis !== "undefined" ? (globalThis as any).performance : undefined;
  if (perf && typeof perf.now === "function") return perf.now();
  return Date.now();
}

/** Linear-interpolated percentile of a sorted numeric array. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (p <= 0) return sorted[0];
  if (p >= 1) return sorted[sorted.length - 1];
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  const weight = pos - lo;
  return sorted[lo] * (1 - weight) + sorted[hi] * weight;
}

function summarize(samples: number[], totalMs: number): BenchmarkStats {
  const sorted = [...samples].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = n > 0 ? samples.reduce((acc, v) => acc + v, 0) / n : 0;
  return {
    iterations: n,
    totalMs,
    meanMs: mean,
    medianMs: percentile(sorted, 0.5),
    minMs: sorted.length ? sorted[0] : 0,
    p95Ms: percentile(sorted, 0.95),
  };
}

/**
 * Runs `fn` a number of times after warm-up and returns aggregate stats.
 * Each sample is the wall time of one call. Total time includes all calls.
 */
export function measureSync(
  fn: (iteration: number) => void,
  iterations = 50,
  warmup = 5
): BenchmarkStats {
  for (let i = 0; i < warmup; i++) fn(i);
  const samples: number[] = [];
  const totalStart = nowMs();
  for (let i = 0; i < iterations; i++) {
    const start = nowMs();
    fn(i);
    samples.push(nowMs() - start);
  }
  return summarize(samples, nowMs() - totalStart);
}

/** Async variant of {@link measureSync}. */
export async function measureAsync(
  fn: (iteration: number) => Promise<void>,
  iterations = 20,
  warmup = 2
): Promise<BenchmarkStats> {
  for (let i = 0; i < warmup; i++) await fn(i);
  const samples: number[] = [];
  const totalStart = nowMs();
  for (let i = 0; i < iterations; i++) {
    const start = nowMs();
    await fn(i);
    samples.push(nowMs() - start);
  }
  return summarize(samples, nowMs() - totalStart);
}

/** Rounds for stable report output. */
export function round(value: number, digits = 3): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

/** Human-readable one-line summary. */
export function formatStats(label: string, stats: BenchmarkStats): string {
  return [
    label,
    `total=${round(stats.totalMs, 2)}ms`,
    `median=${round(stats.medianMs, 4)}ms`,
    `p95=${round(stats.p95Ms, 4)}ms`,
    `n=${stats.iterations}`,
  ].join(" ");
}
