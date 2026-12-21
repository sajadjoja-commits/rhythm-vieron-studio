# تدقيق أدوات VIERON — مصفوفة الحقيقة لكل أداة وخطة الإصلاح

- **التاريخ:** 2026-12-18
- **الإصدار المفحوص:** 1.1.8 (commit `b5a6069`، APK `VIERON-1.1.8.apk` بحجم 196,048,112 بايت)
- **المنهجية:** فحص الشيفرة الفعلية في `src/` و`android/` و`public/`، تشغيل `npx tsc -p tsconfig.app.json --noEmit` (نظيف) و`npx vitest run` (57 ملف اختبار / 423 اختبار ناجح)، فحص بصمات SHA-256 للأصول المرفقة، وتتبّع كل استدعاء شبكي أو واجهة برمجية خارجية.
- **حدّ التدقيق:** لا يوجد جهاز/محاكي أندرويد في بيئة العمل؛ مسارات MediaPipe الأصلية وFFmpeg/MediaMuxer وNative Bridge مُتحقَّق منها بالشيفرة والاختبارات فقط، وتحتاج اختبار جهاز حقيقي (قسم 8).
- **ملاحظة:** هذا التدقيق الأصلي يصف 1.1.8؛ **تم تنفيذ بنود P0 كاملة في 1.1.9** (commit التالي) ومحدَّث في المصفوفات + الملحق (قسم 10).

---

## 1. الملخص التنفيذي

> **تحديث 1.1.9:** المشاكل الحرجة الخمس أدناه أُصلحت كلها، إضافة إلى إصلاحين أبلغ عنهما المستخدم (اختيار الملفات لا يدخل المحرر، وميضة العنصر الرمادي في معاينة أندرويد) وتنظيف السحابة/الـ OTA/الخطوط. التفاصيل في قسم 10.

واجهة التطبيق تعمل فعلياً محلياً بالكامل في أغلب المسارات: المحرر، التصدير، القص الذكي، الكابشن المحلي (Whisper ONNX داخل Web Worker)، الفلاتر/المؤثرات/الانتقالات، القوالب الذكية، والمخرج المحلي (Local Director). كل النماذج الأساسية مرفقة داخل التطبيق (`public/models`, `public/wasm`, `public/ffmpeg`, `public/audio`).

لكن التدقيق كشف **5 مشاكل حرجة (أُصلحت في 1.1.9)**:

1. **سلة المحذوفات في المشاريع تُتلف البيانات**: النقل إلى السلة يستدعي `deleteProject` الذي يحذف المشروع وملفاته الأصلية من IndexedDB نهائياً، و«الاستعادة» مجرد رسالة نجاح وهمية.
2. **نسخ المشروع (Duplicate) يفشل بصمت**: يفتح قاعدة البيانات بإصدار `1` بينما الإصدار الفعلي `2` (`DB_VERSION = 2`)، فيرمي `VersionError` دون معالجة.
3. **نموذج الدفع Premium لا يفتح الميزات أبداً**: إرسال الإثبات يُحفظ في `localStorage` فقط ولا يستدعي `setPremium(true)`، ولا توجد واجهة مراجعة؛ بعد 5 عمليات مجانية يومياً يعلق المستخدم في جدار الدفع.
4. **`whisper-base` المرفق مطابق بايت-لبايت لـ `whisper-tiny`** (نفس بصمات SHA-256 لكل الملفات) — مكرر بحجم ~42MB داخل الـ APK ويُعرض كأنه نموذج مختلف.
5. **سلوكيات وهمية/مبدّلة في مسارات فشل**: موجة صوت عشوائية بدل خطأ، `data:image/png;base64,mock`، «تحميل متحقَّق وهمي»، تحقّق توقيع يفحص طول النص فقط، وإحصاءات تقطيع افتراضية ثابتة.

كما تبقى **بقايا سحابية** في المستودع (مزوّدا Groq/Gemini مسجلان في `AIManager`، دوال Supabase Edge، Drizzle/Postgres، `@lovable.dev/cloud-auth-js`، خدمة OTA ميتة تشير إلى روابط Lovable غير موجودة)، وصور مصغّرة كثيرة من Unsplash تنكسر دون إنترنت.

### عدّ الحالات (58 صفاً في المصفوفات) — بعد إصلاحات 1.1.9

| الحالة | قبل (1.1.8) | بعد (1.1.9) |
|---|---:|---:|
| REAL — حقيقي ويعمل محلياً | 36 | 40 |
| PARTIAL — يعمل مع قصور/ادعاء يحتاج تصحيحاً | 12 | 9 |
| STUB / DEAD — وهمي أو غير موصول أو ميت | 5 | 1 |
| MISSING — مُعلن/مطلوب وغير موجود | 5 | 5 |
| REMOVED — أُزيل أو أُصلح (بقايا سحابية/OTA) | 0 | 3 |

> المتبقي STUB: `EffectsScreen.tsx` (شيفرة ميتة غير موصولة). المتبقي MISSING: B12 (Whisper.cpp أصلي)، B13 (RMBG-2.0)، B14 (DeepFilterNet)، B18 (ترجمة محلية)، D3 (نسخة `.vieron`).

---

## 2. مصفوفة الشاشات والمسارات الرئيسية

