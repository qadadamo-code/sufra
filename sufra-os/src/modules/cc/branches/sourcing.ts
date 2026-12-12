/**
 * 4. توريد الفروع: which warehouse / central kitchen / supplier serves which branch, nearest-source routing, inter-branch
 * transfer documents (numbered, request → approve → dispatch → receive, with variances), branch budgets and approval
 * chains. Pure. The Market and Back-office teams call these through ./api.ts.
 */
import type { Localized } from "@/data/types";
import type {
  ApprovalChain, ApprovalKind, BranchBudget, BudgetSpend, BranchesSettings, GeoPoint, SourceNode, SourcingRule, StockPos, TransferDoc, TransferLine, TransferStatus,
} from "@/data/branchTypes";
import type { Units } from "@/lib/money";
import { addDays, hm, localParts, roadKm } from "./geo";

/* ───────────── routing ───────────── */

export interface RankedSource {
  source: SourceNode;
  km: number;
  /** YYYY-MM-DD the goods can arrive */
  eta: string;
  reason: "fixed" | "fallback" | "nearest" | "cheapest";
  internal: boolean;
}
const covers = (n: SourceNode, category: string) => !n.categories.length || n.categories.includes(category);
const internalKind = (n: SourceNode) => n.kind !== "supplier";

/** first delivery day: order before the cut-off → today + lead time, else from tomorrow; only on the node's days */
export function etaDay(n: Pick<SourceNode, "cutoff" | "leadHours" | "days">, at: Date | number): string {
  const { day, minutes } = localParts(at);
  let d = minutes < hm(n.cutoff) ? day : addDays(day, 1);
  d = addDays(d, Math.floor(n.leadHours / 24));
  for (let i = 0; i < 7 && n.days.length && !n.days.includes(new Date(`${d}T12:00:00Z`).getUTCDay()); i++) d = addDays(d, 1);
  return d;
}

/**
 * The sources that can serve a branch for a category, best first:
 *   the branch's fixed primary, then its fallbacks, then every other active node that covers the category and
 *   reaches the branch (within its radius), nearest first (internal before suppliers at a tie when `preferInternal`).
 *   `price` (optional) ranks by price when the rule mode is "cheapest".
 */
export function rankSources(
  branch: { id: string; geo: GeoPoint },
  category: string,
  nodes: SourceNode[],
  rules: SourcingRule[],
  s: BranchesSettings,
  at: Date | number,
  price?: (n: SourceNode) => number | null,
): RankedSource[] {
  const rule = rules.find((r) => r.branchId === branch.id && r.category === category) ?? rules.find((r) => r.branchId === branch.id && r.category === "*");
  const mode = rule?.mode ?? s.sourcing.routing;
  const usable = nodes.filter((n) => n.active && covers(n, category) && n.branchId !== branch.id);
  const km = (n: SourceNode) => roadKm(branch.geo, n.geo, s.sourcing.roadFactor);
  const reach = usable.filter((n) => km(n) <= n.radiusKm);
  const mk = (n: SourceNode, reason: RankedSource["reason"]): RankedSource => ({ source: n, km: km(n), eta: etaDay(n, at), reason, internal: internalKind(n) });
  const out: RankedSource[] = [];
  const seen = new Set<string>();
  const add = (n: SourceNode | undefined, reason: RankedSource["reason"]) => {
    if (n && !seen.has(n.id)) {
      seen.add(n.id);
      out.push(mk(n, reason));
    }
  };
  if (rule && mode === "fixed") {
    add(usable.find((n) => n.id === rule.primary), "fixed");
    for (const f of rule.fallbacks) add(usable.find((n) => n.id === f), "fallback");
  }
  let rest = reach.filter((n) => !seen.has(n.id));
  if (mode === "cheapest" && price) rest = rest.sort((a, b) => (price(a) ?? Infinity) - (price(b) ?? Infinity) || km(a) - km(b));
  else rest = rest.sort((a, b) => km(a) - km(b) || (s.sourcing.preferInternal ? Number(internalKind(b)) - Number(internalKind(a)) : 0));
  for (const n of rest) add(n, mode === "cheapest" && price ? "cheapest" : "nearest");
  return out;
}

