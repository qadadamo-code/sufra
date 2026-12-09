/**
 * What the custody screens write. Every money step posts one journal entry through the journal API (submitEntry),
 * so a custody shows in the books, the trial balance and the treasury the moment it happens:
 *
 *   صرف عهدة          مدين عهدة <الموظف>         دائن الخزينة
 *   تسوية بمصروفات     مدين حسابات المصروف        دائن عهدة <الموظف>
 *   رد نقدية          مدين الخزينة               دائن عهدة <الموظف>
 *   تحميل أصل مفقود    مدين عهدة <الموظف>         دائن الحساب المختار (مصروفات متنوعة)
 *   فتح صندوق نثرية    مدين صندوق النثرية          دائن الخزينة
 *   سند نثرية         مدين حسابات المصروف        دائن صندوق النثرية
 *   تعويض النثرية      مدين صندوق النثرية          دائن الخزينة
 */
import type { Db } from "@/data/hooks";
import type { CcDoc, CcDocKind } from "@/data/ccDocTypes";
import type { FinEntry, FinLine } from "@/data/financeTypes";
import type { Units } from "@/lib/money";
import { nowIso } from "@/lib/time";
import { fiscalYear, JournalError } from "../finance/journal";
import { journalContext, submitEntry, type Actor } from "../finance/journalOps";
import { partyAccount } from "../finance/parties";
import { addMoneyAccount } from "../finance/treasuryOps";
import { nextVoucherNo } from "../finance/treasury";
import {
  custodyLedger, custodyProgress, dataOf, DEFAULT_RULES, handProblem, issueNeedsApproval, issueProblem, MEMBER_CUSTODY_LINK, nextCode, overdueCustody, piecesFree,
  replenishPlan, rulesOf, spendProblem, spendTotal, voucherNeedsApproval, accountBalance,
  type AssetCondition, type AssetHandData, type AssetItemData, type ClaimData, type CustodyData, type CustodyRules, type FundData, type IssueInput, type ReplenishData, type ReturnData, type SpendLine,
} from "./model";

export class CustodyError extends Error {}
/** who acts: `canApprove` = «اعتماد العهد والمصروفات» (it also lets the entry pass the journal's approval limit) */
export type CustodyActor = Actor;

const docsOf = (db: Db) => db.list("ccDocs");
const ev = (actor: Actor, action: string, note?: string) => ({ at: nowIso(), by: actor.name, action, ...(note ? { note } : {}) });

async function memberName(db: Db, memberId: string): Promise<{ name: string; branchId: string | null }> {
  const m = await db.get("memberships", memberId);
  if (!m) throw new CustodyError("الموظف غير موجود");
  return { name: m.name, branchId: m.branchIds?.[0] ?? db.branchId ?? null };
}
/** the member's own custody account (opened the first time) */
const custodyAccount = (db: Db, memberId: string, name: string) => partyAccount(db, { key: "staff.advances", linkType: MEMBER_CUSTODY_LINK, linkId: memberId, name: `عهدة ${name}`, kind: "employee" });

async function post(db: Db, kind: "payment" | "receipt" | "expense" | "transfer", f: { date: string; memo: string; branchId: string | null; lines: FinLine[]; meta: Record<string, unknown>; attachments?: FinEntry["attachments"] }, actor: Actor): Promise<FinEntry> {
  const j = await journalContext(db);
  const year = fiscalYear(f.date, j.settings.yearStartMonth);
  const no = nextVoucherNo(j.entries, kind, year);
  return submitEntry(db, null, { date: f.date, memo: f.memo, branchId: f.branchId, kind, sourceType: "voucher", sourceId: `${kind}:${year}:${no}`, lines: f.lines, attachments: f.attachments, meta: { voucherNo: no, ...f.meta } }, actor);
}
const statusOfEntry = (e: FinEntry) => (e.status === "posted" ? "posted" : "pending");

/* ───────── rules ───────── */

