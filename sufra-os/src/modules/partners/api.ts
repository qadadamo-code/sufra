/**
 * Partners & Trust — the STABLE API for other teams (Market, Logistics, Delivery). Import only from this file.
 *
 *   getStanding({ kind: "supplier", refId: marketSupplierId })  → PartnerStandingV1
 *   canTransact(ref)                                             → { ok, reason }
 *   toLogisticsStanding(standing)                                → Logistics' PartnerStanding (logisticsTypes.ts §partners)
 *   creditLimitFor(restaurantId)                                 → { limit, available, termsDays, level, frozen }
 *   holdEscrow / confirmReceipt / escrowFor                      → Market's MarketOrder.escrow (order id, as before)
 *   holdEscrowFor / releaseEscrow / escrowFor({ sourceType, sourceId }) → escrow by any source: Market order, Logistics
 *                                                                  shipment or delivery (escrowFor/confirmReceipt take it too)
 *   openDisputeFor(src, { openedBy, against, reason, claimed, description, by }) → a dispute on that source's transaction
 *   requestSuspension(partner, reason, evidence) / reinstate(partner, reason) → through the warning / appeal policy, audited
 *   probationCaps(kind) / checkProbationCaps(ref, { orderValue, openOrders }) → caps while on probation (also standing.limits)
 *   confirmReceipt(src, { method: "grn", grnRef, by })            → Market's Goods Received Note as the receipt proof
 *   recordLatePenalty(...)                                       → Logistics penalties into the trust ledger
 *   onStandingChange(cb)                                         → subscribe to status/tier changes
 *
 * Unknown partners (not onboarded through Partners yet) are reported as status "active", tier null, canTransact true,
 * so existing demo data in other modules keeps working; set `strict: true` to treat them as not allowed.
 * Shape is versioned (`version: 1`); fields are only ever added.
 */
import type { PartnerStanding as LogisticsPartnerStanding, TermsData } from "@/data/logisticsTypes";
import type { Escrow, Partner, PartnerKind, PartnerRef, PartnerStandingV1, PartnersState, ProbationCaps, RestaurantLevel, DisputeReason, TrustDispute, SuspensionEvidence, TrustReceipt, TrustTxn } from "@/data/partnerTypes";
import type { Localized } from "@/data/types";
import { decideAppeal as decideAppealRule, issueWarning, liftSuspension } from "./tiers";
import type { Units } from "@/lib/money";
import { uuid } from "@/lib/id";
import { getState, now, subscribe, commit } from "./store";
import { STATUS_LABEL, TIER_LABEL, isRestaurantLevel } from "./policy";
import { creditLimit } from "./credit";
import { summarize } from "./ratings";
import { isOpen, logisticsLatePenalty, post, sameRef } from "./disputes";
import { confirmReceipt as confirmReceiptSvc, markDelivered, openDispute as openDisputeSvc, recordTransaction } from "./service";
import { ESCROW_LABEL, remaining } from "./escrow";

export type { PartnerKind, PartnerRef, PartnerStandingV1, ProbationCaps } from "@/data/partnerTypes";

const findPartner = (s: PartnersState, ref: PartnerRef): Partner | null => s.partners.find((p) => sameRef(p.ref, ref)) ?? null;

export function standingOf(p: Partner, s: PartnersState = getState()): PartnerStandingV1 {
  const at = now();
  const sum = summarize(s.ratings, p.ref, s.policy);
  const susp = p.suspensions[0];
  const credit = p.kind === "restaurant" && p.credit && isRestaurantLevel(p.tier) ? creditLimit(p.tier, p.credit, p.kpis.paymentPunctualityPct, s.policy).limit : null;
  const blocked = p.status !== "active";
  return {
    version: 1,
    partnerId: p.id,
    ref: p.ref,
    status: p.status,
    tier: p.tier,
    suspended: p.status === "suspended" || p.status === "banned",
    canTransact: !blocked,
    reason: blocked ? (p.status === "suspended" && susp ? susp.reason : STATUS_LABEL[p.status]) : null,
    suspendedUntil: p.status === "suspended" ? susp?.until ?? null : null,
    warnings: p.warnings.filter((w) => w.expiresAt > at).length,
    rating: sum.average ?? (sum.count === 0 && p.kpis.ratingCount >= s.policy.trust.minRatingsToShow ? p.kpis.rating : null),
    ratingCount: Math.max(sum.count, p.kpis.ratingCount),
    creditLimit: credit,
    since: p.activeSince,
    limits: p.tier === "probation" ? { ...s.policy.kinds[p.kind].tiers.probationCaps } : null,
  };
}