/** the single best source (what a purchase request / requisition is routed to), or null when none reaches the branch */
export const sourceFor = (...a: Parameters<typeof rankSources>) => rankSources(...a)[0] ?? null;

/** the branch nearest to a point (a delivery address, a supplier) among branches with a location */
export function nearestBranch<T extends { id: string; geo: GeoPoint | null }>(point: GeoPoint, branches: T[], roadFactor = 1.3): { branch: T; km: number } | null {
  let best: { branch: T; km: number } | null = null;
  for (const b of branches) {
    if (!b.geo) continue;
    const km = roadKm(point, b.geo, roadFactor);
    if (!best || km < best.km) best = { branch: b, km };
  }
  return best;
}

/* ───────────── transfer documents ───────────── */

/** TR-0001, TR-0002 … */
export function nextTransferNumber(existing: string[], prefix = "TR"): string {
  const max = existing.reduce((m, c) => Math.max(m, Number(/(\d+)$/.exec(c)?.[1] ?? 0)), 0);
  return `${prefix}-${String(max + 1).padStart(4, "0")}`;
}
export const transferValue = (lines: TransferLine[], which: "qty" | "sentQty" | "receivedQty" = "qty"): Units => lines.reduce((s, l) => s + Math.round((l[which] ?? 0) * l.unitCost), 0);

/** internal transfer price of a line: cost, or cost + markup (settings) */
export const transferUnitPrice = (cost: Units, s: BranchesSettings) => (s.sourcing.transferPricing === "cost_plus" ? Math.round((cost * (10_000 + s.sourcing.transferMarkupBp)) / 10_000) : cost);

type Actor = "requester" | "from" | "to" | "hq";
const FLOW: Record<TransferStatus, { to: TransferStatus; by: Actor[] }[]> = {
  draft: [{ to: "requested", by: ["requester", "to", "hq"] }, { to: "cancelled", by: ["requester", "to", "hq"] }],
  requested: [{ to: "approved", by: ["from", "hq"] }, { to: "rejected", by: ["from", "hq"] }, { to: "cancelled", by: ["requester", "to", "hq"] }],
  approved: [{ to: "dispatched", by: ["from", "hq"] }, { to: "cancelled", by: ["from", "hq"] }],
  dispatched: [{ to: "received", by: ["to", "hq"] }, { to: "partial", by: ["to", "hq"] }],
  partial: [{ to: "received", by: ["to", "hq"] }],
  received: [],
  rejected: [],
  cancelled: [],
};
export const transferNext = (st: TransferStatus) => FLOW[st].map((x) => x.to);

/** may this actor move the transfer? A transfer above the approval threshold can only be approved by HQ. */
export function canMoveTransfer(doc: TransferDoc, to: TransferStatus, actor: Actor, s: BranchesSettings): { ok: true } | { ok: false; reason: Localized } {
  const step = FLOW[doc.status].find((x) => x.to === to);
  if (!step) return { ok: false, reason: { ar: "الحركة دي مش مسموحة من الحالة الحالية", en: "Not allowed from the current status" } };
  if (!step.by.includes(actor)) return { ok: false, reason: { ar: "مش من صلاحيتك في الخطوة دي", en: "Not your step" } };
  if (to === "approved" && actor !== "hq" && transferValue(doc.lines) > s.sourcing.transferApprovalAbove) return { ok: false, reason: { ar: "القيمة فوق حد الموافقة: تحتاج الإدارة", en: "Above the approval limit: HQ approves" } };
  if (to === "dispatched" && doc.lines.some((l) => l.sentQty === null)) return { ok: false, reason: { ar: "اكتب الكمية المبعوتة لكل صنف", en: "Enter the sent quantity of every line" } };
  if ((to === "received" || to === "partial") && doc.lines.some((l) => l.receivedQty === null)) return { ok: false, reason: { ar: "اكتب الكمية المستلمة لكل صنف", en: "Enter the received quantity of every line" } };
  if (to === "partial" && !s.sourcing.partialReceiveAllowed) return { ok: false, reason: { ar: "الاستلام الجزئي مقفول", en: "Partial receipt is off" } };
  return { ok: true };
}

