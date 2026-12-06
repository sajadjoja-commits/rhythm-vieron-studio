#!/usr/bin/env node
/**
 * Stamps the freshly built web bundle with its own fingerprint.
 *
 * `vite build` emits `dist/`, but the fingerprint can only be computed once the
 * bundle exists. This script hashes `dist/` deterministically and writes the
 * result to `dist/build_info.json` and `dist/fingerprint.txt`, so the packaging
 * gate can prove that the APK carries exactly the bundle that was just built.
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { calculateFingerprint } = require("./lib/bundle-fingerprint.cjs");

const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");

function gitShortHash() {
  try {
    return execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
      cwd: ROOT,
      encoding: "utf8",
    }).trim();
  } catch {
    return "unknown";
  }
}

function gitFullHash() {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: ROOT,
      encoding: "utf8",
    }).trim();
  } catch {
    return "unknown";
  }
}

const info = calculateFingerprint(DIST);
if (!info) {
  console.error("[VIERON] dist/ is missing or empty. Run `npm run build` first.");
  process.exit(1);
}

let buildInfo = {};
const sourcePath = path.join(ROOT, "src", "build_info.json");
if (fs.existsSync(sourcePath)) {
  try {
    buildInfo = JSON.parse(fs.readFileSync(sourcePath, "utf8"));
  } catch {
    buildInfo = {};
  }
}

const webHash = gitShortHash();
const stamped = {
  ...buildInfo,
  git: gitFullHash(),
  web: buildInfo.web && buildInfo.web.startsWith("web-") && webHash === "unknown"
    ? buildInfo.web
    : `web-${webHash}`,
  packaging: "CAPACITOR_BUNDLED",
  timestamp: new Date().toISOString(),
  fingerprint: info.hash,
};

fs.writeFileSync(
  path.join(DIST, "build_info.json"),
  JSON.stringify(stamped, null, 2) + "\n"
);
fs.writeFileSync(path.join(DIST, "fingerprint.txt"), info.hash);

console.log(
  `[VIERON] Stamped bundle fingerprint ${info.hash} (${info.count} files).`
);