export function getStanding(ref: PartnerRef, opts: { strict?: boolean } = {}): PartnerStandingV1 {
  const s = getState();
  const p = findPartner(s, ref);
  if (p) return standingOf(p, s);
  // an application in progress for this ref (none link before approval) or an unknown partner
  return {
    version: 1,
    partnerId: null,
    ref,
    status: opts.strict ? "draft" : "active",
    tier: null,
    suspended: false,
    canTransact: !opts.strict,
    reason: opts.strict ? { ar: "مش مسجّل في الشركاء", en: "Not onboarded" } : null,
    suspendedUntil: null,
    warnings: 0,
    rating: null,
    ratingCount: 0,
    creditLimit: null,
    since: null,
    limits: null,
  };
}

export function standingByPartnerId(id: string): PartnerStandingV1 | null {
  const s = getState();
  const p = s.partners.find((x) => x.id === id);
  return p ? standingOf(p, s) : null;
}

export function canTransact(ref: PartnerRef, opts: { strict?: boolean } = {}): { ok: boolean; reason: PartnerStandingV1["reason"] } {
  const st = getStanding(ref, opts);
  return { ok: st.canTransact, reason: st.reason };
}

/* ───────── probation caps (Market: order value / open orders; Logistics: shipment value / open jobs) ───────── */

/** the policy's probation caps for a kind (what a partner on probation may take on); null fields = no cap */
export function probationCaps(kind: PartnerKind): ProbationCaps {
  return { ...getState().policy.kinds[kind].tiers.probationCaps };
}

export type CapReason = "max_order_value" | "max_open_orders";
/**
 * May this partner take one more order of `orderValue` while it has `openOrders` open? Only partners on probation are
 * capped; `openOrders` counts the ones already open (not including the new one). Unknown partners follow getStanding.
 */
export function checkProbationCaps(ref: PartnerRef, x: { orderValue: Units; openOrders: number }, opts: { strict?: boolean } = {}): { ok: boolean; reason: CapReason | null; limits: ProbationCaps | null } {
  const limits = getStanding(ref, opts).limits ?? null;
  if (!limits) return { ok: true, reason: null, limits: null };
  if (limits.maxOrderValue !== null && x.orderValue > limits.maxOrderValue) return { ok: false, reason: "max_order_value", limits };
  if (limits.maxOpenOrders !== null && x.openOrders >= limits.maxOpenOrders) return { ok: false, reason: "max_open_orders", limits };
  return { ok: true, reason: null, limits };
}

/** Logistics' own shape (src/data/logisticsTypes.ts → PartnerStanding) */
export function toLogisticsStanding(st: PartnerStandingV1): LogisticsPartnerStanding {
  const status: LogisticsPartnerStanding["status"] =
    st.status === "draft" || st.status === "submitted" ? "applied"
    : st.status === "under_review" || st.status === "info_requested" ? "under_review"
    : st.status === "rejected" || st.status === "withdrawn" ? "rejected"
    : st.status === "suspended" || st.status === "banned" ? "suspended"
    : st.tier === "probation" ? "probation"
    : "active";
  return { status, tier: st.tier, suspended: st.suspended, reason: st.reason?.ar ?? null };
}

/** labels for badges in other modules */
export const tierLabel = (t: PartnerStandingV1["tier"]) => (t ? TIER_LABEL[t] : null);
export const statusLabel = (s: PartnerStandingV1["status"]) => STATUS_LABEL[s];

/* ───────── restaurant credit ───────── */

