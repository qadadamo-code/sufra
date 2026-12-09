/**
 * Inside the سُفرة phone apps (sufra-native: Capacitor shell around this live site). Loaded only when the Capacitor bridge
 * is on the page (`window.Capacitor`), so the browser / PWA never runs or downloads any of it, and nothing here imports
 * `@capacitor/*` — the plugins are reached through the bridge the app injects.
 *
 *  • deep links: `sufra://orders/12` and https://<host>/app/orders/12 (universal / app links) open that page in the SPA
 *  • Android back button: back in the app's history, or leave the app on the first page
 *  • push: the device token (FCM on Android, APNs on iOS) is kept and announced (`sufra:native-push-token`) for the
 *    server relay (sufra-native/README → Push); a push that arrives while the app is open is shown as a local
 *    notification, and its «موافقة / رفض» buttons do what the web push buttons do in sw.js: open the request with
 *    `?act=approve|decline`, which ApprovalsPage answers with the signed-in staff's rights.
 */
export const APP_HOST = "sufra-planet-crm.vercel.app";
const TOKEN_KEY = "sufra-os.native-push";

type Listener = { remove(): Promise<void> | void };
interface Plugin { addListener(ev: string, cb: (e: any) => void): Promise<Listener> | Listener; [k: string]: any } // eslint-disable-line @typescript-eslint/no-explicit-any
interface CapLike { isNativePlatform?(): boolean; getPlatform?(): string; isPluginAvailable?(n: string): boolean; Plugins?: Record<string, Plugin | undefined> }

const cap = (): CapLike | null => (typeof window === "undefined" ? null : ((window as unknown as { Capacitor?: CapLike }).Capacitor ?? null));
export const nativePlatform = (): "android" | "ios" | "" => {
  try {
    const c = cap();
    if (!c?.isNativePlatform?.()) return "";
    const p = c.getPlatform?.();
    return p === "android" || p === "ios" ? p : "";
  } catch {
    return "";
  }
};
const plugin = (name: string): Plugin | null => {
  const c = cap();
  return c?.isPluginAvailable?.(name) === false ? null : (c?.Plugins?.[name] ?? null);
};

/** `sufra://…` or a link to this site → the in-app path (/app/…), or null for anything else. Pure: tested. */
export function appPathFor(link: string, base = "/app/"): string | null {
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return null;
  }
  let path: string;
  if (u.protocol === "sufra:") path = `${u.host ? `${u.host}/` : ""}${u.pathname.replace(/^\/+/, "")}`.replace(/^app(\/|$)/, "");
  else if (u.protocol === "https:" && u.hostname === APP_HOST && (u.pathname === "/app" || u.pathname.startsWith("/app/"))) path = u.pathname.replace(/^\/app\/?/, "");
  else return null;
  const clean = path.split("/").filter((s) => s && s !== "." && s !== "..").map((s) => s.replace(/[^\w\-.~%]/g, "")).join("/");
  return `${base}${clean}${u.search}${u.hash}`;
}

/** in-app navigation without a reload: react-router listens to popstate */
function go(path: string | null) {
  if (!path) return;
  if (`${location.pathname}${location.search}` === path) return;
  history.pushState({}, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

/** the notification's page, with the approval answer when a button was pressed (same contract as sw.js) */
export function notificationPath(data: Record<string, unknown> | undefined, action?: string): string | null {
  const url = typeof data?.url === "string" ? data.url : null;
  const path = url ? (url.startsWith("/") ? url : appPathFor(url)) : null;
  if (!path || !path.startsWith("/app/")) return null;
  return action === "approve" || action === "decline" ? `${path}${path.includes("?") ? "&" : "?"}act=${action}` : path;
}

export function nativePushToken(): { token: string; platform: string } | null {
  try {
    return JSON.parse(localStorage.getItem(TOKEN_KEY) ?? "null");
  } catch {
    return null;
  }
}

let started = false;
let nextLocalId = 1;

/** wires deep links, back button and push listeners; safe to call more than once */
export async function startNativeBridge(): Promise<void> {
  if (started || !nativePlatform()) return;
  started = true;
  const App = plugin("App");
  if (App) {
    await App.addListener("appUrlOpen", (e: { url?: string }) => go(appPathFor(String(e?.url ?? ""))));
    if (nativePlatform() === "android") await App.addListener("backButton", (e: { canGoBack?: boolean }) => (e?.canGoBack && history.length > 1 ? history.back() : App.exitApp?.()));
  }
  const Local = plugin("LocalNotifications");
  if (Local) {
    try {
      await Local.registerActionTypes?.({ types: [{ id: "approval", actions: [{ id: "approve", title: "✅ موافقة", foreground: true }, { id: "decline", title: "❌ رفض", foreground: true, destructive: true }] }] });
    } catch {
      /* older plugin */
    }
    await Local.addListener("localNotificationActionPerformed", (e: { actionId?: string; notification?: { extra?: Record<string, unknown> } }) => go(notificationPath(e?.notification?.extra, e?.actionId)));
  }
  const Push = plugin("PushNotifications");
  if (!Push) return;
  await Push.addListener("registration", (t: { value?: string }) => {
    const token = String(t?.value ?? "");
    if (!token) return;
    try {
      localStorage.setItem(TOKEN_KEY, JSON.stringify({ token, platform: nativePlatform() }));
    } catch {
      /* private */
    }
    window.dispatchEvent(new CustomEvent("sufra:native-push-token", { detail: { token, platform: nativePlatform() } }));
  });
  // open app: the system shows nothing for a push, so it is shown as a local notification (with the approval buttons)
  await Push.addListener("pushNotificationReceived", (n: { title?: string; body?: string; data?: Record<string, unknown> }) => {
    const data = n?.data ?? {};
    void Local?.schedule?.({ notifications: [{ id: nextLocalId++, title: n?.title ?? String(data.title ?? "سُفرة"), body: n?.body ?? String(data.body ?? ""), extra: data, actionTypeId: data.approval ? "approval" : undefined }] });
  });
  // a tap on the notification (or its button on iOS, category "approval") → the page
  await Push.addListener("pushNotificationActionPerformed", (a: { actionId?: string; notification?: { data?: Record<string, unknown> } }) => go(notificationPath(a?.notification?.data, a?.actionId)));
  if (nativePlatform() === "android") {
    try {
      await Push.createChannel?.({ id: "sufra-alerts", name: "تنبيهات سُفرة", description: "الطلبات الجاهزة والموافقات واللاسلكي", importance: 5, visibility: 1, vibration: true });
    } catch {
      /* Android < 8 */
    }
  }
  try {
    const p = await Push.checkPermissions?.();
    if (p?.receive === "granted") await Push.register?.();
  } catch {
    /* not configured (no google-services.json): the app keeps working without push */
  }
}

/** from a button the staff presses: asks for permission and registers this device for push */
export async function enableNativePush(): Promise<boolean> {
  const Push = plugin("PushNotifications");
  if (!Push || !nativePlatform()) return false;
  try {
    await startNativeBridge();
    const r = await Push.requestPermissions?.();
    if (r?.receive !== "granted") return false;
    await Push.register?.();
    return true;
  } catch {
    return false;
  }
}
