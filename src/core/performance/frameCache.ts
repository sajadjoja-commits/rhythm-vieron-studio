/**
 * Vireon Shared Core — Byte-budgeted frame cache
 * ==============================================
 *
 * A small LRU keyed by `mediaId:frameIndex`. The budget is expressed in bytes,
 * not entries, so a 4K frame and a 360p thumbnail cannot silently blow the
 * heap. `get` promotes an entry to most-recently-used; `set` evicts from the
 * cold end until the budget fits.
 */

export interface FrameCacheStats {
  entries: number;
  bytes: number;
  maxBytes: number;
  hits: number;
  misses: number;
  evictions: number;
  hitRate: number;
}

interface CacheEntry<T> {
  value: T;
  bytes: number;
}

export class FrameCache<T> {
  private map = new Map<string, CacheEntry<T>>();
  private bytes = 0;
  private maxBytes: number;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(maxBytes: number) {
    this.maxBytes = Math.max(0, Math.floor(maxBytes));
  }

  get(key: string): T | undefined {
    const entry = this.map.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }
    // Promote to most-recently-used.
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits++;
    return entry.value;
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  /**
   * Inserts or replaces an entry. `bytes` is clamped to at least 1 so a buggy
   * caller cannot create an unbounded cache. Returns true when stored.
   */
  set(key: string, value: T, bytes: number): boolean {
    const size = Math.max(1, Math.ceil(bytes));
    if (size > this.maxBytes) return false;

    const existing = this.map.get(key);
    if (existing) {
      this.bytes -= existing.bytes;
      this.map.delete(key);
    }

    this.map.set(key, { value, bytes: size });
    this.bytes += size;
    this.evictToBudget();
    return true;
  }

  delete(key: string): boolean {
    const entry = this.map.get(key);
    if (!entry) return false;
    this.bytes -= entry.bytes;
    this.map.delete(key);
    return true;
  }

  clear(): void {
    this.map.clear();
    this.bytes = 0;
  }

  resize(maxBytes: number): void {
    this.maxBytes = Math.max(0, Math.floor(maxBytes));
    this.evictToBudget();
  }

  /** Resets counters without dropping cached frames. */
  resetStats(): void {
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }

  stats(): FrameCacheStats {
    const total = this.hits + this.misses;
    return {
      entries: this.map.size,
      bytes: this.bytes,
      maxBytes: this.maxBytes,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      hitRate: total > 0 ? this.hits / total : 0,
    };
  }

  private evictToBudget(): void {
    while (this.bytes > this.maxBytes && this.map.size > 0) {
      const oldestKey = this.map.keys().next().value as string | undefined;
      if (oldestKey === undefined) break;
      const entry = this.map.get(oldestKey);
      if (!entry) break;
      this.bytes -= entry.bytes;
      this.map.delete(oldestKey);
      this.evictions++;
    }
  }
}

/** Stable frame key. Indexes are floored so 29.999 and 30.0 collide safely. */
export function frameKey(mediaId: string, frameIndex: number): string {
  return `${mediaId}:${Math.max(0, Math.floor(frameIndex))}`;
}

/** Timeline seconds -> source frame index (never negative). */
export function timeToFrameIndex(timeSeconds: number, fps: number): number {
  if (!(fps > 0) || !Number.isFinite(timeSeconds)) return 0;
  return Math.max(0, Math.floor(timeSeconds * fps + 1e-6));
}

/** Source frame index -> timeline seconds. */
export function frameIndexToTime(frameIndex: number, fps: number): number {
  if (!(fps > 0)) return 0;
  return Math.max(0, frameIndex) / fps;
}

/**
 * When the export FPS differs from the source FPS, snap the requested time to
 * the nearest source frame and report both the index and the exact time.
 */
export function mapFrameToSource(
  timeSeconds: number,
  sourceFps: number
): { index: number; snappedTime: number } {
  if (!(sourceFps > 0)) return { index: 0, snappedTime: Math.max(0, timeSeconds) };
  const index = Math.max(0, Math.round(timeSeconds * sourceFps));
  return { index, snappedTime: index / sourceFps };
}
