# Vireon Native Android Shell (بدون Capacitor)

هذا الملف يشرح البنية الجديدة للتطبيق على أندرويد بعد إزالة Capacitor بالكامل.

## الفكرة باختصار

- واجهة التطبيق (React/Vite) تُبنى ثم تُنسخ داخل الـ APK في
  `android/app/src/main/assets/public/`.
- الـ WebView لا يفتح أي موقع خارجي. يفتح:
  `https://appassets.androidplatform.net/index.html`
  ويُقدَّم هذا العنوان من داخل الـ APK عبر `VireonAssetHandler`.
- جسر JavaScript واحد اسمه `VireonNative` (Kotlin) يreplace كل ما كان يفعله
  Capacitor: الملفات، الحفظ في المعرض، المشاركة، المتصفح، الاهتزاز، الروابط
  العميقة.

## ملفات مهمة

| الملف | الوظيفة |
| --- | --- |
| `src/lib/native/index.ts` | بديل Capacitor على جهة JavaScript (Filesystem/Share/Browser/App/Haptics + `registerPlugin`). |
| `android/.../VireonBridge.kt` | الجسر الكامل: حفظ متدرّج، MediaStore، مشاركة، اختيار ملفات، بيانات وصفية، Thumbnail، دمج/قص بدون إعادة ترميز. |
| `android/.../VireonAssetHandler.kt` | تقديم ملفات الواجهة والنماذج والـ WASM من داخل الـ APK. |
| `android/.../MainActivity.kt` | تحميل الواجهة المحلية + اختيار الملفات + الأذونات + الروابط العميقة. |
| `src/services/NativeService.ts` | يكتب التصدير على شكل أجزاء 2MB مباشرة إلى المعرض. |
| `scripts/sync-android-assets.cjs` | نسخ `dist/` إلى أصول أندرويد. |
| `scripts/verify-apk-assets.cjs` | التحقق أن الـ APK يحتوي نفس الملفات الموجودة في `dist/` بايت ببايت. |

## بروتوكول الجسر

```
JS  -> Kotlin : window.VireonNative.postMessage({id, plugin, method, args})
Kotlin -> JS  : window.__vireonBridge.resolve(id, ok, payload)
Kotlin -> JS  : window.__vireonBridge.event("appUrlOpen", {url})
```

الحفظ المتدرّج:

```
beginSaveFile  -> { sessionId, uri }
writeChunk ... -> تُرسل 2MB في كل رسالة (Base64 للجزء فقط)
finishSaveFile -> { success, uri, size, verified }
cancelSaveFile -> يحذف الملف الناقص
```

لا يتم أبداً تحويل فيديو كامل إلى Base64 واحد.

## ما هو حقيقي (Native) وما هو Fallback

| الميزة | التنفيذ |
| --- | --- |
| حفظ الفيديو/الصورة/الصوت في المعرض | حقيقي عبر MediaStore + تحقق من الحجم وفتح الملف |
| المشاركة | حقيقي عبر `ACTION_SEND` + FileProvider |
| اختيار الصور/الفيديو/الصوت | حقيقي عبر نظام اختيار الملفات (SAF) |
| بيانات الفيديو + Thumbnail | حقيقي عبر MediaMetadataRetriever |
| القص/الدمج السريع (Native Fast Path) | حقيقي عبر MediaExtractor + MediaMuxer بدون إعادة ترميز |
| حفظ التصدير المعقّد (نصوص/فلاتر/طبقات) | محرك الويب (WebCodecs / FFmpeg.wasm / MediaRecorder) ثم الحفظ المتدرّج |
| إزالة الخلفية / Whisper / الذكاء الاصطناعي | محرك الويب (ONNX/WASM) — نفس المحرك المستخدم سابقاً |
| Waveform / Proxy | محرك الويب عبر رابط https محلي يقدّمه التطبيق |

> ملاحظة صريحة: لم نضف مكتبات ML Kit أو whisper.cpp أصلية جديدة لأنها غير مثبتة
> أصلاً في المشروع، وأي كود أصلي بدون اختبار على جهاز حقيقي سيكون ادّعاءً.
> ميزات الذكاء الاصطناعي بقيت تعمل عبر محرك الويب الموجود داخل الـ APK.

## أوامر البناء

```bash
npm run build          # بناء الواجهة إلى dist/
npm run sync:android   # نسخ dist/ إلى أصول أندرويد
npm run build:android  # build + sync + gradle assembleDebug
npm run verify:assets  # التحقق من محتوى APK بعد البناء
```

انظر `APPCIRCLE.md` لبناء APK على Appcircle.
