/**
 * Sufra Partners & Trust — الشركاء والثقة. Spec: docs/spec/partners-trust.md.
 * Code: src/modules/partners. Table: partner_docs (supabase/migrations/0115_partners.sql).
 *
 * STABLE CONTRACT for other teams (Market, Logistics, Delivery): `PartnerKind`, `PartnerStatus`, `PartnerTier`,
 * `PartnerRef`, `PartnerStandingV1`. Fields are only ever ADDED; read them through src/modules/partners/api.ts.
 *
 * Money is Units (1 EGP = 100 000). Percentages are plain percent numbers (0–100) unless named *Bp. Times are ISO.
 */
import type { Units } from "@/lib/money";
import type { LatLng, Localized } from "./types";

/* ───────── who ───────── */

export const PARTNER_KINDS = ["supplier", "shipping_company", "delivery_company", "driver", "restaurant"] as const;
export type PartnerKind = (typeof PARTNER_KINDS)[number];

/** the id the owning team uses: market supplier id, lgx carrier id, restaurant id … */
export interface PartnerRef {
  kind: PartnerKind;
  refId: string;
}

/* ───────── lifecycle & tier (two axes) ───────── */

export const PARTNER_STATUSES = ["draft", "submitted", "under_review", "info_requested", "rejected", "withdrawn", "active", "suspended", "banned"] as const;
export type PartnerStatus = (typeof PARTNER_STATUSES)[number];

/** suppliers, shipping & delivery companies, drivers: تحت التجربة → معتمد → ذهبي */
export const FLEET_TIERS = ["probation", "approved", "gold"] as const;
/** restaurants: تجريبي → موثّق → شريك → سلسلة */
export const RESTAURANT_LEVELS = ["trial", "verified", "partner", "chain"] as const;
export type FleetTier = (typeof FLEET_TIERS)[number];
export type RestaurantLevel = (typeof RESTAURANT_LEVELS)[number];
export type PartnerTier = FleetTier | RestaurantLevel;

/** What every other module reads. Version 1 — additive only. */
export interface PartnerStandingV1 {
  version: 1;
  partnerId: string | null;
  ref: PartnerRef;
  status: PartnerStatus;
  tier: PartnerTier | null;
  /** status is suspended or banned (or the partner is not active yet) */
  suspended: boolean;
  /** may receive NEW work / orders right now */
  canTransact: boolean;
  reason: Localized | null;
  suspendedUntil: string | null;
  /** active warnings, newest first */
  warnings: number;
  /** 0–5, null when fewer ratings than the policy's minimum */
  rating: number | null;
  ratingCount: number;
  /** restaurants only: the computed credit limit in Units */
  creditLimit: Units | null;
  since: string | null;
  /** added: the caps while the partner is on probation (null when not on probation / unknown partner) */
  limits?: ProbationCaps | null;
}

/** what a partner on probation may take on at once (policy kinds[k].tiers.probationCaps); null = no cap */
export interface ProbationCaps {
  /** largest single order / shipment value, Units */
  maxOrderValue: Units | null;
  /** most orders / jobs open at the same time */
  maxOpenOrders: number | null;
}

/* ───────── documents ───────── */

export type DocSlot =
  | "national_id_front"
  | "national_id_back"
  | "driving_licence"
  | "vehicle_licence"
  | "criminal_record" // فيش وتشبيه
  | "photo"
  | "commercial_registry"
  | "tax_card"
  | "health_certificate"
  | "food_safety_cert"
  | "insurance"
  | "bank_letter"
  | "fleet_list"
  | "operating_licence";

export type DocStatus = "missing" | "uploaded" | "accepted" | "rejected" | "expired";

export interface PartnerDocument {
  slot: DocSlot;
  fileName: string;
  mime: string;
  size: number;
  /** private bucket path: <orgId>/<slot>/<uuid>.<ext> — never a public URL */
  path: string;
  uploadedAt: string;
  issuedAt: string | null;
  expiresAt: string | null;
  status: DocStatus;
  note: string;
  /** earlier versions (replaced files) */
  history: { path: string; uploadedAt: string; status: DocStatus }[];
}

/* ───────── application ───────── */

export type VehicleType = "bicycle" | "motorbike" | "car" | "van" | "pickup" | "truck" | "chilled_van";
export interface PartnerVehicle {
  type: VehicleType;
  plate: string;
  capacityKg: number;
  chilled: boolean;
  licenceExpiresAt: string | null;
}

