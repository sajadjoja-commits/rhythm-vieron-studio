# VIERON Android UI Guide

> **Historical — superseded.** The native Android UI described here was removed. VIERON now ships the
> web UI itself inside a Capacitor container; see [ANDROID-NATIVE.md](./ANDROID-NATIVE.md).

**Status:** Native Android UI layer implemented on branch `vieron/hybrid-android`.
**Audience:** Mobile designers, Android engineers and QA working on the VIERON native shell.

---

## 1. Purpose

The web editor (`src/pages/Index.tsx` + `src/components/EditorScreen.tsx`) stays the single source of
truth for timeline editing, encoding and AI. The native Android layer adds the professional phone
experience around it: a dark, restrained design system, a native navigation shell and native screens for
everything that does not need the editor canvas.

Nothing here re-implements editor behaviour. Every native action either:

1. deep-links into the real web editor (via a validated query or the bridge command API), or
2. triggers a real native capability (media permission, MediaStore query, document picker).

---

## 2. Design system — `VireonUi.kt`

One object owns visual decisions so every native screen shares the same identity:

| Token | Value | Purpose |
|---|---|---|
| Spacing | 4 / 8 / 12 / 16 / 20 / 24 dp | `Ui.SPACE_XS` … `Ui.SPACE_2XL` |
| Radius | 10 / 14 / 18 / 24 dp | `Ui.RADIUS_S` … `Ui.RADIUS_XL` |
| Colour (night) | bg `#0B0D12`, surface `#141821`, border `#252C3A` | `VireonTheme` |
| Accent | `#5B8CFF` blue, `#9B7BFF` violet | actions / selection |

Components: `column`, `row`, `scroll`, `spacer`, `text`, `heading`, `title`, `body`, `label`, `card`,
`cardBody`, `sectionHeader`, `link`, `button`, `smallButton`, `chip`, `chipRow`, `scrollRow`, `badge`,
`dot`, `divider`, `progress`, `emptyState`, `stat`, `iconView`, `iconButton`, `stack`, `navigationRow`,
`oneLine`.

Rules:

- Colours are derived from night mode (`VireonTheme.isNight`), so the dark theme is the default while the
  light theme stays legible.
- No decorative affordances: every clickable view is wired by the hosting screen to a real action.
- Arabic (RTL) and English (LTR) both render through the platform sans family; locale is applied via
  `EditorPrefs` + `AppCompatDelegate.setApplicationLocales`.

---

## 3. Navigation shell — `LauncherActivity` + `NavModel`

Destinations: `HOME, CREATE, MEDIA, STUDIO, EFFECTS, AUDIO, AI, EXPORT, SETTINGS`.

- Five bottom destinations: Home / Create / Media / Studio / Settings.
- Studio children (`EFFECTS, AUDIO, AI, EXPORT`) live under the Studio hub and highlight the Studio tab.
- Back behaviour (`NavModel.backTarget`, `NavModel.owningDestination`):
  - studio child → back to Studio,
  - top-level screen → back towards Home,
  - Home → system back (delegated to the activity).
- Top bar (`activity_launcher.xml`): contextual title + subtitle, back chevron for studio children,
    contextual top action (Home: refresh projects, Media: media permission/import).
- `VireonHost` is the single contract screens use; `ShellScreen` is the lifecycle interface each screen
  implements (`createView` / `onResume` / `onPause` / `onDestroy`).

---

## 4. Screens

| Destination | Screen | Real actions | Deep links |
|---|---|---|---|
| Home | `HomeScreen` | open project from native index, quick actions into Media / Effects / AI / Export, device + storage stats | — |
| Create | `CreateScreen` | aspect / resolution / fps / source → `EditorPrefs.creationConfig` → `host.createProject` | creation defaults |
| Media | `MediaScreen` | MediaStore query, filter/sort/search, permission gate, import | — |
| Studio | `StudioScreen` | hub cards into Effects / Audio / AI / Export | — |
| Effects | `EffectsScreen` | open editor panel for a chosen effect | `panel:<tool>` |
| Audio | `AudioScreen` | open editor audio tools | `panel:music` |
| AI | `AiScreen` | open editor AI panel / report local model state | `panel:ai` |
| Export | `ExportScreen` | open editor export dialog | `panel:export` + `export=1` |
| Settings | `SettingsScreen` | theme / language / editor bar prefs | — |