| # | الشاشة / المسار | ما تدّعيه الواجهة | الحالة | المحرك الفعلي محلياً | الفجوات والأخطاء (ملف:سطر) |
|---|---|---|---|---|---|
| A1 | `HomeScreen.tsx` | مركز انطلاق، مشاريع حديثة، قوالب ذكية، أدوات AI | PARTIAL | تنقّل محلي + قراءة مشاريع IndexedDB | صور `HeroCarousel` كلها Unsplash خارجية (Offline = مكسورة)، ونص تسويقي «neural color grading» (`HomeScreen.tsx:260`) غير صحيح — الفلاتر CSS/Canvas |
| A2 | `CameraScreen.tsx` | كاميرا صور/فيديو، فلاتر حية، وضع بورتريه، مؤقت، فلاش، سرعة | PARTIAL | `getUserMedia` + التقاط صورة عبر Canvas (مرآة + فلتر CSS + Vignette بورتريه) + `MediaRecorder` للفيديو | تسجيل الفيديو يستخدم `streamRef` الخام فلا تُطبَّق الفلاتر/البورتريه على الفيديو؛ خيار السرعة `speed` حالة عرض فقط (`CameraScreen.tsx:51,665-673` بلا أي استخدام فعلي) |
| A3 | `PhotoEditorScreen.tsx` | قص/تدوير/قلب، فلاتر، تعديل، VFX، نص/ملصقات، طبقات، AI، تصدير PNG/JPG/WEBP | REAL | Canvas + CSS filters + طبقات + سجل تراجع/إعادة + `PhotoExportDialog`؛ تبويب AI يحمّل `ImageAIHub` محلياً | أدوات AI الصورية داخله بعضها DSP كلاسيكي (انظر B4/B5) |
| A4 | `EditorScreen.tsx` | محرر فيديو كامل بـ 14 تبويباً | REAL | `MediaContext` + Canvas مشترك للمعاينة والتصدير + Workers محلية | ازدحام شريط الأدوات على الجوال (قسم 6) |
| A5 | `AIStudioScreen.tsx` | 6 أدوات «Local» | REAL | MediaPipe Selfie+DeepLab (صور)، DSP للفيديو/الصوت عبر `VideoJobManager`، تكبير كلاسيكي | أسماء «AI Video Enhance» لمعالجة DSP/كلاسيكية؛ المرفقات توضّح ذلك داخل البطاقات |
| A6 | `TemplatesScreen.tsx` | 9 قوالب ذكية + قوالب منشورة محلياً + تصدير/استيراد JSON + ترويج | PARTIAL | `SMART_TEMPLATES` (9)، `runAutoMontage`، تخزين IndexedDB، ترويج محلي | `generateTemplateShareUrl` ينتج `?templateId=` يعمل فقط على نفس متصفح/جهاز الناشر (القائمة في IndexedDB محلية)؛ المشاركة الحقيقية عبر ملف JSON فقط (`templateService.ts:287-311`) |
| A7 | `TemplateUseScreen.tsx` | فتح قالب منشور، استبدال مقاطع، تعديل كابشن، تصدير | REAL | تحميل القالب إلى `MediaContext` + استبدال وسائط + `ExportDialog` | — |
| A8 | `SmartTemplateQuickEditor.tsx` | مونتاج تلقائي سريع: تحليل، قالب، موسيقى، تصدير | REAL | `runAutoMontage` مع Worker تحليل الفيديو وMediaPipe الوجهي + تصدير | يعتمد على تحليل فيديو محلي فقط عند توفر الموديلات المرفقة |
| A9 | `MusicScreen.tsx` | 9 أغاني مرفقة، رفع محلي، مكتبة محفوظة، تصفية/بحث/معاينة | REAL | ملفات MP3 مرفقة (`public/audio/music`) + `localStorage` للمكتبة + أغلفة SVG بديلة | أيقونة `Link` مستوردة بلا وظيفة (لا استيراد روابط — مقبول لأن التطبيق أوفلاين) |
| A10 | `ProjectsScreen.tsx` | إدارة المشاريع، سلة محذوفات 7 أيام، نسخ، مشاركة، إعادة تسمية | REAL | `projectTrash.ts` + `idbStore.ts` v3 (`STORE_TRASH`): نقل للسلة يحفظ Blob ويحذف سجل المشروع فقط، استعادة فعلية، حذف نهائي يزيل الملفات، تنقية أقدم من 7 أيام، نسخ يستعمل `idbStore` مع استنساخ Blobs وإعادة تعيين المقاطع | أُصلح في 1.1.9 + اختبارات `(ز)(ح)(ط)` |
| A11 | `SettingsScreen.tsx` | لغة/ثيم، بروفايل محلي، تخزين، تنظيف كاش، رابط الويب، تحديث APK/الويب | REAL | `ApkUpdateService` (فحص GitHub + SHA-256 أصلي) وWeb SW update، رابط `WEB_APP_URL` نسخ/مشاركة/فتح | «تنظيف الكاش» يمسح Cache Storage فقط لا IndexedDB؛ تحديث APK يتطلب إنترنت عند الفحص (مقبول) |
| A12 | `EffectsScreen.tsx` | مكتبة معاينات حية للفلاتر والمؤثرات | STUB | معاينات Canvas فقط | غير موصول بأي مسار في `App.tsx`/`Index.tsx` — شيفرة ميتة |
| A13 | `PaymentPaywall.tsx` | دفع يدوي محلي (Qi Card) ثم تفعيل Premium | REAL | بعد إرسال الرقم المرجعي/رمز التفعيل المحلي يُستدعى `setPremium(true)` فوراً؛ `AdGateContext` يحل الطلب المعلّق عند التفعيل أو الرفض عند الإغلاق بلا تفعيل؛ حالة Premium تظهر في الإعدادات | أُصلح في 1.1.9 + `premiumActivation.test.tsx` (5 اختبارات) |

---

## 3. مصفوفة أدوات الذكاء الاصطناعي

