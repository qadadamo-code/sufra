/**
 * Money: the entries a booking and a finished shipment create, each party's wallet, statements, and COD reconciliation.
 *
 * Every entry says who owes (`from`) whom (`to`). A party's wallet balance = what is owed to it − what it owes.
 *   booking      freight: payer → carrier (split payer: half each), commission: carrier → Sufra
 *   delivered    COD collected: carrier → supplier (the carrier holds the supplier's cash)
 *   remitted     cod_remit: supplier → carrier (cancels it)
 *   charges      penalties, waiting, damage … from the terms engine (lib/terms.ts)
 *   payout       carrier → Sufra for what Sufra transferred to the carrier (the wallet comes back to 0)
 * Pure. Tested in logistics.test.ts.
 */
import type { Localized } from "@/data/types";
import type { EntryData, EntryType, PartyRef, ShipmentData, StatementData } from "@/data/logisticsTypes";
import { pctOf, type Units } from "@/lib/money";

export interface EntryDraft extends EntryData {
  amount: Units;
}
export const SUFRA: PartyRef = { kind: "platform", id: "sufra", name: "Sufra" };

export const ENTRY_LABEL: Record<EntryType, Localized> = {
  freight: { ar: "أجرة الشحن", en: "Freight" },
  commission: { ar: "عمولة سُفرة", en: "Sufra commission" },
  penalty_late: { ar: "غرامة تأخير", en: "Late penalty" },
  damage: { ar: "تعويض تلف", en: "Damage compensation" },
  loss: { ar: "تعويض فقد", en: "Loss compensation" },
  temperature: { ar: "كسر تبريد", en: "Cold-chain break" },
  no_show: { ar: "عدم حضور", en: "No-show" },
  waiting: { ar: "وقت انتظار", en: "Waiting time" },
  cod_collected: { ar: "تحصيل عند الاستلام", en: "COD collected" },
  cod_remit: { ar: "توريد التحصيل للمورد", en: "COD remitted" },
  cod_fee: { ar: "رسوم التحصيل", en: "COD fee" },
  insurance: { ar: "تأمين", en: "Insurance" },
  payout: { ar: "تحويل لشركة الشحن", en: "Payout" },
  waiver: { ar: "تنازل", en: "Waiver" },
  adjustment: { ar: "تسوية", en: "Adjustment" },
};

/** The entries of a booking with a carrier. */
export function bookingEntries(s: ShipmentData, carrier: PartyRef, total: Units, commissionBp: number, shipmentId: string): EntryDraft[] {
  if (s.mode !== "carrier" || total <= 0) return [];
  const out: EntryDraft[] = [];
  const memo = (ar: string, en: string): Localized => ({ ar, en });
  if (s.payer === "split") {
    const half = Math.round(total / 2);
    out.push({ type: "freight", shipmentId, from: s.supplier, to: carrier, amount: half, memo: memo("أجرة الشحن (نص المورد)", "Freight (supplier's half)") });
    out.push({ type: "freight", shipmentId, from: s.restaurant, to: carrier, amount: total - half, memo: memo("أجرة الشحن (نص المطعم)", "Freight (restaurant's half)") });
  } else {
    out.push({ type: "freight", shipmentId, from: s.payer === "supplier" ? s.supplier : s.restaurant, to: carrier, amount: total, memo: memo("أجرة الشحن", "Freight") });
  }
  const commission = pctOf(total, commissionBp);
  if (commission > 0) out.push({ type: "commission", shipmentId, from: carrier, to: SUFRA, amount: commission, memo: memo(`عمولة ${commissionBp / 100}٪`, `${commissionBp / 100}% commission`) });
  return out;
}

export function codEntry(s: ShipmentData, carrier: PartyRef, shipmentId: string): EntryDraft | null {
  if (!s.cod || s.cod.amount <= 0 || !s.cod.collected) return null;
  return { type: "cod_collected", shipmentId, from: carrier, to: s.supplier, amount: s.cod.amount, memo: { ar: "فلوس البضاعة اتحصلت من المطعم", en: "Goods cash collected from the restaurant" } };
}

