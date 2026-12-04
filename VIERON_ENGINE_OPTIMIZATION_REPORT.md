# VIERON Engine Optimization Report

**Date:** 2026-12-04
**Scope:** timeline, preview, rendering, export, Android native path, memory
**Rule applied:** no optimization is claimed unless it was measured. The numbers
below come from `reports/engine-benchmark.json`, produced by the test suite in
this repository (Node v24.22.1). Device GPU/encoder throughput was **not**
measurable in this environment and is not claimed.

---

## 1. Audit first: what the engine already had

The existing engine was not replaced. The audit found a mature pipeline, so the
work targeted real gaps instead of a rewrite.

| Area | Already present | Gap found |
|---|---|---|
| Export | WebCodecs streaming encoder, MP4/WebM muxers, OPFS disk-backed target, FFmpeg WASM and MediaRecorder fallbacks, backpressure, post-export `validateExportedVideo` | No shared, testable engine policy; no pre-flight disk-space decision |
| Rendering | Frame work off the UI thread, preload plan with dedup + `runWithConcurrency`, seek tolerance, contain-size helpers | No bounded, priority-aware task scheduler with cancellation/retry |
| Memory | `VideoMemoryManager` scopes, object-URL disposal, OPFS cleanup | Caches were not released deterministically on project switch; no byte-budgeted cache |
| Timeline | Memoized clip elements, keyframe signature to avoid repaints | Every clip was mounted and laid out on every project, including off-screen clips |
| Preview | Two-video A/B preview, robust seeking, processed-video verification | No frame-accurate source-FPS mapping helper; no tier-based preview budget |
| Android | Native `MediaExtractor`/`MediaMuxer` fast path, MediaStore streaming, bridge | No Media3 Transformer comparison; native encoder intentionally absent |
| Timing | Shared `core/media/timeline` used speed-aware lengths | `Timeline.tsx` still used `out - in`, so speed ≠ 1 caused a visual/playhead mismatch |

### Android / Media3 decision

Media3 Transformer was reviewed as an option, but the app already ships a native
`MediaExtractor` → `MediaMuxer` fast path and the web editor already renders
effects/text/transitions. Adding Transformer would create a **second renderer**
without a measured comparison, and it would not render the existing web canvas
composition. It was therefore **not added**. `nativeEncode` stays `false`; the
UI keeps its honest capability labels. No native encoding performance is claimed.

---

## 2. Changes made

### 2.1 Timeline virtualization (real UI integration)

New pure core module: `src/core/performance/timelineViewport.ts`

- `buildClipIndex()` builds cumulative `[start, end)` spans **once per clip list**.
- `selectVisibleFromIndex()` finds visible clips in `O(log n + k)` using a
  binary search over precomputed starts.
- `shouldVirtualize()` only activates for **≥ 40 clips** and never while
  reordering, where every card must stay mounted for the drag animation.
- `Timeline.tsx` now mounts only clips intersecting the visible time window
  (half viewport + 2 s margin), keeps the selected clip mounted, and also skips
  off-screen transition cut buttons.
- Off-screen clips are skipped **after** their absolute offset is accumulated,
  so visible clips never move.

**Timing correctness fix:** all timeline-space lengths in `Timeline.tsx` now use
`clipTimelineLen()` (`(out - in) / speed`) instead of `out - in`. This makes the
clip width, playhead hit-test, trim anchoring and keyframe windows agree with
the shared core and the exporter when speed ≠ 1.

### 2.2 Byte-budgeted frame cache

`src/core/performance/frameCache.ts`

- LRU keyed by `mediaId:frameIndex`.
- Budget in **bytes**, not entries, so 4K and 360p frames cannot be treated as
  equal. Oversized frames are rejected instead of silently blowing the heap.
- Tracks hits/misses/evictions/hit-rate for diagnostics.
- Source-FPS mapping helpers: `timeToFrameIndex`, `mapFrameToSource`,
  `frameIndexToTime` for preview/export when project FPS ≠ source FPS.

### 2.3 Bounded task scheduler

`src/core/performance/taskScheduler.ts`

- Configurable concurrency, priority queue (higher first, FIFO within a tier),
  cooperative `AbortSignal`, bounded retries, `cancelAll()`, `drain()` and stats.
- Prevents unbounded parallel decode/encode work on low-memory devices.

### 2.4 Memory budget and deterministic project release

`src/core/performance/memoryBudget.ts` and `resourceRegistry.ts`

- Tier budgets (`low 32 MB` … `flagship 192 MB`) clamped to 10% of reported RAM,
  never below 16 MB.
- Preview scale caps per tier; an unknown memory size drops one tier.
- `MemoryLedger` reserves/releases bytes and records rejected reservations.
- `MediaContext.newProject()` and `loadProject()` now call
  `releaseProjectResources()` before the next project allocates, so frame
  caches/decoder pools are freed on project switch instead of waiting for the
  WebView to die.

### 2.5 Export policy and pre-flight checks

`src/core/export/enginePolicy.ts` + `verification.ts`

- `chooseExportProfile()` derives format/codec/bitrate/FPS from the capability
  model; low-tier devices are capped at 30 fps and use an H.264 baseline codec.
- `canStartExport()` refuses an export when free space is unknown or below
  output estimate + 25% headroom — before encoding starts.
- `verifyExportArtifact()` requires size, video stream, expected audio, duration
  within tolerance and non-zero sample counts. The existing
  `validateExportedVideo()` remains the final gate; success is still only
  reported after it passes.

No export path was switched to native encoding, and no format support was
invented: MP4 is the default, WebM only when a renderer exists.

---

