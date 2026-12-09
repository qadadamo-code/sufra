/** The phone/desktop wrappers (../sufra-native): config validation, deep-link mapping, native platform patching. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appPathFor, nativePlatform, notificationPath } from "./bridge";

const NATIVE = join(__dirname, "../../../../sufra-native");

describe("deep links → in-app paths", () => {
  it("maps sufra:// and universal links", () => {
    expect(appPathFor("sufra://orders/12")).toBe("/app/orders/12");
    expect(appPathFor("sufra://approvals?id=7&act=approve")).toBe("/app/approvals?id=7&act=approve");
    expect(appPathFor("sufra://app/menu/scan")).toBe("/app/menu/scan");
    expect(appPathFor("sufra://")).toBe("/app/");
    expect(appPathFor("https://sufra-planet-crm.vercel.app/app/kitchen#x")).toBe("/app/kitchen#x");
    expect(appPathFor("https://sufra-planet-crm.vercel.app/app")).toBe("/app/");
  });
  it("refuses other hosts and never leaves /app/", () => {
    expect(appPathFor("https://evil.example/app/x")).toBeNull();
    expect(appPathFor("https://sufra-planet-crm.vercel.app/api/menu-read")).toBeNull();
    expect(appPathFor("javascript:alert(1)")).toBeNull();
    expect(appPathFor("not a url")).toBeNull();
    expect(appPathFor("sufra://x/../../../api/secret")).toBe("/app/x/api/secret");
  });
  it("notification taps follow sw.js (url + act)", () => {
    expect(notificationPath({ url: "/app/approvals?id=9" }, "approve")).toBe("/app/approvals?id=9&act=approve");
    expect(notificationPath({ url: "https://sufra-planet-crm.vercel.app/app/queue" })).toBe("/app/queue");
    expect(notificationPath({ url: "/admin" })).toBeNull();
    expect(notificationPath(undefined)).toBeNull();
  });
  it("is inert in a browser", () => {
    expect(nativePlatform()).toBe("");
  });
});

describe("sufra-native configs", () => {
  it("validate.mjs passes (Capacitor, Tauri, shells, versions, well-known)", () => {
    const out = execFileSync(process.execPath, [join(NATIVE, "scripts/validate.mjs")], { encoding: "utf8" });
    expect(out).toContain("sufra-native configs OK");
  });
  it("well-known files have the app id and reject placeholders", async () => {
    const wk = await import(join(NATIVE, "scripts/well-known.mjs"));
    const a = wk.appleAppSiteAssociation("ABCDE12345");
    expect(a.json.applinks.details[0].appIDs).toEqual(["ABCDE12345.com.sufra.os"]);
    expect(a.json.applinks.details[0].components).toContainEqual({ "/": "/app/r/*", exclude: true });
    expect(wk.appleAppSiteAssociation("").ok).toBe(false);
    const fp = Array(32).fill("0A").join(":");
    expect(wk.androidAssetLinks(`${fp}, ${fp.toLowerCase()}`).json[0].target.sha256_cert_fingerprints).toEqual([fp, fp]);
  });
  it("apply-platform.mjs patches a fresh Capacitor project once (idempotent)", () => {
    const root = mkdtempSync(join(tmpdir(), "sufra-native-"));
    try {
      mkdirSync(join(root, "android/app/src/main"), { recursive: true });
      mkdirSync(join(root, "ios/App/App"), { recursive: true });
      mkdirSync(join(root, "ios/App/App.xcodeproj"), { recursive: true });
      writeFileSync(join(root, "android/app/src/main/AndroidManifest.xml"), `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n    <application>\n        <activity android:name=".MainActivity" android:exported="true">\n            <intent-filter>\n                <action android:name="android.intent.action.MAIN" />\n            </intent-filter>\n        </activity>\n    </application>\n    <uses-permission android:name="android.permission.INTERNET" />\n</manifest>\n`);
      writeFileSync(join(root, "ios/App/App/Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n\t<key>CFBundleDevelopmentRegion</key>\n\t<string>en</string>\n</dict>\n</plist>\n`);
      writeFileSync(join(root, "ios/App/App.xcodeproj/project.pbxproj"), `buildSettings = {\n\t\t\t\tINFOPLIST_FILE = App/Info.plist;\n\t\t\t};\nbuildSettings = {\n\t\t\t\tINFOPLIST_FILE = App/Info.plist;\n\t\t\t};\n`);
      const run = () => execFileSync(process.execPath, [join(NATIVE, "scripts/apply-platform.mjs")], { encoding: "utf8", env: { ...process.env, SUFRA_NATIVE_ROOT: root } });
      run();
      const m = readFileSync(join(root, "android/app/src/main/AndroidManifest.xml"), "utf8");
      expect(m).toContain('android:scheme="sufra"');
      expect(m).toContain('android:host="sufra-planet-crm.vercel.app" android:pathPrefix="/app"');
      expect(m).toContain("android.permission.POST_NOTIFICATIONS");
      expect(m).toContain("android.permission.CAMERA");
      const plist = readFileSync(join(root, "ios/App/App/Info.plist"), "utf8");
      for (const k of ["NSCameraUsageDescription", "NSPhotoLibraryUsageDescription", "NSMicrophoneUsageDescription", "CFBundleURLTypes", "remote-notification", "ITSAppUsesNonExemptEncryption"]) expect(plist).toContain(k);
      expect(plist).toContain("<string>ar</string>");
      expect(readFileSync(join(root, "ios/App/App/en.lproj/InfoPlist.strings"), "utf8")).toContain('"NSCameraUsageDescription" = "Sufra uses the camera');
      expect(readFileSync(join(root, "ios/App/App/App.entitlements"), "utf8")).toContain("applinks:sufra-planet-crm.vercel.app");
      expect(readFileSync(join(root, "ios/App/App.xcodeproj/project.pbxproj"), "utf8").match(/CODE_SIGN_ENTITLEMENTS/g)).toHaveLength(2);
      const again = run();
      expect(again).toContain("كله مظبوط من قبل");
      expect(readFileSync(join(root, "android/app/src/main/AndroidManifest.xml"), "utf8")).toBe(m);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
