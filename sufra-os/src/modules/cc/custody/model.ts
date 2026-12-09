/**
 * العهد (pure): cash custody given to a member and settled with receipts, the branch petty-cash box (النثرية),
 * and the custody of assets and equipment (uniforms, tablets, keys, tools) handed to staff and taken back.
 *
 * The money truth is the books: every member who holds cash has an account "عهدة <name>" under سلف وعهد الموظفين
 * (linkType MEMBER_CUSTODY_LINK, linkId = the membership id), so a balance is the sum of the posted lines on it.
 * The documents (cc_docs) carry the story: who asked, who approved, the receipts, the photos and the signatures.
 */
import type { CcDoc } from "@/data/ccDocTypes";
import type { FinAccount, FinEntry } from "@/data/financeTypes";
import type { Units } from "@/lib/money";

export const MEMBER_CUSTODY_LINK = "member-custody";

/* ───────── rules ───────── */

export interface CustodyRules {
  /** the most cash one member may hold at a time; null = no limit */
  maxPerMember: Units | null;
  /** a custody above this waits for an approver (someone with «اعتماد العهد والمصروفات»); null = every custody waits */
  approveAbove: Units | null;
  /** a receipt photo is required for a spent line above this; null = never, 0 = always */
  photoAbove: Units | null;
  /** a custody is to be settled this many days after it was issued (unless it names its own date) */
  settleDays: number;
  /** a member with an overdue custody cannot get a new one */
  blockOverdue: boolean;
  /** how the member confirms an asset handed to them */
  assetConfirm: "signature" | "pin" | "either";
  /** a petty voucher above this waits for an approver; null = every voucher waits */
  pettyApproveAbove: Units | null;
}
export const DEFAULT_RULES: CustodyRules = {
  maxPerMember: 1_000_000_000, // 10,000 EGP
  approveAbove: 200_000_000, // 2,000 EGP
  photoAbove: 20_000_000, // 200 EGP
  settleDays: 7,
  blockOverdue: true,
  assetConfirm: "either",
  pettyApproveAbove: 50_000_000, // 500 EGP
};
export const rulesOf = (doc: CcDoc | null | undefined): CustodyRules => ({ ...DEFAULT_RULES, ...((doc?.data ?? {}) as Partial<CustodyRules>) });

/* ───────── documents ───────── */

export interface CustodyEvent { at: string; by: string; action: string; note?: string }

/** custody: requested → issued → settled (or rejected / cancelled) */
export type CustodyStatus = "requested" | "issued" | "settled" | "rejected" | "cancelled";
export interface CustodyData {
  purpose: string;
  /** the treasury the cash left */
  moneyId: string | null;
  /** to be settled by */
  dueDate: string | null;
  entryId: string | null;
  requestedByName: string;
  approvedByName?: string;
  settledAt?: string | null;
  history: CustodyEvent[];
}

export interface SpendLine {
  /** expense account */
  accountId: string;
  amount: Units;
  memo: string;
  /** المورد / المحل */
  vendor?: string;
  /** رقم الفاتورة */
  invoiceNo?: string;
}
/** custody-claim / petty-voucher: pending → posted (or rejected / cancelled) */
export type ClaimStatus = "pending" | "posted" | "rejected" | "cancelled";
export interface ClaimData {
  /** custody-claim: the custody it was spent from (null = from the member's balance) */
  custodyId?: string | null;
  /** petty-voucher: the fund it was paid from */
  fundId?: string | null;
  lines: SpendLine[];
  /** receipt photos (data URLs, downsized) */
  photos: string[];
  entryId: string | null;
  submittedByName: string;
  decidedByName?: string;
  decidedAt?: string | null;
  reason?: string;
  /** petty-voucher: the replenishment that paid it back into the fund */
  replenishId?: string | null;
  /** petty-voucher: who took the cash */
  payee?: string;
}

export interface ReturnData { moneyId: string; custodyId: string | null; entryId: string | null; byName: string; note: string }

export interface FundData {
  /** the cash account of the box (kind cash, under خزائن الفروع) */
  accountId: string;
  /** the imprest amount the box is topped back up to */
  ceiling: Units;
  /** alert when the box falls under this */
  minBalance: Units;
  custodianName: string;
}
export interface ReplenishData { fundId: string; moneyId: string; voucherIds: string[]; entryId: string | null; byName: string }

