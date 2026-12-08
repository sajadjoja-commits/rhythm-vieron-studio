# جرد كامل لتطبيق VIERON (Android APK)

آخر تحديث: 2026-12-08 — الفرع `vieron/hybrid-android`، الإصدار 1.1.2 (build 12).

هذا الملف جرد **للتطبيق كله** لا لأدوات الذكاء الاصطناعي فقط. لكل بند: أين
يعيش في الكود، وأي محرك يشغّله، وهل يعمل داخل الـAPK، وما القيد الحقيقي.
جرد أدوات الذكاء الاصطناعي بتفصيل أعمق في `AI-INVENTORY-AR.md`، ومسار
التحديث في `OTA-AR.md`.

---

## 1. البنية العامة

| الطبقة | الملفات | الدور |
| --- | --- | --- |
| الواجهة | `src/components/` (130 ملف tsx) | كل الشاشات والمحررات — مصدر واحد للويب والـAPK |
| المحركات | `src/core/` (26 ملف) | timeline، export، media، performance، platform، projects، video |
| الطبقة الذكية | `src/ai/` (118 ملف) | صور/فيديو/صوت/ترجمة/كشف رؤية + workers |
| المكتبات | `src/lib/` (71 ملف) | مونتاج ذكي، إيقاع، حركة، ترجمة نصية، حفظ سحابي، DSP |
| الخدمات | `src/services/` (71 ملف) | ai، caption، jobs، media، ota، platform، recovery |
| الغلاف الأصلي | `android/app/src/main/java/com/vireon/ai/` | 8 ملفات Kotlin: الجسر، البروتوكول، المشروع، محرك الرؤية الأصلي، محدّث APK |
| الحزمة | `dist/` → `android/app/src/main/assets/public` | تُنسخ حرفيًا ويُتحقق منها ببصمة |

القاعدة: **Capacitor غلاف فقط**. الواجهة تُقدَّم من `https://localhost` حتى تعمل
Web Workers و WASM و IndexedDB.

---

## 2. الشاشات

| الشاشة | الملف | الحالة |
| --- | --- | --- |
| الرئيسية | `HomeScreen.tsx` | تعمل |
| المشاريع | `ProjectsScreen.tsx` | تعمل + فهرس أصلي للمشغّل |
| محرر الفيديو | `EditorScreen.tsx` + 35 لوحة | تعمل |
| محرر الصور | `PhotoEditorScreen.tsx` + 4 مكوّنات | تعمل |
| استوديو AI | `AIStudioScreen.tsx` | يعمل (توليد الصور له شرط WebGPU) |
| القوالب | `TemplatesScreen.tsx`, `TemplateUseScreen.tsx`, `SmartTemplateQuickEditor.tsx` | تعمل |
| الموسيقى | `MusicScreen.tsx` | تعمل (مكتبة محلية) |
| المؤثرات | `EffectsScreen.tsx` | تعمل |
| الكاميرا | `CameraScreen.tsx` | تعمل |
| الإعدادات | `SettingsScreen.tsx` | تعمل + محدّث APK حقيقي |
| الدخول | `AuthScreen.tsx`, `ResetPassword.tsx` | يعمل (Supabase) |
| الدفع | `PaymentPaywall.tsx` | يعمل، اختياري |

---

## 3. محرر الفيديو

**اللوحات (35):** AITools، Audio، Caption، Crop، Export، Filter، Mask، Motion،
Music، Overlay، Ratio، Speed، Timeline، Transition، Vfx، SmartCut، والخطوط
الزمنية المرافقة.

**المسارات الحقيقية:**

