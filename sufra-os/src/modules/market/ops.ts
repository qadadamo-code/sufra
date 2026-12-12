/**
 * The market's writes. Restaurant side works through the scoped `Db` (and finance / stores APIs for GRN, invoice,
 * payment, returns); supplier & platform sides work on the repo with their own identity. Every change lands in
 * `marketEvents` (append-only audit) and keeps the order's own `events` timeline.
 */
import type { Db } from "@/data/hooks";
import type { Repo } from "@/data/repo";
import type {
  BidLine, BranchPurchaseRule, DisputeKind, MarketBid, MarketDispute, MarketEventEntry, MarketOrder, MarketOrderLine, MarketPriceList, MarketProduct, MarketRfq,
  MarketSide, MarketSupplier, PaymentTerms, RfqLine, RfqVisibility, RfqWeights,
} from "@/data/marketTypes";
import type { Units } from "@/lib/money";
import type { FinDoc } from "@/data/financeTypes";
import { postPurchase, postReturn, paySupplier, saveSupplier } from "@/modules/cc/finance/purchaseOps";
import { SUPPLIER } from "@/modules/cc/finance/purchases";
import type { Actor } from "@/modules/cc/finance/journalOps";
import { saveQcReceipt } from "@/modules/cc/stores/lotsOps";
import { qcKindOf } from "@/modules/cc/stores/lots";
import { toLine } from "@/modules/cc/lib";
import { cairoParts } from "./lib/eta";
import { commission, invoiceTotals, orderTotals } from "./lib/pricing";
import { splitToBranches } from "./lib/branch";
import { purchaseApproval, purchaseBudget, type BranchState } from "./lib/sourcing";
import { nextStatus, type OrderAction } from "./lib/orders";
import { allocationProblems, bidProblem, type Allocation } from "./lib/rfq";
import type { SupplierCart } from "./lib/cart";
import { marketDeliveryProvider, marketOrderDeliveryRequest, marketPartner } from "./hooks";
import { creditProblem, trustProblem } from "./lib/trust";
import { pref } from "./settings";
import { recordSpend, recordSpendAdjust, recordSpendReversal, recordSpendReversalAsSupplier } from "@/modules/cc/branches/api";
/** budget bookkeeping never blocks a purchase; a failure is logged with the order id only (no PII) */
const spendWarn = (orderId: string, what: string) => (e: unknown) => { console.warn(`branch budget ${what} failed for market order ${orderId}`, e instanceof Error ? e.message : ""); };

export class MarketError extends Error {}

const OPEN_STATES = new Set(["placed", "confirmed", "partially_confirmed", "preparing", "dispatched", "delivered"]);
/** Partners & Trust: suspended suppliers, probation caps and the restaurant's pay-later limit (throws MarketError) */
export async function trustGate(repo: Repo, x: { supplierId: string; restaurantId: string; total: Units; payment?: PaymentTerms }) {
  const settings = (await repo.list("marketSettings"))[0] ?? null;
  const values = settings?.values ?? {};
  const t = marketPartner().standing(x.supplierId);
  const open = t.tier === "probation" || t.limits ? (await repo.list("marketOrders", { where: { supplierId: x.supplierId } })).filter((o) => OPEN_STATES.has(o.status)).length : 0;
  const p = trustProblem(t, x.total, open, { maxOrder: pref<number>(values, "trust.probationMaxOrder") * 100_000, maxOpen: pref<number>(values, "trust.probationMaxOpen") });
  if (p) throw new MarketError(p);
  if (x.payment === "credit" && pref<boolean>(values, "trust.partnersCredit")) {
    const c = creditProblem(marketPartner().restaurantCredit(x.restaurantId), x.total);
    if (c) throw new MarketError(c);
  }
}
const now = () => new Date().toISOString();
const today = () => cairoParts(new Date()).day;
const ev = (side: MarketSide, by: string, action: string, note?: string): MarketEventEntry => ({ at: now(), side, by, action, ...(note ? { note } : {}) });

async function log(repo: Repo, e: { restaurantId: string | null; supplierId: string | null; entity: string; entityId: string; action: string; side: MarketSide; actor: string; data?: Record<string, unknown> }) {
  await repo.insert("marketEvents", { ...e, data: e.data ?? {} });
}

/* ═════════════ restaurant side ═════════════ */

export interface BranchCtx {
  branchId: string;
  branchName: string;
  restaurantName: string;
  point: MarketOrder["point"];
  rule: BranchPurchaseRule | null;
  /** the Branches team's state (approval chains, budgets, sources) — read with readState(useLive("branchDocs").data) */
  sourcing?: BranchState | null;
}
export interface CheckoutInput {
  carts: SupplierCart[];
  branch: BranchCtx;
  window: MarketOrder["window"];
  payment: PaymentTerms;
  deliveryMode: MarketOrder["deliveryMode"];
  note: string;
  standing?: MarketOrder["standing"];
  source?: MarketOrder["source"];
  /** extra lines' stock mapping: productId → stock item id */
  stockOf?: (p: MarketProduct) => string | null;
  /** the buyer has no purchasing permission: the order goes for approval even under the chain's first tier */
  forceApproval?: boolean;
}

async function nextOrderNo(repo: Repo) {
  const all = await repo.list("marketOrders");
  return `MK-${Math.max(1000, ...all.map((o) => Number(o.number.replace(/\D/g, "")) || 0)) + 1}`;
}

/** approval steps for an order at this branch: the Branches team's purchase chain (approversFor), nothing local */
export function approvalFor(branch: Pick<BranchCtx, "branchId" | "sourcing">, total: Units, force = false): MarketOrder["approval"] {
  return purchaseApproval(branch.sourcing ?? null, branch.branchId, total, force);
}

/** the category an order counts against in the branch budget (settings: branch.budgetScope) */
const budgetCategory = (lines: { category: string }[], scope: string) => (scope === "category" && lines.length && lines.every((l) => l.category === lines[0].category) ? lines[0].category : "*");