export type AssetCategory = "uniform" | "device" | "key" | "tool" | "vehicle" | "other";
export const ASSET_CATEGORY_LABEL: Record<AssetCategory, string> = { uniform: "يونيفورم", device: "أجهزة (تابلت، موبايل، لاسلكي)", key: "مفاتيح وكروت", tool: "أدوات ومعدات", vehicle: "موتوسيكل / عربية", other: "أخرى" };
export interface AssetItemData {
  category: AssetCategory;
  serial: string;
  /** value of one piece (what a lost piece is charged at) */
  value: Units;
  /** how many pieces the restaurant owns */
  qty: number;
  photo: string | null;
  note: string;
}
export type AssetCondition = "new" | "good" | "fair" | "damaged";
export const CONDITION_LABEL: Record<AssetCondition, string> = { new: "جديد", good: "سليم", fair: "مستعمل", damaged: "تالف" };
/** asset-hand: out → returned (or lost / damaged) */
export type HandStatus = "out" | "returned" | "lost" | "damaged";
export interface AssetHandData {
  itemId: string;
  qty: number;
  condition: AssetCondition;
  photos: string[];
  /** the member's signature (data URL of the pad) */
  signature: string | null;
  /** the member typed their PIN to confirm */
  pinConfirmed: boolean;
  handedByName: string;
  dueBack: string | null;
  returnedAt?: string | null;
  returnCondition?: AssetCondition;
  returnPhotos?: string[];
  returnSignature?: string | null;
  receivedByName?: string;
  /** lost / damaged: what the member was charged (posted on their custody account) */
  charge?: Units;
  chargeEntryId?: string | null;
  note: string;
}

export const dataOf = <T,>(d: Pick<CcDoc, "data">) => d.data as unknown as T;

/* ───────── arithmetic ───────── */

export const spendTotal = (lines: Pick<SpendLine, "amount">[]): Units => lines.reduce((s, l) => s + (l.amount > 0 ? l.amount : 0), 0);

/** balance of each member's custody account: what they still hold (debit − credit of the posted lines) */
export function custodyLedger(accounts: Pick<FinAccount, "id" | "linkType" | "linkId">[], entries: Pick<FinEntry, "status" | "lines">[]): Map<string, Units> {
  const byAccount = new Map(accounts.filter((a) => a.linkType === MEMBER_CUSTODY_LINK && a.linkId).map((a) => [a.id, a.linkId as string]));
  const out = new Map<string, Units>();
  for (const e of entries) {
    if (e.status !== "posted") continue;
    for (const l of e.lines) {
      const m = byAccount.get(l.account);
      if (m) out.set(m, (out.get(m) ?? 0) + l.debit - l.credit);
    }
  }
  return out;
}

/** balance of one account from the posted entries */
export const accountBalance = (accountId: string, entries: Pick<FinEntry, "status" | "lines">[]): Units =>
  entries.reduce((s, e) => (e.status !== "posted" ? s : s + e.lines.reduce((a, l) => (l.account === accountId ? a + l.debit - l.credit : a), 0)), 0);

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** the day a custody is to be settled by */
export const dueOf = (d: Pick<CcDoc, "date" | "data">, rules: Pick<CustodyRules, "settleDays">): string | null =>
  dataOf<CustodyData>(d).dueDate || (d.date ? addDays(d.date, rules.settleDays) : null);
/** issued custodies past their settle date */
export const overdueCustody = (docs: CcDoc[], today: string, rules: Pick<CustodyRules, "settleDays">) =>
  docs.filter((d) => d.kind === "custody" && d.status === "issued" && (dueOf(d, rules) ?? "9999") < today);
export const daysLate = (due: string | null, today: string) => (due && due < today ? Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000) : 0);

/** one custody: what was issued, spent (posted claims on it), returned, and what is left to settle */
export function custodyProgress(custody: CcDoc, docs: CcDoc[]) {
  const claims = docs.filter((d) => d.kind === "custody-claim" && dataOf<ClaimData>(d).custodyId === custody.id);
  const spent = claims.filter((d) => d.status === "posted").reduce((s, d) => s + d.amount, 0);
  const pending = claims.filter((d) => d.status === "pending").reduce((s, d) => s + d.amount, 0);
  const returned = docs.filter((d) => d.kind === "custody-return" && dataOf<ReturnData>(d).custodyId === custody.id && d.status === "posted").reduce((s, d) => s + d.amount, 0);
  const issued = custody.status === "issued" || custody.status === "settled" ? custody.amount : 0;
  return { issued, spent, pending, returned, left: issued - spent - returned };
}