export function creditLimitFor(restaurantId: string): { limit: Units; available: Units; termsDays: number; level: RestaurantLevel | null; frozen: boolean } {
  const s = getState();
  const p = findPartner(s, { kind: "restaurant", refId: restaurantId });
  if (!p || !p.credit || !isRestaurantLevel(p.tier)) return { limit: 0, available: 0, termsDays: 0, level: null, frozen: false };
  if (p.status !== "active") return { limit: 0, available: 0, termsDays: 0, level: p.tier, frozen: true };
  const c = creditLimit(p.tier, p.credit, p.kpis.paymentPunctualityPct, s.policy);
  return { limit: c.limit, available: c.available, termsDays: c.termsDays, level: p.tier, frozen: c.frozen };
}

/* ───────── escrow for Market orders ───────── */

export interface EscrowView {
  escrowId: string;
  state: Escrow["state"];
  label: { ar: string; en: string };
  held: Units;
  released: Units;
  refunded: Units;
  frozen: Units;
  remaining: Units;
  releaseAt: string | null;
}

const view = (e: Escrow): EscrowView => ({ escrowId: e.id, state: e.state, label: ESCROW_LABEL[e.state], held: e.held, released: e.released, refunded: e.refunded, frozen: e.frozen, remaining: remaining(e), releaseAt: e.releaseAt });

/** Market: an order is placed and paid → Sufra holds the money (idempotent per order id) */
export function holdEscrow(x: { orderId: string; restaurantId: string; supplierId: string; amount: Units; carrier?: PartnerRef | null; funded?: boolean }): { txn: TrustTxn; escrow: EscrowView | null } {
  const txn = recordTransaction({ kind: "market_order", refId: x.orderId, buyer: { kind: "restaurant", refId: x.restaurantId }, seller: { kind: "supplier", refId: x.supplierId }, carrier: x.carrier ?? null, amount: x.amount, funded: x.funded });
  const e = txn.escrowId ? getState().escrows.find((y) => y.id === txn.escrowId) : null;
  return { txn, escrow: e ? view(e) : null };
}

/** any module's record a trust transaction (and its escrow) hangs on */
export interface SourceRef {
  sourceType: TrustTxn["kind"];
  sourceId: string;
}
const srcOf = (x: string | SourceRef, kind: TrustTxn["kind"]): SourceRef => (typeof x === "string" ? { sourceType: kind, sourceId: x } : x);
const txnOf = (src: SourceRef) => getState().txns.find((t) => t.kind === src.sourceType && t.refId === src.sourceId) ?? null;

/** escrow of a source: `escrowFor(orderId)` (Market, as before) or `escrowFor({ sourceType: "shipment", sourceId })` */
export function escrowFor(orderId: string | SourceRef, kind: TrustTxn["kind"] = "market_order"): EscrowView | null {
  const t = txnOf(srcOf(orderId, kind));
  const e = t?.escrowId ? getState().escrows.find((y) => y.id === t.escrowId) : null;
  return e ? view(e) : null;
}

/** the trust transaction of a source (status, receipt, escrow id), or null */
export function txnFor(src: SourceRef): TrustTxn | null {
  return txnOf(src);
}

/**
 * Hold money in escrow for any source (idempotent per source): a Market order (restaurant → supplier), a Logistics
 * shipment (shipper → carrier) or a delivery. Escrow is opened when the policy says so for that seller.
 */
export function holdEscrowFor(src: SourceRef, x: { buyer: PartnerRef; seller: PartnerRef; amount: Units; carrier?: PartnerRef | null; funded?: boolean }): { txn: TrustTxn; escrow: EscrowView | null } {
  const txn = recordTransaction({ kind: src.sourceType, refId: src.sourceId, buyer: x.buyer, seller: x.seller, carrier: x.carrier ?? null, amount: x.amount, funded: x.funded });
  const e = txn.escrowId ? getState().escrows.find((y) => y.id === txn.escrowId) : null;
  return { txn, escrow: e ? view(e) : null };
}

/**
 * Release for any source = proof of delivery / receipt confirmed: the money goes to the seller after the delay of its
 * tier (now for gold), a short receipt freezes the short part for a dispute. Same as confirmReceipt(src, …).
 */
export function releaseEscrow(src: SourceRef, r: ReceiptInput): EscrowView | null {
  return confirmReceipt(src, r);
}

