/**
 * Money side of the POS: tenders, closing a check (receipt + ETA e-receipt + ledger), returns, shifts and the drawer.
 *
 *  - Each paid check gets one receipt (SC) with a continuous number per POS device and the ETA uuid chained to the
 *    device's previous receipt (previousUUID). Returns are RC receipts in the same chain, referencing the sale.
 *  - Journal entries follow sufra-finance's posting rules (postSale / postReturn / postCashMove / postDrawerCount) and are
 *    stored in `ledgerEntries` (Units).
 *  - Z/X reports are sufra-finance `zReport` over the shift's receipts and cash movements.
 */
import { taxFor } from "@/data/channels";
import { workDayOf } from "@/lib/workDay";
import { Ledger, type JournalEntry } from "@finance/ledger";
import { ACCOUNTS } from "@finance/ledger";
import { postCashMove, postDrawerCount, postReturn, postSale } from "@finance/posting";
import { priceBill, type Bill } from "@finance/tax";
import { zReport, type ShiftDoc, type ZReport } from "@finance/shift";
import { listSoon } from "@/data/quick";
import type { Db } from "@/data/hooks";
import { COST_CONTROL_ONLY } from "@/costControl";
import { setTableStatus } from "@/data/ops";
import { priceItems, toTaxProfile } from "@/data/pricing";
import type { DeliveryMethod } from "@/data/financeTypes";
import type { CashMoveKind, Check, LedgerEntry, Order, Payment, PaymentMethod, Receipt, ReceiptBill, Settings, Shift } from "@/data/types";
import { methodsOf, takenAtTill } from "@/modules/cc/finance/delivery";
import type { MethodCount } from "./methodCount";
import { expectedCashEgp, zTill, type TillPay, type ZTill } from "./tillRules";
import { fromAmount, toAmount, type Units } from "@/lib/money";
import { loadRaw, saveRaw } from "@/lib/storage";
import { nowIso } from "@/lib/time";
import { freezeBill, toFinanceBill, toFinancePayments } from "@/lib/receipt/bill";
import { zChannelOf, zDetail, type ZDetail } from "./zDetail";
import { etaConfig, etaSettingsOf, issueEtaReceipt, EtaValidationError } from "@/lib/receipt/eta";
// KSA: ZATCA documents instead of ETA e-receipts (country switch in src/lib/zatca/settings.ts)
import type { IssuedZatca } from "@/lib/zatca/issue";
import { taxRegime } from "@/lib/zatca/settings";
import type { ZatcaBuyer, ZatcaInvoiceRow } from "@/lib/zatca/model";
import { loadTicket, type Ticket } from "./ops";
import { onCheckPaid } from "@/modules/marketing/ops";
import { deductForItems } from "@/modules/inventory/deduct";
import { remaining, toPiastre } from "./math";

/* ───────── device ───────── */

const DEVICE_KEY = "sufra-os.pos.device";
/** This tablet's POS code (receipt prefix, shift owner). Set once per device. */
export const deviceCode = () => loadRaw(DEVICE_KEY) || "POS1";
export const setDeviceCode = (c: string) => saveRaw(DEVICE_KEY, c.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 8) || "POS1");
export const receiptNumber = (device: string, seq: number) => `${device}-${String(seq).padStart(6, "0")}`;

/* ───────── tenders ───────── */

export async function takePayment(db: Db, check: Check, p: { method: PaymentMethod; amount: Units; tip: Units; tendered: Units | null; reference?: string | null; splitLabel?: string | null; payMethodId?: string | null; /** تقريب الكاش: المدفوع − المستحق (0117) */ rounding?: Units; /** دفع بعملة أجنبية: tendered = قيمتها بالجنيه */ currency?: string | null; fxAmount?: number | null; fxRate?: number | null }) {
  const amount = toPiastre(p.amount);
  if (amount <= 0) throw new Error("amount must be positive");
  if (p.tip && p.method === "cash") throw new Error("cash tips go to the tip jar, not through the till");
  const branchId = check.branchId;
  const row = await db.insert("payments", {
    branchId, checkId: check.id, method: p.method, amount, tip: toPiastre(p.tip), tendered: p.method === "cash" ? (p.tendered ?? amount) : null,
    change: p.method === "cash" ? Math.max(0, (p.tendered ?? amount) - amount - (p.rounding ? Math.round(p.rounding) : 0)) : null, reference: p.reference ?? null, splitLabel: p.splitLabel ?? null,
    status: "captured", takenBy: db.actorId, refundOf: null, ...(p.payMethodId ? { payMethodId: p.payMethodId } : {}),
    ...(p.method === "cash" && p.rounding ? { rounding: Math.round(p.rounding) } : {}),
    ...(p.method === "cash" && p.currency && p.fxAmount ? { currency: p.currency, fxAmount: p.fxAmount, fxRate: p.fxRate ?? null } : {}),
  });
  const paid = (await db.list("payments", { where: { checkId: check.id, status: "captured" } })).reduce((a, x) => a + x.amount, 0);
  await db.update("checks", check.id, { paid });
  lastPaid.set(check.id, paid);
  return row;
}
/** the check's paid total right after takePayment saved it (saves the cashier one more round trip) */
const lastPaid = new Map<string, number>();
export const paidAfterTake = (checkId: string): number | undefined => lastPaid.get(checkId);

