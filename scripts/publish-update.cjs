#!/usr/bin/env node
/**
 * Publishes the free self-hosted update manifest for the Android APK.
 *
 * The manifest is a static JSON file. Hosting it next to the APK on a public
 * GitHub Release costs nothing and needs no OTA service, account plan or extra
 * signing server. Android still verifies the APK signature at install time,
 * so a tampered manifest cannot install anything that was not signed by you.
 *
 * Release policy (see scripts/lib/release-policy.cjs):
 *   --kind major  big changes: requires a bumped version (new tag/Release).
 *   --kind minor  small changes: same version, update the existing Release in place.
 *   When omitted, src/build_info.json `releaseKind` is used, otherwise the kind
 *   is derived by comparing against the last published manifest mirror.
 *
 * Usage:
 *   node scripts/publish-update.cjs [--apk <path>] [--url <apkUrl>]
 *                                   [--kind major|minor]
 *                                   [--notes-ar "<text>"] [--notes-ar-file <path>]
 *                                   [--notes-en "<text>"] [--notes-en-file <path>]
 *                                   [--out <manifest path>] [--critical]
 *                                   [--mirror <published mirror path>]
 *
 * Defaults:
 *   --apk   android/app/build/outputs/apk/debug/app-debug.apk
 *   --url   https://github.com/sajadjoja-commits/rhythm-vieron-studio/releases/download/v<version>/VIERON-<version>.apk
 *   --out   artifacts/vieron-update.json (shared by the release workflow)
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { classifyRelease } = require("./lib/release-policy.cjs");

const ROOT = path.resolve(__dirname, "..");
const REPO = "sajadjoja-commits/rhythm-vieron-studio";

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) return true;
  return value;
}

/**
 * Reads a note from a UTF-8 file so Arabic text survives the trip through
 * PowerShell's native-argument encoding (`--notes-ar "..."` mangles it).
 */
function argFile(name) {
  const value = arg(name, null);
  if (!value || value === true) return null;
  try {
    const text = fs.readFileSync(path.resolve(String(value)), "utf8").trim();
    return text || null;
  } catch {
    console.warn(`[publish-update] Could not read --${name}: ${value}`);
    return null;
  }
}

function sha256(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

const buildInfoPath = path.join(ROOT, "src", "build_info.json");
const buildInfo = JSON.parse(fs.readFileSync(buildInfoPath, "utf8"));

const versionName = String(buildInfo.native || "1.0.0");
const versionCode = Number(buildInfo.build || 1);
const tag = `v${versionName}`;

const apkPath = path.resolve(
  ROOT,
  arg("apk", "android/app/build/outputs/apk/debug/app-debug.apk")
);

if (!fs.existsSync(apkPath)) {
  console.error(`[publish-update] APK not found: ${apkPath}`);
  console.error("[publish-update] Build it first with: npm run build:android");
  process.exit(1);
}

const apkUrl = String(
  arg("url", `https://github.com/${REPO}/releases/download/${tag}/VIERON-${versionName}.apk`)
);
const outPath = path.resolve(ROOT, arg("out", "artifacts/vieron-update.json"));
const mirrorPath = path.resolve(ROOT, arg("mirror", "artifacts/vieron-update.json"));

if (!apkUrl.startsWith("https://")) {
  console.error("[publish-update] Refusing a non-HTTPS apkUrl.");
  process.exit(1);
}

let previousManifest = null;
try {
  if (fs.existsSync(mirrorPath)) {
    previousManifest = JSON.parse(fs.readFileSync(mirrorPath, "utf8"));
  }
} catch {
  console.warn(`[publish-update] Could not read previous manifest at ${mirrorPath}; treating as first publish.`);
  previousManifest = null;
}

const requestedKind = arg(
  "kind",
  arg("in-place", false) === true ? "minor" : buildInfo.releaseKind || undefined
);

let release;
try {
  release = classifyRelease({
    kind: requestedKind === true ? undefined : requestedKind,
    versionName,
    versionCode,
    previous: previousManifest,
  });
} catch (err) {
  console.error(`[publish-update] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}

const stats = fs.statSync(apkPath);
const checksum = sha256(apkPath);

const manifest = {
  versionCode,
  versionName,
  releaseKind: release.kind,
  inPlace: release.kind === "minor",
  apkUrl,
  sha256: checksum,
  sizeBytes: stats.size,
  minSdk: 24,
  critical: arg("critical", false) === true,
  publishedAt: new Date().toISOString(),
  notesAr: argFile("notes-ar-file") || String(arg("notes-ar", `إصلاحات وتحسينات في الإصدار ${versionName}.`)),
  notesEn: argFile("notes-en-file") || String(arg("notes-en", `Fixes and improvements in build ${versionName}.`)),
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

// Always keep the repository mirror in sync, without rewriting the same file
// twice when --out already points at artifacts/vieron-update.json.
if (path.resolve(mirrorPath) !== path.resolve(outPath)) {
  fs.mkdirSync(path.dirname(mirrorPath), { recursive: true });
  fs.writeFileSync(mirrorPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

const isMinor = release.kind === "minor";
console.log("");
console.log("  VIERON UPDATE MANIFEST");
console.log("  ----------------------");
console.log(`  APK        : ${apkPath}`);
console.log(`  Version    : ${versionName} (code ${versionCode})`);
console.log(`  Release    : ${isMinor ? "in-place (minor) — same version, replaces the APK in the existing release" : "major — new version and new GitHub Release"}`);
console.log(`  Size       : ${(stats.size / 1024 / 1024).toFixed(2)} MB`);
console.log(`  SHA-256    : ${checksum}`);
console.log(`  apkUrl     : ${apkUrl}`);
console.log(`  Manifest   : ${outPath}`);
console.log(`  Mirror     : ${mirrorPath}`);
console.log("");
console.log("  Publish (free, no OTA service):");
if (isMinor) {
  console.log(`    cp "${apkPath}" "VIERON-${versionName}.apk"`);
  console.log(`    gh release upload ${tag} "VIERON-${versionName}.apk" "${outPath}" --clobber`);
  console.log(`    gh release edit ${tag} --latest`);
  console.log("  Existing installs of this version receive it as an in-place update (same versionCode, new APK hash).");
} else {
  console.log(`    gh release create ${tag} "${apkPath}" "${outPath}" --title "VIERON ${versionName}" --latest`);
  console.log("    gh release upload ${tag} ... for later builds");
}
console.log("");
console.log("  The manifest must be reachable as:");
console.log(`    https://github.com/${REPO}/releases/latest/download/vieron-update.json`);
console.log("");
console.log("  Signed with the same key as the installed app? Otherwise Android rejects");
console.log("  the update (the app refuses it earlier with UPDATE_SIGNATURE_MISMATCH).");
console.log("");