| الوظيفة | المحرك |
| --- | --- |
| معاينة | `<video>` + طبقات Canvas مشتركة (`motionLayer` / `motionGraphics`) |
| تصدير Tier 1 | WebCodecs (`VideoEncoderEngine`, `webcodecsEncoder`) |
| تصدير Tier 2 | FFmpeg.wasm (`public/ffmpeg/ffmpeg-core.wasm` مضمّن الآن) |
| تصدير Tier 3 | MediaRecorder (تسجيل زمني حقيقي) |
| تصدير أصلي سريع | Kotlin `exportMediaNatively` عبر MediaExtractor/MediaMuxer (بلا إعادة ترميز) |
| حفظ في المعرض | Kotlin MediaStore بكتل 2MB (لا Base64 كامل) |
| تحليل الإطارات | `videoAnalysis.worker` (سطوع/تباين/حدّة/وجه/يد/انتقال) |
| المونتاج على الإيقاع | `beatDetector` + `autoMontage` + `audioAnalysis` |
| حركة تلقائية | `motionDirector` → عامل التحليل نفسه، لا نتائج مُلفَّقة |

قيود مقصودة: الأجهزة الضعيفة تخفض دقة المعالجة تلقائيًا؛ التصدير الأصلي لا
يعيد الترميز (قص ودمج فقط) وهذا مذكور للمستخدم.

**تحسينات التصدير في 1.1.2:**

- FFmpeg (أحادي وثنائي المرور): `-preset veryfast`، `-threads 1`،
  `-movflags +faststart`، `-passlogfile ffmpeg2pass`، و`-f null -` — بلا تعارض
  على ملفات السجل، وبقاء بداية الملف قابلة للتشغيل الفوري.
- التصدير الأصلي السريع: يقفز إلى نقطة المفتاح السابقة (`SEEK_TO_PREVIOUS_SYNC`)
  ويُرجع `actualStartTime` و`duration` الحقيقيين بدل ادّعاء قص نظيف على إطار
  غير قابل للفك.

---

## 4. محرر الصور

| الأداة | الحالة |
| --- | --- |
| AI Tools (خمس أدوات) | تعمل محليًا — التفاصيل في `AI-INVENTORY-AR.md` |
| الحجم والقص | يعمل (نسب جاهزة + أبعاد مخصّصة) |
| الفلاتر (7) | يعمل |
| ضبط الألوان/التدرج | يعمل |
| VFX (vignette/light-leak/grain/neon) | يعمل |
| النصوص (9 خطوط عربية/لاتينية) | يعمل |
| الملصقات و PIP | يعمل |
| الطبقات | يعمل |
| الرسم الحر | `PhotoDrawCanvas.tsx` يعمل |
| الإطارات | `PhotoFramesSelector.tsx` يعمل |
| الحفظ | Kotlin MediaStore + مشاركة أصلية |

---

## 5. الجسر الأصلي — ما يختلف فعلًا في الـAPK

**12 إضافة عبر `window.VireonNative`:**

`VireonNative` · `VireonMedia` · `VireonFilesystem` · `VireonShare` ·
`VireonBrowser` · `VireonHaptics` · `VireonApp` · `VireonSystem` ·
`VireonProjects` · `VireonEditor` · `VireonUpdate` · `VireonAI` (جديد)

عمليات **موجودة في APK وليست في الويب**:

1. منتقي وسائط نظامي (SAF) ونسخ الملف إلى مخزن التطبيق.
2. حفظ صور/فيديو/صوت مباشرة إلى MediaStore بتيار مقسّم.
3. مشاركة ملفات عبر FileProvider.
4. اهتزاز، أشرطة نظام، Edge-to-edge.
5. روابط عميقة `vireon://` (عودة OAuth).
6. فهرس مشاريع أصلي يقرأه مشغّل التطبيق.
7. قراءة بيانات وصفية ومصغّرات عبر MediaMetadataRetriever.
8. تصدير قص/دمج أصلي سريع بلا إعادة ترميز (مع محاذاة نقطة المفتاح).
9. **تحديث APK موقّع** (`VireonUpdate`) — غير ممكن في الويب إطلاقًا.
10. معالج تنزيل للملفات العادية (SRT/JSON) خارج الـWebView.
11. **إزالة خلفية الصور أصليًا** عبر MediaPipe Tasks ImageSegmenter (JNI) مع alpha حقيقي.
12. **كشف الوجوه أصليًا** عبر MediaPipe BlazeFace وإرجاع صناديق/نقاط فعلية.

