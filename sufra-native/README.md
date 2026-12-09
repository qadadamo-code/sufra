# تطبيقات سُفرة · Sufra native apps

غلاف رفيع حول النظام المنشور **https://sufra-planet-crm.vercel.app/app/** — أندرويد وiOS بـ Capacitor 8، وويندوز وماك بـ Tauri 2.
التطبيقات مفيهاش بيانات ولا شاشات: بترسم شعار سُفرة وتفتح النظام الحي، فأي نشر على Vercel يوصل كل التطبيقات فوراً من غير
تحديث من المتجر. التحديث من المتجر لازم بس لما يتغير حاجة أصلية (الأيقونة، الأذونات، الروابط، الإصدار، الإضافات).

Thin shells around the live system. Every web deploy updates every app; a store update is needed only for native changes
(icon, permissions, deep links, plugins, version).

```
sufra-native/
  capacitor.config.ts        appId com.sufra.os · «سُفرة» · webDir native-shell · #0d5a53 · allowNavigation · plugins
  native-shell/index.html    شاشة الشعار (بيترسم) ← تحويل للنظام · sufra:// ← الصفحة · شاشة «مفيش إنترنت»
  desktop-shell/index.html   نفس الشاشة لسطح المكتب
  src-tauri/                 tauri.conf.json · Cargo.toml · src/main.rs (نافذة واحدة، روابط خارجية للمتصفح، sufra://، نسخة واحدة)
  scripts/
    validate.mjs             فحص كل الإعدادات من غير SDK (بيتشغل كمان في اختبارات sufra-os)
    gen-native-assets.mjs    الأيقونات وشاشات البدء من sufra-os/public/icons/app-icon.svg (sharp + tauri icon)
    apply-platform.mjs       بعد cap add: الأذونات ونصوص الخصوصية والروابط العميقة والـentitlements
    native-version.mjs       رقم الإصدار والبناء لكل المنصات مرة واحدة
    well-known.mjs           apple-app-site-association و assetlinks.json
  supabase/native_push.sql   جدول أجهزة الإشعارات الأصلية (اقتراح، لسه ما اتطبقش)
```

## المتطلبات · Requirements

| | Android | iOS | Windows | macOS |
| --- | --- | --- | --- | --- |
| جهاز البناء | أي نظام | ماك فقط | ويندوز | ماك |
| أدوات | Android Studio (Ladybug+), JDK 21, Android SDK 35 | Xcode 16+, CocoaPods أو SPM | Rust (rustup), MSVC Build Tools, WebView2 | Rust, Xcode CLT |
| حساب | Google Play Console — **25$ مرة واحدة** | Apple Developer Program — **99$ في السنة** | شهادة توقيع كود (اختياري لكن من غيرها SmartScreen بيحذّر) | نفس حساب Apple (Developer ID + notarization) |

Node ≥ 22.18 و `npm install` جوه `sufra-native/`.

## أول مرة · First time

```bash
cd sufra-native
npm install
npm run validate            # كل الإعدادات سليمة
npm run assets              # resources/*.png + src-tauri/icons (ico/icns/png)
npm run mobile:add          # cap add android + cap add ios (على ماك) + apply-platform + الأيقونات بمقاسات المنصات
```

بعد `mobile:add` اعمل commit للمجلدين `android/` و `ios/` (فيهم الإعدادات الأصلية). أي تعديل بعد كده في
`capacitor.config.ts` ← `npm run mobile:sync`.

> ما فيش `cap add` ولا بناء أصلي اتعمل في البيئة اللي اتكتبت فيها الملفات دي (مفيش Android SDK ولا Xcode). الإعدادات
> اتفحصت بـ `npm run validate`، وشاشة الشعار اتجربت في متصفح، ودوال الروابط في `main.rs` اتجربت بـ `cargo test`.

## Android → Google Play