export interface MemberCustody {
  memberId: string;
  /** what the books say the member holds */
  balance: Units;
  /** claims waiting for approval (still in the balance) */
  pending: Units;
  issued: Units;
  spent: Units;
  returned: Units;
  open: number;
  overdue: number;
  /** oldest open custody (days since issued) */
  oldestDays: number;
}
/** كشف عهدة every member: the books for the balance, the documents for the rest */
export function memberStatements(docs: CcDoc[], ledger: Map<string, Units>, today: string, rules: Pick<CustodyRules, "settleDays">): MemberCustody[] {
  const ids = new Set<string>([...ledger.keys(), ...docs.filter((d) => d.memberId && (d.kind === "custody" || d.kind === "custody-claim" || d.kind === "custody-return")).map((d) => d.memberId as string)]);
  const late = new Set(overdueCustody(docs, today, rules).map((d) => d.id));
  return [...ids].map((memberId) => {
    const mine = docs.filter((d) => d.memberId === memberId);
    const issuedDocs = mine.filter((d) => d.kind === "custody" && (d.status === "issued" || d.status === "settled"));
    const open = mine.filter((d) => d.kind === "custody" && d.status === "issued");
    const oldest = open.reduce<string | null>((a, d) => (d.date && (!a || d.date < a) ? d.date : a), null);
    return {
      memberId,
      balance: ledger.get(memberId) ?? 0,
      pending: mine.filter((d) => d.kind === "custody-claim" && d.status === "pending").reduce((s, d) => s + d.amount, 0),
      issued: issuedDocs.reduce((s, d) => s + d.amount, 0),
      spent: mine.filter((d) => d.kind === "custody-claim" && d.status === "posted").reduce((s, d) => s + d.amount, 0),
      returned: mine.filter((d) => d.kind === "custody-return" && d.status === "posted").reduce((s, d) => s + d.amount, 0),
      open: open.length,
      overdue: open.filter((d) => late.has(d.id)).length,
      oldestDays: oldest ? Math.max(0, Math.round((Date.parse(today) - Date.parse(oldest)) / 86_400_000)) : 0,
    };
  }).sort((a, b) => b.balance - a.balance);
}

/* ───────── checks ───────── */

export interface IssueInput { memberId: string; amount: Units; purpose: string; date: string; dueDate?: string | null; moneyId?: string | null }
/** why a new custody may not be given ("" = it may) */
export function issueProblem(v: IssueInput, rules: CustodyRules, holding: Units, overdueCount: number): string {
  if (!v.memberId) return "اختر الموظف";
  if (!v.date) return "اختر التاريخ";
  if (!(v.amount > 0)) return "اكتب مبلغ العهدة";
  if (!v.purpose.trim()) return "اكتب الغرض من العهدة";
  if (v.dueDate && v.dueDate < v.date) return "تاريخ التسوية قبل تاريخ العهدة";
  if (rules.blockOverdue && overdueCount > 0) return "الموظف عنده عهدة متأخرة التسوية. سوّيها الأول";
  if (rules.maxPerMember != null && holding + v.amount > rules.maxPerMember) return `أقصى عهدة للموظف ${(rules.maxPerMember / 100000).toLocaleString("en-US")} — معاه ${(holding / 100000).toLocaleString("en-US")} دلوقتي`;
  return "";
}
/** a custody of this amount waits for an approver unless the one giving it may approve */
export const issueNeedsApproval = (amount: Units, rules: Pick<CustodyRules, "approveAbove">, canApprove: boolean) => !canApprove && (rules.approveAbove == null || amount > rules.approveAbove);
export const voucherNeedsApproval = (amount: Units, rules: Pick<CustodyRules, "pettyApproveAbove">, canApprove: boolean) => !canApprove && (rules.pettyApproveAbove == null || amount > rules.pettyApproveAbove);

/** why receipts may not be filed ("" = they may) */
export function spendProblem(lines: SpendLine[], photos: string[], rules: Pick<CustodyRules, "photoAbove">, available?: Units): string {
  const real = lines.filter((l) => l.accountId || l.amount);
  if (!real.length) return "أضف بند مصروف واحد على الأقل";
  for (const [i, l] of real.entries()) {
    if (!l.accountId) return `اختر حساب المصروف في البند ${i + 1}`;
    if (!(l.amount > 0)) return `اكتب مبلغ البند ${i + 1}`;
  }
  const total = spendTotal(real);
  if (rules.photoAbove != null && !photos.length && real.some((l) => l.amount > rules.photoAbove!)) return "صوّر الفاتورة: فيه بند أكبر من حد الصورة";
  if (available != null && total > available) return `المصروف ${(total / 100000).toFixed(2)} أكبر من الرصيد المتاح ${(available / 100000).toFixed(2)}`;
  return "";
}

/* ───────── petty cash ───────── */

