/**
 * آجل الزبائن (Saqr 2026-12-09): a customer marked «يقبل حساب آجل» gets an account under العملاء, shows in the
 * vouchers, and may buy on account at the cashier with a manager's approval, up to his حد الآجل.
 */
import type { Db } from "@/data/hooks";
import type { Customer } from "@/data/types";
import type { Units } from "@/lib/money";
import { partyAccount } from "./parties";
import { SALES_DAY, salesOf } from "./sales";

export const CUSTOMER_LINK = "customer";

/** opens (or renames) the customer's own account under العملاء */
export const openCustomerAccount = (db: Db, c: Pick<Customer, "id" | "name">) =>
  partyAccount(db, { key: "customers", linkType: CUSTOMER_LINK, linkId: c.id, name: c.name, kind: "customer" });

/**
 * What the customer owes now: his account's posted balance, plus the bills sold on his account in shifts that
 * the accounts haven't posted yet.
 */
export async function owedBy(db: Db, customerId: string): Promise<Units> {
  const [accounts, entries, pays, days] = await Promise.all([
    db.list("finAccounts"), db.list("finEntries"), db.list("payments", { where: { method: "customer", reference: customerId } }), db.list("finDocs", { where: { kind: SALES_DAY } }),
  ]);
  const acc = accounts.find((a) => a.linkType === CUSTOMER_LINK && a.linkId === customerId);
  let owed = 0;
  if (acc) for (const e of entries) if (e.status === "posted") for (const l of e.lines) if (l.account === acc.id) owed += l.debit - l.credit;
  const live = pays.filter((p) => p.status === "captured");
  if (!live.length) return owed;
  const done = new Set(days.filter((d) => d.status === "posted").map((d) => salesOf(d).shiftId).filter(Boolean));
  const receipts = (await Promise.all([...new Set(live.map((p) => p.checkId))].map((checkId) => db.list("receipts", { where: { checkId } })))).flat();
  for (const p of live) {
    const r = receipts.find((x) => x.checkId === p.checkId && x.kind === "SC");
    if (!r || !r.shiftId || !done.has(r.shiftId)) owed += p.amount;
  }
  return owed;
}

/** why this customer can't take `amount` more on account, or "" */
export function creditProblem(c: Pick<Customer, "creditOn" | "creditLimit"> | null, owed: Units, amount: Units): string {
  if (!c?.creditOn) return "الزبون ده مش متفعل له حساب آجل (من كرت الزبون)";
  if (c.creditLimit != null && owed + amount > c.creditLimit) return "الفاتورة هتعدي حد الآجل بتاع الزبون. يدفع جزء كاش الأول أو يسدد من رصيده.";
  return "";
}
