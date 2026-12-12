/**
 * السوق — the Sufra B2B supplier marketplace (supabase/migrations/0109_market.sql).
 *
 * One data model, two sides:
 *   restaurant side  (src/modules/market)   — search & cart, RFQs, award, orders, receiving with QC, invoices, payments
 *   supplier side    (src/modules/supplier) — onboarding, catalogue, price lists, RFQ inbox & bids, orders board, payouts
 *   platform         (src/modules/platform) — verification, plans & commission, disputes desk, analytics
 *
 * Rows that belong to a supplier carry `supplierId`; rows a restaurant owns carry `restaurantId` (and are tenant rows).
 * Money is Units (1 EGP = 100 000); rates in basis points (14% = 1400). Pack quantities are in base units (g, ml, pc).
 * Privacy (RLS in 0109): a supplier reads only its own rows, the RFQs that match its zones & categories (never the other
 * suppliers' bids), and the orders addressed to it.
 */
import type { BaseRow, Localized, TenantRow, Units } from "./types";

export type MarketCategory = "poultry" | "meat" | "produce" | "dairy" | "spices" | "dry" | "bakery" | "packaging" | "cleaning" | "beverages" | "oils";
export type MarketPlanId = "starter" | "growth" | "distributor";
export type BaseUnitKind = "g" | "ml" | "pc";

export interface GeoPoint {
  lat: number;
  lng: number;
}

/** Where a supplier delivers: a list of areas (Cairo / Giza districts), a radius around its depot, or both. */
export interface ServiceZone {
  /** area ids from src/modules/market/lib/geo.ts (zamalek, maadi, nasr-city …) */
  areas: string[];
  /** km around the depot; 0 = areas only */
  radiusKm: number;
  /** governorates served in full (cairo, giza, qalyubia) */
  governorates: string[];
}

export interface DeliverySlot {
  /** "16:00" */
  from: string;
  to: string;
}

export interface MarketSupplier extends BaseRow {
  name: Localized;
  slug: string;
  categories: MarketCategory[];
  phone: string;
  email: string;
  /** السجل التجاري */
  crNo: string;
  /** البطاقة الضريبية / رقم التسجيل */
  taxId: string;
  status: "pending" | "verified" | "suspended" | "rejected";
  verification: { crDoc: string | null; taxDoc: string | null; reviewedBy: string | null; reviewedAt: string | null; note: string };
  depot: GeoPoint;
  area: string;
  address: Localized;
  zone: ServiceZone;
  /** weekdays it delivers (0 = Sunday) */
  deliveryDays: number[];
  /** orders after this hour (Cairo time) go to the next delivery day */
  cutoff: string;
  /** days between order and the earliest delivery (0 = same day before cut-off) */
  leadDays: number;
  slots: DeliverySlot[];
  /** minimum order value before VAT */
  minOrder: Units;
  /** minimum number of lines in an order / bid ("لازم تاخد 3 أصناف على الأقل") */
  minLines: number;
  credit: { offered: boolean; days: number; defaultLimit: Units };
  ownFleet: boolean;
  plan: MarketPlanId;
  rating: MarketRatingAgg;
  perf: { orders: number; onTimePct: number; fillRatePct: number };
  certified: string[];
  /** paid featured placement in the market */
  featured: boolean;
  bio: Localized;
  color: string;
  /** supplier-scoped settings (src/modules/market/settings.ts, scope "supplier") */
  prefs: Record<string, unknown>;
  /** capacity calendar: day → max orders / max value it accepts that day (missing = no cap) */
  capacity: Record<string, { orders: number; value: Units; closed?: boolean }>;
  /** price lists per zone / tier: area id → bp off (negative = surcharge) */
  zonePricing: Record<string, number>;
}

export interface MarketRatingAgg {
  avg: number;
  count: number;
  price: number;
  speed: number;
  quality: number;
  packaging: number;
  communication: number;
}

export type SupplierRole = "owner" | "sales" | "warehouse" | "driver";
/** A person who signs in to the supplier workspace (email + PIN). The PIN hash is never selectable in Postgres. */
export interface MarketSupplierUser extends BaseRow {
  supplierId: string;
  name: string;
  email: string;
  phone: string;
  role: SupplierRole;
  active: boolean;
  /** local demo only: sha256(supplierUserId:pin); Postgres keeps it in a column no client can select */
  pinHash?: string;
  userId: string | null;
}

export interface MarketPack {
  id: string;
  label: Localized;
  /** base units in one pack (20 kg crate = 20000 g) */
  base: number;
  /** price of one pack before VAT */
  price: Units;
  /** quantity tiers: from `minQty` packs the pack costs `price` */
  tiers: { minQty: number; price: Units }[];
}

