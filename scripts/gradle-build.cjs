#!/usr/bin/env node
/**
 * Runs the Gradle wrapper for the unified Android project.
 *
 * Usage:
 *   node scripts/gradle-build.cjs                 # assembleDebug
 *   ANDROID_VARIANT=assembleRelease node scripts/gradle-build.cjs
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const androidDir = path.join(root, "android");
const isWindows = process.platform === "win32";
const wrapper = isWindows ? "gradlew.bat" : path.join(".", "gradlew");
const variant = process.env.ANDROID_VARIANT || "assembleDebug";
const task = /^[a-zA-Z]+$/.test(variant) ? variant : variant;

if (!fs.existsSync(path.join(androidDir, wrapper))) {
  console.error(`[gradle-build] Gradle wrapper not found at android/${wrapper}`);
  process.exit(1);
}

const args = [task];
if (process.env.ANDROID_EXTRA_ARGS) {
  args.push(...process.env.ANDROID_EXTRA_ARGS.split(" ").filter(Boolean));
}

console.log(`[gradle-build] ${wrapper} ${args.join(" ")}`);

const result = spawnSync(wrapper, args, {
  cwd: androidDir,
  stdio: "inherit",
  shell: isWindows,
  env: process.env,
});

if (result.status !== 0) {
  console.error(`[gradle-build] Gradle exited with code ${result.status}`);
  process.exit(result.status || 1);
}

function findApks(dir) {
  if (!fs.existsSync(dir)) return [];
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findApks(full));
    else if (entry.name.endsWith(".apk")) found.push(full);
  }
  return found;
}

const apks = findApks(path.join(androidDir, "app", "build", "outputs", "apk"));
if (apks.length === 0) {
  console.error("[gradle-build] Gradle reported success but no APK was produced.");
  process.exit(1);
}
for (const apk of apks) {
  const sizeMb = (fs.statSync(apk).size / (1024 * 1024)).toFixed(1);
  console.log(`[gradle-build] APK: ${path.relative(root, apk)} (${sizeMb} MB)`);
}