/** Undo a tender before the check is closed. */
export async function voidPayment(db: Db, p: Payment) {
  await db.update("payments", p.id, { status: "void" });
  const paid = (await db.list("payments", { where: { checkId: p.checkId, status: "captured" } })).reduce((a, x) => a + x.amount, 0);
  await db.update("checks", p.checkId, { paid });
  await db.audit("payment.void", "payments", p.id, { amount: p.amount, method: p.method });
}

/** إرجاع دفعة لطلب بيتلغي: the money goes back to the customer; the payment stays as refunded */
export async function refundOpenPayment(db: Db, p: Payment, reason: string, approvedBy: string | null) {
  await db.update("payments", p.id, { status: "refunded" });
  const paid = (await db.list("payments", { where: { checkId: p.checkId, status: "captured" } })).reduce((a, x) => a + x.amount, 0);
  await db.update("checks", p.checkId, { paid });
  await db.audit("payment.refund", "payments", p.id, { amount: p.amount, method: p.method, reason }, approvedBy);
}

/* ───────── receipts & ETA ───────── */

async function lastReceipt(db: Db, branchId: string, device: string) {
  const [r] = await db.list("receipts", { where: { branchId, device }, orderBy: [{ field: "seq", dir: "desc" }], limit: 1 });
  return r ?? null;
}

async function context(db: Db, branchId: string) {
  const [[settings], [restaurant], branch] = await Promise.all([listSoon(db, "settings"), listSoon(db, "restaurants"), listSoon(db, "branches", { where: { id: branchId } }).then((r) => r[0] ?? null)]);
  if (!settings || !restaurant) throw new Error("restaurant settings missing");
  return { settings, restaurant, branch };
}

interface IssueOut {
  receipt: Receipt;
  etaError: string | null;
  /** KSA only */
  zatca: ZatcaInvoiceRow | null;
}

async function issueDocument(
  db: Db,
  x: { kind: "SC" | "RC"; checkId: string; branchId: string; shiftId: string | null; device: string; bill: Bill; frozen: ReceiptBill; payments: { method: PaymentMethod; amount: Units; tip: Units }[]; refundOf: Receipt | null; orderRef: string | null; buyer?: ZatcaBuyer | null; reason?: string },
): Promise<IssueOut> {
  const [{ settings, restaurant, branch }, prev] = await Promise.all([context(db, x.branchId), lastReceipt(db, x.branchId, x.device)]);
  const seq = (prev?.seq ?? 0) + 1;
  const receiptNo = receiptNumber(x.device, seq);
  const issuedAt = new Date();
  issuedAt.setMilliseconds(0);
  const regime = taxRegime(restaurant, settings);
  const eta = { ...etaSettingsOf(settings), enabled: etaSettingsOf(settings).enabled && regime === "eta" };
  let etaOut: { uuid: string; json: string; qr: string } | null = null;
  let etaError: string | null = null;
  if (eta.enabled) {
    const lines = x.frozen.lines.map((l) => ({ description: `${l.name.ar} / ${l.name.en}`.slice(0, 500), internalCode: internalCode(l.itemId, l.id) }));
    try {
      const cfg = etaConfig({ settings, restaurant, branch, internalCodes: lines.map((l) => l.internalCode) });
      const r = await issueEtaReceipt(cfg, {
        kind: x.kind, bill: x.bill, profile: toTaxProfile(settings.tax), lines, payments: toFinancePayments(x.payments), receiptNumber: receiptNo, issuedAt,
        previousUUID: prev?.etaUuid ?? "", ...(x.kind === "RC" ? { referenceUUID: x.refundOf?.etaUuid ?? "" } : {}), ...(x.orderRef ? { orderRef: x.orderRef } : {}),
      });
      etaOut = { uuid: r.uuid, json: r.json, qr: r.qr };
    } catch (e) {
      etaError = e instanceof EtaValidationError ? e.message : String((e as Error).message ?? e);
    }
  }
  let zatcaDoc: IssuedZatca | null = null;
  if (regime === "zatca") {
    try {
      const [original] = x.refundOf ? await db.list("zatcaInvoices", { where: { receiptId: x.refundOf.id } }) : [];
      const { buildZatcaDocument } = await import("@/lib/zatca/issue");
      zatcaDoc = await buildZatcaDocument(db, {
        settings, restaurant, branch, branchId: x.branchId, device: x.device, kind: x.kind, bill: x.bill, frozen: x.frozen, payments: x.payments, receiptNo, issuedAt,
        checkId: x.checkId, original: original ?? null, reason: x.reason, buyer: x.buyer ?? null,
      });
    } catch (e) {
      etaError = `ZATCA: ${String((e as Error).message ?? e)}`;
    }
  }
  const receipt = await db.insert("receipts", {
    branchId: x.branchId, checkId: x.checkId, shiftId: x.shiftId, device: x.device, kind: x.kind, seq, receiptNo, issuedAt: issuedAt.toISOString(), issuedBy: db.actorId,
    bill: x.frozen, payments: x.payments, refundOf: x.refundOf?.id ?? null, etaUuid: etaOut?.uuid ?? null, etaPreviousUuid: etaOut ? (prev?.etaUuid ?? "") : null,
    etaJson: etaOut?.json ?? null, etaQr: etaOut?.qr ?? null, etaStatus: !eta.enabled ? "not_required" : etaOut ? "pending" : "invalid", etaSubmissionUuid: null,
    etaErrors: etaError ? [etaError] : [],
  });
  const zatca = zatcaDoc ? await db.insert("zatcaInvoices", { ...zatcaDoc, receiptId: receipt.id }) : null;
  return { receipt, etaError, zatca };
}

