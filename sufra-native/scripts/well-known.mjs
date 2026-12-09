#!/usr/bin/env node
// 🔗 ملفات ربط التطبيقات بالنطاق (Universal Links على iOS · App Links على أندرويد) — `npm run well-known`
//
//   APPLE_TEAM_ID=ABCDE12345 ANDROID_CERT_SHA256=AA:BB:…(32 بايت، أكتر من بصمة بفاصلة) npm run well-known
//
// بيكتب well-known/apple-app-site-association و well-known/assetlinks.json. لازم يتنشروا على
//   https://sufra-planet-crm.vercel.app/.well-known/apple-app-site-association   (Content-Type: application/json، من غير تحويل)
//   https://sufra-planet-crm.vercel.app/.well-known/assetlinks.json
// (انسخهم لـ sufra-web/public/.well-known/ — شوف README ← «الروابط العميقة»). من غير القيم الحقيقية بيكتب قوالب فيها PLACEHOLDER.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const APP_ID = "com.sufra.os";
/** only the staff app opens in the app: guest pages (/app/r/…), files and the API stay in the browser */
export const EXCLUDE = ["/app/assets/*", "/app/r/*", "/app/p/*", "/api/*"];

export function appleAppSiteAssociation(teamId) {
  const team = String(teamId || "").trim();
  const ok = /^[A-Z0-9]{10}$/.test(team);
  const appID = `${ok ? team : "TEAMID_PLACEHOLDER"}.${APP_ID}`;
  return {
    ok,
    json: {
      applinks: { details: [{ appIDs: [appID], components: [...EXCLUDE.map((p) => ({ "/": p, exclude: true })), { "/": "/app/*" }, { "/": "/app" }] }] },
      webcredentials: { apps: [appID] },
    },
  };
}

export function androidAssetLinks(sha256) {
  const prints = String(sha256 || "").split(",").map((s) => s.trim().toUpperCase()).filter((s) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(s));
  return {
    ok: prints.length > 0,
    json: [{ relation: ["delegate_permission/common.handle_all_urls", "delegate_permission/common.get_login_creds"], target: { namespace: "android_app", package_name: APP_ID, sha256_cert_fingerprints: prints.length ? prints : ["SHA256_PLACEHOLDER"] } }],
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const OUT = join(dirname(fileURLToPath(import.meta.url)), "../well-known");
  mkdirSync(OUT, { recursive: true });
  const a = appleAppSiteAssociation(process.env.APPLE_TEAM_ID);
  const g = androidAssetLinks(process.env.ANDROID_CERT_SHA256);
  writeFileSync(join(OUT, "apple-app-site-association"), JSON.stringify(a.json, null, 2) + "\n");
  writeFileSync(join(OUT, "assetlinks.json"), JSON.stringify(g.json, null, 2) + "\n");
  console.log(`${a.ok ? "✅" : "⚠️ APPLE_TEAM_ID ناقص/غلط (10 حروف وأرقام كابيتال) —"} apple-app-site-association`);
  console.log(`${g.ok ? "✅" : "⚠️ ANDROID_CERT_SHA256 ناقص (Play Console ← Test and release ← App integrity ← App signing) —"} assetlinks.json`);
  console.log(`→ ${OUT}`);
}
