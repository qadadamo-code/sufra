/**
 * Kitchen voice alerts (spec 3.5–3.7): late tickets and rush, with repeat buckets, dedupe and quiet hours. Pure.
 */
import type { Dialect } from "@/data/voiceTypes";
import { dialectInfo } from "./dialects";

export interface KOrder {
  id: string;
  number: number;
  status: string;
  branchId?: string;
}
export interface KItem {
  orderId: string;
  status: string;
  firedAt: string | null;
  readyAt?: string | null;
}

export interface KitchenCfg {
  lateMin: number;
  rushThreshold: number;
  repeatMin: number;
  quietFrom: string;
  quietTo: string;
  /** minutes window for rush counting */
  rushWindowMin?: number;
}

export type KitchenAlert =
  | { kind: "late"; key: string; orderId: string; number: number; minutes: number; text: string }
  | { kind: "rush"; key: string; count: number; text: string };

const hm = (s: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** inside quiet hours? supports windows that cross midnight (23:00–06:00) */
export function inQuiet(now: Date, from: string, to: string): boolean {
  const a = hm(from);
  const b = hm(to);
  if (a === null || b === null || a === b) return false;
  const m = now.getHours() * 60 + now.getMinutes();
  return a < b ? m >= a && m < b : m >= a || m < b;
}

const LIVE = new Set(["sent", "preparing"]);

/** minutes each open ticket has been in the kitchen (first fire → now), for tickets not all ready */
export function ticketAges(orders: KOrder[], items: KItem[], now: number): { order: KOrder; minutes: number; firedAt: number }[] {
  const byOrder = new Map<string, KItem[]>();
  for (const i of items) {
    if (!byOrder.has(i.orderId)) byOrder.set(i.orderId, []);
    byOrder.get(i.orderId)!.push(i);
  }
  const out: { order: KOrder; minutes: number; firedAt: number }[] = [];
  for (const o of orders) {
    if (o.status === "void" || o.status === "closed" || o.status === "served") continue;
    const its = (byOrder.get(o.id) ?? []).filter((i) => i.firedAt && i.status !== "void");
    if (!its.length || !its.some((i) => LIVE.has(i.status))) continue;
    const fired = Math.min(...its.map((i) => Date.parse(i.firedAt!)));
    if (!Number.isFinite(fired)) continue;
    out.push({ order: o, minutes: Math.floor((now - fired) / 60_000), firedAt: fired });
  }
  return out.sort((a, b) => b.minutes - a.minutes);
}

export interface RushState {
  on: boolean;
}

/**
 * Alerts to speak now. `spoken` = keys already said (the caller keeps it); a late ticket is said again every
 * `repeatMin` minutes; rush turns on at the threshold and off two tickets below it (hysteresis).
 */
export function kitchenAlerts(orders: KOrder[], items: KItem[], nowDate: Date, cfg: KitchenCfg, dialect: Dialect, spoken: ReadonlySet<string>, rush: RushState = { on: false }): { alerts: KitchenAlert[]; rush: RushState } {
  const now = nowDate.getTime();
  const P = dialectInfo(dialect).phrases;
  const alerts: KitchenAlert[] = [];
  const quiet = inQuiet(nowDate, cfg.quietFrom, cfg.quietTo);
  const ages = ticketAges(orders, items, now);
  for (const a of ages) {
    if (a.minutes < cfg.lateMin) continue;
    const bucket = Math.floor((a.minutes - cfg.lateMin) / Math.max(1, cfg.repeatMin));
    const key = `late:${a.order.id}:${bucket}`;
    if (spoken.has(key)) continue;
    alerts.push({ kind: "late", key, orderId: a.order.id, number: a.order.number, minutes: a.minutes, text: P.late(a.order.number, a.minutes) });
  }
  const win = (cfg.rushWindowMin ?? 10) * 60_000;
  const recent = ages.filter((a) => now - a.firedAt <= win).length;
  let on = rush.on;
  if (!on && recent >= cfg.rushThreshold) {
    on = true;
    const key = `rush:${Math.floor(now / win)}`;
    if (!spoken.has(key)) alerts.push({ kind: "rush", key, count: recent, text: P.rush(recent) });
  } else if (on && recent <= cfg.rushThreshold - 2) on = false;
  return { alerts: quiet ? [] : alerts, rush: { on } };
}