/** السلة → طلب شراء لكل مورد */
export async function placeOrders(db: Db, v: CheckoutInput, actor: Actor): Promise<MarketOrder[]> {
  const carts = v.carts.filter((c) => c.lines.length);
  if (!carts.length) throw new MarketError("السلة فاضية");
  const blocked = carts.find((c) => c.problems.some((p) => p === "min_order" || p === "min_lines"));
  if (blocked) throw new MarketError(`طلب ${blocked.supplier.name.ar} أقل من الحد الأدنى للمورد`);
  // the branch budget (Branches team) for the whole checkout, before anything is written
  const prefs = (await db.list("marketPrefs"))[0]?.values ?? {};
  const budgetNote = new Map<string, string>();
  if (v.branch.sourcing && pref<boolean>(prefs, "branch.useBudgets", v.branch.branchId)) {
    const scope = pref<string>(prefs, "branch.budgetScope", v.branch.branchId);
    const pending = new Map<string, Units>();
    for (const c of carts) {
      const cat = budgetCategory(c.lines.map((l) => ({ category: l.product.category })), scope);
      const amount = (pending.get(cat) ?? 0) + c.totals.total;
      pending.set(cat, amount);
      const b = purchaseBudget(v.branch.sourcing, v.branch.branchId, amount, cat);
      if (b?.blocked) throw new MarketError(`الطلب ده بيعدّي ميزانية الفرع الشهر ده (${Math.round(b.usedBp / 100)}%)`);
      if (b && (b.state === "warn" || b.state === "over")) budgetNote.set(c.supplier.id, `ميزانية الفرع ${Math.round(b.usedBp / 100)}%`);
    }
  }
  const out: MarketOrder[] = [];
  const groupId = carts.length > 1 ? crypto.randomUUID() : null;
  for (const c of carts) {
    const lines: MarketOrderLine[] = c.lines.map((l, i) => {
      const pack = l.product.packs.find((x) => x.id === l.line.packId) ?? l.product.packs[0];
      return {
      id: `${i + 1}`, productId: l.product.id, rfqLineId: null, key: l.product.key, name: l.product.name.ar, packId: pack.id, packLabel: pack.label.ar, baseUnit: l.product.baseUnit, base: pack.base,
      qty: l.line.qty, price: l.price, vatBp: l.product.vatBp, confirmedQty: null, deliveredQty: null, acceptedQty: null, stockItemId: v.stockOf?.(l.product) ?? null,
    };
    });
    const totals = orderTotals(lines);
    await trustGate(db.repo, { supplierId: c.supplier.id, restaurantId: db.restaurantId, total: totals.total, payment: v.payment });
    const approval = approvalFor(v.branch, totals.total, !!v.forceApproval && pref<boolean>(prefs, "branch.approvalWithoutPerm", v.branch.branchId));
    const row = await db.insert("marketOrders", {
      number: await nextOrderNo(db.repo), supplierId: c.supplier.id, branchId: v.branch.branchId, restaurantName: v.branch.restaurantName, branchName: v.branch.branchName, point: v.branch.point,
      source: v.source ?? { kind: "cart", rfqId: null, groupId }, lines, status: "placed", window: v.window,
      payment: { terms: v.payment, status: "unpaid", paid: 0, dueDate: v.payment === "credit" ? new Date(Date.now() + c.supplier.credit.days * 86_400_000).toISOString().slice(0, 10) : null, intentId: null },
      deliveryMode: v.deliveryMode, deliveryRef: null, totals: { ...totals, commission: commission(c.supplier.plan, totals.net) }, grn: null, invoice: null, receipts: [], rating: null,
      events: [ev("restaurant", actor.name, "place", [approval ? "مستني موافقة" : "", budgetNote.get(c.supplier.id) ?? ""].filter(Boolean).join(" · ") || undefined)], note: v.note.trim(), approvedBy: null, approval, standing: v.standing ?? null, escrow: null,
    });
    if (v.payment === "online") {
      const held = await marketPartner().escrowHold(row);
      if (held) await db.update("marketOrders", row.id, { escrow: { held, releasedAt: null } });
    }
    await log(db.repo, { restaurantId: db.restaurantId, supplierId: c.supplier.id, entity: "marketOrders", entityId: row.id, action: "order.place", side: "restaurant", actor: actor.name, data: { number: row.number, total: totals.total, approval: !!approval } });
    // the branch budget's «spent» counts this order (Branches team; idempotent per order, reversed on cancel / decline)
    await recordSpend(db, { branchId: v.branch.branchId, amount: totals.total, source: { type: "market_order", id: row.id }, category: budgetCategory(c.lines.map((l) => ({ category: l.product.category })), pref<string>(prefs, "branch.budgetScope", v.branch.branchId)) }).catch(spendWarn(row.id, "spend"));
    out.push(row);
  }
  return out;
}

/** موافقة / رفض طلب فوق حد الصرف (one step of the chain) */
export async function decideApproval(db: Db, order: MarketOrder, role: string, decision: "approved" | "declined", actor: Actor) {
  if (!order.approval?.needed) throw new MarketError("الطلب ده مش محتاج موافقة");
  const step = order.approval.steps.find((s) => s.decision === "pending");
  if (!step) throw new MarketError("كل الموافقات اتسجلت");
  if (step.role !== role && role !== "owner") throw new MarketError(`الموافقة دي على ${step.role}`);
  const steps = order.approval.steps.map((s) => (s === step ? { ...s, by: actor.name, at: now(), decision } : s));
  const done = decision === "declined" || steps.every((s) => s.decision === "approved");
  const patch: Partial<MarketOrder> = { approval: { needed: !(done && decision === "approved"), steps }, events: [...order.events, ev("restaurant", actor.name, decision === "approved" ? "approve" : "decline")] };
  if (decision === "declined") patch.status = "cancelled";
  if (done && decision === "approved") patch.approvedBy = actor.name;
  await db.update("marketOrders", order.id, patch);
  if (decision === "declined") await recordSpendReversal(db, { branchId: order.branchId, amount: order.totals.total, source: { type: "market_order", id: order.id } }).catch(spendWarn(order.id, "spend reversal"));
  await log(db.repo, { restaurantId: db.restaurantId, supplierId: order.supplierId, entity: "marketOrders", entityId: order.id, action: `order.${decision}`, side: "restaurant", actor: actor.name, data: { role } });
}
export const awaitingApproval = (o: Pick<MarketOrder, "approval" | "status">) => o.status === "placed" && !!o.approval?.needed && o.approval.steps.some((s) => s.decision === "pending");

/** restaurant-side transition (cancel / receive by pickup / close) */
export async function restaurantAct(db: Db, order: MarketOrder, action: OrderAction, actor: Actor, note?: string) {
  const status = nextStatus(order, action, "restaurant");
  await db.update("marketOrders", order.id, { status, events: [...order.events, ev("restaurant", actor.name, action, note)] });
  if (action === "cancel" && order.deliveryRef) await marketDeliveryProvider()?.cancel?.(order.deliveryRef);
  if (status === "cancelled" || status === "rejected") await recordSpendReversal(db, { branchId: order.branchId, amount: order.totals.total, source: { type: "market_order", id: order.id } }).catch(spendWarn(order.id, "spend reversal"));
  await log(db.repo, { restaurantId: db.restaurantId, supplierId: order.supplierId, entity: "marketOrders", entityId: order.id, action: `order.${action}`, side: "restaurant", actor: actor.name, data: note ? { note } : {} });
}

/* ── RFQ ── */