/** Menu sku (or item id) — the ETA internalCode a line is reported under. */
const internalCode = (itemId: string | null, lineId: string) => (itemId ? `ITEM-${itemId.slice(0, 8).toUpperCase()}` : `LINE-${lineId.slice(0, 8)}`);

/* ───────── ledger ───────── */

const toRow = (e: JournalEntry, branchId: string | null): Omit<LedgerEntry, "id" | "createdAt" | "updatedAt" | "restaurantId"> => ({
  branchId,
  date: e.date,
  sourceType: e.source.type,
  sourceId: e.source.id,
  memo: e.memo,
  lines: e.lines.map((l) => ({ account: l.account, debit: fromAmount(l.debit), credit: fromAmount(l.credit), ...(l.dims ? { dims: l.dims } : {}) })),
});

async function post(db: Db, branchId: string | null, fn: (l: Ledger) => JournalEntry | null) {
  // the Cost Control version posts the till's shifts into الحسابات when they close (cc/finance/posSync.ts)
  if (COST_CONTROL_ONLY) return null;
  try {
    const e = fn(new Ledger());
    if (e) await db.insert("ledgerEntries", toRow(e, branchId));
    return null;
  } catch (err) {
    // never block the guest on bookkeeping: log it for the accountant
    await db.audit("ledger.error", "ledgerEntries", null, { error: String((err as Error).message ?? err) });
    return String((err as Error).message ?? err);
  }
}

/** يوم الشغل: from إقفال اليوم, else before 05:00 Cairo still belongs to yesterday */
export const businessDate = (d = new Date()) => workDayOf(d);

/* ───────── closing a check ───────── */

export interface CloseResult {
  receipt: Receipt;
  etaError: string | null;
  zatca?: ZatcaInvoiceRow | null;
  ledgerError: string | null;
  /** the ticket and captured payments the receipt was made from (so the till needn't read them again) */
  ticket?: Ticket;
  payments?: Payment[];
  /** with { background: true }: the bookkeeping still running after the receipt is out (resolves to the ledger error) */
  after?: Promise<string | null>;
}

