/**
 * ترحيل الكاشير للحسابات. Saqr 2026-12-09: bills on an employee's or customer's account and the drawer's paid in / paid out
 * post right away; the shift's short goes on its owner's account, its over on فائض الورديات; every other closed bill
 * posts after «إقفال اليوم», each bill its own entry (sales, discount, delivery fee, tax, service) against the account
 * of how it was paid, dated the work day. Shifts posted before as one ملخص مبيعات stay as they are.
 * The cashier cannot write the journal, so a manager's or accountant's open app posts the waiting shifts (like the
 * warehouses' sync). Safe to run again: a shift is posted once.
 */
import type { Db } from "@/data/hooks";
import type { FinAccount, FinEntry } from "@/data/financeTypes";
import type { PaymentMethod, Receipt, Shift } from "@/data/types";
import type { Units } from "@/lib/money";
import { cairoDay, JournalError } from "./journal";
import { journalContext, postSystem, type Actor } from "./journalOps";
import { DRIVER, methodsOf, onInvoice } from "./delivery";
import { openCustomerAccount } from "./customerCredit";
import { partyAccount } from "./parties";
import { payMethodsOf } from "./payMethods";
import { EMPLOYEE_LINK } from "./payroll";
import { deliveryParties, linkedAccount, SALES_DAY, salesIds, salesLines, salesOf, type SalesDeliveryFee, type SalesInput } from "./sales";
import { ensureKeyAccounts } from "./keyAccounts";

/** shifts closed before the till joined الحسابات stay out (the backup system booked those in its own ledger) */
export const POS_FROM = "2026-11-23";

export const METHOD_LABEL: Record<PaymentMethod, string> = { cash: "كاش", card: "فيزا", wallet: "محفظة", instapay: "انستاباي", online: "دفع أونلاين", gift_card: "كارت هدية", employee: "على حساب موظف", customer: "آجل على حساب زبون" };
/** the account each payment method lands on (ربط الحسابات); cash goes to the branch's till */
const METHOD_KEY: Record<PaymentMethod, string | null> = { cash: null, card: "wallet.card", wallet: "wallet.vodafone", instapay: "wallet.instapay", online: "wallet.card", gift_card: null, employee: null, customer: null };
const CHANNEL_OF: Record<string, string> = { "dine-in": "sales.dinein", takeaway: "sales.takeaway", delivery: "sales.delivery" };

type Ctx = Awaited<ReturnType<typeof journalContext>>;

/** حساب صندوق جهاز كاشير في الشجرة (Saqr 2026-12-08) */
/** موظف الرواتب المربوط بالمستخدم: ملف الموظف أولاً، وبعده ملف الشراء على الحساب */
export async function finEmployeeOf(db: Db, memberId: string): Promise<string | null> {
  const [file] = await db.list("hrDocs", { where: { kind: "file", memberId }, limit: 1 }).catch(() => []);
  const a = (file?.data as { finEmployeeId?: string | null } | undefined)?.finEmployeeId;
  if (a) return a;
  const [p] = await db.list("staffRequests", { where: { kind: "profile", memberId }, limit: 1 });
  return ((p?.data as { finEmployeeId?: string | null } | undefined)?.finEmployeeId) || null;
}

export const BOX_LINK = "posDevice";
export const boxAccount = (j: Pick<Ctx, "accounts">, deviceId: string | null | undefined): FinAccount | null =>
  (deviceId && j.accounts.find((a) => a.linkType === BOX_LINK && a.linkId === deviceId && a.active && a.postable)) || null;

/** the branch's till (خزينة الفرع): a cash account of the branch under خزائن الفروع that is not a device's box, else the linked one */
export function tillAccount(j: Ctx, branchId: string | null): FinAccount {
  const parent = j.accounts.find((a) => a.code === j.settings.links["cash.branches"]);
  const own = j.accounts.filter((a) => a.postable && a.active && a.kind === "cash" && a.linkType !== BOX_LINK && a.branchId && a.branchId === branchId && (!parent || a.code.startsWith(parent.code))).sort((a, b) => a.code.localeCompare(b.code))[0];
  if (own) return own;
  const id = linkedAccount(j, "cash.branches");
  return j.accounts.find((a) => a.id === id)!;
}

