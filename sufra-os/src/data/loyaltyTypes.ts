/**
 * Loyalty & Growth (docs/spec/loyalty-growth.md): points engine with two networks, belonging tiers, loyalty cards &
 * stamp cards, gifts, in-app marketing and Sufra marketplace ads. Pure rules: src/modules/loyalty/*.ts.
 * restaurantId = org_id; branchId where it applies. Money is Units (src/lib/money), points are integers.
 */
import type { Units } from "@/lib/money";

export interface Loc {
  ar: string;
  en: string;
}

/* ───────────── 1. Points engine ───────────── */

export type NetworkMode = "restaurant" | "network" | "both";
export type Wallet = "restaurant" | "network";
export type PointsKind = "earn" | "bonus" | "redeem" | "expire" | "reverse" | "adjust";
export type EarnRuleTag = "spend" | "visit" | "item" | "daypart" | "birthday" | "first_order" | "referral" | "tier";

export interface ItemRule {
  id: string;
  targetType: "item" | "category";
  targetId: string;
  /** flat points per unit */
  points?: number;
  /** multiplier on that line's earn, bp (20000 = 2×) */
  multiplierBp?: number;
  active: boolean;
}

export interface DayPartRule {
  id: string;
  /** 0 = Sunday … 6 = Saturday (Cairo) */
  days: number[];
  from: string; // HH:mm
  to: string; // HH:mm (may be < from: past midnight)
  multiplierBp: number;
  active: boolean;
}

export interface PointsSettings {
  network: NetworkMode;
  earnPoints: number;
  earnSpend: Units;
  visitPoints: number;
  itemRules: ItemRule[];
  dayParts: DayPartRule[];
  birthdayMultiplierBp: number;
  birthdayWindowDays: number;
  firstOrderBonus: number;
  referralReferrerPoints: number;
  referralRefereePoints: number;
  referralMinSpend: Units;
  pointValue: Units;
  minRedeem: number;
  maxRedeemPctOfBill: number; // bp
  burnOrder: "restaurant_first" | "network_first";
  expiryMode: "rolling" | "inactivity" | "never";
  expiryMonths: number;
  expiryWarnDays: number;
  caps: { perTxn: number; perDay: number; perMonth: number };
  fraud: { maxEarnsPerDay: number; minMinutesBetween: number; maxSpendPerEarn: Units; adjustApprovalAbove: number };
  lockHours: { dine_in: number; delivery: number; online: number };
  excludedCategoryIds: string[];
}

export interface NetworkSettings {
  networkEarnPoints: number;
  networkEarnSpend: Units;
  networkPointValue: Units;
  networkFeeBp: number;
  settlementCadence: "weekly" | "monthly";
}

export interface PointsTxn {
  id: string;
  restaurantId: string;
  branchId: string | null;
  customerId: string;
  kind: PointsKind;
  wallet: Wallet;
  /** + earn/bonus, − redeem/expire/reverse */
  points: number;
  spend: Units;
  checkId: string | null;
  rule: EarnRuleTag | null;
  at: string;
  lockedUntil: string | null;
  expiresAt: string | null;
  /** reverse: which txn it undoes */
  ofTxnId: string | null;
  note: string;
}

export interface Reward {
  id: string;
  name: Loc;
  cost: number;
  kind: "free_item" | "amount" | "percent";
  /** amount: Units; percent: bp */
  value: number;
  itemId: string | null;
  stock: number | null;
  perCustomerLimit: number | null;
  tierIds: string[];
  active: boolean;
}

export interface NetworkMember {
  restaurantId: string;
  name: Loc;
  area: string;
  earn: boolean;
  burn: boolean;
  status: "invited" | "active" | "suspended";
  joinedAt: string;
}

export interface SettlementLine {
  restaurantId: string;
  period: string; // YYYY-MM
  earnedPoints: number;
  burnedPoints: number;
  /** what this place owes the pool for network points it issued */
  earnedFunding: Units;
  /** what the pool owes this place for network points spent there (before fee) */
  burnedValue: Units;
  fee: Units;
  /** + Sufra pays the restaurant, − restaurant pays Sufra */
  net: Units;
  status: "open" | "computed" | "invoiced" | "paid";
}

/* ───────────── 2. Tiers ───────────── */

export type TierId = "bronze" | "silver" | "gold" | "platinum";

export interface TierPerks {
  priorityBooking: boolean;
  /** free delivery above this spend (0 = always, null = off) */
  freeDeliveryMinSpend: Units | null;
  birthdayDish: boolean;
  surpriseGifts: boolean;
}

export interface TierDef {
  id: TierId;
  name: Loc;
  threshold: number;
  multiplierBp: number;
  color: string;
  perks: TierPerks;
}

export interface TierSettings {
  metric: "points" | "spend" | "visits";
  window: "rolling_12m" | "calendar_year" | "lifetime";
  reviewCadence: "monthly" | "quarterly";
  softLanding: boolean;
  graceDays: number;
  maxDropTiers: number;
  tiers: TierDef[];
  surpriseChancePct: number;
  surpriseMonthlyBudget: Units;
  streakFreezePerMonth: number;
  achievementsOn: boolean;
  nudgeAtPct: number;
}

