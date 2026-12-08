# جرد أدوات الذكاء الاصطناعي في VIERON

آخر تحديث: 2026-12-08 — الفرع `vieron/hybrid-android`، الإصدار 1.1.2 (build 12).

هذا الجرد مبني على قراءة الكود والأصول الفعلية، لا على أسماء الأزرار فقط.
كل بند يقول بوضوح: أين يعمل، وأي محرك يستخدم، وهل النموذج/الوقت مضمّن داخل
الـ APK أو يحتاج تنزيلًا، وما القيود الحقيقية.

---

## 1) ملخص تنفيذي

- **كل أدوات الذكاء الاصطناعي الأساسية تعمل محليًا داخل الـ APK** دون سحابة:
  إزالة الخلفية، الوجه، الفيديو، الصوت، والتفريغ النصي (Whisper).
- **إزالة خلفية الصور وكشف الوجوه أصبحتا محركًا أصليًا (Native)**: امتداد Kotlin
  `VireonAI` → `NativeVisionEngine` يشغّل **Google MediaPipe Tasks for Android
  0.10.26.1** بـJNI داخل عملية التطبيق، بنفس نماذج `.tflite` المضمّنة، بلا WASM
  وبلا CDN وبلا تنزيل. المحرك الأصلي متاح على ARM فقط؛ أجهزة x86/x86_64 تُبلِّغ
  `mediapipe:false` وترتد تلقائيًا إلى مسار الويب الحقيقي (WASM) بدل الادّعاء.
- **النماذج والـ WASM المطلوبة أصبحت كلها مضمّنة** في `public/` ومتتبَّعة في Git
  (كانت `*.wasm` مستثناة سابقًا، وكانت إزالة الخلفية للصور تعتمد على CDN).
- **إزالة خلفية الصور** كانت تستخدم نموذج الأشخاص فقط؛ أضفت ارتدادًا تلقائيًا
  إلى DeepLabV3 للأجسام/المنتجات/الحيوانات، مع بقاء النموذجين داخل التطبيق.
- **FFmpeg WASM** كان `ffmpeg-core.js` فقط بدون `ffmpeg-core.wasm`، أي أن مسار
  التصدير الاحتياطي (Tier 2) كان سيفشل. أُضيف الـwasm المطابق.
- **توليد الصور المحلي (SD-Turbo)** يبقى استثناءً صريحًا: يحتاج WebGPU
  (`shader-f16`) وتنزيل نموذج كبير مرة واحدة بموافقة المستخدم؛ لا يمكن شحنه
  داخل APK بحجم معقول.
- **RMBG-2.0** موجود كمحرك تنزيل اختياري لكنه غير موصول بأزرار المحرر؛ الأداة
  الفعلية تستخدم MediaPipe. مذكور أدناه كنقص معروف لا كإنجاز.

---

## 2) محرر الفيديو — الأدوات وحالتها

| الأداة | المحرك الحقيقي | النموذج/الأصل | داخل APK؟ | الحالة |
| --- | --- | --- | --- | --- |
| تحسين وضوح الفيديو HDR | `VideoProcessingEngine` + `frameProcessing.worker` (CLAHE + bilateral) | لا نموذج عصبي | نعم (كود) | يعمل محليًا |
| عزل خلفية الفيديو (Smart Cutout) | `VideoSegmentationEngine` (MediaPipe ImageSegmenter + تثبيت زمني) | `selfie_segmenter.tflite` + `vision_wasm_internal.wasm` | نعم | يعمل محليًا |
| تنقية تشويش الفيديو | `VideoProcessingEngine` (bilateral + temporal) | لا نموذج | نعم | يعمل محليًا |
| موازنة ألوان/تباين تلقائي | `VideoProcessingEngine` (auto color + CLAHE) | لا نموذج | نعم | يعمل محليًا |
| تصدير الفيديو (Tier 1) | WebCodecs | — | نعم | يعمل حيث يدعم WebView WebCodecs |
| تصدير الفيديو (Tier 2) | FFmpeg.wasm | `ffmpeg-core.js` + `ffmpeg-core.wasm` | **نعم بعد الإصلاح** | يعمل محليًا |
| تصدير الفيديو (Tier 3) | MediaRecorder | — | نعم | احتياطي زمني حقيقي |
| حفظ الفيديو في المعرض | Kotlin `MediaStore` + كتابة 2MB/جزء | — | نعم (أصلي) | يعمل بلا Base64 كامل |
| حركة/مونتاج ذكي/إيقاع | `motionDirector` + `videoAnalysis.worker` + `beatDetector` | تحليل بكسل/صوت، لا نموذج عصبي | نعم | يعمل محليًا |

