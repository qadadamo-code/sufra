/**
 * إشعارات الموبايل للموظفين (Saqr 2026-11-29): a waiter / service / host phone subscribes once from its screen; the
 * device that makes a call (the pass, a waiter) sends the push to the phones of that screen, even when they are locked.
 * Same keys and relay as the customer's push (PushRelay.tsx, src/lib/webpush.ts).
 */
import type { Repo } from "@/data/repo";
import { buildPush, unb64u } from "@/lib/webpush";
import { vapidKeysOf } from "./PushRelay";

export type StaffKind = "waiter" | "service" | "host" | "radio";
type Client = {
  from(t: string): any; // eslint-disable-line @typescript-eslint/no-explicit-any
  auth: { getSession(): Promise<{ data: { session: { access_token: string } | null } }> };
};
const clientOf = (repo: Repo) => (repo.kind === "local" ? null : ((repo as unknown as { client?: Client }).client ?? null));

export const pushSupported = () => typeof Notification !== "undefined" && "serviceWorker" in navigator && "PushManager" in window;

/** subscribes this phone to a screen's alerts; returns false when the phone or browser can't */
export async function subscribeStaff(repo: Repo, restaurantId: string, branchId: string | null, memberId: string | null, kind: StaffKind): Promise<boolean> {
  const c = clientOf(repo);
  if (!c || !pushSupported()) return false;
  try {
    const perm = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    if (perm !== "granted") return false;
    const keys = await vapidKeysOf(repo, restaurantId);
    if (!keys) return false;
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => setTimeout(() => r(null), 8000))]);
    if (!reg?.pushManager) return false;
    let sub = await reg.pushManager.getSubscription();
    if (sub) {
      const cur = sub.options?.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
      const want = unb64u(keys.publicKey);
      if (!cur || cur.length !== want.length || cur.some((b, i) => b !== want[i])) (await sub.unsubscribe(), (sub = null));
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(keys.publicKey) as BufferSource });
    const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
    const { error } = await c.from("staff_push").upsert({ restaurant_id: restaurantId, branch_id: branchId, member_id: memberId, kind, endpoint: j.endpoint, sub: { endpoint: j.endpoint, keys: j.keys } }, { onConflict: "endpoint,kind" });
    return !error;
  } catch {
    return false;
  }
}

/** is this phone already subscribed to the screen's alerts */
export async function staffSubscribed(repo: Repo, kind: StaffKind): Promise<boolean> {
  const c = clientOf(repo);
  if (!c || !pushSupported() || Notification.permission !== "granted") return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return false;
    const { data } = await c.from("staff_push").select("id").eq("endpoint", sub.endpoint).eq("kind", kind).limit(1);
    return !!data?.length;
  } catch {
    return false;
  }
}

/** sends a call to every phone of a screen on the branch (never throws) */
export async function notifyStaff(repo: Repo, restaurantId: string, branchId: string | null, kind: StaffKind, msg: { title: string; body: string; url: string; tag: string }): Promise<void> {
  const c = clientOf(repo);
  if (!c) return;
  try {
    const [keys, session, subs] = await Promise.all([vapidKeysOf(repo, restaurantId), c.auth.getSession(), c.from("staff_push").select("id, branch_id, sub").eq("kind", kind)]);
    if (!keys || !session.data.session) return;
    const rows = ((subs.data ?? []) as { id: string; branch_id: string | null; sub: { endpoint: string; keys: { p256dh: string; auth: string } } }[]).filter((r) => !branchId || !r.branch_id || r.branch_id === branchId);
    await Promise.all(
      rows.map(async (r) => {
        const req = await buildPush(r.sub, msg, keys, location.origin);
        const res = await fetch("/api/push-relay", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${session.data.session!.access_token}` }, body: JSON.stringify(req) });
        const out = (await res.json().catch(() => null)) as { gone?: boolean } | null;
        if (out?.gone) await c.from("staff_push").delete().eq("id", r.id);
      }),
    );
  } catch {
    /* the screens still ring on their own */
  }
}

/** لاسلكي والموبايل مقفول (Saqr 2026-12-03): a push to the phones of these members (radio subscriptions only) */
const subsCache = new Map<string, { at: number; data: unknown[] }>();
export async function notifyMembers(repo: Repo, restaurantId: string, memberIds: string[], msg: { title: string; body: string; url: string; tag: string; approvalId?: string }): Promise<void> {
  const c = clientOf(repo);
  if (!c || !memberIds.length) return;
  try {
    // the phones of these members are kept 30 s: the ring re-sends every 3 s without reading them again (Saqr 2026-12-09: faster approvals)
    const ck = memberIds.slice().sort().join(",");
    const hit = subsCache.get(ck);
    const subsQ = hit && Date.now() - hit.at < 30_000 ? Promise.resolve({ data: hit.data }) : c.from("staff_push").select("id, sub, member_id").eq("kind", "radio").in("member_id", memberIds).then((r: { data: unknown[] | null }) => (subsCache.set(ck, { at: Date.now(), data: r.data ?? [] }), r));
    const [keys, session, subs] = await Promise.all([vapidKeysOf(repo, restaurantId), c.auth.getSession(), subsQ]);
    if (!keys || !session.data.session) return;
    await Promise.all(
      ((subs.data ?? []) as { id: string; member_id: string | null; sub: { endpoint: string; keys: { p256dh: string; auth: string } } }[]).map(async (r) => {
        // زرار موافقة / رفض في الإشعار (Saqr 2026-12-08): the phone answers as the member it belongs to
        const { approvalId, ...rest } = msg;
        const req = await buildPush(r.sub, approvalId && r.member_id ? { ...rest, approval: { id: approvalId, member: r.member_id } } : rest, keys, location.origin);
        const res = await fetch("/api/push-relay", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${session.data.session!.access_token}` }, body: JSON.stringify(req) });
        const out = (await res.json().catch(() => null)) as { gone?: boolean } | null;
        if (out?.gone) (subsCache.delete(ck), await c.from("staff_push").delete().eq("id", r.id));
      }),
    );
  } catch {
    /* the open screens still ring on their own */
  }
}
