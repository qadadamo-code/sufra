/**
 * العهدة — cash and asset custody per employee: request → approve → handover (signed) → settle against receipts or
 * return (with condition and deduction), ageing buckets, alerts and the exit clearance.
 * The existing custody screens (cc/custody) keep their documents in cc_docs; these rules are shared by them.
 */
import type { AssetCondition, CustodyItem, CustodyState, Pt, Receipt } from "@/data/backOfficeTypes";
import { daysBetween, sumPt } from "./money";

export class CustodyError extends Error {}

export const settledAmount = (c: CustodyItem) => sumPt(c.receipts.filter((r) => r.approved !== false).map((r) => r.amount));
/** what the employee still owes back (cash) or still holds (asset value) */
export const outstanding = (c: CustodyItem): Pt => (c.kind === "asset" ? (c.state === "returned" || c.state === "written_off" ? 0 : c.amount) : Math.max(0, c.amount - settledAmount(c) - c.returned));
/** receipts beyond the cash given: the company owes the employee this much */
export const overspend = (c: CustodyItem): Pt => (c.kind === "cash" ? Math.max(0, settledAmount(c) + c.returned - c.amount) : 0);

type Event = "approve" | "reject" | "handover" | "receipt" | "return" | "write_off";
const FLOW: Record<Event, { from: CustodyState[]; roles: string[] }> = {
  approve: { from: ["requested"], roles: ["manager", "accountant", "owner", "admin"] },
  reject: { from: ["requested"], roles: ["manager", "accountant", "owner", "admin"] },
  handover: { from: ["approved"], roles: ["accountant", "manager", "owner", "admin"] },
  receipt: { from: ["handed", "partially_settled"], roles: ["*"] },
  return: { from: ["handed", "partially_settled"], roles: ["accountant", "manager", "owner", "admin"] },
  write_off: { from: ["handed", "partially_settled"], roles: ["owner"] },
};

export interface CustodyRules {
  /** deduction from the employee as a share of book value, by the condition an asset comes back in */
  deduction: Record<AssetCondition, number>;
  /** receipts above this must carry a photo */
  photoAbove: Pt;
  /** max open cash custody per employee */
  maxOpenPerEmployee: Pt;
}
export const DEFAULT_CUSTODY_RULES: CustodyRules = { deduction: { new: 0, good: 0, fair: 0.1, damaged: 0.5, lost: 1 }, photoAbove: 20000, maxOpenPerEmployee: 500000 };

function guard(c: CustodyItem, e: Event, role: string, actor: string) {
  const f = FLOW[e];
  if (!f.from.includes(c.state)) throw new CustodyError(`${e} not allowed when ${c.state}`);
  if (!f.roles.includes("*") && !f.roles.includes(role)) throw new CustodyError(`${role} may not ${e}`);
  if ((e === "approve" || e === "handover") && actor === c.employeeId) throw new CustodyError("cannot approve or hand over your own custody");
}

export function approve(c: CustodyItem, role: string, actor: string, openOfEmployee: Pt, rules = DEFAULT_CUSTODY_RULES): CustodyItem {
  guard(c, "approve", role, actor);
  if (c.kind === "cash" && openOfEmployee + c.amount > rules.maxOpenPerEmployee) throw new CustodyError("over the employee's custody limit");
  return { ...c, state: "approved" };
}
export const reject = (c: CustodyItem, role: string, actor: string): CustodyItem => (guard(c, "reject", role, actor), { ...c, state: "rejected" });

/** سند تسليم: the employee signs; an asset records the condition it left in */
export function handover(c: CustodyItem, role: string, actor: string, sig: { signedBy: string; witness?: string; at: string; condition?: AssetCondition }): CustodyItem {
  guard(c, "handover", role, actor);
  if (sig.signedBy !== c.employeeId) throw new CustodyError("the holder must sign the handover");
  if (c.kind === "asset" && !sig.condition) throw new CustodyError("asset condition is required");
  return { ...c, state: "handed", handover: sig };
}

/** تسوية بفاتورة: add a receipt; the custody is settled when nothing is left outstanding */
export function addReceipt(c: CustodyItem, r: Receipt, role: string, rules = DEFAULT_CUSTODY_RULES): CustodyItem {
  guard(c, "receipt", role, "");
  if (c.kind !== "cash") throw new CustodyError("receipts settle cash custody only");
  if (r.amount <= 0) throw new CustodyError("receipt amount must be positive");
  if (r.amount > rules.photoAbove && !r.photo) throw new CustodyError("receipt photo required");
  if (c.receipts.some((x) => x.id === r.id)) throw new CustodyError("duplicate receipt");
  const next = { ...c, receipts: [...c.receipts, r] };
  return { ...next, state: outstanding(next) === 0 ? "settled" : "partially_settled" };
}