/** move the transfer (validated) and log who did it */
export function moveTransfer(doc: TransferDoc, to: TransferStatus, actor: Actor, by: string, s: BranchesSettings, at: string, note = ""): TransferDoc {
  const ok = canMoveTransfer(doc, to, actor, s);
  if (!ok.ok) throw new Error(ok.reason.en);
  return { ...doc, status: to, history: [...doc.history, { at, by, action: to, note }] };
}

export interface Variance {
  itemId: string;
  name: string;
  sent: number;
  received: number;
  diff: number;
  value: Units;
  /** |diff| over the alert threshold (bp of sent) */
  alert: boolean;
}
/** what arrived against what was sent */
export function variances(doc: TransferDoc, s: BranchesSettings): Variance[] {
  return doc.lines
    .filter((l) => l.sentQty !== null && l.receivedQty !== null)
    .map((l) => {
      const diff = (l.receivedQty ?? 0) - (l.sentQty ?? 0);
      const bp = l.sentQty ? Math.abs((diff * 10_000) / l.sentQty) : diff ? 10_000 : 0;
      return { itemId: l.itemId, name: l.name, sent: l.sentQty ?? 0, received: l.receivedQty ?? 0, diff, value: Math.round(diff * l.unitCost), alert: bp > s.sourcing.varianceAlertBp };
    })
    .filter((v) => v.diff !== 0);
}

/** a received transfer as the inventory team's StockTransfer lines (received quantities) */
export const toStockLines = (doc: TransferDoc) => doc.lines.map((l) => ({ itemId: l.itemId, qty: l.receivedQty ?? l.sentQty ?? l.qty, unitCost: l.unitCost }));

/* ───────────── a new transfer ───────────── */

export interface TransferDraft {
  fromBranchId: string;
  toBranchId: string;
  reason: string;
  needBy: string | null;
  lines: { itemId: string; name: string; unit: string; qty: number; cost: Units; category?: string; onHand?: number | null }[];
}
export interface TransferPlan {
  doc: TransferDoc;
  value: Units;
  /** roles that approve, in order (the receiving branch's transfer chain, else the org's) */
  approvers: string[];
  /** above «حد موافقة التحويل»: HQ approves whatever the chain says */
  needsHq: boolean;
  budget: BudgetCheck;
  problems: Localized[];
  warnings: Localized[];
}
/**
 * Build a transfer request from the form: priced at cost or cost+markup (settings), checked (two different branches,
 * at least one line, positive quantities, no more than the sending branch holds when that is known), with its
 * approval chain and the receiving branch's budget this month. Duplicate lines of one item are merged.
 */
export function planTransfer(d: TransferDraft, ctx: { existingNumbers: string[]; chains: ApprovalChain[]; budgets: BranchBudget[]; spends?: readonly BudgetSpend[]; month: string; by: string; at: string; status?: "draft" | "requested" }, s: BranchesSettings): TransferPlan {
  const merged = new Map<string, TransferDraft["lines"][number]>();
  for (const l of d.lines) {
    const cur = merged.get(l.itemId);
    merged.set(l.itemId, cur ? { ...cur, qty: cur.qty + l.qty } : { ...l });
  }
  const src = [...merged.values()];
  const lines: TransferLine[] = src.map((l) => ({ itemId: l.itemId, name: l.name, unit: l.unit, qty: l.qty, sentQty: null, receivedQty: null, unitCost: transferUnitPrice(l.cost, s) }));
  const problems: Localized[] = [];
  const warnings: Localized[] = [];
  if (!d.fromBranchId || !d.toBranchId) problems.push({ ar: "اختار الفرع اللي هيبعت واللي هيستلم", en: "Pick both branches" });
  else if (d.fromBranchId === d.toBranchId) problems.push({ ar: "مينفعش تحوّل لنفس الفرع", en: "From and to are the same branch" });
  if (!lines.length) problems.push({ ar: "ضيف صنف واحد على الأقل", en: "Add at least one line" });
  for (const l of src) {
    if (!(l.qty > 0)) problems.push({ ar: `كمية ${l.name} لازم تكون أكبر من صفر`, en: `${l.name}: quantity must be above zero` });
    else if (l.onHand != null && l.qty > l.onHand) warnings.push({ ar: `${l.name}: المطلوب ${l.qty} والموجود عند الفرع ${l.onHand}`, en: `${l.name}: asking ${l.qty}, the branch holds ${l.onHand}` });
  }
  const value = transferValue(lines);
  const category = src.length && src.every((l) => l.category && l.category === src[0].category) ? src[0].category! : "*";
  const budget = budgetCheck(ctx.budgets, d.toBranchId, ctx.month, category, value, s, ctx.spends ?? []);
  if (budget.blocked) problems.push({ ar: "التحويل ده بيعدّي ميزانية الفرع المستلم الشهر ده", en: "Over the receiving branch's budget this month" });
  else if (budget.state === "over" || budget.state === "warn") warnings.push({ ar: `ميزانية الفرع المستلم هتوصل ${Math.round(budget.usedBp / 100)}%`, en: `Receiving budget reaches ${Math.round(budget.usedBp / 100)}%` });
  const status = ctx.status ?? "requested";
  const number = nextTransferNumber(ctx.existingNumbers);
  const doc: TransferDoc = {
    number, fromBranchId: d.fromBranchId, toBranchId: d.toBranchId, fromLocationId: null, toLocationId: null, lines, status, reason: d.reason.trim(), needBy: d.needBy || null,
    history: status === "requested" ? [{ at: ctx.at, by: ctx.by, action: "requested", note: "" }] : [{ at: ctx.at, by: ctx.by, action: "edit", note: "مسودة" }],
  };
  return { doc, value, approvers: approversFor(ctx.chains, "transfer", d.toBranchId, value), needsHq: value > s.sourcing.transferApprovalAbove, budget, problems, warnings };
}

