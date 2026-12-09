#!/usr/bin/env node
// 🔢 رقم إصدار كل التطبيقات مرة واحدة — `npm run app:version -- 1.0.1 2`
//
//   الأول: الإصدار اللي الناس بتشوفه x.y.z (versionName · MARKETING_VERSION · Tauri version · package.json · Cargo.toml)
//   التاني: رقم البناء — لازم يزيد في كل رفع للمتجر (versionCode · CURRENT_PROJECT_VERSION)
// من غير معطيات بيطبع الأرقام الحالية بس. ملفات android/ و ios/ بتتحدث لو موجودة (بعد `cap add`).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const F = {
  pkg: join(ROOT, "package.json"),
  tauri: join(ROOT, "src-tauri/tauri.conf.json"),
  cargo: join(ROOT, "src-tauri/Cargo.toml"),
  gradle: join(ROOT, "android/app/build.gradle"),
  pbx: join(ROOT, "ios/App/App.xcodeproj/project.pbxproj"),
};
const read = (p) => (existsSync(p) ? readFileSync(p, "utf8") : null);
const g = read(F.gradle);
const p = read(F.pbx);
const cur = {
  package: JSON.parse(read(F.pkg)).version,
  desktop: JSON.parse(read(F.tauri)).version,
  android: g ? { name: g.match(/versionName "([^"]+)"/)?.[1], code: g.match(/versionCode (\d+)/)?.[1] } : "not added yet",
  ios: p ? { name: p.match(/MARKETING_VERSION = ([^;]+);/)?.[1], code: p.match(/CURRENT_PROJECT_VERSION = (\d+);/)?.[1] } : "not added yet",
};
const [name, build] = process.argv.slice(2);
if (!name) {
  console.log(JSON.stringify(cur, null, 2));
  process.exit(0);
}
if (!/^\d+\.\d+\.\d+$/.test(name) || !/^\d+$/.test(build || "")) {
  console.error("الاستعمال: npm run app:version -- <x.y.z> <رقم البناء>");
  process.exit(1);
}
const prev = Math.max(Number(g?.match(/versionCode (\d+)/)?.[1]) || 0, Number(p?.match(/CURRENT_PROJECT_VERSION = (\d+);/)?.[1]) || 0);
if (Number(build) <= prev) console.warn(`⚠️ رقم البناء ${build} مش أكبر من الحالي ${prev} — المتجر هيرفضه`);

const pkg = JSON.parse(read(F.pkg));
pkg.version = name;
writeFileSync(F.pkg, JSON.stringify(pkg, null, 2) + "\n");
const tauri = JSON.parse(read(F.tauri));
tauri.version = name;
writeFileSync(F.tauri, JSON.stringify(tauri, null, 2) + "\n");
writeFileSync(F.cargo, read(F.cargo).replace(/^version = "[^"]+"/m, `version = "${name}"`));
if (g) writeFileSync(F.gradle, g.replace(/versionName "[^"]+"/, `versionName "${name}"`).replace(/versionCode \d+/, `versionCode ${build}`));
if (p) writeFileSync(F.pbx, p.replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${name};`).replace(/CURRENT_PROJECT_VERSION = \d+;/g, `CURRENT_PROJECT_VERSION = ${build};`));
console.log(`✅ ${name} (${build}) — سطح المكتب${g ? " · أندرويد" : ""}${p ? " · iOS" : ""}`);
