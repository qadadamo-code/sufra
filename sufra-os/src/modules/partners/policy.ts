/**
 * Partner policy: the defaults of every setting in docs/spec/partners-trust.md, labels, and the policy validator.
 * Pure — no React, no storage.
 */
import type { Localized } from "@/data/types";
import type { DocSlot, FleetTier, KindPolicy, KpiThresholds, PartnerKind, PartnerStatus, PartnerTier, PlatformPolicy, ProbationCaps, RejectReason, RestaurantLevel, ScorePart } from "@/data/partnerTypes";
import { FLEET_TIERS, RESTAURANT_LEVELS } from "@/data/partnerTypes";
import { major } from "@/lib/money";

export const KIND_LABEL: Record<PartnerKind, Localized> = {
  supplier: { ar: "مورّد", en: "Supplier" },
  shipping_company: { ar: "شركة شحن", en: "Shipping company" },
  delivery_company: { ar: "شركة دليفري", en: "Delivery company" },
  driver: { ar: "سوّاق مستقل", en: "Independent driver" },
  restaurant: { ar: "مطعم", en: "Restaurant" },
};

export const KIND_BLURB: Record<PartnerKind, Localized> = {
  supplier: { ar: "بتبيع خامات أو مستلزمات للمطاعم", en: "You sell ingredients or supplies to restaurants" },
  shipping_company: { ar: "عندك أسطول بينقل بضاعة الموردين للمطاعم", en: "Your fleet moves supplier goods to restaurants" },
  delivery_company: { ar: "عندك طيارين بيوصّلوا طلبات الزباين", en: "Your riders deliver customer orders" },
  driver: { ar: "بتشتغل لوحدك بموتوسيكل أو عربية", en: "You work on your own with a bike or a car" },
  restaurant: { ar: "مطعم أو كافيه عايز يشتري ويبيع على سُفرة", en: "A restaurant or café buying and selling on Sufra" },
};

export const STATUS_LABEL: Record<PartnerStatus, Localized> = {
  draft: { ar: "مسودة", en: "Draft" },
  submitted: { ar: "اتبعت", en: "Submitted" },
  under_review: { ar: "تحت المراجعة", en: "Under review" },
  info_requested: { ar: "مطلوب بيانات", en: "Info requested" },
  rejected: { ar: "مرفوض", en: "Rejected" },
  withdrawn: { ar: "منسحب", en: "Withdrawn" },
  active: { ar: "نشط", en: "Active" },
  suspended: { ar: "موقوف", en: "Suspended" },
  banned: { ar: "محظور", en: "Banned" },
};

export const TIER_LABEL: Record<PartnerTier, Localized> = {
  probation: { ar: "تحت التجربة", en: "Probation" },
  approved: { ar: "معتمد", en: "Approved" },
  gold: { ar: "ذهبي", en: "Gold" },
  trial: { ar: "تجريبي", en: "Trial" },
  verified: { ar: "موثّق", en: "Verified" },
  partner: { ar: "شريك", en: "Partner" },
  chain: { ar: "سلسلة", en: "Chain" },
};

export const SLOT_LABEL: Record<DocSlot, Localized> = {
  national_id_front: { ar: "البطاقة (وش)", en: "National ID (front)" },
  national_id_back: { ar: "البطاقة (ضهر)", en: "National ID (back)" },
  driving_licence: { ar: "رخصة القيادة", en: "Driving licence" },
  vehicle_licence: { ar: "رخصة المركبة", en: "Vehicle licence" },
  criminal_record: { ar: "فيش وتشبيه", en: "Criminal record certificate" },
  photo: { ar: "صورة شخصية", en: "Personal photo" },
  commercial_registry: { ar: "السجل التجاري", en: "Commercial registry" },
  tax_card: { ar: "البطاقة الضريبية", en: "Tax card" },
  health_certificate: { ar: "شهادة صحية", en: "Health certificate" },
  food_safety_cert: { ar: "شهادة سلامة الغذاء", en: "Food safety certificate" },
  insurance: { ar: "وثيقة التأمين", en: "Insurance policy" },
  bank_letter: { ar: "خطاب البنك", en: "Bank letter" },
  fleet_list: { ar: "كشف الأسطول", en: "Fleet list" },
  operating_licence: { ar: "رخصة التشغيل / المحل", en: "Operating licence" },
};

