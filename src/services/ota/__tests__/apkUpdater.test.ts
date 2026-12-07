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

  it("routes VireonUpdate through the shared bridge", () => {
    const bridge = read("android/app/src/main/java/com/vireon/ai/VireonBridge.kt");
    expect(bridge).toContain('"VireonUpdate" -> handleUpdate(method, args, operationId)');
    expect(bridge).toContain("updates.download(args, operationId)");
    const caps = read("android/app/src/main/java/com/vireon/ai/BridgeProtocol.kt");
    expect(caps).toContain('"VireonUpdate"');
    expect(caps).toContain('.put("apkUpdater"');
  });
});
