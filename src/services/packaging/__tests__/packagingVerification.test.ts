import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

/**
 * Packaging & native-shell verification.
 *
 * These tests are static checks against the real Android project and the real
 * source tree. They do not require an APK to exist; the byte-level APK check is
 * `scripts/verify-apk-assets.cjs` and runs after a Gradle build.
 */
describe("Android packaging & native bridge", () => {
  const rootDir = path.resolve(__dirname, "../../../../");
  const androidDir = path.join(rootDir, "android");
  const mainJavaDir = path.join(androidDir, "app/src/main/java/com/vireon/ai");
  const publicDir = path.join(rootDir, "public");

  const read = (relativePath: string) => fs.readFileSync(path.join(rootDir, relativePath), "utf8");

  function walkFiles(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkFiles(full));
      else out.push(full);
    }
    return out;
  }

  it("keeps the Android project as Kotlin + Kotlin DSL", () => {
    expect(fs.existsSync(path.join(mainJavaDir, "MainActivity.kt"))).toBe(true);
    expect(fs.existsSync(path.join(androidDir, "app/build.gradle.kts"))).toBe(true);
    expect(fs.existsSync(path.join(androidDir, "app/src/main/java/com/vireon/ai/MainActivity.java"))).toBe(false);
  });

  it("loads the bundled web app from the APK instead of a remote website", () => {
    const mainActivity = fs.readFileSync(path.join(mainJavaDir, "MainActivity.kt"), "utf8");
    expect(mainActivity).toContain("https://${VireonBridge.ASSET_HOST}/index.html");
    expect(mainActivity).toContain("WebViewAssetLoader");
    expect(mainActivity).not.toContain("rhythm-vieron-studio.lovable.app");
  });

  it("registers the VireonNative JavaScript bridge", () => {
    const mainActivity = fs.readFileSync(path.join(mainJavaDir, "MainActivity.kt"), "utf8");
    expect(mainActivity).toContain('addJavascriptInterface(bridge, "VireonNative")');
    expect(fs.existsSync(path.join(mainJavaDir, "VireonBridge.kt"))).toBe(true);
  });

  it("implements the required streaming save operations", () => {
    const bridge = fs.readFileSync(path.join(mainJavaDir, "VireonBridge.kt"), "utf8");
    for (const op of [
      "beginSaveFile",
      "writeChunk",
      "finishSaveFile",
      "cancelSaveFile",
      "shareFile",
      "openMediaPicker",
    ]) {
      expect(bridge).toContain(op);
    }
    expect(bridge).toContain("MediaStore");
    expect(bridge).toContain("IS_PENDING");
    expect(bridge).toContain("copyIntoGallery");
  });

  it("never converts a whole video to Base64 before saving", () => {
    const bridge = fs.readFileSync(path.join(mainJavaDir, "VireonBridge.kt"), "utf8");
    expect(bridge).not.toContain("saveBlobData");
    expect(fs.existsSync(path.join(mainJavaDir, "VireonDownloadBridge.kt"))).toBe(false);

    const exportDialog = read("src/components/editor/ExportDialog.tsx");
    expect(exportDialog).toContain("if (!Capacitor.isNativePlatform())");
    expect(exportDialog).toContain("saveVideoToGallery");
  });

  it("declares the permissions, deep links and FileProvider the shell needs", () => {
    const manifest = fs.readFileSync(path.join(androidDir, "app/src/main/AndroidManifest.xml"), "utf8");
    expect(manifest).toContain("android.permission.INTERNET");
    expect(manifest).toContain("android.permission.CAMERA");
    expect(manifest).toContain("android.permission.RECORD_AUDIO");
    expect(manifest).toContain('android:scheme="vireon"');
    expect(manifest).toContain("androidx.core.content.FileProvider");
  });

  it("has removed Capacitor from the dependency graph and the source", () => {
    const pkg = JSON.parse(read("package.json"));
    const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const capacitorDeps = Object.keys(allDeps).filter((name) => name.startsWith("@capacitor/"));
    expect(capacitorDeps).toEqual([]);

    const sourceFiles = walkFiles(path.join(rootDir, "src")).filter((file) => /\.(ts|tsx)$/.test(file));
    const offenders = sourceFiles.filter((file) => {
      const content = fs.readFileSync(file, "utf8");
      return /from\s+["']@capacitor\//.test(content) || /vi\.mock\(["']@capacitor\//.test(content);
    });
    expect(offenders.map((file) => path.relative(rootDir, file))).toEqual([]);
  });

  it("exposes a typed native module that replaces Capacitor", () => {
    const nativeModule = read("src/lib/native/index.ts");
    expect(nativeModule).toContain("export function registerPlugin");
    expect(nativeModule).toContain("export const Capacitor");
    expect(nativeModule).toContain("export function callNative");
    expect(nativeModule).toContain("__vireonBridge");
  });

  it("routes gallery saves through the chunked bridge, not a Filesystem call", () => {
    const nativeService = read("src/services/NativeService.ts");
    expect(nativeService).toContain("beginSaveFile");
    expect(nativeService).toContain("writeChunk");
    expect(nativeService).toContain("finishSaveFile");
    expect(nativeService).toContain("cancelSaveFile");
    expect(nativeService).not.toMatch(/from\s+["']@capacitor\//);
  });

  it("ships build scripts that copy dist into the APK and verify it", () => {
    expect(fs.existsSync(path.join(rootDir, "scripts/sync-android-assets.cjs"))).toBe(true);
    expect(fs.existsSync(path.join(rootDir, "scripts/verify-apk-assets.cjs"))).toBe(true);

    const pkg = JSON.parse(read("package.json"));
    expect(pkg.scripts["build:android"]).toBeTruthy();
    expect(pkg.scripts["sync:android"]).toBeTruthy();
    expect(pkg.scripts["verify:assets"]).toBeTruthy();

    const verify = read("scripts/verify-apk-assets.cjs");
    expect(verify).toContain("build_info.json mismatch");
    expect(verify).toContain("Content fingerprint mismatch between APK and Source");
    expect(verify).toContain("Byte content mismatch in JS chunk");
    expect(verify).toContain("srcBytes.equals(apkBytes)");
  });

  it("keeps the AI / WASM assets bundled in public/", () => {
    const wasmFiles = walkFiles(path.join(publicDir, "wasm"));
    const modelFiles = walkFiles(path.join(publicDir, "models"));
    expect(wasmFiles.length).toBeGreaterThan(0);
    expect(modelFiles.length).toBeGreaterThan(0);
    expect(modelFiles.some((file) => file.endsWith(".onnx"))).toBe(true);
  });

  it("keeps the video export engines in the source tree", () => {
    for (const file of [
      "src/lib/webcodecsEncoder.ts",
      "src/services/media/MediaService.ts",
      "src/services/media/AndroidMediaProvider.ts",
      "src/components/editor/ExportDialog.tsx",
    ]) {
      expect(fs.existsSync(path.join(rootDir, file))).toBe(true);
    }
  });
});
