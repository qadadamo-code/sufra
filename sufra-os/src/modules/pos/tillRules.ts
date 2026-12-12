/**
 * قواعد الكاشير اللي جاية من ملف المطعم (profile.pos): تقريب الكاش لكل طريقة دفع، الدفع بعملة أجنبية،
 * توزيع البقشيش، حدود وجبات الموظفين، والصنف بسعر مفتوح. كلها pure ومتختبرة؛ الشاشات بتنادي عليها بس.
 */
import { UNITS_PER_MAJOR, type Units } from "@/lib/money";
import type { CurrencyPreset, PayKind, PosProfile, RestaurantProfile } from "@/data/posMenuTypes";

const U = (n: number) => Math.round(n) as Units;
const PIASTRE = UNITS_PER_MAJOR / 100;

/* ───────── تقريب الكاش ───────── */

export type RoundStep = 0 | 0.5 | 1 | 5;
/** the step for a payment kind: per-method setting first, then the general one only for cash */
export function roundingStepFor(pos: Pick<PosProfile, "rounding" | "roundingByMethod">, kind: PayKind | string): RoundStep {
  const per = pos.roundingByMethod?.[kind as PayKind];
  if (per != null) return per;
  return kind === "cash" ? pos.rounding : 0;
}

/** what the guest hands over for `due` with this step: `rounding` = pay − due (+ guest paid more, − less) */
export function cashRound(due: Units, step: RoundStep, mode: PosProfile["roundingMode"] = "nearest"): { pay: Units; rounding: Units } {
  if (!step || due <= 0) return { pay: due, rounding: 0 as Units };
  const s = step * UNITS_PER_MAJOR;
  const q = due / s;
  const n = mode === "down" ? Math.floor(q) : mode === "up" ? Math.ceil(q) : Math.round(q);
  // never round a small bill down to zero
  const pay = U(Math.max(n, mode === "down" ? 1 : 0) * s || s);
  return { pay, rounding: U(pay - due) };
}

/* ───────── عملة أجنبية ───────── */

/** guest pays `fxAmount` of a foreign currency: EGP value, what it settles of `due`, the change in EGP */
export function fxTender(due: Units, fxAmount: number, cur: CurrencyPreset): { egp: Units; applied: Units; change: Units } {
  if (!(cur.rate > 0) || !(fxAmount > 0)) throw new Error("fx_invalid");
  // value is cut to whole piastres (the till never gives fractions)
  const egp = U(Math.floor((fxAmount * cur.rate * UNITS_PER_MAJOR) / PIASTRE) * PIASTRE);
  const applied = U(Math.min(egp, Math.max(0, due)));
  return { egp, applied, change: U(egp - applied) };
}

/** what the guest must hand over in a foreign currency to cover `due` (rounded up to 2 decimals) */
export const fxNeeded = (due: Units, cur: CurrencyPreset) => Math.ceil((due / UNITS_PER_MAJOR / cur.rate) * 100) / 100;

/* ───────── إضافات تقرير Z ───────── */

export interface TillPay { method: string; amount: number; rounding?: number; currency?: string | null; fxAmount?: number | null; fxRate?: number | null; tendered?: number | null }
export interface ZTill {
  /** Σ cash rounding (+ more cash in the drawer than sales) */
  cashRounding: Units;
  /** per foreign currency: what is in the drawer and its EGP value at the rates used */
  byCurrency: Record<string, { amount: number; egp: Units; count: number }>;
  /** EGP the drawer does NOT hold because the guest paid in another currency (applied + EGP change given) */
  fxEgpOut: Units;
}
/** sale receipts add, return receipts subtract */
export function zTill(docs: { kind: "sale" | "return"; payments: TillPay[] }[]): ZTill {
  const out: ZTill = { cashRounding: 0 as Units, byCurrency: {}, fxEgpOut: 0 as Units };
  for (const d of docs) {
    const sg = d.kind === "sale" ? 1 : -1;
    for (const p of d.payments) {
      if (p.rounding) out.cashRounding = U(out.cashRounding + sg * p.rounding);
      if (p.currency && p.fxAmount) {
        const c = (out.byCurrency[p.currency] ??= { amount: 0, egp: 0 as Units, count: 0 });
        const egp = p.tendered ?? Math.round(p.fxAmount * (p.fxRate ?? 0) * UNITS_PER_MAJOR);
        c.amount = Math.round((c.amount + sg * p.fxAmount) * 100) / 100;
        c.egp = U(c.egp + sg * egp);
        c.count += 1;
        out.fxEgpOut = U(out.fxEgpOut + sg * egp);
      }
    }
  }
  return out;
}
/** expected EGP cash in the drawer once rounding and foreign currency are counted */
export const expectedCashEgp = (expected: Units, t: ZTill) => U(expected + t.cashRounding - t.fxEgpOut);

/* ───────── توزيع البقشيش ───────── */

