#!/usr/bin/env bash
#
# Appcircle / any-CI Android build script for Vireon.
#
# It performs the whole pipeline:
#   1. install web dependencies
#   2. build the web bundle (dist/)
#   3. copy dist/ into android/app/src/main/assets/public/
#   4. run the Gradle wrapper
#   5. verify the produced APK contains the exact bundle
#
# Environment variables:
#   ANDROID_VARIANT        assembleDebug (default) | assembleRelease | bundleRelease
#   VIREON_KEYSTORE_PATH   path to the release keystore (optional)
#   VIREON_KEYSTORE_PASSWORD / VIREON_KEY_ALIAS / VIREON_KEY_PASSWORD
#
set -euo pipefail

cd "$(dirname "$0")/.."

echo "== Node =="
node --version
npm --version

echo "== Install dependencies =="
npm ci --no-audit --no-fund || npm install --no-audit --no-fund

echo "== Build web bundle =="
npm run build

echo "== Sync bundle into Android assets =="
npm run sync:android

echo "== Gradle =="
chmod +x android/gradlew
VARIANT="${ANDROID_VARIANT:-assembleDebug}"
(
  cd android
  ./gradlew "$VARIANT" --no-daemon --stacktrace
)

echo "== Verify APK contents =="
APK="$(find android/app/build/outputs -name '*.apk' -print | head -n 1)"
if [ -z "$APK" ]; then
  echo "No APK was produced" >&2
  exit 1
fi
node scripts/verify-apk-assets.cjs "$APK"

echo "== Done: $APK =="