/** what a replenishment pays back into the box: the posted vouchers not paid back yet */
export function replenishPlan(fundId: string, docs: CcDoc[]): { amount: Units; voucherIds: string[] } {
  const v = docs.filter((d) => d.kind === "petty-voucher" && d.status === "posted" && dataOf<ClaimData>(d).fundId === fundId && !dataOf<ClaimData>(d).replenishId);
  return { amount: v.reduce((s, d) => s + d.amount, 0), voucherIds: v.map((d) => d.id) };
}
/** a box's standing: balance from the books, spent since the last top-up, what it needs to reach the ceiling */
export function fundStatus(fund: CcDoc, docs: CcDoc[], entries: Pick<FinEntry, "status" | "lines">[]) {
  const f = dataOf<FundData>(fund);
  const balance = accountBalance(f.accountId, entries);
  const plan = replenishPlan(fund.id, docs);
  const pending = docs.filter((d) => d.kind === "petty-voucher" && d.status === "pending" && dataOf<ClaimData>(d).fundId === fund.id).reduce((s, d) => s + d.amount, 0);
  return { balance, unreplenished: plan.amount, pending, toCeiling: Math.max(0, f.ceiling - balance), low: balance < f.minBalance, usedPct: f.ceiling ? Math.round(((f.ceiling - balance) / f.ceiling) * 100) : 0 };
}

/* ───────── asset custody ───────── */

export const handsOf = (docs: CcDoc[]) => docs.filter((d) => d.kind === "asset-hand");
/** pieces of an item out with staff now */
export const piecesOut = (itemId: string, docs: CcDoc[]) => handsOf(docs).filter((d) => d.status === "out" && dataOf<AssetHandData>(d).itemId === itemId).reduce((s, d) => s + dataOf<AssetHandData>(d).qty, 0);
/** pieces lost for good */
export const piecesLost = (itemId: string, docs: CcDoc[]) => handsOf(docs).filter((d) => d.status === "lost" && dataOf<AssetHandData>(d).itemId === itemId).reduce((s, d) => s + dataOf<AssetHandData>(d).qty, 0);
/** pieces in the store, free to hand over */
export const piecesFree = (item: CcDoc, docs: CcDoc[]) => Math.max(0, dataOf<AssetItemData>(item).qty - piecesOut(item.id, docs) - piecesLost(item.id, docs));

export function handProblem(v: { itemId: string; memberId: string; qty: number; signature: string | null; pinConfirmed: boolean }, free: number, rules: Pick<CustodyRules, "assetConfirm">): string {
  if (!v.itemId) return "اختر الصنف";
  if (!v.memberId) return "اختر الموظف المستلم";
  if (!(v.qty > 0) || !Number.isInteger(v.qty)) return "اكتب العدد";
  if (v.qty > free) return `المتاح في المخزن ${free} بس`;
  const sig = !!v.signature, pin = v.pinConfirmed;
  if (rules.assetConfirm === "signature" && !sig) return "الموظف لازم يوقّع على الاستلام";
  if (rules.assetConfirm === "pin" && !pin) return "الموظف لازم يأكد برقمه السري";
  if (rules.assetConfirm === "either" && !sig && !pin) return "الموظف لازم يوقّع أو يأكد برقمه السري";
  return "";
}

export const overdueReturns = (docs: CcDoc[], today: string) => handsOf(docs).filter((d) => d.status === "out" && (dataOf<AssetHandData>(d).dueBack ?? "9999") < today);

export interface LeaverAlert { memberId: string; name: string; reason: "inactive" | "exit"; cash: Units; assets: number; assetValue: Units }
/**
 * staff who left (stopped in المستخدمين, or with an end-of-service file in HR) and still hold cash or equipment:
 * the custody has to come back before the final settlement.
 */
export function leaverAlerts(docs: CcDoc[], ledger: Map<string, Units>, members: { id: string; name: string; active: boolean }[], exitIds: Set<string>, items: Map<string, CcDoc>): LeaverAlert[] {
  const out: LeaverAlert[] = [];
  for (const m of members) {
    const reason = !m.active ? "inactive" : exitIds.has(m.id) ? "exit" : null;
    if (!reason) continue;
    const held = handsOf(docs).filter((d) => d.status === "out" && d.memberId === m.id);
    const cash = ledger.get(m.id) ?? 0;
    if (!held.length && cash <= 0) continue;
    const assetValue = held.reduce((s, d) => { const h = dataOf<AssetHandData>(d); const it = items.get(h.itemId); return s + (it ? dataOf<AssetItemData>(it).value * h.qty : 0); }, 0);
    out.push({ memberId: m.id, name: m.name, reason, cash, assets: held.reduce((s, d) => s + dataOf<AssetHandData>(d).qty, 0), assetValue });
  }
  return out.sort((a, b) => b.cash + b.assetValue - (a.cash + a.assetValue));
}

/** the next serial of a kind */
export const nextCode = (docs: Pick<CcDoc, "kind" | "code">[], kind: CcDoc["kind"]) => String(Math.max(0, ...docs.filter((d) => d.kind === kind).map((d) => Number(d.code) || 0)) + 1);
