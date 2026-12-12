/**
 * Logistics ↔ Partners & Trust, through Partners' stable API only (src/modules/partners/api.ts — never its internals).
 *
 *   standing        a carrier / rider onboarded with Partners: its status + tier decide whether it can be quoted,
 *                   booked or offered work, and the tier its dispatch priority (TIER_BONUS in lib/partners)
 *   driverStanding  a suspended / banned rider cannot be assigned
 *   latePenalty     the late ladder of the terms (with caps) → Partners' penalty ledger
 *   podConfirmed    proof of delivery → confirmReceipt → escrow release by the seller's tier
 *
 * Carriers Partners does not know yet (partnerId null) fall back to the lgx carrier row, so the demo keeps working.
 * Installed once, as a side effect, by the logistics pages and the customer-delivery adapter.
 */
import type { CarrierKind } from "@/data/logisticsTypes";
import { confirmReceipt, getStanding, recordLatePenalty, toLogisticsStanding, type PartnerKind } from "@/modules/partners/api";
import { registerPartnerHooks, partnerHooks } from "./lib/partners";

export const partnerKindOf = (k: CarrierKind | undefined): PartnerKind | null =>
  k === "supplier_fleet" ? null : k === "customer_delivery" ? "delivery_company" : k === "independent" ? "driver" : "shipping_company";

let installed = false;
export function installPartnersBridge() {
  if (installed || partnerHooks()) return;
  installed = true;
  registerPartnerHooks({
    standing: (carrierId, kind) => {
      const pk = partnerKindOf(kind);
      if (!pk) return null;
      const st = getStanding({ kind: pk, refId: carrierId });
      return st.partnerId ? toLogisticsStanding(st) : null;
    },
    driverStanding: (driverId) => {
      const st = getStanding({ kind: "driver", refId: driverId });
      return st.partnerId ? toLogisticsStanding(st) : null;
    },
    latePenalty: (x) => {
      const pk = partnerKindOf(x.carrierKind);
      if (pk) recordLatePenalty({ shipmentId: x.shipmentId, carrierId: x.carrierId, carrierKind: pk, minutesLate: x.minutesLate, freight: x.freight, terms: x.terms });
    },
    podConfirmed: (x) => {
      const kind = x.sourceType === "market_order" ? "market_order" : x.sourceType === "customer_order" ? "delivery" : "shipment";
      const ref = x.sourceType === "market_order" && x.sourceId ? x.sourceId : x.shipmentId;
      confirmReceipt(ref, { method: x.method, by: x.by, shortAmount: x.shortAmount, geo: x.geo, photo: x.photo }, kind);
    },
  });
}

installPartnersBridge();
