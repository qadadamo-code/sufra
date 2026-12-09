#!/usr/bin/env node
// 🎨 أيقونات وشاشات بدء سُفرة لكل المنصات من شعار التطبيق — `npm run assets`
//
// المصدر: `../sufra-os/public/icons/app-icon.svg` (نفس أيقونة الـPWA). يكتب:
//   • resources/icon-1024.png         أيقونة مربعة بلا شفافية (App Store يرفض الشفافة) — مصدر `tauri icon` كمان
//   • resources/icon-foreground.png   الشعار وحده على خلفية شفافة داخل المنطقة الآمنة (أيقونة أندرويد التكيّفية)
//   • resources/splash-2732.png       شاشة البدء: الشعار في النص على لون سُفرة
//   • src-tauri/icons/*               عن طريق `tauri icon` (ico · icns · png) — لو @tauri-apps/cli متثبت
//   • android/… و ios/…              بنفس أسماء ومقاسات ملفات Capacitor الافتراضية، لو المجلدات موجودة (بعد `cap add`)
// أعد تشغيله لو الشعار اتغيّر، وبعدين `npm run mobile:sync`.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "../sufra-os/public/icons/app-icon.svg");
const BG = "#0d5a53";
const OUT = join(ROOT, "resources");

let sharp;
try {
  sharp = (await import("sharp")).default;
} catch {
  console.error("❌ sharp مش متثبت: شغّل `npm install` في sufra-native الأول.");
  process.exit(1);
}

const icon = readFileSync(SRC);
// the mark alone (same geometry as app-icon.svg), for the adaptive foreground, the splash and the notification icon
const mark = (fill = true) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${fill
    ? '<circle cx="32" cy="32" r="29" fill="#a8700c"/><circle cx="32" cy="32" r="22.5" fill="none" stroke="#f4e3bf" stroke-width="2.4"/><circle cx="32" cy="32" r="16" fill="#f7f3ea"/><circle cx="38" cy="27" r="5" fill="#0d5a53"/>'
    : '<circle cx="32" cy="32" r="29" fill="#fff"/><circle cx="32" cy="32" r="22.5" fill="none" stroke="#000" stroke-width="2.4"/><circle cx="38" cy="27" r="5" fill="#000"/>'}</svg>`);

const square = (size) => sharp(icon, { density: 384 }).resize(size, size).flatten({ background: BG }).png().toBuffer();
const round = async (size) => {
  const mask = Buffer.from(`<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/></svg>`);
  return sharp(await square(size)).ensureAlpha().composite([{ input: mask, blend: "dest-in" }]).png().toBuffer();
};
/** adaptive foreground: 108dp canvas, the mark inside the 66dp safe zone */
const foreground = async (size) => {
  const s = Math.round(size * 0.6);
  const m = await sharp(mark(), { density: 384 }).resize(s, s).png().toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: m, left: Math.round((size - s) / 2), top: Math.round((size - s) / 2) }]).png().toBuffer();
};
/** Android status-bar icon: white silhouette on transparent (Android tints it) */
const statIcon = async (size) => {
  const m = await sharp(mark(false), { density: 384 }).resize(size, size).png().toBuffer();
  // white where the mark is light, transparent where it is dark → a ring + dot cut-out
  return sharp(m).ensureAlpha().extractChannel(0).toColourspace("b-w").toBuffer().then((alpha) =>
    sharp({ create: { width: size, height: size, channels: 3, background: "#ffffff" } }).joinChannel(alpha).png().toBuffer());
};
const splash = async (w, h) => {
  const s = Math.round(Math.min(w, h) * 0.3);
  const m = await sharp(mark(), { density: 384 }).resize(s, s).png().toBuffer();
  return sharp({ create: { width: w, height: h, channels: 3, background: BG } }).composite([{ input: m, left: Math.round((w - s) / 2), top: Math.round((h - s) / 2) }]).png().toBuffer();
};

let n = 0;
const put = (path, buf) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, buf);
  n++;
};

put(join(OUT, "icon-1024.png"), await square(1024));
put(join(OUT, "icon-foreground.png"), await foreground(1024));
put(join(OUT, "splash-2732.png"), await splash(2732, 2732));

// ── Tauri (Windows .ico, macOS .icns, PNGs) ──
const tauri = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["--no-install", "tauri", "icon", join(OUT, "icon-1024.png"), "-o", join(ROOT, "src-tauri/icons")], { cwd: ROOT, stdio: "inherit" });
// `tauri icon` also writes Tauri-mobile icon sets: the phones use Capacitor, so those go
for (const d of ["android", "ios"]) rmSync(join(ROOT, "src-tauri/icons", d), { recursive: true, force: true });
if (tauri.status !== 0) console.warn("⚠️ `tauri icon` ما اشتغلش (محتاج @tauri-apps/cli). أيقونات سطح المكتب ما اتعملتش.");

// ── Android ──
const RES = join(ROOT, "android/app/src/main/res");
if (existsSync(RES)) {
  const DENS = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
  for (const [d, k] of Object.entries(DENS)) {
    put(join(RES, `mipmap-${d}/ic_launcher.png`), await square(Math.round(48 * k)));
    put(join(RES, `mipmap-${d}/ic_launcher_round.png`), await round(Math.round(48 * k)));
    put(join(RES, `mipmap-${d}/ic_launcher_foreground.png`), await foreground(Math.round(108 * k)));
    put(join(RES, `drawable-${d}/ic_stat_sufra.png`), await statIcon(Math.round(24 * k)));
  }
  put(join(RES, "values/ic_launcher_background.xml"), Buffer.from(`<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BG.toUpperCase()}</color>\n</resources>\n`));
  for (const dir of readdirSync(RES).filter((x) => x.startsWith("drawable"))) {
    const p = join(RES, dir, "splash.png");
    if (!existsSync(p)) continue;
    const { width, height } = await sharp(p).metadata();
    put(p, await splash(width, height));
  }
} else console.log("ℹ️ مفيش android/ لسه (`npm run mobile:add`): اتعملت ملفات resources/ بس.");

// ── iOS ──
const IOS = join(ROOT, "ios/App/App/Assets.xcassets");
if (existsSync(IOS)) {
  put(join(IOS, "AppIcon.appiconset/AppIcon-512@2x.png"), await square(1024));
  for (const f of ["splash-2732x2732.png", "splash-2732x2732-1.png", "splash-2732x2732-2.png"]) {
    const p = join(IOS, "Splash.imageset", f);
    if (existsSync(p)) put(p, await splash(2732, 2732));
  }
} else console.log("ℹ️ مفيش ios/ لسه (`npm run mobile:add`، على ماك).");

console.log(`✅ ${n} ملف`);
