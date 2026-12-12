/**
 * الفروع والصالة (Branches & Hall team) — types shared with the Market, Back-office and HR teams.
 * Spec: docs/spec/branches-hall.md. Storage: one collection `branchDocs` (supabase: branch_docs, 0114_branch_docs.sql),
 * one row per document; `kind` says what `data` holds (the typed payloads below). Money is Units, days "YYYY-MM-DD",
 * clock times "HH:MM" in Africa/Cairo, rates in basis points (14% = 1400).
 *
 * Other teams: import the payload types from here and the pure functions from `@/modules/cc/branches/api` — never read
 * `data` blobs by hand.
 */
import type { Units } from "@/lib/money";
import type { Localized } from "./types";

/* ───────────── the collection ───────────── */

export type BranchDocKind =
  | "settings" // one per restaurant: BranchesSettings
  | "brand" // Brand
  | "profile" // BranchProfile (one per branch)
  | "rules" // RuleLayer (org / brand / branch)
  | "assignment" // StaffAssignment
  | "loan" // StaffLoan (loan or permanent transfer)
  | "headcount" // HeadcountTarget
  | "source" // SourceNode
  | "sourcing" // SourcingRule
  | "transfer" // TransferDoc
  | "budget" // BranchBudget
  | "chain" // ApprovalChain
  | "policy" // PolicyPush
  | "day-stat" // BranchDayStat
  | "live" // BranchLive (demo / pushed snapshot when a branch has no live rows here)
  | "waitlist" // WaitlistEntry
  | "table-state" // TableStateMark (eating / paid sub-states and manual marks)
  | "stock-pos"; // StockPos (a branch's stock snapshot: on hand + daily use, for transfer suggestions)

export interface BranchDoc {
  id: string;
  createdAt: string;
  updatedAt: string;
  restaurantId: string;
  kind: BranchDocKind;
  /** null = the whole organisation (org rules, settings, HQ policies) */
  branchId: string | null;
  /** serial / document number ("TR-0007"), or a key ("org", "brand:<id>") */
  code: string;
  name: string;
  status: string;
  date: string | null;
  amount: Units;
  data: Record<string, unknown>;
  createdBy: string | null;
}

export interface GeoPoint {
  lat: number;
  lng: number;
}

/* ───────────── 1. organisation ───────────── */

export interface Brand {
  id: string;
  name: Localized;
  color: string;
  logo: string | null;
  cuisine: string;
  active: boolean;
}

export type BranchStatus = "draft" | "active" | "paused" | "closed";
/** one opening window; `close` earlier than `open` runs past midnight */
export interface Interval {
  open: string;
  close: string;
}
/** 0 = Sunday … 6 = Saturday; an empty list = closed that weekday */
export type WeeklyHours = Record<number, Interval[]>;
export interface SpecialDay {
  date: string;
  label: string;
  closed: boolean;
  intervals: Interval[];
}
export interface RamadanHours {
  enabled: boolean;
  from: string;
  to: string;
  intervals: Interval[];
}
export type VatMode = "inclusive" | "exclusive";
export type OrderType = "dineIn" | "takeaway" | "delivery";

export interface BranchProfile {
  branchId: string;
  /** internal branch code (settings.org.branchCodePrefix + number, e.g. BR-03) */
  code?: string;
  brandId: string | null;
  status: BranchStatus;
  city: string;
  area: string;
  address: Localized;
  geo: GeoPoint | null;
  phone: string;
  whatsapp: string;
  email: string;
  /** رقم التسجيل الضريبي */
  taxRegNo: string;
  /** السجل التجاري */
  commercialRegNo: string;
  /** ETA branch code ("0" main) */
  etaBranchCode: string;
  currency: "EGP" | "SAR";
  vatMode: VatMode;
  vatBp: number;
  /** service charge per order type (bp) */
  serviceBp: Record<OrderType, number>;
  receiptHeader: string[];
  receiptFooter: string[];
  hours: WeeklyHours;
  specialDays: SpecialDay[];
  ramadan: RamadanHours;
  seats: number;
  managerId: string | null;
  openedOn: string | null;
}

