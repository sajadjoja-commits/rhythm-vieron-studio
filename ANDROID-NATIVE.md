# حزمة الجوال — Capacitor (Android + iOS)

هذا الملف يشرح كيف يُغلَّف تطبيق الويب داخل تطبيق جوال، بعد إزالة الواجهة
الأصلية القديمة بالكامل (`android/` القديم و`vireon-android-wrapper/`).

## الفكرة باختصار

- **الواجهة واحدة فقط: تطبيق الويب.** `dist/` هو المصدر الوحيد لكل شاشة، نمط،
  رسم متحرك وسلوك. لا توجد واجهة أصلية ثانية تُعاد كتابتها أو تختلف عنه.
- **Capacitor هو الغلاف فقط.** يوفّر WebView حديثًا، أصلًا محليًا آمنًا،
  وأذونات النظام. لا يضيف شاشات ولا أشرطة تنقّل ولا تصميمًا خاصًا به.
- الواجهة تُقدَّم من `https://localhost` (نطاق Capacitor المحلي)، وليس من
  `file://`. هذا مهم: `file://` يعطّل Web Workers و WASM و IndexedDB
  وservice worker، أي يعطّل المحرر نفسه.
- الجسر الأصلي نفسه لم يتغيّر من جهة الويب: `window.VireonNative`
  (`postMessage` / `getInfo` / `webPathFor`) مع ردود
  `window.__vireonBridge.resolve(...)` والأحداث `window.__vireonBridge.event(...)`.

## البنية

| المسار | الوظيفة |
| --- | --- |
| `capacitor.config.ts` | معرّف التطبيق، `webDir: "dist"`، ومخطط `https` للأصل المحلي. |
| `android/` | مشروع Android متولّد من Capacitor. لا واجهة أصلية بداخله. |
| `ios/` | مشروع Xcode متولّد من Capacitor. نفس الحزمة، جاهز للبناء على macOS. |
| `android/.../MainActivity.kt` | `BridgeActivity` + منتقي الملفات + الأذونات + الروابط العميقة + زر الرجوع + التنزيلات. |
| `android/.../VireonBridgePlugin.kt` | يزرع كائن `VireonNative` في WebView قبل أول تحميل للصفحة. |
| `android/.../VireonBridge.kt` | الجسر الكامل: حفظ متدرّج، MediaStore، مشاركة، بيانات وصفية، Thumbnail، دمج/قص بدون إعادة ترميز. |
| `android/.../BridgeProtocol.kt` | القدرات، سجل العمليات، أشرطة النظام، حالة الشبكة. |
| `src/lib/native/index.ts` | طبقة JavaScript التي تتحدّث مع الجسر وتتراجع إلى سلوك المتصفح عند غيابه. |
| `src/services/NativeService.ts` | يكتب التصدير على شكل أجزاء 2MB مباشرة إلى المعرض. |
| `scripts/build-mobile.cjs` | خط البناء الكامل: build + ختم البصمة + `cap sync` + Gradle + التحقق من الـ APK. |
| `scripts/verify-web-assets.cjs` | بوابة تمنع شحن APK يحتوي حزمة ويب قديمة. |

## بروتوكول الجسر (لم يتغيّر)

```
JS  -> Kotlin : window.VireonNative.postMessage({id, plugin, method, args})
Kotlin -> JS  : window.__vireonBridge.resolve(id, ok, payload)
Kotlin -> JS  : window.__vireonBridge.event("appUrlOpen", {url})
JS  -> Kotlin : window.VireonNative.webPathFor("/data/.../clip.mp4")
```

الحفظ المتدرّج:

```
beginSaveFile  -> { sessionId, uri }
writeChunk ... -> 2MB في كل رسالة (Base64 للجزء فقط)
finishSaveFile -> { success, uri, size, verified }
cancelSaveFile -> يحذف الملف الناقص
```

لا يتم أبداً تحويل فيديو كامل إلى Base64 واحد.

## ما هو حقيقي (Native) وما هو محرك ويب

| الميزة | التنفيذ |
| --- | --- |
| حفظ الفيديو/الصورة/الصوت في المعرض | حقيقي عبر MediaStore + تحقق من الحجم وفتح الملف |
| المشاركة | حقيقي عبر `ACTION_SEND` + FileProvider |
| اختيار الصور/الفيديو/الصوت | حقيقي عبر نظام اختيار الملفات (SAF) |
| بيانات الفيديو + Thumbnail | حقيقي عبر MediaMetadataRetriever |
| القص/الدمج السريع (Native Fast Path) | حقيقي عبر MediaExtractor + MediaMuxer بدون إعادة ترميز |
| حفظ التصدير المعقّد (نصوص/فلاتر/طبقات) | محرك الويب (WebCodecs / FFmpeg.wasm / MediaRecorder) ثم الحفظ المتدرّج |
| إزالة الخلفية / Whisper / الذكاء الاصطناعي | محرك الويب (ONNX/WASM) — نفس المحرك، داخل الـ APK |
| Waveform / Proxy | محرك الويب عبر أصل محلي آمن |

## حالة iOS — بصراحة

- مشروع iOS متولّد ومتزامن مع نفس حزمة الويب، ويعرض نفس الواجهة تمامًا.
- الجسر الأصلي `VireonNative` مكتوب بـ Kotlin لأندرويد فقط حتى الآن. على iOS
  تعمل الواجهة والمحرر، لكن الحفظ في المعرض/المشاركة/منتقي الملفات الأصلي
  تستخدم بدائل المتصفح في `src/lib/native/index.ts` حتى يُكتب جسر Swift مكافئ
  ويُختبر على جهاز حقيقي.
- لا يمكن بناء أو اختبار تطبيق iOS على Windows؛ يلزم macOS + Xcode + جهاز.

## أوامر البناء

```bash
npm run build              # بناء الواجهة إلى dist/
npm run mobile:sync        # build + cap sync إلى android/ و ios/
npm run mobile:android     # فتح مشروع أندرويد في Android Studio
npm run mobile:ios         # فتح مشروع Xcode (macOS فقط)
npm run mobile:build:android  # build + stamp + sync + gradle + فحص الـ APK
npm run mobile:verify      # التأكد أن الحاويات تطابق dist بايت ببايت
```

الـ APK الناتج: `android/app/build/outputs/apk/debug/app-debug.apk`.

انظر `APPCIRCLE.md` لبناء APK على Appcircle.
