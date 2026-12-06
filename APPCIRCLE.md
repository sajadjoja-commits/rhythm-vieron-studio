# Building the Vireon APK with Appcircle

Vireon ships one UI: the web bundle. Capacitor wraps that bundle for Android
(and iOS) — see [ANDROID-NATIVE.md](./ANDROID-NATIVE.md). There is no separate
native UI to build.

## Appcircle setup (UI)

1. **Connect repository**
   `https://github.com/sajadjoja-commits/rhythm-vieron-studio.git`
   Branch: the branch you merge to (`main`).

2. **Build configuration**
   - Platform: **Android**
   - Build method: **Custom Script**
   - Working directory: repository root
   - Node version: **20**
   - JDK: **17** (Gradle 8.4 + AGP 8.2 support JDK 17 and 21)
   - Android SDK: platform 34 + build-tools 34.0.0

3. **Custom build command**

   ```bash
   chmod +x scripts/appcircle-build.sh
   ANDROID_VARIANT=assembleRelease ./scripts/appcircle-build.sh
   ```

   For a quick debug APK use `ANDROID_VARIANT=assembleDebug`.

4. **Environment variables** (Appcircle → Environment Variables)

   | Variable | Purpose |
   | --- | --- |
   | `VIREON_KEYSTORE_PATH` | Absolute path to the release keystore |
   | `VIREON_KEYSTORE_PASSWORD` | Keystore password |
   | `VIREON_KEY_ALIAS` | Key alias |
   | `VIREON_KEY_PASSWORD` | Key password |

   Without them Gradle produces an unsigned release APK (debug builds are signed
   automatically with the debug key). Appcircle's **Android Signing** step can
   also sign the artefact after the build.

5. **Artifact path**
   `android/app/build/outputs/apk/release/*.apk`
   (or `.../apk/debug/*.apk`)

6. **Post-build verification**
   The script stamps the bundle, runs `npx cap sync`, then
   `node scripts/verify-web-assets.cjs`, and finally inspects the APK. The build
   fails if the container does not carry the exact `dist/` bundle.

## What ends up inside the APK

```
assets/public/index.html          <- the UI
assets/public/assets/*.js|css     <- compiled app
assets/public/models/*.onnx       <- bundled Whisper / AI models (~93 MB)
assets/public/wasm/*              <- ONNX Runtime + MediaPipe + FFmpeg wasm
```

Capacitor serves `assets/public` from its local `https://localhost` origin, so
Web Workers, WASM, IndexedDB and the bundled ffmpeg runtime work exactly as on
the web. Nothing is fetched from `lovable.app` at runtime.

## Local build (Windows)

```powershell
npm install
npm run mobile:build:android   # build + stamp + cap sync + gradle + verify
```

Requires `ANDROID_HOME` (or `android/local.properties` with `sdk.dir`) and a
JDK 17+ in `JAVA_HOME`.