export interface ServiceArea {
  governorate: string;
  district?: string;
  center?: LatLng;
  radiusKm?: number;
}

export interface BankDetails {
  method: "bank" | "wallet" | "instapay";
  bankName: string;
  holder: string;
  /** only the last 4 digits are ever kept in the browser */
  last4: string;
  /** SHA-256 (hex) of the normalised account number / IBAN / wallet: duplicate detection */
  hash: string;
  verified: boolean;
}

export interface TermsAcceptance {
  version: string;
  acceptedAt: string;
  /** the full name typed by the applicant */
  name: string;
  device: string;
  method: "checkbox+otp" | "checkbox";
}

export interface QuizResult {
  answers: number[];
  score: number;
  passed: boolean;
  at: string;
  attempts: number;
}

export interface PartnerProfile {
  /** trade / display name */
  name: string;
  legalName: string;
  contactName: string;
  phone: string;
  email: string;
  governorate: string;
  city: string;
  address: string;
  base: LatLng | null;
  /** 9 digits (Egyptian tax registration number) */
  taxId: string;
  commercialRegistry: string;
  /** 14 digits, drivers and sole traders */
  nationalId: string;
  yearsInBusiness: number;
  /** restaurants: branches; carriers: hubs */
  branches: number;
  /** free text: references, current clients */
  references: string;
  /** restaurants: average monthly purchases expected (Units) */
  monthlyVolume: Units;
}

export interface InfoRequest {
  at: string;
  by: string;
  /** field / slot keys that are reopened */
  items: string[];
  message: string;
  answeredAt: string | null;
}

export type CheckId =
  | "otp"
  | "tax_format"
  | "national_id"
  | "duplicate_phone"
  | "duplicate_tax"
  | "duplicate_id"
  | "duplicate_bank"
  | "duplicate_plate"
  | "geo_sanity"
  | "docs_complete"
  | "doc_validity"
  | "bank_format"
  | "quiz"
  | "fleet_size";
export type CheckResult = "pass" | "warn" | "fail";
export interface AutoCheck {
  id: CheckId;
  result: CheckResult;
  detail: Localized;
  /** other partner/application ids that matched (duplicates) */
  matches?: string[];
}

export type RejectReason = "docs_invalid" | "docs_missing" | "duplicate" | "fraud_suspected" | "area_not_served" | "fleet_too_small" | "quiz_failed" | "criminal_record" | "unverifiable" | "other";
export interface ReviewDecision {
  outcome: "approved" | "rejected";
  reasons: RejectReason[];
  note: string;
  by: string;
  at: string;
  secondBy: string | null;
}

export interface CaseEvent {
  at: string;
  by: string;
  action: string;
  data?: Record<string, unknown>;
}

export interface PartnerApplication {
  id: string;
  code: string;
  kind: PartnerKind;
  status: PartnerStatus;
  source: "web" | "app" | "invite";
  step: number;
  profile: PartnerProfile;
  categories: string[];
  vehicles: PartnerVehicle[];
  areas: ServiceArea[];
  bank: BankDetails | null;
  docs: PartnerDocument[];
  terms: TermsAcceptance | null;
  quiz: QuizResult | null;
  otpVerifiedAt: string | null;
  resumeCode: string;
  checks: AutoCheck[];
  score: number | null;
  risk: number | null;
  assignee: string | null;
  slaDueAt: string | null;
  infoRequests: InfoRequest[];
  ticks: Record<string, { by: string; at: string }>;
  decision: ReviewDecision | null;
  /** first approval when four-eyes is required */
  pendingApproval: { by: string; at: string } | null;
  events: CaseEvent[];
  /** set when approved */
  partnerId: string | null;
  nudges: { at: string; channel: string; step: string }[];
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
}

/* ───────── the partner (after approval) ───────── */

export interface PartnerKpis {
  /** jobs / orders completed in the window */
  jobs: number;
  onTimePct: number;
  cancelPct: number;
  complaintsPer100: number;
  rating: number;
  ratingCount: number;
  /** restaurants: credit invoices paid on time */
  paymentPunctualityPct: number;
  disputesLostPct: number;
  windowDays: number;
  /** jobs in the last 14 days and the 14 before (churn trend) */
  jobsLast14: number;
  jobsPrev14: number;
  lastJobAt: string | null;
}