| # | الأداة (المسار/المعرّف) | الإعلان | الحالة | المحرك المحلي الفعلي | الفجوات (ملف:سطر) |
|---|---|---|---|---|---|
| B1 | إزالة خلفية الصور (`img-bg-removal` / `remove-background`) | MediaPipe Selfie + DeepLab | REAL | MediaPipe Tasks WASM على الويب + MediaPipe Android أصلي في `NativeVision.kt`؛ فشل النموذج = خطأ صريح/نتيجة محايدة | رجوع إلى CDN إن غاب WASM المحلي (`ImageInferenceEngine.ts:29-34,63-79`, `ONNXModelLoader.ts:61`) |
| B2 | تحسين الصور (`img-enhance` / `enhance`) | تقليل ضوضاء + تباين + تفاصيل | REAL | Bilateral/DSP + كشف BlazeFace | ليس نموذجاً عصبياً للتحسين — موضّح في بطاقة AI Studio |
| B3 | تكبير الدقة (`img-super-res` / `upscale`) | 2x/4x Sub-Pixel | REAL | عينات Sub-pixel + Laplacian كلاسيكي، ملاحظة صريحة «not a neural model» | أُصلح 1.1.9: `encodeOutput` يتطلب Canvas حقيقياً ويُطلق `AIError("AI_INFERENCE_FAILED")` بدل `base64,mock` |
| B4 | تحسين الوجه (`face-enhance`) | Portrait & Face Detail Restore | PARTIAL | كشف BlazeFace (عصبي) + تحسين تفاصيل DSP | الاسم يوحي بنموذج وجه كامل؛ التحسين كلاسيكي |
| B5 | إزالة العناصر/العلامات (`object-remove`) | Object & Watermark Inpaint | PARTIAL | Harmonic diffusion inpainting كلاسيكي | ليس نموذج inpainting عصبي |
| B6 | تحسين الفيديو (`vid-enhance`, `video-autocolor`, `video-denoise`, `composite-enhance`) | Video Clarity / Auto Color / Denoise | REAL | CLAHE + bilateral + تصحيح ألوان عبر Workers / `VideoJobManager` | كلها DSP/كلاسيكية؛ شارة `READY (DSP)` صريحة في `AIToolsPanel` |
| B7 | إزالة خلفية الفيديو (`vid-bg-removal`) | Video Cutout (People) | REAL | MediaPipe Selfie Segmenter عبر Worker + إخراج WebM شفاف أو خلفية صلبة | يعمل للأشخاص فقط (معلن) |
| B8 | تحسين الصوت (`aud-enhance` / `audio-denoise`) | STFT Spectral Denoise | REAL | STFT + Wiener/طيفي في `audioProcessing.worker.ts` | ملاحظة صريحة بأنه DSP وليس نموذجاً عصبياً |
| B9 | فصل الصوت (`separate-vocals`, `vocals-only`, `music-only`) | Vocal & Music Isolation | REAL | قناع القناة الوسطى/Formant الطيفي (DSP) | تقديري وليس فصل مصادر عصبي — معلن في AI Studio (`AIStudioScreen.tsx:1128-1129`) |
| B10 | المدير المحلي (`AgentPanel` + `services/agent/*`) | فهم أوامر عربي/إنجليزي وتنفيذ خطة مونتاج | REAL | محلّل حتمي + مخطط + منفّذ خطوات حقيقية (تحليل/مونتاج/سرعة/انتقال/إزالة صمت/فلاتر/نص/موسيقى/كابشن/تصدير) مع تخطيات صريحة وUndo | ليس LLM؛ صيغ مغلقة نسبياً وليست محادثة حرة |
| B11 | تفريغ الكابشن المحلي (Whisper ONNX في Worker) | 100% أوفلاين | REAL | `@huggingface/transformers` + ONNX مرفق في `public/models/whisper-tiny`، `allowRemoteModels=false` (`whisper-worker.ts:153-168`) + كاش IndexedDB | أُصلح 1.1.9: أُزيل `public/models/whisper-base` المكرر (~42MB) من الـ APK ومن قائمة المرشحات |
| B12 | Whisper.cpp الأصلي (`VireonSTT`) | `NativeWhisperModelManager` + قدرة `native_whisper` | MISSING | — | لا يوجد أي كود Kotlin/Java لـ `VireonSTT` في `android/`؛ `AndroidCaptionProvider` يرجع تلقائياً للويب (`AndroidCaptionProvider.ts:59-80`) |
| B13 | إزالة الخلفية RMBG-2.0 العصبية | «Bria RMBG-2.0» في الفهرس | MISSING | — | يوجد `public/models/rmbg/rmbg-2.0.json` فقط (0MB أوزان) يشير إلى `/models/rmbg/rmbg-2.0.onnx` غير الموجود + روابط HuggingFace؛ الترخيص غير تجاري؛ الحجم المعلن ~977MB/176MB متضارب |
| B14 | DeepFilterNet للضوضاء العصبية | فهرس النماذج | MISSING | — | `catalogue.ts`: sha256 فارغ، تحميل من الشبكة فقط، غير مضمّن |
| B15 | مدير حزم النماذج (`LocalModelPackManager`, `LocalAILabModal`) | تنزيل متدرّج مع تحقق SHA-256 | REAL | تنزيل حقيقي + تحقق SHA-256 + تجزئة/استئناف OPFS | أُصلح 1.1.9: `ensureModelDownloaded` يتطلب منزّلًا حقيقياً يُعيد نجاحاً وإلا خطأ صريح؛ أُزيل `whisper-large-v3-remote` وروابط HF من فهرس `AIService` |
| B16 | مزوّدو AI السحابيون (Groq STT / Gemini ترجمة/تحليل) | قدرات `stt-groq-whisper` و`translation-gemini` | REMOVED | — | أُزيل في 1.1.9: حُذف `GroqProvider.ts` و`GeminiProvider.ts` و`RemoteProvider.ts` وتسجيلاتهما في `AIManager` وقدراتهما في `AICapabilityRegistry` |
| B17 | معايرة تقطيع الفيديو (`VideoSegmentationEngine`) | معايرة تلقائية لأول إطار | REAL | MediaPipe ImageSegmenter حقيقي للأشخاص | أُصلح في 1.1.9: لا إحصاءات افتراضية مفبركة؛ يستخدم سياسة صريحة/مخزّنة أو يعاير من الإطار الحقيقي |
| B18 | ترجمة الكابشن محلياً | أيقونة/قدرة ترجمة | MISSING | — | `translation` task يعتمد Gemini البعيد فقط (`AICapabilityRegistry.ts:118-130`)؛ لا مترجم محلي |

---

## 4. مصفوفة أدوات المحرر