export interface TipWorker { id: string; name: string; role: string; hours: number }
export interface TipPayout { id: string; name: string; role: string; hours: number; weight: number; amount: Units }
/**
 * Pools `total` tips between the people who worked: equal, by hours, or by role points (× hours when both exist).
 * The house cut comes off first; amounts are whole piastres and the leftover piastres go to the largest shares.
 */
export function poolTips(total: Units, workers: TipWorker[], cfg: PosProfile["tips"]): { house: Units; payouts: TipPayout[] } {
  const house = U(Math.floor((total * (cfg.houseCutPct ?? 0)) / 100 / PIASTRE) * PIASTRE);
  const pool = total - house;
  const eligible = workers.filter((w) => (!cfg.roles?.length || cfg.roles.includes(w.role)) && (cfg.pooling !== "hours" || w.hours > 0));
  const weightOf = (w: TipWorker) =>
    cfg.pooling === "equal" ? 1 : cfg.pooling === "hours" ? w.hours * (cfg.roleShares?.[w.role] ?? 1) : cfg.pooling === "points" ? (cfg.roleShares?.[w.role] ?? 1) : 0;
  const rows = eligible.map((w) => ({ ...w, weight: weightOf(w), amount: 0 as Units })).filter((w) => w.weight > 0);
  const sumW = rows.reduce((a, r) => a + r.weight, 0);
  if (cfg.pooling === "none" || !sumW || pool <= 0) return { house, payouts: rows };
  const pi = Math.floor(pool / PIASTRE);
  const raw = rows.map((r) => (pi * r.weight) / sumW);
  const base = raw.map(Math.floor);
  let left = pi - base.reduce((a, b) => a + b, 0);
  const order = raw.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) if (left-- > 0) base[i] += 1;
  rows.forEach((r, i) => (r.amount = U(base[i] * PIASTRE)));
  return { house: U(house + (pool - pi * PIASTRE)), payouts: rows };
}

/** worked hours per member from attendance punches (in → out pairs inside [from, to]) */
export function hoursFromPunches(punches: { membershipId: string | null; at: string; kind: string }[], from: string, to: string): Map<string, number> {
  const by = new Map<string, { at: string; kind: string }[]>();
  for (const p of punches) if (p.membershipId && p.at >= from && p.at <= to) (by.get(p.membershipId) ?? by.set(p.membershipId, []).get(p.membershipId)!).push(p);
  const out = new Map<string, number>();
  for (const [id, list] of by) {
    list.sort((a, b) => a.at.localeCompare(b.at));
    let open: string | null = null;
    let ms = 0;
    for (const p of list) {
      if (p.kind === "in" && !open) open = p.at;
      else if (p.kind === "out" && open) (ms += Date.parse(p.at) - Date.parse(open)), (open = null);
    }
    if (open) ms += Math.max(0, Date.parse(to) - Date.parse(open));
    out.set(id, Math.round((ms / 3_600_000) * 100) / 100);
  }
  return out;
}

/* ───────── حدود وجبات الموظفين ───────── */

export interface MealUse { shift: Units; day: Units; month: Units }
/**
 * Restaurant-wide staff-meal limits (EGP; 0 = no limit) on top of the employee's own monthly limit.
 * Over a limit: blocked, or allowed with a manager's approval when `overLimit` is "manager".
 */
export function staffMealCheck(cfg: PosProfile["staffMeals"], used: MealUse, charge: Units, personalLeft: Units | null): { ok: boolean; needsApproval: boolean; over: { limit: "shift" | "day" | "month" | "personal"; by: Units }[] } {
  const over: { limit: "shift" | "day" | "month" | "personal"; by: Units }[] = [];
  const chk = (limit: "shift" | "day" | "month", cap: number, u: Units) => {
    if (cap > 0 && u + charge > cap * UNITS_PER_MAJOR) over.push({ limit, by: U(u + charge - cap * UNITS_PER_MAJOR) });
  };
  chk("shift", cfg.perShiftLimit, used.shift);
  chk("day", cfg.perDayLimit, used.day);
  chk("month", cfg.monthlyLimit, used.month);
  if (personalLeft != null && charge > personalLeft) over.push({ limit: "personal", by: U(charge - personalLeft) });
  if (!over.length) return { ok: true, needsApproval: false, over };
  return { ok: false, needsApproval: cfg.overLimit === "manager", over };
}

/* ───────── صنف بسعر مفتوح ───────── */

/** null = fine; else why the open-price line cannot be added */
export function openItemProblem(profile: Pick<RestaurantProfile, "pos" | "notes">, price: Units, note: string): "disabled" | "price" | "note" | null {
  if (!profile.pos.openPriceItems) return "disabled";
  if (!(price > 0)) return "price";
  if (profile.notes.requireNoteForOpenItem && note.trim().length < 2) return "note";
  return null;
}