/** The summary of one shift, from its receipts (sales and returns) and its drawer count. */
export function shiftSales(shift: Pick<Shift, "id" | "device" | "zNumber" | "difference">, receipts: Receipt[], accountOf: (m: PaymentMethod, r?: Receipt, payMethodId?: string | null) => string, deliveryOf: (r: Receipt) => { methodId: string; driverId: string | null } | null = () => null): SalesInput {
  const channels: Record<string, Units> = {};
  // رسوم التوصيل لكل مقدم خدمة (ومندوب): each is split between its beneficiary and the revenue (خدمة التوصيل)
  const delivery = new Map<string, SalesDeliveryFee>();
  const pay = new Map<string, Units>();
  let fees = 0, discounts = 0, returns = 0, tips = 0, vat = 0, orders = 0;
  const add = (m: PaymentMethod, v: Units, r?: Receipt, pm?: string | null) => { const id = accountOf(m, r, pm); pay.set(id, (pay.get(id) ?? 0) + v); };
  for (const r of receipts) {
    const b = r.bill;
    const tip = r.payments.reduce((s, p) => s + (p.tip || 0), 0);
    if (r.kind === "SC") {
      orders++;
      const key = CHANNEL_OF[b.mode] ?? "sales.takeaway";
      channels[key] = (channels[key] ?? 0) + b.net + b.discount;
      discounts += b.discount;
      const who = b.deliveryFee ? deliveryOf(r) : null;
      if (who) { const k = `${who.methodId}|${who.driverId ?? ""}`; const l = delivery.get(k) ?? { methodId: who.methodId, driverId: who.driverId, amount: 0 }; l.amount += b.deliveryFee; delivery.set(k, l); }
      else fees += b.deliveryFee;
      vat += b.vat + b.deliveryVat;
      tips += b.service + tip;
      for (const p of r.payments) add(p.method, p.amount + (p.tip || 0), r, p.payMethodId);
    } else {
      // a return: its value net of tax, its tax and service come off; the money went back by its method
      returns += b.net + b.deliveryFee;
      vat -= b.vat + b.deliveryVat;
      tips -= b.service + tip;
      for (const p of r.payments) add(p.method, -(p.amount + (p.tip || 0)), r, p.payMethodId);
    }
  }
  // the drawer count: over (+) or short (−) against what the till expected sits with the cash
  if (shift.difference) add("cash", shift.difference);
  return {
    delivery: [...delivery.values()],
    shift: `الكاشير ${shift.device} · وردية Z${shift.zNumber ?? ""}`.trim(), channels, fees, discounts, returns, tips: Math.max(0, tips), vatBp: 0, inclusive: false,
    payments: [...pay].map(([accountId, amount]) => ({ accountId, amount })), orders, note: "ترحيل تلقائي من الكاشير", vatAmount: Math.max(0, vat), shiftId: shift.id,
  };
}

export interface PosSyncResult { posted: number; problems: string[] }
let running: Promise<PosSyncResult> | null = null;

/** Posts every closed shift that has no summary yet. One run at a time per app. */
export function syncShifts(db: Db, actor: Actor): Promise<PosSyncResult> {
  running ??= run(db, actor).finally(() => { running = null; });
  return running;
}

export const CREDIT_SRC = "pos-credit";
export const SHIFT_DIFF_SRC = "pos-shift-diff";
export const DRAWER_SRC = "pos-drawer";
/** فاتورة بيع مقفولة بتترحّل لوحدها بعد إقفال اليوم (Saqr 2026-12-09) */
export const SALE_SRC = "pos-sale";
/** the shifts whose sales are in الحسابات: per-receipt entries (meta.shiftId) or the older shift summary */
export const postedShiftEntries = (entries: Pick<FinEntry, "id" | "sourceType" | "reversedBy" | "meta">[]) => {
  const m = new Map<string, string>();
  for (const e of entries) if ((e.sourceType === SALE_SRC || e.sourceType === CREDIT_SRC) && !e.reversedBy && typeof e.meta?.shiftId === "string" && !m.has(e.meta.shiftId)) m.set(e.meta.shiftId, e.id);
  return m;
};
const CREDIT_METHODS: PaymentMethod[] = ["employee", "customer"];
const isCredit = (r: Pick<Receipt, "payments">) => r.payments.some((p) => CREDIT_METHODS.includes(p.method));