ملاحظات:
- كل مسارات الفيديو تُرجع خطأً صريحًا عند فشل التحليل؛ لا تنتج طبقات أو نتائج
  وهمية.
- عزل خلفية الفيديو ثقيل على الأجهزة الضعيفة؛ يقلل الدقة تلقائيًا حسب الذاكرة،
  وهذا سلوك مقصود لا نقص.

---

## 3) محرر الصور — الأدوات وحالتها

| الأداة | المحرك | النموذج/الأصل | داخل APK؟ | الحالة |
| --- | --- | --- | --- | --- |
| إزالة الخلفية | **أصلي**: MediaPipe Tasks ImageSegmenter (JNI) → selfie ثم DeepLabV3 تلقائيًا + تحسين حواف | `selfie_segmenter.tflite` + `deeplab_v3.tflite` (مضمّنة) | نعم | يعمل محليًا على ARM؛ x86 يرتد إلى WASM |
| تحسين الوجه/البورتريه | **أصلي**: MediaPipe BlazeFace (JNI) للكشف + استعادة تفاصيل كلاسيكية في الويب | `blaze_face_short_range.tflite` + wasm | نعم | يعمل محليًا |
| حذف عنصر/علامة مائية | Inpainting توافقي محلي (DSP) | لا نموذج | نعم | يعمل محليًا |
| تنقية التحبيب | Bilateral denoise محلي | لا نموذج | نعم | يعمل محليًا |
| تكبير 2x/4x | Sub-pixel + Laplacian (كلاسيكي) | لا نموذج | نعم | يعمل محليًا |
| السلسلة الشاملة | denoise + face + HDR | — | نعم | يعمل محليًا |
| قص/تدوير/إطارات/رسم | محرر الصور Canvas | — | نعم | يعمل محليًا |
| حفظ الصورة | Kotlin `MediaStore` | — | نعم (أصلي) | يعمل |

ملاحظات:
- `ImageInferenceEngine` كان يطلب MediaPipe WASM من `cdn.jsdelivr.net` دائمًا.
  الآن يفضّل `/wasm/mediapipe` المحلي، ولا يستخدم CDN إلا في معاينة ويب بلا
  أصول محلية.
- نموذج DeepLabV3 كان موجودًا كتعريف فقط؛ نُزّل وضُمّن، وأصبح يُستخدم تلقائيًا
  عندما يفشل نموذج الأشخاص في إيجاد موضوع (تغطية < 0.5%).

---

## 4) استوديو الذكاء الاصطناعي (صور/صوت/نص)

| الأداة | المحرك | الأصل | داخل APK؟ | الحالة |
| --- | --- | --- | --- | --- |
| توليد صور محلي (SD-Turbo) | `web-txt2img` + WebGPU في Web Worker | يُنزَّل مرة واحدة بموافقة | لا (تنزيل واعٍ) | يحتاج WebGPU + مساحة ~2.6GB |
| ترجمة الوصف العربي→الإنجليزي | Transformers.js `opus-mt-ar-en` | يُنزَّل عند أول استخدام | لا | يحتاج إنترنت أول مرة |
| إزالة ضوضاء الصوت | STFT Wiener spectral subtraction (DSP) | لا نموذج | نعم | يعمل محليًا |
| عزل الصوت/الموسيقى | Center-channel + formant DSP | لا نموذج | نعم | يعمل محليًا |
| تفريغ نصي/ترجمة تلقائية | Transformers.js Whisper ONNX | `whisper-tiny` + `whisper-base` + wasm | **نعم** | يعمل محليًا دون إنترنت |
| كشف الوجوه/الأيدي للتحليل | **أصلي** للوجه (MediaPipe FaceDetector JNI) + ويب للأيدي | `blaze_face_short_range.tflite` + `hand_landmarker.task` + selfie | نعم | الوجه أصلي على ARM، اليد WASM |
| RMBG-2.0 (اختياري) | ONNX 365MB | يُنزَّل من HuggingFace | لا | محرك موجود لكنه غير موصول بأزرار المحرر |

