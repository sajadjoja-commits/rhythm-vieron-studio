# Release Signing — 1.1.13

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
| Owner | `CN=VIERON, OU=Mobile, O=VIERON, L=Baghdad, ST=Baghdad, C=IQ` |

> Back up `D:\VIERON-KEYSTORE` (keystore + properties) to at least two safe
> places (encrypted drive, password manager attachment). Losing it means you can
> no longer update the app under the same signature.

## Certificate fingerprints

- **SHA-256:** `42:F5:F9:2E:42:F0:66:E4:EA:9B:DB:67:78:92:F0:C6:61:37:0E:03:76:9F:1B:C6:5D:36:5B:D7:7C:80:5C:06`
- **SHA-1:** `95:D4:C6:8E:26:EF:47:39:38:9B:B1:5A:28:F8:B6:8B:30:CD:81:F7`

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
`versionName` is `1.1.13` / `versionCode` is `23`.

## Upgrade note

Earlier 1.1.9/1.1.10 APKs were debug-signed. Android refuses to install a build
signed with a different key over them, so users of those builds must uninstall
the old app once and install 1.1.13. From 1.1.12 onward, release-signed updates
install in place. Store uploads can enable Play App Signing / store re-signing
separately; the upload key above stays the same.