export interface RfqInput {
  title: string;
  branch: BranchCtx;
  deliverTo: MarketRfq["deliverTo"];
  lines: Omit<RfqLine, "id">[];
  neededFrom: string;
  neededTo: string;
  budget: Units | null;
  qualityNotes: string;
  photos: string[];
  visibility: RfqVisibility;
  radiusKm: number;
  invited: string[];
  mode: MarketRfq["mode"];
  deadline: string;
  weights: RfqWeights;
  allowSplit: boolean;
  area: string;
}
export async function createRfq(db: Db, v: RfqInput, actor: Actor): Promise<MarketRfq> {
  const lines = v.lines.filter((l) => l.name.trim() && l.qty > 0);
  if (!lines.length) throw new MarketError("أضف صنف واحد على الأقل بالكمية");
  if (Date.parse(v.deadline) <= Date.now()) throw new MarketError("آخر ميعاد للعروض لازم يكون بعد دلوقتي");
  if (v.visibility === "invited" && !v.invited.length) throw new MarketError("اختار الموردين اللي هتبعتلهم");
  const all = await db.list("marketRfqs");
  const row = await db.insert("marketRfqs", {
    number: Math.max(0, ...all.map((r) => r.number)) + 1, title: v.title.trim() || lines.slice(0, 3).map((l) => l.name).join("، "), branchId: v.branch.branchId, deliverTo: v.deliverTo,
    point: v.branch.point, area: v.area, restaurantName: v.branch.restaurantName, lines: lines.map((l, i) => ({ ...l, id: `l${i + 1}` })), neededFrom: v.neededFrom, neededTo: v.neededTo,
    budget: v.budget, qualityNotes: v.qualityNotes.trim(), photos: v.photos, visibility: v.visibility, radiusKm: v.radiusKm, invited: v.invited, mode: v.mode, deadline: v.deadline,
    status: "open", round: 1, weights: v.weights, allowSplit: v.allowSplit, award: null, createdBy: actor.id,
  });
  await log(db.repo, { restaurantId: db.restaurantId, supplierId: null, entity: "marketRfqs", entityId: row.id, action: "rfq.create", side: "restaurant", actor: actor.name, data: { lines: lines.length, visibility: v.visibility } });
  return row;
}

/** عرض مضاد: a counter-offer to one supplier (target price per line) */
export async function counterBid(db: Db, bid: MarketBid, lines: { lineId: string; price: Units }[], note: string, actor: Actor) {
  if (bid.restaurantId !== db.restaurantId) throw new MarketError("العرض ده مش لطلبك");
  await db.repo.update("marketBids", bid.id, { counter: { at: now(), note: note.trim(), lines } });
  await log(db.repo, { restaurantId: db.restaurantId, supplierId: bid.supplierId, entity: "marketBids", entityId: bid.id, action: "bid.counter", side: "restaurant", actor: actor.name, data: { lines: lines.length } });
}

/** جولة جديدة: reopen the RFQ for re-bids until a new deadline (bids of the last round stay for comparison) */
export async function newRound(db: Db, rfq: MarketRfq, deadline: string, actor: Actor) {
  if (rfq.status === "awarded" || rfq.status === "cancelled") throw new MarketError("الطلب اتقفل");
  if (Date.parse(deadline) <= Date.now()) throw new MarketError("الميعاد لازم يكون بعد دلوقتي");
  await db.update("marketRfqs", rfq.id, { round: rfq.round + 1, deadline, status: "open" });
  await log(db.repo, { restaurantId: db.restaurantId, supplierId: null, entity: "marketRfqs", entityId: rfq.id, action: "rfq.round", side: "restaurant", actor: actor.name, data: { round: rfq.round + 1 } });
}

export async function cancelRfq(db: Db, rfq: MarketRfq, actor: Actor) {
  if (rfq.status === "awarded") throw new MarketError("الطلب اترسى خلاص");
  await db.update("marketRfqs", rfq.id, { status: "cancelled" });
  await log(db.repo, { restaurantId: db.restaurantId, supplierId: null, entity: "marketRfqs", entityId: rfq.id, action: "rfq.cancel", side: "restaurant", actor: actor.name });
}

/** ترسية: one purchase order per supplier — or per supplier × branch when a consolidated RFQ is delivered per branch */
export async function awardRfq(db: Db, rfq: MarketRfq, bids: MarketBid[], allocation: Allocation[], o: { suppliers: MarketSupplier[]; branchNames: Record<string, string>; branchPoints: Record<string, MarketOrder["point"]>; payment: PaymentTerms; deliveryMode: MarketOrder["deliveryMode"]; window: MarketOrder["window"]; force?: boolean }, actor: Actor): Promise<MarketOrder[]> {
  if (rfq.status === "awarded") throw new MarketError("الطلب اترسى خلاص");
  if (!allocation.length) throw new MarketError("مفيش أصناف مترسية");
  const problems = allocationProblems(rfq, bids, allocation);
  if (problems.length && !o.force) throw new MarketError(problems[0]);
  const lineOf = new Map(rfq.lines.map((l) => [l.id, l]));
  const groupId = crypto.randomUUID();
  const orders: MarketOrder[] = [];
  const bySupplier = new Map<string, Allocation[]>();
  for (const a of allocation) bySupplier.set(a.supplierId, [...(bySupplier.get(a.supplierId) ?? []), a]);
  // Partners & Trust before anything is written: no award to a suspended supplier, probation caps, pay-later limit
  for (const [supplierId, allocs] of bySupplier) await trustGate(db.repo, { supplierId, restaurantId: rfq.restaurantId, total: allocs.reduce((t, x) => t + Math.round(x.qty * x.price), 0), payment: o.payment });
  for (const [supplierId, allocs] of bySupplier) {
    const sup = o.suppliers.find((s) => s.id === supplierId);
    if (!sup) continue;
    const bid = bids.find((b) => b.supplierId === supplierId);
    // where it goes: one order to the asking / central branch, or one per branch
    const targets: Record<string, Allocation[]> = {};
    if (rfq.deliverTo.mode === "per_branch") {
      for (const a of allocs) {
        const l = lineOf.get(a.lineId)!;
        const split = l.perBranch ? splitToBranches(a.qty, l.perBranch) : { [rfq.branchId]: a.qty };
        for (const [b, q] of Object.entries(split)) if (q > 0) targets[b] = [...(targets[b] ?? []), { ...a, qty: q }];
      }
    } else targets[rfq.deliverTo.mode === "central" ? rfq.deliverTo.centralBranchId ?? rfq.branchId : rfq.branchId] = allocs;
    for (const [branchId, as] of Object.entries(targets)) {
      const lines: MarketOrderLine[] = as.map((a, i) => {
        const l = lineOf.get(a.lineId)!;
        const bl = bid?.lines.find((x) => x.lineId === a.lineId);
        return { id: `${i + 1}`, productId: null, rfqLineId: l.id, key: l.key, name: `${l.name}${bl?.grade ? ` (${bl.grade})` : ""}`, packId: null, packLabel: l.unit, baseUnit: "g", base: 1, qty: a.qty, price: a.price, vatBp: bl?.vatBp ?? 0, confirmedQty: a.qty, deliveredQty: null, acceptedQty: null, stockItemId: null, branchId };
      });
      const totals = orderTotals(lines);
      const row = await db.insert("marketOrders", {
        number: await nextOrderNo(db.repo), supplierId, branchId, restaurantName: rfq.restaurantName, branchName: o.branchNames[branchId] ?? "", point: o.branchPoints[branchId] ?? rfq.point,
        source: { kind: rfq.deliverTo.branchIds.length > 1 ? "consolidated" : "rfq", rfqId: rfq.id, groupId }, lines, status: "confirmed", window: o.window,
        payment: { terms: o.payment, status: "unpaid", paid: 0, dueDate: o.payment === "credit" ? new Date(Date.now() + sup.credit.days * 86_400_000).toISOString().slice(0, 10) : null, intentId: null },
        deliveryMode: o.deliveryMode, deliveryRef: null, totals: { ...totals, commission: commission(sup.plan, totals.net) }, grn: null, invoice: null, receipts: [], rating: null,
        events: [ev("restaurant", actor.name, "place", `ترسية طلب عروض #${rfq.number}`), ev("supplier", sup.name.ar, "confirm", "مؤكد من العرض")], note: "", approvedBy: actor.name, approval: null, standing: null, escrow: null,
      });
      orders.push(row);
    }
  }
  const won = new Set(bySupplier.keys());
  for (const b of bids.filter((x) => x.rfqId === rfq.id && x.status === "submitted")) {
    const all = b.lines.every((l) => allocation.some((a) => a.supplierId === b.supplierId && a.lineId === l.lineId));
    await db.repo.update("marketBids", b.id, { status: won.has(b.supplierId) ? (all ? "won" : "partial") : "lost" });
  }
  await db.update("marketRfqs", rfq.id, { status: "awarded", award: { at: now(), by: actor.name, allocation, orderIds: orders.map((x) => x.id) } });
  await log(db.repo, { restaurantId: db.restaurantId, supplierId: null, entity: "marketRfqs", entityId: rfq.id, action: "rfq.award", side: "restaurant", actor: actor.name, data: { suppliers: [...won], orders: orders.length, problems } });
  return orders;
}

