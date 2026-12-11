# VIERON Hybrid Architecture

> **Historical — superseded.** The native launcher/UI slice described here was removed. VIERON now ships the
> web UI itself inside a Capacitor container; see [ANDROID-NATIVE.md](./ANDROID-NATIVE.md).

**Status:** Hybrid foundation plus the native launcher/project-index/Android UI slice implemented on branch
`vieron/hybrid-android` (additive; the proven Web path is untouched). New: `VIERON_ANDROID_UI_GUIDE.md`.
**Scope:** One repository, one business core, two UI layers, native Android services behind a versioned bridge.

---

## 1. Why hybrid

VIERON already ships a working Web build and a native Kotlin Android shell that hosts the bundled
web app in a `WebView`. Replacing the working editor wholesale would risk the exact regressions we
just fixed. The hybrid model therefore evolves the existing system instead of rewriting it:

- **Same business rules everywhere.** Timeline maths, export policy and AI runtime policy live in
  framework-free modules under `src/core`.
- **Different UI per platform.** The Web keeps its React screens; Android gets native chrome and
  native services (MediaStore, files, audio, background work, device memory) through the bridge.
- **No fake success.** A capability is only reported `true` when the platform can actually execute
  it. Unimplemented features (e.g. native video encoding) stay `false` and the system falls back to
  the proven Web path.

Nothing was deleted. The old `MediaContext`, `NativeService`, `VireonBridge` and web AI providers
keep working; new code wraps and re-uses them.

---

## 2. Layered model

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  UI LAYER                                                                    │
│                                                                              │
│  Web UI (React)                         Android UI                          │
│  src/pages, src/components              Native launcher (LauncherActivity)   │
│  src/context/MediaContext.tsx           + NativeChrome + system bars         │
│                                         (src/components/NativeChrome.tsx,    │
│                                         src/lib/native/androidChrome.ts)    │
│                                         + native launch splash (API 31+)     │
└───────────────────────────────┬──────────────────────────────┬───────────────┘
                                │                              │
┌───────────────────────────────▼──────────────────────────────▼───────────────┐
│  SHARED CORE  (no DOM, no React, no WebView APIs)                            │
│                                                                              │
│  src/core/media/types.ts        canonical MediaItem / Clip / Keyframe        │
│  src/core/media/timeline.ts     trim, speed, keyframes, playhead mapping     │
│  src/core/projects/types.ts     project metadata contract                    │
│  src/core/video/engine.ts       unified export engine selection              │
│  src/core/ai/runtime.ts         native vs web AI runtime selection           │
│  src/core/platform/            capability model + normalisation              │
│      capabilities.ts                                                         │
└───────────────────────────────┬──────────────────────────────┬───────────────┘
                                │                              │