export interface MarketProduct extends BaseRow {
  supplierId: string;
  category: MarketCategory;
  /** shared product key across suppliers (and StockItem.marketKey), e.g. "tomato" */
  key: string;
  name: Localized;
  /** extra search words: بندورة، فراخ، دجاج … */
  synonyms: string[];
  brand: string;
  grade: string;
  origin: string;
  colour: string;
  /** an image key (dish photo) or a data/https URL; null = category icon */
  photo: string | null;
  baseUnit: BaseUnitKind;
  packs: MarketPack[];
  /** packs in stock (of the first pack) */
  stock: number;
  /** minimum packs per order line */
  minQty: number;
  vatBp: number;
  certified: boolean;
  active: boolean;
  promo: { pct: number; until: string; label: Localized } | null;
}

/** A supplier's prices for one restaurant (contract price list) and the credit it grants it. */
export interface MarketPriceList extends BaseRow {
  supplierId: string;
  restaurantId: string;
  name: string;
  /** off every catalogue price, bp */
  discountBp: number;
  overrides: { productId: string; packId: string; price: Units }[];
  creditLimit: Units;
  creditDays: number;
  active: boolean;
}

export type RfqVisibility = "nearby" | "zone" | "all" | "invited";
export interface RfqLine {
  id: string;
  name: string;
  /** product key when picked from the catalogue */
  key: string | null;
  category: MarketCategory;
  qty: number;
  /** كيلو / فرخة / كيس / لتر … */
  unit: string;
  notes: string;
  targetPrice: Units | null;
  /** consolidated RFQ: how much each branch needs (sums to qty) */
  perBranch?: Record<string, number>;
}
export interface RfqWeights {
  price: number;
  speed: number;
  quality: number;
  rating: number;
}
export interface MarketRfq extends TenantRow {
  number: number;
  title: string;
  /** the branch that asked; consolidated RFQs list every branch in deliverTo */
  branchId: string;
  deliverTo: { mode: "branch" | "central" | "per_branch"; branchIds: string[]; centralBranchId: string | null };
  /** for matching and distance (copied from the branch rules so suppliers never read the restaurant's tables) */
  point: GeoPoint;
  area: string;
  restaurantName: string;
  lines: RfqLine[];
  neededFrom: string;
  neededTo: string;
  budget: Units | null;
  qualityNotes: string;
  photos: string[];
  visibility: RfqVisibility;
  radiusKm: number;
  invited: string[];
  /** sealed: nobody sees prices until the deadline; open: suppliers see only their rank */
  mode: "sealed" | "open";
  deadline: string;
  status: "open" | "closed" | "awarded" | "cancelled";
  round: number;
  weights: RfqWeights;
  allowSplit: boolean;
  award: { at: string; by: string; allocation: { lineId: string; supplierId: string; qty: number; price: Units }[]; orderIds: string[] } | null;
  createdBy: string | null;
}

export interface BidLine {
  lineId: string;
  /** per RFQ unit, before VAT */
  price: Units;
  qty: number;
  brand: string;
  grade: string;
  vatBp: number;
}
export interface MarketBid extends BaseRow {
  rfqId: string;
  /** the restaurant that asked (for RLS on the restaurant side) */
  restaurantId: string;
  supplierId: string;
  round: number;
  lines: BidLine[];
  /** the supplier takes the award only with at least this many lines / this value */
  minLines: number;
  minValue: Units;
  deliveryHours: number;
  extras: string;
  validUntil: string;
  status: "submitted" | "withdrawn" | "won" | "partial" | "lost";
  submittedAt: string;
  /** a counter-offer from the restaurant (round 2): target price per line */
  counter: { at: string; note: string; lines: { lineId: string; price: Units }[] } | null;
}

export type MarketOrderStatus =
  | "placed" | "confirmed" | "partially_confirmed" | "rejected" | "cancelled"
  | "preparing" | "dispatched" | "delivered" | "received" | "invoiced" | "paid" | "closed";
export type DeliveryMode = "supplier" | "sufra" | "pickup";
export type PaymentTerms = "cod" | "credit" | "online";
export type MarketSide = "restaurant" | "supplier" | "platform" | "logistics";

export interface MarketOrderLine {
  id: string;
  productId: string | null;
  rfqLineId: string | null;
  key: string | null;
  name: string;
  packId: string | null;
  packLabel: string;
  baseUnit: BaseUnitKind;
  /** base units per ordered unit (pack) */
  base: number;
  qty: number;
  price: Units;
  vatBp: number;
  confirmedQty: number | null;
  deliveredQty: number | null;
  acceptedQty: number | null;
  /** the restaurant's stock item it enters as */
  stockItemId: string | null;
  /** consolidated order delivered per branch */
  branchId?: string | null;
}

export interface MarketEventEntry {
  at: string;
  side: MarketSide;
  by: string;
  action: string;
  note?: string;
}