قيود صريحة:
- توليد الصور المحلي **لا يعمل على كل جهاز**: يحتاج WebGPU مع `shader-f16`.
  عند غيابه يظهر خطأ واضح ولا يُرسل أي طلب سحابي.
- الترجمة العربية للوصف تتم عبر نموذج Transformers يُنزَّل أول مرة؛ بعدها
  يُخزَّن محليًا. إن كان الجهاز بلا إنترنت أول مرة، سيفشل التوليد برسالة واضحة.

---

## 5) الأصول المضمّنة فعليًا (تم التحقق من وجودها)

| الأصل | الحجم التقريبي |
| --- | --- |
| `public/models/mediapipe/*` (وجه، يد، selfie، deeplab) | 14.4 MB |
| MediaPipe Tasks for Android 0.10.26.1 — `libmediapipe_tasks_vision_jni.so` (arm64-v8a + armeabi-v7a) | ~22 MB |
| `public/models/whisper-tiny` + `whisper-base` (ONNX) | 85.5 MB |
| `public/wasm/*` (MediaPipe + ONNX Runtime 1.27 + Transformers) | 190.7 MB |
| `public/ffmpeg/ffmpeg-core.{js,wasm}` | 30.8 MB |

حُذفت `public/wasm/ort/` (36.6MB) لأنها نسخة ONNX Runtime قديمة لا يشير إليها
أي كود؛ المسارات الفعلية هي `ort-1.27` و`transformers`.

---

## 6) المحرك الأصلي الجديد (Native MediaPipe)

| البند | التفصيل |
| --- | --- |
| الملف | `android/app/src/main/java/com/vireon/ai/NativeVision.kt` |
| المكتبة | `com.google.mediapipe:tasks-vision:0.10.26.1` (JNI حقيقي، لا Play Services) |
| الأوضاع | `ImageSegmenter` (selfie + DeepLabV3) و`FaceDetector` (BlazeFace) بوضع `IMAGE` |
| المسار | `MessagePort` → `VireonAI` → `NativeVisionEngine` على خيط خلفي، مع `OperationRegistry` للإلغاء |
| الإدخال | `file://` / `content://` / مسار مباشر، فك ترميز مُصغَّر بحد أقصى 2048px مع تصحيح EXIF |
| المخرجات | PNG شفاف حقيقي بـ`DST_IN` (قناة alpha فعلية) داخل `cache/vireon-ai` |
| الأصول | نفس ملفات `.tflite` داخل `assets/public/models/mediapipe` — لا تنزيل |
| ABIs | `arm64-v8a` + `armeabi-v7a` فقط (هذه هي التي يشحنها AAR) |
| x86/x86_64 | `getAICapabilities()` ترجع `mediapipe:false`؛ `AIService` يرتد إلى الويب بصراحة |
| STT / ONNX | غير أصليين، ويُبلَّغ عنهما `false`؛ Whisper يبقى WASM/ONNX في الـWebView |

### ما أُصلح في هذه الجولة

1. **تحويل إزالة خلفية الصور وكشف الوجوه إلى Native MediaPipe Tasks** بدل WASM،
   بنفس النماذج المضمّنة (`NativeVision.kt`, `VireonBridge.kt`, `build.gradle`).
2. **إزالة كل ادّعاء كاذب في مزوّد Native**: لا `mlkit` ولا `whisper.cpp` ولا
   قدرات مُلفَّقة؛ كل حقل يُقرأ من المحرك أو يُبلَّغ `false`
   (`AndroidNativeAIProvider.ts`).
3. **توجيه لكل قدرة على حدة** في `AIService.ts`: الرؤية الأصلية للموبايل،
   والتفريغ النصي يبقى ويب لأن `VireonSTT` غير موجود.
4. **MediaPipe للصور أصبح محليًا أولًا** بدل CDN إجباري
   (`src/ai/image/ImageInferenceEngine.ts`).
5. **DeepLabV3 مضاف ومستخدم كارتداد** لإزالة خلفية غير الأشخاص
   (`ImageInferenceEngine.ts` + `public/models/mediapipe/deeplab_v3.tflite`).
6. **Face Landmarker مضاف** إلى الأصول المضمّنة.
7. **`ffmpeg-core.wasm` مضاف** (كان مفقودًا، ومسار FFmpeg سيفشل بدونه).
8. **`*.wasm` لم يعد مستثنى من Git** بالنسبة لمسارات الذكاء الاصطناعي
   (`public/wasm/**/*.wasm` و`public/ffmpeg/*.wasm`)، حتى لا يبني مستنسخ جديد
   APK ناقص المحركات.