| # | الأداة | الوظيفة المعلنة | الحالة | التنفيذ المحلي | الفجوات (ملف:سطر) |
|---|---|---|---|---|---|
| C1 | `AgentPanel.tsx` | مدير مونتاج محلي | REAL | انظر B10 | — |
| C2 | `AIToolsPanel.tsx` | 13 أداة فيديو/صورة/صوت محلية | REAL | Workers محلية + DSP + MediaPipe | نفس ملاحظات B2/B4/B5/B17 |
| C3 | `FilterPanel.tsx` + `frameRenderHelpers.ts` | فلاتر بمسميات LUT (KODAK/FUJI) + تعديلات Light/Color/Lens + شدة | PARTIAL | CSS/Canvas filter مشترك بين المعاينة والتصدير (`getFilterCSSString` في `frameRenderHelpers.ts:44-133`)، تعديلات حقيقية | «LUT» شارات تسويقية فقط — التنفيذ CSS وليس 3D LUT؛ معاينات الصور من Unsplash (`FilterPanel.tsx:55-157...`) مع بديل SVG عند الفشل فقط |
| C4 | `VfxPanel.tsx` + `vfxEngine.ts` | 63 مؤثراً مرئياً | REAL | كل المعرّفات الـ63 لها معالجة في `vfxEngine` (تحويلات/تراكيب Canvas) وتُطبَّق في التصدير (`ExportDialog.tsx:1065,1141`) | صورة معاينة واحدة من Unsplash (`VfxPanel.tsx:19`) |
| C5 | `TransitionPanel.tsx` + `transitionsData.ts` + `gsapTransitions.ts` | 48 انتقالاً | PARTIAL | انتقالات Canvas/GSAP حقيقية تُرسم في التصدير (`ExportDialog.tsx:1199-1460`) | كل صور `coverImage`/`secondaryImage` (~96 رابطاً) من Unsplash (`transitionsData.ts:109-...`)؛ معاينة الانتقال تعتمد عليها (`TransitionPanel.tsx:32-42`) فتنكسر أوفلاين |
| C6 | `SpeedPanel.tsx` + `core/media/timeline.ts` | سرعة ثابتة + منحنى سرعة (Ramp) | REAL | منحنى سرعة مُطبَّق في المحرك المشترك `core/media/timeline.ts` وفي القص/التصدير (اختبارات `speedCurveTimeline.test.ts`) | — |
| C7 | `CropOverlay.tsx` + `RatioPanel.tsx` | قص/تدوير/قلب/نسب أبعاد | REAL | Canvas + خصائص المقطع | — |
| C8 | `CaptionPanel.tsx` + `captionKeywords.ts` | 39 قالب نصي (يشمل حزم CapCut/كلمات مفتاحية)، تفريغ تلقائي محلي، استيراد SRT، ملصقات، أنماط | REAL | Whisper محلي + 39 قالباً + كلمات مفتاحية عربية/إنجليزية + SRT | يرث قيد B11 (whisper-base مكرر) وB12 (لا STT أصلي) |
| C9 | `MusicPanel.tsx` | مكتبة، رفع، تسجيل مايك، مؤثرات SFX، EQ/FX، كشف إيقاع، مونتاج ذكي، تبويب AI | REAL | ملفات محلية، MediaRecorder، `audioAnalysis`/Workers + `videoAnalysis.worker`، `runSmartBeatMontage` مع Motion overlays | القص الذكي محكوم ببوابة `requestAccess("smart-cut")` (5 مجاني/يوم ثم paywall المعطّل A13) |
| C10 | `OverlayPanel.tsx` | طبقات فيديو/صورة فوق التايملاين | REAL | طبقات Canvas مشتركة مع معاينة/تصدير، صوت الفيديو audible افتراضياً | — |
| C11 | `MaskPanel.tsx` + `maskEngine.ts` | أقنعة للأشكال + Presets + Keyframes | PARTIAL | 11 شكلاً كلاسيكياً + Keyframes + تطبيق مشترك في التصدير | لا يوجد قناع «شخص/AI subject»؛ يجب توضيح أن الأقنعة شكلية فقط |
| C12 | `MotionPanel.tsx` + `motionGraphics.ts` | 27 رسماً متحركاً (نص/أشكال/3D/مقدمات) | REAL | `drawMotionGraphic` مشترك بين المعاينة والتصدير، زمن التايملاين يقود الحركة | — |
| C13 | `CoverPicker.tsx` | غلاف المشروع من إطار أو صورة | REAL | Canvas captureFrame + رفع صورة | غلاف محلي داخل المشروع (ليس Poster داخل MP4) |
| C14 | `SmartCutOverlay.tsx` | قص فترات الصمت بدقة | REAL | `silenceDetection` DSP + إعادة تعيين السرعة/المقاطع | — |
| C15 | `PublishTemplateDialog.tsx` + `templateService.ts` | نشر قالب محلياً وتصدير/استيراد JSON | PARTIAL | IndexedDB `templates` + `exportTemplateToJson`/`importTemplateFromJson` فعليان | رابط المشاركة `?templateId=` غير قابل للاستيراد على جهاز آخر؛ الاسم `publishTemplateToSupabase` قديم مضلّل (`templateService.ts:236`) |
| C16 | `ExportDialog.tsx` + `webcodecsEncoder.ts` + `mediaRecorderFallback.ts` + FFmpeg + `VireonBridge.kt:797` | تصدير MP4 بجودة حتى 4K/60fps مع VFX/كابشن/صوت | REAL | مسارات متدرجة: WebCodecs+mp4-muxer (رئيسي)، FFmpeg WASM محلي (`public/ffmpeg`)، MediaRecorder fallback، وNative Fast Path عبر `VireonMedia.exportMedia` (`VireonBridge.kt:797`) | لا يُصدِّر فيديو شفاف (WebM/ProRes)؛ المقاطع الشفافة تُركَّب على خلفية يختارها المستخدم — معلن في الواجهة (`ExportDialog.tsx:2749-2801`)، يجب إبقاء ذلك صريحاً |
| C17 | `Timeline.tsx` + `AudioTimeline.tsx` + `CaptionTimeline.tsx` + `ClipThumbnails.tsx` + `InteractiveOverlay.tsx` | تايملاين، سحب، قص، معاينة | REAL | حالة `MediaContext` + `core/media/timeline.ts` + Workers للتحليل | تغطية اختبارات UI محدودة |

---

## 5. التخزين والاستمرارية والتحديثات

| # | المكوّن | الحالة | التفاصيل |
|---|---|---|---|
| D1 | التخزين المحلي الدائم: `idbStore.ts` (`vireon-ai-db` v3: `projects`, `files`, `templates`, `settings`, `counters`, `trash`) + OPFS لملفات التصدير المؤقتة (`webcodecsEncoder.ts`) | REAL | المشاريع + ملفات الوسائط الأصلية Blob تُحفظ في IndexedDB؛ `MediaContext` serialize/restore كامل؛ `deleteProject` ينظف ملفات الوسائط؛ سلة المحذوفات الحقيقية في `trash` (v3) |
| D2 | استعادة الأعطال `ProjectRecoveryService` | REAL | لقطات حالة مختصرة في `localStorage` بحد أدنى 5 ثوانٍ بين الكتابات |
| D3 | نسخة احتياطية للمشروع (`.vieron`) | MISSING | لا يوجد تصدير/استيراد مشروع كامل بملفاته؛ الاعتماد على IndexedDB فقط يعني ضياع كل المشاريع بمسح بيانات التطبيق |
| D4 | مرآة فهرس المشاريع الأصلية `NativeProjectIndex` + `ProjectIndexStore.kt` | REAL | تعكس `ProjectMeta` فقط لمشغّل أندرويد دون نقل بيانات المشروع |
| D5 | تحديث APK `ApkUpdateService` + `ApkUpdateManager.kt` | REAL | Manifest من GitHub Releases، HTTPS فقط، تحقق SHA-256 أثناء التنزيل، فحص package/signature قبل التثبيت، حفظ في MediaStore/مثبّت النظام |
| D6 | تحديث Web OTA (`WebUpdateService`, `CapgoOtaProvider`, `public/ota-manifest*.json`) | REMOVED | أُزيلت في 1.1.9 بالكامل (`WebUpdateService`/`OtaProvider`/`compatibility`/`checksum`/`types`/`index`، `otaEngine.test.ts`، `ota-manifest*.json`، دورة OTA في `App.tsx`)، مع الإبقاء على `ApkUpdateService` لتحديث APK فقط |
| D7 | PWA / Service Worker | REAL | Workbox + ترويسات تخزين محلي (`public/sw.js`), وتحديث SW من الإعدادات |
| D8 | جسر الوسائط الأصلي `VireonBridge.kt` | REAL | حفظ ملفات/MediaStore/مشاركة/استيراد/تصدير MediaMuxer/فحص وسائط/تخزين — مسارات أصلية حقيقية |
| D9 | رابط تطبيق الويب | REAL | `appLinks.ts:8` = `https://rhythm-vieron-studio.lovable.app` معروض في الإعدادات (فتح/نسخ/مشاركة) وفي `README.md:10` |
| D10 | بقايا سحابية في المستودع | REMOVED | أُزيلت في 1.1.9: `supabase/`، `drizzle/` + `drizzle.config.ts`، `src/lib/groqTranscribe.ts`، `src/lib/net.ts`، مزوّدا Groq/Gemini و`RemoteProvider`، alias `publishTemplateToSupabase`، واعتماديات `@lovable.dev/*` و`drizzle-*`/`postgres`؛ استُبدلت خطوط Google Fonts المحمّلة عن بعد بـ `@fontsource` المرفقة |

