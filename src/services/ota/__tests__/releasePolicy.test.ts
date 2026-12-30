import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const policy = require(resolve(process.cwd(), "scripts/lib/release-policy.cjs"));
const root = process.cwd();
const temps: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "vieron-release-policy-"));
  temps.push(dir);
  return dir;
}

function publish(args: string[]) {
  return spawnSync("node", ["scripts/publish-update.cjs", ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
  });
}

afterEach(() => {
  for (const dir of temps.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* best-effort cleanup */
    }
  }
});

describe("release policy (major new version vs minor in-place)", () => {
  it("bumps to a new version for major changes and keeps the version for minor updates", () => {
    const major = policy.computeNextVersion({
      currentVersionName: "1.1.16",
      currentVersionCode: 26,
      kind: "major",
    });
    expect(major).toEqual({ releaseKind: "major", versionName: "1.1.17", versionCode: 27 });

    const custom = policy.computeNextVersion({
      currentVersionName: "1.1.16",
      currentVersionCode: 26,
      kind: "major",
      version: "1.2.0",
      code: 30,
    });
    expect(custom).toEqual({ releaseKind: "major", versionName: "1.2.0", versionCode: 30 });

    const minor = policy.computeNextVersion({
      currentVersionName: "1.1.17",
      currentVersionCode: 27,
      kind: "minor",
    });
    expect(minor).toEqual({ releaseKind: "minor", versionName: "1.1.17", versionCode: 27 });

    expect(policy.normalizeReleaseKind("in-place")).toBe("minor");
    expect(policy.normalizeReleaseKind("new")).toBe("major");
    expect(() => policy.normalizeReleaseKind("weird")).toThrow(/Unknown release kind/);
    expect(() =>
      policy.computeNextVersion({ currentVersionName: "1.1.16", currentVersionCode: 26, kind: "major", code: 26 })
    ).toThrow(/greater than 26/);
  });

  it("rejects a major release that reuses the published version and a minor that changes it", () => {
    const previous = { versionName: "1.1.16", versionCode: 26 };
    expect(policy.classifyRelease({ versionName: "1.1.16", versionCode: 26, previous })).toEqual({
      kind: "minor",
      versionName: "1.1.16",
      versionCode: 26,
    });
    expect(policy.classifyRelease({ versionName: "1.1.17", versionCode: 27, previous })).toEqual({
      kind: "major",
      versionName: "1.1.17",
      versionCode: 27,
    });
    expect(() =>
      policy.classifyRelease({ kind: "major", versionName: "1.1.16", versionCode: 26, previous })
    ).toThrow(/newer than/);
    expect(() =>
      policy.classifyRelease({ kind: "minor", versionName: "1.1.17", versionCode: 27, previous })
    ).toThrow(/must keep the published version/);
    // First publication has no previous manifest.
    expect(policy.classifyRelease({ versionName: "1.0.0", versionCode: 1, previous: null })).toEqual({
      kind: "major",
      versionName: "1.0.0",
      versionCode: 1,
    });
  });

  it("publishes a manifest with release kind and enforces the policy end-to-end", () => {
    const dir = tempDir();
    const apk = join(dir, "fake.apk");
    writeFileSync(apk, Buffer.from("fake-apk-bytes-for-release-policy-test"));
    const buildInfo = JSON.parse(readFileSync(resolve(root, "src/build_info.json"), "utf8"));
    const out = join(dir, "manifest.json");
    const mirror = join(dir, "mirror.json");

    // Major: no previous mirror yet -> new version release.
    const first = publish([
      "--apk", apk,
      "--out", out,
      "--mirror", mirror,
      "--url", `https://example.com/VIERON-${buildInfo.native}.apk`,
      "--kind", "major",
    ]);
    expect(first.status, first.stderr).toBe(0);
    const majorManifest = JSON.parse(readFileSync(out, "utf8"));
    expect(majorManifest.releaseKind).toBe("major");
    expect(majorManifest.inPlace).toBe(false);
    expect(majorManifest.versionName).toBe(buildInfo.native);
    expect(majorManifest.versionCode).toBe(Number(buildInfo.build));
    expect(majorManifest.sha256).toMatch(/^[0-9a-f]{64}$/);

    // Minor in-place on the same version is accepted once that version is the published one.
    writeFileSync(apk, Buffer.from("refreshed-apk-bytes-small-fix"));
    const second = publish([
      "--apk", apk,
      "--out", out,
      "--mirror", mirror,
      "--url", `https://example.com/VIERON-${buildInfo.native}.apk`,
      "--kind", "minor",
    ]);
    expect(second.status, second.stderr).toBe(0);
    const minorManifest = JSON.parse(readFileSync(out, "utf8"));
    expect(minorManifest.releaseKind).toBe("minor");
    expect(minorManifest.inPlace).toBe(true);
    expect(minorManifest.versionName).toBe(buildInfo.native);
    expect(minorManifest.versionCode).toBe(Number(buildInfo.build));
    expect(minorManifest.sha256).not.toBe(majorManifest.sha256);

    // Major with the same already-published version is rejected.
    const rejected = publish([
      "--apk", apk,
      "--out", out,
      "--mirror", mirror,
      "--url", `https://example.com/VIERON-${buildInfo.native}.apk`,
      "--kind", "major",
    ]);
    expect(rejected.status).toBe(1);
    expect(rejected.stderr).toContain("newer than published");
  });
});
