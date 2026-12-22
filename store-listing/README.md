# VIERON 1.1.11 — Store Publishing Kit

Everything needed to submit VIERON to free Android app stores. The signed APK is
`artifacts/VIERON-1.1.11.apk` (also copied to `D:\VIERON-APK\VIERON-1.1.11.apk`).

## Contents

| File | Purpose |
| --- | --- |
| `STORE-GUIDE.md` | Step-by-step submission guide for free stores + Google Play |
| `signing.md` | Keystore location, passwords location, certificate fingerprints |
| `privacy-policy.html` | Bilingual (AR/EN) privacy policy page — host this and use its URL |
| `privacy-policy-ar.md` / `privacy-policy-en.md` | Plain-text versions for store forms |
| `store-description-ar.md` | Arabic app name, short/full description, keywords |
| `store-description-en.md` | English app name, short/full description, keywords |
| `release-notes-ar.txt` / `release-notes-en.txt` | What's new for 1.1.11 (manifest + store listings) |
| `assets/icon-512.png` | 512×512 app icon (Amazon, Samsung, Huawei, Aptoide, Play) |
| `assets/feature-graphic-1024x500.png` | Feature graphic (Play, Huawei, Amazon) |
| `assets/screenshots/` | 1080×1920 phone screenshots: Arabic home, templates, AI Studio, editor, Director + English home, AI Studio |

## Quick facts

- **Package / application ID:** `com.vireon.ai`
- **Version:** 1.1.11 (versionCode 21)
- **Minimum Android:** 7.0 (API 24); target API 34
- **ABIs:** `arm64-v8a`, `armeabi-v7a`
- **Price:** Free, no in-app purchases required
- **Website:** https://rhythm-vieron-studio.lovable.app
- **Category:** Video Players & Editors / Photography

## Before submitting

1. Replace `support@vieron.app` in the privacy policy with a real monitored email
   (search `support@vieron.app` in `store-listing/`). Store reviewers do contact
   it.
2. Host `privacy-policy.html` at a public HTTPS URL (GitHub Pages, Netlify,
   Cloudflare Pages, or the website's `/privacy` path) and paste that URL into
   the store listing.
3. Read the "Store-build notes" section of `STORE-GUIDE.md` about
   `REQUEST_INSTALL_PACKAGES` and the self-updater before uploading to stores
   that restrict self-updates (especially Google Play).
4. Have the certificate SHA-256 from `signing.md` ready — some stores ask for it.