---

## 6. حكم قاعدة البيانات، الأداء، وتنظيم الواجهة

### 6.1 هل نحتاج قاعدة بيانات؟ — **لا**
الوضع الحالي كافٍ تماماً لتطبيق محلي أحادي الجهاز:
- **IndexedDB** (`vireon-ai-db` v2) يخزّن المشاريع، وسائط Blob الأصلية، القوالب، الإعدادات، العدادات — هذا هو مصدر الحقيقة الوحيد.
- **OPFS** لملفات التصدير المؤقتة (تنظيف تلقائي).
- **localStorage** لإعدادات خفيفة ولقطات الاستعادة.
- **Native ProjectIndexStore** كمرآة خفيفة لمشغّل أندرويد.

التوصية: عدم إدخال SQLite/SQL/سحابة الآن. المكاسب الحقيقية هي (1) إصلاح فتح IndexedDB الموحّد عبر `idbStore` فقط، (2) إضافة نسخ احتياطي/استيراد `.vieron`، (3) حذف مخلفات Drizzle/Supabase من المستودع لإنهاء الالتباس.

### 6.2 الحجم والأداء
- حجم APK 1.1.8: **196,048,112 بايت (~187MiB)**.
- توزيع الأصول المرفقة:
  - `public/wasm/transformers` **82.5MB**، `public/wasm/ort-1.27` **76.1MB**، `public/wasm/mediapipe` **32.2MB**.
  - `public/ffmpeg/ffmpeg-core.wasm` **30.8MB**.
  - نماذج Whisper: `whisper-tiny` ~42MB + `whisper-base` **~42MB مكرر حرفياً** ⇒ حذف المكرر يوفّر ~42MB فوراً.
  - `public/models/mediapipe` **14.4MB** (6 ملفات).
  - موسيقى مرفقة **3.4MB** (9 ملفات) + SFX **0.5MB** (20 ملفاً، بما فيها `click.mp3` غير المستخدم).
- **ملاحظة معمارية:** قاعدة `AGENTS.md` تمنع دمج WASM الخاص بـ Transformers مع ONNX runtime بسبب اختلاف الإصدارات — لذلك لا تُدمج المجلدات؛ لكن مراجعة أقطاب البناء (تيارات SIMD/asyncify/jsep غير المستخدمة) يمكن أن تخفّض الحجم لاحقاً دون خرق القاعدة.
- **الشبكة في المسارات الحرجة:** صور Unsplash في `HeroCarousel` و`FilterPanel` و`TransitionPanel` و`VfxPanel` و`TransitionsData` تفشل أوفلاين (بعضها له بديل SVG فقط)؛ يجب استبدالها بأصول محلية أو gradients/Canvas.
- **بديل CDN:** `ImageInferenceEngine` و`ONNXModelLoader` يجرّبان أصول WASM محلية ثم يسقطان إلى jsDelivr؛ يجب أن يكون الفشل صريحاً بلا CDN في وضع التطبيق.
- **إشارات شبكة غير لازمة:** `performanceOptimizations.ts:10-16` يضيف `preconnect` إلى `fonts.googleapis.com` مع أن الخطوط `@fontsource` محزومة؛ `net.ts:13-25` ينفّذ ping إلى `gstatic.com` (شيفرة ميتة غير مستدعاة).
- **الاختبارات:** 57 ملفاً / 423 اختباراً ناجحة، وزمن التشغيل ~42 ثانية. التغطية غائبة عن: `ProjectsScreen` (السلة/النسخ)، `PaymentPaywall`، `FilterPanel`، `VfxPanel`، `TransitionPanel`، `CameraScreen`، وواجهة `ExportDialog`.

### 6.3 تنظيم الواجهة والأدوات
- المحرر يعرض 14 تبويباً في صف واحد (`EditorScreen`): AI، مدير، كي فريم، سرعة، غلاف، كابشن، موسيقى، فلتر، VFX، طبقات، موشن، قناع، نسبة، قص ذكي. المقترح: تجميعها في مجموعات قابلة للطي/تمرير (وسائط/بصري/صوت/نص/ذكاء/تصدير) مع إبقاء الأدوات الأكثر استخداماً ظاهرة.
- إزالة/إخفاء الشيفرة الميتة: `EffectsScreen`، `WebUpdateService`/`CapgoOtaProvider`/`ota-manifest*.json`، `groqTranscribe.ts`، مزوّدا Groq/Gemini، alias `publishTemplateToSupabase`، سكربتات/اعتماديات Drizzle وSupabase و`@lovable.dev/cloud-auth-js`.
- تصحيح التسميات غير الصادقة: «LUT» في الفلاتر (هي CSS)، «AI Video Enhance» لـ DSP (تسمية أوضح: «Enhance (DSP)»)، «neural color grading» في الرئيسية، «Portrait & Face Detail» (كشف BlazeFace + DSP)، وتمييز قناع الأشكال عن قناع الذكاء.
- الأدوات الناقصة يجب ألا تظهر كجاهزة: RMBG-2.0، DeepFilterNet، Whisper.cpp الأصلي، الترجمة المحلية، مشاركة المشروع/القالب عبر رابط.

---

## 7. خطة الإصلاح المقترحة (مرتبة)