/** Called once the tenders cover the total: freezes the bill, issues the receipt + e-receipt, posts the sale, frees the table. */
export async function closeCheck(db: Db, checkId: string, opts: { shift: Shift | null; device: string; background?: boolean; /** its new lines are being sent to the kitchen right now: they keep the order open like sent ones */ kitchen?: boolean }): Promise<CloseResult> {
  // every read at once, the settings from the short cache
  const [t, [settings], exemptItems, pays, [fin]] = await Promise.all([loadTicket(db, checkId), listSoon(db, "settings"), listSoon(db, "menuItems", { where: { vatExempt: true } }), db.list("payments", { where: { checkId, status: "captured" } }), listSoon(db, "finSettings").catch(() => [])]);
  if (!t) throw new Error("check not found");
  if (t.check.status === "paid") {
    const [r] = await db.list("receipts", { where: { checkId, kind: "SC" } });
    if (r) return { receipt: r, etaError: null, ledgerError: null, zatca: (await db.list("zatcaInvoices", { where: { receiptId: r.id } }))[0] ?? null };
  }
  const order = t.orders[0];
  const vatExempt = new Set(exemptItems.map((m) => m.id));
  const { bill } = priceItems(t.items, { mode: order?.mode ?? "dine_in", tax: taxFor(settings, order), discount: t.check.discount, deliveryFee: order?.deliveryFee, vatExemptItemIds: vatExempt });
  if (!bill) throw new Error("empty check");
  const due = remaining(fromAmount(bill.payable), pays);
  if (due > 0) throw new Error("check is not fully paid");
  const live = t.items.filter((i) => i.status !== "void");
  const frozen = freezeBill(bill, live);
  const pmName = new Map(((fin?.data as { payMethods?: { sales?: { id: string; name: string }[] } } | undefined)?.payMethods?.sales ?? []).map((m) => [m.id, m.name]));
  const tenders = pays.map((p) => ({ method: p.method, amount: p.amount, tip: p.tip, ...(p.payMethodId ? { payMethodId: p.payMethodId, label: pmName.get(p.payMethodId) ?? null } : {}), ...(p.rounding ? { rounding: p.rounding } : {}), ...(p.currency && p.fxAmount ? { currency: p.currency, fxAmount: p.fxAmount, fxRate: p.fxRate ?? null, tendered: p.tendered ?? null } : {}) }));
  // overpayment by card/wallet (cash change is handled at the till) is not allowed to slip into revenue
  const over = tenders.reduce((a, p) => a + p.amount, 0) - frozen.payable;
  if (over > 0) {
    const last = [...tenders].reverse().find((p) => p.amount > over);
    if (last) last.amount -= over;
  }
  const { receipt, etaError, zatca } = await issueDocument(db, {
    kind: "SC", checkId, branchId: t.check.branchId, shiftId: opts.shift?.id ?? null, device: opts.device, bill, frozen, payments: tenders, refundOf: null,
    orderRef: order ? `#${order.number}` : null, buyer: t.check.taxBuyer ?? null,
  });
  const now = nowIso();
  await db.update("checks", checkId, { status: "paid", closedAt: now, receiptNo: receipt.receiptNo, etaUuid: receipt.etaUuid, paid: frozen.payable });
  // the receipt is out: the rest (orders, tables, stock, loyalty, ledger, audit) can finish while the cashier moves on
  const after = (async () => {
    await Promise.all([
      ...t.orders.map((o) => {
        // still cooking = sent to the kitchen and not ready; a line never sent (new) doesn't keep a paid order open
        const open = t.items.some((i) => i.orderId === o.id && (["sent", "preparing"].includes(i.status) || (opts.kitchen && i.status === "new")));
        // a hall order with no table is paid first, so it stays open like a takeaway until it is cooked
        return (o.mode === "dine_in" && o.tableIds.length > 0) || !open ? db.update("orders", o.id, { status: "closed", closedAt: now }) : null;
      }),
      ...t.check.tableIds.map(async (tid) => {
        const others = (await db.list("checks", { where: { status: ["open", "bill_requested"] }, contains: { tableIds: tid } })).filter((c) => c.id !== checkId);
        if (!others.length) await setTableStatus(db, tid, "dirty");
      }),
    ]);
    // inventory: lines that never went to the kitchen (counter drinks) are deducted now; sent ones already were (idempotent)
    await deductForItems(db, live, { trigger: "paid", branchId: t.check.branchId });
    // CRM hook: visit + points (program rules, tiers, stamps), promo redemptions finalized, referral / campaign attribution
    await onCheckPaid(db, checkId, { total: frozen.payable }).catch((e) => db.audit("loyalty.error", "checks", checkId, { error: String((e as Error).message ?? e) }));
    const ledgerError = await post(db, t.check.branchId, (l) =>
      postSale(l, bill, toFinancePayments(tenders), { date: businessDate(), receiptId: receipt.receiptNo, branch: t.check.branchId, drawer: opts.device }),
    );
    await db.audit("check.close", "checks", checkId, { receiptNo: receipt.receiptNo, total: frozen.payable, eta: receipt.etaUuid });
    return ledgerError;
  })();
  const ticket = { ...t, check: { ...t.check, status: "paid" as const, closedAt: now, receiptNo: receipt.receiptNo, etaUuid: receipt.etaUuid, paid: frozen.payable } };
  if (opts.background) {
    const bg = after.catch((e) => {
      void db.audit("check.close.error", "checks", checkId, { error: String((e as Error).message ?? e) }).catch(() => undefined);
      return String((e as Error).message ?? e);
    });
    return { receipt, etaError, ledgerError: null, zatca, ticket, payments: pays, after: bg };
  }
  const ledgerError = await after;
  return { receipt, etaError, ledgerError, zatca, ticket, payments: pays };
}