/* ── receiving: QC → GRN → supplier invoice (VAT) → journal, through the stores & finance APIs ── */

/** the market supplier as a finance supplier (الموردون), created once and linked by data.marketSupplierId */
export async function ensureFinanceSupplier(db: Db, sup: MarketSupplier): Promise<FinDoc> {
  const docs = await db.list("finDocs", { where: { kind: SUPPLIER } });
  const found = docs.find((d) => (d.data as { marketSupplierId?: string }).marketSupplierId === sup.id) ?? docs.find((d) => d.name.trim() === sup.name.ar);
  if (found) return found;
  return saveSupplier(db, null, { name: sup.name.ar, active: true, data: { phone: sup.phone, taxId: sup.taxId, address: sup.address.ar, contact: "", note: "مورد من السوق", termsDays: sup.credit.days, withholdBp: 0, credit: sup.credit.offered, marketSupplierId: sup.id } as never });
}

export interface ReceiveLine {
  lineId: string;
  deliveredQty: number;
  acceptedQty: number;
  stockItemId: string | null;
  temp: number | null;
  expiresOn: string | null;
  look: "ok" | "bad";
}
export interface ReceiveInput {
  locationId: string;
  vehicleTemp: number | null;
  lines: ReceiveLine[];
  photos: string[];
  note: string;
  /** post the supplier invoice now (default) — otherwise it waits for the supplier's invoice */
  invoiceNow: boolean;
  invoiceNo?: string;
  /** open a dispute for what was refused / missing */
  disputeShort: boolean;
}

/** the warehouse type an item is kept in (cold / freezer / dry) → how it must arrive */
const storeTypeOf = (it: { spec?: { storeType?: string | null } | null; category?: string }) => it.spec?.storeType ?? (/meat|dairy|poultry/.test(it.category ?? "") ? "cold" : "dry");

