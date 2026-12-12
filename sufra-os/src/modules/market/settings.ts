/**
 * Every setting of السوق, grouped by the owner's ten headlines (docs/spec/market.md). One registry drives the settings
 * screens (restaurant, branch, supplier, platform) and the logic (`pref(values, key)`); open owner decisions are settings
 * with a default, never blockers.
 *
 * Scope: platform (Sufra, market_settings.values) · org (the restaurant, market_prefs.values) · branch (the branch's rule
 * values under `branch:<id>:<key>` in market_prefs) · supplier (market_suppliers.prefs).
 */
import type { Localized } from "@/data/types";

export type SettingType = "bool" | "number" | "money" | "select" | "text" | "time";
export type SettingScope = "platform" | "org" | "branch" | "supplier";
export interface SettingDef {
  key: string;
  headline: number;
  label: Localized;
  type: SettingType;
  def: string | number | boolean;
  scope: SettingScope;
  options?: { value: string; label: Localized }[];
  help?: Localized;
  min?: number;
  max?: number;
}

export const HEADLINES: Record<number, Localized> = {
  1: { ar: "طلب عروض أسعار (RFQ)", en: "RFQ order lists" },
  2: { ar: "اكتشاف الموردين ومناطق التوصيل", en: "Supplier discovery & delivery zones" },
  3: { ar: "عروض لكل صنف وعروض جزئية", en: "Per-item & partial bids" },
  4: { ar: "الترسية والتفاوض وجولات العروض", en: "Award, split, counter-offers, re-bids" },
  5: { ar: "مواعيد التوصيل", en: "Delivery windows" },
  6: { ar: "الترتيب والمفاضلة", en: "Ranking modes" },
  7: { ar: "كتالوج السوق والسلة", en: "Catalogue search, cart & reorder" },
  8: { ar: "الفواتير والاستلام والمدفوعات", en: "Invoices, GRN, receipts & payments" },
  9: { ar: "التوريد لأكتر من فرع", en: "Multi-branch sourcing" },
  10: { ar: "مساحة المورد", en: "Supplier workspace" },
};

const b = (key: string, headline: number, ar: string, en: string, def: boolean, scope: SettingScope = "org", help?: [string, string]): SettingDef => ({ key, headline, label: { ar, en }, type: "bool", def, scope, ...(help ? { help: { ar: help[0], en: help[1] } } : {}) });
const n = (key: string, headline: number, ar: string, en: string, def: number, scope: SettingScope = "org", min = 0, max = 100_000): SettingDef => ({ key, headline, label: { ar, en }, type: "number", def, scope, min, max });
const m = (key: string, headline: number, ar: string, en: string, defEgp: number, scope: SettingScope = "org"): SettingDef => ({ key, headline, label: { ar, en }, type: "money", def: defEgp, scope });
const t = (key: string, headline: number, ar: string, en: string, def: string, scope: SettingScope = "org", type: "text" | "time" = "text"): SettingDef => ({ key, headline, label: { ar, en }, type, def, scope });
const s = (key: string, headline: number, ar: string, en: string, def: string, options: [string, string, string][], scope: SettingScope = "org"): SettingDef => ({ key, headline, label: { ar, en }, type: "select", def, scope, options: options.map(([value, a, e]) => ({ value, label: { ar: a, en: e } })) });