/* ───────────── budgets & approval chains ───────────── */

export interface BudgetCheck {
  budget: Units;
  spent: Units;
  after: Units;
  /** bp of the budget used after this spend */
  usedBp: number;
  state: "ok" | "warn" | "over" | "none";
  blocked: boolean;
}
/**
 * recorded purchases that count against a budget line: a category line counts its own category's spends, the branch's
 * "*" line counts every spend of the branch that month; reversed spends never count
 */
export function spentFrom(spends: readonly BudgetSpend[], branchId: string, month: string, category: string): Units {
  return spends.filter((x) => x.branchId === branchId && x.month === month && !x.reversedAt && (category === "*" || x.category === category)).reduce((a, x) => a + x.amount, 0);
}
/**
 * spend `amount` from a branch budget this month (category budget first, then the branch's "*" budget). `spent` is the
 * budget row's own figure (opening / manual) plus the purchases recorded with `recordSpend` (Market orders).
 */
export function budgetCheck(budgets: BranchBudget[], branchId: string, month: string, category: string, amount: Units, s: BranchesSettings, spends: readonly BudgetSpend[] = []): BudgetCheck {
  const b = budgets.find((x) => x.branchId === branchId && x.month === month && x.category === category) ?? budgets.find((x) => x.branchId === branchId && x.month === month && x.category === "*");
  if (!b || b.amount <= 0) return { budget: 0, spent: 0, after: amount, usedBp: 0, state: "none", blocked: false };
  const spent = b.spent + spentFrom(spends, branchId, month, b.category);
  const after = spent + amount;
  const usedBp = Math.round((after * 10_000) / b.amount);
  const state = usedBp > 10_000 ? "over" : usedBp >= s.sourcing.budgetWarnBp ? "warn" : "ok";
  return { budget: b.amount, spent, after, usedBp, state, blocked: state === "over" && s.sourcing.budgetHardStop };
}

/** who must approve an amount: every tier the amount is above, in order (the branch's chain, else the org's) */
export function approversFor(chains: ApprovalChain[], kind: ApprovalKind, branchId: string, amount: Units): string[] {
  const chain = chains.find((c) => c.kind === kind && c.branchId === branchId) ?? chains.find((c) => c.kind === kind && c.branchId === null);
  if (!chain) return [];
  return [...chain.tiers].sort((a, b) => a.above - b.above).filter((t) => amount > t.above).map((t) => t.role);
}
/** the next approver still missing, given who approved already (roles, in order) */
export function nextApprover(required: string[], approvedRoles: string[]): string | null {
  const left = [...approvedRoles];
  for (const r of required) {
    const i = left.indexOf(r);
    if (i < 0) return r;
    left.splice(i, 1);
  }
  return null;
}

/* ───────────── transfer suggestions (smart layer) ───────────── */

export type { StockPos };