1. `npm run app:version -- 1.0.0 1` (كل رفع رقم بناء أكبر).
2. `npm run mobile:sync && npm run mobile:android` ← Android Studio.
3. **Build ▸ Generate Signed App Bundle ▸ Android App Bundle** ← أنشئ keystore جديد (`sufra-upload.jks`) واحفظه هو وكلمة السر
   في مكان آمن (لو ضاع مش هتقدر تحدّث التطبيق إلا بطلب من Google). النتيجة `app-release.aab`.
4. Play Console ← **Create app** (الاسم «سُفرة»، اللغة الافتراضية العربية، App، Free) ← **Test and release ▸ Internal testing** ←
   ارفع الـAAB ← أضف إيميلات الفريق ← بعد التجربة **Production**.
5. خلّي **Play App Signing** شغال. من **App integrity ▸ App signing** انسخ «SHA-256 certificate fingerprint» (للروابط).
6. الإشعارات على أندرويد محتاجة Firebase: أنشئ مشروع Firebase ← أضف تطبيق أندرويد `com.sufra.os` ← نزّل
   `google-services.json` في `android/app/` (ما يتعملوش commit لو الريبو عام) ← `npm run mobile:sync` ← بناء جديد.

## iOS → App Store

1. developer.apple.com ← **Identifiers** ← App ID `com.sufra.os` مع **Push Notifications** و **Associated Domains**.
2. `npm run mobile:sync && npm run mobile:ios` ← Xcode ← Target **App** ← **Signing & Capabilities**: الفريق (Team)،
   «Automatically manage signing». `apply-platform` ربط `App/App.entitlements` (Push + `applinks:` + `webcredentials:`).
   اسحب مجلدي `App/en.lproj` و `App/ar.lproj` لمشروع Xcode (Add Files… ▸ App target) علشان نصوص الخصوصية بالإنجليزي تظهر.
3. **Keys** ← مفتاح APNs (‎.p8) — للإشعارات (يتحفظ في الخادم، مش في الريبو).
4. **Product ▸ Archive** ← **Distribute App ▸ App Store Connect ▸ Upload**.
5. App Store Connect ← **My Apps ▸ +** (الاسم «سُفرة»، Bundle ID `com.sufra.os`، SKU `sufra-os`) ← TestFlight للفريق ← بعدين
   **Submit for Review**. في ملاحظات المراجعة: حساب تجريبي (مثلاً PIN كاشير)، وإن التطبيق للموظفين وبيفتح نظام المطعم.

> Apple ممكن ترفض تطبيق «ويب بس» (Guideline 4.2). التطبيق فيه إشعارات أصلية، روابط عميقة، كاميرا لتصوير المنيو والفواتير،
> ولاسلكي بالمايك — اذكرهم في الملاحظات. لو التوزيع للمطاعم بس، فكّر في **Unlisted App** أو **Apple Business Manager (Custom App)**.

## Windows & macOS (Tauri)

```bash
npm run desktop:dev            # نافذة تجريبية
npm run desktop:build:win      # على ويندوز ← src-tauri/target/release/bundle/{nsis,msi}/
npm run desktop:build:mac      # على ماك ← universal .dmg + .app
```

- **ويندوز**: وقّع الـinstaller بشهادة Code Signing (OV/EV) — ضيف `certificateThumbprint` في `tauri.conf.json` أو
  `TAURI_SIGNING_*`/signtool. من غير توقيع SmartScreen بيقول «Unknown publisher». WebView2 بيتنزل تلقائي لو مش موجود.
- **ماك**: `APPLE_SIGNING_IDENTITY="Developer ID Application: …"`، `APPLE_ID`، `APPLE_PASSWORD` (app-specific)، `APPLE_TEAM_ID`
  قبل `tauri build` علشان التوقيع والـnotarization. التوزيع: الـdmg من الموقع، أو Mac App Store (محتاج sandbox وإعدادات زيادة).
- روابط `sufra://` شغالة على سطح المكتب (`tauri-plugin-deep-link`)، وفتح البرنامج تاني بيروح للنافذة المفتوحة.