┌───────────────────────────────▼──────────────┐  ┌────────────▼───────────────┐
│  PLATFORM ADAPTERS (TypeScript)              │  │  NATIVE ANDROID SERVICES    │
│                                              │  │  (Kotlin)                   │
│  src/lib/native/index.ts   protocol v2       │  │  VireonBridge.kt            │
│  src/lib/native/androidChrome.ts             │  │   ├─ VireonMedia            │
│  src/lib/native/launchProject.ts             │  │   ├─ VireonFilesystem       │
│  src/services/NativeService.ts               │  │   ├─ VireonShare/Browser    │
│  src/services/media/AndroidMediaProvider.ts  │  │   ├─ VireonHaptics/App      │
│  src/services/platform/                      │  │   ├─ VireonSystem  (new)    │
│      NativeCapabilityService.ts              │  │   └─ VireonProjects (new)   │
│      NativeProjectIndex.ts     (new)         │  │  ProjectIndexStore.kt (new) │
│  src/services/ai/*                            │  │  BridgeProtocol.kt  (new)   │
│                                              │  │   ├─ CapabilityReporter     │
│                                              │  │   ├─ OperationRegistry      │
│                                              │  │   ├─ SystemBarController    │
│                                              │  │   └─ NetworkReporter        │
└───────────────────────────────┬──────────────┘  └────────────┬───────────────┘
                                │                              │
                                └───────── JSON bridge ────────┘
                                  https://appassets.androidplatform.net
```

**Dependency rule:** UI → shared core → (platform adapters) → native. The shared core must never
import `src/context`, React, `window`, `document` or `@/lib/native`. That is what makes it safe to
reuse from the Android UI, a worker or a background job.

---

## 3. Data flow

### 3.1 Editor timeline (Web and Android)

```
user gesture
   │
   ▼
Web screen (React)  ──►  MediaContext state
                              │
                              ├─► src/core/media/timeline.ts   (pure maths)
                              │       clipTimelineLen, resolveTimelineTime, totalDuration
                              │
                              └─► src/core/video/engine.ts    (policy)
                                      selectVideoEngine()
                                        │
                    ┌───────────────────┴────────────────────┐
                    ▼                                        ▼
          native-fast-path                            web-render
          (single trim, no effects)                   (captions/filters/VFX/
                    │                                  multi-clip/overlays)
                    ▼                                        ▼
     VireonMedia.exportMediaNatively                 existing canvas export
                    │
                    ▼
     MediaExtractor + MediaMuxer → MediaStore
     (progress events + cancellation)
```

### 3.2 Capability discovery

```
App start
  │
  ▼
NativeChrome / feature code
  │
  ▼
getCachedCapabilities()  ──sync──►  VireonNative.getInfo()
  │                                   (bootstrap JSON, no round-trip)
  │
  └──async (force)──► VireonSystem.getCapabilities()
                          │
                          ▼
                    CapabilityReporter.describe()
                      device / storage / media / ai / system
                          │
                          ▼
                    normalizeCapabilities()
                          │
                          ▼
                    shared NativeCapabilities object
```

### 3.3 AI task

```
feature code
   │
   ▼
AIService.getRuntimePlan(task)  ──►  src/core/ai/runtime.ts
                                         selectAIRuntime(task, capabilities)
                                           │
                 ┌─────────────────────────┼─────────────────────────┐
                 ▼                         ▼                         ▼
          native-whisper              native-mlkit              web-onnx / web-wasm
          (if registered)             (if registered)           (current default)
```

Today the native AI plugins are intentionally **not registered**, so the selector returns the
bundled ONNX/WASM providers. The routing is real; only the destination is currently the Web engine.

### 3.4 Native launcher → project index → editor

```
LauncherActivity
  │ reads filesDir/projects/index.json (metadata only)
  │ renders real device capabilities via CapabilityReporter
  ▼
user taps a project
  │ cold start: MainActivity gets projectId + open=editor
  │ warm start: bridge event 'openProject' (no WebView reload)
  ▼
MediaContext.loadProject(id)  ──►  IndexedDB (STORE_PROJECTS + STORE_FILES)
  │
  ▼
EditorScreen (real project content)

Autosave / delete / list
  │
  ▼
src/services/platform/NativeProjectIndex.ts
  │ VireonProjects.upsert / remove / syncIndex
  ▼
ProjectIndexStore (atomic JSON mirror, max 500 entries)
```

The mirror stores only `id`, `name`, `updatedAt`, `duration` and `preset`. Project content never
leaves IndexedDB, and the launcher never shows a row that the web database did not save. If the
index is missing (first launch), the launcher shows an honest empty state; opening the editor once
performs a full sync.

---

## 4. Native bridge v2 contract

File: `android/app/src/main/java/com/vireon/ai/VireonBridge.kt` and `src/lib/native/index.ts`.

### 4.1 Request

```json
{
  "id": 42,
  "plugin": "VireonMedia",
  "method": "exportMediaNatively",
  "args": { "inputUri": "...", "startTime": 2, "endTime": 8 },
  "protocol": 2,
  "operationId": "op_1712345678_ab12"
}
```

All v2 fields are optional on the Kotlin side, so a v1 front-end still works.

### 4.2 Response

Success: `window.__vireonBridge.resolve(id, true, json)`

Failure: `window.__vireonBridge.resolve(id, false, json)` where the payload is:

```json
{
  "code": "VERIFY_FAILED",
  "message": "Saved file is smaller than expected",
  "details": { "expected": 100, "actual": 80 },
  "cancelled": false
}
```

### 4.3 Progress

Kotlin emits:

```json
{ "operationId": "op_...", "processed": 2400000, "total": 6000000,
  "ratio": 0.4, "stage": "exporting" }
```

as the event `operationProgress`. TypeScript routes it to the `onProgress` callback of the matching
`callNative()` call and throttles Kotlin emission to ~10 Hz.

### 4.4 Cancellation

1. JS calls `cancelNativeOperation(operationId)` (or `VireonMedia.cancelMediaOperation`).
2. Kotlin `OperationRegistry.cancel()` succeeds **only if the operation is still active**.
3. The export loop checks `operations.throwIfCancelled()` every sample.
4. The originating promise rejects with `{ code: "CANCELLED", cancelled: true }`.
5. Temporary files / pending MediaStore rows are deleted by the existing cleanup path.

### 4.5 Capability discovery

`VireonNative.getInfo()` (synchronous bootstrap) and `VireonNative.getCapabilities()` /
`VireonSystem.getCapabilities()` return:

```json
{
  "native": true,
  "platform": "android",
  "protocolVersion": 2,
  "bridgeVersion": "2.0",
  "sdkInt": 34,
  "freeStorageBytes": 123456789,
  "plugins": ["VireonNative", "VireonMedia", "..."],
  "capabilities": {
    "device": { "abis": ["arm64-v8a"], "cpuCores": 8, "memoryClassMB": 512,
                "totalMemoryMB": 12000, "availableMemoryMB": 4200,
                "performanceTier": "flagship" },
    "storage": { "freeBytes": 123456789, "totalBytes": 128000000000, "mediaStore": true },
    "media":   { "nativeMetadata": true, "nativeThumbnails": true,
                 "nativeFastPathExport": true, "nativeEncode": false, "webRender": true },
    "ai":      { "nativeRuntime": false, "onnx": true, "mlkit": false,
                 "whisperCpp": false, "webFallback": true },
    "system":  { "edgeToEdge": true, "systemBars": true,
                 "deepLinks": true, "backgroundJobs": false }
  }
}
```

### 4.6 Unsafe-call prevention

| Guard | Where |
|---|---|
| Unknown plugin / method rejected | Kotlin `dispatch()` → `PLUGIN_NOT_FOUND` / `METHOD_NOT_FOUND` |
| `_private`, `exec`, `eval`, `shell`, raw file methods rejected | TS `callNative()` → `UNSAFE_METHOD` |
| Arguments must be a plain object | TS `callNative()` → `INVALID_ARGS` |
| Message size ceiling (32 MB) | TS `callNative()` → `MESSAGE_TOO_LARGE` |
| Chunk size ceiling (8 MB base64) | Kotlin `writeChunk()` → `CHUNK_TOO_LARGE` |
| Path traversal blocked | Kotlin `resolveFile()` / `resolveDirectory()` → `PATH_TRAVERSAL` |
| MediaStore write verified after finalise | Kotlin `finishSaveFile()` → `VERIFY_FAILED` |

There is no reflection or dynamic method invocation anywhere in the bridge.

---

## 5. Unified video engine

`src/core/video/engine.ts` is the only place that decides how a timeline is rendered.

| Condition (Android) | Engine | Re-encode |
|---|---|---|
| Web / browser | `web-render` | yes |
| Empty timeline | `web-render` | yes |
| Device reports no fast path | `web-render` | yes |
| More than one clip | `web-render` (or `native-render` if `nativeEncode`) | yes |
| Captions / filters / VFX / overlays / extra audio | `web-render` (or `native-render` if `nativeEncode`) | yes |
| Clip has transition or non-1× speed | `web-render` (or `native-render` if `nativeEncode`) | yes |
| Image clip | `web-render` | yes |
| No native path/URI | `web-render` | yes |
| Single video clip, trim only | `native-fast-path` | no |

`src/services/media/exportDecision.ts` is now a thin backwards-compatible facade over this policy.
`ExportDialog` passes live capabilities, so the decision uses real device data instead of guesses.

**Honesty rule:** `native-render` is never selected unless `capabilities.media.nativeEncode === true`.
No native encoder is registered today, so that branch is dormant and documented as future work.

---

## 6. AI runtime

`src/core/ai/runtime.ts` maps tasks to a runtime:

| Task | Preferred | Current fallback |
|---|---|---|
| captions / transcription | `native-whisper` if registered | `web-wasm` |
| segmentation / face detection | `native-mlkit` if registered | `web-onnx` |
| upscale / object removal / background removal | `native-onnx` if registered | `web-onnx` → `web-wasm` |

Text-to-image generation was removed from the product: the app ships no diffusion
weights, no cloud image provider, and no AI Studio entry that implies one.

`AIService.getRuntimePlan(task)` exposes the selection. Memory budgeting is derived from the
device performance tier (`aiMemoryBudgetMB`), so low-tier devices can refuse a model before loading
it instead of crashing.

---

## 7. Android native services

| Plugin | Responsibility | Status |
|---|---|---|
| `VireonMedia` | MediaStore, metadata, thumbnails, fast-path export, storage diagnostics | implemented |
| `VireonFilesystem` | sandboxed read/write/mkdir/readdir/stat | implemented |
| `VireonShare` / `VireonBrowser` | share sheet, external OAuth browser | implemented |
| `VireonHaptics` | vibration feedback | implemented |
| `VireonApp` | deep links / launch URL | implemented |
| `VireonSystem` | device memory, storage, network, system bars | **new in this slice** |
| `VireonProjects` | metadata mirror for the native launcher | **new in this slice** |

`VireonSystem.setSystemBars` is what gives Android its own chrome behaviour: the status and
navigation bars follow the app theme (including light/dark icon contrast), driven by
`NativeChrome` from the shared React tree. On the web it is a no-op.

Android 12+ additionally uses a branded native splash (`res/values-v31/styles.xml`) so the first
frame is the Vireon background/icon rather than a bare window while the 287 MB bundle loads.

### 7.1 Native launcher

`LauncherActivity` (classic Views, no Compose) is the MAIN/LAUNCHER entry point. It shows:

- the Vireon brand and a real device card (`CapabilityReporter`: ABI-independent model, bridge
  protocol, performance tier, live memory, free/total storage);
- the saved-project list read from `filesDir/projects/index.json`;
- **New project** and **Open editor** actions, plus a manual refresh.

Tapping a project opens `MainActivity` with `projectId` and `open=editor`. A cold start passes a
validated query to the web bundle; a warm start emits the `openProject` bridge event so
`MediaContext.loadProject(id)` runs in place and the WebView is never reloaded. `newProject` works
the same way. **Open editor** on a warm start emits `openEditor`, which reveals the editor on the
project already hydrated in the WebView instead of swapping it for whatever is newest on disk.
Invalid ids are rejected in both Kotlin and TypeScript.

`VireonProjects` is a metadata-only mirror:

| Method | Behaviour |
|---|---|
| `getIndex` | returns the normalised, recency-sorted list |
| `syncIndex` | atomically replaces the mirror with the web list (max 500) |
| `upsert` | inserts/updates one project after autosave |
| `remove` | removes one project after a real delete |

`ProjectIndexStore` validates ids (`[A-Za-z0-9._:-]{1,128}`), caps names at 200 chars, rejects
non-finite durations, and writes through a temp file + rename. It never stores project content, and
the launcher never fabricates rows when the mirror is empty. The launcher renders the 50 most recent
projects for speed; the complete list remains in the web Projects screen.


---

## 8. Rollout and guardrails

1. **Additive first.** New shared-core modules re-export the old types; `MediaContext` still owns
   project state and persistence. No storage format changed.
2. **Parity gates.** Web production build, TypeScript, full test suite, Android Gradle build and
   the APK ↔ `dist` byte comparison must all pass before anything old is removed.
3. **Feature flags by capability, not by branch.** If a device does not report a capability, the
   code takes the proven path. Nothing is enabled by optimistic assumptions.
4. **No new project, no new framework runtime.** One repository; the Android UI lives beside the
   Web UI and re-uses the shared core.

### Next slices (not done yet)

- Migrate project persistence (IndexedDB) into `src/core/projects` behind a repository interface,
  so the native side could own storage on platforms without a WebView.
- Device-test the launcher, warm/cold project navigation, autosave mirroring and system bars on
  Android 8–15 (no emulator or physical device is attached in this environment).
- Register and device-test native AI plugins, then flip `ai.nativeRuntime` to `true`.
- Implement a native encoder and only then enable `media.nativeEncode`.

---

## 9. Verification (this slice)

| Check | Result |
|---|---|
| `npx tsc -p tsconfig.app.json --noEmit` | 0 errors |
| `npx vitest run` | 40 files / 321 tests passed |
| `npm run build` | success |
| `node scripts/sync-android-assets.cjs` | 162 files, 286.9 MB |
| `node scripts/gradle-build.cjs assembleDebug` | `BUILD SUCCESSFUL` |
| `node scripts/verify-apk-assets.cjs ...` | APK matches `dist` byte-for-byte (160 files, 18 WASM, 19 models) |

Debug APK SHA-256: `FE70FA99B1E823B2FD412D250FCBE6B852D904973BD039EC9B3233AFA65825BB`.

**Still requires a physical device:** runtime behaviour of the launcher, warm/cold project
navigation, `WebView` shell, OAuth callback, MediaStore export, camera/mic permissions, system-bar
appearance, progress/cancel UX and on-device AI. The build proves the code compiles and packages; it
cannot prove device behaviour.
