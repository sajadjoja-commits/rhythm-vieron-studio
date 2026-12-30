#!/usr/bin/env node
/**
 * Verifies that an offline staging build (dist/) is complete:
 *  - core shell files exist,
 *  - the stock-overlay manifest parses and every referenced bundled PNG/MP4
 *    actually shipped in dist and is non-empty,
 *  - the built JS bundle exists.
 *
 * Used by .github/workflows/vieron-ota-staging.yml and runnable locally after
 * `npm run build` via `node scripts/verify-staging-dist.mjs`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif"]);
const VIDEO_EXT = new Set([".mp4", ".webm", ".mov"]);

export function verifyStagingDist(distDir) {
  const root = path.resolve(distDir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`dist directory missing: ${root}`);
  }

  const required = [
    "index.html",
    "build_info.json",
    "audio/stock-overlays/manifest.json",
  ];
  for (const rel of required) {
    const full = path.join(root, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      throw new Error(`expected offline build file missing: ${rel}`);
    }
    if (fs.statSync(full).size === 0) {
      throw new Error(`expected offline build file is empty: ${rel}`);
    }
  }

  const manifestPath = path.join(root, "audio/stock-overlays/manifest.json");
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (err) {
    throw new Error(`stock-overlay manifest is not valid JSON: ${err.message}`);
  }
  if (!manifest || !Array.isArray(manifest.items) || manifest.items.length === 0) {
    throw new Error("stock-overlay manifest has no items");
  }

  const missing = [];
  let imageCount = 0;
  let videoCount = 0;
  for (const item of manifest.items) {
    if (!item || typeof item.src !== "string" || !item.src.startsWith("/audio/stock-overlays/")) {
      throw new Error(`stock-overlay item has invalid src: ${JSON.stringify(item?.src)}`);
    }
    const clean = item.src.split("?")[0].split("#")[0];
    const rel = clean.replace(/^\/+/, "");
    const full = path.resolve(root, rel);
    // Guard against path traversal in generated manifests.
    if (!full.startsWith(root + path.sep)) {
      throw new Error(`stock-overlay src escapes dist: ${item.src}`);
    }
    const ext = path.extname(full).toLowerCase();
    if (item.type === "video" && !VIDEO_EXT.has(ext)) {
      throw new Error(`stock-overlay video item has invalid extension: ${item.src}`);
    }
    if (item.type === "image" && !IMAGE_EXT.has(ext)) {
      throw new Error(`stock-overlay image item has invalid extension: ${item.src}`);
    }
    if (!fs.existsSync(full) || !fs.statSync(full).isFile() || fs.statSync(full).size === 0) {
      missing.push(item.src);
    }
    if (item.type === "video") videoCount += 1;
    else imageCount += 1;
  }
  if (missing.length > 0) {
    throw new Error(
      `stock-overlay manifest references ${missing.length} missing/empty asset(s): ${missing.slice(0, 5).join(", ")}`
    );
  }

  const assetsDir = path.join(root, "assets");
  if (!fs.existsSync(assetsDir)) {
    throw new Error("built assets directory missing: assets/");
  }
  const jsFiles = fs
    .readdirSync(assetsDir)
    .filter((f) => f.endsWith(".js") && fs.statSync(path.join(assetsDir, f)).size > 0);
  if (jsFiles.length === 0) {
    throw new Error("no non-empty JS bundle found in assets/");
  }

  return {
    root,
    stockOverlays: manifest.items.length,
    stockImages: imageCount,
    stockVideos: videoCount,
    jsFiles: jsFiles.length,
  };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const args = process.argv.slice(2);
  let distDir = "dist";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--dist" && args[i + 1]) distDir = args[++i];
  }
  try {
    const summary = verifyStagingDist(distDir);
    console.log(
      `Staging dist verified: ${summary.stockOverlays} stock overlays ` +
        `(${summary.stockImages} images, ${summary.stockVideos} videos), ${summary.jsFiles} JS bundles.`
    );
  } catch (err) {
    console.error(`Staging dist verification failed: ${err.message}`);
    process.exit(1);
  }
}
