/**
 * Release policy for VIERON (shared by bump-version.cjs, publish-update.cjs,
 * the release workflow and tests).
 *
 * - "major" (big changes): a brand-new version — bump versionName (patch
 *   segment) and versionCode, publish a new tag / GitHub Release.
 * - "minor" (small changes): update in place on the existing version — keep
 *   versionName and versionCode, replace the APK + manifest on the same
 *   release tag. Android sees the same versionCode but a different APK hash
 *   and installs the refreshed build over the old one.
 */

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/;

function normalizeReleaseKind(value) {
  if (value === undefined || value === null || value === "") return null;
  const raw = String(value).trim().toLowerCase();
  if (raw === "minor" || raw === "in-place" || raw === "inplace" || raw === "hotfix" || raw === "patch") {
    return "minor";
  }
  if (raw === "major" || raw === "release" || raw === "new" || raw === "version") {
    return "major";
  }
  throw new Error(`Unknown release kind "${value}" — use "major" (new version) or "minor" (in-place update).`);
}

function isValidVersionName(versionName) {
  return VERSION_RE.test(String(versionName || "").trim());
}

function bumpVersionName(versionName, explicitVersion) {
  if (explicitVersion) {
    const explicit = String(explicitVersion).trim();
    if (!isValidVersionName(explicit)) {
      throw new Error(`Version "${explicitVersion}" must look like 1.2.3.`);
    }
    return explicit;
  }
  const match = VERSION_RE.exec(String(versionName || "").trim());
  if (!match) {
    throw new Error(`Current version "${versionName}" must look like 1.2.3 to auto-bump.`);
  }
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}

/**
 * Decide whether a build can be published and how.
 *
 * `previous` is the last published manifest (artifacts/vieron-update.json),
 * or null when this is the first publication.
 */
function classifyRelease({ kind, versionName, versionCode, previous }) {
  const code = Number(versionCode);
  if (!Number.isFinite(code) || !Number.isInteger(code) || code <= 0) {
    throw new Error(`Invalid versionCode "${versionCode}".`);
  }
  if (!isValidVersionName(versionName)) {
    throw new Error(`Invalid versionName "${versionName}" — expected a 1.2.3 style version.`);
  }
  const requested = normalizeReleaseKind(kind);
  const prevCode = previous ? Number(previous.versionCode) || 0 : 0;
  const derived =
    previous && previous.versionName === versionName && prevCode === code ? "minor" : "major";
  const resolvedKind = requested || derived;

  if (resolvedKind === "minor") {
    if (
      previous &&
      (previous.versionName !== versionName || prevCode !== code)
    ) {
      throw new Error(
        `In-place (minor) updates must keep the published version ${previous.versionName} (code ${prevCode}), ` +
          `but this build is ${versionName} (code ${code}). Bump the version for a major release ` +
          `(npm run release:major) or run a minor in-place update on the current version.`
      );
    }
    return { kind: "minor", versionName, versionCode: code };
  }

  if (previous) {
    if (code <= prevCode) {
      throw new Error(
        `A major release must be a new version: build ${versionName} (code ${code}) is not newer than ` +
          `published ${previous.versionName} (code ${prevCode}). Run "npm run release:major" first, ` +
          `or use "npm run release:minor" to update ${previous.versionName} in place.`
      );
    }
    if (previous.versionName === versionName) {
      throw new Error(
        `A major release must use a new versionName (still ${versionName}). Run "npm run release:major".`
      );
    }
  }
  return { kind: "major", versionName, versionCode: code };
}

/** Next version metadata stored in src/build_info.json by bump-version.cjs. */
function computeNextVersion({ currentVersionName, currentVersionCode, kind = "major", version, code }) {
  const resolvedKind = normalizeReleaseKind(kind) || "major";
  const currentCode = Number(currentVersionCode);
  if (!Number.isFinite(currentCode) || currentCode <= 0) {
    throw new Error(`Invalid current versionCode "${currentVersionCode}".`);
  }
  if (resolvedKind === "minor") {
    if (!isValidVersionName(currentVersionName)) {
      throw new Error(`Current version "${currentVersionName}" must look like 1.2.3.`);
    }
    return {
      releaseKind: "minor",
      versionName: String(currentVersionName).trim(),
      versionCode: currentCode,
    };
  }
  const nextName = bumpVersionName(currentVersionName, version);
  const nextCode =
    code !== undefined && code !== null && code !== ""
      ? Number(code)
      : currentCode + 1;
  if (!Number.isInteger(nextCode) || nextCode <= currentCode) {
    throw new Error(
      `A new version needs a versionCode greater than ${currentCode} (got ${nextCode}).`
    );
  }
  return { releaseKind: "major", versionName: nextName, versionCode: nextCode };
}

module.exports = {
  normalizeReleaseKind,
  isValidVersionName,
  bumpVersionName,
  classifyRelease,
  computeNextVersion,
};