## الروابط العميقة · Deep links

| الرابط | بيفتح |
| --- | --- |
| `sufra://orders/12` | `https://sufra-planet-crm.vercel.app/app/orders/12` جوه التطبيق |
| `sufra://approvals?id=…&act=approve` | طلب الموافقة (نفس عقد إشعار الويب) |
| `https://sufra-planet-crm.vercel.app/app/…` | Universal Links (iOS) / App Links (Android) — بعد ملفات `.well-known` |

صفحات الضيوف (`/app/r/…`، `/app/p/…`) والـAPI بتفضل في المتصفح.

**المطلوب من المالك (placeholders):**

```bash
APPLE_TEAM_ID=XXXXXXXXXX ANDROID_CERT_SHA256=AA:BB:…:FF npm run well-known
mkdir -p ../sufra-web/public/.well-known && cp well-known/* ../sufra-web/public/.well-known/
```

وضيف في `vercel.json` (الجذر) هيدر الـAASA:
`{ "source": "/.well-known/apple-app-site-association", "headers": [{ "key": "Content-Type", "value": "application/json" }] }`.
اتأكد إن `https://sufra-planet-crm.vercel.app/.well-known/assetlinks.json` بيرجع 200 من غير تحويل.

## الإشعارات · Push notifications

الويب (PWA) عنده Web Push شغال (`sufra-os/public/sw.js` + `/api/push-relay` + `staff_push`) بأزرار «موافقة/رفض».
جوه WebView مفيش Web Push، فالتطبيقات بتستخدم إشعارات أصلية بنفس الحمولة:

```
{ "title": "…", "body": "…", "url": "/app/approvals?id=…", "tag": "approval-…", "approval": { "id": "…", "member": "…" } }
```

