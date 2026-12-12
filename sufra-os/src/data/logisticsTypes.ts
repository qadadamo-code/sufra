/**
 * Sufra logistics: deliveries from suppliers to restaurants and partner fleets for customer orders.
 * Code lives in src/modules/logistics; the table is lgx_docs (supabase/migrations/0115_logistics.sql).
 *
 * One table holds every logistics document, the same way cc_docs does. Each row has a `kind`, and the columns the
 * security rules need are real columns: `carrier_id`, `supplier_id` and `buyer_id` (the restaurant that receives).
 * What else a kind holds is typed below and kept in `data`.
 *
 * Money is Units (1 EGP = 100 000). Percentages are basis points (bp, 1 % = 100). Times are ISO strings.
 */
import type { Units } from "@/lib/money";
import type { LatLng, Localized, ZoneGeometry } from "./types";

/* ───────── the stored row ───────── */

export type LgxKind =
  | "carrier"      // a shipping / delivery company, an independent driver, or a supplier's own fleet (CarrierData)
  | "zone"         // an area served: a governorate or a district (ZoneData)
  | "terms"        // a version of the terms & conditions (TermsData); carrier_id null = the platform's defaults
  | "acceptance"   // who accepted which version, when and how (AcceptanceData)
  | "shipment"     // ShipmentData
  | "route"        // a supplier's planned day of drops (RouteData)
  | "dispute"      // DisputeData
  | "entry"        // one money line: freight, commission, penalty, COD … (EntryData)
  | "statement"    // a statement or invoice for one party and period (StatementData)
  | "backhaul"     // a return-leg capacity offer from a carrier going back empty (BackhaulData)
  | "settings";    // the logistics settings (LogisticsSettings in src/modules/logistics/lib/settings.ts), one row

export interface LgxDoc {
  id: string;
  createdAt: string;
  updatedAt: string;
  /** the tenant the row is stored under in the local demo; in Postgres the rows are cross-tenant (see 0118_logistics) */
  restaurantId: string;
  kind: LgxKind;
  /** a readable serial: "SH-000123", "T-2", "DSP-4" */
  code: string;
  name: string;
  carrierId: string | null;
  supplierId: string | null;
  /** the restaurant that receives the goods (or whose customer order it is) */
  buyerId: string | null;
  branchId: string | null;
  status: string;
  date: string | null;
  amount: Units;
  data: Record<string, unknown>;
  createdBy: string | null;
}

/* ───────── parties ───────── */

export type PartyKind = "carrier" | "supplier" | "restaurant" | "platform";
export interface PartyRef {
  kind: PartyKind;
  id: string;
  name?: string;
}

/* ───────── vehicles ───────── */

export type VehicleType = "motorbike" | "car" | "van" | "chilled_van" | "truck_1_5t" | "truck_7t";
export interface VehicleSpec {
  kg: number;
  m3: number;
  /** cubic metres that can be kept cold */
  chilledM3: number;
  label: Localized;
  /** km/h in the city, used for ETAs */
  speedKmh: number;
}
export const VEHICLES: Record<VehicleType, VehicleSpec> = {
  motorbike: { kg: 30, m3: 0.12, chilledM3: 0.05, label: { ar: "موتوسيكل", en: "Motorbike" }, speedKmh: 28 },
  car: { kg: 250, m3: 0.8, chilledM3: 0, label: { ar: "عربية ملاكي", en: "Car" }, speedKmh: 26 },
  van: { kg: 900, m3: 6, chilledM3: 0, label: { ar: "فان", en: "Van" }, speedKmh: 24 },
  chilled_van: { kg: 800, m3: 5, chilledM3: 5, label: { ar: "فان مبرد", en: "Chilled van" }, speedKmh: 24 },
  truck_1_5t: { kg: 1500, m3: 12, chilledM3: 0, label: { ar: "ربع نقل ١٫٥ طن", en: "1.5 t truck" }, speedKmh: 22 },
  truck_7t: { kg: 7000, m3: 35, chilledM3: 0, label: { ar: "نقل ٧ طن", en: "7 t truck" }, speedKmh: 20 },
};
export const VEHICLE_TYPES = Object.keys(VEHICLES) as VehicleType[];