export async function receiveOrder(db: Db, order: MarketOrder, sup: MarketSupplier, v: ReceiveInput, actor: Actor): Promise<MarketOrder> {
  nextStatus(order, "receive", "restaurant");
  if (!v.locationId) throw new MarketError("اختر المخزن اللي هيستلم");
  const items = new Map((await db.list("stockItems")).map((i) => [i.id, i]));
  const lines: MarketOrderLine[] = order.lines.map((l) => {
    const r = v.lines.find((x) => x.lineId === l.id);
    if (!r) return { ...l, deliveredQty: l.deliveredQty ?? l.confirmedQty ?? l.qty, acceptedQty: l.deliveredQty ?? l.confirmedQty ?? l.qty };
    if (r.acceptedQty > r.deliveredQty) throw new MarketError(`المقبول من ${l.name} أكبر من المستلم`);
    return { ...l, deliveredQty: r.deliveredQty, acceptedQty: r.acceptedQty, stockItemId: r.stockItemId ?? l.stockItemId };
  });
  const day = today();
  // 1. فحص الاستلام: what entered stock with its temperature / expiry (stores QC doc + batches)
  const stockLines = lines.filter((l) => l.stockItemId && items.get(l.stockItemId) && (l.acceptedQty ?? 0) > 0);
  let qcDocId: string | null = null;
  if (stockLines.length) {
    const qc = await saveQcReceipt(db, {
      supplierId: null, supplierName: sup.name.ar, inspectorName: actor.name, locationId: v.locationId, vehicleTemp: v.vehicleTemp, photos: v.photos, note: `${order.number} ${v.note}`.trim(), branchId: order.branchId, date: day, requestId: null,
      lines: stockLines.map((l) => { const it = items.get(l.stockItemId!)!; const r = v.lines.find((x) => x.lineId === l.id); return { itemId: it.id, name: it.name.ar, qty: (l.acceptedQty ?? 0) * l.base, unit: it.baseUnit, lot: "", expiresOn: r?.expiresOn ?? null, temp: r?.temp ?? null, kind: qcKindOf(storeTypeOf(it)), look: r?.look ?? "ok" }; }),
      overrides: Object.fromEntries(stockLines.map((_, i) => [i, true])),
    }, actor);
    qcDocId = qc.id;
  }
  const shortLines = lines.filter((l) => (l.acceptedQty ?? 0) < (l.confirmedQty ?? l.qty)).length;
  const grnNo = `GRN-${order.number.replace(/\D/g, "")}`;
  let finDocId: string | null = null;
  let invoice: MarketOrder["invoice"] = null;
  // 2. إذن الاستلام + فاتورة المورد: the stock lines enter their warehouse at the agreed price, VAT on the invoice, journal posted
  const inv = invoiceTotals(lines);
  if (v.invoiceNow) {
    const fin = await ensureFinanceSupplier(db, sup);
    const pLines = stockLines.map((l) => {
      const it = items.get(l.stockItemId!)!;
      const baseQty = (l.acceptedQty ?? 0) * l.base;
      const q = toLine(baseQty, it);
      // price per the item's buying unit so the line value equals what the supplier invoiced
      const value = Math.round((l.acceptedQty ?? 0) * l.price);
      return { type: "item" as const, itemId: it.id, locationId: v.locationId, qty: q, price: q > 0 ? Math.round(value / q) : 0, vatBp: l.vatBp };
    });
    const accLines = lines.filter((l) => !stockLines.includes(l) && (l.acceptedQty ?? 0) > 0);
    if (pLines.length || accLines.length) {
      if (accLines.length && !pLines.length) {
        // nothing maps to stock: the invoice is still recorded on the market order; finance posts it from the purchases screen
      } else {
        const doc = await postPurchase(db, { supplierId: fin.id, date: day, invoiceNo: v.invoiceNo?.trim() || `${sup.slug.slice(0, 3).toUpperCase()}-${order.number}`, due: order.payment.dueDate ?? day, payment: "credit", moneyId: null, lines: pLines, discount: 0, note: `السوق ${order.number} · ${grnNo}`, branchId: order.branchId }, actor);
        finDocId = doc.id;
      }
    }
    invoice = { no: v.invoiceNo?.trim() || `${sup.slug.slice(0, 3).toUpperCase()}-${order.number}`, date: day, ...inv, finDocId };
  }
  const status = invoice ? "invoiced" : "received";
  const events = [...order.events, ev("restaurant", actor.name, "receive", shortLines ? `${shortLines} بند ناقص/مرفوض` : undefined), ...(invoice ? [ev("restaurant", actor.name, "invoice")] : [])];
  const updated = await db.update("marketOrders", order.id, { lines, status, grn: { no: grnNo, at: now(), by: actor.name, locationId: v.locationId, qcDocId, finDocId, shortLines }, invoice, events, totals: { ...order.totals, commission: commission(sup.plan, inv.net) } });
  await log(db.repo, { restaurantId: db.restaurantId, supplierId: order.supplierId, entity: "marketOrders", entityId: order.id, action: "order.receive", side: "restaurant", actor: actor.name, data: { grn: grnNo, shortLines, invoiced: !!invoice } });
  if (order.escrow?.held && !order.escrow.releasedAt) {
    // GRN confirmed → Partners releases the escrow; whatever was short / rejected stays held for the dispute
    const shortAmount = lines.reduce((a, l) => a + Math.max(0, Math.round(((l.confirmedQty ?? l.qty) - (l.acceptedQty ?? 0)) * l.price)), 0);
    await marketPartner().escrowRelease(updated, shortAmount);
    await db.update("marketOrders", order.id, { escrow: { ...order.escrow, releasedAt: now() } });
  }
  if (v.disputeShort && shortLines) {
    const short = lines.filter((l) => (l.acceptedQty ?? 0) < (l.confirmedQty ?? l.qty)).map((l) => { const q = (l.confirmedQty ?? l.qty) - (l.acceptedQty ?? 0); return { lineId: l.id, qty: q, amount: Math.round(q * l.price) }; });
    await openDispute(db, updated, { kind: lines.some((l) => (l.deliveredQty ?? 0) < (l.confirmedQty ?? l.qty)) ? "missing" : "quality", lines: short, note: v.note || "نواقص / مرفوض في الاستلام", photos: v.photos, returnGoods: false }, actor);
  }
  return updated;
}

/** فاتورة المورد لاحقًا (when it was not posted at receiving) */
export async function recordInvoice(db: Db, order: MarketOrder, sup: MarketSupplier, invoiceNo: string, actor: Actor) {
  nextStatus(order, "invoice", "restaurant");
  const inv = invoiceTotals(order.lines);
  await db.update("marketOrders", order.id, { status: "invoiced", invoice: { no: invoiceNo.trim() || `${sup.slug.slice(0, 3).toUpperCase()}-${order.number}`, date: today(), ...inv, finDocId: order.grn?.finDocId ?? null }, events: [...order.events, ev("restaurant", actor.name, "invoice")] });
  await log(db.repo, { restaurantId: db.restaurantId, supplierId: order.supplierId, entity: "marketOrders", entityId: order.id, action: "order.invoice", side: "restaurant", actor: actor.name, data: { total: inv.total } });
}

/** سداد + إيصال: a payment voucher on the supplier's account (finance), and a receipt number on the order */
export async function payOrder(db: Db, order: MarketOrder, sup: MarketSupplier, v: { moneyId: string; amount: Units; method: string; ref: string }, actor: Actor) {
  if (order.status !== "invoiced" && order.status !== "received" && order.status !== "paid") throw new MarketError("السداد بعد الاستلام والفاتورة");
  const due = (order.invoice?.total ?? order.totals.total) - order.payment.paid;
  if (!(v.amount > 0)) throw new MarketError("اكتب المبلغ");
  if (v.amount > due) throw new MarketError("المبلغ أكبر من المتبقي على الطلب");
  const fin = await ensureFinanceSupplier(db, sup);
  const entry = await paySupplier(db, { supplierId: fin.id, date: today(), moneyId: v.moneyId, amount: v.amount, memo: `سداد طلب السوق ${order.number}`, method: v.method, ref: v.ref, branchId: order.branchId }, actor);
  const paid = order.payment.paid + v.amount;
  const full = paid >= due + order.payment.paid;
  const no = `RV-${order.number.replace(/\D/g, "")}-${order.receipts.length + 1}`;
  const status = full && order.status === "invoiced" ? "paid" : order.status;
  await db.update("marketOrders", order.id, { status, payment: { ...order.payment, paid, status: full ? "paid" : "partial" }, receipts: [...order.receipts, { no, at: now(), amount: v.amount, method: v.method, entryId: entry.id }], events: [...order.events, ev("restaurant", actor.name, "pay", `${no}`)] });
  await log(db.repo, { restaurantId: db.restaurantId, supplierId: order.supplierId, entity: "marketOrders", entityId: order.id, action: "order.pay", side: "restaurant", actor: actor.name, data: { amount: v.amount, receipt: no } });
  return no;
}

/* ── disputes / returns / credit notes ── */

export async function openDispute(db: Db, order: MarketOrder, v: { kind: DisputeKind; lines: MarketDispute["lines"]; note: string; photos: string[]; returnGoods: boolean }, actor: Actor): Promise<MarketDispute> {
  if (!v.lines.length) throw new MarketError("اختار البنود");
  const row = await db.insert("marketDisputes", { orderId: order.id, supplierId: order.supplierId, kind: v.kind, lines: v.lines, note: v.note.trim(), photos: v.photos, status: "open", returnGoods: v.returnGoods, creditNote: null, resolution: "", events: [ev("restaurant", actor.name, "open")] });
  await marketPartner().onDispute(row, order);
  await log(db.repo, { restaurantId: db.restaurantId, supplierId: order.supplierId, entity: "marketDisputes", entityId: row.id, action: "dispute.open", side: "restaurant", actor: actor.name, data: { kind: v.kind } });
  return row;
}