export async function loadRules(db: Db): Promise<{ row: CcDoc | null; rules: CustodyRules }> {
  const [row] = await db.list("ccDocs", { where: { kind: "custody-rules" } });
  return { row: row ?? null, rules: rulesOf(row) };
}
export async function saveRules(db: Db, patch: Partial<CustodyRules>): Promise<CcDoc> {
  const { row, rules } = await loadRules(db);
  const data = { ...DEFAULT_RULES, ...rules, ...patch } as unknown as Record<string, unknown>;
  return row ? db.update("ccDocs", row.id, { data }) : db.insert("ccDocs", { kind: "custody-rules", code: "", name: "قواعد العهد", branchId: null, memberId: null, status: "active", date: null, amount: 0, data, createdBy: db.actorId ?? null });
}

/* ───────── cash custody ───────── */

/** a new custody: given at once when the actor may approve it (or it is under the limit), otherwise it waits */
export async function requestCustody(db: Db, v: IssueInput, actor: Actor): Promise<CcDoc> {
  const { rules } = await loadRules(db);
  const docs = await docsOf(db);
  const j = await journalContext(db);
  const holding = custodyLedger(j.accounts, j.entries).get(v.memberId) ?? 0;
  const late = overdueCustody(docs, v.date, rules).filter((d) => d.memberId === v.memberId).length;
  const problem = issueProblem(v, rules, holding, late);
  if (problem) throw new CustodyError(problem);
  const who = await memberName(db, v.memberId);
  const data: CustodyData = { purpose: v.purpose.trim(), moneyId: v.moneyId ?? null, dueDate: v.dueDate ?? null, entryId: null, requestedByName: actor.name, history: [ev(actor, "طلب")] };
  const doc = await db.insert("ccDocs", { kind: "custody", code: nextCode(docs, "custody"), name: who.name, branchId: who.branchId, memberId: v.memberId, status: "requested", date: v.date, amount: v.amount, data: data as unknown as Record<string, unknown>, createdBy: actor.id });
  if (!issueNeedsApproval(v.amount, rules, actor.canApprove) && v.moneyId) return issueCustody(db, doc.id, { moneyId: v.moneyId }, actor);
  return doc;
}

/** اعتماد وصرف: the cash leaves the treasury into the member's custody account */
export async function issueCustody(db: Db, id: string, f: { moneyId: string; date?: string }, actor: Actor): Promise<CcDoc> {
  const doc = await db.get("ccDocs", id);
  if (!doc || doc.kind !== "custody") throw new CustodyError("العهدة غير موجودة");
  if (doc.status !== "requested") throw new CustodyError("العهدة اتصرفت أو اتقفلت بالفعل");
  if (!f.moneyId) throw new CustodyError("اختر الخزينة اللي هتصرف منها");
  const { rules } = await loadRules(db);
  if (issueNeedsApproval(doc.amount, rules, actor.canApprove)) throw new CustodyError("العهدة دي محتاجة اعتماد من حد عنده «اعتماد العهد والمصروفات»");
  const acc = await custodyAccount(db, doc.memberId!, doc.name);
  const d = dataOf<CustodyData>(doc);
  const date = f.date ?? doc.date ?? nowIso().slice(0, 10);
  const entry = await post(db, "payment", { date, memo: `صرف عهدة ${doc.code}: ${doc.name} — ${d.purpose}`, branchId: doc.branchId, lines: [{ account: acc.id, debit: doc.amount, credit: 0 }, { account: f.moneyId, debit: 0, credit: doc.amount }], meta: { party: doc.name, memberId: doc.memberId, custodyId: doc.id } }, actor);
  await db.audit("custody.issue", "ccDocs", doc.id, { amount: doc.amount, memberId: doc.memberId, entryId: entry.id }, actor.id);
  return db.update("ccDocs", doc.id, { status: "issued", date, data: { ...doc.data, moneyId: f.moneyId, entryId: entry.id, approvedByName: actor.name, history: [...d.history, ev(actor, "صرف")] } });
}