/* ───────── zones ───────── */

export type Governorate = "cairo" | "giza" | "alex" | "qalyubia" | "gharbia" | "dakahlia" | "sharqia" | "menoufia" | "beheira";
export interface ZoneData {
  gov: Governorate;
  name: Localized;
  geometry: ZoneGeometry;
}

/* ───────── carriers ───────── */

export type CarrierKind =
  | "national"          // national express (parcels, every governorate)
  | "last_mile"         // city last-mile for small B2B orders
  | "chilled"           // cold chain: reefer vans and trucks
  | "trucking"          // trucks by the trip (FTL / LTL)
  | "customer_delivery" // delivery company serving restaurants' customer orders
  | "independent"       // one driver with a motorbike or a car
  | "supplier_fleet";   // a supplier's own vehicles and drivers ("I deliver myself")

export type CarrierStatus = "applied" | "under_review" | "probation" | "active" | "suspended" | "rejected";
export type ServiceLevel = "express_2h" | "same_day" | "next_day" | "scheduled";

/** "from" and "to" match a zone id, "gov:<governorate>", or "*" (anywhere). */
export interface Lane {
  from: string;
  to: string;
  /** the price of the lane before weight, km and surcharges */
  base: Units;
  /** hours from pickup to delivery */
  etaHours: number;
  services: ServiceLevel[];
}

export interface VehicleOffer {
  type: VehicleType;
  count: number;
  /** price per trip (added to the lane base) */
  base: Units;
  perKm: Units;
  /** per kg above `includedKg` */
  perKg: Units;
  includedKg: number;
  minCharge: Units;
}

export type SurchargeKey = "night" | "chilled" | "urgent" | "waiting" | "weekend" | "fuel";
export interface Surcharge {
  key: SurchargeKey;
  /** pct = basis points of the freight; fixed = Units; per_min = Units a minute after `freeMin` */
  kind: "pct" | "fixed" | "per_min";
  value: number;
  freeMin?: number;
  /** night: from / to local hour (22 → 6) */
  fromHour?: number;
  toHour?: number;
}

export interface CarrierPricing {
  perDrop: Units;
  /** kg = L×W×H cm / divisor (5000 for most express carriers) */
  volumetricDivisor: number;
  surcharges: Surcharge[];
}
export interface CodTerms {
  supported: boolean;
  feeBp: number;
  min: Units;
  /** days to hand the cash to the supplier */
  remitDays: number;
}
export interface InsuranceTerms {
  offered: boolean;
  feeBp: number;
  maxValue: Units;
}
/** a company that delivers restaurants' customer orders */
export interface CustomerDeliveryTerms {
  perOrder: Units;
  perKm: Units;
  includedKm: number;
  maxKm: number;
  /** minutes for a rider to reach the branch */
  pickupSlaMin: number;
  /** minutes from pickup to the customer's door */
  deliverySlaMin: number;
}

export type DocKey = "commercial_register" | "tax_card" | "insurance_policy" | "national_id" | "driving_licence" | "vehicle_licence" | "criminal_record" | "photo" | "health_certificate";
export type DocStatus = "missing" | "uploaded" | "verified" | "rejected" | "expired";
export interface DocCheck {
  key: DocKey;
  status: DocStatus;
  expiresOn?: string | null;
  note?: string;
}