/** the supplier accepted (or the platform ruled): credit note, and the goods go back with a purchase return when kept in stock */
export async function settleDispute(db: Db, d: MarketDispute, order: MarketOrder, sup: MarketSupplier, actor: Actor): Promise<MarketDispute> {
  if (d.status !== "accepted" && d.status !== "escalated" && d.status !== "open") throw new MarketError("النزاع اتقفل");
  const lines = d.lines.map((x) => { const l = order.lines.find((y) => y.id === x.lineId)!; return { l, qty: x.qty, net: x.amount, vat: Math.round((x.amount * (l?.vatBp ?? 0)) / 10_000) }; });
  const net = lines.reduce((a, x) => a + x.net, 0), vat = lines.reduce((a, x) => a + x.vat, 0);
  let finDocId: string | null = null;
  const items = new Map((await db.list("stockItems")).map((i) => [i.id, i]));
  const back = lines.filter((x) => d.returnGoods && x.l?.stockItemId && items.get(x.l.stockItemId) && order.grn?.locationId);
  if (back.length) {
    const fin = await ensureFinanceSupplier(db, sup);
    const doc = await postReturn(db, { supplierId: fin.id, date: today(), refund: "credit", moneyId: null, note: `إشعار دائن – نزاع ${order.number}`, branchId: order.branchId, ofInvoice: order.grn?.finDocId ?? null,
      lines: back.map((x) => { const it = items.get(x.l.stockItemId!)!; const q = toLine(x.qty * x.l.base, it); return { type: "item" as const, itemId: it.id, locationId: order.grn!.locationId, qty: q, price: q > 0 ? Math.round(x.net / q) : 0, vatBp: x.l.vatBp }; }) }, actor);
    finDocId = doc.id;
  }
  const all = await db.list("marketDisputes");
  const no = `CN-${String(all.filter((x) => x.creditNote).length + 1).padStart(4, "0")}`;
  const row = await db.update("marketDisputes", d.id, { status: "resolved", creditNote: { no, at: now(), net, vat, total: net + vat, finDocId }, resolution: d.resolution || "إشعار دائن", events: [...d.events, ev("restaurant", actor.name, "resolve", no)] });
  await log(db.repo, { restaurantId: db.restaurantId, supplierId: d.supplierId, entity: "marketDisputes", entityId: d.id, action: "dispute.resolve", side: "restaurant", actor: actor.name, data: { creditNote: no, total: net + vat, returned: back.length } });
  if (net + vat > 0) await recordSpendAdjust(db, { branchId: order.branchId, amount: order.totals.total, source: { type: "market_order", id: order.id }, adjustId: `dispute:${d.id}`, delta: -(net + vat) }).catch(spendWarn(order.id, "spend adjustment"));
  return row;
}

/** تقييم المورد بعد الاستلام: the order's rating and the supplier's running averages */
export async function rateOrder(db: Db, order: MarketOrder, r: Omit<NonNullable<MarketOrder["rating"]>, "at">, actor: Actor) {
  if (!["received", "invoiced", "paid", "closed"].includes(order.status)) throw new MarketError("التقييم بعد الاستلام");
  if (order.rating) throw new MarketError("اتقيم قبل كده");
  await db.update("marketOrders", order.id, { rating: { ...r, at: now() } });
  const sup = await db.repo.get("marketSuppliers", order.supplierId);
  if (sup) {
    const n = sup.rating.count;
    const avg = (old: number, x: number) => Math.round(((old * n + x) / (n + 1)) * 100) / 100;
    const mean = (r.price + r.speed + r.quality + r.packaging + r.communication) / 5;
    await db.repo.update("marketSuppliers", sup.id, { rating: { count: n + 1, avg: avg(sup.rating.avg, mean), price: avg(sup.rating.price, r.price), speed: avg(sup.rating.speed, r.speed), quality: avg(sup.rating.quality, r.quality), packaging: avg(sup.rating.packaging, r.packaging), communication: avg(sup.rating.communication, r.communication) } });
  }
  await log(db.repo, { restaurantId: db.restaurantId, supplierId: order.supplierId, entity: "marketOrders", entityId: order.id, action: "order.rate", side: "restaurant", actor: actor.name, data: { ...r } });
}

export async function saveBranchRule(db: Db, rule: BranchPurchaseRule | null, patch: Omit<BranchPurchaseRule, "id" | "restaurantId" | "createdAt" | "updatedAt">, actor: Actor) {
  const row = rule ? await db.update("branchPurchaseRules", rule.id, patch) : await db.insert("branchPurchaseRules", patch);
  await log(db.repo, { restaurantId: db.restaurantId, supplierId: null, entity: "branchPurchaseRules", entityId: row.id, action: "branch.rules", side: "restaurant", actor: actor.name, data: { branchId: patch.branchId } });
  return row;
}

export async function saveMarketPrefs(db: Db, values: Record<string, unknown>, actor: Actor) {
  const cur = (await db.list("marketPrefs"))[0];
  const row = cur ? await db.update("marketPrefs", cur.id, { values }) : await db.insert("marketPrefs", { values });
  await log(db.repo, { restaurantId: db.restaurantId, supplierId: null, entity: "marketPrefs", entityId: row.id, action: "settings.save", side: "restaurant", actor: actor.name, data: { keys: Object.keys(values).length } });
}

/* ═════════════ supplier side (repo + the signed-in supplier user) ═════════════ */

export interface SupplierActor {
  supplierId: string;
  userId: string;
  name: string;
  role: "owner" | "sales" | "warehouse" | "driver";
}
const ROLE_CAN: Record<string, SupplierActor["role"][]> = {
  catalog: ["owner", "sales"],
  bid: ["owner", "sales"],
  orders: ["owner", "sales", "warehouse"],
  deliver: ["owner", "warehouse", "driver"],
  money: ["owner"],
  settings: ["owner"],
};
export function supplierCan(a: Pick<SupplierActor, "role">, area: keyof typeof ROLE_CAN) {
  return ROLE_CAN[area].includes(a.role);
}
function guard(a: SupplierActor, area: keyof typeof ROLE_CAN) {
  if (!supplierCan(a, area)) throw new MarketError("صلاحيتك مش بتسمح بده");
}

