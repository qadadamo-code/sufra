/**
 * الطبقة الذكية — cash-variance anomalies, par levels learnt from consumption, expiry-driven menu pushes, food-cost
 * drift, and the fraud pattern "repeated voids then a cash shortage". Each returns plain rows; `smartAlerts` turns them
 * into SmartAlert cards for the dashboard and the daily digest.
 */
import type { Batch, DrawerSession, Pt, Recipe, SmartAlert, StoreItem } from "@/data/backOfficeTypes";
import { countTotal, expectedCash } from "./cash";
import { daysBetween, stats } from "./money";

const sessionDiff = (s: DrawerSession) => (s.counted ? countTotal(s.counted) - expectedCash(s) : null);

/**
 * A session whose difference is far from the branch's normal (|z| ≥ zLimit over all counted sessions) or a cashier
 * short beyond the tolerance in ≥ 3 of their last 5 sessions.
 */
export function cashAnomalies(sessions: readonly DrawerSession[], zLimit: number, tolerance: Pt = 1000) {
  const counted = sessions.filter((s) => s.counted);
  const diffs = counted.map((s) => sessionDiff(s)!);
  const { mean, sd } = stats(diffs);
  const outliers = counted.map((s) => ({ s, diff: sessionDiff(s)!, z: sd ? (sessionDiff(s)! - mean) / sd : 0 })).filter((x) => Math.abs(x.z) >= zLimit && x.diff !== 0);
  const byCashier = new Map<string, DrawerSession[]>();
  for (const s of counted) byCashier.set(s.cashierId, [...(byCashier.get(s.cashierId) ?? []), s]);
  const repeat = [...byCashier.entries()]
    .map(([cashierId, ss]) => {
      const last5 = [...ss].sort((a, b) => b.openedAt.localeCompare(a.openedAt)).slice(0, 5);
      return { cashierId, shorts: last5.filter((s) => sessionDiff(s)! < -tolerance).length, total: last5.reduce((a, s) => a + sessionDiff(s)!, 0) };
    })
    .filter((x) => x.shorts >= 3);
  return { outliers: outliers.map((o) => ({ sessionId: o.s.id, cashierId: o.s.cashierId, diff: o.diff, z: o.z })), repeat };
}

const Z: Record<string, number> = { "90": 1.28, "95": 1.65, "98": 2.05 };

/**
 * Par suggestion from daily consumption: par = average × (lead + cover days) + z × sd × √lead (safety stock);
 * reorder point = average × lead + safety stock. Needs ≥ 7 days of history.
 */
export function suggestPar(daily: readonly number[], o: { leadDays: number; coverDays: number; serviceLevel: "90" | "95" | "98" }): { par: number; reorderPoint: number; safety: number; avg: number } | null {
  if (daily.length < 7) return null;
  const { mean, sd } = stats(daily);
  const safety = Z[o.serviceLevel] * sd * Math.sqrt(o.leadDays);
  return { par: Math.ceil(mean * (o.leadDays + o.coverDays) + safety), reorderPoint: Math.ceil(mean * o.leadDays + safety), safety: Math.ceil(safety), avg: mean };
}

/** Dishes to push (specials, upsell, waiter script) because they use stock that expires soon, ranked by value at risk. */
export function expiryPush(batches: readonly Batch[], items: readonly StoreItem[], recipes: readonly Recipe[], today: string, withinDays: number) {
  const risky = new Map<string, { qty: number; value: number; days: number }>();
  for (const b of batches) {
    if (!b.expiresAt || b.qty <= 0) continue;
    const d = daysBetween(today, b.expiresAt.slice(0, 10));
    if (d < 0 || d > withinDays) continue;
    const r = risky.get(b.itemId) ?? { qty: 0, value: 0, days: d };
    r.qty += b.qty; r.value += b.qty * b.unitCost; r.days = Math.min(r.days, d);
    risky.set(b.itemId, r);
  }
  const subUsing = (rid: string, seen: string[] = []): Set<string> => {
    const r = recipes.find((x) => x.id === rid);
    const s = new Set<string>();
    if (!r || seen.includes(rid)) return s;
    for (const l of r.lines) {
      if (l.ref.kind === "item") s.add(l.ref.id);
      else for (const x of subUsing(l.ref.id, [...seen, rid])) s.add(x);
    }
    return s;
  };
  return recipes
    .filter((r) => !r.sub)
    .map((r) => {
      const uses = [...subUsing(r.id)].filter((i) => risky.has(i));
      const value = uses.reduce((a, i) => a + risky.get(i)!.value, 0);
      return { recipeId: r.id, name: r.name, items: uses.map((i) => ({ itemId: i, name: items.find((x) => x.id === i)?.name, ...risky.get(i)! })), valueAtRisk: Math.round(value), soonest: uses.length ? Math.min(...uses.map((i) => risky.get(i)!.days)) : null };
    })
    .filter((x) => x.items.length)
    .sort((a, b) => (a.soonest ?? 99) - (b.soonest ?? 99) || b.valueAtRisk - a.valueAtRisk);
}