/** how the receipt was proven; method "grn" (Market's Goods Received Note) needs `grnRef`, the GRN number */
export interface ReceiptInput {
  method: TrustReceipt["method"];
  by: string;
  shortAmount?: Units;
  geo?: TrustReceipt["geo"];
  photo?: string | null;
  grnRef?: string | null;
}

/** Market's GRN / Logistics' proof of delivery → receipt confirmed → escrow release by the seller's tier */
export function confirmReceipt(orderId: string | SourceRef, r: ReceiptInput, kind: TrustTxn["kind"] = "market_order"): EscrowView | null {
  const grnRef = typeof r.grnRef === "string" ? r.grnRef.trim().slice(0, 64) : "";
  if (r.method === "grn" && !grnRef) throw new Error("a GRN receipt needs the GRN number (grnRef)");
  const src = srcOf(orderId, kind);
  const t = txnOf(src);
  if (!t) return null;
  if (t.status === "placed" || t.status === "in_transit") markDelivered(t.id, r.by);
  if (getState().txns.find((x) => x.id === t.id)?.receipt) return escrowFor(src); // already confirmed (idempotent)
  confirmReceiptSvc(t.id, { method: r.method, by: r.by, shortAmount: r.shortAmount ?? 0, geo: r.geo ?? null, photo: r.photo ?? null, ...(grnRef ? { grnRef } : {}) });
  return escrowFor(src);
}

/**
 * A dispute from another module (Market's GRN dispute, a Logistics claim) on the trust transaction of `src`; freezes
 * the claimed part of the escrow when the buyer opens it. null when there is no trust transaction or nothing was
 * delivered yet. Idempotent: when the transaction already has an open dispute (e.g. a short GRN opened one) that one is
 * returned. Partners' rules (window, amount, description) throw like the service does.
 */
export function openDisputeFor(src: SourceRef, x: { openedBy: PartnerRef; against: PartnerRef; reason: DisputeReason; claimed: Units; description: string; by: string }): TrustDispute | null {
  const t = txnOf(src);
  if (!t || !["delivered", "received", "disputed"].includes(t.status)) return null;
  const open = getState().disputes.find((d) => d.txnId === t.id && isOpen(d));
  if (open) return open;
  return openDisputeSvc({ txnId: t.id, openedBy: x.openedBy, against: x.against, reason: x.reason, claimed: x.claimed, description: x.description }, x.by);
}

/* ───────── suspension requests from other modules (Logistics, Market) ───────── */

export type SuspensionOutcome = "warned" | "suspended" | "already_suspended" | "banned" | "not_found";
export type ReinstateOutcome = "reinstated" | "already_active" | "banned" | "not_found";
type Target = string | PartnerRef;
const targetOf = (s: PartnersState, t: Target): Partner | null => (typeof t === "string" ? s.partners.find((p) => p.id === t) ?? null : findPartner(s, t));
const asLocalized = (r: Localized | string): Localized => (typeof r === "string" ? { ar: r, en: r } : r);

/**
 * Ask the platform to suspend a partner (by partner id or by your ref). It goes through the warning policy: the
 * request becomes a warning carrying your evidence; the partner is suspended when the warnings exceed the limit of its
 * kind, or at once when `severe` (safety, fraud) and evidence is attached. Audited with the source and the evidence;
 * the partner sees the warning in the portal and can appeal it.
 */
