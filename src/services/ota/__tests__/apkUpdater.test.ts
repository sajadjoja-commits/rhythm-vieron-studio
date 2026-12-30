import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_UPDATE_MANIFEST_URL,
  describeUpdateError,
  formatBytes,
} from "../ApkUpdateService";

const read = (relative: string) => readFileSync(resolve(process.cwd(), relative), "utf8");

describe("Self-hosted APK updater", () => {
  it("points at an HTTPS release manifest", () => {
    expect(DEFAULT_UPDATE_MANIFEST_URL.startsWith("https://")).toBe(true);
    expect(DEFAULT_UPDATE_MANIFEST_URL.endsWith("vieron-update.json")).toBe(true);
  });

  it("turns native refusal codes into real messages instead of a generic error", () => {
    expect(describeUpdateError("UPDATE_SIGNATURE_MISMATCH", "ar")).toContain("مفتاح");
    expect(describeUpdateError("UPDATE_CHECKSUM_MISMATCH", "en").toLowerCase()).toContain("checksum");
    expect(describeUpdateError("UPDATE_NO_SPACE", "en").toLowerCase()).toContain("storage");
    expect(describeUpdateError(undefined, "en")).toContain("unexpected");
  });

  it("formats byte sizes for the UI", () => {
    expect(formatBytes(0)).toBe("—");
    expect(formatBytes(900 * 1024)).toBe("900 KB");
    expect(formatBytes(180 * 1024 * 1024)).toBe("180.0 MB");
  });

  it("declares the install permission and a FileProvider that can hand out the APK", () => {
    const manifest = read("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain("android.permission.REQUEST_INSTALL_PACKAGES");
    expect(manifest).toContain("android.permission.POST_NOTIFICATIONS");
    expect(manifest).toContain("androidx.core.content.FileProvider");
    expect(manifest).toContain("${applicationId}.fileprovider");
    expect(read("android/app/src/main/res/xml/file_paths.xml")).toContain("cache-path");
  });

  it("verifies checksum, package id and signer in Kotlin before trusting a download", () => {
    const manager = read("android/app/src/main/java/com/vireon/ai/ApkUpdateManager.kt");
    expect(manager).toContain('MessageDigest.getInstance("SHA-256")');
    expect(manager).toContain("UPDATE_CHECKSUM_MISMATCH");
    expect(manager).toContain("UPDATE_PACKAGE_MISMATCH");
    expect(manager).toContain("UPDATE_SIGNATURE_MISMATCH");
    expect(manager).toContain("startsWith(\"https://\")");
    expect(manager).toContain("FileProvider.getUriForFile");
  });

  it("posts local update notifications through a dedicated Android channel", () => {
    const manager = read("android/app/src/main/java/com/vireon/ai/ApkUpdateManager.kt");
    expect(manager).toContain("NotificationChannel(");
    expect(manager).toContain("vireon_updates");
    expect(manager).toContain("POST_NOTIFICATIONS");
    expect(manager).toContain("fun notify(args: JSONObject)");
    expect(manager).toContain("manager.notify(tag,");
    expect(manager).toContain('put("shown", true)');
    expect(manager).toContain('put("shown", false).put("needsPermission", true)');
  });

  it("routes VireonUpdate and notification permission through the shared bridge", () => {
    const bridge = read("android/app/src/main/java/com/vireon/ai/VireonBridge.kt");
    expect(bridge).toContain('"VireonUpdate" -> handleUpdate(method, args, operationId)');
    expect(bridge).toContain("updates.download(args, operationId)");
    expect(bridge).toContain('"notify" -> updates.notify(args)');
    expect(bridge).toContain('"requestNotificationPermission" ->');
    expect(bridge).toContain("POST_NOTIFICATIONS");
    const caps = read("android/app/src/main/java/com/vireon/ai/BridgeProtocol.kt");
    expect(caps).toContain('"VireonUpdate"');
    expect(caps).toContain('.put("apkUpdater"');
    expect(caps).toContain('.put("notifications"');
  });

  it("publishes signed main/tag builds as releases with the APK and manifest", () => {
    const workflow = read(".github/workflows/build-apk.yml");
    expect(workflow).toContain("contents: write");
    expect(workflow).toContain("VIERON_KEYSTORE_BASE64");
    expect(workflow).toContain("node scripts/build-mobile.cjs --release");
    expect(workflow).toContain("node scripts/publish-update.cjs");
    expect(workflow).toContain('--out artifacts/vieron-update.json');
    expect(workflow).toContain('ASSET="VIERON-$VERSION.apk"');
    expect(workflow).toContain("gh release create \"$TAG\" \"$ASSET\" artifacts/vieron-update.json");
    expect(workflow).toContain("gh release upload \"$TAG\" \"$ASSET\" artifacts/vieron-update.json --clobber");
    expect(workflow).toContain("steps.signing.outputs.signed == 'true'");
    expect(workflow).toContain("--latest");
  });

  it("writes the manifest to a cross-platform path shared with the release workflow", () => {
    const script = read("scripts/publish-update.cjs");
    expect(script).toContain('arg("out", "artifacts/vieron-update.json")');
    expect(script).not.toContain("D:\\VIERON-APK");
    expect(script).toContain("path.resolve(mirrorPath) !== path.resolve(outPath)");
  });

  it("applies the major/new-version vs minor/in-place update policy", () => {
    const manager = read("android/app/src/main/java/com/vireon/ai/ApkUpdateManager.kt");
    expect(manager).toContain('optString("releaseKind", "major")');
    expect(manager).toContain("installedApkSha256");
    expect(manager).toContain("val inPlace = !newer &&");
    expect(manager).toContain('put("releaseKind", releaseKind)');
    expect(manager).toContain('put("inPlace", inPlace)');

    const script = read("scripts/publish-update.cjs");
    expect(script).toContain('require("./lib/release-policy.cjs")');
    expect(script).toContain("classifyRelease({");
    expect(script).toContain('releaseKind: release.kind');
    expect(script).toContain('inPlace: release.kind === "minor"');

    const workflow = read(".github/workflows/build-apk.yml");
    expect(workflow).toContain("--kind \"$KIND\"");
    expect(workflow).toContain("release_kind");
    expect(workflow).toContain('if [ "$RELEASE_KIND" = "minor" ]');
    expect(workflow).toContain('gh release edit "$TAG" --latest');
    expect(read("scripts/bump-version.cjs")).toContain("computeNextVersion");
    expect(read("scripts/lib/release-policy.cjs")).toContain("computeNextVersion");
  });
});