async function run(db: Db, actor: Actor): Promise<PosSyncResult> {
  const out: PosSyncResult = { posted: 0, problems: [] };
  let j = await journalContext(db);
  const start = j.settings.startDate;
  if (!j.accounts.length) return { posted: 0, problems: ["شجرة الحسابات لسه ما اتعملتش"] };
  if (!start) return { posted: 0, problems: ["اختار تاريخ بداية القيود التلقائية من إعدادات الحسابات الأول"] };
  const from = start > POS_FROM ? start : POS_FROM;
  const done = new Set((await db.list("finDocs", { where: { kind: SALES_DAY } })).filter((d) => d.status === "posted").map((d) => salesOf(d).shiftId).filter(Boolean));
  const finData = (await db.list("finSettings"))[0]?.data ?? {};
  const methods = methodsOf(finData);
  /** طرق الدفع للبيع (Saqr 2026-12-04): a non-cash method posts to its own account (طلبات تحت التسوية، بنك…) */
  const pmAccount = new Map(payMethodsOf(finData as never, "sales").map((m) => [m.id, m.accountId]));
  const drivers = await db.list("finDocs", { where: { kind: DRIVER } });
  const memberRows = await db.list("memberships");
  const members = new Map(memberRows.map((m) => [m.id, m.name]));
  /** the provider chosen at the till for the order of a receipt, and its driver when he is one of خدمة التوصيل's drivers */
  const orderOfCheck = async (checkId: string) => (await db.list("orders", { where: { checkId } })).find((o) => o.delivery?.providerId) ?? null;
  // كاش كل وردية على صندوق الجهاز اللي اشتغلت عليه (Saqr 2026-12-08), else the branch's till as before
  const devices = (await db.list("staffRequests", { where: { kind: "device" } })).filter((r) => r.status !== "cancelled");
  const deviceIdOf = (code: string) => devices.find((r) => String((r.data as { code?: string }).code ?? "").toUpperCase() === code.toUpperCase())?.id ?? null;
  const tillOf = (s: Pick<Shift, "device" | "branchId">) => (boxAccount(j, deviceIdOf(s.device)) ?? tillAccount(j, s.branchId)).id;
  const posted = (src: string) => new Set(j.entries.filter((e) => e.sourceType === src && !e.reversedBy).map((e) => e.sourceId));

  /** the accounts the money of these receipts goes to, and the delivery provider of each */
  const receiptAccounts = async (s: Pick<Shift, "device" | "branchId">, receipts: Receipt[]) => {
    const till = tillOf(s);
    // على حساب موظف (Saqr 2026-12-04): على حساب الموظف (سلف الموظفين) زي فاتورة مبيعات الموظفين، فبيتخصم من مرتبه
    const staffAcc = new Map<string, string>();
    for (const r of receipts) if (r.payments.some((p) => p.method === "employee") && !staffAcc.has(r.checkId)) {
      const [q] = await db.list("staffRequests", { where: { kind: "request", checkId: r.checkId, status: "used" }, limit: 1 });
      if (!q) throw new JournalError(`فاتورة ${r.receiptNo} على حساب موظف من غير موافقته`);
      const d = q.data as { name?: string; finEmployeeId?: string | null };
      // the payroll employee as linked now (Saqr 12-09: linked in ملف الموظف after the bill, or never copied to the buy profile)
      const finId = d.finEmployeeId || (q.memberId ? await finEmployeeOf(db, q.memberId) : null);
      const acc = await partyAccount(db, { key: "staff.advances", linkType: EMPLOYEE_LINK, linkId: finId || `member:${q.memberId}`, name: d.name ?? "", kind: "employee" });
      staffAcc.set(r.checkId, acc.id);
    }
    // آجل على حساب زبون (Saqr 2026-12-09): على حساب الزبون تحت العملاء
    const custAcc = new Map<string, string>();
    for (const r of receipts) if (r.payments.some((p) => p.method === "customer") && !custAcc.has(r.checkId)) {
      const [p] = await db.list("payments", { where: { checkId: r.checkId, method: "customer" }, limit: 1 });
      const c = p?.reference ? await db.get("customers", p.reference) : null;
      if (!c) throw new JournalError(`فاتورة ${r.receiptNo} آجل على زبون مش موجود`);
      custAcc.set(r.checkId, (await openCustomerAccount(db, c)).id);
    }
    const accountOf = (m: PaymentMethod, r?: Receipt, pm?: string | null) => m === "customer" && r && custAcc.has(r.checkId) ? custAcc.get(r.checkId)! : (m !== "cash" && m !== "employee" && pm && pmAccount.get(pm) && j.byId.get(pmAccount.get(pm)!)?.active !== false && j.byId.has(pmAccount.get(pm)!) ? pmAccount.get(pm)! : m === "employee" && r && staffAcc.has(r.checkId) ? staffAcc.get(r.checkId)! : METHOD_KEY[m] ? linkedAccount(j, METHOD_KEY[m]!) : till);
    const who = new Map<string, { methodId: string; driverId: string | null } | null>();
    for (const r of receipts) if (r.kind === "SC" && r.bill.deliveryFee) {
      const o = await orderOfCheck(r.checkId);
      const m = methods.find((x) => x.id === o?.delivery?.providerId);
      if (!o || !m || !onInvoice(m)) { who.set(r.id, null); continue; }
      const name = o.driverId ? members.get(o.driverId) : null;
      const drv = drivers.find((d) => d.id === o.driverId) ?? (name ? drivers.find((d) => d.name.trim() === name.trim()) : undefined);
      who.set(r.id, { methodId: m.id, driverId: m.beneficiary === "driver" ? drv?.id ?? null : null });
    }
    return { accountOf, deliveryOf: (r: Receipt) => who.get(r.id) ?? null };
  };

  // ١) البيع على حساب موظف أو آجل على زبون بيترحّل فوراً (Saqr 2026-12-09)، مش مستني إقفال الوردية
  const credit = posted(CREDIT_SRC);
  const recent = (await db.list("receipts", { gte: { issuedAt: `${from}T00:00:00.000Z` } })).filter((r) => cairoDay(r.issuedAt) >= from).sort((x, y) => x.issuedAt.localeCompare(y.issuedAt));
  const creditSc = new Set(recent.filter((r) => r.kind === "SC" && isCredit(r)).map((r) => r.id));
  const shiftCache = new Map<string, Shift | null>();
  for (const r of recent) {
    if (credit.has(r.id) || !r.shiftId || done.has(r.shiftId)) continue;
    if (!(isCredit(r) || (r.kind === "RC" && r.refundOf && (creditSc.has(r.refundOf) || credit.has(r.refundOf))))) continue;
    try {
      if (!shiftCache.has(r.shiftId)) shiftCache.set(r.shiftId, await db.get("shifts", r.shiftId));
      const s = shiftCache.get(r.shiftId);
      if (!s) continue;
      const { accountOf, deliveryOf } = await receiptAccounts(s, [r]);
      const input = shiftSales({ ...s, difference: 0 }, [r], accountOf, deliveryOf);
      const { partyIds } = await deliveryParties(db, { ...input, shiftId: s.id }, methods);
      // accounts opened just now (the customer's, the employee's) are in a fresh read of the chart
      j = await journalContext(db);
      const lines = salesLines(input, salesIds(j, partyIds), s.branchId, methods);
      const how = [...new Set(r.payments.map((p) => METHOD_LABEL[p.method]))].join(" + ");
      await postSystem(db, { date: cairoDay(r.issuedAt), memo: `${r.kind === "RC" ? "مرتجع" : "فاتورة"} ${r.receiptNo} · ${how}`, lines, branchId: s.branchId, kind: "auto", sourceType: CREDIT_SRC, sourceId: r.id, meta: { shiftId: s.id, receiptNo: r.receiptNo } }, j);
      credit.add(r.id);
      out.posted++;
    } catch (e) {
      out.problems.push(`فاتورة ${r.receiptNo}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // ٢) إيداع وصرف الدرج بيترحّلوا فوراً (ترحيل وإستلام الخزينة ليهم قيدهم في postSafeMoves)
  try {
    out.posted += await postDrawerMoves(db, from, tillOf);
  } catch (e) {
    out.problems.push(`إيداع وصرف الدرج: ${e instanceof Error ? e.message : String(e)}`);
  }
  j = await journalContext(db);

  // ٣) العجز والفائض عند إقفال الوردية: العجز على صاحب الوردية والفائض لحساب فائض الورديات
  const shifts = (await db.list("shifts", { where: { status: "closed" } })).filter((s) => s.closedAt && cairoDay(s.openedAt) >= from).sort((a, b) => (a.closedAt ?? "").localeCompare(b.closedAt ?? ""));
  const diffs = posted(SHIFT_DIFF_SRC);
  for (const s of shifts) {
    if (!s.difference || diffs.has(s.id) || done.has(s.id)) continue;
    try {
      await postShiftDiff(db, s, tillOf(s), memberRows.find((m) => m.id === s.openedBy) ?? null);
      out.posted++;
    } catch (e) {
      out.problems.push(`وردية ${s.device} Z${s.zNumber ?? ""}: ${e instanceof JournalError || e instanceof Error ? e.message : String(e)}`);
    }
  }
  j = await journalContext(db);

  // ٤) فواتير البيع المقفولة بتترحّل بعد إقفال اليوم (Saqr 2026-12-09)، كل فاتورة بقيد لوحدها على حساب طريقة الدفع بتاعتها، بتاريخ يوم الشغل
  const sold = posted(SALE_SRC);
  const closes = (await db.list("staffRequests", { where: { kind: "dayclose" } })).filter((r) => r.kind === "dayclose" && r.status !== "cancelled").map((r) => ({ branchId: r.branchId, ...(r.data as { day: string; fromAt: string; toAt: string }) })).filter((c) => c.day >= from && c.fromAt && c.toAt);
  for (const c of closes.sort((a, b) => a.toAt.localeCompare(b.toAt))) {
    const rows = recent.filter((r) => r.issuedAt >= c.fromAt && r.issuedAt < c.toAt && (!c.branchId || r.branchId === c.branchId));
    for (const r of rows) {
      if (sold.has(r.id) || credit.has(r.id) || (r.shiftId && done.has(r.shiftId))) continue;
      try {
        if (r.shiftId && !shiftCache.has(r.shiftId)) shiftCache.set(r.shiftId, await db.get("shifts", r.shiftId));
        const s = (r.shiftId ? shiftCache.get(r.shiftId) : null) ?? { id: "", device: "", zNumber: null, branchId: r.branchId, difference: 0 };
        const { accountOf, deliveryOf } = await receiptAccounts(s, [r]);
        const input = shiftSales({ ...s, difference: 0 }, [r], accountOf, deliveryOf);
        const { partyIds } = await deliveryParties(db, { ...input, shiftId: s.id || undefined }, methods);
        if (partyIds.some((id) => id && !j.byId.has(id))) j = await journalContext(db);
        const lines = salesLines(input, salesIds(j, partyIds), r.branchId, methods);
        const how = [...new Set(r.payments.map((p) => METHOD_LABEL[p.method]))].join(" + ");
        await postSystem(db, { date: c.day, memo: `${r.kind === "RC" ? "مرتجع" : "فاتورة"} ${r.receiptNo} · ${how}`, lines, branchId: r.branchId, kind: "auto", sourceType: SALE_SRC, sourceId: r.id, meta: { shiftId: s.id || null, receiptNo: r.receiptNo, day: c.day } }, j);
        sold.add(r.id);
        out.posted++;
      } catch (e) {
        out.problems.push(`فاتورة ${r.receiptNo}: ${e instanceof JournalError || e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  try {
    out.posted += await postSafeMoves(db, j);
  } catch (e) {
    out.problems.push(`ترحيلات الصناديق: ${e instanceof Error ? e.message : String(e)}`);
  }
  return out;
}

/**
 * عجز وفائض الوردية (Saqr 2026-12-09): العجز بيتقيد على حساب صاحب الوردية (سلف وعهد الموظفين، فبيتخصم من مرتبه)،
 * والفائض على «فائض الورديات» في الإيرادات الأخرى. Safe to run again: one entry per shift.
 */
async function postShiftDiff(db: Db, s: Shift, till: string, owner: { id: string; name: string } | null): Promise<void> {
  const d = s.difference ?? 0;
  if (!d) return;
  const b = { branchId: s.branchId };
  const label = `وردية ${s.device} Z${s.zNumber ?? ""}`.trim();
  let other: string;
  if (d < 0) {
    const finId = owner ? await finEmployeeOf(db, owner.id) : null;
    other = owner
      ? (await partyAccount(db, { key: "staff.advances", linkType: EMPLOYEE_LINK, linkId: finId || `member:${owner.id}`, name: owner.name, kind: "employee" })).id
      : linkedAccount(await journalContext(db), "cash.diff");
  } else {
    await ensureKeyAccounts(db, ["shift.surplus"]);
    other = linkedAccount(await journalContext(db), "shift.surplus");
  }
  const memo = d < 0 ? `عجز ${label}${owner ? ` على ${owner.name}` : ""}` : `فائض ${label}`;
  const lines = d < 0
    ? [{ account: other, debit: -d as Units, credit: 0 as Units, memo, ...b }, { account: till, debit: 0 as Units, credit: -d as Units, memo, ...b }]
    : [{ account: till, debit: d as Units, credit: 0 as Units, memo, ...b }, { account: other, debit: 0 as Units, credit: d as Units, memo, ...b }];
  await postSystem(db, { date: cairoDay(s.closedAt ?? s.openedAt), memo, lines, branchId: s.branchId, kind: "auto", sourceType: SHIFT_DIFF_SRC, sourceId: s.id }, await journalContext(db));
}

/** إيداع وصرف درج الكاشير بيترحّلوا فوراً (Saqr 2026-12-09): الصرف على «مصروفات من درج الكاشير»، والإيداع على «إيداعات درج الكاشير تحت التسوية». */
async function postDrawerMoves(db: Db, from: string, tillOf: (s: Pick<Shift, "device" | "branchId">) => string): Promise<number> {
  const { isSafeReason } = await import("@/modules/pos/safeMoves");
  let j = await journalContext(db);
  const done = new Set(j.entries.filter((e) => e.sourceType === DRAWER_SRC && !e.reversedBy).map((e) => e.sourceId));
  const moves = (await db.list("cashMovements", { gte: { createdAt: `${from}T00:00:00.000Z` } }))
    .filter((m) => (m.kind === "in" || m.kind === "out") && m.amount > 0 && !done.has(m.id) && !isSafeReason(m.reason) && cairoDay(m.createdAt) >= from);
  if (!moves.length) return 0;
  await ensureKeyAccounts(db, ["drawer.in", "drawer.out"]);
  j = await journalContext(db);
  const shifts = new Map<string, Shift | null>();
  let n = 0;
  for (const m of moves) {
    if (!shifts.has(m.shiftId)) shifts.set(m.shiftId, await db.get("shifts", m.shiftId));
    const s = shifts.get(m.shiftId);
    if (!s) continue;
    const till = tillOf(s);
    const other = linkedAccount(j, m.kind === "out" ? "drawer.out" : "drawer.in");
    const memo = `${m.kind === "out" ? "صرف من" : "إيداع في"} درج الكاشير ${s.device}${m.reason ? ` · ${m.reason}` : ""}`;
    const b = { branchId: m.branchId };
    const lines = m.kind === "out"
      ? [{ account: other, debit: m.amount, credit: 0 as Units, memo, ...b }, { account: till, debit: 0 as Units, credit: m.amount, memo, ...b }]
      : [{ account: till, debit: m.amount, credit: 0 as Units, memo, ...b }, { account: other, debit: 0 as Units, credit: m.amount, memo, ...b }];
    await postSystem(db, { date: cairoDay(m.createdAt), memo, lines, branchId: m.branchId, kind: "auto", sourceType: DRAWER_SRC, sourceId: m.id, meta: { shiftId: s.id } }, j);
    n++;
  }
  return n;
}

/**
 * ترحيل نقود للخزينة / استلام من الخزينة (Saqr 2026-12-08): every move received at the safe (and approved by an
 * accountant when its device posts by hand) becomes one entry between the device's box and the branch's till.
 * A gap the safe keeper found on receipt goes to فروق خزينة. Safe to run again: a move is posted once.
 */
export async function postSafeMoves(db: Db, j: Ctx): Promise<number> {
  const { readyToPost, safeMoveOf, SAFE_LABEL } = await import("@/modules/pos/safeMoves");
  const rows = (await db.list("staffRequests", { where: { kind: "safemove", status: "approved" } })).filter(readyToPost);
  let n = 0;
  for (const r of rows) {
    const d = safeMoveOf(r);
    const box = boxAccount(j, d.deviceId);
    const safe = tillAccount(j, r.branchId);
    if (!box || !safe || box.id === safe.id) {
      if (d.postProblem !== "no-box") await db.update("staffRequests", r.id, { data: { ...r.data, postProblem: "no-box" } });
      continue;
    }
    const b = { branchId: r.branchId };
    const sent = d.amount;
    const got = d.dir === "toSafe" && d.receivedAmount != null ? d.receivedAmount : sent;
    const memo = `${SAFE_LABEL[d.dir]} وصل ${d.no} · ${d.deviceName} · بموافقة ${d.approvedByName}`;
    const lines = d.dir === "toSafe"
      ? [{ account: safe.id, debit: got, credit: 0 as Units, memo, ...b }, { account: box.id, debit: 0 as Units, credit: sent, memo, ...b }]
      : [{ account: box.id, debit: sent, credit: 0 as Units, memo, ...b }, { account: safe.id, debit: 0 as Units, credit: sent, memo, ...b }];
    if (got !== sent) {
      const diff = linkedAccount(j, "cash.diff");
      lines.push(got < sent ? { account: diff, debit: (sent - got) as Units, credit: 0 as Units, memo: "عجز استلام في الخزينة", ...b } : { account: diff, debit: 0 as Units, credit: (got - sent) as Units, memo: "زيادة استلام في الخزينة", ...b });
    }
    const e = await postSystem(db, { date: cairoDay(d.receivedAt ?? d.at), memo, lines, branchId: r.branchId, kind: "transfer", sourceType: "safemove", sourceId: r.id, meta: { voucherNo: `T${d.no}` } }, j);
    await db.update("staffRequests", r.id, { status: "used", data: { ...r.data, entryId: e?.id ?? null, postProblem: null } });
    n++;
  }
  return n;
}

/**
 * تعديل طريقة الدفع لفاتورة مقفولة (Saqr 2026-12-06): لو وردية الفاتورة اترحّلت للحسابات خلاص، قيد تصحيح بيحوّل المبلغ
 * من حساب الطريقة القديمة لحساب الطريقة الجديدة. لو لسه ما اترحّلتش، ترحيل الوردية بيقرا الطريقة الجديدة لوحده.
 */
export async function postPayMethodChange(
  db: Db,
  receipt: Pick<Receipt, "id" | "receiptNo" | "shiftId" | "branchId">,
  changes: { amount: Units; from: { method: PaymentMethod; payMethodId?: string | null }; to: { method: PaymentMethod; payMethodId?: string | null } }[],
): Promise<"posted" | "later" | "none"> {
  if (!receipt.shiftId || !changes.length) return "none";
  const posted = (await db.list("finDocs", { where: { kind: SALES_DAY } })).some((d) => d.status === "posted" && salesOf(d).shiftId === receipt.shiftId);
  if (!posted) return "later";
  const j = await journalContext(db);
  const finData = (await db.list("finSettings"))[0]?.data ?? {};
  const pmAccount = new Map(payMethodsOf(finData as never, "sales").map((m) => [m.id, m.accountId]));
  const till = tillAccount(j, receipt.branchId).id;
  const acc = (m: PaymentMethod, pm?: string | null) => (m !== "cash" && pm && pmAccount.get(pm) && j.byId.has(pmAccount.get(pm)!) && j.byId.get(pmAccount.get(pm)!)?.active !== false ? pmAccount.get(pm)! : METHOD_KEY[m] ? linkedAccount(j, METHOD_KEY[m]!) : till);
  const lines = changes.flatMap((c) => {
    const a = acc(c.to.method, c.to.payMethodId), b = acc(c.from.method, c.from.payMethodId);
    return a === b || !c.amount ? [] : [{ account: a, debit: c.amount, credit: 0, branchId: receipt.branchId }, { account: b, debit: 0, credit: c.amount, branchId: receipt.branchId }];
  });
  if (!lines.length) return "none";
  await postSystem(db, { date: cairoDay(new Date().toISOString()), memo: `تعديل طريقة دفع فاتورة ${receipt.receiptNo}`, lines, branchId: receipt.branchId, sourceType: "pos-pay-change", sourceId: `${receipt.id}:${Date.now()}` }, j);
  return "posted";
}