/* ───────────── 2. rules & conditions ───────────── */

export type RuleKey =
  | "price.adjustBp" // +/- price adjustment over the central menu (bp)
  | "price.roundTo" // round prices to this many pounds (0 = none)
  | "menu.hiddenCategories"
  | "menu.hiddenItems"
  | "discount.maxBp"
  | "discount.reasons"
  | "void.maxWithoutApproval" // Units
  | "void.maxCountPerShift"
  | "cash.drawerMax" // Units
  | "cash.safeDropAt" // Units
  | "checklist.opening"
  | "checklist.closing"
  | "delivery.radiusKm"
  | "delivery.minOrder" // Units
  | "delivery.fee" // Units
  | "reservation.maxParty"
  | "reservation.leadMin"
  | "reservation.depositAboveParty"
  | "reservation.depositPerGuest" // Units
  | "reservation.holdMin"
  | "tip.allowed"
  | "tip.mode" // "pooled" | "individual" | "house"
  | "tip.suggestedBp"
  | "tip.houseShareBp";
export type RuleValue = number | boolean | string | string[];
export type RuleScope = "org" | "brand" | "branch";
export interface RuleLayer {
  scope: RuleScope;
  /** restaurant id, brand id or branch id */
  scopeId: string;
  values: Partial<Record<RuleKey, RuleValue>>;
  /** keys this layer locks for every layer under it ("locked by HQ") */
  locked: RuleKey[];
  /** YYYY-MM-DD the layer applies from (null = now) */
  effectiveFrom: string | null;
  note: string;
}
export interface ResolvedRule {
  key: RuleKey;
  value: RuleValue;
  source: RuleScope | "default";
  locked: boolean;
  lockedBy: RuleScope | null;
  /** the branch tried to override a locked key: the override is ignored */
  ignoredOverride: boolean;
}

/* ───────────── 3. branch staff ───────────── */

export type BranchRole = "manager" | "supervisor" | "cashier" | "waiter" | "host" | "chef" | "kitchen" | "delivery" | "busser" | "storekeeper" | "accountant";
export interface StaffAssignment {
  memberId: string;
  branchId: string;
  role: BranchRole;
  home: boolean;
  /** per-branch permission overrides (ids from BRANCH_PERMS / cc perms) */
  grant: string[];
  deny: string[];
  from: string;
  to: string | null;
}
export type LoanStatus = "requested" | "approved" | "rejected" | "active" | "returned" | "cancelled";
export interface StaffLoan {
  memberId: string;
  kind: "loan" | "transfer";
  fromBranchId: string;
  toBranchId: string;
  from: string;
  /** loans end; a transfer is permanent (null) */
  to: string | null;
  reason: string;
  role: BranchRole;
  requestedBy: string;
  approvals: { by: string; side: "from" | "to" | "hq"; decision: "approve" | "reject"; at: string; note: string }[];
}
export interface HeadcountTarget {
  branchId: string;
  role: BranchRole;
  target: number;
  min: number;
}
export interface RosterShift {
  id: string;
  memberId: string;
  branchId: string;
  date: string;
  start: string;
  end: string;
  role: BranchRole;
}

/* ───────────── 4. sourcing ───────────── */