/* ───────── returns ───────── */

/**
 * Return (refund) some or all lines of a sale. Priced as its own bill at the original prices (each line keeps its share of
 * the original discount), issued as an RC receipt referencing the sale, posted with `postReturn`.
 */
export function returnBill(sale: ReceiptBill, settings: Settings, picks: { lineId: string; qty: number }[], opts: { order?: Pick<Order, "channelId" | "mode"> | null; delivery?: boolean } = {}): Bill {
  const lines = picks
    .map((p) => {
      const l = sale.lines.find((x) => x.id === p.lineId);
      if (!l || p.qty <= 0) return null;
      const q = Math.min(p.qty, l.qty);
      const disc = toPiastre(Math.round((l.discountTotal * q) / l.qty));
      return { id: l.id, qty: q, unitPrice: toAmount(l.unitPrice), category: l.category, vatExempt: l.vatExempt, ...(disc ? { discount: toAmount(disc) } : {}) };
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
  if (!lines.length) throw new Error("nothing to return");
  const all = sale.lines.every((l) => picks.find((p) => p.lineId === l.id && p.qty >= l.qty));
  // المرتجع بنفس ضرايب ورسوم الفاتورة الأصلية (Saqr 2026-12-11 21:47): كان بيتحسب بضريبة الإعدادات العامة، فطلع
  // ضريبة 14% على التوصيل (394.90 بدل 390) في قناة الضريبة فيها مقفولة. دلوقتي ضريبة القناة، والضريبة/الخدمة بتتحسب
  // بس لو كانت في الفاتورة الأصلية
  const base = taxFor(settings, opts.order ?? null);
  const om = (sale.mode === "dine-in" ? "dine_in" : sale.mode) as Order["mode"];
  const tax = { ...base, vatRegistered: base.vatRegistered && (sale.vat > 0 || sale.deliveryVat > 0), serviceModes: sale.service > 0 ? [om] : [], vatOnDelivery: sale.deliveryVat > 0 };
  const withFee = opts.delivery ?? all;
  const bill = priceBill({ mode: sale.mode, lines, ...(withFee && sale.deliveryFee ? { deliveryFee: toAmount(sale.deliveryFee) } : {}) }, toTaxProfile(tax));
  // المرتجع بيرجع المبلغ بالظبط: من غير تقريب لأقرب جنيه/5/10 (كان بيزوّد على الزبون)، إلا لو الفاتورة كلها اترجعت بتقريبها
  const exact = all && withFee && sale.rounding === 0 ? bill.total : all && withFee ? toAmount(sale.payable) : bill.total;
  return { ...bill, payable: exact, rounding: exact - bill.total };
}

export async function refundSale(db: Db, sale: Receipt, picks: { lineId: string; qty: number }[], method: PaymentMethod, opts: { shift: Shift | null; device: string; approvedBy: string | null; reason: string; payMethodId?: string | null; label?: string | null; delivery?: boolean }) {
  const [settings] = await db.list("settings");
  const [order] = await db.list("orders", { where: { checkId: sale.checkId }, limit: 1 }).catch(() => [] as Order[]);
  // رسوم التوصيل بترجع مرة واحدة بس
  const feeBack = (await db.list("receipts", { where: { checkId: sale.checkId } })).some((r) => r.kind === "RC" && r.bill.deliveryFee > 0);
  const bill = returnBill(sale.bill, settings, picks, { order: order ?? null, delivery: feeBack ? false : opts.delivery });
  const lineMeta = sale.bill.lines.map((l) => ({ id: l.id, itemId: l.itemId, name: l.name, modifiers: l.modifiers.map((n) => ({ groupId: "", modifierId: "", name: n, price: 0 })), notes: l.notes }));
  const frozen = freezeBill(bill, lineMeta);
  const tenders = [{ method, amount: frozen.payable, tip: 0, ...(opts.payMethodId ? { payMethodId: opts.payMethodId, label: opts.label ?? null } : {}) }];
  const { receipt, etaError, zatca } = await issueDocument(db, {
    kind: "RC", checkId: sale.checkId, branchId: sale.branchId, shiftId: opts.shift?.id ?? null, device: opts.device, bill, frozen, payments: tenders, refundOf: sale, orderRef: null,
    reason: opts.reason,
  });
  const [orig] = await db.list("payments", { where: { checkId: sale.checkId, status: "captured" }, limit: 1 });
  await db.insert("payments", {
    branchId: sale.branchId, checkId: sale.checkId, method, amount: -frozen.payable, tip: 0, tendered: null, change: null, reference: receipt.receiptNo, splitLabel: null,
    status: "refunded", takenBy: db.actorId, refundOf: orig?.id ?? null, ...(opts.payMethodId ? { payMethodId: opts.payMethodId } : {}),
  });
  const ledgerError = await post(db, sale.branchId, (l) =>
    postReturn(l, bill, toFinancePayments(tenders), { date: businessDate(), receiptId: receipt.receiptNo, originalReceiptId: sale.receiptNo, branch: sale.branchId, drawer: opts.device }),
  );
  await db.audit("payment.refund", "receipts", receipt.id, { of: sale.receiptNo, total: frozen.payable, method, reason: opts.reason, lines: picks }, opts.approvedBy);
  // مرتجع والطلب لسه في المطبخ أو ما اتسلمش: الصنف اللي اترجع كله بيتلغي، فطابعة المطبخ بتطلع ورقة «إلغاء»
  const ids = picks.filter((p) => p.qty > 0).map((p) => p.lineId);
  if (ids.length) {
    const its = await db.list("orderItems", { where: { id: ids } }).catch(() => []);
    for (const it of its) {
      const p = picks.find((x) => x.lineId === it.id);
      if (!p || p.qty < it.qty || !(it.status === "sent" || it.status === "preparing" || it.status === "ready")) continue;
      await db.update("orderItems", it.id, { status: "void", voidReason: `مرتجع ${receipt.receiptNo}${opts.reason ? ` · ${opts.reason}` : ""}`, voidedBy: opts.approvedBy ?? db.actorId ?? null }).catch(() => undefined);
    }
  }
  return { receipt, etaError, ledgerError, zatca };
}

/** What is still returnable on a sale (qty per line, after earlier returns). */
export function returnable(sale: Receipt, returns: Receipt[]): Map<string, number> {
  const m = new Map(sale.bill.lines.map((l) => [l.id, l.qty]));
  for (const r of returns) for (const l of r.bill.lines) m.set(l.id, Math.max(0, (m.get(l.id) ?? 0) - l.qty));
  return m;
}

/* ───────── shifts & drawer ───────── */

export async function openShift(db: Db, device: string, openingFloat: Units) {
  const branchId = db.branchId ?? (await db.list("branches", { where: { isDefault: true } }))[0]?.id;
  if (!branchId) throw new Error("no branch");
  const [cur] = await db.list("shifts", { where: { branchId, device, status: "open" } });
  if (cur) return cur;
  const s = await db.insert("shifts", {
    branchId, device, openedBy: db.actorId, closedBy: null, status: "open", openingFloat: toPiastre(openingFloat), openedAt: nowIso(), closedAt: null,
    countedCash: null, expectedCash: null, difference: null, zNumber: null, zReport: null,
  });
  await db.audit("shift.open", "shifts", s.id, { device, float: s.openingFloat });
  return s;
}

const MOVE_ACCOUNT = { in: ACCOUNTS.capital, out: ACCOUNTS.pettyExpenses };

export async function cashMove(db: Db, shift: Shift, kind: CashMoveKind, amount: Units, reason: string, approvedBy: string | null) {
  const m = await db.insert("cashMovements", { branchId: shift.branchId, shiftId: shift.id, kind, amount: kind === "no_sale" ? 0 : toPiastre(amount), reason: reason.trim(), actorId: db.actorId, approvedBy });
  if (kind !== "no_sale")
    await post(db, shift.branchId, (l) =>
      postCashMove(l, { kind, amount: toAmount(m.amount), reason: m.reason, account: MOVE_ACCOUNT[kind] }, { date: businessDate(), id: m.id, branch: shift.branchId, drawer: shift.device }),
    );
  await db.audit(kind === "no_sale" ? "drawer.open" : `drawer.${kind}`, "cashMovements", m.id, { amount: m.amount, reason: m.reason }, approvedBy);
  return m;
}

/** Z report in Units (JSON-safe) — what is frozen on the shift row and printed. */
export interface ZReportU {
  shiftId: string;
  device: string;
  openedAt: string;
  closedAt: string;
  firstNumber: number | null;
  lastNumber: number | null;
  /** receipt numbers of the device not in this shift (older reports have none) */
  missing?: number[];
  /** فواتير مفتوحة اترحلت مع تسليم الوردية */
  carried?: { count: number; total: Units; numbers: number[] };
  sales: { count: number; net: Units; service: Units; vat: Units; delivery: Units; discount: Units; total: Units };
  returns: { count: number; net: Units; vat: Units; total: Units };
  byCategory: Record<string, Units>;
  byMethod: Record<string, Units>;
  tips: Units;
  rounding: Units;
  cash: { opening: Units; sales: Units; refunds: Units; moveIn: Units; moveOut: Units; expected: Units; counted: Units | null; difference: Units | null };
  vatDue: Units;
  /** رسوم توصيل لصالح المندوب: مش في المبيعات ولا في المتوقع في الدرج */
  driverFees?: Units;
  /** طرق الدفع بالمرتجع، تطبيقات التوصيل، رسوم التوصيل، الفواتير المفتوحة لكل نوع */
  detail?: ZDetail;
  /** عدّ طرق الدفع التانية عند الإقفال (Saqr 2026-12-12) */
  methodCounts?: MethodCount[];
  /** تقريب الكاش والعملات الأجنبية في الدرج (0117) */
  till?: ZTill;
}

/**
 * رسوم التوصيل اللي المندوب بياخدها من الكاشير في فواتير الوردية: نصيب مقدم الخدمة من رسوم كل فاتورة
 * لو طريقة التحصيل «تحصيل يومي من الكاشير» (المندوب بيحاسب بالصافي)، وبيتخصم من الدرج مهما كانت طريقة الدفع.
 * «رسوم شهرية ثابتة» و«خارج الفاتورة» ما بيخصموش حاجة (9:25).
 */
export function driverFeesOf(receipts: Pick<Receipt, "kind" | "checkId" | "payments">[], orders: Pick<Order, "checkId" | "mode" | "deliveryFee" | "delivery">[], methods: DeliveryMethod[]): Units {
  let sum = 0;
  for (const r of receipts) {
    if (r.kind !== "SC") continue;
    const o = orders.find((x) => x.checkId === r.checkId && x.mode === "delivery");
    const m = o ? methods.find((x) => x.id === o.delivery?.providerId) : null;
    if (!o || !m || !o.deliveryFee) continue;
    sum += takenAtTill(m, o.deliveryFee);
  }
  return sum as Units;
}

/** takes the driver's fees out of the shift's sales and expected cash */
export function withDriverFees(zu: ZReportU, fees: Units): ZReportU {
  if (!fees) return zu;
  const expected = (zu.cash.expected - fees) as Units;
  return {
    ...zu,
    driverFees: fees,
    sales: { ...zu.sales, delivery: (zu.sales.delivery - fees) as Units, total: (zu.sales.total - fees) as Units },
    cash: { ...zu.cash, expected, difference: zu.cash.counted == null ? null : ((zu.cash.counted - expected) as Units) },
  };
}

/** تقريب الكاش + العملات الأجنبية: سطر في Z لكل عملة، والكاش المتوقع بالجنيه بعد التقريب ومن غير اللي اتدفع بعملة تانية */
export function withTill(zu: ZReportU, receipts: Pick<Receipt, "kind" | "shiftId" | "device" | "issuedAt" | "payments">[]): ZReportU {
  const mine = receipts.filter((r) => r.shiftId === zu.shiftId || (!r.shiftId && r.device === zu.device && r.issuedAt >= zu.openedAt && r.issuedAt <= zu.closedAt));
  const t = zTill(mine.map((r) => ({ kind: r.kind === "SC" ? "sale" : "return", payments: r.payments as TillPay[] })));
  if (!t.cashRounding && !Object.keys(t.byCurrency).length) return zu;
  const expected = expectedCashEgp(zu.cash.expected, t);
  return { ...zu, till: t, cash: { ...zu.cash, expected, difference: zu.cash.counted == null ? null : ((zu.cash.counted - expected) as Units) } };
}

/** loads what driverFeesOf needs for a shift's receipts */
export async function shiftDriverFees(db: Db, receipts: Receipt[]): Promise<Units> {
  const ids = [...new Set(receipts.filter((r) => r.kind === "SC").map((r) => r.checkId))];
  if (!ids.length) return 0 as Units;
  const [orders, fin] = await Promise.all([db.list("orders", { where: { checkId: ids, mode: "delivery" } }), db.list("finSettings", {}).catch(() => [])]);
  if (!orders.length) return 0 as Units;
  return driverFeesOf(receipts, orders, methodsOf(((fin[0] as { data?: object } | undefined)?.data ?? {}) as never));
}

export function zToUnits(z: ZReport): ZReportU {
  const conv = (v: unknown): unknown => (typeof v === "bigint" ? fromAmount(v) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, conv(x)])) : v);
  return conv(z) as ZReportU;
}

