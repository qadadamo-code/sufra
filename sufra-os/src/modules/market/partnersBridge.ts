/**
 * Wires السوق to the Partners & Trust team's stable API (src/modules/partners/api.ts) through the market's partner
 * hooks (./hooks.ts). Imported for its side effect by the market and supplier screens (lazy chunks), so tests and the
 * shell keep the open defaults. Partners internals are never touched — only api.ts.
 */
import { confirmReceipt, creditLimitFor, getStanding, holdEscrow, onStandingChange, tierLabel } from "@/modules/partners/api";
import { registerMarketPartnerHooks } from "./hooks";
import type { SupplierTrust } from "./lib/trust";

export function supplierTrust(supplierId: string): SupplierTrust {
  const st = getStanding({ kind: "supplier", refId: supplierId });
  return { canTransact: st.canTransact && !st.suspended, tier: st.tier, tierLabel: tierLabel(st.tier), reason: st.reason, partnerId: st.partnerId };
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
    escrowHold: async (order) => holdEscrow({ orderId: order.id, restaurantId: order.restaurantId, supplierId: order.supplierId, amount: order.totals.total, funded: true }).escrow?.held ?? 0,
    // GRN confirmed → release by the supplier's tier; the short / rejected amount stays held for the dispute
    escrowRelease: async (order, shortAmount = 0) => {
      confirmReceipt(order.id, { method: "signature", by: order.grn?.by ?? "restaurant", shortAmount });
    },
  });
}
installPartnersBridge();

/** status / tier changes from Partners (re-render the market) */
let tick = 0;
export const trustTick = () => tick;
export const subscribeTrust = (cb: () => void) => onStandingChange(() => { tick++; cb(); });