export interface TierEvent {
  at: string;
  from: PartnerTier | null;
  to: PartnerTier;
  cause: "approval" | "kpi" | "probation_end" | "demotion" | "manual";
  by: string;
  note: string;
}

export interface PartnerWarning {
  id: string;
  at: string;
  reason: Localized;
  kpi: string | null;
  expiresAt: string;
  acknowledgedAt: string | null;
  severe: boolean;
  /** who asked for it from another module ("logistics", "market") and what they sent (api.requestSuspension) */
  source?: string | null;
  evidence?: SuspensionEvidence[];
}

/** proof another module attaches to a suspension request: a note, a stored file path, a record in that module */
export interface SuspensionEvidence {
  kind: "note" | "photo" | "document" | "gps" | "record";
  note: string;
  /** private-bucket path, when a file */
  path?: string | null;
  /** the record in the asking module (shipment id, order id …) */
  refType?: string | null;
  refId?: string | null;
}

export interface PartnerSuspension {
  at: string;
  until: string | null;
  reason: Localized;
  by: string;
  liftedAt: string | null;
}

export type AppealTarget = "suspension" | "demotion" | "rejection" | "warning" | "dispute";
export interface PartnerAppeal {
  id: string;
  target: AppealTarget;
  targetId: string;
  message: string;
  at: string;
  status: "open" | "accepted" | "rejected";
  decidedAt: string | null;
  decidedBy: string | null;
  decision: string;
}

export interface RestaurantCreditInputs {
  monthsActive: number;
  avgMonthlyPurchases: Units;
  latePayments90d: number;
  bounced90d: number;
  disputesLost90d: number;
  overdueDays: number;
  outstanding: Units;
}

export interface Partner {
  id: string;
  code: string;
  kind: PartnerKind;
  ref: PartnerRef;
  name: string;
  phone: string;
  governorate: string;
  status: PartnerStatus;
  tier: PartnerTier;
  tierSince: string;
  activeSince: string;
  /** below the current tier's thresholds since (demotion grace) */
  belowSince: string | null;
  kpis: PartnerKpis;
  tierHistory: TierEvent[];
  warnings: PartnerWarning[];
  suspensions: PartnerSuspension[];
  appeals: PartnerAppeal[];
  docs: PartnerDocument[];
  bank: BankDetails | null;
  areas: ServiceArea[];
  vehicles: PartnerVehicle[];
  categories: string[];
  /** restaurants: branches (chain level); carriers: hubs */
  branches: number;
  applicationId: string | null;
  /** restaurants */
  credit: RestaurantCreditInputs | null;
  /** portal sign-in code (demo; production uses OTP) */
  accessCode: string;
  /** device / network fingerprint hashes, fraud signals */
  fingerprints: string[];
  createdAt: string;
  updatedAt: string;
}

/* ───────── trust: transactions, receipt, escrow, disputes, ledger, ratings ───────── */

export type TxnKind = "market_order" | "shipment" | "delivery";
export type TxnStatus = "placed" | "in_transit" | "delivered" | "received" | "disputed" | "closed" | "cancelled";
/** grn = the buyer's Goods Received Note (Market): the receipt carries its number in `grnRef` */
export type ReceiptMethod = "otp" | "qr" | "signature" | "photo" | "grn";

export interface TrustReceipt {
  method: ReceiptMethod;
  at: string;
  by: string;
  geo: LatLng | null;
  photo: string | null;
  /** value of items short / refused at receipt (Units) */
  shortAmount: Units;
  auto: boolean;
  /** method "grn": the Goods Received Note number */
  grnRef?: string | null;
}

export interface TrustTxn {
  id: string;
  code: string;
  kind: TxnKind;
  /** the owning team's id: market order id, shipment id … */
  refId: string;
  buyer: PartnerRef;
  seller: PartnerRef;
  carrier: PartnerRef | null;
  amount: Units;
  status: TxnStatus;
  placedAt: string;
  deliveredAt: string | null;
  receipt: TrustReceipt | null;
  escrowId: string | null;
}

export type EscrowState = "pending_funding" | "held" | "release_scheduled" | "released" | "frozen" | "refunded" | "split" | "cancelled";
export interface EscrowEvent {
  at: string;
  from: EscrowState;
  to: EscrowState;
  amount: Units;
  by: string;
  note: string;
}
export interface Escrow {
  id: string;
  txnId: string;
  payer: PartnerRef;
  payee: PartnerRef;
  amount: Units;
  held: Units;
  released: Units;
  refunded: Units;
  /** frozen for an open dispute */
  frozen: Units;
  state: EscrowState;
  releaseAt: string | null;
  events: EscrowEvent[];
}