## 3. Before / after measurements

Source artifact: `reports/engine-benchmark.json`
Run: **2026-12-04T09:52:27Z**, Node **v24.22.1**
Method: warm-up + repeated measured iterations; median reported. These are
pure-JavaScript algorithm timings, not device frame rates.

| Benchmark | Baseline | After | Speedup |
|---|---|---|---|
| Timeline visible selection (20,000 clips, 300 frames) | full scan every frame: **38.57 ms** median | prebuilt index + binary search: **0.31 ms** median | **124.9×** |
| Frame cache lookup (20,000 accesses, 2,000-key working set) | array linear scan + FIFO: **159.77 ms** | `Map` LRU + byte budget: **9.35 ms** | **17.1×** |
| Bounded task scheduling (60 tasks, 1 ms I/O latency) | sequential await: **756.0 ms** | concurrency = 4: **149.7 ms** | **5.1×** |

Repeat runs of the same suite produced **176.8×–313.2×** for timeline selection,
**17.1×–26.6×** for the cache and **3.6×–5.1×** for the scheduler. The committed
JSON is one reproducible run; the range is reported instead of cherry-picking.

### Timeline DOM work (derived from the measured visible count)

- Visible clips per frame measured: **26.3** out of **20,000**.
- Worst-case mounted clip cards before: 20,000.
- After: 27 (26 visible + selected/edge handling).
- Derived reduction: **≈ 740× fewer mounted clip cards** for that project, and
  per-frame selection CPU drops from 38.57 ms to 0.31 ms in the benchmark.
- For timelines under 40 clips virtualization is disabled, so short projects
  keep the exact previous DOM structure.

### Memory retention (measured, deterministic)

- Frame cache budget test: 200 × 64 KB frames attempted (**12.5 MB**).
- Retained after eviction: **≤ 1,048,576 bytes** (16 frames), i.e. the cache
  stays inside its 1 MB budget instead of growing with playback.
- Project release test: every registered cleanup runs once; cached entries and
  byte count return to 0.

### What is **not** claimed

- No measured device FPS, decode latency, thermal behaviour or export throughput.
- No comparison against Media3 Transformer; it was deliberately not added.
- No claim that native encoding exists (`nativeEncode: false`).
- Real camera/mic, SAF import, MediaStore playback and exported-file playback
  still require a physical Android device. The APK build is verified; runtime
  on-device is not verified in this environment.

---

## 4. Required test matrix

All rows are automated in the repository. “Algorithm level” means the decision
logic and lifecycle are tested; hardware playback is explicitly out of scope.

| Scenario | Test | Result |
|---|---|---|
| Short video | 1.5 s single clip always visible (`engineScenarios`) | pass |
| Long video | 12,000 clips = 36,000 s; only 10–40 mounted around playhead | pass |
| Multiple tracks | project duration = longest of video/audio tracks | pass |
| High resolution | 4K profile, bounded bitrate, space estimate | pass |
| Effects + text + audio | verification requires expected audio + duration | pass |
| Export cancellation | active + queued tasks reject with `TaskAbortedError` | pass |
| Storage full | pre-flight blocks before encoding | pass |
| App exit during processing | project cleanups release cache/bytes | pass |
| Speed ≠ 1 timing | timeline length uses `clipTimelineLen`; core tests | pass |

Commands:

```powershell
npx vitest run src/core/performance/__tests__/engineBenchmarks.test.ts
npx vitest run src/core/performance src/core/export
npx tsc -p tsconfig.app.json --noEmit
npx vitest run
```

---

## 5. Files added / changed

**Added**

- `src/core/performance/benchmark.ts`
- `src/core/performance/timelineViewport.ts`
- `src/core/performance/frameCache.ts`
- `src/core/performance/taskScheduler.ts`
- `src/core/performance/memoryBudget.ts`
- `src/core/performance/resourceRegistry.ts`
- `src/core/export/enginePolicy.ts`
- `src/core/export/verification.ts`
- `src/core/performance/__tests__/*` (6 suites + benchmark)
- `src/core/export/__tests__/*` (2 suites)
- `reports/engine-benchmark.json` (regenerated by the benchmark suite)

**Changed**

- `src/components/editor/Timeline.tsx` — virtualization + speed-aware lengths
- `src/context/MediaContext.tsx` — release project resources on new/load
- `src/core/media/timeline.ts` — `clipTimelineLen` accepts the minimal shape

No existing engine was removed. The Web export path, native fast path and all
editor features remain in place.

### Verification run

- `npx tsc -p tsconfig.app.json --noEmit` → **0 errors**
- `npx vitest run` → **372 passed / 49 files**
- `npm run build` → success
- `node scripts/sync-android-assets.cjs` → 162 files (286.9 MB)
- `node scripts/gradle-build.cjs assembleDebug` → **BUILD SUCCESSFUL**, APK 283.2 MB
- `node scripts/verify-apk-assets.cjs` → APK matches the web bundle byte-for-byte
  (160 compared files, 18 WASM, 19 models)

---

## 6. Residual risks / next steps on real hardware

1. Run the app on a physical Android device and capture: cold start, preview
   playback FPS, seek latency, export time and peak RAM with Android Studio
   Profiler. These are the missing “after” numbers for preview/export.
2. Measure a 4K/60 project with 100+ clips on a low-tier device to validate the
   tier budgets in practice.
3. Compare the current native `MediaExtractor`/`MediaMuxer` fast path with Media3
   Transformer on the same device **before** considering a switch.
4. Watch for clip mount/unmount churn during fast scrubbing on OLED/low-end
   devices; the 0.5 s playhead bucket is tunable.
