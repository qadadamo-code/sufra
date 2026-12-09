import type { CapacitorConfig } from "@capacitor/cli";

/**
 * سُفرة على أندرويد وiOS — غلاف رفيع حول النسخة الحية (https://sufra-planet-crm.vercel.app/app/).
 * التطبيق نفسه ما فيهوش بيانات ولا شاشات: بيرسم شعار سُفرة من `native-shell/index.html` ويحوّل للنظام المنشور،
 * فأي نشر على Vercel يوصل للتطبيقات فوراً من غير تحديث من المتجر.
 *
 * ⚠️ أي تعديل هنا إعداد أصلي: يسري بعد `npm run mobile:sync` وبناء جديد من Android Studio / Xcode، مش مع نشر الويب.
 */
export const APP_HOST = "sufra-planet-crm.vercel.app";
export const APP_URL = `https://${APP_HOST}/app/`;
export const BRAND = "#0d5a53";

const config: CapacitorConfig = {
  appId: "com.sufra.os",
  appName: "سُفرة",
  webDir: "native-shell",
  // لون WebView قبل أول رسم = خلفية شاشة الشعار، فمفيش ومضة بيضا عند الفتح
  backgroundColor: BRAND,
  // the live site may be opened inside the app (the Capacitor bridge is injected there too: push, deep links, status bar)
  server: {
    allowNavigation: [APP_HOST],
    androidScheme: "https",
  },
  // the web app knows it runs inside the app (and which version) from the user agent
  appendUserAgent: "SufraNative/1",
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  ios: {
    contentInset: "never",
    scheme: "Sufra",
    limitsNavigationsToAppBoundDomains: false,
    // pull-to-refresh / swipe-back are handled by the web app
    allowsLinkPreview: false,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 600,
      launchAutoHide: true,
      launchFadeOutDuration: 200,
      backgroundColor: BRAND,
      androidScaleType: "CENTER_INSIDE",
      showSpinner: false,
      splashFullScreen: false,
      splashImmersive: false,
    },
    StatusBar: {
      style: "DARK",
      backgroundColor: BRAND,
      overlaysWebView: false,
    },
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"],
    },
    LocalNotifications: {
      smallIcon: "ic_stat_sufra",
      iconColor: BRAND,
    },
  },
};

export default config;
