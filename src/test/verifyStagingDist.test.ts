import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const tempDirs: string[] = [];

function makeDist(manifestItems: any[], files: Record<string, string> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vieron-staging-dist-"));
  tempDirs.push(dir);
  fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html><html><body></body></html>");
  fs.writeFileSync(path.join(dir, "build_info.json"), JSON.stringify({ native: "1.0.0", build: 1 }));
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  fs.writeFileSync(path.join(dir, "assets", "index-abc123.js"), "console.log('ok');");
  const stockDir = path.join(dir, "audio", "stock-overlays");
  fs.mkdirSync(stockDir, { recursive: true });
  fs.writeFileSync(
    path.join(stockDir, "manifest.json"),
    JSON.stringify({ version: 1, items: manifestItems })
  );
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return dir;
}

function runScript(distDir: string) {
  return spawnSync(
    process.execPath,
    [path.join(root, "scripts", "verify-staging-dist.mjs"), "--dist", distDir],
    { cwd: root, encoding: "utf8", timeout: 20_000 }
  );
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});

describe("staging dist verifier", () => {
  it("passes when every manifest asset exists in dist", () => {
    const itemPng = {
      id: "color-red",
      type: "image",
      src: "/audio/stock-overlays/colors/red.png",
    };
    const itemMp4 = {
      id: "ads-promo",
      type: "video",
      src: "/audio/stock-overlays/ads/promo.mp4",
    };
    const dir = makeDist([itemPng, itemMp4], {
      "audio/stock-overlays/colors/red.png": "png-bytes",
      "audio/stock-overlays/ads/promo.mp4": "mp4-bytes",
    });
    const res = runScript(dir);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain("2 stock overlays");
    expect(res.stdout).toContain("1 images");
    expect(res.stdout).toContain("1 videos");
  });

  it("fails when a manifest-referenced asset is missing or empty", () => {
    const missingDir = makeDist([
      { id: "color-red", type: "image", src: "/audio/stock-overlays/colors/red.png" },
    ]);
    const missing = runScript(missingDir);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("missing/empty asset");

    const emptyDir = makeDist(
      [{ id: "color-red", type: "image", src: "/audio/stock-overlays/colors/red.png" }],
      { "audio/stock-overlays/colors/red.png": "" }
    );
    const empty = runScript(emptyDir);
    expect(empty.status).toBe(1);
    expect(empty.stderr).toContain("missing/empty asset");
  });

  it("fails on missing manifest, invalid JSON, or wrong asset extension", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vieron-staging-bad-"));
    tempDirs.push(dir);
    fs.writeFileSync(path.join(dir, "index.html"), "<html></html>");
    fs.writeFileSync(path.join(dir, "build_info.json"), "{}");
    const noManifest = runScript(dir);
    expect(noManifest.status).toBe(1);
    expect(noManifest.stderr).toContain("manifest.json");

    const stockDir = path.join(dir, "audio", "stock-overlays");
    fs.mkdirSync(stockDir, { recursive: true });
    fs.writeFileSync(path.join(stockDir, "manifest.json"), "{not json");
    const badJson = runScript(dir);
    expect(badJson.status).toBe(1);
    expect(badJson.stderr).toContain("not valid JSON");

    const wrongExtDir = makeDist(
      [{ id: "v", type: "video", src: "/audio/stock-overlays/v.mp4" }],
      { "audio/stock-overlays/v.mp4": "ok" }
    );
    // Swap the manifest to claim an image while the src is a video file.
    fs.writeFileSync(
      path.join(wrongExtDir, "audio", "stock-overlays", "manifest.json"),
      JSON.stringify({ items: [{ id: "v", type: "image", src: "/audio/stock-overlays/v.mp4" }] })
    );
    const wrongExt = runScript(wrongExtDir);
    expect(wrongExt.status).toBe(1);
    expect(wrongExt.stderr).toContain("invalid extension");
  });
});
