#!/usr/bin/env node
/**
 * VIERON mobile packaging pipeline.
 *
 * One command builds the web bundle, stamps it, syncs it into the Capacitor
 * containers, compiles the Android app, proves the APK carries the same bytes
 * as `dist/`, and prints the artifact hash.
 *
 * Usage:
 *   node scripts/build-mobile.cjs            # debug APK
 *   node scripts/build-mobile.cjs --release  # release APK
 */
const { spawnSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const ANDROID_DIR = path.join(ROOT, "android");
const release = process.argv.includes("--release");
const variant = release ? "release" : "debug";

function run(command, args, options = {}) {
  console.log(`\n[VIERON] ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, {
    cwd: ROOT,
    stdio: "inherit",
    shell: process.platform === "win32",
    ...options,
  });
  if (result.status !== 0) {
    console.error(`\n[VIERON] Command failed: ${command} ${args.join(" ")}`);
    process.exit(result.status || 1);
  }
}

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex").toUpperCase();
}

// 1. Web build: dist/ is the single UI source of truth.
run("npm", ["run", "build"]);

// 2. Stamp the bundle with its own fingerprint.
run("node", ["scripts/write-build-info.cjs"]);

// 3. Copy the bundle into every native container.
run("npx", ["cap", "sync"]);

// 4. Prove the containers match the bundle before spending time on Gradle.
run("node", ["scripts/verify-web-assets.cjs"]);

// 5. Compile the APK.
if (process.platform === "win32") {
  run("gradlew.bat", [`assemble${release ? "Release" : "Debug"}`, "--console=plain"], {
    cwd: ANDROID_DIR,
  });
} else {
  // Git checkouts do not always preserve the executable bit.
  try {
    fs.chmodSync(path.join(ANDROID_DIR, "gradlew"), 0o755);
  } catch {
    /* best effort */
  }
  run("./gradlew", [`assemble${release ? "Release" : "Debug"}`, "--console=plain"], {
    cwd: ANDROID_DIR,
  });
}

// 6. Verify the artifact really contains the built UI.
const apkPath = path.join(
  ANDROID_DIR,
  "app",
  "build",
  "outputs",
  "apk",
  variant,
  `app-${variant}.apk`
);

if (!fs.existsSync(apkPath)) {
  console.error(`\n[VIERON] Expected APK not found: ${apkPath}`);
  process.exit(1);
}

/** Lists APK entries without extracting, on Windows and on Linux CI alike. */
function listApkEntries(apk) {
  if (process.platform === "win32") {
    const result = spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `Add-Type -AssemblyName System.IO.Compression.FileSystem; ` +
          `$zip = [System.IO.Compression.ZipFile]::OpenRead('${apk.replace(/'/g, "''")}'); ` +
          `try { $zip.Entries | ForEach-Object { $_.FullName } } finally { $zip.Dispose() }`,
      ],
      { encoding: "utf8" }
    );
    if (result.status !== 0) return null;
    return result.stdout.split(/\r?\n/).map((line) => line.trim());
  }
  const result = spawnSync("unzip", ["-Z1", apk], { encoding: "utf8" });
  if (result.status !== 0) return null;
  return result.stdout.split(/\r?\n/).map((line) => line.trim());
}

const entries = listApkEntries(apkPath);
if (!entries) {
  console.error("\n[VIERON] Could not inspect the APK. Is `unzip` available?");
  process.exit(1);
}
for (const required of ["assets/public/index.html", "assets/public/build_info.json"]) {
  if (!entries.includes(required)) {
    console.error(`\n[VIERON] APK is missing ${required}. The UI was not packaged.`);
    process.exit(1);
  }
}

const stats = fs.statSync(apkPath);
console.log("\n============================================================");
console.log(" VIERON APK READY");
console.log(` File      : ${apkPath}`);
console.log(` Variant   : ${variant}`);
console.log(` Size      : ${(stats.size / (1024 * 1024)).toFixed(1)} MB`);
console.log(` SHA-256   : ${sha256(apkPath)}`);
console.log("============================================================\n");