export interface CarrierData {
  kind: CarrierKind;
  name: Localized;
  legalName: string;
  phone: string;
  email: string;
  color: string;
  /** a supplier's own fleet belongs to that supplier */
  ownerSupplierId?: string | null;
  lanes: Lane[];
  vehicles: VehicleOffer[];
  pricing: CarrierPricing;
  cod: CodTerms;
  insurance: InsuranceTerms;
  customerDelivery?: CustomerDeliveryTerms | null;
  /** the terms version this carrier works under (its own, or the platform's) */
  termsId: string | null;
  /** the people who sign in for this carrier (memberships) */
  memberIds: string[];
  drivers: { id: string; name: string; phone: string; vehicle: VehicleType; plate: string; memberId?: string | null }[];
  docs: DocCheck[];
  /** 0–5 */
  rating: number;
  ratingCount: number;
  /** platform commission on bookings (bp); null = the platform default */
  commissionBp: number | null;
  probationUntil?: string | null;
  suspension?: { at: string; reason: string; by: string; auto: boolean } | null;
  notes?: string;
}

/* ───────── terms & conditions ───────── */

/** what can go wrong on a shipment; the responsibility matrix says whose fault each one is by default */
export type LiabilityEvent =
  | "late_pickup" | "late_delivery" | "damage_in_transit" | "packing_fault" | "temperature_excursion" | "wrong_items"
  | "short_delivery" | "loss" | "supplier_not_ready" | "restaurant_closed" | "waiting_at_dropoff" | "refused_at_door";
export const LIABILITY_EVENTS: LiabilityEvent[] = [
  "late_pickup", "late_delivery", "damage_in_transit", "packing_fault", "temperature_excursion", "wrong_items",
  "short_delivery", "loss", "supplier_not_ready", "restaurant_closed", "waiting_at_dropoff", "refused_at_door",
];

export interface LateTier {
  /** minutes late (after the grace) from which this tier applies */
  afterMin: number;
  /** per_min / per_hour: Units for each minute / started hour inside the tier; fixed: Units once; pct: bp of the freight once */
  kind: "per_min" | "per_hour" | "fixed" | "pct";
  value: number;
}

export interface TermsData {
  carrierId: string | null;
  /** whose terms: a carrier's, a supplier's (e.g. its receiving and returns rules), a restaurant's (its receiving hours), or null = Sufra's */
  owner: PartyRef | null;
  version: number;
  title: Localized;
  effectiveFrom: string;
  sla: {
    pickupGraceMin: number;
    deliveryGraceMin: number;
    /** hours after delivery to open a claim (hidden damage, temperature) */
    claimWindowHours: number;
    /** hours the carrier has to answer a dispute; silence = accepted */
    disputeResponseHours: number;
    minOnTimePct: number;
  };
  late: { tiers: LateTier[]; capBpOfFreight: number; capAbs: Units };
  damage: { liabilityBp: number; perKgCap: Units | null; maxPerShipment: Units };
  loss: { basis: "declared" | "per_kg"; perKgCap: Units; maxPerShipment: Units };
  noShow: { carrier: Units; supplier: Units; restaurant: Units };
  waiting: { freeMin: number; perMin: Units };
  /** the share of the goods' value charged for a cold-chain break (bp) */
  temperature: { chilledMaxC: number; frozenMaxC: number; liabilityBp: number };
  responsibility: Record<LiabilityEvent, PartyKind>;
  /** SLA per service level: minutes allowed from booking to pickup and from pickup to delivery */
  slaTiers: Record<ServiceLevel, { pickupMin: number; deliveryMin: number }>;
  /** events that suspend the SLA and its penalties once the platform accepts them */
  forceMajeure: { events: Localized[]; maxHours: number };
  /** who may waive a charge, and up to how much without the platform */
  waivers: { byVictimUpTo: Units; platformAbove: boolean };
  clauses: Localized[];
  /** who must accept it before booking */
  requiredFrom: PartyKind[];
}

export interface AcceptanceData {
  termsId: string;
  version: number;
  party: PartyRef;
  by: { id: string | null; name: string };
  at: string;
  method: "checkbox" | "signature";
  signature?: string | null;
  /** sha-256 of the terms text that was shown */
  textHash: string;
  userAgent?: string;
}

/* ───────── shipments ───────── */

