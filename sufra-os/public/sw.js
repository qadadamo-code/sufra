/* Sufra OS service worker: app shell offline, static assets cache-first. Data lives in IndexedDB / Supabase. */
const VERSION = "sufra-os-v1"; // 2026-12-08: approvals ring with sound and open /approvals // v2 2026-11-29: push; v3 2026-12-03: radio push
const SHELL = "/app/index.html";
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll([SHELL, "/app/manifest.webmanifest", "/app/icons/icon-192.png"])).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("message", (e) => {
  if (e.data === "skip-waiting") self.skipWaiting();
  // موافقة من الإشعار: the open app hands its sign-in to the worker so a notification button can answer
  // security 2026-12-12: sign-out drops the worker's copy of the sign-in
  if (e.data && e.data.type === "sb-auth-clear") return e.waitUntil(caches.delete("sw-auth"));
  if (e.data && e.data.type === "sb-auth") e.waitUntil(caches.open("sw-auth").then((c) => c.put("/__sb-auth", new Response(JSON.stringify(e.data)))));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || !url.pathname.startsWith("/app/")) return;
  // Pages: network first so updates show immediately; offline → cached shell.
  if (req.mode === "navigate") {
    e.respondWith(fetch(req).then((res) => { if (res.ok && res.type === "basic") { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(SHELL, copy)); } return res; }).catch(() => caches.match(SHELL)));
    return;
  }
  // Hashed assets, icons, images: cache first.
  if (/\/app\/(assets|icons|img)\//.test(url.pathname)) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)).then(trim); } return res; })));
  }
});
// Every update of the app brings new file names; without a limit the old ones piled up on the device forever.
// Keep the newest files only (the cache lists entries oldest first).
const MAX_FILES = 600; // a little over one whole build (about 420 files)
let trimming = false;
function trim() {
  if (trimming) return;
  trimming = true;
  caches.open(VERSION).then((c) => c.keys().then((keys) => {
    const files = keys.filter((k) => /\/app\/(assets|icons|img)\//.test(new URL(k.url).pathname));
    return Promise.all(files.slice(0, Math.max(0, files.length - MAX_FILES)).map((k) => c.delete(k)));
  })).finally(() => { trimming = false; });
}
self.addEventListener("activate", () => trim());
// اللاسلكي (2026-11-25): a tap on a radio notification opens the radio screen of the app
function openUrl(url) {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) if (c.url.startsWith(self.registration.scope) && "focus" in c) return c.navigate(url).then((w) => (w || c).focus()).catch(() => c.focus());
    return self.clients.openWindow(url);
  });
}
/** زرار «موافقة» / «رفض» في الإشعار نفسه: answers the request with the app's sign-in; false = open the app instead */
async function decide(d, action) {
  const hit = await (await caches.open("sw-auth")).match("/__sb-auth");
  if (!hit) return false;
  const a = await hit.json();
  if (!a.url || !a.key || !a.token) return false;
  const h = { apikey: a.key, authorization: "Bearer " + a.token, "content-type": "application/json" };
  // the request and who answers, read together
  const [rows, ms] = await Promise.all([
    fetch(a.url + "/rest/v1/staff_requests?id=eq." + d.approval.id + "&select=id,status,data,restaurant_id", { headers: h }).then((r) => r.json()),
    fetch(a.url + "/rest/v1/memberships?id=eq." + d.approval.member + "&select=id,name,role", { headers: h }).then((r) => r.json()),
  ]);
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return false;
  if (row.status !== "pending") {
    await self.registration.showNotification("الطلب اتقفل قبل كده", { body: row.status === "approved" ? "حد وافق عليه" : row.status === "declined" ? "حد رفضه" : "اتلغى", tag: "approval-" + row.id, silent: true });
    return true;
  }
  const m = Array.isArray(ms) ? ms[0] : null;
  if (!m) return false;
  const now = new Date().toISOString();
  const data = action === "approve" ? Object.assign({}, row.data, { approvedBy: { id: m.id, name: m.name, role: m.role }, decidedBy: m.name, decidedAt: now, fromNotification: true }) : Object.assign({}, row.data, { decidedBy: m.name, decidedAt: now, fromNotification: true });
  const res = await fetch(a.url + "/rest/v1/staff_requests?id=eq." + row.id + "&status=eq.pending", { method: "PATCH", headers: Object.assign({ prefer: "return=representation" }, h), body: JSON.stringify({ status: action === "approve" ? "approved" : "declined", data }) });
  if (!res.ok) return false;
  const out = await res.json().catch(() => []);
  if (!Array.isArray(out) || !out.length) return false;
  const act = row.data && row.data.action && row.data.action.kind ? row.data.action.kind : "action";
  fetch(a.url + "/rest/v1/audit_log", { method: "POST", headers: h, body: JSON.stringify({ restaurant_id: row.restaurant_id, actor_id: m.id, action: action === "approve" ? "approval." + act : "approval.declined", entity: "approval", data: { action: row.data.action, label: row.data.label, remote: true, notification: true, requestedBy: row.data.by, reason: row.data.reason } }) }).catch(() => undefined);
  await self.registration.showNotification(action === "approve" ? "✅ اتوافق على الطلب" : "❌ اترفض الطلب", { body: (row.data && row.data.label) || "", tag: "approval-" + row.id, silent: true });
  return true;
}
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const nd = e.notification.data || {};
  if ((e.action === "approve" || e.action === "decline") && nd.approval) {
    e.waitUntil(decide(nd, e.action).catch(() => false).then((ok) => (ok ? undefined : openUrl((nd.url || self.registration.scope) + (String(nd.url || "").includes("?") ? "&" : "?") + "act=" + e.action))));
    return;
  }
  const url = nd.url || self.registration.scope;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) if (c.url.startsWith(self.registration.scope) && "focus" in c) return c.navigate(url).then((w) => (w || c).focus()).catch(() => c.focus());
      return self.clients.openWindow(url);
    }),
  );
});
// تنبيه الزبون والموبايل مقفول: Web Push from the restaurant when the order is ready
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { title: e.data ? e.data.text() : "" }; }
  const title = d.title || "طلبك جاهز";
  // اللاسلكي: the open screen already rang and showed it
  const radio = String(d.tag || "").startsWith("radio-");
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    if (radio && list.some((c) => c.visibilityState === "visible")) return;
    return self.registration.showNotification(title, {
    body: d.body || "",
    tag: d.tag || "pickup",
    renotify: true,
    silent: false,
    requireInteraction: true,
    vibrate: [500, 200, 500, 200, 800, 200, 500],
    icon: "/app/icons/icon-192.png",
    badge: "/app/icons/icon-192.png",
    data: { url: d.url || self.registration.scope, approval: d.approval || null },
    actions: d.approval ? [{ action: "approve", title: "✅ موافقة" }, { action: "decline", title: "❌ رفض" }] : [],
    });
  }));
});