/** confirm / partial (with the quantities it can send) / reject / prepare / dispatch / deliver */
export async function supplierAct(repo: Repo, order: MarketOrder, action: OrderAction, a: SupplierActor, x: { confirmed?: Record<string, number>; note?: string; deliveryMode?: MarketOrder["deliveryMode"] } = {}): Promise<MarketOrder> {
  if (order.supplierId !== a.supplierId) throw new MarketError("الطلب ده مش ليك");
  guard(a, action === "deliver" || action === "dispatch" ? "deliver" : "orders");
  if ((order.approval?.needed && order.approval.steps.some((s) => s.decision === "pending")) && (action === "confirm" || action === "partial")) throw new MarketError("الطلب مستني موافقة المطعم");
  const status = nextStatus(order, action, "supplier");
  let lines = order.lines;
  if (action === "confirm") lines = lines.map((l) => ({ ...l, confirmedQty: l.qty }));
  if (action === "partial") {
    lines = lines.map((l) => ({ ...l, confirmedQty: Math.max(0, Math.min(l.qty, x.confirmed?.[l.id] ?? l.qty)) }));
    if (lines.every((l) => l.confirmedQty === l.qty)) throw new MarketError("كل الكميات كاملة – استخدم تأكيد");
  }
  if (action === "deliver") lines = lines.map((l) => ({ ...l, deliveredQty: l.deliveredQty ?? l.confirmedQty ?? l.qty }));
  const deliveryMode = x.deliveryMode ?? order.deliveryMode;
  const sup = await repo.get("marketSuppliers", order.supplierId);
  let deliveryRef = order.deliveryRef;
  let finalStatus = status;
  if (action === "dispatch" && deliveryMode === "sufra") {
    // Sufra logistics carries it: hand the job over; without a provider it stays preparing until logistics takes it
    const p = marketDeliveryProvider();
    deliveryRef = p && sup ? await p.request(marketOrderDeliveryRequest({ ...order, lines, deliveryMode }, sup)) : null;
    if (!deliveryRef) finalStatus = order.status;
  }
  const totals = action === "partial" || action === "confirm" ? { ...orderTotals(lines), commission: sup ? commission(sup.plan, orderTotals(lines).net) : order.totals.commission } : order.totals;
  const updated = await repo.update("marketOrders", order.id, { status: finalStatus, lines, totals, deliveryMode, deliveryRef, events: [...order.events, ev("supplier", a.name, action === "dispatch" && finalStatus !== status ? "handover" : action, x.note)] });
  await log(repo, { restaurantId: order.restaurantId, supplierId: a.supplierId, entity: "marketOrders", entityId: order.id, action: `order.${action}`, side: "supplier", actor: a.name, data: { note: x.note ?? null, deliveryMode } });
  if (finalStatus === "rejected" || finalStatus === "cancelled") await recordSpendReversalAsSupplier(repo, { restaurantId: order.restaurantId, branchId: order.branchId, amount: order.totals.total, source: { type: "market_order", id: order.id } }).catch(spendWarn(order.id, "spend reversal"));
  return updated;
}

/** the supplier's invoice for an order received without one */
export async function supplierInvoice(repo: Repo, order: MarketOrder, a: SupplierActor, invoiceNo: string) {
  guard(a, "money");
  if (order.supplierId !== a.supplierId) throw new MarketError("الطلب ده مش ليك");
  nextStatus(order, "invoice", "supplier");
  const inv = invoiceTotals(order.lines);
  await repo.update("marketOrders", order.id, { status: "invoiced", invoice: { no: invoiceNo.trim() || `INV-${order.number}`, date: today(), ...inv, finDocId: null }, events: [...order.events, ev("supplier", a.name, "invoice")] });
  await log(repo, { restaurantId: order.restaurantId, supplierId: a.supplierId, entity: "marketOrders", entityId: order.id, action: "order.invoice", side: "supplier", actor: a.name, data: { total: inv.total } });
}

export interface BidInput {
  lines: BidLine[];
  minLines: number;
  minValue: Units;
  deliveryHours: number;
  extras: string;
  validUntil: string;
}
/** عرض سعر: one per supplier per round; resubmitting before the deadline replaces it */
export async function submitBid(repo: Repo, rfq: MarketRfq, a: SupplierActor, v: BidInput, opts: { allowPartial: boolean }): Promise<MarketBid> {
  guard(a, "bid");
  const t = marketPartner().standing(a.supplierId);
  if (!t.canTransact) throw new MarketError(`حسابك موقوف من الشركاء${t.reason ? `: ${t.reason.ar}` : ""}`);
  const lines = v.lines.filter((l) => l.price > 0 && l.qty > 0);
  const p = bidProblem(rfq, lines, { allowPartial: opts.allowPartial, now: new Date() });
  if (p) throw new MarketError(p);
  const mine = (await repo.list("marketBids", { where: { rfqId: rfq.id, supplierId: a.supplierId } })).find((b) => b.round === rfq.round && b.status === "submitted");
  const fields = { lines, minLines: Math.max(1, v.minLines), minValue: v.minValue, deliveryHours: v.deliveryHours, extras: v.extras.trim(), validUntil: v.validUntil, status: "submitted" as const, submittedAt: now() };
  const row = mine ? await repo.update("marketBids", mine.id, fields) : await repo.insert("marketBids", { rfqId: rfq.id, restaurantId: rfq.restaurantId, supplierId: a.supplierId, round: rfq.round, counter: null, ...fields });
  await log(repo, { restaurantId: rfq.restaurantId, supplierId: a.supplierId, entity: "marketBids", entityId: row.id, action: mine ? "bid.update" : "bid.submit", side: "supplier", actor: a.name, data: { lines: lines.length } });
  return row;
}
export async function withdrawBid(repo: Repo, bid: MarketBid, a: SupplierActor) {
  guard(a, "bid");
  if (bid.supplierId !== a.supplierId) throw new MarketError("العرض ده مش ليك");
  if (bid.status !== "submitted") throw new MarketError("العرض اتقفل");
  await repo.update("marketBids", bid.id, { status: "withdrawn" });
  await log(repo, { restaurantId: bid.restaurantId, supplierId: a.supplierId, entity: "marketBids", entityId: bid.id, action: "bid.withdraw", side: "supplier", actor: a.name });
}

export async function saveProduct(repo: Repo, a: SupplierActor, row: MarketProduct | null, v: Omit<MarketProduct, "id" | "createdAt" | "updatedAt" | "supplierId">): Promise<MarketProduct> {
  guard(a, "catalog");
  if (!v.name.ar.trim()) throw new MarketError("اكتب اسم المنتج");
  if (!v.packs.length || v.packs.some((p) => !(p.base > 0) || !(p.price > 0))) throw new MarketError("كل عبوة لازم يكون ليها كمية وسعر");
  if (row && row.supplierId !== a.supplierId) throw new MarketError("المنتج ده مش ليك");
  const saved = row ? await repo.update("marketProducts", row.id, v) : await repo.insert("marketProducts", { ...v, supplierId: a.supplierId });
  await log(repo, { restaurantId: null, supplierId: a.supplierId, entity: "marketProducts", entityId: saved.id, action: row ? "product.update" : "product.create", side: "supplier", actor: a.name, data: { key: v.key } });
  return saved;
}