/** slots whose expiry date is mandatory */
export const EXPIRING_SLOTS: DocSlot[] = ["national_id_front", "driving_licence", "vehicle_licence", "criminal_record", "health_certificate", "food_safety_cert", "insurance", "operating_licence", "tax_card"];

export const tiersOf = (kind: PartnerKind): readonly PartnerTier[] => (kind === "restaurant" ? RESTAURANT_LEVELS : FLEET_TIERS);
export const firstTier = (kind: PartnerKind): PartnerTier => (kind === "restaurant" ? "trial" : "probation");
export const isFleetTier = (t: PartnerTier): t is FleetTier => (FLEET_TIERS as readonly string[]).includes(t);
export const isRestaurantLevel = (t: PartnerTier): t is RestaurantLevel => (RESTAURANT_LEVELS as readonly string[]).includes(t);

const T = (onTimePct: number, cancelPct: number, rating: number, complaintsPer100: number, jobs: number, months: number): KpiThresholds => ({ onTimePct, cancelPct, rating, complaintsPer100, jobs, months });

/** probation caps by kind: a new partner starts small (restaurants use the trial level, not probation) */
const PROBATION_CAPS: Record<PartnerKind, ProbationCaps> = {
  supplier: { maxOrderValue: major(25_000), maxOpenOrders: 5 },
  shipping_company: { maxOrderValue: major(100_000), maxOpenOrders: 10 },
  delivery_company: { maxOrderValue: major(20_000), maxOpenOrders: 15 },
  driver: { maxOrderValue: major(5_000), maxOpenOrders: 2 },
  restaurant: { maxOrderValue: null, maxOpenOrders: null },
};

const WEIGHTS: Record<PartnerKind, Record<ScorePart, number>> = {
  supplier: { documents: 30, checks: 25, experience: 15, coverage: 10, capacity: 10, quiz: 0, references: 10 },
  shipping_company: { documents: 25, checks: 25, experience: 15, coverage: 10, capacity: 15, quiz: 0, references: 10 },
  delivery_company: { documents: 25, checks: 25, experience: 15, coverage: 10, capacity: 15, quiz: 0, references: 10 },
  driver: { documents: 30, checks: 25, experience: 10, coverage: 10, capacity: 5, quiz: 20, references: 0 },
  restaurant: { documents: 35, checks: 30, experience: 15, coverage: 0, capacity: 10, quiz: 0, references: 10 },
};

const DOCS: Record<PartnerKind, DocSlot[]> = {
  supplier: ["commercial_registry", "tax_card", "national_id_front", "health_certificate", "bank_letter"],
  shipping_company: ["commercial_registry", "tax_card", "operating_licence", "insurance", "fleet_list", "bank_letter"],
  delivery_company: ["commercial_registry", "tax_card", "operating_licence", "fleet_list", "bank_letter"],
  driver: ["national_id_front", "national_id_back", "driving_licence", "vehicle_licence", "criminal_record", "photo"],
  restaurant: ["commercial_registry", "tax_card", "operating_licence"],
};

function kindPolicy(kind: PartnerKind): KindPolicy {
  const driver = kind === "driver";
  const fleet = kind === "shipping_company" || kind === "delivery_company";
  return {
    apply: {
      enabled: true,
      requiredDocs: DOCS[kind],
      serviceAreaMode: "both",
      maxServiceRadiusKm: driver ? 15 : 40,
      requireOtp: true,
      bankRequired: kind !== "restaurant",
      walletAllowed: true,
      minVehicles: kind === "shipping_company" ? 2 : kind === "delivery_company" ? 3 : driver ? 1 : 0,
      quizPassPct: 80,
      quizRequired: driver,
    },
    review: {
      slaHours: driver ? 24 : 48,
      autoApprove: false,
      autoApproveMinScore: 80,
      autoApproveMaxRisk: 25,
      minScoreToApprove: 60,
      rejectCooldownDays: 30,
      rubricWeights: WEIGHTS[kind],
    },
    tiers: {
      probationDays: driver ? 14 : 30,
      probationMinJobs: 10,
      approvedMin: T(90, 5, 4.2, 3, 10, 0),
      goldMin: T(97, 2, 4.7, 1, fleet || driver ? 150 : 100, 3),
      warningsBeforeSuspend: 2,
      suspendDays: 7,
      expiredDocAction: "suspend",
      probationCaps: PROBATION_CAPS[kind],
    },
    trust: {
      receiptMethods: kind === "supplier" ? ["otp", "photo", "grn"] : ["otp", "photo"],
      escrowEnabled: kind === "supplier",
      releaseDelayHours: { probation: 24, approved: 0, gold: 0 },
    },
    portal: { showTierProgress: true, payoutSchedule: driver ? "daily" : "weekly" },
  };
}

