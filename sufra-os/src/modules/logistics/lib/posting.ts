/**
 * Logistics money → the restaurant's books (Back-office finance: src/modules/cc/backoffice/finance.ts, chart.ts).
 *
 * One journal per logistics entry, from the RESTAURANT's point of view (the tenant whose books these are). The id is
 * `je-lgx-<entry id>`, so posting twice updates the same journal (idempotent per source id). Entries between other
 * parties (Sufra's commission, a carrier's payout from Sufra, supplier COD) are not on the restaurant's books → null.
 *
 *   freight / waiting / no-show / insurance / COD fee   restaurant pays   Dr 1140 food inventory (landed cost)        Cr 2101 AP (carrier)
 *                                                        (customer order)  Dr 5402 delivery-partner commission           Cr 2101
 *   penalty / damage / loss / temperature / adjustment   restaurant gets   Dr 2101 AP (carrier)                          Cr 4201 other income
 *   adjustment / charge owed by the restaurant           restaurant pays   Dr 5501 admin                                 Cr 2101
 *   COD collected (goods paid cash to the driver)        restaurant pays   Dr 2101 AP (supplier)                         Cr 1102 safe
 *   COD collected (customer order: cash held by rider)   restaurant gets   Dr 1122 receivable from delivery partner      Cr 1101 cash in drawers
 *   COD remitted to the restaurant                       restaurant gets   Dr 1110 bank                                  Cr 1122
 *   payout received by the restaurant                    restaurant gets   Dr 1110 bank                                  Cr 2101 (carrier balance)
 *   payout / statement paid by the restaurant            restaurant pays   Dr 2101                                       Cr 1110 bank
 *
 * Amounts: logistics Units (1 EGP = 100 000) → Back-office piastres (1 EGP = 100), rounded half away from zero.
 * A journal dated in a locked / soft-closed month is moved to today (the open period), never into a closed month.
 */
import type { Journal, JournalLine, Period, Pt } from "@/data/backOfficeTypes";
import type { EntryData, EntryType } from "@/data/logisticsTypes";
import { ACC } from "@/modules/cc/backoffice/chart";
import { canPost, tidy } from "@/modules/cc/backoffice/finance";

export const toPt = (units: number): Pt => Math.sign(units) * Math.round(Math.abs(units) / 1000);

const PAY_TYPES: EntryType[] = ["freight", "waiting", "no_show", "insurance", "cod_fee"];
const CREDIT_TYPES: EntryType[] = ["penalty_late", "damage", "loss", "temperature"];

export interface PostingInput {
  id: string;
  amount: number;
  date: string; // YYYY-MM-DD (Africa/Cairo)
  branchId: string | null;
  data: EntryData;
  /** the shipment's source, when known (customer orders post to the delivery-partner accounts) */
  sourceType?: string | null;
}

const line = (account: string, debit: Pt, credit: Pt, cc: string | undefined, memo: string): JournalLine => ({ account, debit, credit, ...(cc ? { costCentre: cc } : {}), memo });

/** the restaurant journal for one logistics entry, or null when the entry is not on this restaurant's books */
export function journalForEntry(e: PostingInput, restaurantId: string, o: { periods?: readonly Period[]; today: string; role?: string; backdateDays?: number } = { today: e.date }): Journal | null {
  const d = e.data;
  const pays = d.from.kind === "restaurant" && d.from.id === restaurantId;
  const gets = d.to.kind === "restaurant" && d.to.id === restaurantId;
  if (!pays && !gets) return null;
  const amt = toPt(Math.abs(e.amount));
  if (amt <= 0) return null;
  const customer = e.sourceType === "customer_order";
  const other = pays ? d.to : d.from;
  const memo = `${d.memo.ar}${other.name ? ` — ${other.name}` : ""}`;
  const cc = e.branchId ?? undefined;
  let dr: string, cr: string;
  if (pays && PAY_TYPES.includes(d.type)) [dr, cr] = [customer ? ACC.aggregatorCommission : ACC.invFood, ACC.ap];
  else if (gets && (CREDIT_TYPES.includes(d.type) || d.type === "adjustment")) [dr, cr] = [ACC.ap, ACC.otherIncome];
  else if (pays && (d.type === "adjustment" || CREDIT_TYPES.includes(d.type))) [dr, cr] = [ACC.admin, ACC.ap];
  else if (d.type === "cod_collected") [dr, cr] = pays ? [ACC.ap, ACC.safe] : [ACC.aggregatorReceivable, ACC.cashDrawers];
  else if (d.type === "cod_remit" && gets) [dr, cr] = [ACC.bank, ACC.aggregatorReceivable];
  else if (d.type === "payout") [dr, cr] = gets ? [ACC.bank, ACC.ap] : [ACC.ap, ACC.bank];
  else return null; // commission, a waiver the restaurant gives, a remit it makes: not this restaurant's money
  const branch = e.branchId ?? "all";
  let date = e.date;
  if (o.periods) {
    const ok = canPost(date, branch, o.periods, { role: o.role ?? "accountant", today: o.today, backdateDays: o.backdateDays ?? 3650 });
    if (!ok.ok && (ok.reason === "locked" || ok.reason === "soft_closed")) date = o.today;
    if (date > o.today) date = o.today;
  }
  return {
    id: `je-lgx-${e.id}`,
    orgId: restaurantId,
    branchId: branch,
    date,
    source: "logistics",
    ref: e.id,
    memo: `شحن: ${memo}`,
    status: "posted",
    lines: tidy([line(dr, amt, 0, cc, d.type), line(cr, 0, amt, cc, d.type)]),
  };
}