export async function rejectCustody(db: Db, id: string, reason: string, actor: Actor): Promise<CcDoc> {
  const doc = await db.get("ccDocs", id);
  if (!doc || doc.kind !== "custody" || doc.status !== "requested") throw new CustodyError("الطلب مش مستني اعتماد");
  if (!actor.canApprove) throw new CustodyError("ليس لديك صلاحية اعتماد العهد");
  return db.update("ccDocs", id, { status: "rejected", data: { ...doc.data, history: [...dataOf<CustodyData>(doc).history, ev(actor, "رفض", reason.trim())] } });
}

/** تسوية بفواتير: the member files what they spent, with photos; an approver posts it (or it posts at once when the actor may approve) */
export async function submitClaim(db: Db, v: { memberId: string; custodyId: string | null; date: string; lines: SpendLine[]; photos: string[]; note?: string }, actor: Actor): Promise<CcDoc> {
  const { rules } = await loadRules(db);
  const j = await journalContext(db);
  const balance = custodyLedger(j.accounts, j.entries).get(v.memberId) ?? 0;
  const docs = await docsOf(db);
  const waiting = docs.filter((d) => d.kind === "custody-claim" && d.memberId === v.memberId && d.status === "pending").reduce((s, d) => s + d.amount, 0);
  const lines = v.lines.filter((l) => l.accountId || l.amount);
  const problem = spendProblem(lines, v.photos, rules, balance - waiting);
  if (problem) throw new CustodyError(problem);
  const who = await memberName(db, v.memberId);
  const data: ClaimData = { custodyId: v.custodyId, lines, photos: v.photos, entryId: null, submittedByName: actor.name, ...(v.note ? { reason: v.note } : {}) };
  const doc = await db.insert("ccDocs", { kind: "custody-claim", code: nextCode(docs, "custody-claim"), name: who.name, branchId: who.branchId, memberId: v.memberId, status: "pending", date: v.date, amount: spendTotal(lines), data: data as unknown as Record<string, unknown>, createdBy: actor.id });
  return actor.canApprove ? approveClaim(db, doc.id, actor) : doc;
}

export async function approveClaim(db: Db, id: string, actor: Actor): Promise<CcDoc> {
  const doc = await db.get("ccDocs", id);
  if (!doc || doc.kind !== "custody-claim" || doc.status !== "pending") throw new CustodyError("التسوية مش مستنية اعتماد");
  if (!actor.canApprove) throw new CustodyError("ليس لديك صلاحية اعتماد العهد والمصروفات");
  const d = dataOf<ClaimData>(doc);
  const j = await journalContext(db);
  const balance = custodyLedger(j.accounts, j.entries).get(doc.memberId!) ?? 0;
  if (doc.amount > balance) throw new CustodyError(`رصيد عهدة ${doc.name} ${(balance / 100000).toFixed(2)} بس`);
  const acc = await custodyAccount(db, doc.memberId!, doc.name);
  const lines: FinLine[] = [...d.lines.map((l) => ({ account: l.accountId, debit: l.amount, credit: 0, branchId: doc.branchId, memo: [l.memo, l.vendor, l.invoiceNo].filter(Boolean).join(" · ") })), { account: acc.id, debit: 0, credit: doc.amount }];
  const entry = await post(db, "expense", { date: doc.date ?? nowIso().slice(0, 10), memo: `تسوية عهدة ${doc.name} (${doc.code})`, branchId: doc.branchId, lines, attachments: d.photos.slice(0, 6).map((url, i) => ({ name: `فاتورة ${i + 1}`, url })), meta: { party: doc.name, memberId: doc.memberId, claimId: doc.id } }, actor);
  await db.audit("custody.claim", "ccDocs", doc.id, { amount: doc.amount, entryId: entry.id }, actor.id);
  const saved = await db.update("ccDocs", id, { status: statusOfEntry(entry) === "posted" ? "posted" : "pending", data: { ...doc.data, entryId: entry.id, decidedByName: actor.name, decidedAt: nowIso() } });
  if (d.custodyId) await closeIfDone(db, d.custodyId, actor);
  return saved;
}
export async function rejectClaim(db: Db, id: string, reason: string, actor: Actor): Promise<CcDoc> {
  const doc = await db.get("ccDocs", id);
  if (!doc || (doc.kind !== "custody-claim" && doc.kind !== "petty-voucher") || doc.status !== "pending") throw new CustodyError("المستند مش مستني اعتماد");
  if (!actor.canApprove) throw new CustodyError("ليس لديك صلاحية الاعتماد");
  if (!reason.trim()) throw new CustodyError("اكتب سبب الرفض");
  return db.update("ccDocs", id, { status: "rejected", data: { ...doc.data, decidedByName: actor.name, decidedAt: nowIso(), reason: reason.trim() } });
}