export async function importProducts(repo: Repo, a: SupplierActor, rows: Omit<MarketProduct, "id" | "createdAt" | "updatedAt" | "supplierId">[]) {
  guard(a, "catalog");
  const existing = await repo.list("marketProducts", { where: { supplierId: a.supplierId } });
  let created = 0, updated = 0;
  for (const r of rows) {
    const cur = existing.find((p) => p.key === r.key && p.grade === r.grade && p.brand === r.brand);
    if (cur) { await repo.update("marketProducts", cur.id, { packs: r.packs, stock: r.stock, name: r.name, vatBp: r.vatBp, active: true }); updated++; }
    else { await repo.insert("marketProducts", { ...r, supplierId: a.supplierId }); created++; }
  }
  await log(repo, { restaurantId: null, supplierId: a.supplierId, entity: "marketProducts", entityId: a.supplierId, action: "product.import", side: "supplier", actor: a.name, data: { created, updated } });
  return { created, updated };
}

export async function savePriceList(repo: Repo, a: SupplierActor, row: MarketPriceList | null, v: Omit<MarketPriceList, "id" | "createdAt" | "updatedAt" | "supplierId">) {
  guard(a, "settings");
  const saved = row ? await repo.update("marketPriceLists", row.id, v) : await repo.insert("marketPriceLists", { ...v, supplierId: a.supplierId });
  await log(repo, { restaurantId: v.restaurantId, supplierId: a.supplierId, entity: "marketPriceLists", entityId: saved.id, action: "pricelist.save", side: "supplier", actor: a.name, data: { discountBp: v.discountBp } });
  return saved;
}

export async function saveSupplierProfile(repo: Repo, a: SupplierActor, patch: Partial<Omit<MarketSupplier, "id" | "createdAt" | "status" | "verification" | "rating" | "perf" | "plan">>) {
  guard(a, "settings");
  const s = await repo.update("marketSuppliers", a.supplierId, patch);
  await log(repo, { restaurantId: null, supplierId: a.supplierId, entity: "marketSuppliers", entityId: a.supplierId, action: "supplier.profile", side: "supplier", actor: a.name, data: { keys: Object.keys(patch) } });
  return s;
}

export async function respondDispute(repo: Repo, d: MarketDispute, a: SupplierActor, accept: boolean, note: string) {
  guard(a, "orders");
  if (d.supplierId !== a.supplierId) throw new MarketError("النزاع ده مش ليك");
  if (d.status !== "open") throw new MarketError("اترد عليه قبل كده");
  await repo.update("marketDisputes", d.id, { status: accept ? "accepted" : "rejected", resolution: note.trim(), events: [...d.events, ev("supplier", a.name, accept ? "accept" : "reject", note.trim() || undefined)] });
  await log(repo, { restaurantId: d.restaurantId, supplierId: a.supplierId, entity: "marketDisputes", entityId: d.id, action: accept ? "dispute.accept" : "dispute.reject", side: "supplier", actor: a.name });
}

/** new supplier sign-up (onboarding): lands as "pending" in the platform's verification queue */
export async function registerSupplier(repo: Repo, v: Omit<MarketSupplier, "id" | "createdAt" | "updatedAt" | "status" | "verification" | "rating" | "perf" | "featured" | "prefs" | "capacity" | "zonePricing"> & { docs: { cr: string | null; tax: string | null } }, owner: { name: string; email: string; phone: string; pinHash: string }) {
  const all = await repo.list("marketSuppliers");
  if (all.some((s) => s.email.toLowerCase() === v.email.toLowerCase())) throw new MarketError("الإيميل ده متسجل لمورد تاني");
  const { docs, ...rest } = v;
  const s = await repo.insert("marketSuppliers", { ...rest, status: "pending", verification: { crDoc: docs.cr, taxDoc: docs.tax, reviewedBy: null, reviewedAt: null, note: "" }, rating: { avg: 0, count: 0, price: 0, speed: 0, quality: 0, packaging: 0, communication: 0 }, perf: { orders: 0, onTimePct: 0, fillRatePct: 0 }, featured: false, prefs: {}, capacity: {}, zonePricing: {} });
  const u = await repo.insert("marketSupplierUsers", { supplierId: s.id, name: owner.name, email: owner.email, phone: owner.phone, role: "owner", active: true, pinHash: "", userId: null });
  await repo.update("marketSupplierUsers", u.id, { pinHash: owner.pinHash.replace("{id}", u.id) });
  await log(repo, { restaurantId: null, supplierId: s.id, entity: "marketSuppliers", entityId: s.id, action: "supplier.register", side: "supplier", actor: owner.name });
  return { supplier: s, user: u };
}

/* ═════════════ platform ═════════════ */

export async function verifySupplier(repo: Repo, s: MarketSupplier, decision: "verified" | "rejected" | "suspended", note: string, by: string) {
  await repo.update("marketSuppliers", s.id, { status: decision, verification: { ...s.verification, reviewedBy: by, reviewedAt: now(), note: note.trim() } });
  await log(repo, { restaurantId: null, supplierId: s.id, entity: "marketSuppliers", entityId: s.id, action: `supplier.${decision}`, side: "platform", actor: by, data: { note } });
}
export async function setSupplierPlan(repo: Repo, s: MarketSupplier, plan: MarketSupplier["plan"], featured: boolean, by: string) {
  await repo.update("marketSuppliers", s.id, { plan, featured });
  await log(repo, { restaurantId: null, supplierId: s.id, entity: "marketSuppliers", entityId: s.id, action: "supplier.plan", side: "platform", actor: by, data: { plan, featured } });
}
export async function platformRuling(repo: Repo, d: MarketDispute, ruling: "accepted" | "rejected", note: string, by: string) {
  await repo.update("marketDisputes", d.id, { status: ruling, resolution: note.trim(), events: [...d.events, ev("platform", by, ruling === "accepted" ? "rule_for_restaurant" : "rule_for_supplier", note.trim() || undefined)] });
  await log(repo, { restaurantId: d.restaurantId, supplierId: d.supplierId, entity: "marketDisputes", entityId: d.id, action: "dispute.ruling", side: "platform", actor: by, data: { ruling } });
}
export async function saveMarketSettings(repo: Repo, cur: { id: string } | null, patch: Record<string, unknown>, by: string) {
  const row = cur ? await repo.update("marketSettings", cur.id, patch) : await repo.insert("marketSettings", { collectionBp: 150, feeVatBp: 1400, featuredWeekly: 0, defaultRfqHours: 24, commissionOverrides: {}, values: {}, ...patch });
  await log(repo, { restaurantId: null, supplierId: null, entity: "marketSettings", entityId: row.id, action: "platform.settings", side: "platform", actor: by, data: { keys: Object.keys(patch) } });
}