/** + = the party is owed money; − = it owes. */
export function signedFor(partyId: string, e: { amount: Units; data: Pick<EntryData, "from" | "to"> }): Units {
  if (e.data.to.id === partyId) return e.amount;
  if (e.data.from.id === partyId) return -e.amount;
  return 0;
}

export interface Wallet {
  balance: Units;
  /** owed to the party (earned) */
  credits: Units;
  /** owed by the party */
  debits: Units;
  byType: Partial<Record<EntryType, Units>>;
  /** COD cash the party holds for suppliers and has not remitted */
  codHeld: Units;
}
export function walletOf(partyId: string, entries: { amount: Units; data: EntryData }[]): Wallet {
  const w: Wallet = { balance: 0, credits: 0, debits: 0, byType: {}, codHeld: 0 };
  for (const e of entries) {
    const v = signedFor(partyId, e);
    if (!v) continue;
    w.balance += v;
    if (v > 0) w.credits += v; else w.debits -= v;
    w.byType[e.data.type] = (w.byType[e.data.type] ?? 0) + v;
    if (e.data.type === "cod_collected" && e.data.from.id === partyId) w.codHeld += e.amount;
    if (e.data.type === "cod_remit" && e.data.to.id === partyId) w.codHeld -= e.amount;
  }
  return w;
}

/** What a carrier can be paid now: its balance minus COD it still holds and a hold-back for open claims. */
export function payable(w: Wallet, openClaims: Units, holdBp: number): Units {
  const hold = Math.max(openClaims, pctOf(Math.max(0, w.balance), holdBp));
  return Math.max(0, w.balance - hold);
}

export function buildStatement(party: PartyRef, entries: { id: string; amount: Units; createdAt: string; data: EntryData }[], from: string, to: string, issuedAt: string): StatementData {
  const inRange = entries.filter((e) => e.createdAt.slice(0, 10) >= from && e.createdAt.slice(0, 10) <= to && (e.data.from.id === party.id || e.data.to.id === party.id) && !e.data.statementId);
  const by = new Map<EntryType, { amount: Units; count: number }>();
  let net = 0;
  for (const e of inRange) {
    const v = signedFor(party.id, e);
    net += v;
    const cur = by.get(e.data.type) ?? { amount: 0, count: 0 };
    by.set(e.data.type, { amount: cur.amount + v, count: cur.count + 1 });
  }
  return { party, from, to, entryIds: inRange.map((e) => e.id), net, lines: [...by].map(([type, x]) => ({ type, ...x })), issuedAt };
}

export interface CodRow {
  shipmentId: string;
  code: string;
  carrierId: string | null;
  supplierName: string;
  amount: Units;
  collectedAt: string | null;
  remitted: boolean;
  daysOut: number;
  overdue: boolean;
}
/** COD per shipment: collected, remitted or still with the carrier, and overdue after `remitDays`. */
export function codReconciliation(
  shipments: { id: string; code: string; carrierId: string | null; data: ShipmentData }[],
  entries: { data: EntryData }[],
  remitDays: number,
  now: number,
): CodRow[] {
  const remitted = new Set(entries.filter((e) => e.data.type === "cod_remit").map((e) => e.data.shipmentId));
  return shipments.filter((s) => s.data.cod && s.data.cod.amount > 0 && s.data.cod.collected).map((s) => {
    const at = s.data.deliveredAt;
    const days = at ? Math.floor((now - Date.parse(at)) / 86_400_000) : 0;
    const done = remitted.has(s.id);
    return { shipmentId: s.id, code: s.code, carrierId: s.carrierId, supplierName: s.data.supplier.name ?? "", amount: s.data.cod!.amount, collectedAt: at, remitted: done, daysOut: days, overdue: !done && days > remitDays };
  });
}

/** Freight on the restaurant's books: lines for postSystem (account ids resolved by the caller). */
export function restaurantFreightLines(gross: Units, credits: Units): { expense: Units; credit: Units; payable: Units } {
  return { expense: gross, credit: Math.min(credits, gross), payable: gross - Math.min(credits, gross) };
}