export function defaultPolicy(now = "2026-12-01T00:00:00.000Z"): PlatformPolicy {
  return {
    version: 1,
    updatedAt: now,
    updatedBy: "system",
    kinds: {
      supplier: kindPolicy("supplier"),
      shipping_company: kindPolicy("shipping_company"),
      delivery_company: kindPolicy("delivery_company"),
      driver: kindPolicy("driver"),
      restaurant: kindPolicy("restaurant"),
    },
    apply: { draftTtlDays: 30, maxFileMb: 8, allowedMime: ["image/jpeg", "image/png", "image/webp", "application/pdf"], termsVersion: "2026-12-01", nudgeAfterHours: 24, criminalRecordMaxAgeDays: 90 },
    review: { fourEyesAboveRisk: 60, infoRequestTtlDays: 7, maxInfoRounds: 3, duplicateAction: "flag", geoMaxKmFromGovernorate: 60, autoAssign: "round_robin" },
    tiers: {
      reviewWindowDays: 30,
      demoteGraceDays: 14,
      warningTtlDays: 90,
      banAfterSuspensions: 3,
      appealWindowDays: 7,
      appealSlaHours: 72,
      docExpiryReminderDays: [30, 14, 3],
      expiredDocGraceDays: 7,
      restaurant: { verifiedAfterOrders: 3, partnerAfterMonths: 3, partnerMinPunctuality: 95, chainMinBranches: 3, demoteBelowPunctuality: 85 },
    },
    trust: {
      ratingWindowDays: 7,
      blindRatings: true,
      minRatingsToShow: 5,
      autoConfirmReceiptHours: 24,
      dispute: { openWindowHours: 48, respondHours: 24, escalateHours: 48, decideHours: 72 },
      compensationCapBp: 10_000,
      credit: {
        enabled: true,
        maxByLevel: { trial: 0, verified: 20_000, partner: 100_000, chain: 500_000 },
        termsDays: { trial: 0, verified: 14, partner: 30, chain: 45 },
        purchaseFactor: 0.5,
        roundToEgp: 500,
        bounceFreezeDays: 60,
      },
      penaltySource: "logistics_terms",
    },
    portal: { loginMethod: "otp", sessionDays: 30, showRankPercentile: true, payoutMinAmountEgp: 200, docUploadSelfService: true, nextActionsMax: 5 },
    admin: { funnelRangeDays: 30, queueAlertOverdue: 5, riskAlertMin: 70, dupBankAction: "flag", ratingReciprocalMin: 3, ratingBurstMin: 5, collusionMinShare: 0.6, collusionMinTxns: 10, exportPii: false, auditRetentionDays: 730, policyChangeNeedsTwo: true },
    smart: { riskModel: "rules_v1", churnHorizonDays: 30, churnAlertMin: 60, nudgesEnabled: true, nudgeChannels: ["whatsapp", "sms", "push"], nudgesMaxPerWeek: 3, quietHours: { from: "22:00", to: "09:00" }, suggestTier: true, reviewerHints: true, settlementSuggest: true },
  };
}

