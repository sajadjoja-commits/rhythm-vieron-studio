# Building the Vireon APK with Appcircle

The Android shell lives in `android/` and is a normal Gradle project. The web UI
must be compiled first and copied into `android/app/src/main/assets/public/`
before Gradle runs. `scripts/appcircle-build.sh` does all of it.

## Appcircle setup (UI)

1. **Connect repository**
   `https://github.com/sajadjoja-commits/rhythm-vieron-studio.git`
   Branch: `vieron/native-android-repair` (or the branch you merge it into).

2. **Build configuration**
   - Platform: **Android**
   - Build method: **Custom Script** (or "Build from source" with the commands below)
   - Working directory: repository root
   - Node version: **20**
   - JDK: **17** (Gradle 8.4 + AGP 8.2 support JDK 17 and 21)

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
   The script already runs `node scripts/verify-apk-assets.cjs <apk>` and fails
   the build if the APK does not contain the exact `dist/` bundle.

## What ends up inside the APK

```
assets/public/index.html          <- the UI
assets/public/assets/*.js|css     <- compiled app
assets/public/models/*.onnx       <- bundled Whisper / AI models (~93 MB)
assets/public/wasm/*              <- ONNX Runtime + MediaPipe + FFmpeg wasm
```

The WebView loads `https://appassets.androidplatform.net/index.html`, which is
served from `assets/public` by `VireonAssetHandler`. Nothing is fetched from
`lovable.app` at runtime.

## Local build (Windows)

```powershell
npm install
npm run build
npm run sync:android
npm run build:android      # requires ANDROID_HOME / an Android SDK
npm run verify:assets
```
