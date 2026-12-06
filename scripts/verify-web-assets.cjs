#!/usr/bin/env node
/**
 * Packaging gate: the native containers must carry the exact web bundle.
 *
 * Compares `dist/` with the assets Capacitor copied into the Android and iOS
 * projects. Any difference means a stale APK would ship an older UI, which is
 * exactly the failure mode this project cannot afford.
 *
 * Run automatically by `npm run mobile:build:android`; can be run on its own
 * after `npm run mobile:sync`.
 */
const fs = require("fs");
const path = require("path");
const { calculateFingerprint } = require("./lib/bundle-fingerprint.cjs");

const ROOT_DIR = path.resolve(__dirname, "..");
const DIST_DIR = path.join(ROOT_DIR, "dist");

const TARGETS = [
  {
    label: "Android",
    dir: path.join(ROOT_DIR, "android", "app", "src", "main", "assets", "public"),
  },
  {
    label: "iOS",
    dir: path.join(ROOT_DIR, "ios", "App", "App", "public"),
  },
];

function log(msg) {
  console.log(`[VIERON ASSET VERIFY] ${msg}`);
}

function error(msg) {
  console.error("\n=========================================");
  console.error(`VIERON ASSET VERIFICATION FAILED: ${msg}`);
  console.error("=========================================");
  console.error("The native container does not match the web build.");
  console.error("Run canonical command: npm run mobile:sync");
  console.error("=========================================\n");
  process.exit(1);
}

log("Starting strict asset verification gate...");

if (!fs.existsSync(path.join(DIST_DIR, "index.html"))) {
  error("Web build directory (dist/index.html) not found. Run: npm run build");
}

const distInfo = calculateFingerprint(DIST_DIR);
if (!distInfo) error("dist/ is empty or failed fingerprint calculation.");

const storedPath = path.join(DIST_DIR, "fingerprint.txt");
if (!fs.existsSync(storedPath)) {
  error("dist/fingerprint.txt is missing. Run: node scripts/write-build-info.cjs");
}
const stored = fs.readFileSync(storedPath, "utf8").trim();
if (stored !== distInfo.hash) {
  error(
    `Stored fingerprint does not match dist/.\nStored:     ${stored}\nCalculated: ${distInfo.hash}\nRun: node scripts/write-build-info.cjs`
  );
}

log(`dist/ fingerprint: ${distInfo.hash} (${distInfo.count} files)`);

const checked = TARGETS.filter((target) => fs.existsSync(target.dir));
if (checked.length === 0) {
  error("No native project found. Run: npx cap add android / npx cap add ios");
}

for (const target of checked) {
  const targetInfo = calculateFingerprint(target.dir);
  if (!targetInfo) error(`${target.label} assets are empty.`);
  log(`${target.label} fingerprint: ${targetInfo.hash} (${targetInfo.count} files)`);
  if (targetInfo.hash !== distInfo.hash || targetInfo.count !== distInfo.count) {
    error(
      `${target.label} assets are stale.\nWeb:  ${distInfo.hash} (${distInfo.count})\n${target.label}: ${targetInfo.hash} (${targetInfo.count})`
    );
  }
}

log("VERIFY PASS: native containers match the web build byte for byte.");
process.exit(0);
