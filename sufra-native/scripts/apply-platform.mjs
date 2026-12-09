#!/usr/bin/env node
// 🧩 الإعدادات الأصلية اللي `cap add` ما بيعملهاش — `npm run mobile:platform` (بيتشغل لوحده مع `npm run mobile:add`)
//
// أندرويد: الأذونات (إشعارات · كاميرا لتصوير المنيو والفواتير · مايك للاسلكي · اهتزاز)، روابط sufra:// وApp Links
//          لـ https://sufra-planet-crm.vercel.app/app/… (autoVerify)، واسم التطبيق بالإنجليزي (values-en).
// iOS:     نصوص الخصوصية بالعربي (Info.plist) والإنجليزي (en.lproj)، رابط sufra://، إشعارات الخلفية، تصريح التشفير،
//          وملف App.entitlements (Push + Associated Domains) مربوط بالمشروع.
// آمن لو اتشغل أكتر من مرة: كل إضافة ليها علامة وما بتتكررش.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.env.SUFRA_NATIVE_ROOT || join(dirname(fileURLToPath(import.meta.url)), "..");
const HOST = "sufra-planet-crm.vercel.app";
const MARK = "sufra-native";
let changed = 0;
const write = (p, s) => {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, s);
  changed++;
  console.log("✎", p.replace(ROOT + "/", ""));
};

/** privacy strings shown by the system before a permission (Arabic first: the app's language) */
export const PRIVACY = {
  NSCameraUsageDescription: { ar: "سُفرة بتستخدم الكاميرا علشان تصوّر المنيو أو فاتورة المورد وتقراهم، وتصوّر الأصناف.", en: "Sufra uses the camera to photograph menus and supplier invoices for reading, and to take dish photos." },
  NSPhotoLibraryUsageDescription: { ar: "سُفرة بتفتح الصور علشان ترفع صورة منيو أو فاتورة أو صنف.", en: "Sufra opens your photos so you can upload a menu, an invoice or a dish photo." },
  NSPhotoLibraryAddUsageDescription: { ar: "سُفرة بتحفظ صور التقارير والفواتير في الصور لما تطلب ده.", en: "Sufra saves report and receipt images to your photos when you ask." },
  NSMicrophoneUsageDescription: { ar: "سُفرة بتستخدم المايك في اللاسلكي بين الصالة والمطبخ.", en: "Sufra uses the microphone for the floor-to-kitchen radio." },
};

/* ───────────── Android ───────────── */
const MANIFEST = join(ROOT, "android/app/src/main/AndroidManifest.xml");
if (existsSync(MANIFEST)) {
  let m = readFileSync(MANIFEST, "utf8");
  const perms = ["android.permission.POST_NOTIFICATIONS", "android.permission.CAMERA", "android.permission.RECORD_AUDIO", "android.permission.MODIFY_AUDIO_SETTINGS", "android.permission.VIBRATE"];
  for (const p of perms) if (!m.includes(`"${p}"`)) m = m.replace(/(\s*)<\/manifest>/, `$1    <uses-permission android:name="${p}" />$1</manifest>`);
  // the camera is optional hardware: tablets without one can still install the app
  if (!m.includes("android.hardware.camera")) m = m.replace(/(\s*)<\/manifest>/, `$1    <uses-feature android:name="android.hardware.camera" android:required="false" />$1</manifest>`);
  if (!m.includes(`<!-- ${MARK}: deep links -->`)) {
    const filters = `
            <!-- ${MARK}: deep links -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="sufra" />
            </intent-filter>
            <intent-filter android:autoVerify="true">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="https" android:host="${HOST}" android:pathPrefix="/app" />
            </intent-filter>
        </activity>`;
    m = m.replace(/\n\s*<\/activity>/, filters);
  }
  if (m !== readFileSync(MANIFEST, "utf8")) write(MANIFEST, m);
  const EN = join(ROOT, "android/app/src/main/res/values-en/strings.xml");
  if (!existsSync(EN)) write(EN, `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <string name="app_name">Sufra</string>\n    <string name="title_activity_main">Sufra</string>\n</resources>\n`);
} else console.log("ℹ️ مفيش android/ (شغّل `npx cap add android` الأول).");

/* ───────────── iOS ───────────── */
const PLIST = join(ROOT, "ios/App/App/Info.plist");
if (existsSync(PLIST)) {
  let p = readFileSync(PLIST, "utf8");
  const add = (key, xml) => {
    if (p.includes(`<key>${key}</key>`)) return;
    p = p.replace(/(\n?)<\/dict>\s*<\/plist>\s*$/, `\n\t<key>${key}</key>\n\t${xml}\n</dict>\n</plist>\n`);
  };
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  for (const [k, v] of Object.entries(PRIVACY)) add(k, `<string>${esc(v.ar)}</string>`);
  add("CFBundleURLTypes", `<array>\n\t\t<dict>\n\t\t\t<key>CFBundleURLName</key>\n\t\t\t<string>com.sufra.os</string>\n\t\t\t<key>CFBundleURLSchemes</key>\n\t\t\t<array>\n\t\t\t\t<string>sufra</string>\n\t\t\t</array>\n\t\t</dict>\n\t</array>`);
  add("UIBackgroundModes", `<array>\n\t\t<string>remote-notification</string>\n\t</array>`);
  add("ITSAppUsesNonExemptEncryption", "<false/>");
  add("CFBundleLocalizations", `<array>\n\t\t<string>ar</string>\n\t\t<string>en</string>\n\t</array>`);
  p = p.replace(/<key>CFBundleDevelopmentRegion<\/key>\s*<string>[^<]*<\/string>/, "<key>CFBundleDevelopmentRegion</key>\n\t<string>ar</string>");
  if (p !== readFileSync(PLIST, "utf8")) write(PLIST, p);
  // English (and Arabic) InfoPlist.strings — add both folders to the App target in Xcode once (README)
  for (const lang of ["en", "ar"]) {
    const f = join(ROOT, `ios/App/App/${lang}.lproj/InfoPlist.strings`);
    const body = [`"CFBundleDisplayName" = "${lang === "ar" ? "سُفرة" : "Sufra"}";`, ...Object.entries(PRIVACY).map(([k, v]) => `"${k}" = "${v[lang].replace(/"/g, '\\"')}";`)].join("\n") + "\n";
    if (!existsSync(f) || readFileSync(f, "utf8") !== body) write(f, body);
  }
  const ENT = join(ROOT, "ios/App/App/App.entitlements");
  if (!existsSync(ENT)) {
    write(ENT, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>aps-environment</key>
\t<string>development</string>
\t<key>com.apple.developer.associated-domains</key>
\t<array>
\t\t<string>applinks:${HOST}</string>
\t\t<string>webcredentials:${HOST}</string>
\t</array>
</dict>
</plist>
`);
  }
  const PBX = join(ROOT, "ios/App/App.xcodeproj/project.pbxproj");
  if (existsSync(PBX)) {
    const x = readFileSync(PBX, "utf8");
    if (!x.includes("CODE_SIGN_ENTITLEMENTS")) {
      const y = x.replace(/(\n(\s*)INFOPLIST_FILE = App\/Info\.plist;)/g, "\n$2CODE_SIGN_ENTITLEMENTS = App/App.entitlements;$1");
      if (y !== x) write(PBX, y);
    }
  }
} else console.log("ℹ️ مفيش ios/ (شغّل `npx cap add ios` على ماك الأول).");

console.log(changed ? `✅ ${changed} ملف اتعدّل` : "✅ كله مظبوط من قبل");