export interface MemberTier {
  customerId: string;
  tierId: TierId;
  since: string;
  graceUntil: string | null;
  lastReviewAt: string | null;
  history: { at: string; from: TierId | null; to: TierId; reason: "upgrade" | "downgrade" | "grace" | "manual" }[];
}

/* ───────────── 3. Cards ───────────── */

export interface StampCardDef {
  id: string;
  name: Loc;
  itemIds: string[];
  categoryIds: string[];
  /** stamps to collect; the next one is free ("buy 9 get the 10th": required = 9) */
  required: number;
  rewardItemId: string | null;
  expiryDays: number;
  maxPerVisit: number;
  active: boolean;
}

export interface StampState {
  cardId: string;
  stamps: number;
  firstStampAt: string | null;
  rewardsIssued: number;
  rewardsUsed: number;
}

export interface CardSettings {
  numberPrefix: string;
  codeFormat: "qr" | "code128" | "pdf417";
  qrRotationSeconds: number;
  qrTolerance: number;
  appleWallet: boolean;
  googleWallet: boolean;
  cardColor: string;
  logoUrl: string | null;
  stampCards: StampCardDef[];
  lookupByPhone: boolean;
  otpAbove: number;
  maskDigits: number;
  physicalCards: boolean;
  walletPush: boolean;
}

export interface LoyaltyCard {
  id: string;
  restaurantId: string;
  customerId: string;
  number: string;
  status: "active" | "blocked" | "replaced";
  issuedAt: string;
  replacedBy: string | null;
  walletApple: "none" | "issued" | "installed";
  walletGoogle: "none" | "issued" | "installed";
}

/* ───────────── members (the loyalty view of a CRM customer) ───────────── */

export interface Member {
  id: string;
  restaurantId: string;
  name: string;
  phone: string;
  birthday: string | null;
  joinedAt: string;
  visits: { at: string; spend: Units; branchId: string; restaurantId: string; categories: string[]; rating?: number }[];
  consent: { whatsapp: boolean; sms: boolean; email: boolean; push: boolean };
  unsubscribed: string[];
  stamps: StampState[];
  birthdayUsedYear: number | null;
  /** past opens/clicks by Cairo hour (smart send time) */
  openHours: number[];
  referredBy: string | null;
  blocked: boolean;
}

/* ───────────── 4. Gifts ───────────── */

export interface GiftSettings {
  denominations: Units[];
  customMin: Units;
  customMax: Units;
  expiryMonths: number;
  allowTopUp: boolean;
  allowPartial: boolean;
  eGiftChannel: "whatsapp" | "sms" | "email";
  scheduleMaxDays: number;
  referralRefereeGift: Units;
  corporateMaxCodes: number;
  corporateTiers: { minQty: number; discountBp: number }[];
  breakage: "on_expiry" | "proportional";
  pinAbove: Units;
  maxPerPurchaserPerDay: number;
  networkRedeemable: boolean;
}

export type GiftLedgerKind = "issue" | "redeem" | "topup" | "refund" | "void" | "expire";

export interface GiftCardRow {
  code: string;
  restaurantId: string;
  initial: Units;
  balance: Units;
  status: "active" | "redeemed" | "expired" | "void";
  issuedAt: string;
  expiresAt: string | null;
  source: "pos" | "online" | "egift" | "corporate" | "referral";
  corporateOrderId: string | null;
  pin: string | null;
  purchaserPhone: string | null;
}

export interface GiftLedgerRow {
  id: string;
  restaurantId: string;
  branchId: string | null;
  code: string;
  kind: GiftLedgerKind;
  amount: Units;
  balanceAfter: Units;
  at: string;
  actorId: string | null;
}

export interface EGift {
  id: string;
  code: string;
  from: { name: string; phone: string };
  to: { name: string; phone: string };
  message: string;
  deliverAt: string;
  status: "scheduled" | "sent" | "opened" | "redeemed";
  link: string;
}

export interface CorporateOrder {
  id: string;
  restaurantId: string;
  company: string;
  taxId: string;
  qty: number;
  faceValue: Units;
  discountBp: number;
  price: Units;
  codes: string[];
  invoiceNo: string | null;
  status: "quote" | "paid" | "issued" | "cancelled";
  at: string;
}

/* ───────────── 5. Marketing ───────────── */

export type Channel = "whatsapp" | "push" | "sms" | "email";

export interface MarketingSettings {
  channels: Record<Channel, boolean>;
  costPerMessage: Record<Channel, Units>;
  maxPerWeek: number;
  maxPerMonth: number;
  minHoursBetween: number;
  quietFrom: string;
  quietTo: string;
  consentRequired: boolean;
  unsubscribeKeywords: string[];
  holdoutPct: number;
  autoWinnerAfterHours: number;
  winnerMetric: "redemptions" | "revenue" | "clicks";
  attributionWindowDays: number;
  winbackDays: number;
  birthdayDaysBefore: number;
  reviewAskHours: number;
  abandonedCartMinutes: number;
  sendTimeOptimization: boolean;
  maxAudienceWithoutApproval: number;
  grossMarginPct: number;
  smsSenderId: string;
}