/** receipts issued on the shift's till since it opened by a screen that passed no shift (they count in the shift) */
export const looseReceipts = (shift: Pick<Shift, "branchId" | "device" | "openedAt">) => ({ where: { branchId: shift.branchId, device: shift.device, shiftId: null }, gte: { issuedAt: shift.openedAt } });

export function buildZ(shift: Shift, receipts: Receipt[], moves: { kind: CashMoveKind; amount: Units; reason: string }[], counted: Units | null, closedAt = nowIso()): ZReport {
  // a receipt issued on this till while the shift was open, from a screen that passed no shift, belongs to it
  const mine = (r: Receipt) => r.shiftId === shift.id || (!r.shiftId && r.branchId === shift.branchId && r.device === shift.device && r.issuedAt >= shift.openedAt && r.issuedAt <= closedAt);
  const docs: ShiftDoc[] = receipts
    .filter(mine)
    .sort((a, b) => a.seq - b.seq)
    .map((r) => ({ number: r.seq, kind: r.kind === "SC" ? "sale" : "return", bill: toFinanceBill(r.bill), payments: toFinancePayments(r.payments), at: r.issuedAt }));
  return zReport({
    shiftId: shift.id,
    device: shift.device,
    openedAt: shift.openedAt,
    closedAt,
    openingFloat: toAmount(shift.openingFloat),
    docs,
    moves: moves.filter((m) => m.kind !== "no_sale").map((m) => ({ kind: m.kind as "in" | "out", amount: toAmount(m.amount), reason: m.reason })),
    counted: counted == null ? null : toAmount(counted),
  });
}