/** رد نقدية: the member gives cash back into a treasury */
export async function returnCash(db: Db, v: { memberId: string; amount: Units; moneyId: string; date: string; custodyId?: string | null; note?: string }, actor: Actor): Promise<CcDoc> {
  if (!(v.amount > 0)) throw new CustodyError("اكتب المبلغ");
  if (!v.moneyId) throw new CustodyError("اختر الخزينة اللي هتستلم فيها");
  const j = await journalContext(db);
  const balance = custodyLedger(j.accounts, j.entries).get(v.memberId) ?? 0;
  if (v.amount > balance) throw new CustodyError(`رصيد العهدة ${(balance / 100000).toFixed(2)} بس`);
  const who = await memberName(db, v.memberId);
  const acc = await custodyAccount(db, v.memberId, who.name);
  const entry = await post(db, "receipt", { date: v.date, memo: `رد عهدة: ${who.name}`, branchId: who.branchId, lines: [{ account: v.moneyId, debit: v.amount, credit: 0 }, { account: acc.id, debit: 0, credit: v.amount }], meta: { party: who.name, memberId: v.memberId } }, actor);
  const docs = await docsOf(db);
  const data: ReturnData = { moneyId: v.moneyId, custodyId: v.custodyId ?? null, entryId: entry.id, byName: actor.name, note: v.note?.trim() ?? "" };
  const doc = await db.insert("ccDocs", { kind: "custody-return", code: nextCode(docs, "custody-return"), name: who.name, branchId: who.branchId, memberId: v.memberId, status: statusOfEntry(entry), date: v.date, amount: v.amount, data: data as unknown as Record<string, unknown>, createdBy: actor.id });
  if (v.custodyId) await closeIfDone(db, v.custodyId, actor);
  return doc;
}

/** تسوية نهائية: whatever is left of the custody comes back in cash, and the custody is closed */
export async function settleCustody(db: Db, custodyId: string, f: { moneyId: string; date: string }, actor: Actor): Promise<CcDoc> {
  const doc = await db.get("ccDocs", custodyId);
  if (!doc || doc.kind !== "custody" || doc.status !== "issued") throw new CustodyError("العهدة مش مفتوحة");
  const docs = await docsOf(db);
  const p = custodyProgress(doc, docs);
  if (p.pending) throw new CustodyError("فيه فواتير مستنية اعتماد على العهدة دي. اعتمدها أو ارفضها الأول");
  if (p.left > 0) await returnCash(db, { memberId: doc.memberId!, amount: p.left, moneyId: f.moneyId, date: f.date, custodyId, note: "تسوية نهائية" }, actor);
  return (await db.get("ccDocs", custodyId))!.status === "settled" ? (await db.get("ccDocs", custodyId))! : markSettled(db, custodyId, actor);
}
async function markSettled(db: Db, id: string, actor: Actor) {
  const doc = (await db.get("ccDocs", id))!;
  return db.update("ccDocs", id, { status: "settled", data: { ...doc.data, settledAt: nowIso(), history: [...dataOf<CustodyData>(doc).history, ev(actor, "تسوية")] } });
}
async function closeIfDone(db: Db, custodyId: string, actor: Actor) {
  const doc = await db.get("ccDocs", custodyId);
  if (!doc || doc.status !== "issued") return;
  const p = custodyProgress(doc, await docsOf(db));
  if (p.left <= 0 && !p.pending) await markSettled(db, custodyId, actor);
}

/* ───────── petty cash (النثرية) ───────── */

