/**
 * Deterministic fingerprint of a web bundle directory.
 *
 * Shared by the writer (`write-build-info.cjs`) and the gate
 * (`verify-web-assets.cjs`) so both sides always hash the same way. Files that
 * the native container injects or that describe the build itself are excluded:
 * hashing them would make every packaging run look like a mismatch.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const IGNORED_EXACT = new Set([
  "build_info.json",
  "fingerprint.txt",
  "cordova.js",
  "cordova_plugins.js",
  "capacitor.js",
  "electron-bridge.js",
  ".DS_Store",
]);

function getAllFiles(dirPath, arrayOfFiles = []) {
  if (!fs.existsSync(dirPath)) return [];
  for (const file of fs.readdirSync(dirPath)) {
    const fullPath = path.join(dirPath, file);
    if (fs.statSync(fullPath).isDirectory()) {
      getAllFiles(fullPath, arrayOfFiles);
    } else {
      arrayOfFiles.push(fullPath);
    }
  }
  return arrayOfFiles;
}

function isIgnored(relativePath) {
  return (
    IGNORED_EXACT.has(relativePath) ||
    relativePath.startsWith("plugins/") ||
    relativePath.endsWith(".map")
  );
}

function calculateFingerprint(dir) {
  if (!fs.existsSync(dir)) return null;

  const files = getAllFiles(dir).sort((a, b) => {
    const relA = path.relative(dir, a).replace(/\\/g, "/");
    const relB = path.relative(dir, b).replace(/\\/g, "/");
    return relA.localeCompare(relB);
  });

  const hash = crypto.createHash("sha256");
  let includedCount = 0;
  const inspectedFiles = [];

  for (const file of files) {
    const relativePath = path.relative(dir, file).replace(/\\/g, "/");
    if (isIgnored(relativePath)) continue;
    const content = fs.readFileSync(file);
    hash.update(relativePath + "\0");
    hash.update(content);
    includedCount++;
    inspectedFiles.push({ path: relativePath, size: content.length });
  }

  if (includedCount === 0) return null;
  return { hash: hash.digest("hex"), count: includedCount, files: inspectedFiles };
}

module.exports = { calculateFingerprint, getAllFiles };