export interface TransferIdea {
  itemId: string;
  name: string;
  unit: string;
  fromBranchId: string;
  toBranchId: string;
  qty: number;
  value: Units;
  km: number;
  /** days of cover at the short branch before / after */
  coverBefore: number;
  coverAfter: number;
}
/**
 * One branch holds more than `overstockDays` of an item while another has less than `shortDays`: move the surplus
 * (down to the overstock line) to the short branch (up to the overstock line), nearest pair first.
 */
export function transferIdeas(stock: StockPos[], geo: Record<string, GeoPoint | null>, s: BranchesSettings): TransferIdea[] {
  const out: TransferIdea[] = [];
  const items = [...new Set(stock.map((x) => x.itemId))];
  for (const itemId of items) {
    const rows = stock.filter((x) => x.itemId === itemId && x.daily > 0);
    const cover = (x: StockPos) => x.qty / x.daily;
    const surplus = rows.filter((x) => cover(x) > s.sourcing.overstockDays).map((x) => ({ x, spare: x.qty - x.daily * s.sourcing.overstockDays }));
    const short = rows.filter((x) => cover(x) < s.sourcing.shortDays);
    for (const sh of short) {
      const want = sh.daily * s.sourcing.overstockDays - sh.qty;
      const ranked = surplus
        .filter((p) => p.spare > 0)
        .map((p) => ({ p, km: geo[p.x.branchId] && geo[sh.branchId] ? roadKm(geo[p.x.branchId]!, geo[sh.branchId]!, s.sourcing.roadFactor) : 999 }))
        .sort((a, b) => a.km - b.km);
      let need = want;
      for (const { p, km } of ranked) {
        if (need <= 0) break;
        const qty = Math.floor(Math.min(need, p.spare) * 100) / 100;
        if (qty <= 0) continue;
        p.spare -= qty;
        need -= qty;
        out.push({ itemId, name: sh.name, unit: sh.unit, fromBranchId: p.x.branchId, toBranchId: sh.branchId, qty, value: Math.round(qty * p.x.unitCost), km, coverBefore: Math.round(cover(sh) * 10) / 10, coverAfter: Math.round(((sh.qty + (want - need)) / sh.daily) * 10) / 10 });
      }
    }
  }
  return out.sort((a, b) => a.coverBefore - b.coverBefore || b.value - a.value);
}

/* ───────────── recorded spend (pure core of recordSpend / recordSpendReversal) ───────────── */

export const spendCode = (source: BudgetSpend["source"]) => `spend:${source.type}:${source.id}`;
/**
 * what to write for a record / reversal given the row already stored for that source (null = none):
 *   record, none        → insert spent
 *   record, any         → nothing (idempotent per source id)
 *   reverse, spent      → mark reversed
 *   reverse, reversed   → nothing
 *   reverse, none       → insert a reversed tombstone (a late record must not count it)
 */
export function spendStep(existing: { status: string; data: BudgetSpend } | null, op: "record" | "reverse", spend: BudgetSpend, at: string): { write: "insert" | "update" | null; status: "spent" | "reversed"; data: BudgetSpend } {
  if (existing) {
    if (op === "reverse" && existing.status === "spent") return { write: "update", status: "reversed", data: { ...existing.data, reversedAt: at } };
    return { write: null, status: existing.status === "reversed" ? "reversed" : "spent", data: existing.data };
  }
  return op === "record" ? { write: "insert", status: "spent", data: { ...spend, reversedAt: null } } : { write: "insert", status: "reversed", data: { ...spend, reversedAt: at } };
}

/**
 * a partial refund / dispute settlement taken off a recorded spend (pure core of recordSpendAdjust):
 *   only lowers (delta < 0), once per adjustment id, never below zero; a reversed spend is left alone.
 * Returns null when nothing changes.
 */
export function spendAdjustStep(existing: { status: string; data: BudgetSpend }, adjustId: string, delta: number): BudgetSpend | null {
  if (existing.status !== "spent" || !adjustId || !(delta < 0)) return null;
  const done = existing.data.adjustments ?? {};
  if (adjustId in done) return null;
  const amount = Math.max(0, existing.data.amount + Math.round(delta));
  return { ...existing.data, amount, adjustments: { ...done, [adjustId]: amount - existing.data.amount } };
}