export type SourceKind = "warehouse" | "central_kitchen" | "supplier" | "branch";
export interface SourceNode {
  id: string;
  kind: SourceKind;
  name: string;
  branchId: string | null;
  supplierId: string | null;
  geo: GeoPoint;
  /** categories it can supply (empty = all) */
  categories: string[];
  radiusKm: number;
  leadHours: number;
  /** orders after this local time go the next working day */
  cutoff: string;
  /** weekdays it delivers (0 = Sunday) */
  days: number[];
  minOrder: Units;
  active: boolean;
}
export type SourcingMode = "nearest" | "fixed" | "cheapest";
export interface SourcingRule {
  branchId: string;
  /** "*" = every category */
  category: string;
  mode: SourcingMode;
  primary: string | null;
  fallbacks: string[];
}
export type TransferStatus = "draft" | "requested" | "approved" | "dispatched" | "received" | "partial" | "rejected" | "cancelled";
export interface TransferLine {
  itemId: string;
  name: string;
  unit: string;
  qty: number;
  sentQty: number | null;
  receivedQty: number | null;
  unitCost: Units;
}
export interface TransferEvent {
  at: string;
  by: string;
  action: TransferStatus | "edit";
  note: string;
}
export interface TransferDoc {
  number: string;
  fromBranchId: string;
  toBranchId: string;
  fromLocationId: string | null;
  toLocationId: string | null;
  lines: TransferLine[];
  status: TransferStatus;
  reason: string;
  needBy: string | null;
  history: TransferEvent[];
}
export interface BranchBudget {
  branchId: string;
  /** YYYY-MM */
  month: string;
  /** "*" = all categories */
  category: string;
  amount: Units;
  spent: Units;
}
/** a purchase counted against a branch budget (kind "budget", code "spend:<type>:<id>"); status "spent" | "reversed" */
export type SpendSourceType = "market_order";
export interface BudgetSpend {
  branchId: string;
  /** YYYY-MM (Cairo) */
  month: string;
  /** budget category it counts against ("*" = the branch's overall budget only) */
  category: string;
  amount: Units;
  source: { type: SpendSourceType; id: string };
  at: string;
  /** set once the purchase was cancelled / declined / refunded: it no longer counts */
  reversedAt: string | null;
  /** partial refunds / dispute credit notes already taken off `amount`, by adjustment id → applied (negative) delta */
  adjustments?: Record<string, Units>;
}
export type ApprovalKind = "purchase" | "transfer" | "expense" | "loan";
export interface ApprovalTier {
  /** amounts strictly above this need this approver */
  above: Units;
  role: string;
}
export interface ApprovalChain {
  /** null = organisation default */
  branchId: string | null;
  kind: ApprovalKind;
  tiers: ApprovalTier[];
}

/** a branch's position in one item (from its last count / the stores team), for transfer suggestions */
export interface StockPos {
  branchId: string;
  itemId: string;
  name: string;
  unit: string;
  qty: number;
  /** average daily use */
  daily: number;
  unitCost: Units;
}

/* ───────────── 5. HQ control tower ───────────── */

export interface BranchLive {
  branchId: string;
  at: string;
  sales: Units;
  covers: number;
  orders: number;
  openTables: number;
  tables: number;
  /** tickets past the kitchen target time */
  kitchenLate: number;
  avgTicketMin: number;
  staffOnShift: number;
  staffPlanned: number;
  cash: Units;
  voids: Units;
  discounts: Units;
  waiting: number;
}
export interface BranchDayStat {
  branchId: string;
  date: string;
  sales: Units;
  covers: number;
  orders: number;
  labourCost: Units;
  foodCost: Units;
  voids: Units;
  discounts: Units;
  avgTurnMin: number;
  complaints: number;
  /** guest rating ×10 (45 = 4.5★) */
  rating: number;
}
export type Severity = "info" | "warn" | "danger";
export interface HqAlert {
  id: string;
  branchId: string;
  kind: "kitchen" | "cash" | "staff" | "sales" | "voids" | "discounts" | "waiting" | "anomaly" | "closed";
  severity: Severity;
  message: Localized;
  value: number;
  threshold: number;
}
export interface PolicyPush {
  title: string;
  values: Partial<Record<RuleKey, RuleValue>>;
  lock: boolean;
  /** empty = every branch */
  branchIds: string[];
  note: string;
  pushedAt: string | null;
  acks: Record<string, { at: string; by: string }>;
}
export interface HealthScore {
  branchId: string;
  score: number;
  grade: "A" | "B" | "C" | "D";
  parts: { sales: number; service: number; cost: number; quality: number; compliance: number };
}