/** dishes whose portion cost rose more than `pct` against the reference (last month / the price-setting cost) */
export function foodCostDrift(rows: readonly { recipeId: string; before: Pt; after: Pt; price: Pt }[], pct: number, vatRate: number) {
  return rows
    .map((r) => ({ ...r, deltaPct: r.before ? ((r.after - r.before) / r.before) * 100 : 0, fcBefore: (r.before / (r.price / (1 + vatRate))) * 100, fcAfter: (r.after / (r.price / (1 + vatRate))) * 100 }))
    .filter((r) => r.deltaPct > pct)
    .sort((a, b) => b.deltaPct - a.deltaPct);
}

/**
 * Fraud pattern: sessions where the cashier voided ≥ `voids` items and the drawer still came up short. Flag a cashier
 * when that happened in ≥ `repeats` sessions — voiding a paid cash item and pocketing it is the classic till fraud.
 */
export function voidThenShort(sessions: readonly DrawerSession[], o: { voids: number; repeats: number }) {
  const hits = new Map<string, { sessions: string[]; short: Pt; voids: number }>();
  for (const s of sessions) {
    const d = sessionDiff(s);
    if (d === null || d >= 0 || (s.voids ?? 0) < o.voids) continue;
    const h = hits.get(s.cashierId) ?? { sessions: [], short: 0, voids: 0 };
    h.sessions.push(s.id); h.short += d; h.voids += s.voids ?? 0;
    hits.set(s.cashierId, h);
  }
  return [...hits.entries()].filter(([, h]) => h.sessions.length >= o.repeats).map(([cashierId, h]) => ({ cashierId, ...h }));
}

/** gather every smart rule into alert cards */
export function smartAlerts(x: {
  cash: ReturnType<typeof cashAnomalies>; fraud: ReturnType<typeof voidThenShort>; drift: ReturnType<typeof foodCostDrift>;
  expiry: ReturnType<typeof expiryPush>; par: { itemId: string; name: string; current: number; suggested: number }[];
  extra?: SmartAlert[];
}): SmartAlert[] {
  const out: SmartAlert[] = [];
  for (const o of x.cash.outliers) out.push({ id: `cv-${o.sessionId}`, kind: "cash_variance", severity: Math.abs(o.z) >= 3 ? "critical" : "warn", title: { ar: "فرق درج غير معتاد", en: "Unusual drawer difference" }, detail: `${o.cashierId}: ${(o.diff / 100).toFixed(2)} ج.م (z=${o.z.toFixed(1)})`, ref: o.sessionId });
  for (const r of x.cash.repeat) out.push({ id: `cr-${r.cashierId}`, kind: "cash_variance", severity: "warn", title: { ar: "عجز متكرر", en: "Repeated shortages" }, detail: `${r.cashierId}: ${r.shorts} من آخر 5 ورديات`, ref: r.cashierId });
  for (const f of x.fraud) out.push({ id: `fr-${f.cashierId}`, kind: "fraud_pattern", severity: "critical", title: { ar: "إلغاءات يتبعها عجز", en: "Voids followed by shortages" }, detail: `${f.cashierId}: ${f.voids} إلغاء في ${f.sessions.length} ورديات، عجز ${(Math.abs(f.short) / 100).toFixed(2)} ج.م`, ref: f.cashierId });
  for (const d of x.drift) out.push({ id: `fc-${d.recipeId}`, kind: "food_cost_drift", severity: d.fcAfter > 40 ? "critical" : "warn", title: { ar: "زيادة تكلفة طبق", en: "Dish cost drift" }, detail: `${d.recipeId}: +${d.deltaPct.toFixed(1)}% (${d.fcBefore.toFixed(1)}% → ${d.fcAfter.toFixed(1)}%)`, ref: d.recipeId });
  for (const e of x.expiry.slice(0, 5)) out.push({ id: `ex-${e.recipeId}`, kind: "expiry_push", severity: "info", title: { ar: "اقترح الطبق ده النهارده", en: "Push this dish today" }, detail: `${e.name.ar}: ${e.items.map((i) => i.name?.ar).join("، ")} تنتهي خلال ${e.soonest} يوم`, ref: e.recipeId });
  for (const p of x.par) out.push({ id: `par-${p.itemId}`, kind: "par_suggestion", severity: "info", title: { ar: "حد طلب مقترح", en: "Suggested par level" }, detail: `${p.name}: ${p.current} → ${p.suggested}`, ref: p.itemId });
  out.push(...(x.extra ?? []));
  const rank = { critical: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
