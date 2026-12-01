#!/usr/bin/env node
/**
 * Copies the compiled web application (dist/) into the Android project so the
 * APK ships the UI instead of loading a remote website.
 *
 * Target: android/app/src/main/assets/public/
 * The directory is generated and git-ignored.
 */
const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const distDir = path.join(root, "dist");
const targetDir = path.join(root, "android", "app", "src", "main", "assets", "public");

function fail(message) {
  console.error(`[sync-android-assets] ERROR: ${message}`);
  process.exit(1);
}

if (!fs.existsSync(path.join(distDir, "index.html"))) {
  fail("dist/index.html is missing. Run `npm run build` first.");
}

fs.rmSync(targetDir, { recursive: true, force: true });
fs.mkdirSync(targetDir, { recursive: true });
fs.cpSync(distDir, targetDir, { recursive: true });

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const files = walk(targetDir);
const bytes = files.reduce((sum, file) => sum + fs.statSync(file).size, 0);
const mb = (bytes / (1024 * 1024)).toFixed(1);

if (!fs.existsSync(path.join(targetDir, "fingerprint.txt"))) {
  fail("dist/fingerprint.txt is missing; the build metadata plugin did not run.");
}

if (!fs.existsSync(path.join(targetDir, "index.html"))) {
  fail("Copied assets do not contain index.html.");
}

console.log(`[sync-android-assets] Copied ${files.length} files (${mb} MB) -> ${path.relative(root, targetDir)}`);
