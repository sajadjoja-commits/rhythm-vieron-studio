# Release Signing — 1.1.15

The APK is signed with the project's own release keystore. Keep the keystore and
its passwords safe: every future update for `com.vireon.ai` must be signed with
the same key, and stores tie your listing to this certificate.

## Keystore

| Item | Value |
| --- | --- |
| Keystore file | `D:\VIERON-KEYSTORE\vieron-release.jks` |
| Key alias | `vireon` |
| Algorithm | RSA 4096 |
| Validity | 10,000 days (until 2054-05-08) |
| Credentials | `android/keystore.properties` (gitignored) and `D:\VIERON-KEYSTORE\keystore.properties` |
| Owner | `CN=VIERON, OU=Mobile, O=VIERON, L=Riyadh, C=SA` |

> Back up `D:\VIERON-KEYSTORE` (keystore + properties) to at least two safe
> places (encrypted drive, password manager attachment). Losing it means you can
> no longer update the app under the same signature.

> **Key replacement note (2026-12-26):** The original release keystore
> (`SHA-256 42:F5:F9:...:5C:06`) was lost from disk. The 1.1.15 rebuild was
> signed with a newly generated RSA 4096 key stored in the same path. Its
> certificate is shown below. Because the signing identity changed, APKs built
> from this point cannot install over builds signed with the old key; those
> users must uninstall once and reinstall. Keep this keystore backed up.

## Certificate fingerprints

- **SHA-256:** `42:1A:2D:1E:98:73:46:39:D4:A3:B1:5C:50:FA:63:1B:9A:47:77:DC:00:99:81:8F:5D:63:70:9D:C9:FF:5B:E3`
- **SHA-1:** `04:4F:35:DD:8A:2A:D7:67:30:E6:47:A2:99:79:61:AE:76:BE:DB:0F`
- **Valid until:** 2054-05-13

## Build command

```powershell
$env:ANDROID_HOME='D:\AndroidSdk'
$env:JAVA_HOME='C:\Program Files\Eclipse Adoptium\jdk-21.0.12.8-hotspot'
node scripts/build-mobile.cjs --release
```

## Verify a built APK

```powershell
$env:JAVA_HOME='C:\Program Files\Eclipse Adoptium\jdk-21.0.12.8-hotspot'
& "$env:JAVA_HOME\bin\keytool.exe" -printcert -jarfile android\app\build\outputs\apk\release\app-release.apk
```

Check that the printed SHA-256 matches the fingerprint above, and that
`versionName` is `1.1.15` / `versionCode` is `25`.

## Upgrade note

Earlier 1.1.9/1.1.10 APKs were debug-signed. Android refuses to install a build
signed with a different key over them, so users of those builds must uninstall
the old app once and install 1.1.13. From 1.1.12 onward, release-signed updates
install in place. Store uploads can enable Play App Signing / store re-signing
separately; the upload key above stays the same.

Because the 2026-12-26 1.1.15 rebuild uses a new certificate, installs of
earlier signed builds (including the previous 1.1.15 upload) must also be
uninstalled once before installing this build. All future updates signed with
the new key install in place over this build.
