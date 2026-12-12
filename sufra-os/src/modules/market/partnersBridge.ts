/**
 * Wires السوق to the Partners & Trust team's stable API (src/modules/partners/api.ts) through the market's partner
 * hooks (./hooks.ts). Imported for its side effect by the market and supplier screens (lazy chunks), so tests and the
 * shell keep the open defaults. Partners internals are never touched — only api.ts.
 */
import * as partnersApi from "@/modules/partners/api";
import { creditLimitFor, getStanding, holdEscrowFor, onStandingChange, releaseEscrow, tierLabel, txnFor, type PartnerRef, type SourceRef } from "@/modules/partners/api";
// TEMPORARY: api.ts has no dispute opener yet (requested from Partners: `openDisputeFor(src, …)`); until it lands the
// bridge calls the Partners service directly. It is picked up automatically once api.ts exports `openDisputeFor`.
import { openDispute as openDisputeSvc } from "@/modules/partners/service";
import type { DisputeKind, MarketDispute, MarketOrder } from "@/data/marketTypes";
import type { DisputeReason } from "@/data/partnerTypes";
import type { Units } from "@/lib/money";
import { registerMarketPartnerHooks } from "./hooks";
import type { SupplierTrust } from "./lib/trust";

/** every market order is keyed in Partners as { sourceType: "market_order", sourceId: order.id } */
export const marketSource = (orderId: string): SourceRef => ({ sourceType: "market_order", sourceId: orderId });
const buyerOf = (o: Pick<MarketOrder, "restaurantId">): PartnerRef => ({ kind: "restaurant", refId: o.restaurantId });
const sellerOf = (o: Pick<MarketOrder, "supplierId">): PartnerRef => ({ kind: "supplier", refId: o.supplierId });
export const DISPUTE_REASON: Record<DisputeKind, DisputeReason> = { missing: "missing", wrong_qty: "short_qty", quality: "quality", damaged: "damaged", price: "price" };

type OpenDisputeFor = (src: SourceRef, x: { openedBy: PartnerRef; against: PartnerRef; reason: DisputeReason; claimed: Units; description: string; by: string }) => unknown;

/** a market dispute → a Partners dispute on the order's trust transaction (freezes the claimed part of the escrow) */
export function openPartnersDispute(d: MarketDispute, order: MarketOrder): boolean {
  const src = marketSource(order.id);
  const x = { openedBy: buyerOf(order), against: sellerOf(order), reason: DISPUTE_REASON[d.kind] ?? "other", claimed: d.lines.reduce((a, l) => a + l.amount, 0), description: `نزاع السوق (${d.kind})${d.note.trim() ? `: ${d.note.trim()}` : ""}`, by: d.events[0]?.by ?? "restaurant" };
  try {
    const viaApi = (partnersApi as unknown as { openDisputeFor?: OpenDisputeFor }).openDisputeFor;
    if (typeof viaApi === "function") {
      viaApi(src, x);
      return true;
    }
    const t = txnFor(src);
    // no trust transaction (not paid through Sufra), or not received yet: nothing to dispute in Partners
    if (!t || !["delivered", "received", "disputed"].includes(t.status)) return false;
    // a short GRN already opened one in Partners (escrow release with shortAmount): the market dispute rides on it
    if (t.status === "disputed") return true;
    openDisputeSvc({ txnId: t.id, openedBy: x.openedBy, against: x.against, reason: x.reason, claimed: x.claimed, description: x.description }, x.by);
    return true;
  } catch (e) {
    // Partners' own rules (dispute window, duplicate) refuse it: the market dispute still stands on its own
    console.warn("[market] Partners dispute not opened:", e instanceof Error ? e.message : e);
    return false;
  }
}

export function supplierTrust(supplierId: string): SupplierTrust {
  const st = getStanding({ kind: "supplier", refId: supplierId });
  return { canTransact: st.canTransact && !st.suspended, tier: st.tier, tierLabel: tierLabel(st.tier), reason: st.reason, partnerId: st.partnerId, limits: st.limits ?? null };
}

let installed = false;
export function installPartnersBridge() {
  if (installed) return;
  installed = true;
  registerMarketPartnerHooks({
    standing: supplierTrust,
    restaurantCredit: (restaurantId) => {
      const c = creditLimitFor(restaurantId);
      return { limit: c.limit, available: c.available, termsDays: c.termsDays, frozen: c.frozen, managed: c.level !== null };
    },
    // the restaurant paid online at checkout → Sufra holds it until the GRN
    escrowHold: async (order) => holdEscrowFor(marketSource(order.id), { buyer: buyerOf(order), seller: sellerOf(order), amount: order.totals.total, funded: true }).escrow?.held ?? 0,
    // GRN confirmed → release by the supplier's tier; the short / rejected amount stays held for the dispute
    escrowRelease: async (order, shortAmount = 0) => {
      const grnRef = order.grn?.no ?? null;
      releaseEscrow(marketSource(order.id), grnRef ? { method: "grn", grnRef, by: order.grn?.by ?? "restaurant", shortAmount } : { method: "signature", by: "restaurant", shortAmount });
    },
    onDispute: async (dispute, order) => void openPartnersDispute(dispute, order),
  });
}
installPartnersBridge();

/** status / tier changes from Partners (re-render the market) */
let tick = 0;
export const trustTick = () => tick;
export const subscribeTrust = (cb: () => void) => onStandingChange(() => { tick++; cb(); });