export interface CampaignVariantDef {
  id: string;
  label: string;
  text: Loc;
  share: number;
}

export type GrowthCampaignStatus = "draft" | "awaiting_owner" | "scheduled" | "sending" | "sent" | "cancelled";

export interface AudienceDef {
  tierIds: TierId[];
  minVisits: number | null;
  lastVisitOlderThanDays: number | null;
  churnAbove: number | null;
}

export interface GrowthCampaign {
  id: string;
  restaurantId: string;
  name: string;
  audience: AudienceDef;
  channel: Channel;
  variants: CampaignVariantDef[];
  holdoutPct: number;
  scheduleAt: string | null;
  sendTimeOpt: boolean;
  offerRewardId: string | null;
  status: GrowthCampaignStatus;
  stats: { targeted: number; sent: number; excluded: number; clicked: number; converted: number; revenue: Units; cost: Units; holdoutRevenue: Units; holdoutSize: number };
  createdAt: string;
}

export interface CampaignSend {
  campaignId: string;
  customerId: string;
  variantId: string | null; // null = holdout
  channel: Channel;
  at: string;
  marketing: boolean;
}

export type JourneyTriggerKind = "winback" | "birthday" | "post_visit_review" | "abandoned_cart" | "welcome" | "tier_grace";

export interface JourneyDef {
  id: string;
  trigger: JourneyTriggerKind;
  name: Loc;
  enabled: boolean;
  channel: Channel;
  text: Loc;
  offerRewardId: string | null;
  stats: { sent: number; converted: number; revenue: Units };
}

/* ───────────── 6. Ads ───────────── */

export type AdPlacement = "search_top" | "home_banner" | "suggested";
export type AdStatus = "draft" | "pending_review" | "approved" | "rejected" | "live" | "paused" | "ended";

export interface AdsSettings {
  slots: Record<AdPlacement, number>;
  reserveCpc: Units;
  reserveCpb: Units;
  minQualityScore: number;
  qsWeights: { ctr: number; booking: number; rating: number; relevance: number };
  minDailyBudget: Units;
  approvalRequired: boolean;
  bannedWords: string[];
  headlineMax: number;
  invalidClickSeconds: number;
  maxClicksPerDevicePerDay: number;
  freqCapPerDevicePerDay: number;
  budgetAlertPct: number;
  vatBp: number;
  labelAr: string;
  labelEn: string;
}

export interface AdCampaign {
  id: string;
  restaurantId: string;
  restaurantName: Loc;
  slug: string;
  placement: AdPlacement;
  bidModel: "cpc" | "cpb";
  bid: Units;
  dailyBudget: Units;
  totalBudget: Units;
  pacing: "even" | "accelerated";
  targeting: { cities: string[]; areas: string[]; cuisines: string[] };
  creative: { headline: Loc; body: Loc; imageUrl: string | null };
  startsOn: string;
  endsOn: string;
  status: AdStatus;
  review: { by: string | null; at: string | null; note: string; violations: string[] };
  stats: { impressions: number; clicks: number; bookings: number; spend: Units; spentToday: Units };
  daily: { date: string; impressions: number; clicks: number; bookings: number; spend: Units }[];
  rating: number;
}

/* ───────────── the whole local state ───────────── */

export interface GrowthSettings {
  points: PointsSettings;
  network: NetworkSettings;
  tiers: TierSettings;
  cards: CardSettings;
  gifts: GiftSettings;
  marketing: MarketingSettings;
  ads: AdsSettings;
  smart: { enabled: boolean; churnHighAt: number; churnMediumAt: number; nboMaxCostPct: number; sendTimePrior: number; liftMinSample: number };
}

export interface GrowthState {
  restaurantId: string;
  settings: GrowthSettings;
  members: Member[];
  txns: PointsTxn[];
  tiers: MemberTier[];
  cards: LoyaltyCard[];
  rewards: Reward[];
  networkMembers: NetworkMember[];
  giftCards: GiftCardRow[];
  giftLedger: GiftLedgerRow[];
  eGifts: EGift[];
  corporate: CorporateOrder[];
  campaigns: GrowthCampaign[];
  sends: CampaignSend[];
  journeys: JourneyDef[];
  ads: AdCampaign[];
  audit: { at: string; actor: string; action: string; detail: string }[];
}

/* ───────────── storage on the shared data layer (collection `lgDocs`, table lg_docs, 0150) ───────────── */

/** What one lg_docs row holds. One row per domain record; `key` is the record's own id. */
export type LgDocKind =
  | "settings" | "member" | "txn" | "tier" | "card" | "reward" | "network_member"
  | "gift_card" | "gift_ledger" | "egift" | "corporate" | "campaign" | "send" | "journey" | "ad" | "audit";

export interface LgDoc {
  id: string;
  createdAt: string;
  updatedAt: string;
  restaurantId: string;
  kind: LgDocKind;
  key: string;
  /** mirrors data.status where the record has one (ads: the review gate reads this column) */
  status: string;
  customerId: string | null;
  data: Record<string, unknown>;
}