export type DisputeReason = "missing" | "short_qty" | "quality" | "damaged" | "late" | "wrong_item" | "price" | "no_show" | "payment" | "other";
export type DisputeStatus = "open" | "responded" | "resolved" | "escalated" | "decided" | "appealed" | "closed";
export interface DisputeEvidence {
  id: string;
  by: string;
  kind: "photo" | "document" | "note" | "gps";
  path: string | null;
  note: string;
  at: string;
}
export interface DisputeTimelineEntry {
  at: string;
  by: string;
  action: "opened" | "responded" | "offer" | "accepted" | "escalated" | "evidence" | "decided" | "appealed" | "closed" | "reminder";
  note: string;
  amount?: Units;
}
export interface DisputeDecision {
  outcome: "claimant" | "respondent" | "split";
  award: Units;
  penalty: Units;
  splitPct: number;
  note: string;
  by: string;
  at: string;
}
export interface TrustDispute {
  id: string;
  code: string;
  txnId: string;
  openedBy: PartnerRef;
  against: PartnerRef;
  reason: DisputeReason;
  claimed: Units;
  description: string;
  status: DisputeStatus;
  openedAt: string;
  respondBy: string;
  escalateAt: string;
  decideBy: string | null;
  timeline: DisputeTimelineEntry[];
  evidence: DisputeEvidence[];
  decision: DisputeDecision | null;
  /** agreed settlement between the parties (no platform decision) */
  settlement: Units | null;
}

export type LedgerType = "compensation" | "penalty" | "waiver" | "bonus" | "escrow_hold" | "escrow_release" | "escrow_refund" | "adjustment";
export type LedgerSource = "dispute" | "logistics" | "kpi" | "manual" | "escrow";
export interface LedgerEntry {
  id: string;
  party: PartnerRef;
  type: LedgerType;
  /** + the party receives, − the party pays */
  amount: Units;
  /** idempotency key: the same ref is never posted twice */
  ref: string;
  source: LedgerSource;
  at: string;
  note: string;
  reversedBy: string | null;
}

export interface TrustRating {
  id: string;
  txnId: string;
  from: PartnerRef;
  to: PartnerRef;
  stars: number;
  tags: string[];
  comment: string;
  at: string;
  revealedAt: string | null;
}

/* ───────── risk ───────── */

export type RiskFlagKind = "duplicate_bank" | "duplicate_phone" | "duplicate_id" | "rating_reciprocal" | "rating_burst" | "collusion" | "geo_mismatch" | "new_high_volume";
export interface RiskFlag {
  id: string;
  kind: RiskFlagKind;
  partnerIds: string[];
  severity: "low" | "medium" | "high";
  detail: Localized;
  at: string;
  status: "open" | "dismissed" | "actioned";
}

export interface AuditEntry {
  id: string;
  at: string;
  actor: string;
  action: string;
  entity: string;
  entityId: string;
  before: unknown;
  after: unknown;
  device: string;
}

/* ───────── policy (settings) ───────── */

export interface KpiThresholds {
  onTimePct: number;
  /** maximum */
  cancelPct: number;
  rating: number;
  /** maximum */
  complaintsPer100: number;
  jobs: number;
  months: number;
}

export interface KindPolicy {
  apply: {
    enabled: boolean;
    requiredDocs: DocSlot[];
    serviceAreaMode: "governorates" | "radius" | "both";
    maxServiceRadiusKm: number;
    requireOtp: boolean;
    bankRequired: boolean;
    walletAllowed: boolean;
    minVehicles: number;
    quizPassPct: number;
    quizRequired: boolean;
  };
  review: {
    slaHours: number;
    autoApprove: boolean;
    autoApproveMinScore: number;
    autoApproveMaxRisk: number;
    minScoreToApprove: number;
    rejectCooldownDays: number;
    rubricWeights: Record<ScorePart, number>;
  };
  tiers: {
    probationDays: number;
    probationMinJobs: number;
    approvedMin: KpiThresholds;
    goldMin: KpiThresholds;
    warningsBeforeSuspend: number;
    suspendDays: number;
    expiredDocAction: "warn" | "suspend";
    /** limits while on probation (Market / Logistics read them from the standing) */
    probationCaps: ProbationCaps;
  };
  trust: {
    receiptMethods: ReceiptMethod[];
    escrowEnabled: boolean;
    releaseDelayHours: Partial<Record<PartnerTier, number>>;
  };
  portal: {
    showTierProgress: boolean;
    payoutSchedule: "daily" | "weekly" | "biweekly";
  };
}

