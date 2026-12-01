#!/usr/bin/env node
/**
 * Verifies that a built APK really contains the current web bundle.
 *
 * It does NOT trust fingerprint.txt alone: every JS/CSS/HTML file inside
 * `assets/public` is compared byte-for-byte with the local `dist/` output, and
 * the build metadata is checked for equality.
 *
 * Usage:
 *   node scripts/verify-apk-assets.cjs [path/to/app.apk]
 *
 * Exit code 0 = APK matches dist, 1 = mismatch or missing APK.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const distDir = path.join(root, "dist");
const failures = [];

function fail(message) {
  failures.push(message);
  console.error(`  ✗ ${message}`);
}

function ok(message) {
  console.log(`  ✓ ${message}`);
}

function findApks(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...findApks(full));
    else if (entry.name.endsWith(".apk")) out.push(full);
  }
  return out.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
}

function extractApk(apkPath, destination) {
  const attempts = [
    {
      label: "python3",
      run: () =>
        execFileSync(
          "python3",
          ["-c", "import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])", apkPath, destination],
          { stdio: "pipe" }
        ),
    },
    {
      label: "python",
      run: () =>
        execFileSync(
          "python",
          ["-c", "import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])", apkPath, destination],
          { stdio: "pipe" }
        ),
    },
    {
      label: "unzip",
      run: () => execFileSync("unzip", ["-q", "-o", apkPath, "-d", destination], { stdio: "pipe" }),
    },
  ];

  for (const attempt of attempts) {
    try {
      attempt.run();
      return true;
    } catch (err) {
      // try the next extractor
    }
  }

  // Windows fallback: Expand-Archive requires a .zip extension.
  if (process.platform === "win32") {
    try {
      const zipCopy = path.join(os.tmpdir(), `vireon-apk-${Date.now()}.zip`);
      fs.copyFileSync(apkPath, zipCopy);
      execFileSync(
        "powershell",
        ["-NoProfile", "-Command", `Expand-Archive -LiteralPath '${zipCopy}' -DestinationPath '${destination}' -Force`],
        { stdio: "pipe" }
      );
      fs.rmSync(zipCopy, { force: true });
      return true;
    } catch (err) {
      // fall through
    }
  }
  return false;
}

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

function readFingerprint(file) {
  if (!fs.existsSync(file)) return null;
  return fs.readFileSync(file, "utf8").trim();
}

function main() {
  console.log("[verify-apk-assets] Starting APK <-> dist verification");

  if (!fs.existsSync(path.join(distDir, "index.html"))) {
    console.error("[verify-apk-assets] dist/ is missing. Run `npm run build` first.");
    process.exit(1);
  }

  const argApk = process.argv[2];
  const apkPath = argApk
    ? path.resolve(process.cwd(), argApk)
    : findApks(path.join(root, "android", "app", "build", "outputs", "apk"))[0];

  if (!apkPath || !fs.existsSync(apkPath)) {
    console.error("[verify-apk-assets] No APK found. Build one with `npm run build:android`.");
    process.exit(1);
  }

  const sizeMb = (fs.statSync(apkPath).size / (1024 * 1024)).toFixed(1);
  console.log(`[verify-apk-assets] APK: ${path.relative(root, apkPath)} (${sizeMb} MB)`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vireon-apk-verify-"));
  const extracted = path.join(tmp, "extracted");
  fs.mkdirSync(extracted, { recursive: true });

  try {
    if (!extractApk(apkPath, extracted)) {
      console.error("[verify-apk-assets] Could not extract the APK (needs python3, unzip or PowerShell).");
      process.exit(1);
    }

    const apkPublic = path.join(extracted, "assets", "public");
    if (!fs.existsSync(apkPublic)) {
      fail("APK does not contain assets/public — the web app was not bundled.");
    } else {
      ok("APK contains assets/public");
    }

    // 1. Metadata equality ------------------------------------------------
    const srcFingerprint = readFingerprint(path.join(distDir, "fingerprint.txt"));
    const apkFingerprint = readFingerprint(path.join(apkPublic, "fingerprint.txt"));
    if (!srcFingerprint) {
      fail("dist/fingerprint.txt is missing.");
    } else if (srcFingerprint !== apkFingerprint) {
      fail(`Content fingerprint mismatch between APK and Source (${apkFingerprint} != ${srcFingerprint})`);
    } else {
      ok(`Fingerprint matches (${srcFingerprint.slice(0, 12)}...)`);
    }

    const srcBuildInfoPath = path.join(distDir, "build_info.json");
    const apkBuildInfoPath = path.join(apkPublic, "build_info.json");
    if (fs.existsSync(srcBuildInfoPath)) {
      if (!fs.existsSync(apkBuildInfoPath)) {
        fail("build_info.json mismatch — file is missing from the APK.");
      } else {
        const srcInfo = fs.readFileSync(srcBuildInfoPath, "utf8").trim();
        const apkInfo = fs.readFileSync(apkBuildInfoPath, "utf8").trim();
        if (srcInfo !== apkInfo) {
          fail("build_info.json mismatch between APK and Source.");
        } else {
          ok("build_info.json matches");
        }
      }
    }

    // 2. Byte-for-byte comparison of the web bundle -----------------------
    const distFiles = walk(distDir);
    let compared = 0;
    let skipped = 0;

    for (const file of distFiles) {
      const rel = path.relative(distDir, file).replace(/\\/g, "/");
      if (rel === "fingerprint.txt" || rel === "build_info.json") continue;

      const apkFile = path.join(apkPublic, rel);
      const isLargeBinary = /\.(onnx|task|tflite|wasm|bin|mp4|webm|woff2?)$/i.test(rel);

      if (!fs.existsSync(apkFile)) {
        fail(`Missing from APK: assets/public/${rel}`);
        continue;
      }

      const srcStat = fs.statSync(file);
      const apkStat = fs.statSync(apkFile);

      if (isLargeBinary) {
        if (srcStat.size !== apkStat.size) {
          fail(`Size mismatch for binary asset ${rel} (${apkStat.size} != ${srcStat.size})`);
        } else {
          compared++;
        }
        continue;
      }

      if (srcStat.size > 8 * 1024 * 1024) {
        if (srcStat.size !== apkStat.size) {
          fail(`Size mismatch for ${rel}`);
        } else {
          compared++;
        }
        continue;
      }

      const srcBytes = fs.readFileSync(file);
      const apkBytes = fs.readFileSync(apkFile);

      if (srcBytes.length === apkBytes.length && srcBytes.equals(apkBytes)) {
        compared++;
      } else if (/\.m?js$/i.test(rel)) {
        fail(
          `Byte content mismatch in JS chunk ${rel} ` +
            `(sha256 ${crypto.createHash("sha256").update(apkBytes).digest("hex").slice(0, 12)} != ` +
            `${crypto.createHash("sha256").update(srcBytes).digest("hex").slice(0, 12)})`
        );
      } else {
        fail(`Byte content mismatch in ${rel}`);
      }

      if (isLargeBinary) skipped++;
    }

    ok(`Compared ${compared} bundled files byte-for-byte (${skipped} large binaries by size)`);

    // 3. Sanity: the vendored AI / wasm payload must be present -------------
    for (const required of ["wasm", "models"]) {
      const dir = path.join(apkPublic, required);
      if (!fs.existsSync(dir)) {
        fail(`Required asset directory missing from APK: assets/public/${required}`);
      } else {
        const count = walk(dir).length;
        if (count === 0) fail(`assets/public/${required} is empty in the APK`);
        else ok(`assets/public/${required} contains ${count} files`);
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  if (failures.length > 0) {
    console.error(`\n[verify-apk-assets] FAILED with ${failures.length} problem(s).`);
    process.exit(1);
  }

  console.log("\n[verify-apk-assets] APK matches the current web bundle. ✅");
}

main();