/** Problems with an edited policy (empty = valid). */
export function policyProblems(p: PlatformPolicy): Localized[] {
  const out: Localized[] = [];
  const pct = (n: number) => n >= 0 && n <= 100;
  for (const [kind, k] of Object.entries(p.kinds) as [PartnerKind, KindPolicy][]) {
    const name = KIND_LABEL[kind];
    const a = k.tiers.approvedMin;
    const g = k.tiers.goldMin;
    if (![a.onTimePct, a.cancelPct, g.onTimePct, g.cancelPct, k.apply.quizPassPct, k.review.autoApproveMinScore, k.review.autoApproveMaxRisk, k.review.minScoreToApprove].every(pct))
      out.push({ ar: `${name.ar}: نسبة خارج 0–100`, en: `${name.en}: a percentage outside 0–100` });
    if (g.onTimePct < a.onTimePct || g.rating < a.rating || g.cancelPct > a.cancelPct || g.complaintsPer100 > a.complaintsPer100)
      out.push({ ar: `${name.ar}: حدود الذهبي لازم تكون أعلى من المعتمد`, en: `${name.en}: gold thresholds must be stricter than approved` });
    if (a.rating < 0 || g.rating > 5) out.push({ ar: `${name.ar}: التقييم من 0 لـ 5`, en: `${name.en}: rating must be 0–5` });
    if (k.review.slaHours <= 0) out.push({ ar: `${name.ar}: مدة المراجعة لازم أكبر من صفر`, en: `${name.en}: review SLA must be positive` });
    if (k.review.autoApproveMinScore < k.review.minScoreToApprove)
      out.push({ ar: `${name.ar}: حد القبول التلقائي أقل من حد القبول`, en: `${name.en}: auto-approve score below the approval minimum` });
  }
  const d = p.trust.dispute;
  if (!(d.respondHours < d.escalateHours && d.escalateHours < d.decideHours)) out.push({ ar: "مواعيد النزاع لازم 24 < 48 < 72 بالترتيب", en: "Dispute clocks must increase: respond < escalate < decide" });
  const c = p.trust.credit.maxByLevel;
  if (!(c.trial <= c.verified && c.verified <= c.partner && c.partner <= c.chain)) out.push({ ar: "حدود الائتمان لازم تزيد مع المستوى", en: "Credit caps must increase with the level" });
  if (p.admin.collusionMinShare <= 0 || p.admin.collusionMinShare > 1) out.push({ ar: "نسبة التواطؤ بين 0 و 1", en: "Collusion share must be in (0, 1]" });
  return out;
}

/** Fill settings added after a stored policy was saved (stored rows are older than the code). */
export function withDefaults(stored: Partial<PlatformPolicy> | null | undefined): PlatformPolicy {
  const d = defaultPolicy();
  if (!stored) return d;
  const kinds = { ...d.kinds };
  for (const k of Object.keys(kinds) as PartnerKind[]) {
    const s = stored.kinds?.[k];
    if (s) {
      kinds[k] = { apply: { ...d.kinds[k].apply, ...s.apply }, review: { ...d.kinds[k].review, ...s.review }, tiers: { ...d.kinds[k].tiers, ...s.tiers, probationCaps: { ...d.kinds[k].tiers.probationCaps, ...s.tiers?.probationCaps } }, trust: { ...d.kinds[k].trust, ...s.trust }, portal: { ...d.kinds[k].portal, ...s.portal } };
      // a policy stored before GRN receipts existed (no probationCaps either): suppliers get the GRN method by default
      if (k === "supplier" && !s.tiers?.probationCaps && s.trust?.receiptMethods && !s.trust.receiptMethods.includes("grn")) kinds[k] = { ...kinds[k], trust: { ...kinds[k].trust, receiptMethods: [...kinds[k].trust.receiptMethods, "grn"] } };
    }
  }
  return {
    ...d,
    ...stored,
    kinds,
    apply: { ...d.apply, ...stored.apply },
    review: { ...d.review, ...stored.review },
    tiers: { ...d.tiers, ...stored.tiers, restaurant: { ...d.tiers.restaurant, ...stored.tiers?.restaurant } },
    trust: { ...d.trust, ...stored.trust, dispute: { ...d.trust.dispute, ...stored.trust?.dispute }, credit: { ...d.trust.credit, ...stored.trust?.credit } },
    portal: { ...d.portal, ...stored.portal },
    admin: { ...d.admin, ...stored.admin },
    smart: { ...d.smart, ...stored.smart },
  };
}

export const REJECT_LABEL: Record<RejectReason, Localized> = {
  docs_invalid: { ar: "مستندات غير سليمة", en: "Invalid documents" },
  docs_missing: { ar: "مستندات ناقصة", en: "Missing documents" },
  duplicate: { ar: "مسجّل قبل كده", en: "Already registered" },
  fraud_suspected: { ar: "اشتباه تلاعب", en: "Suspected fraud" },
  area_not_served: { ar: "المنطقة خارج التغطية", en: "Area not served" },
  fleet_too_small: { ar: "الأسطول صغير", en: "Fleet too small" },
  quiz_failed: { ar: "لم ينجح في الاختبار", en: "Quiz failed" },
  criminal_record: { ar: "الفيش غير نظيف", en: "Criminal record" },
  unverifiable: { ar: "بيانات مش ممكن نتأكد منها", en: "Unverifiable data" },
  other: { ar: "سبب آخر", en: "Other" },
};