export type SourceType = "market_order" | "stock_transfer" | "manual" | "customer_order";
export type DeliveryMode = "self" | "carrier" | "restaurant_pickup";
export type ShipmentStatus =
  | "draft" | "booked" | "assigned" | "at_pickup" | "picked_up" | "in_transit" | "at_dropoff" | "delivered" | "closed"
  | "failed" | "returning" | "returned" | "cancelled";

export interface Stop {
  lat: number;
  lng: number;
  address: string;
  name: string;
  phone: string;
  branchId?: string | null;
}
export interface TimeWindow {
  from: string;
  to: string;
}
export interface ShipItem {
  name: string;
  qty: number;
  unit: string;
  weightKg?: number;
  volumeM3?: number;
  chilled?: boolean;
  frozen?: boolean;
  /** what the driver confirmed at pickup / the restaurant at drop */
  pickedQty?: number;
  receivedQty?: number;
}

export interface PriceLine {
  key: "lane" | "vehicle" | "km" | "kg" | "drops" | SurchargeKey | "cod" | "insurance" | "min";
  label: Localized;
  amount: Units;
}
export interface Quote {
  carrierId: string;
  carrierName: Localized;
  vehicle: VehicleType;
  service: ServiceLevel;
  lines: PriceLine[];
  total: Units;
  /** expected delivery */
  etaAt: string;
  etaHours: number;
  km: number;
  onTimePct: number;
  rating: number;
  /** 0–100, higher is better */
  score: number;
  /** why it is not offered (when listing ineligible carriers) */
  blocked?: string | null;
}

export interface ShipEvent {
  at: string;
  status: ShipmentStatus | "note" | "issue" | "eta" | "temperature" | "penalty";
  by: string;
  note?: string;
  lat?: number;
  lng?: number;
}
export interface Pod {
  at: string;
  by: string;
  receivedBy: string;
  photo?: string | null;
  signature?: string | null;
  otpOk: boolean;
  tempC?: number | null;
  lat?: number | null;
  lng?: number | null;
  /** metres from the drop-off address */
  distanceM?: number | null;
  damaged?: boolean;
  note?: string;
}
export interface ShipIssue {
  at: string;
  by: string;
  kind: "traffic" | "vehicle" | "address" | "closed" | "damage" | "temperature" | "short" | "other";
  note: string;
  photo?: string | null;
}

export interface ShipmentData {
  sourceType: SourceType;
  sourceId: string | null;
  mode: DeliveryMode;
  supplier: PartyRef;
  restaurant: PartyRef;
  pickup: Stop;
  dropoff: Stop;
  pickupWindow: TimeWindow;
  window: TimeWindow;
  items: ShipItem[];
  value: Units;
  cod: { amount: Units; collected: boolean } | null;
  /** who pays the freight */
  payer: "supplier" | "restaurant" | "split";
  service: ServiceLevel;
  quotes: Quote[];
  quote: Quote | null;
  vehicle: VehicleType | null;
  driver: { id: string; name: string; phone: string; plate: string; memberId?: string | null } | null;
  termsId: string | null;
  otp: string;
  eta: string | null;
  events: ShipEvent[];
  trail: { at: string; lat: number; lng: number }[];
  temps: { at: string; c: number; by: string }[];
  pickupCheck: { at: string; by: string; tempC?: number | null; note?: string } | null;
  pod: Pod | null;
  issues: ShipIssue[];
  pickedUpAt: string | null;
  deliveredAt: string | null;
  routeId?: string | null;
  /** minutes the driver waited at each end (beyond the arrival) */
  waits: { pickupMin: number; dropoffMin: number };
  /** set when a shipment fails: whose side it was */
  failReason?: "restaurant_closed" | "supplier_not_ready" | "carrier_no_show" | "refused" | "address" | "vehicle" | "other" | null;
  /** charges the party that would receive them gave up (by event) */
  waivers?: { event: LiabilityEvent; by: string; party: PartyKind; reason: string; at: string }[];
  /** a force-majeure claim (road closure, storm, curfew …); approved = penalties for lateness are not charged */
  forceMajeure?: { reason: string; by: string; at: string; status: "claimed" | "approved" | "rejected" } | null;
  /** penalties already settled into entries (so a recompute does not double them) */
  settled?: boolean;
  notes?: string;
}