كل ما هو غير منفّذ يُبلَّغ عنه `false` بصراحة: `nativeEncode:false`،
`mlkit:false`، `whisperCpp:false`، `bundleOta:false`. و`mediapipe` تصبح `true`
فقط على ARM حيث تعمل مكتبة JNI فعليًا، و`false` على x86/x86_64.

---

## 6. العمليات الثقيلة (محركات الويب داخل الغلاف)

| العملية | لماذا تبقى ويب | ملاحظة APK |
| --- | --- | --- |
| عزل خلفية الفيديو | MediaPipe + WASM | النماذج مضغوطة داخل الحزمة |
| تحسين/تنقية الفيديو | worker + Canvas/WASM | لا سحابة |
| تفريغ Whisper | ONNX Runtime + models مضمّنة | `allowRemoteModels=false` |
| إزالة خلفية الصور | **أصلي**: MediaPipe Tasks ImageSegmenter (JNI) + DeepLabV3 | محلي بالكامل على ARM، وWASM على x86 |
| كشف الوجوه | **أصلي**: MediaPipe BlazeFace (JNI) | محلي بالكامل على ARM، وWASM على x86 |
| توليد الصور | WebGPU + SD-Turbo | يحتاج `shader-f16` + تنزيل واعٍ |
| الرسم/الفلاتر/VFX | Canvas 2D | يعمل |

---

## 7. الأصول المضمّنة داخل الـAPK

| الأصل | الحجم |
| --- | --- |
| `models/mediapipe/*` | 14.4 MB |
| مكتبة MediaPipe Tasks الأصلية (arm64-v8a + armeabi-v7a) | ~22 MB |
| `models/whisper-tiny` + `whisper-base` | 85.5 MB |
| `wasm/*` (MediaPipe + ORT 1.27 + Transformers) | 190.7 MB |
| `ffmpeg/ffmpeg-core.{js,wasm}` | 30.8 MB |

حُذفت `public/wasm/ort/` (36.6MB) لأنها نسخة ONNX Runtime قديمة بلا أي مرجع.

---

## 8. النواقص الحقيقية (بلا تجميل)

| النقص | الأثر | يحتاج |
| --- | --- | --- |
| `VireonSTT` غير موجود في Kotlin | التفريغ النصي يعمل بـONNX/Whisper في الويب لا أصليًا | كتابة إضافة STT أصلية + اختبار جهاز |
| عزل خلفية الفيديو يبقى WASM | ليس أصليًا رغم أن صور/وجوه أصبحت أصلية | نقل `VideoSegmentationEngine` إلى MediaPipe stream mode |
| RMBG-2.0 غير موصول بأزرار المحرر | إزالة الخلفية تستخدم MediaPipe دائمًا | ربط المحرك + تنزيل 176–365MB |
| SD-Turbo يحتاج تنزيلًا | لا توليد صور بلا إنترنت أول مرة | شحن النموذج (غير عملي) |
| Bundle OTA مطفأ | لا تحديث JS صامت | محمّل WebView + اختبار جهاز |
| iOS بلا جسر Swift | بدائل متصفح | بناء على macOS |
| لا اختبار على جهاز | كل ما سبق تحقّق بنيوي/اختبارات فقط | جهاز أندرويد ARM حقيقي |

---

## 9. التحقق في هذه النسخة

```
npm run typecheck         → نظيف
npm test                  → 403 اختبارًا (56 ملفًا)
Kotlin compile            → :app:compileDebugKotlin ناجح
بناء APK                 → ناجح، توقيع v2، بوابة تطابق dist
أصول AI                  → موجودة داخل الـAPK ومُختبرة باختبار حرس
```

---

## 10. التحديث

`الإعدادات → تحديث التطبيق` يفحص مانيفست HTTPS، ينزّل الـAPK ببصمة SHA-256
متزامنة، يطابق معرّف الحزمة وبصمة التوقيع، ثم يسلّمه لمثبّت النظام.
مجاني بالكامل عبر GitHub Releases. التفاصيل: `OTA-AR.md`.