Every screen that needs an editor host calls `VireonHost.openEditor(...)`, which resolves the latest
project (native index) or creates a blank one with the saved creation config — so a deep link never opens
an empty editor when the user already has projects.

---

## 5. Editor integration (no engine changes)

### 5.1 Native → Web commands

The native editor bar (`MainActivity.buildEditorBar`) renders actions from `EditorPrefs.actions`
(default: undo / redo / split / delete / export, plus play / pause state sync). Tapping maps to commands:

```
undo | redo | split | delete | export | play | pause | import
panel:<tool>            // e.g. panel:filter, panel:ai, panel:music
```

The command reaches the web editor through:

```
VireonBridge.notifyEditorCommand(command)          // native
window.__vireonEditorCommand(command)             // JS bridge (src/lib/native/editorCommands.ts)
editorCommand handler in EditorScreen            // real handlers: undo/redo/split/delete/export/play, panel:<tool>
queue fallback                                   // commands issued before the editor mounted are queued
```

### 5.2 Web → native state

The editor pushes state through the `VireonEditor` native bridge plugin:

```
callNative("VireonEditor", "reportState", { state })   // canUndo, canRedo, hasMedia, hasSelection, playing, tool
VireonBridge.dispatch -> handleEditor -> onEditorState -> MainActivity.handleEditorState
```

The native side enables/disables undo / redo / split / delete / play / pause accordingly. The bar itself is
toggled by the `editor_bar` preference (2–6 actions).

### 5.3 Launch contract

`src/lib/native/launchProject.ts` validates the query produced by the native side:

- creation: `newProject=1&open=editor&aspect=<id>&resolution=<px>&fps=<fps>&source=<blank|media>[&projectName=<name>]`
- editor: `&panel=<tool>&export=1&exportQuality=<px>&exportFps=<fps>`
- unknown values are dropped; unsafe ids (`../`, >128 chars) are rejected.

The consumed params are cleared from the URL so later reloads fall back to normal storage.

---

## 6. Capability honesty

Native-only flags that are still `false` (no device required to change them later):

- `ai.nativeRuntime` — ONNX/WASM runs in the WebView today; native runtime is not shipped.
- `media.nativeEncode` — encoding stays on the Web engine.

Deep-linked editor actions are labelled honestly in the UI copy: AI / export / audio tools open real
editor panels; native encode / native AI are not claimed.

---

## 7. Testing

| Layer | Command | Notes |
|---|---|---|
| Shared/core launch validation | `npx vitest run src/lib/native/__tests__/launchProject.test.ts` | saved/new launches, creation defaults, export deep links, unsafe ids |
| Editor command routing | `npx vitest run src/lib/native/__tests__/launchProject.test.ts` | `editorCommands` queue + handler contract |
| Editor render integrity | `npx vitest run src/test/editorMount.test.tsx` | EditorScreen mounts without loops |
| Navigation model | `./gradlew testDebugUnitTest` (via `scripts/gradle-build.cjs`) | `NavModelTest` |
| Type safety | `npx tsc -p tsconfig.app.json --noEmit` | |
| Lint | `npx eslint <changed files>` | |
| Web build | `npm run build` | |
| Android build | `node scripts/gradle-build.cjs assembleDebug` | |
| APK ↔ dist | `node scripts/verify-apk-assets.cjs android/app/build/outputs/apk/debug/app-debug.apk` | byte-for-byte + fingerprint |

Full suites: `npx vitest run` (40 files / 321 tests green), `npm run build`, `assembleDebug`, APK verify.

---

## 8. Known limits

- No physical device / emulator was available in the development environment; runtime behaviour
  (system bars, MediaStore, SAF import, playback, OAuth, haptics, on-device AI) still needs on-device QA.
- The native editor bar optimises for real commands; custom user-picked tool sets are applied through the
  same command channel.
- Editor state push is throttled; the native bar reflects the last pushed editor state.
