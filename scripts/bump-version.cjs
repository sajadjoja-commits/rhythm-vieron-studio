#!/usr/bin/env node
/**
 * Bumps src/build_info.json according to the update policy:
 *
 *   node scripts/bump-version.cjs --kind major             # new version (1.1.16 -> 1.1.17, code +1)
 *   node scripts/bump-version.cjs --kind major --version 1.2.0 --code 30
 *   node scripts/bump-version.cjs --kind minor             # same version, in-place update
 *
 * Android versionName/versionCode are read from src/build_info.json by
 * android/app/build.gradle, so no other file needs editing.
 */
const fs = require("node:fs");
const path = require("node:path");
const { computeNextVersion } = require("./lib/release-policy.cjs");

const ROOT = path.resolve(__dirname, "..");

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--")) return true;
  return value;
}

const infoPath = path.join(ROOT, "src", "build_info.json");
const info = JSON.parse(fs.readFileSync(infoPath, "utf8"));
const kindArg = arg("kind", "major");
const versionArg = arg("version", undefined);
const codeArg = arg("code", undefined);

try {
  const next = computeNextVersion({
    currentVersionName: info.native || "1.0.0",
    currentVersionCode: info.build || 1,
    kind: kindArg === true ? "major" : kindArg,
    version: typeof versionArg === "string" ? versionArg : undefined,
    code: typeof codeArg === "string" ? codeArg : undefined,
  });
  const updated = {
    ...info,
    native: next.versionName,
    build: String(next.versionCode),
    releaseKind: next.releaseKind,
  };
  fs.writeFileSync(infoPath, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
  console.log(`[bump-version] ${kindArg === "minor" ? "in-place (minor)" : "new release (major)"}`);
  console.log(`[bump-version] ${info.native} (${info.build}) -> ${updated.native} (${updated.build})`);
  if (next.releaseKind === "minor") {
    console.log("[bump-version] Next build updates the existing release in place (same version/tag).");
  } else {
    console.log("[bump-version] Next build publishes a new version and GitHub Release tag.");
  }
} catch (err) {
  console.error(`[bump-version] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
