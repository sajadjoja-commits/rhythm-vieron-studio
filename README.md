# VIERON AI Studio

محرر فيديو ذكي يعمل بالكامل على الجهاز. **واجهة واحدة** مبنية بـ React/Vite،
تُشغَّل في المتصفح وتُغلَّف كما هي على Android وiOS عبر Capacitor.

## نسخة الويب

الاستوديو متاح مباشرة من المتصفح دون تثبيت:

**https://rhythm-vieron-studio.lovable.app**

نفس الواجهة والوظائف المحلية — وتطبيق أندرويد يبقى النسخة التي تعمل دون إنترنت
بالكامل من الملفات المرفقة.

## التشغيل

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # حزمة الإنتاج في dist/
npm run test       # 377 اختبار
npm run typecheck  # TypeScript
```

## الجوال (Android / iOS)

الواجهة هي نفس تطبيق الويب، بدون أي واجهة أصلية ثانية:

```bash
npm run mobile:sync           # build + cap sync إلى android/ و ios/
npm run mobile:android        # فتح Android Studio
npm run mobile:ios            # فتح Xcode (macOS فقط)
npm run mobile:build:android  # APK + تحقق بايت ببايت من الحزمة
```

- Capacitor يقدّم `dist/` من أصل محلي آمن (`https://localhost`)، لذلك تعمل
  Web Workers و WASM و IndexedDB و ffmpeg تمامًا كما على الويب.
- الجسر الأصلي هو نفسه `window.VireonNative`، ويُزرع قبل أول تحميل للصفحة عبر
  `VireonBridgePlugin`.
- الحالة الحقيقية لكل ميزة (أصلية أم محرك ويب) وحالة iOS موثّقة في
  [ANDROID-NATIVE.md](./ANDROID-NATIVE.md).

## البنية

```
src/                واجهة الويب (المصدر الوحيد للتصميم والسلوك)
public/             الأصول: wasm، النماذج، الأيقونات
android/            مشروع Capacitor لأندرويد (لا واجهة أصلية)
ios/                مشروع Capacitor لـ iOS
scripts/            build-mobile.cjs، verify-web-assets.cjs، write-build-info.cjs
```

## التخزين والخصوصية

- المشاريع والوسائط والقوالب وكل الإعدادات محفوظة محليًا في IndexedDB على الجهاز؛
  لا يوجد حساب ولا خادم بيانات ولا مزامنة سحابية.
- القوالب تُصدَّر وتُستورد كملفات JSON قابلة للنقل، والهوية المحلية اختيارية.
- تحليل الصوت والإيقاع وقص الصمت وتصدير الفيديو تتم كلها على الجهاز.

## الفحص قبل الشحن

```bash
npm run test                  # اختبارات الوحدة والتكامل
npm run typecheck             # لا أخطاء أنواع
npm run mobile:build:android  # يفشل إذا لم يطابق الـ APK حزمة dist
```
