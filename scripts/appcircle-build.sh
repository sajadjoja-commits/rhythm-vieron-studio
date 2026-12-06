#!/usr/bin/env bash
#
# Appcircle / any-CI Android build script for Vireon.
#
# The UI is the web bundle; Capacitor only wraps it. Pipeline:
#   1. install web dependencies
#   2. build the web bundle (dist/) and stamp its fingerprint
#   3. copy dist/ into every native container (cap sync)
#   4. verify the containers match dist byte for byte
#   5. run the Gradle wrapper
#   6. verify the produced APK exists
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

echo "== Stamp bundle fingerprint =="
node scripts/write-build-info.cjs

echo "== Sync bundle into native containers =="
npx cap sync

echo "== Verify containers match dist =="
node scripts/verify-web-assets.cjs

echo "== Gradle =="
chmod +x android/gradlew
VARIANT="${ANDROID_VARIANT:-assembleDebug}"
(
  cd android
  ./gradlew "$VARIANT" --no-daemon --stacktrace
)

echo "== Verify APK was produced =="
APK="$(find android/app/build/outputs -name '*.apk' -print | head -n 1)"
if [ -z "$APK" ]; then
  echo "No APK was produced" >&2
  exit 1
fi

echo "== Done: $APK =="