/* ───────── routes ───────── */

export interface RouteStop {
  shipmentId: string;
  name: string;
  lat: number;
  lng: number;
  window: TimeWindow;
  arriveAt: string;
  leaveAt: string;
  late: boolean;
  kg: number;
  m3: number;
  chilled: boolean;
}
export interface RouteData {
  supplierId: string;
  day: string;
  vehicle: VehicleType;
  carrierId: string | null;
  driverName: string;
  start: LatLng;
  stops: RouteStop[];
  km: number;
  loadKg: number;
  loadM3: number;
  unplanned: string[];
}

/* ───────── disputes ───────── */

export type DisputeReason = "late" | "damage" | "loss" | "temperature" | "short" | "wrong_items" | "no_show" | "waiting" | "other";
export type DisputeStatus = "open" | "awaiting_response" | "under_review" | "decided" | "settled" | "withdrawn";
export interface Evidence {
  at: string;
  by: string;
  kind: "photo" | "temperature_log" | "gps_trail" | "note" | "document" | "signature";
  note?: string;
  url?: string | null;
  /** a snapshot of the shipment's log (temperatures / GPS) when the evidence was attached */
  values?: { at: string; v: number | string }[];
}
export interface DisputeData {
  shipmentId: string;
  shipmentCode: string;
  reason: DisputeReason;
  openedBy: PartyRef;
  against: PartyRef;
  claim: Units;
  /** what the terms engine proposes */
  proposed: Units;
  evidence: Evidence[];
  messages: { at: string; by: string; party: PartyKind; text: string }[];
  responseDueAt: string;
  decision: { at: string; by: string; liable: PartyKind; amount: Units; note: string } | null;
}

/* ───────── money ───────── */

export type EntryType = "freight" | "commission" | "penalty_late" | "damage" | "loss" | "temperature" | "no_show" | "waiting" | "cod_collected" | "cod_remit" | "cod_fee" | "insurance" | "payout" | "waiver" | "adjustment";
export interface EntryData {
  type: EntryType;
  shipmentId: string | null;
  disputeId?: string | null;
  /** who owes */
  from: PartyRef;
  /** to whom */
  to: PartyRef;
  memo: Localized;
  statementId?: string | null;
  /** the restaurant's journal entry, when posted to its books */
  journalId?: string | null;
}
export interface StatementData {
  party: PartyRef;
  from: string;
  to: string;
  entryIds: string[];
  /** + = the party is owed; − = the party owes */
  net: Units;
  lines: { type: EntryType; amount: Units; count: number }[];
  issuedAt: string;
  paidAt?: string | null;
}

/* ───────── partners (owned by the Partners team) ───────── */

/** what the Partners team (onboarding, KYC, acceptance tiers, disputes desk) tells logistics about a carrier or driver */
export interface PartnerStanding {
  status: "applied" | "under_review" | "probation" | "active" | "suspended" | "rejected";
  /** acceptance tier, e.g. "bronze" | "silver" | "gold"; logistics ranks quotes with it */
  tier: string | null;
  suspended: boolean;
  reason?: string | null;
}

/* ───────── backhaul ───────── */

export interface BackhaulData {
  carrierId: string;
  vehicle: VehicleType;
  /** where the vehicle will be empty, and where it is heading back */
  from: LatLng & { label: string };
  to: LatLng & { label: string };
  freeFrom: string;
  freeTo: string;
  freeKg: number;
  freeM3: number;
  chilled: boolean;
  /** discount on the normal quote, bp */
  discountBp: number;
  matchedShipmentIds: string[];
}