export type ScorePart = "documents" | "checks" | "experience" | "coverage" | "capacity" | "quiz" | "references";

export interface PlatformPolicy {
  version: number;
  updatedAt: string;
  updatedBy: string;
  kinds: Record<PartnerKind, KindPolicy>;
  apply: { draftTtlDays: number; maxFileMb: number; allowedMime: string[]; termsVersion: string; nudgeAfterHours: number; criminalRecordMaxAgeDays: number };
  review: { fourEyesAboveRisk: number; infoRequestTtlDays: number; maxInfoRounds: number; duplicateAction: "flag" | "block"; geoMaxKmFromGovernorate: number; autoAssign: "off" | "round_robin" };
  tiers: {
    reviewWindowDays: number;
    demoteGraceDays: number;
    warningTtlDays: number;
    banAfterSuspensions: number;
    appealWindowDays: number;
    appealSlaHours: number;
    docExpiryReminderDays: number[];
    expiredDocGraceDays: number;
    restaurant: { verifiedAfterOrders: number; partnerAfterMonths: number; partnerMinPunctuality: number; chainMinBranches: number; demoteBelowPunctuality: number };
  };
  trust: {
    ratingWindowDays: number;
    blindRatings: boolean;
    minRatingsToShow: number;
    autoConfirmReceiptHours: number;
    dispute: { openWindowHours: number; respondHours: number; escalateHours: number; decideHours: number };
    compensationCapBp: number;
    credit: { enabled: boolean; maxByLevel: Record<RestaurantLevel, number>; termsDays: Record<RestaurantLevel, number>; purchaseFactor: number; roundToEgp: number; bounceFreezeDays: number };
    penaltySource: "logistics_terms" | "manual";
  };
  portal: { loginMethod: "otp" | "password"; sessionDays: number; showRankPercentile: boolean; payoutMinAmountEgp: number; docUploadSelfService: boolean; nextActionsMax: number };
  admin: { funnelRangeDays: number; queueAlertOverdue: number; riskAlertMin: number; dupBankAction: "flag" | "block"; ratingReciprocalMin: number; ratingBurstMin: number; collusionMinShare: number; collusionMinTxns: number; exportPii: boolean; auditRetentionDays: number; policyChangeNeedsTwo: boolean };
  smart: { riskModel: "rules_v1"; churnHorizonDays: number; churnAlertMin: number; nudgesEnabled: boolean; nudgeChannels: ("whatsapp" | "sms" | "push")[]; nudgesMaxPerWeek: number; quietHours: { from: string; to: string }; suggestTier: boolean; reviewerHints: boolean; settlementSuggest: boolean };
}

/* ───────── the whole local state ───────── */

export interface PartnersState {
  version: 1;
  policy: PlatformPolicy;
  applications: PartnerApplication[];
  partners: Partner[];
  txns: TrustTxn[];
  escrows: Escrow[];
  disputes: TrustDispute[];
  ledger: LedgerEntry[];
  ratings: TrustRating[];
  flags: RiskFlag[];
  audit: AuditEntry[];
  seq: number;
}

/* ───────── storage on the shared data layer (collection `partnerDocs`, table partner_docs, 0161) ───────── */

/** one row per entity of PartnersState; `data` holds the entity as the app writes it */
export const PARTNER_DOC_KINDS = ["application", "partner", "review", "dispute", "escrow", "ledger", "rating", "flag", "appeal", "policy", "audit", "txn", "meta"] as const;
export type PartnerDocKind = (typeof PARTNER_DOC_KINDS)[number];
export interface PartnerDocRow {
  id: string;
  createdAt: string;
  updatedAt: string;
  /** the partner organisation the row belongs to (RLS): partner id, restaurant id for restaurants, application id; nil uuid = platform */
  orgId: string;
  branchId: string | null;
  kind: PartnerDocKind;
  partnerKind: PartnerKind | null;
  code: string;
  name: string;
  status: string;
  data: Record<string, unknown>;
  createdBy?: string | null;
}
