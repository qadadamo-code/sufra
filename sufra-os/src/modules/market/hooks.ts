/**
 * Clean seams for the teams around the market.
 *
 *  Logistics (src/modules/logistics, owns carriers & drivers):
 *    - every market order carries `deliveryMode` ("supplier" own fleet · "sufra" Sufra logistics · "pickup") and
 *      `deliveryRef` (the logistics job id, set by logistics);
 *    - `marketOrderDeliveryRequest(order)` turns an order into a pickup → drop job (no restaurant tables needed);
 *    - `registerMarketDeliveryProvider(p)` lets logistics take the job when the supplier dispatches with "sufra";
 *      without a provider the order just waits in "preparing" with a "needs logistics" badge;
 *    - logistics reports progress with `setMarketOrderDeliveryStatus(repo, orderId, "dispatched" | "delivered", ref)`;
 *    - ./logisticsBridge.ts is that provider: Logistics' `createShipmentFromSource(db, { sourceType: "market_order" })`.
 *
 *  Partners (src/modules/partners, owns onboarding/KYC/tiers/disputes/escrow):
 *    - `registerMarketPartnerHooks({...})`: KYC status of a supplier, dispute escalation, escrow hold / release.
 *      Defaults keep the market fully working without the partners module.
 */
import { OPEN_TRUST, type RestaurantCredit, type SupplierTrust } from "./lib/trust";
import type { Repo } from "@/data/repo";
import type { MarketDispute, MarketOrder, MarketSupplier } from "@/data/marketTypes";
import type { Units } from "@/lib/money";
import { areaById } from "./lib/geo";
import { nextStatus } from "./lib/orders";

/* ───────────── logistics ───────────── */

export interface MarketDeliveryRequest {
  source: "market";
  orderId: string;
  orderNumber: string;
  restaurantId: string;
  supplierId: string;
  pickup: { name: string; point: { lat: number; lng: number }; area: string; phone: string; address: string };
  drop: { name: string; branchId: string; point: { lat: number; lng: number } };
  window: MarketOrder["window"];
  /** weight hint in kg (sum of base grams / ml of the lines) and the number of packs */
  weightKg: number;
  packs: number;
  /** needs a refrigerated vehicle (poultry, meat, dairy, chilled produce) */
  cold: boolean;
  /** cash to collect on delivery (COD), Units */
  collect: Units;
  deliveryMode: MarketOrder["deliveryMode"];
  /** goods value (order total), Units */
  value: Units;
  /** the lines as goods to move (confirmed quantities) */
  items: { name: string; qty: number; unit: string; weightKg: number; chilled: boolean }[];
  restaurantName: string;
  supplierName: string;
}

const COLD_KEYS = /chicken|beef|lamb|duck|liver|ossobuco|sausage|steak|milk|butter|cream|yogurt|cheese|roumi|mozzarella|cheddar|labneh|eggs/;

/** the job logistics needs to move a market order from the supplier's depot to the branch */
export function marketOrderDeliveryRequest(order: MarketOrder, supplier: Pick<MarketSupplier, "id" | "name" | "depot" | "area" | "phone" | "address">): MarketDeliveryRequest {
  const qty = (l: MarketOrder["lines"][number]) => l.confirmedQty ?? l.qty;
  return {
    source: "market",
    orderId: order.id,
    orderNumber: order.number,
    restaurantId: order.restaurantId,
    supplierId: supplier.id,
    pickup: { name: supplier.name.ar, point: supplier.depot, area: supplier.area, phone: supplier.phone, address: supplier.address.ar || areaById(supplier.area)?.name.ar || "" },
    drop: { name: `${order.restaurantName} – ${order.branchName}`, branchId: order.branchId, point: order.point },
    window: order.window,
    weightKg: Math.round(order.lines.reduce((a, l) => a + (l.baseUnit === "pc" ? 0 : (qty(l) * l.base) / 1000), 0) * 10) / 10,
    packs: order.lines.reduce((a, l) => a + qty(l), 0),
    cold: order.lines.some((l) => COLD_KEYS.test(l.key ?? "")),
    collect: order.payment.terms === "cod" ? order.totals.total - order.payment.paid : 0,
    deliveryMode: order.deliveryMode,
    value: order.totals.total,
    items: order.lines.filter((l) => qty(l) > 0).map((l) => ({ name: l.name, qty: qty(l), unit: l.packLabel, weightKg: l.baseUnit === "pc" ? 0 : Math.round(((qty(l) * l.base) / 1000) * 10) / 10, chilled: COLD_KEYS.test(l.key ?? "") })),
    restaurantName: order.restaurantName,
    supplierName: supplier.name.ar,
  };
}

export interface MarketDeliveryProvider {
  /** logistics accepts the job and answers its reference (or null when it can't take it now) */
  request(req: MarketDeliveryRequest): Promise<string | null>;
  /** optional: cancel a job when the order is cancelled */
  cancel?(ref: string): Promise<void>;
}
let provider: MarketDeliveryProvider | null = null;
export const registerMarketDeliveryProvider = (p: MarketDeliveryProvider | null) => void (provider = p);
export const marketDeliveryProvider = () => provider;

/** logistics → market: the job moved (dispatched / delivered); the order follows with the logistics side */
export async function setMarketOrderDeliveryStatus(repo: Repo, orderId: string, status: "dispatched" | "delivered", ref: string | null, by = "Sufra logistics") {
  const o = await repo.get("marketOrders", orderId);
  if (!o) throw new Error("market order not found");
  const action = status === "dispatched" ? "dispatch" : "deliver";
  const next = nextStatus(o, action, "logistics");
  const at = new Date().toISOString();
  await repo.update("marketOrders", orderId, { status: next, deliveryRef: ref ?? o.deliveryRef, events: [...o.events, { at, side: "logistics", by, action }] });
  await repo.insert("marketEvents", { restaurantId: o.restaurantId, supplierId: o.supplierId, entity: "marketOrders", entityId: o.id, action: `order.${action}`, side: "logistics", actor: by, data: { ref } });
}

/* ───────────── partners (onboarding / KYC / disputes / escrow) ───────────── */

export interface MarketPartnerHooks {
  /** KYC verdict from the partners team; default: the supplier row's own status */
  kycStatus(supplier: MarketSupplier): "verified" | "pending" | "rejected" | "suspended";
  /** a dispute was opened or escalated to the platform */
  onDispute(dispute: MarketDispute, order: MarketOrder): Promise<void>;
  /** hold the restaurant's online payment until the GRN; returns the held amount */
  escrowHold(order: MarketOrder): Promise<Units>;
  /** release held money to the supplier (after the GRN, or after a dispute is resolved); shortAmount stays held */
  escrowRelease(order: MarketOrder, shortAmount?: Units): Promise<void>;
  /** Partners standing of a supplier (status / tier); default: open, no tier */
  standing(supplierId: string): SupplierTrust;
  /** the restaurant's Partners credit limit for pay-later; default: null (supplier's own terms only) */
  restaurantCredit(restaurantId: string): RestaurantCredit | null;
}
const defaults: MarketPartnerHooks = {
  kycStatus: (s) => s.status,
  onDispute: async () => {},
  escrowHold: async () => 0,
  escrowRelease: async () => {},
  standing: () => OPEN_TRUST,
  restaurantCredit: () => null,
};
let partner: MarketPartnerHooks = defaults;
export const registerMarketPartnerHooks = (h: Partial<MarketPartnerHooks> | null) => void (partner = { ...defaults, ...(h ?? {}) });
export const marketPartner = () => partner;
