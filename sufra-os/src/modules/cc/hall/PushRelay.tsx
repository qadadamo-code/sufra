/**
 * تنبيه الزبون والموبايل مقفول (Saqr 2026-11-29). Runs on every signed-in staff device: when a self-service order
 * with a customer push subscription turns ready (a trigger sets ready_at), one device claims it and sends the Web Push.
 * Also makes the restaurant's VAPID keys the first time (they stay in the restaurant's own database).
 */
import { useEffect, useMemo, useRef } from "react";
import { useSession } from "@/auth/session";
import { useLive, useRepo } from "@/data/hooks";
import type { Repo } from "@/data/repo";
import { buildPush, makeVapidKeys, type VapidKeys } from "@/lib/webpush";
import { pickupUrl } from "./setup";

type Client = {
  from(t: string): any; // eslint-disable-line @typescript-eslint/no-explicit-any
  auth: { getSession(): Promise<{ data: { session: { access_token: string } | null } }> };
};
const clientOf = (repo: Repo) => (repo.kind === "local" ? null : ((repo as unknown as { client?: Client }).client ?? null));

const keyCache = new Map<string, Promise<VapidKeys | null>>();
/** the restaurant's keys; made once by the first staff device (insert races: the loser reads the winner's) */
export function vapidKeysOf(repo: Repo, restaurantId: string): Promise<VapidKeys | null> {
  const c = clientOf(repo);
  if (!c) return Promise.resolve(null);
  if (!keyCache.has(restaurantId)) {
    keyCache.set(
      restaurantId,
      (async () => {
        const read = async () => {
          const { data } = await c.from("push_keys").select("public_key, private_jwk").eq("restaurant_id", restaurantId).maybeSingle();
          return data ? ({ publicKey: data.public_key, privateJwk: data.private_jwk } as VapidKeys) : null;
        };
        const have = await read();
        if (have) return have;
        const made = await makeVapidKeys();
        await c.from("push_keys").insert({ restaurant_id: restaurantId, public_key: made.publicKey, private_jwk: made.privateJwk });
        return (await read()) ?? null;
      })().catch(() => (keyCache.delete(restaurantId), null)),
    );
  }
  return keyCache.get(restaurantId)!;
}

export function PushRelay() {
  const repo = useRepo();
  const { restaurant } = useSession();
  const rid = restaurant?.id ?? null;
  const cloud = !!clientOf(repo);
  const since = useMemo(() => new Date(Date.now() - 6 * 3600_000).toISOString(), []);
  const rows = useLive("pickupPush", { gte: { createdAt: since } }, { enabled: cloud && !!rid }).data;
  const due = rows.filter((r) => r.readyAt && !r.notifiedAt);
  const busy = useRef(new Set<string>());

  // make the keys early, so the customer page can subscribe
  useEffect(() => {
    if (cloud && rid) void vapidKeysOf(repo, rid);
  }, [cloud, rid, repo]);

  useEffect(() => {
    const c = clientOf(repo);
    if (!c || !rid) return;
    for (const r of due) {
      if (busy.current.has(r.id)) continue;
      busy.current.add(r.id);
      void (async () => {
        // claim: only one device sends
        const { data: claimed } = await c.from("pickup_push").update({ notified_at: new Date().toISOString() }).eq("id", r.id).is("notified_at", null).select("id");
        if (!claimed?.length) return;
        try {
          const [keys, order, session] = await Promise.all([vapidKeysOf(repo, rid), repo.get("orders", r.orderId), c.auth.getSession()]);
          if (!keys || !session.data.session) throw new Error("no_keys");
          const n = order?.number ?? "";
          const msg = await buildPush(r.sub, { title: `طلبك رقم ${n} جاهز 🔔`, body: order?.pager ? `اتفضل استلمه (بيجر ${order.pager})` : "اتفضل استلمه من الاستلام", url: pickupUrl(r.orderId), tag: `pickup-${r.orderId}` }, keys, location.origin);
          const res = await fetch("/api/push-relay", {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${session.data.session.access_token}` },
            body: JSON.stringify(msg),
          });
          const out = (await res.json().catch(() => null)) as { status?: number; detail?: string } | null;
          if (!res.ok || !out || (out.status ?? 0) >= 300) throw new Error(`push ${res.status}/${out?.status ?? "?"} ${out?.detail ?? ""}`.trim());
        } catch (e) {
          await c.from("pickup_push").update({ error: String((e as Error).message).slice(0, 300) }).eq("id", r.id);
        }
      })();
    }
  }, [due.map((r) => r.id).join(","), rid]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
