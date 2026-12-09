#!/usr/bin/env node
// ✅ فحص إعدادات التطبيقات من غير Android SDK ولا Xcode ولا Rust — `npm run validate` (ومن اختبارات sufra-os)
// بيقرا capacitor.config.ts و tauri.conf.json و Cargo.toml و main.rs و native-shell، ويتأكد إنهم متفقين على نفس
// المعرّف والرابط والإصدار، وإن سكربت شاشة الشعار سليم، وإن ملفات الروابط العميقة بتتولد صح.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import { androidAssetLinks, appleAppSiteAssociation } from "./well-known.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOST = "sufra-planet-crm.vercel.app";
const APP_URL = `https://${HOST}/app/`;
const errors = [];
const warnings = [];
const check = (ok, msg) => (ok ? undefined : errors.push(msg));
const read = (p) => readFileSync(join(ROOT, p), "utf8");

/* capacitor.config.ts — Node ≥22.18 strips the types itself; older Node falls back to reading the text */
let cap = null;
try {
  cap = (await import(pathToFileURL(join(ROOT, "capacitor.config.ts")).href)).default;
} catch (e) {
  warnings.push(`capacitor.config.ts not imported (${String(e.message).split("\n")[0]}); checked as text`);
}
const capText = read("capacitor.config.ts");
if (cap) {
  check(cap.appId === "com.sufra.os", `capacitor appId is ${cap.appId}`);
  check(cap.appName === "سُفرة", `capacitor appName is ${cap.appName}`);
  check(cap.webDir === "native-shell", "capacitor webDir must be native-shell");
  check(cap.backgroundColor === "#0d5a53", "capacitor backgroundColor must be #0d5a53");
  check(cap.server?.allowNavigation?.includes(HOST), `allowNavigation must include ${HOST}`);
  check(!cap.server?.url, "server.url must stay unset (the shell redirects; server.url is for live reload)");
  for (const p of ["SplashScreen", "StatusBar", "PushNotifications", "LocalNotifications"]) check(cap.plugins?.[p], `plugins.${p} missing`);
  check(cap.plugins?.StatusBar?.backgroundColor === "#0d5a53", "status bar colour");
} else {
  check(/appId:\s*"com\.sufra\.os"/.test(capText), "capacitor appId");
  check(capText.includes(`APP_HOST = "${HOST}"`), "capacitor host");
}
check(existsSync(join(ROOT, "native-shell/index.html")), "native-shell/index.html missing");

/* the splash pages */
for (const f of ["native-shell/index.html", "desktop-shell/index.html"]) {
  const html = read(f);
  check(html.includes(`var HOST = "${HOST}"`), `${f}: redirect host`);
  check(html.includes(`rel="preconnect" href="https://${HOST}"`), `${f}: preconnect`);
  check(/<html lang="ar" dir="rtl">/.test(html), `${f}: Arabic RTL`);
  check(html.includes('class="mark"') && (html.match(/<circle /g) || []).length === 4, `${f}: the Sufra mark (4 circles)`);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  check(scripts.length === 1, `${f}: one inline script`);
  for (const s of scripts) {
    try {
      new vm.Script(s);
    } catch (e) {
      errors.push(`${f}: script syntax ${e.message}`);
    }
  }
}

/* tauri */
const tauri = JSON.parse(read("src-tauri/tauri.conf.json"));
const pkg = JSON.parse(read("package.json"));
const cargo = read("src-tauri/Cargo.toml");
const rs = read("src-tauri/src/main.rs");
check(tauri.identifier === "com.sufra.os", "tauri identifier");
check(/^\d+\.\d+\.\d+$/.test(tauri.version), "tauri version x.y.z");
check(tauri.version === pkg.version, `tauri version ${tauri.version} ≠ package.json ${pkg.version}`);
check(cargo.match(/^version = "([^"]+)"/m)?.[1] === tauri.version, "Cargo.toml version ≠ tauri version");
check(existsSync(join(ROOT, "src-tauri", tauri.build.frontendDist, "index.html")), "tauri frontendDist/index.html missing");
check(tauri.plugins?.["deep-link"]?.desktop?.schemes?.includes("sufra"), "tauri deep-link scheme sufra");
for (const t of ["nsis", "msi", "dmg"]) check(tauri.bundle.targets.includes(t), `tauri bundle target ${t}`);
check(rs.includes(`const APP_URL: &str = "${APP_URL}";`) && rs.includes(`const HOST: &str = "${HOST}";`), "main.rs host / APP_URL");
for (const dep of ["tauri-plugin-deep-link", "tauri-plugin-single-instance", "tauri-plugin-opener"]) check(cargo.includes(dep), `Cargo.toml ${dep}`);
const missingIcons = tauri.bundle.icon.filter((i) => !existsSync(join(ROOT, "src-tauri", i)));
if (missingIcons.length) warnings.push(`desktop icons not generated yet (${missingIcons.join(", ")}): run \`npm run assets\``);

/* deep-link files */
const a = appleAppSiteAssociation("ABCDE12345");
check(a.ok && a.json.applinks.details[0].appIDs[0] === "ABCDE12345.com.sufra.os", "AASA appID");
check(!appleAppSiteAssociation("bad").ok, "AASA rejects a bad team id");
const g = androidAssetLinks(Array(32).fill("AB").join(":"));
check(g.ok && g.json[0].target.package_name === "com.sufra.os", "assetlinks package");
check(!androidAssetLinks("12:34").ok, "assetlinks rejects a short fingerprint");

/* scripts in package.json */
for (const s of ["validate", "assets", "app:version", "mobile:add", "mobile:sync", "desktop:build"]) check(pkg.scripts?.[s], `package.json script ${s}`);

for (const w of warnings) console.log("⚠️ ", w);
if (errors.length) {
  for (const e of errors) console.error("❌", e);
  process.exit(1);
}
console.log(`✅ sufra-native configs OK (Capacitor ${cap ? "config imported" : "text"} · Tauri ${tauri.version} · ${HOST})`);