export async function openFund(db: Db, f: { name: string; branchId: string | null; ceiling: Units; minBalance: Units; custodianId: string | null; fromMoneyId: string; date: string }, actor: Actor): Promise<CcDoc> {
  if (!f.name.trim()) throw new CustodyError("اكتب اسم الصندوق");
  if (!(f.ceiling > 0)) throw new CustodyError("اكتب سقف الصندوق");
  if (!f.fromMoneyId) throw new CustodyError("اختر الخزينة اللي هيتمول منها");
  const custodian = f.custodianId ? await db.get("memberships", f.custodianId) : null;
  const acc = await addMoneyAccount(db, { kind: "cash", name: f.name.trim(), branchId: f.branchId, note: "صندوق نثرية (مستديم)" });
  const docs = await docsOf(db);
  const data: FundData = { accountId: acc.id, ceiling: f.ceiling, minBalance: f.minBalance, custodianName: custodian?.name ?? "" };
  const fund = await db.insert("ccDocs", { kind: "petty-fund", code: nextCode(docs, "petty-fund"), name: f.name.trim(), branchId: f.branchId, memberId: f.custodianId, status: "active", date: f.date, amount: f.ceiling, data: data as unknown as Record<string, unknown>, createdBy: actor.id });
  await post(db, "transfer", { date: f.date, memo: `تمويل ${fund.name}`, branchId: f.branchId, lines: [{ account: acc.id, debit: f.ceiling, credit: 0 }, { account: f.fromMoneyId, debit: 0, credit: f.ceiling }], meta: { fundId: fund.id } }, actor);
  return fund;
}

export async function addVoucher(db: Db, v: { fundId: string; date: string; lines: SpendLine[]; photos: string[]; payee: string }, actor: Actor): Promise<CcDoc> {
  const fund = await db.get("ccDocs", v.fundId);
  if (!fund || fund.kind !== "petty-fund" || fund.status !== "active") throw new CustodyError("الصندوق غير موجود أو مقفول");
  const { rules } = await loadRules(db);
  const j = await journalContext(db);
  const docs = await docsOf(db);
  const pending = docs.filter((d) => d.kind === "petty-voucher" && d.status === "pending" && dataOf<ClaimData>(d).fundId === fund.id).reduce((s, d) => s + d.amount, 0);
  const lines = v.lines.filter((l) => l.accountId || l.amount);
  const problem = spendProblem(lines, v.photos, rules, accountBalance(dataOf<FundData>(fund).accountId, j.entries) - pending);
  if (problem) throw new CustodyError(problem);
  const data: ClaimData = { fundId: fund.id, lines, photos: v.photos, entryId: null, submittedByName: actor.name, payee: v.payee.trim() };
  const doc = await db.insert("ccDocs", { kind: "petty-voucher", code: nextCode(docs, "petty-voucher"), name: v.payee.trim() || fund.name, branchId: fund.branchId, memberId: actor.id, status: "pending", date: v.date, amount: spendTotal(lines), data: data as unknown as Record<string, unknown>, createdBy: actor.id });
  return voucherNeedsApproval(doc.amount, rules, actor.canApprove) ? doc : postVoucher(db, doc.id, { ...actor, canApprove: true });
}

export async function postVoucher(db: Db, id: string, actor: Actor): Promise<CcDoc> {
  const doc = await db.get("ccDocs", id);
  if (!doc || doc.kind !== "petty-voucher" || doc.status !== "pending") throw new CustodyError("السند مش مستني اعتماد");
  if (!actor.canApprove) throw new CustodyError("ليس لديك صلاحية اعتماد سندات النثرية");
  const d = dataOf<ClaimData>(doc);
  const fund = (await db.get("ccDocs", d.fundId!))!;
  const f = dataOf<FundData>(fund);
  const lines: FinLine[] = [...d.lines.map((l) => ({ account: l.accountId, debit: l.amount, credit: 0, branchId: doc.branchId, memo: [l.memo, l.vendor, l.invoiceNo].filter(Boolean).join(" · ") })), { account: f.accountId, debit: 0, credit: doc.amount }];
  const entry = await post(db, "expense", { date: doc.date ?? nowIso().slice(0, 10), memo: `سند نثرية ${doc.code} — ${fund.name}${d.payee ? `: ${d.payee}` : ""}`, branchId: doc.branchId, lines, attachments: d.photos.slice(0, 6).map((url, i) => ({ name: `فاتورة ${i + 1}`, url })), meta: { party: d.payee ?? "", fundId: fund.id, voucherId: doc.id } }, actor);
  return db.update("ccDocs", id, { status: statusOfEntry(entry), data: { ...doc.data, entryId: entry.id, decidedByName: actor.name, decidedAt: nowIso() } });
}