### P0 — إصلاح عاجل في 1.1.9 (صدق البيانات والسلامة)
1. **سلة المحذوفات:** إما إزالة الميزة أو تطبيق Trash فعلي (علَم `trashedAt` على سجل المشروع مع إبقاء الملفات، استعادة بإزالة العلَم فقط، وحذف نهائي فقط بعد 7 أيام أو بزر «حذف نهائي»). لا تستدعِ `deleteProject` عند النقل للسلة. اختبار انحدار إلزامي.
2. **نسخ المشروع:** استخدام `idbGet/idbPut` من `idbStore` (أو فتح DB بالنسخة الحالية) مع نسخ سجل المشروع ومنحه ID جديد، ومعالجة الأخطاء برسالة واضحة.
3. **Paywall:** قرار عمل من المستخدم: إما (أ) تفعيل فوري بعد إرسال الرقم المرجعي أو رمز تفعيل محلي، أو (ب) حفظ الطلب مع شاشة «بانتظار التفعيل» وزر إدخال رمز فعلي يضبط `setPremium(true)` عبر `localStorage` (مع العلم أنه قابل للتلاعب محلياً). في كل الأحوال لا يجوز أن يعلق المستخدم بلا مخرج.
4. **Whisper:** حذف مجلد `public/models/whisper-base` المكرر وتحديث `candidateModels` كي لا يدّعي وجود Base؛ أو إحضار أوزان Base حقيقية إن أردت الجودة الأعلى (وزن أكبر). هذا يقلّل الـ APK ~42MB.
5. **إزالة السلوكيات الوهمية:**
   - `WebMediaProvider.ts:391-401`: إرجاع `success: false` مع سبب بدل `fakePeaks` و`duration: 10`.
   - `ImageUpscalerService.ts:282`: رمي خطأ بدل `data:image/png;base64,mock`.
   - `AIDownloadManager.ts:52-55`: طلب callback إلزامي أو التحقق من وجود أصل محلي فعلاً؛ لا نجاح بلا عمل.
   - `checksum.ts:104-113`: تنفيذ `crypto.subtle.verify` فعلي أو حذف المسار الميت (مع WebUpdateService).
   - `VideoSegmentationEngine.ts:95-105`: استدعاء `calibrateOrientation` إلزامياً أو رمي خطأ عند غياب السياسة بدل إحصاءات مفبركة.
6. **تنظيف السحابة:** إزالة تسجيل `GroqProvider`/`GeminiProvider` من `AIManager` (أو حذف المزوّدين و`AICapabilityRegistry` البعيد و`translation-gemini` و`stt-groq-whisper` و`whisper-large-v3-remote`)، حذف `supabase/`، `drizzle/`، `groqTranscribe.ts`، واعتماديات `@lovable.dev/cloud-auth-js`/`drizzle-*`/`postgres`، وحذف `WebUpdateService`/`CapgoOtaProvider`/`ota-manifest*.json`.

### P1 — صدق ومتانة أوفلاين (ضمن 1.1.9/1.2.0)
7. استبدال كل صور Unsplash المصغّرة بأصول محلية/Canvas (الفلاتر، الانتقالات، VFX، HeroCarousel).
8. منع أي سقوط إلى CDN في Web WASM: إما أصل محلي أو خطأ صريح «الوحدة غير متوفرة على هذا الجهاز»؛ إزالة `preconnect` إلى Google Fonts و`net.ts`.
9. تصحيح النصوص والتسميات (LUT, AI Video Enhance, neural color grading, مشاركة القالب/المشروع) وإما تنفيذ نسخ/مشاركة مشروع عبر ملف أو إخفاء الزر.
10. الكاميرا: إما تطبيق الفلاتر/البورتريه على الفيديو (Canvas `captureStream` أو توضيح أنها للمعاينة فقط) وإزالة زر السرعة غير الفعّال أو تنفيذه.
11. `MaskPanel`: تسمية واضحة «أقنعة شكلية» + إخفاء أي إيحاء بتقطيع ذكي.
12. إضافة اختبارات: ProjectsScreen (trash/duplicate)، PaymentPaywall، ExportDialog، Filter/VFX/Transition panels، CameraScreen.

### P2 — ميزات وقرارات لاحقة
13. نسخة احتياطية/استيراد مشروع كاملة `.vieron` (JSON + وسائط Blob داخل أرشيف/مجلد).
14. STT أصلي whisper.cpp (`VireonSTT`) إن ثبت أن أداء ONNX WASM على أجهزة أندرويد الضعيفة غير كافٍ — بعد اختبار جهاز حقيقي. هذا يقلّل الاعتماد على Wasm ضخم (لكن لا تحذف `transformers` إلا بعد إثبات الاستغناء).
15. نماذج قطع خلفية أقوى: تقييم نموذج ترخيصه تجاري وخفيف (بدلاً من RMBG-2.0 غير التجاري والضخم)، أو إبقاء MediaPipe Selfie/DeepLab وتسمية القيد «أشخاص» صراحة. لا تُدرج نموذجاً في الفهرس قبل رفع أوزانه وتحقّق SHA-256.
16. إزالة DeepFilterNet من الفهرس حتى توفير أوزان متحققة، أو استبداله بمعالجة DSP الحالية.
17. مدير LLM محلي: غير مطلوب حالياً؛ المدير الحتمي أسرع وأخف وأكثر قابلية للاختبار. يُعاد النظر فقط إذا ظهرت حاجة لفهم أوامر حرة معقدة، وبحجم نموذج صغير جداً.

---

## 8. مراجعة نصائح خارطة الطريق

| النصيحة السابقة | القرار بعد التدقيق | التفصيل |
|---|---|---|
| مصفوفة تدقيق لكل أداة | **تم** | هذا التقرير (58 صفاً) |
| لا حاجة لقاعدة بيانات الآن | **مؤكّد** | IndexedDB + OPFS + Native mirror كافية؛ احذف Drizzle/Supabase/Drizzle deps |
| لا AI سحابي | **مؤكّد مع تنظيف** | أزل Groq/Gemini من `AIManager` و`AICapabilityRegistry` ودوال Supabase والـ CDN fallbacks |
| اختبار جهاز أندرويد حقيقي | **أولوية عليا بعد P0** | لم يُختبر MediaPipe/FFmpeg/MediaMuxer/whisper ONNX على جهاز فعلي؛ مطلوب مصفوفة أجهزة (متوسط/ضعيف) |
| تنظيم الواجهة | **نعم** | تجميع تبويبات المحرر + إزالة الشيفرة الميتة + تصحيح التسميات |
| تقسيم شيفرة EditorScreen | **مفيد** | لقطات الشاشات lazy بالفعل؛ يمكن تقسيم لوحات المحرر والـ Workers أكثر لتقليل زمن الإقلاع |
| whisper.cpp أصلي | **لاحقاً** | ابدأ بحذف whisper-base المكرر وقياس ONNX على جهاز حقيقي؛ القرار بعده |
| DeepFilterNet2/RNNoise | **مؤجّل** | DSP الحالي يعمل ومعلن؛ لا تعلن نموذجاً غير محزوم |
| MODNet/RMBG للـ matte | **مؤجّل/مشروط** | RMBG الحالي غير تجاري وغير محزوم؛ MediaPipe كافٍ للأشخاص حالياً |
| نسخة احتياطية `.vieron` | **نعم (P2 عالية القيمة)** | أهم حماية لبيانات المستخدم بعد إصلاح السلة |
| LLM محلي صغير للمدير | **غير مطلوب الآن** | المدير الحتمي يعمل ومُختبَر (25+ اختباراً) |

