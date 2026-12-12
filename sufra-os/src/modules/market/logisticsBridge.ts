/**
 * Sufra logistics carries a market order: when the supplier dispatches with delivery mode "sufra" (a Sufra carrier),
 * the market hands the job to the Logistics team through its stable entry point
 * `createShipmentFromSource(db, { sourceType: "market_order", sourceId: order.id, … })` (src/modules/logistics/ops.ts),
 * idempotent per order. The shipment id becomes the order's `deliveryRef`; Logistics reports progress back with
 * `setMarketOrderDeliveryStatus`. Installed by the supplier workspace (it holds the repo).
 */
import { makeDb } from "@/data/hooks";
import type { Repo } from "@/data/repo";
import { createShipmentFromSource, type ShipmentSourceInput } from "@/modules/logistics/ops";
import { registerMarketDeliveryProvider, type MarketDeliveryRequest } from "./hooks";

const egpOf = (u: number) => Math.round(u / 1000) / 100;

/** a market order's delivery request → Logistics' shipment input (carrier mode, paid by the supplier) */
export function shipmentInput(req: MarketDeliveryRequest): ShipmentSourceInput {
  const to = Date.parse(req.window.to) > Date.parse(req.window.from) ? req.window.to : new Date(Date.parse(req.window.from) + 2 * 3_600_000).toISOString();
  return {
    sourceType: "market_order",
    sourceId: req.orderId,
    supplier: { id: req.supplierId, name: req.supplierName },
    restaurant: { id: req.restaurantId, name: req.restaurantName },
    branchId: req.drop.branchId,
    pickup: { lat: req.pickup.point.lat, lng: req.pickup.point.lng, address: req.pickup.address, name: req.pickup.name, phone: req.pickup.phone },
    dropoff: { lat: req.drop.point.lat, lng: req.drop.point.lng, address: req.drop.name, name: req.drop.name, phone: "", branchId: req.drop.branchId },
    window: { from: req.window.from, to },
    items: req.items.map((i) => ({ name: i.name, qty: i.qty, unit: i.unit, weightKg: i.weightKg, chilled: i.chilled })),
    valueEgp: egpOf(req.value),
    cod: req.collect > 0 ? egpOf(req.collect) : undefined,
    mode: "carrier",
    payer: "supplier",
    notes: `طلب السوق ${req.orderNumber}`,
  };
}

export function installLogisticsBridge(repo: Repo) {
  registerMarketDeliveryProvider({
    request: async (req) => {
      if (req.deliveryMode !== "sufra") return null;
      const db = makeDb(repo, req.restaurantId, req.drop.branchId || null, null);
      const doc = await createShipmentFromSource(db, shipmentInput(req));
      return doc.id;
    },
  });
}