/** سند استلام: cash handed back, or an asset returned in a condition that may carry a deduction */
export function returnCustody(c: CustodyItem, role: string, x: { at: string; receivedBy: string; cash?: Pt; condition?: AssetCondition }, rules = DEFAULT_CUSTODY_RULES): CustodyItem {
  guard(c, "return", role, x.receivedBy);
  if (x.receivedBy === c.employeeId) throw new CustodyError("the holder cannot receive their own return");
  if (c.kind === "cash") {
    const cash = x.cash ?? 0;
    if (cash <= 0 || cash > outstanding(c)) throw new CustodyError("returned cash must be within what is outstanding");
    const next = { ...c, returned: c.returned + cash };
    return { ...next, state: outstanding(next) === 0 ? "settled" : "partially_settled" };
  }
  const condition = x.condition ?? "good";
  const deduction = Math.round(c.amount * rules.deduction[condition]);
  return { ...c, state: "returned", returnDoc: { at: x.at, condition, deduction, receivedBy: x.receivedBy } };
}
export const writeOff = (c: CustodyItem, role: string): CustodyItem => (guard(c, "write_off", role, ""), { ...c, state: "written_off" });

// ───────────────────────────── ageing & alerts ─────────────────────────────
export const AGE_BUCKETS = [
  { id: "0-7", max: 7 }, { id: "8-30", max: 30 }, { id: "31-60", max: 60 }, { id: "60+", max: Infinity },
] as const;
export type AgeBucket = (typeof AGE_BUCKETS)[number]["id"];

const isOpen = (c: CustodyItem) => c.state === "handed" || c.state === "partially_settled";

export function ageing(items: readonly CustodyItem[], today: string): Record<AgeBucket, { count: number; amount: Pt }> {
  const out = Object.fromEntries(AGE_BUCKETS.map((b) => [b.id, { count: 0, amount: 0 }])) as Record<AgeBucket, { count: number; amount: Pt }>;
  for (const c of items) {
    if (!isOpen(c)) continue;
    const age = daysBetween(c.issuedAt.slice(0, 10), today);
    const b = AGE_BUCKETS.find((x) => age <= x.max)!;
    out[b.id].count++;
    out[b.id].amount += outstanding(c);
  }
  return out;
}

export interface CustodyAlert { id: string; kind: "overdue" | "over_limit" | "exit_open" | "unsigned" | "unsupported"; employeeId: string; amount: Pt; days?: number }

export function custodyAlerts(items: readonly CustodyItem[], o: { today: string; leaving: readonly string[]; maxOpenPerEmployee: Pt; graceDays: number }): CustodyAlert[] {
  const out: CustodyAlert[] = [];
  const perEmp = new Map<string, Pt>();
  for (const c of items) {
    if (!isOpen(c)) continue;
    const due = daysBetween(c.dueAt.slice(0, 10), o.today);
    if (due > o.graceDays) out.push({ id: `overdue-${c.id}`, kind: "overdue", employeeId: c.employeeId, amount: outstanding(c), days: due });
    if (!c.handover) out.push({ id: `unsigned-${c.id}`, kind: "unsigned", employeeId: c.employeeId, amount: c.amount });
    if (c.kind === "cash") perEmp.set(c.employeeId, (perEmp.get(c.employeeId) ?? 0) + outstanding(c));
    if (o.leaving.includes(c.employeeId)) out.push({ id: `exit-${c.id}`, kind: "exit_open", employeeId: c.employeeId, amount: outstanding(c) });
  }
  for (const [emp, amt] of perEmp) if (amt > o.maxOpenPerEmployee) out.push({ id: `limit-${emp}`, kind: "over_limit", employeeId: emp, amount: amt });
  return out;
}

/** إخلاء الطرف: an employee leaving may not be cleared while any custody is open */
export function exitClearance(items: readonly CustodyItem[], employeeId: string) {
  const open = items.filter((c) => c.employeeId === employeeId && isOpen(c));
  const deductions = sumPt(items.filter((c) => c.employeeId === employeeId && c.returnDoc).map((c) => c.returnDoc!.deduction));
  return { cleared: open.length === 0, open: open.map((c) => c.id), owed: sumPt(open.map(outstanding)), deductions };
}

/** كشف حساب العهدة: running balance of one employee */
export function statement(items: readonly CustodyItem[], employeeId: string) {
  const rows: { at: string; ref: string; text: string; debit: Pt; credit: Pt; balance: Pt }[] = [];
  const evs: { at: string; ref: string; text: string; debit: Pt; credit: Pt }[] = [];
  for (const c of items.filter((x) => x.employeeId === employeeId && x.kind === "cash" && x.handover)) {
    evs.push({ at: c.handover!.at, ref: c.id, text: c.title, debit: c.amount, credit: 0 });
    for (const r of c.receipts.filter((r) => r.approved !== false)) evs.push({ at: r.date, ref: r.id, text: r.vendor, debit: 0, credit: r.amount });
    if (c.returned) evs.push({ at: c.returnDoc?.at ?? c.dueAt, ref: c.id, text: "رد نقدية", debit: 0, credit: c.returned });
  }
  let bal = 0;
  for (const e of evs.sort((a, b) => a.at.localeCompare(b.at))) {
    bal += e.debit - e.credit;
    rows.push({ ...e, balance: bal });
  }
  return rows;
}
