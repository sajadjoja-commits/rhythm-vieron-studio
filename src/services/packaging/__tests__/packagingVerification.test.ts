import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

/**
 * Packaging verification.
 *
 * VIERON ships one UI: the web bundle in `dist/`. Capacitor is the native
 * container for Android and iOS, so these checks guard the seam between the
 * web app and the container. They are static checks; the byte-level bundle
 * comparison is `scripts/verify-web-assets.cjs` and the APK build is
 * `scripts/build-mobile.cjs`.
 */
describe("Capacitor packaging & native bridge", () => {
  const rootDir = path.resolve(__dirname, "../../../../");
  const androidDir = path.join(rootDir, "android");
  const iosDir = path.join(rootDir, "ios");
  const mainJavaDir = path.join(androidDir, "app/src/main/java/com/vireon/ai");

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

  it("keeps the web build as the single source of truth", () => {
    const config = read("capacitor.config.ts");
    expect(config).toContain("appId: 'com.vireon.ai'");
    expect(config).toContain("appName: 'VIERON'");
    expect(config).toContain("webDir: 'dist'");
    // A file:// origin breaks workers/WASM/IndexedDB; the container must use
    // Capacitor's secure local origin.
    expect(config).toContain("androidScheme: 'https'");
  });

  it("ships both native platforms and the mobile build scripts", () => {
    expect(fs.existsSync(path.join(androidDir, "app/build.gradle"))).toBe(true);
    expect(fs.existsSync(path.join(iosDir, "App/App.xcodeproj"))).toBe(true);

    const pkg = JSON.parse(read("package.json"));
    for (const script of ["mobile:sync", "mobile:android", "mobile:ios", "mobile:build:android"]) {
      expect(pkg.scripts[script]).toBeTruthy();
    }
    expect(fs.existsSync(path.join(rootDir, "scripts/build-mobile.cjs"))).toBe(true);
  });

  it("hosts the web app in a Capacitor BridgeActivity", () => {
    const activity = read("android/app/src/main/java/com/vireon/ai/MainActivity.kt");
    expect(activity).toContain("BridgeActivity()");
    expect(activity).toContain("registerPlugin(VireonBridgePlugin::class.java)");
    expect(activity).not.toContain("setContentView(R.layout.activity_main)");
    expect(activity).not.toContain("LauncherActivity");
  });

  it("attaches the existing VireonNative bridge before the first page load", () => {
    const plugin = read("android/app/src/main/java/com/vireon/ai/VireonBridgePlugin.kt");
    expect(plugin).toContain('@CapacitorPlugin(name = "VireonBridge")');
    expect(plugin).toContain('addJavascriptInterface(jsBridge, "VireonNative")');
    expect(plugin).toContain("override fun load()");

    const bridge = read("android/app/src/main/java/com/vireon/ai/VireonBridge.kt");
    expect(bridge).toContain("fun postMessage(message: String)");
    expect(bridge).toContain("fun getInfo(): String");
    expect(bridge).toContain("fun webPathFor(path: String): String");
  });

  it("serves native files through Capacitor's local proxy, not file://", () => {
    const bridge = read("android/app/src/main/java/com/vireon/ai/VireonBridge.kt");
    expect(bridge).toContain("/_capacitor_file_");
    expect(bridge).toContain("/_capacitor_content_");
    expect(bridge).not.toContain("appassets.androidplatform.net");
  });

  it("implements the streaming save path used by video export", () => {
    const bridge = read("android/app/src/main/java/com/vireon/ai/VireonBridge.kt");
    for (const op of [
      "beginSaveFile",
      "writeChunk",
      "finishSaveFile",
      "cancelSaveFile",
      "shareFile",
      "saveVideoToGallery",
      "saveImageToGallery",
      "saveAudioToMusic",
    ]) {
      expect(bridge).toContain(op);
    }
    expect(bridge).toContain("MediaStore");
    expect(bridge).toContain("IS_PENDING");
    expect(bridge).toContain("copyIntoGallery");
    // The whole video must never be one Base64 string.
    expect(bridge).not.toContain("saveBlobData");
  });

  it("declares the permissions, deep link and large heap the editor needs", () => {
    const manifest = read("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain("android.permission.INTERNET");
    expect(manifest).toContain("android.permission.CAMERA");
    expect(manifest).toContain("android.permission.RECORD_AUDIO");
    expect(manifest).toContain("android.permission.READ_MEDIA_VIDEO");
    expect(manifest).toContain('android:scheme="vireon"');
    expect(manifest).toContain('android:largeHeap="true"');
    expect(manifest).toContain("androidx.core.content.FileProvider");
  });

  it("keeps the web-side native contract unchanged", () => {
    const nativeModule = read("src/lib/native/index.ts");
    expect(nativeModule).toContain("export function registerPlugin");
    expect(nativeModule).toContain("export const Capacitor");
    expect(nativeModule).toContain("export function callNative");
    expect(nativeModule).toContain("__vireonBridge");
    expect(nativeModule).toContain("NATIVE_PROTOCOL_VERSION = 2");

    const nativeService = read("src/services/NativeService.ts");
    expect(nativeService).toContain("beginSaveFile");
    expect(nativeService).toContain("writeChunk");
    expect(nativeService).toContain("finishSaveFile");
    expect(nativeService).toContain("cancelSaveFile");
  });

  it("has removed the previous Android shells", () => {
    expect(fs.existsSync(path.join(rootDir, "vireon-android-wrapper"))).toBe(false);
    expect(fs.existsSync(path.join(mainJavaDir, "LauncherActivity.kt"))).toBe(false);
    expect(fs.existsSync(path.join(mainJavaDir, "VireonUi.kt"))).toBe(false);
    expect(fs.existsSync(path.join(mainJavaDir, "MainActivity.java"))).toBe(false);
  });

  it("keeps the AI / WASM assets bundled in public/", () => {
    const publicDir = path.join(rootDir, "public");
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