/* ───────────── 6. hall ───────────── */

export type HallState = "free" | "seated" | "ordered" | "eating" | "bill" | "paid" | "dirty" | "reserved" | "blocked";
export type TableTag = "window" | "booth" | "quiet" | "accessible" | "kids" | "outdoor" | "vip" | "bar";
export interface HallTable {
  id: string;
  label: string;
  seats: number;
  minSeats: number;
  zoneId: string;
  sectionId: string | null;
  waiterId: string | null;
  state: HallState;
  /** epoch ms the table entered `state` */
  since: number;
  /** epoch ms the party sat (turn time); null while free */
  seatedAt: number | null;
  party: number;
  total: Units;
  tags: TableTag[];
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface TableStateMark {
  tableId: string;
  state: HallState;
  at: string;
  by: string | null;
}
export type WaitStatus = "waiting" | "notified" | "seated" | "left" | "no_show";
export interface WaitlistEntry {
  name: string;
  phone: string;
  party: number;
  prefs: TableTag[];
  joinedAt: string;
  quotedMin: number;
  status: WaitStatus;
  notifiedAt: string | null;
  channel: "sms" | "whatsapp" | "none";
  tableIds: string[];
  note: string;
  /** the waiter the guest asked for (a regular's waiter): seating prefers his section when «seatPreferSection» is on */
  waiterId?: string | null;
}

/* ───────────── settings (one doc per restaurant, kind "settings") ───────────── */

export interface BranchesSettings {
  org: {
    multiBrand: boolean;
    defaultCurrency: "EGP" | "SAR";
    defaultVatMode: VatMode;
    defaultVatBp: number;
    defaultServiceBp: number;
    branchCodePrefix: string;
    requireGeo: boolean;
    requireTaxIds: boolean;
    ramadanAuto: boolean;
    timezone: string;
    receiptFooterInherit: boolean;
  };
  rules: {
    allowBranchOverrides: boolean;
    overrideNeedsApproval: boolean;
    showLockedToBranch: boolean;
    effectiveDating: boolean;
    keepHistoryDays: number;
    priceAdjustMaxBp: number;
    notifyOnOverride: boolean;
    complianceAlerts: boolean;
    pushRequiresAck: boolean;
    ackDeadlineHours: number;
  };
  staff: {
    multiBranch: boolean;
    loanNeedsBothManagers: boolean;
    loanNeedsHq: boolean;
    maxLoanDays: number;
    minRestHours: number;
    maxWeeklyHours: number;
    crossBranchOverlapBlock: boolean;
    headcountAlerts: boolean;
    labourTargetBp: number;
    transferNoticeDays: number;
  };
  sourcing: {
    routing: SourcingMode;
    roadFactor: number;
    preferInternal: boolean;
    transferApprovalAbove: Units;
    transferPricing: "cost" | "cost_plus";
    transferMarkupBp: number;
    partialReceiveAllowed: boolean;
    varianceAlertBp: number;
    budgetHardStop: boolean;
    budgetWarnBp: number;
    overstockDays: number;
    shortDays: number;
  };
  hq: {
    refreshSec: number;
    kitchenLateMin: number;
    cashAlertBp: number;
    staffGapAlert: number;
    voidAlertBp: number;
    discountAlertBp: number;
    waitingAlert: number;
    anomalyZ: number;
    healthWeights: { sales: number; service: number; cost: number; quality: number; compliance: number };
    leagueMetric: "sales" | "covers" | "avgCheck" | "health" | "labourBp";
    compareDays: number;
  };
  hall: {
    turnTargetMin: number;
    stateAlertMin: Record<HallState, number>;
    autoDirtyOnPaid: boolean;
    waitlistNotify: "sms" | "whatsapp" | "none";
    waitlistHoldMin: number;
    quoteBufferMin: number;
    maxCoversPerWaiter: number;
    seatPreferSection: boolean;
    allowMergeAcrossZones: boolean;
    autoSeat: boolean;
    gridCm: number;
  };
}