export interface MarketOrder extends TenantRow {
  number: string;
  supplierId: string;
  branchId: string;
  restaurantName: string;
  branchName: string;
  point: GeoPoint;
  source: { kind: "cart" | "rfq" | "reorder" | "consolidated"; rfqId: string | null; groupId: string | null };
  lines: MarketOrderLine[];
  status: MarketOrderStatus;
  window: { kind: "asap" | "today" | "tomorrow" | "scheduled"; from: string; to: string };
  payment: { terms: PaymentTerms; status: "unpaid" | "partial" | "paid"; paid: Units; dueDate: string | null; intentId: string | null };
  deliveryMode: DeliveryMode;
  /** set by the logistics module when it takes the job */
  deliveryRef: string | null;
  totals: { net: Units; vat: Units; total: Units; commission: Units };
  grn: { no: string; at: string; by: string; locationId: string; qcDocId: string | null; finDocId: string | null; shortLines: number } | null;
  invoice: { no: string; date: string; net: Units; vat: Units; total: Units; finDocId: string | null } | null;
  receipts: { no: string; at: string; amount: Units; method: string; entryId: string | null }[];
  rating: { price: number; speed: number; quality: number; packaging: number; communication: number; note: string; at: string } | null;
  events: MarketEventEntry[];
  note: string;
  approvedBy: string | null;
  /** approval chain when the order is above the branch's spend limit */
  approval: { needed: boolean; steps: { role: string; by: string | null; at: string | null; decision: "pending" | "approved" | "declined" }[] } | null;
  /** recurring order template this order came from / defines */
  standing: MarketStanding | null;
  /** escrow (Partners team): money held by Sufra until the GRN */
  escrow: { held: Units; releasedAt: string | null } | null;
}

export type DisputeKind = "missing" | "wrong_qty" | "quality" | "damaged" | "price";
export interface MarketDispute extends TenantRow {
  orderId: string;
  supplierId: string;
  kind: DisputeKind;
  lines: { lineId: string; qty: number; amount: Units }[];
  note: string;
  photos: string[];
  status: "open" | "accepted" | "rejected" | "escalated" | "resolved";
  /** goods go back to the supplier (stock leaves with a purchase return) */
  returnGoods: boolean;
  creditNote: { no: string; at: string; net: Units; vat: Units; total: Units; finDocId: string | null } | null;
  resolution: string;
  events: MarketEventEntry[];
}

/** Append-only audit trail of every market change (both sides). */
export interface MarketEvent extends BaseRow {
  restaurantId: string | null;
  supplierId: string | null;
  entity: string;
  entityId: string;
  action: string;
  side: MarketSide;
  actor: string;
  data: Record<string, unknown>;
}

/** Platform settings (one row): commission plans follow sufra-web supplier-plans; these are the knobs on top. */
export interface MarketSettings extends BaseRow {
  /** fee when Sufra collects the payment (card / wallet / InstaPay), bp */
  collectionBp: number;
  /** VAT on Sufra's fees, bp */
  feeVatBp: number;
  /** price of a featured placement per week */
  featuredWeekly: Units;
  /** hours a sealed RFQ stays open by default */
  defaultRfqHours: number;
  /** per-supplier commission override, percent ×100 (bp); empty = the plan */
  commissionOverrides: Record<string, number>;
  /** platform-scoped settings (src/modules/market/settings.ts, scope "platform") */
  values: Record<string, unknown>;
}

/** A restaurant's market settings (one row per restaurant; scope "org" in src/modules/market/settings.ts). */
export interface MarketPrefs extends TenantRow {
  values: Record<string, unknown>;
}

/** recurring order: the same cart every week on these days (BlueCart standing orders) */
export interface MarketStanding {
  days: number[];
  slot: string;
  active: boolean;
}

/** Per-branch purchasing rules (the owner's multi-branch sourcing). */
export interface BranchPurchaseRule extends TenantRow {
  branchId: string;
  point: GeoPoint;
  area: string;
  /** category → suppliers allowed (empty / missing = any verified supplier) */
  allowed: Partial<Record<MarketCategory, string[]>>;
  /** category → preferred suppliers (ranked first) */
  preferred: Partial<Record<MarketCategory, string[]>>;
  /** the branch orders before this hour (its own cut-off) */
  cutoff: string;
  /** an order above this needs a manager's approval; 0 = no limit */
  spendLimit: Units;
  /** the warehouse goods enter */
  receiveLocationId: string | null;
  /** look for surplus in other branches within this distance before buying */
  transferRadiusKm: number;
  /** central warehouse / kitchen that can consolidate and supply this branch */
  centralBranchId: string | null;
  /** monthly purchasing budget for the branch (0 = none) */
  monthlyBudget: Units;
  /** who approves above the spend limit, in order (e.g. manager then owner above 2× the limit) */
  approvalChain: { role: string; above: Units }[];
}