---

## 9. ملحق التحقق

- `npx tsc -p tsconfig.app.json --noEmit` ⇒ نظيف.
- `npx vitest run` ⇒ 57 ملف / 411 اختبار ناجح (1.1.8 كان 423؛ تقاعدت اختبارات OTA المحذوفة وأُضيفت 10 اختبارات سلة/نسخ/تفعيل Premium).
- بصمات Whisper (عيّنة):
  - `encoder_model_quantized.onnx`: 10,124,910 بايت، SHA-256 يبدأ `FD9D995B9DCB0520` — متطابق في `whisper-tiny` و`whisper-base`.
  - `decoder_model_merged_quantized.onnx`: 30,727,765 بايت، SHA-256 يبدأ `6C0C125986B007D2` — متطابق في المجلدين.
  - `config.json` (2,401 بايت، `60FC7D5F...`) و`tokenizer.json` (2,595,318 بايت، `2EDA9A75...`) متطابقان أيضاً.
- أصول `public/` المرفقة: `models/mediapipe` 14.4MB، `wasm/mediapipe` 32.2MB، `wasm/ort-1.27` 76.1MB، `wasm/transformers` 82.5MB، `ffmpeg` 30.8MB، `audio/music` 3.4MB، `audio/sfx` 0.5MB، `models/whisper-tiny` ~42MB، `models/whisper-base` ~42MB (مكرر)، `models/rmbg` 0.0MB (JSON فقط).
- إصدار APK المنشور حالياً: `VIERON-1.1.8.apk` (release v1.1.8) — لا يوجد APK جديد في هذا التدقيق.

---

## 10. تحديث 1.1.9 — ما نُفّذ فعلياً

### أ) إصلاحات P0 (بيانات وسلامة وصدق)
1. **سلة محذوفات حقيقية:** `idbStore.ts` رفع `DB_VERSION` إلى 3 وأضاف `STORE_TRASH`؛ `src/lib/projectTrash.ts` ينفّذ النقل للسلة (كتابة سجل السلة ثم حذف سجل المشروع مع إبقاء Blobs)، الاستعادة، الحذف النهائي (حذف مفاتيح `media:`/`audio:`/`overlay:` + سجل السلة)، تنقية ما تجاوز 7 أيام، وتنظيف `localStorage` القديم `vireon:trash`. `ProjectsScreen`/`MediaContext` يستخدمان هذه الواجهات.
2. **نسخ وإعادة تسمية المشروع:** `duplicateProject` عبر `idbStore` فقط، استنساخ Blobs عبر `blob.slice` بمعرّفات جديدة وإعادة تعيين مراجع المقاطع، معالجة أخطاء واضحة؛ `renameProject` يستخدم `idbStore`.
3. **تفعيل Premium:** `PaymentPaywall` يستدعي `setPremium(true)` بعد إرسال المرجع/رمز التفعيل المحلي (رفض المرجع الفارغ)، لا وعد بـ«المراجعة خلال ساعة»؛ `AdGateContext` يحل الطلب المعلّق بالتفعيل أو الرفض عند الإغلاق؛ حالة Premium ظاهرة في `SettingsScreen`.
4. **حذف `public/models/whisper-base` المكرر** من المصدر والـ APK (توفير ~42MB) وإزالة `whisper-base` من مرشحات `whisper-worker`.
5. **إزالة السلوكيات الوهمية:** الموجة الصوتية تُرجع `success:false` بلا تخزين فشل؛ `ImageUpscalerService.encodeOutput` يرمي `AI_INFERENCE_FAILED`؛ `AIDownloadManager.ensureModelDownloaded` يتطلب منزّلًا حقيقياً؛ `VideoSegmentationEngine` بلا إحصاءات مفبركة؛ إزالة Web OTA بالكامل (`WebUpdateService`/`OtaProvider`/`checksum`/`compatibility`/`types`/`index`، اختبار `otaEngine`، `ota-manifest*.json`، ودورة OTA في `App.tsx`) مع الإبقاء على `ApkUpdateService`.
6. **تنظيف السحابة/الشبكة:** حذف `GroqProvider`/`GeminiProvider`/`RemoteProvider` وتسجيلاتهم وقدراتهم، حذف `groqTranscribe.ts`، إزالة alias `publishTemplateToSupabase` وتحديث نسخة `PrebuiltWorkflows`، حذف `supabase/` و`drizzle/` و`drizzle.config.ts` و`net.ts`، إزالة اعتماديات `@lovable.dev/*` و`drizzle-*`/`postgres`/`lovable-tagger`، إزالة Google Fonts من `index.html` و`preconnect` من `performanceOptimizations` واستخدام `@fontsource` المرفقة.

### ب) إصلاح أخطاء أبلغ عنها المستخدم
7. **اختيار الملفات لا يدخل المحرر:** `MediaPicker` يستخدم حارس إعادة دخول `pickingRef`، بلا مؤقت إلغاء 1500ms، تراجع لإدخال مخفي فقط لغير الأصلي أو بعد فشل الأصلي، إلغاء صامت، رسالة فشل/ملف غير مدعوم محلية، تصفية حسب `accept` قبل `handleFiles`، و`onPicked` فقط عند وجود عناصر. `createNewProjectWithFiles` يتحقق عبر `src/lib/mediaValidation.ts` المشترك قبل `newProject()`.
8. **ميضة العنصر الرمادي في معاينة أندرويد:** `mediaReady` يبدأ `false` ويُصفَّر عند تغيير المقطع/المصدر، ولا يُضبط إلا على أحداث جاهزية الإطار (`loadeddata`/`canPlay`/`seeked`/`onLoad`)؛ أُزيل الضبط من `onLoadedMetadata`؛ عتامة الفيديو/الصورة ومرآة الضباب مقيّدة بـ `mediaReady`.