export function requestSuspension(target: Target, reason: Localized | string, evidence: SuspensionEvidence[] = [], o: { source?: string; by?: string; severe?: boolean } = {}): { outcome: SuspensionOutcome; standing: PartnerStandingV1 | null } {
  const s = getState();
  const p = targetOf(s, target);
  if (!p) return { outcome: "not_found", standing: null };
  if (p.status === "banned") return { outcome: "banned", standing: standingOf(p, s) };
  if (p.status === "suspended") return { outcome: "already_suspended", standing: standingOf(p, s) };
  const why = asLocalized(reason);
  const ev = evidence.slice(0, 20).map((e) => ({ kind: e.kind, note: String(e.note ?? "").slice(0, 500), path: e.path ?? null, refType: e.refType ?? null, refId: e.refId ?? null }));
  const severe = !!o.severe && ev.length > 0;
  const source = o.source ?? "module";
  const by = o.by ?? source;
  const r = issueWarning(p, why, s.policy, now(), { id: uuid(), severe, by, source, evidence: ev });
  commit((st) => ({ ...st, partners: st.partners.map((x) => (x.id === p.id ? r.partner : x)) }), [
    { actor: by, action: "suspension.requested", entity: "partner", entityId: p.id, after: { source, reason: why.ar, severe, evidence: ev } },
    { actor: by, action: "warning.issued", entity: "partner", entityId: p.id, after: { reason: why.ar, severe, source } },
    ...(r.suspended ? [{ actor: by, action: "status.suspended", entity: "partner", entityId: p.id, before: { status: p.status }, after: { status: "suspended", source } }] : []),
  ]);
  const after = getState().partners.find((x) => x.id === p.id)!;
  return { outcome: r.suspended ? "suspended" : "warned", standing: standingOf(after) };
}

/**
 * Lift a suspension (the reason is kept in the audit). An open appeal against that suspension is accepted with the
 * reason; a ban is never lifted here (the platform decides that on appeal).
 */
export function reinstate(target: Target, reason: Localized | string, o: { by?: string; source?: string } = {}): { outcome: ReinstateOutcome; standing: PartnerStandingV1 | null } {
  const s = getState();
  const p = targetOf(s, target);
  if (!p) return { outcome: "not_found", standing: null };
  if (p.status === "banned") return { outcome: "banned", standing: standingOf(p, s) };
  if (p.status !== "suspended") return { outcome: "already_active", standing: standingOf(p, s) };
  const why = asLocalized(reason);
  const by = o.by ?? o.source ?? "module";
  const appeal = p.appeals.find((a) => a.status === "open" && a.target === "suspension");
  let next = appeal ? decideAppealRule(p, appeal.id, true, by, why.ar, now()) : p;
  if (next.status === "suspended") next = liftSuspension(next, by, now());
  commit((st) => ({ ...st, partners: st.partners.map((x) => (x.id === p.id ? next : x)) }), [
    { actor: by, action: "status.reinstated", entity: "partner", entityId: p.id, before: { status: p.status }, after: { status: next.status, reason: why.ar, source: o.source ?? null, appealId: appeal?.id ?? null } },
  ]);
  return { outcome: "reinstated", standing: standingOf(next) };
}

/* ───────── Logistics penalties ───────── */

export function recordLatePenalty(x: { shipmentId: string; carrierId: string; carrierKind?: PartnerKind; minutesLate: number; freight: Units; terms: TermsData }): boolean {
  const entry = logisticsLatePenalty({ id: uuid(), shipmentId: x.shipmentId, carrier: { kind: x.carrierKind ?? "shipping_company", refId: x.carrierId }, minutesLate: x.minutesLate, freight: x.freight, terms: x.terms, now: now() });
  if (!entry) return false;
  const before = getState().ledger;
  const next = post(before, entry);
  if (next === before) return false;
  commit((s) => ({ ...s, ledger: next }), [{ actor: "logistics", action: "ledger.posted", entity: "ledger", entityId: entry.id, after: { ref: entry.ref, amount: entry.amount } }]);
  return true;
}

/* ───────── change feed ───────── */

/** called with the refs whose status or tier changed */
export function onStandingChange(cb: (changed: PartnerRef[]) => void): () => void {
  return subscribe((next, prev) => {
    if (next.partners === prev.partners) return;
    const old = new Map(prev.partners.map((p) => [p.id, p]));
    const changed = next.partners.filter((p) => {
      const o = old.get(p.id);
      return !o || o.status !== p.status || o.tier !== p.tier;
    });
    if (changed.length) cb(changed.map((p) => p.ref));
  });
}

/**
 * Connect Partners & Trust to the shared data layer once, before reading standings (Market, Logistics):
 *   `await connectPartners(useRepo())` — local demo: IndexedDB; cloud: partner_docs under RLS (the caller sees its own
 *   rows and the platform's verdict through `partner_standing`). Idempotent.
 */
export { connectPartners } from "./connect";