/** loads what zDetail needs (the receipts' orders and the order types) */
export async function loadZDetail(db: Db, receipts: Receipt[], open: { check: Check; order: Order | null }[] = []): Promise<ZDetail | undefined> {
  try {
    const ids = [...new Set(receipts.map((r) => r.checkId))];
    const [orders, [settings]] = await Promise.all([ids.length ? db.list("orders", { where: { checkId: ids } }) : Promise.resolve([] as Order[]), db.list("settings")]);
    return zDetail(receipts, orders, zChannelOf(settings ?? null), open);
  } catch {
    return undefined;
  }
}

export async function closeShift(db: Db, shift: Shift, counted: Units, carried?: ZReportU["carried"], open: { check: Check; order: Order | null }[] = [], methodCounts: MethodCount[] = []) {
  const [own, loose] = await Promise.all([db.list("receipts", { where: { shiftId: shift.id } }), db.list("receipts", looseReceipts(shift))]);
  const receipts = [...own, ...loose];
  const moves = await db.list("cashMovements", { where: { shiftId: shift.id } });
  const closedAt = nowIso();
  const z = buildZ(shift, receipts, moves, toPiastre(counted), closedAt);
  const prev = await db.list("shifts", { where: { branchId: shift.branchId, device: shift.device, status: "closed" }, orderBy: [{ field: "zNumber", dir: "desc" }], limit: 1 });
  const zNumber = (prev[0]?.zNumber ?? 0) + 1;
  const mineR = receipts.filter((r) => r.shiftId === shift.id || (!r.shiftId && r.issuedAt <= closedAt));
  const detail = await loadZDetail(db, mineR, open);
  const zu: ZReportU = withTill(withDriverFees({ ...zToUnits(z), ...(carried?.count ? { carried } : {}), ...(detail ? { detail } : {}), ...(methodCounts.length ? { methodCounts } : {}) }, await shiftDriverFees(db, receipts)), receipts);
  const row = await db.update("shifts", shift.id, {
    status: "closed", closedAt, closedBy: db.actorId, countedCash: toPiastre(counted), expectedCash: zu.cash.expected, difference: zu.cash.difference, zNumber, zReport: zu as unknown as Record<string, unknown>,
  });
  await post(db, shift.branchId, (l) => postDrawerCount(l, z.cash.expected, z.cash.counted ?? z.cash.expected, { date: businessDate(), id: shift.id, branch: shift.branchId, drawer: shift.device }));
  await db.audit("shift.close", "shifts", shift.id, { zNumber, expected: zu.cash.expected, counted: toPiastre(counted), difference: zu.cash.difference });
  return { shift: row, z: zu, zNumber };
}