### ج) التحقق
- `npx tsc -p tsconfig.app.json --noEmit` ⇒ نظيف.
- `npx vitest run` ⇒ 57 ملف / 411 اختبار ناجح (منها 10 اختبارات جديدة: سلة/نسخ/تنقية + تفعيل Premium + طلب AdGate المعلّق).
- `npm run build` + `node scripts/verify-web-assets.cjs` ⇒ تطابق بصمة الأصول بين `dist` و`android` و`ios`.
- APK 1.1.9: `versionCode=19`, `versionName=1.1.9`، يُتحقق من الحجم وSHA-256 عند النشر (سجل الإصدار).

### د) ما بقي مفتوحاً (P1/P2)
- استبدال صور Unsplash المصغّرة بأصول محلية/Canvas، منع السقوط إلى CDN في Web WASM، تصحيح التسميات التسويقية (LUT/AI Enhance/neural grading/مشاركة القالب والمشروع)، الكاميرا/القناع، اختبارات واجهة `ExportDialog`/اللوحات/الكاميرا، واختبار أندرويد على جهاز حقيقي.

---

## 11. تحديث 1.1.10 — المدير المحلي، إزالة الشبكة المتبقية، وصدق الواجهة

### أ) ترقية المدير المحلي (التحليل الحقيقي + مؤثرات حتمية)
1. **فهم الفيديو المحلي:** `services/agent/videoUnderstanding.ts` يستخرج إطارات حقيقية محدودة العدد ويُفوّض التقييم البصري إلى `VideoAnalysisWorkerManager` الموجود؛ فشل التحليل لا يستبدل الطبقات بدرجات مفبركة.
2. **مؤثرات حتمية:** `services/agent/directorEffects.ts` يبني فلاتر/طبقات حركة/مؤثرات Geometrical/Line/Color حتمية من نتائج التحليل؛ `runDirector` يعمل بترتيب «تحليل أولاً»، ويضيف 7 إعدادات حركة جديدة في `lib/motionGraphics.ts`.
3. **تكافؤ المعاينة والتصدير:** طبقات الحركة تُرسم عبر `drawMotionLayer`/`drawMotionGraphic` المشتركة، وزمن التايملاين يقود الحركة، مع تكامل Keyframes للفلاتر/الطبقات في `ExportDialog.tsx` و`frameRenderHelpers.ts`. اختبارات جديدة في `src/test/directorTools.test.ts` (19 اختباراً).

### ب) إزالة الاعتماد على الشبكة/الأصول الخارجية
4. **Unsplash أُزيل بالكامل:** `src/lib/localDemoArt.ts` يولّد مشاهد SVG محلية حتمية (Data URI) وتُستخدم في `HeroCarousel` و`FilterPanel` و`TransitionPanel` و`VfxPanel` و`transitionsData`، بلا أي طلب شبكي.
5. **منع السقوط إلى CDN:** `ImageInferenceEngine.ts` و`ONNXModelLoader.ts` يستخدمان مسارات WASM المحلية فقط (`wasm/ort-1.27/`)، ورسالة صريحة عند غياب الأصل المحلي؛ أُزيلت روابط Google Storage من `ImageModelManager.ts`؛ `ONNXModelLoader` يرفض تحميل أوزان من مضيف بعيد؛ `rmbg2.manifest.ts` أصبح محلياً فقط.
6. **إخفاء النماذج غير المرفقة:** أُزيل `rmbg-2.0` و`deepfilter-audio-denoise` من `manifest/catalogue.ts` ومن `AIService.ts`، وحالة `rmbg-2.0` في `WebAIProvider` أصبحت `NOT_SUPPORTED` (لا تُعرض ولا تُنزّل).

### ج) صدق التسميات وسلوك الواجهة
7. **تسميات دقيقة:** `HomeScreen` (تحليل/موازنة ألوان محلية بدلاً من «neural color grading»)، `AIToolsPanel` (كشف وجه MediaPipe + DSP بدلاً من ترميم وجوه توليدي)، `FilterPanel` و`SmartTemplatesSection` و`PhotoEditorScreen` (فلاتر CSS/ألوان بدلاً من ادعاء LUT مرخّصة)، `AIStudioScreen` (تحسين فيديو DSP محلي)، `HeroCarousel` (تنقية/موازنة ألوان بلا ادعاء 4K 60FPS/توليد إطارات)، `MaskPanel` و`EditorScreen` («أقنعة شكلية» وليست عزلاً ذكياً).
8. **الكاميرا:** `CameraScreen` أصبحت تسجّل الفيديو عبر Canvas (`captureStream`) لتُطبَّق الفلاتر/المرآة/إطار البورتريه فعلياً على الملف، وأُزيل زر السرعة الميت، وتسمية البورتريه صريحة «تظليل حواف فقط، بدون عزل ذكي».
9. **مشاركة القالب محلية بوضوح:** نصوص `TemplatesScreen` و`PublishTemplateDialog` و`templateService` توضّح أن الرابط يعمل على نفس الجهاز/المتصفح فقط وأن المشاركة الحقيقية عبر تصدير JSON.
10. **نسخ احتياطي `.vieron` حقيقي (P2-13):** `src/services/projectBackup.ts` يصدّر المشروع مع كل Blobs الوسائط/الصوت/الطبقات كملف JSON واحد ويستوردها كمشروع جديد بمعرّفات جديدة دون المساس بالأصل. `ProjectsScreen` يضيف «تصدير نسخة (.vieron)» لكل مشروع وزر «استيراد نسخة» مع مشاركة الملف عبر `navigator.share` عند دعمها.

### د) التحقق
- `npx tsc -p tsconfig.app.json --noEmit` ⇒ نظيف.
- `npx vitest run` ⇒ **62 ملف / 452 اختباراً ناجحاً**، منها اختبارات جديدة: `directorTools.test.ts` (19)، `projectBackup.test.ts` (3)، `uiPanels.test.tsx` (5: Filter/Vfx/Transition/ExportDialog/Camera)، `projectsScreen.test.tsx` (2: نسخ/حذف/سلة)، وتحديث `localModelPackManager.test.ts`.
- `npm run build` ⇒ ناجح؛ `node scripts/verify-web-assets.cjs` ⇒ تطابق بصمات الأصول.
- APK 1.1.10 يُبنى ويُنشر بنفس مسار 1.1.9 مع حذف إصدارات/ملفات APK القديمة.

### هـ) ما بقي مؤجلاً (موثّق)
- B12 (Whisper.cpp أصلي)، B18 (ترجمة محلية)، B19/B20 (تقييم نموذج matting أقوى)، وLLM محلي للمدير — غير مطلوبة الآن؛ اختبار جهاز أندرويد حقيقي (لا يتوفر جهاز/محاكي في البيئة).
