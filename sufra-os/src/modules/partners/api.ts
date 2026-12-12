/**
 * Partners & Trust — the STABLE API for other teams (Market, Logistics, Delivery). Import only from this file.
 *
 *   getStanding({ kind: "supplier", refId: marketSupplierId })  → PartnerStandingV1
 *   canTransact(ref)                                             → { ok, reason }
 *   toLogisticsStanding(standing)                                → Logistics' PartnerStanding (logisticsTypes.ts §partners)
 *   creditLimitFor(restaurantId)                                 → { limit, available, termsDays, level, frozen }
 *   holdEscrow / confirmReceipt / escrowFor                      → Market's MarketOrder.escrow
 *   recordLatePenalty(...)                                       → Logistics penalties into the trust ledger
 *   onStandingChange(cb)                                         → subscribe to status/tier changes
 *
 * Unknown partners (not onboarded through Partners yet) are reported as status "active", tier null, canTransact true,
 * so existing demo data in other modules keeps working; set `strict: true` to treat them as not allowed.
 * Shape is versioned (`version: 1`); fields are only ever added.
 */
import type { PartnerStanding as LogisticsPartnerStanding, TermsData } from "@/data/logisticsTypes";
import type { Escrow, Partner, PartnerKind, PartnerRef, PartnerStandingV1, PartnersState, RestaurantLevel, TrustReceipt, TrustTxn } from "@/data/partnerTypes";
import type { Units } from "@/lib/money";
import { uuid } from "@/lib/id";
import { getState, now, subscribe, commit } from "./store";
import { STATUS_LABEL, TIER_LABEL, isRestaurantLevel } from "./policy";
import { creditLimit } from "./credit";
import { summarize } from "./ratings";
import { logisticsLatePenalty, post, sameRef } from "./disputes";
import { confirmReceipt as confirmReceiptSvc, markDelivered, recordTransaction } from "./service";
import { ESCROW_LABEL, remaining } from "./escrow";

export type { PartnerKind, PartnerRef, PartnerStandingV1 } from "@/data/partnerTypes";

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

export function escrowFor(orderId: string, kind: TrustTxn["kind"] = "market_order"): EscrowView | null {
  const s = getState();
  const t = s.txns.find((x) => x.kind === kind && x.refId === orderId);
  const e = t?.escrowId ? s.escrows.find((y) => y.id === t.escrowId) : null;
  return e ? view(e) : null;
}

/** Market's GRN / Logistics' proof of delivery → receipt confirmed → escrow release by the seller's tier */
export function confirmReceipt(orderId: string, r: { method: TrustReceipt["method"]; by: string; shortAmount?: Units; geo?: TrustReceipt["geo"]; photo?: string | null }, kind: TrustTxn["kind"] = "market_order"): EscrowView | null {
  const t = getState().txns.find((x) => x.kind === kind && x.refId === orderId);
  if (!t) return null;
  if (t.status === "placed" || t.status === "in_transit") markDelivered(t.id, r.by);
  confirmReceiptSvc(t.id, { method: r.method, by: r.by, shortAmount: r.shortAmount ?? 0, geo: r.geo ?? null, photo: r.photo ?? null });
  return escrowFor(orderId, kind);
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