| الجزء | الحالة |
| --- | --- |
| `sufra-os/src/lib/native/bridge.ts` (بيتحمّل بس جوه التطبيق) | ✅ روابط عميقة، زرار الرجوع، تسجيل الجهاز (`registration` ← `sufra:native-push-token` + localStorage)، إشعار وانت فاتح التطبيق ← إشعار محلي بأزرار «موافقة/رفض» (`registerActionTypes` id=`approval`)، الضغط ← `url&act=` اللي `ApprovalsPage` بيرد عليه بصلاحية الموظف |
| قناة أندرويد `sufra-alerts` (أهمية عالية + اهتزاز) | ✅ في الـbridge |
| زرار «فعّل إشعارات الجهاز» في الواجهة ← `enableNativePush()` | ⏳ يتحط جنب زرار إشعارات الويب في شاشات الصالة/الموافقات |
| جدول `native_push` | ⏳ `supabase/native_push.sql` (اقتراح) |
| مُرحّل الخادم `api/push-native.ts` | ⏳ يقرا `native_push` للشاشة والفرع ويبعت: أندرويد ← **FCM HTTP v1** (`FIREBASE_SERVICE_ACCOUNT` JSON، data message فيها الحمولة اللي فوق)، iOS ← **APNs HTTP/2** (`APNS_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `aps.category = "approval"` علشان الأزرار تظهر). `notifyStaff()` يناديه جنب Web Push |

على iOS أزرار «موافقة/رفض» بتظهر لأن الفئة `approval` متسجلة. على أندرويد وفي الخلفية، إشعار FCM العادي بيفتح الطلب بالضغط
(الأزرار في الخلفية محتاجة كود أصلي في `MainActivity` — مش ضروري للبداية).

## قائمة المتجر · Store listing checklist

- [ ] الاسم: «سُفرة» (EN: Sufra — Restaurant OS) · الوصف المختصر (80 حرف) والكامل بالعربي والإنجليزي
- [ ] أيقونة 512×512 (Play) / 1024×1024 بلا شفافية (Apple) ← `resources/icon-1024.png`
- [ ] Feature graphic 1024×500 (Play)
- [ ] لقطات شاشة: موبايل (6.7" و 6.5" لـ iOS، و 2+ لأندرويد)، تابلت لو مدعوم — من `sufra-os/scripts/shots*.mjs`
- [ ] رابط سياسة الخصوصية (صفحة عامة، مثلاً على sufra-web) + رابط الدعم وإيميل التواصل
- [ ] الفئة: Business (Play: Business / Productivity) · التقييم العمري: 4+ / Everyone
- [ ] **Data safety (Play)** و **App Privacy (Apple)**: بيانات الحساب (الاسم، الإيميل، رقم الموظف) — App functionality، مرتبطة بالمستخدم، مش للتتبع؛ صور (لما المستخدم يصور منيو/فاتورة — بتتبعت لمزوّد الذكاء الاصطناعي للقراءة ومش بتتخزن)؛ صوت (اللاسلكي)؛ Device ID (رمز الإشعارات)
- [ ] الأذونات ونصوصها (بيضيفها `apply-platform.mjs`):

| الإذن | iOS key | النص |
| --- | --- | --- |
| الكاميرا | NSCameraUsageDescription | سُفرة بتستخدم الكاميرا علشان تصوّر المنيو أو فاتورة المورد وتقراهم، وتصوّر الأصناف. / Sufra uses the camera to photograph menus and supplier invoices for reading, and to take dish photos. |
| الصور | NSPhotoLibraryUsageDescription | سُفرة بتفتح الصور علشان ترفع صورة منيو أو فاتورة أو صنف. / Sufra opens your photos so you can upload a menu, an invoice or a dish photo. |
| حفظ الصور | NSPhotoLibraryAddUsageDescription | سُفرة بتحفظ صور التقارير والفواتير في الصور لما تطلب ده. |
| المايك | NSMicrophoneUsageDescription | سُفرة بتستخدم المايك في اللاسلكي بين الصالة والمطبخ. / Sufra uses the microphone for the floor-to-kitchen radio. |
| الإشعارات | (Push capability) / POST_NOTIFICATIONS | بيطلبها التطبيق من زرار، مش أول ما يفتح |

- [ ] حساب تجريبي للمراجعين + شرح إن التطبيق للموظفين
- [ ] Export compliance: `ITSAppUsesNonExemptEncryption = false` (HTTPS بس)

## إصدار جديد · Releasing

1. نشر الويب العادي على Vercel = كل التطبيقات اتحدثت. **مفيش رفع للمتجر.**
2. تغيير أصلي: `npm run app:version -- 1.1.0 2` ← `npm run mobile:sync` ← بناء/رفع من Android Studio و Xcode ←
   `npm run desktop:build:*` على كل نظام.

---

### English summary

1. `npm install && npm run validate && npm run assets`
2. `npm run mobile:add` (iOS needs macOS) → commit `android/` and `ios/`.
3. Android: Android Studio → Generate Signed App Bundle (.aab) → Play Console (Internal testing → Production). Google Play
   developer account: **US$25 one-time**. Add `google-services.json` (Firebase) for push.
4. iOS: Xcode → Signing & Capabilities (Push, Associated Domains) → Product ▸ Archive → Upload → TestFlight → Review.
   Apple Developer Program: **US$99/year**. APNs .p8 key for push.
5. Desktop: `npm run desktop:build:win` on Windows (NSIS + MSI), `npm run desktop:build:mac` on macOS (universal DMG);
   sign (Windows code-signing certificate; Apple Developer ID + notarization).
6. Deep links: `APPLE_TEAM_ID=… ANDROID_CERT_SHA256=… npm run well-known`, publish the two files under `/.well-known/`.
7. Push: the in-app bridge is done (`sufra-os/src/lib/native/bridge.ts`); the server relay (`api/push-native.ts` with FCM v1 +
   APNs) and the `native_push` table (`supabase/native_push.sql`) are the remaining pieces.