/** تعويض الصندوق: the posted vouchers since the last top-up are paid back from a treasury */
export async function replenishFund(db: Db, fundId: string, f: { moneyId: string; date: string }, actor: Actor): Promise<CcDoc> {
  const fund = await db.get("ccDocs", fundId);
  if (!fund || fund.kind !== "petty-fund") throw new CustodyError("الصندوق غير موجود");
  if (!f.moneyId) throw new CustodyError("اختر الخزينة اللي هتعوّض منها");
  const docs = await docsOf(db);
  const plan = replenishPlan(fundId, docs);
  if (!plan.amount) throw new CustodyError("مفيش سندات معتمدة محتاجة تعويض");
  const acc = dataOf<FundData>(fund).accountId;
  const entry = await post(db, "transfer", { date: f.date, memo: `تعويض ${fund.name} (${plan.voucherIds.length} سند)`, branchId: fund.branchId, lines: [{ account: acc, debit: plan.amount, credit: 0 }, { account: f.moneyId, debit: 0, credit: plan.amount }], meta: { fundId } }, actor);
  const data: ReplenishData = { fundId, moneyId: f.moneyId, voucherIds: plan.voucherIds, entryId: entry.id, byName: actor.name };
  const rep = await db.insert("ccDocs", { kind: "petty-replenish", code: nextCode(docs, "petty-replenish"), name: fund.name, branchId: fund.branchId, memberId: null, status: statusOfEntry(entry), date: f.date, amount: plan.amount, data: data as unknown as Record<string, unknown>, createdBy: actor.id });
  for (const vid of plan.voucherIds) {
    const v = docs.find((d) => d.id === vid)!;
    await db.update("ccDocs", vid, { data: { ...v.data, replenishId: rep.id } });
  }
  return rep;
}

/* ───────── asset custody ───────── */

export async function saveAssetItem(db: Db, row: CcDoc | null, f: { name: string; branchId: string | null; data: AssetItemData }): Promise<CcDoc> {
  if (!f.name.trim()) throw new CustodyError("اكتب اسم الصنف");
  if (!(f.data.qty >= 0) || !Number.isInteger(f.data.qty)) throw new CustodyError("العدد لازم يكون رقم صحيح");
  const docs = await docsOf(db);
  if (row) {
    const out = docs.filter((d) => d.kind === "asset-hand" && d.status === "out" && dataOf<AssetHandData>(d).itemId === row.id).reduce((s, d) => s + dataOf<AssetHandData>(d).qty, 0);
    if (f.data.qty < out) throw new CustodyError(`فيه ${out} قطعة مع الموظفين، العدد ما يقلش عنهم`);
    return db.update("ccDocs", row.id, { name: f.name.trim(), branchId: f.branchId, amount: f.data.value, data: f.data as unknown as Record<string, unknown> });
  }
  return db.insert("ccDocs", { kind: "asset-item", code: nextCode(docs, "asset-item"), name: f.name.trim(), branchId: f.branchId, memberId: null, status: "active", date: nowIso().slice(0, 10), amount: f.data.value, data: f.data as unknown as Record<string, unknown>, createdBy: db.actorId ?? null });
}

