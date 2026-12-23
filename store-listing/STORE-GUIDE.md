# Free Android Store Submission Guide — VIERON 1.1.12

No paid developer account is required for any of the stores below except Google
Play. Amazon, Samsung, Huawei and Aptoide are free to register and publish.
All four accept a signed APK (`artifacts/VIERON-1.1.12.apk`).

> Store policies change over time and the final requirements are whatever the
> console shows on submission day. Treat this as a practical checklist, not legal
> advice.

---

## 1. Free stores (start here)

### Amazon Appstore (free developer account)
1. Register at https://developer.amazon.com/apps-and-games with an Amazon account
   (registration is free). Verify your developer identity/tax details in the
   console.
2. **Add a New App** → Android → upload `VIERON-1.1.12.apk`.
3. Listing:
   - Title: `VIERON — Smart Video Editor` (EN) / `VIERON — محرر فيديو ذكي` (AR)
   - Short description (≤ 80 chars) and full description from `store-description-*.md`
   - Category: Video / Photo & Video
   - Icon 512×512 (`assets/icon-512.png`)
   - Screenshots: upload 3–8 from `assets/screenshots/` (phone, 1080×1920)
   - Feature graphic if prompted: `assets/feature-graphic-1024x500.png`
4. Declare permissions in the console: Camera/Microphone (optional use), Photos &
   Media, Storage, Internet. Explain: user-initiated capture/import and optional
   manual update check.
5. Privacy policy URL: your hosted `privacy-policy.html`; data collection: none.
6. Content rating questionnaire: no objectionable content, no ads, no purchases,
   no user-generated content sharing inside the app.
7. Submit for review. Amazon typically reviews free apps within a few days.

### Samsung Galaxy Store (free Seller Portal)
1. Register at https://seller.samsungapps.com (no sign-up or annual fee).
2. **Add New Application** → upload `VIERON-1.1.12.apk`.
3. Fill listing from `store-description-*.md`, upload icon 512×512, feature
   graphic 1024×500 and screenshots (Samsung asks for landscape or portrait phone
   screenshots; the 1080×1920 set works).
4. Complete the content rating and export/telecom declarations (no crypto, no
   paid content).
5. Enter the privacy policy URL and contact email.
6. Submit; review is usually quick for free apps.

### Huawei AppGallery (free developer account)
1. Register a Huawei ID and verify developer identity at
   https://developer.huawei.com (individual verification needs ID + bank
   document/statement; free).
2. Create app with package name `com.vireon.ai`, upload the APK, upload the
   signing certificate (SHA-256 from `signing.md`).
3. Fill multilingual listing (English + Arabic available in AppGallery Connect),
   upload icon, screenshots and feature graphic.
4. Complete privacy/data-safety declarations: no personal data collected, no
   third-party SDKs sharing data, permissions rationale as in the policy.
5. Submit for review.

### Aptoide (free, no account required to submit)
1. Go to https://www.aptoide.com/developers or use the Aptoide Uploader.
2. Create a free store or submit to the main store, upload the APK, and add title,
   description, icon and screenshots.
3. Aptoide runs automated signature/virus checks (plus optional manual review);
   listing appears quickly. Good for instant distribution while other stores
   review.

---

## 2. Google Play (optional, $25 one-time)

Google Play requires a one-time **$25 USD** developer registration plus identity
verification (and, for new personal accounts, a closed test with 12+ testers for
14 days before production). When an account is available:

1. Create the app in Play Console: name `VIERON — Smart Video Editor`, default
   language Arabic or English, App, Free.
2. Upload the **AAB** or APK. Play prefers an Android App Bundle generated from
   the same release build; the upload key is the keystore in `signing.md`
   (enroll in Play App Signing).
3. Store listing: short/full description from `store-description-*.md`, icon
   512×512, feature graphic 1024×500, at least 2 phone screenshots (1080×1920).
4. **Data safety form:** No data collected, no data shared; data is processed
   on-device; no account; no ads; no analytics SDKs.
5. **Privacy policy URL:** hosted `privacy-policy.html`.
6. Content rating questionnaire (IARC): all "No", free app.
7. App access: all features available without login — state that no credentials
   are needed.
8. **Target audience:** 13+ or 18+ (video editing tool, not designed for
   children).

---

## 3. Store-build notes (important)

- **`REQUEST_INSTALL_PACKAGES` + self-updater:** the GitHub-release APK includes
  an optional manual APK updater that needs `REQUEST_INSTALL_PACKAGES`. Google
  Play and some stores treat this permission as sensitive and/or prohibit
  self-updating outside the store. For store submissions, either:
  - remove the `<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />`
    line and disable the update button (or ship a store flavor without
    `ApkUpdateService`), rebuild the release APK, re-sign with the same key; or
  - keep it for direct/GitHub distribution only and submit the store flavor.
  Keep the same `applicationId` and signing key so both channels upgrade cleanly.
- **Signature change:** 1.1.9 and 1.1.10 were debug-signed. Users of those builds
  must uninstall once before installing 1.1.12. Mention this in release notes
  (already included) if you announce the store launch to existing testers.
- **Media permissions:** the manifest requests Camera, Microphone, Photos/Videos/
  Audio, and legacy storage. All are optional at runtime; provide the permission
  rationale text from the privacy policy in the store's permission declaration
  form.
- **Background removal and AI tools run on-device** using bundled resources;
  declare "no remote AI / no data upload" in data-safety forms.
- **Website URL:** use https://rhythm-vieron-studio.lovable.app in the listing.

---

## 4. Listing copy and assets checklist

- [ ] Icon 512×512: `assets/icon-512.png`
- [ ] Feature graphic 1024×500: `assets/feature-graphic-1024x500.png`
- [ ] Screenshots (1080×1920): `assets/screenshots/ar-01-home.png`,
      `ar-02-templates.png`, `ar-03-ai-studio.png`, `ar-04-editor.png`,
      `ar-05-director.png` (Arabic); `en-01-home.png`, `en-02-ai-studio.png`
      (English)
- [ ] Short description: in `store-description-*.md`
- [ ] Full description: in `store-description-*.md`
- [ ] Privacy policy URL: host `privacy-policy.html` (replace placeholder email
      first)
- [ ] Contact email: replace `support@vieron.app` with a real address
- [ ] Signed APK: `artifacts/VIERON-1.1.12.apk`
- [ ] Certificate SHA-256: in `signing.md`

## 5. After publishing

- Update the website with store badges/links once listings are live.
- On the next version, bump `src/build_info.json`, rebuild, re-sign with the same
  keystore, then repeat the same console forms (description/assets can be reused).