9. **اختبارات حرس**: `src/test/nativeVision.test.ts` (وجود الأصول، الاعتماد،
   توزيع الإضافة، صدق الأعلام، alpha الحقيقي) و`src/test/localVision.test.ts`.
10. **حذف `src/services/AIImageProcessorNative.ts`** لأنه ملف ميت بلا أي مرجع
    ويوهم بوجود معالج ML Kit أصلي غير مسجّل في الجسر.

---

## 7) نقص معروف لم أُصلحه بعد (بصراحة)

| النقص | الأثر | ما يحتاجه |
| --- | --- | --- |
| `VireonSTT` غير موجود في Kotlin | التفريغ النصي يعمل بمحرك الويب (ONNX/Whisper) لا أصليًا | كتابة إضافة STT أصلية + اختبار جهاز |
| عزل خلفية **الفيديو** يبقى WASM | ليس أصليًا رغم أن الصور أصبحت أصلية | نقل `VideoSegmentationEngine` إلى MediaPipe Tasks stream mode |
| RMBG-2.0 غير موصول بالمحرر | زر إزالة الخلفية يستخدم MediaPipe دائمًا | ربط `RMBG2ModelEngine` بأزرار المحرر + توحيد مخزن النماذج |
| SD-Turbo يحتاج تنزيلًا | لا توليد صور بلا إنترنت أول مرة | شحن النموذج (غير عملي) أو قبول التنزيل الواعي |
| iOS بلا جسر Swift | الحفظ/المشاركة/المنتقي بدائل متصفح | كتابة `VireonNative` بـ Swift على macOS |
| Bundle OTA (تبديل حزمة الويب صامتًا) مطفأ | لا يمكن تحديث JS دون إصدار APK جديد | محمّل WebView مخصّص + اختبار جهاز — انظر `OTA-AR.md` |
| لا اختبار جهاز فعلي | المحرك الأصلي مُتحقَّق منه بالترجمة والاختبارات البنيوية فقط | تشغيل APK على ARM وتجربة القص/الوجه |

أما **تحديث التطبيق** فقد نُفِّذ فعليًا (APK موقّع، مجاني، بلا خدمة خارجية)
عبر `VireonUpdate` → `ApkUpdateManager.kt`، والتفاصيل في `OTA-AR.md`.

---

## 8) OTA — ما نُفِّذ وما لم يُنفَّذ

**نُفِّذ: محدّث APK موقّع مجاني بالكامل.**

- محرك Kotlin: `android/app/src/main/java/com/vireon/ai/ApkUpdateManager.kt`.
- خدمة الويب: `src/services/ota/ApkUpdateService.ts`.
- الواجهة: الإعدادات → «تحديث التطبيق» بحالات حقيقية (فحص/تنزيل بنسبة/تثبيت).
- الاستضافة: ملف JSON + الـAPK على GitHub Releases العامة — بلا اشتراك.
- التحقق قبل التثبيت: HTTPS + SHA-256 متزامن مع التنزيل + مطابقة معرّف
  الحزمة + مطابقة بصمة التوقيع، ثم مثبّت أندرويد النظامي.
- سكربت النشر: `npm run update:manifest`.

**لم يُنفَّذ: Bundle OTA (تبديل حزمة الويب صامتًا).**
يبقى `bundleOta: false` و`WebUpdateService`/عقد `VireonOTA` جاهزَين لكن غير
مفعّلين، لأن تفعيله يحتاج محمّل WebView يبدّل مجلد الحزمة عند الإقلاع، ولا
يمكن التحقق منه هنا بلا جهاز. شحنه غير مُختبَر قد يمنع التطبيق من الفتح.

---

## 9) التحقق

```
npm run typecheck              → نجح
npm test                       → 403/403 نجح (56 ملف)
Kotlin :app:compileDebugKotlin → نجح بعد إصلاح تعليق غير مغلق في NativeVision.kt
MediaPipe/Whisper/FFmpeg assets → موجودة ومُختبرة
APK                            → يُبنى ويُوقّع ويجتاز بوابة تطابق dist
```

هذا الجرد لا يدّعي اختبارًا على جهاز فعلي؛ التحقق البنيوي والاختبارات فقط.