export async function handOver(db: Db, v: { itemId: string; memberId: string; qty: number; condition: AssetCondition; photos: string[]; signature: string | null; pinConfirmed: boolean; dueBack: string | null; date: string; note: string }, actor: Actor): Promise<CcDoc> {
  const item = await db.get("ccDocs", v.itemId);
  if (!item || item.kind !== "asset-item") throw new CustodyError("الصنف غير موجود");
  const docs = await docsOf(db);
  const { rules } = await loadRules(db);
  const problem = handProblem(v, piecesFree(item, docs), rules);
  if (problem) throw new CustodyError(problem);
  const who = await memberName(db, v.memberId);
  const data: AssetHandData = { itemId: item.id, qty: v.qty, condition: v.condition, photos: v.photos, signature: v.signature, pinConfirmed: v.pinConfirmed, handedByName: actor.name, dueBack: v.dueBack, note: v.note.trim() };
  const doc = await db.insert("ccDocs", { kind: "asset-hand", code: nextCode(docs, "asset-hand"), name: `${item.name} ← ${who.name}`, branchId: item.branchId ?? who.branchId, memberId: v.memberId, status: "out", date: v.date, amount: dataOf<AssetItemData>(item).value * v.qty, data: data as unknown as Record<string, unknown>, createdBy: actor.id });
  await db.audit("custody.asset.hand", "ccDocs", doc.id, { itemId: item.id, memberId: v.memberId, qty: v.qty, signed: !!v.signature, pin: v.pinConfirmed }, actor.id);
  return doc;
}

export async function takeBack(db: Db, handId: string, f: { condition: AssetCondition; photos: string[]; signature: string | null; date: string; note?: string }, actor: Actor): Promise<CcDoc> {
  const doc = await db.get("ccDocs", handId);
  if (!doc || doc.kind !== "asset-hand" || doc.status !== "out") throw new CustodyError("العهدة مش مع الموظف");
  await db.audit("custody.asset.return", "ccDocs", doc.id, { condition: f.condition }, actor.id);
  return db.update("ccDocs", handId, { status: f.condition === "damaged" ? "damaged" : "returned", data: { ...doc.data, returnedAt: f.date, returnCondition: f.condition, returnPhotos: f.photos, returnSignature: f.signature, receivedByName: actor.name, note: [dataOf<AssetHandData>(doc).note, f.note?.trim()].filter(Boolean).join(" — ") } });
}

/** فقد: the piece is gone; optionally the member is charged its value on their custody account */
export async function markLost(db: Db, handId: string, f: { charge: Units; creditAccountId: string | null; date: string; note: string }, actor: Actor): Promise<CcDoc> {
  const doc = await db.get("ccDocs", handId);
  if (!doc || doc.kind !== "asset-hand" || doc.status !== "out") throw new CustodyError("العهدة مش مع الموظف");
  if (!actor.canApprove) throw new CustodyError("ليس لديك صلاحية اعتماد العهد");
  let entryId: string | null = null;
  if (f.charge > 0) {
    if (!f.creditAccountId) throw new CustodyError("اختر الحساب اللي هيتسجل فيه التحميل");
    const who = await memberName(db, doc.memberId!);
    const acc = await custodyAccount(db, doc.memberId!, who.name);
    const e = await submitEntry(db, null, { date: f.date, memo: `تحميل ${doc.name} على ${who.name} (فقد)`, branchId: doc.branchId, kind: "adjust", sourceType: "asset-lost", sourceId: doc.id, lines: [{ account: acc.id, debit: f.charge, credit: 0 }, { account: f.creditAccountId, debit: 0, credit: f.charge }], meta: { party: who.name, memberId: doc.memberId } }, actor);
    entryId = e.id;
  }
  await db.audit("custody.asset.lost", "ccDocs", doc.id, { charge: f.charge, entryId }, actor.id);
  return db.update("ccDocs", handId, { status: "lost", data: { ...doc.data, charge: f.charge, chargeEntryId: entryId, returnedAt: f.date, receivedByName: actor.name, note: [dataOf<AssetHandData>(doc).note, f.note.trim()].filter(Boolean).join(" — ") } });
}

export const KIND_TITLE: Partial<Record<CcDocKind, string>> = { custody: "عهدة", "custody-claim": "تسوية بفواتير", "custody-return": "رد نقدية", "petty-voucher": "سند نثرية", "petty-replenish": "تعويض صندوق", "asset-hand": "عهدة أصل" };
export { JournalError };