export const SETTINGS: SettingDef[] = [
  // 1 — RFQ
  n("rfq.defaultHours", 1, "مدة استقبال العروض (ساعة)", "Bidding window (hours)", 24, "org", 1, 336),
  s("rfq.defaultMode", 1, "نوع المناقصة", "Bidding mode", "sealed", [["sealed", "مظروف مغلق لحد الميعاد", "Sealed until deadline"], ["open", "مزاد مفتوح (الترتيب بس)", "Open (rank only)"]]),
  s("rfq.defaultVisibility", 1, "مين يشوف الطلب", "Who sees the RFQ", "zone", [["nearby", "الموردين القريبين", "Nearby"], ["zone", "اللي بيوصلوا لمنطقتي", "Delivery-zone match"], ["all", "كل الموردين", "All"], ["invited", "موردين بدعوة", "Invited only"]]),
  n("rfq.nearbyKm", 1, "نطاق «قريب» (كم)", "\"Nearby\" radius (km)", 15, "org", 1, 200),
  t("rfq.units", 1, "الوحدات المتاحة", "Units offered", "كيلو,جرام,لتر,قطعة,فرخة,كيس,كرتونة,شيكارة,قفص,جركن,صفيحة,ربطة,طبق,علبة"),
  n("rfq.maxLines", 1, "أقصى عدد أصناف في الطلب", "Max lines per RFQ", 60, "org", 1, 500),
  b("rfq.requireTargetPrice", 1, "السعر المستهدف إجباري", "Target price required", false),
  b("rfq.allowPhotos", 1, "إرفاق صور بالطلب", "Photos on RFQs", true),
  n("rfq.minBidsWarn", 1, "نبهني لو العروض أقل من", "Warn when bids are fewer than", 2, "org", 0, 20),
  b("rfq.autoClose", 1, "اقفل الطلب تلقائيًا عند الميعاد", "Auto-close at the deadline", true),
  b("rfq.showBudget", 1, "اعرض الميزانية للموردين", "Show budget to suppliers", false),
  b("rfq.notifyWhatsApp", 1, "ابعت الطلب للموردين واتساب", "Send RFQs to suppliers on WhatsApp", true),
  // 2 — discovery & zones
  s("discovery.matchMode", 2, "مطابقة المنطقة", "Zone matching", "both", [["areas", "المناطق المسجلة", "Areas list"], ["radius", "نصف قطر من المخزن", "Radius from depot"], ["both", "الاتنين", "Both"]], "platform"),
  n("discovery.maxKm", 2, "أبعد مسافة مورد (كم)", "Farthest supplier (km)", 60, "org", 1, 500),
  b("discovery.showFar", 2, "اعرض الموردين البعاد (استلام من عندهم)", "Show far suppliers (pickup)", true),
  b("discovery.verifiedOnly", 2, "موردين موثقين بس", "Verified suppliers only", true),
  n("discovery.roadFactor", 2, "معامل الطريق", "Road factor", 1.35, "platform", 1, 3),
  n("discovery.speedKmh", 2, "متوسط السرعة (كم/س)", "Average speed (km/h)", 25, "platform", 5, 100),
  n("discovery.loadMinutes", 2, "وقت التحميل (دقيقة)", "Loading time (min)", 20, "platform", 0, 240),
  b("discovery.showDistance", 2, "اعرض المسافة", "Show distance", true),
  n("discovery.newBoostDays", 2, "إبراز المورد الجديد (يوم)", "New-supplier boost (days)", 30, "platform", 0, 365),
  n("discovery.zoneRadiusKm", 2, "نصف قطر التوصيل الافتراضي (كم)", "Default delivery radius (km)", 20, "supplier", 0, 300),
  // 3 — bids
  b("bid.allowPartial", 3, "عروض جزئية مسموحة", "Partial bids allowed", true),
  n("bid.minLines", 3, "أقل عدد أصناف آخدها", "Minimum lines I take", 1, "supplier", 1, 100),
  m("bid.minValue", 3, "أقل قيمة آخدها (ج.م)", "Minimum value I take (EGP)", 0, "supplier"),
  n("bid.validityHours", 3, "صلاحية العرض (ساعة)", "Bid validity (hours)", 48, "supplier", 1, 720),
  n("bid.maxRevisions", 3, "أقصى تعديلات على العرض", "Max bid revisions", 3, "platform", 0, 20),
  b("bid.requireBrand", 3, "الماركة/الدرجة إجبارية في العرض", "Brand/grade required", false),
  b("bid.allowAlternatives", 3, "بدائل مسموحة", "Alternatives allowed", true),
  b("bid.vatInclusiveView", 3, "اعرض الأسعار شامل الضريبة", "Show prices incl. VAT", false),
  b("bid.withdraw", 3, "سحب العرض قبل الميعاد", "Withdraw before deadline", true, "platform"),
  b("bid.lateAccepted", 3, "قبول عروض متأخرة", "Accept late bids", false),
  // 4 — award
  b("award.allowSplit", 4, "ترسية مقسمة على أكتر من مورد", "Split awards", true),
  n("award.maxSuppliers", 4, "أقصى عدد موردين في الترسية", "Max suppliers per award", 4, "org", 1, 12),
  s("award.objective", 4, "الترسية التلقائية على أساس", "Auto-award objective", "weighted", [["price", "الأرخص", "Cheapest"], ["weighted", "التقييم المرجح", "Weighted score"]]),
  b("award.honourMinimums", 4, "احترم حد المورد الأدنى", "Honour supplier minimums", true),
  n("award.counterRounds", 4, "جولات التفاوض", "Counter-offer rounds", 1, "org", 0, 5),
  n("award.counterHintPct", 4, "اقتراح التخفيض في التفاوض (%)", "Counter suggestion (%)", 5, "org", 0, 50),
  n("award.rebidHours", 4, "مدة جولة إعادة التسعير (ساعة)", "Re-bid round (hours)", 6, "org", 1, 72),
  b("award.notifyLosers", 4, "بلغ العروض الخسرانة", "Notify losing bids", true),
  m("award.approvalAbove", 4, "موافقة على ترسية فوق (ج.م)", "Approval for awards above (EGP)", 20000),
  n("award.splitPenaltyPct", 4, "تكلفة كل مورد زيادة (%)", "Cost of each extra supplier (%)", 1, "org", 0, 20),
  b("award.reasonIfNotCheapest", 4, "سبب لو مش الأرخص", "Reason when not the cheapest", true),
  // 5 — delivery windows
  b("delivery.asap", 5, "توصيل في أسرع وقت", "ASAP delivery", true),
  t("delivery.todayWindow", 5, "فترة النهارده", "Today window", "16:00-18:00"),
  s("delivery.defaultSlot", 5, "الميعاد الافتراضي", "Default slot", "tomorrow", [["asap", "أسرع وقت", "ASAP"], ["today", "النهارده", "Today"], ["tomorrow", "بكرة", "Tomorrow"], ["scheduled", "ميعاد محدد", "Scheduled"]]),
  b("delivery.recurring", 5, "طلبات متكررة", "Recurring orders", true),
  t("delivery.recurringDays", 5, "أيام التكرار الافتراضية", "Default recurring days", "0,3"),
  t("delivery.receiveFrom", 5, "استلام من الساعة", "Receiving from", "08:00", "branch", "time"),
  t("delivery.receiveTo", 5, "استلام لحد الساعة", "Receiving until", "20:00", "branch", "time"),
  n("delivery.prepMinutes", 5, "وقت التجهيز عند المورد (دقيقة)", "Supplier prep (min)", 45, "platform", 0, 600),
  n("delivery.lateAlertMinutes", 5, "تنبيه التأخير بعد (دقيقة)", "Late alert after (min)", 30, "org", 5, 600),
  b("delivery.noFriday", 5, "ممنوع الاستلام يوم الجمعة", "No receiving on Fridays", false, "branch"),
  b("delivery.sameDay", 5, "توصيل في نفس اليوم", "Same-day delivery", true, "supplier"),
  // 6 — ranking
  s("rank.mode", 6, "الترتيب الافتراضي", "Default ranking", "best", [["best", "الأفضل إجمالًا", "Best overall"], ["price", "الأرخص", "Cheapest"], ["eta", "الأسرع", "Fastest"], ["rating", "الأعلى تقييمًا", "Best rated"]]),
  n("rank.wPrice", 6, "وزن السعر", "Weight: price", 40, "org", 0, 100),
  n("rank.wSpeed", 6, "وزن السرعة", "Weight: speed", 20, "org", 0, 100),
  n("rank.wQuality", 6, "وزن الجودة", "Weight: quality", 20, "org", 0, 100),
  n("rank.wRating", 6, "وزن التقييم", "Weight: rating", 20, "org", 0, 100),
  n("rank.wCoverage", 6, "وزن تغطية الأصناف", "Weight: line coverage", 10, "org", 0, 100),
  b("rank.preferredFirst", 6, "الموردين المفضلين الأول", "Preferred suppliers first", true),
  n("rank.ratingMinCount", 6, "أقل عدد تقييمات للثقة", "Ratings before trusting the average", 3, "platform", 0, 50),
  n("rank.priorRating", 6, "التقييم المبدئي", "Prior rating", 4, "platform", 1, 5),
  n("rank.distanceBandKm", 6, "شرائح المسافة (كم)", "Distance band (km)", 3, "org", 1, 50),
  n("rank.minRating", 6, "أقل تقييم يظهر", "Minimum rating shown", 0, "org", 0, 5),
  // 7 — catalogue
  b("catalog.perKilo", 7, "سعر الكيلو/اللتر للمقارنة", "Price per kg/L", true),
  s("catalog.sort", 7, "ترتيب النتائج", "Result order", "best", [["best", "الأنسب", "Best match"], ["price", "السعر", "Price"], ["eta", "أسرع توصيل", "Fastest"], ["rating", "التقييم", "Rating"]]),
  n("catalog.pageSize", 7, "عدد النتائج في الصفحة", "Results per page", 24, "org", 6, 200),
  b("catalog.showOutOfStock", 7, "اعرض غير المتوفر", "Show out-of-stock", false),
  t("catalog.synonyms", 7, "مرادفات إضافية (كلمة=كلمة)", "Extra synonyms (word=word)", "قوطة=طماطم"),
  n("catalog.reorderDays", 7, "إعادة الطلب من آخر (يوم)", "Reorder from last (days)", 30, "org", 1, 365),
  b("catalog.promos", 7, "اعرض العروض المميزة", "Show featured offers", true),
  n("catalog.anomalyPct", 7, "تنبيه لو السعر أعلى من المؤشر بـ (%)", "Alert when price is above the index by (%)", 15, "org", 1, 200),
  b("catalog.compareLastPaid", 7, "قارن بآخر سعر دفعته", "Compare with last price paid", true),
  b("catalog.groupByProduct", 7, "جمع العروض تحت المنتج", "Group offers by product", true),
  // 8 — invoices, GRN, receipts, payments
  b("fin.autoInvoice", 8, "فاتورة المورد تتعمل تلقائي من الاستلام", "Supplier invoice from the GRN", true),
  s("fin.defaultPayment", 8, "طريقة الدفع الافتراضية", "Default payment", "credit", [["cod", "كاش عند الاستلام", "Cash on delivery"], ["credit", "آجل", "Credit"], ["online", "أونلاين عن طريق سُفرة", "Online via Sufra"]]),
  b("fin.qcRequired", 8, "الفحص إجباري عند الاستلام", "QC required on receiving", true),
  n("fin.shortageTolerancePct", 8, "سماحية النقص (%)", "Shortage tolerance (%)", 2, "org", 0, 50),
  b("fin.autoDispute", 8, "شكوى تلقائية للنقص والتالف", "Auto-dispute shortages & damage", true),
  b("fin.creditNoteOnReturn", 8, "إشعار دائن مع المرتجع", "Credit note with returns", true),
  t("fin.invoicePrefix", 8, "بادئة فاتورة المورد", "Invoice prefix", "MI-"),
  t("fin.grnPrefix", 8, "بادئة إذن الاستلام", "GRN prefix", "GRN-"),
  t("fin.receiptPrefix", 8, "بادئة سند القبض", "Receipt prefix", "RC-"),
  n("fin.withholdBp", 8, "خصم من المنبع (نقطة أساس)", "Withholding (bp)", 0, "org", 0, 1000),
  n("fin.closeAfterDays", 8, "اقفل الطلب المدفوع بعد (يوم)", "Close paid orders after (days)", 7, "org", 0, 90),
  // 9 — multi-branch
  b("branch.transferFirst", 9, "اقترح تحويل داخلي قبل الشراء", "Suggest an internal transfer first", true),
  b("branch.consolidate", 9, "تجميع طلبات الفروع", "Consolidate branches' needs", true),
  s("branch.deliverTo", 9, "التوصيل في الطلب المجمع", "Consolidated delivery", "per_branch", [["per_branch", "لكل فرع", "Per branch"], ["central", "للمخزن المركزي", "Central warehouse"]]),
  t("branch.cutoff", 9, "آخر ميعاد طلب للفرع", "Branch order cut-off", "14:00", "branch", "time"),
  b("branch.seeOtherBranches", 9, "الفرع يشوف مخزون الفروع التانية", "Branch sees other branches' stock", true),
  // approval chains, budgets (and their hard stop), central warehouse and transfer radius are the Branches team's
  // settings (الفروع ← التوريد والتحويلات); these only decide how the market uses them
  b("branch.useBudgets", 9, "راجع ميزانية الفرع (من الفروع) قبل الطلب", "Check the branch budget (from Branches) before ordering", true),
  s("branch.budgetScope", 9, "الطلب يتحسب على", "An order counts against", "category", [["category", "ميزانية الصنف ثم الفرع", "Category budget, then branch"], ["*", "ميزانية الفرع كلها", "Whole branch budget"]]),
  b("branch.approvalWithoutPerm", 9, "طلب من غير صلاحية شراء يروح للموافقة", "Orders by staff without purchasing permission go for approval", true),
  b("branch.nearestHub", 9, "الطلب المجمّع يروح لأقرب مخزن مركزي (من الفروع)", "Consolidated orders go to the nearest hub (from Branches)", true),
  b("branch.showInternalSources", 9, "اعرض مصادر التوريد الداخلية قبل الموردين", "Show internal sources before suppliers", true),
  // 10 — supplier workspace
  b("sup.autoConfirm", 10, "تأكيد الطلبات تلقائي", "Auto-confirm orders", false, "supplier"),
  n("sup.ordersPerDay", 10, "أقصى طلبات في اليوم", "Max orders per day", 40, "supplier", 1, 10_000),
  n("sup.lowStock", 10, "تنبيه نقص المخزون (عبوة)", "Low-stock alert (packs)", 10, "supplier", 0, 10_000),
  n("sup.bidReminderHours", 10, "فكرني قبل ميعاد الطلب (ساعة)", "Remind me before RFQ deadline (h)", 2, "supplier", 0, 72),
  s("sup.payoutSchedule", 10, "مواعيد التحويل", "Payout schedule", "weekly", [["weekly", "أسبوعي", "Weekly"], ["biweekly", "كل أسبوعين", "Every 2 weeks"], ["monthly", "شهري", "Monthly"]], "supplier"),
  s("sup.payoutMethod", 10, "طريقة التحويل", "Payout method", "bank", [["bank", "حساب بنكي", "Bank"], ["instapay", "إنستاباي", "InstaPay"], ["wallet", "محفظة", "Wallet"]], "supplier"),
  b("sup.winProbability", 10, "اعرض فرصة الفوز بالعرض", "Show win probability", true, "supplier"),
  b("sup.featured", 10, "ظهور مميز في السوق", "Featured placement", false, "supplier"),
  b("sup.tierPricing", 10, "أسعار بالكمية", "Quantity tiers", true, "supplier"),
  b("sup.rejectOutOfZone", 10, "ارفض الطلبات برة المنطقة", "Reject out-of-zone orders", true, "supplier"),
  s("sup.delivery", 10, "طريقة التوصيل الافتراضية", "Default delivery", "supplier", [["supplier", "عربياتي", "Own fleet"], ["sufra", "لوجستيات سُفرة", "Sufra logistics"], ["pickup", "استلام من المخزن", "Pickup"]], "supplier"),
  // platform money knobs (headline 10: payouts)
  n("platform.collectionBp", 10, "رسوم التحصيل (نقطة أساس)", "Collection fee (bp)", 150, "platform", 0, 2000),
  n("platform.feeVatBp", 10, "ضريبة رسوم سُفرة (نقطة أساس)", "VAT on Sufra fees (bp)", 1400, "platform", 0, 3000),
  // trust (Partners & Trust standing: status, tier, probation, restaurant credit, escrow)
  m("trust.probationMaxOrder", 2, "أقصى قيمة طلب لمورد تحت التجربة (ج.م)", "Max order for a probation supplier (EGP)", 10000, "platform"),
  n("trust.probationMaxOpen", 2, "أقصى طلبات مفتوحة لمورد تحت التجربة", "Max open orders for a probation supplier", 3, "platform", 0, 100),
  b("trust.tierInRanking", 6, "درجة الشريك (ذهبي / معتمد / تجربة) تدخل في الأفضل إجمالًا", "Partner tier counts in best overall", true, "platform"),
  b("trust.partnersCredit", 8, "الشراء الآجل في حدود ائتمان المطعم من الشركاء", "Pay-later within the restaurant's Partners credit limit", true, "platform"),
];

export const settingByKey = new Map(SETTINGS.map((d) => [d.key, d]));

/** a setting's value from stored values (branch values override org under `branch:<id>:<key>`) */
export function pref<T extends string | number | boolean>(values: Record<string, unknown> | null | undefined, key: string, branchId?: string | null): T {
  const d = settingByKey.get(key);
  if (!d) throw new Error(`unknown market setting ${key}`);
  const v = (branchId && values?.[`branch:${branchId}:${key}`] !== undefined ? values?.[`branch:${branchId}:${key}`] : values?.[key]) ?? d.def;
  if (d.type === "bool") return (v === true || v === "true") as T;
  if (d.type === "number" || d.type === "money") return Number(v) as T;
  return String(v) as T;
}

export const settingsPerHeadline = () => Object.fromEntries(Object.keys(HEADLINES).map((h) => [h, SETTINGS.filter((d) => d.headline === Number(h)).length]));
