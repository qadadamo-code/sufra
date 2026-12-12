/**
 * Logistics settings: one schema drives the settings screen, the defaults and the rules that read them.
 * Grouped by the owner's ten headlines (docs/spec/logistics.md). Stored as one lgx_docs row (kind "settings");
 * scope says who would own the value in production (platform / org / branch).
 * Money is Units, percentages are basis points.
 */
import type { Localized } from "@/data/types";
import { major } from "@/lib/money";

export type SettingType = "number" | "money" | "bp" | "bool" | "select" | "time";
export interface SettingDef {
  key: string;
  headline: Headline;
  label: Localized;
  hint?: Localized;
  type: SettingType;
  default: number | boolean | string;
  scope: "platform" | "org" | "branch";
  unit?: Localized;
  options?: { value: string; label: Localized }[];
  min?: number;
  max?: number;
}
export type Headline = "carriers" | "riders" | "trucks" | "mode" | "terms" | "tracking" | "dispatch" | "wallets" | "partners" | "branches";

export const HEADLINES: { id: Headline; n: number; label: Localized }[] = [
  { id: "carriers", n: 1, label: { ar: "شركات الشحن: المناطق والعربيات والأسعار", en: "Carriers: areas, vehicles, price cards" } },
  { id: "riders", n: 2, label: { ar: "طيارين للطلبات الصغيرة وتوصيل العملاء", en: "Riders for small orders & customer delivery" } },
  { id: "trucks", n: 3, label: { ar: "نقل وعربيات من المورد أو شركة الشحن", en: "Trucks from the supplier or a carrier" } },
  { id: "mode", n: 4, label: { ar: "المورد يختار طريقة التوصيل", en: "Supplier picks the delivery mode" } },
  { id: "terms", n: 5, label: { ar: "الشروط والأحكام والغرامات", en: "Terms, SLAs & penalties" } },
  { id: "tracking", n: 6, label: { ar: "التتبع وإثبات التسليم", en: "Tracking & proof of delivery" } },
  { id: "dispatch", n: 7, label: { ar: "التجميع والمسارات ورحلة العودة", en: "Batching, routes & backhaul" } },
  { id: "wallets", n: 8, label: { ar: "المحافظ والتسويات والتحصيل", en: "Wallets, settlements & COD" } },
  { id: "partners", n: 9, label: { ar: "شركات التوصيل لطلبات العملاء", en: "Delivery companies for customer orders" } },
  { id: "branches", n: 10, label: { ar: "الفروع: الاستلام والتسليم", en: "Branch-aware pickups & drops" } },
];

const L = (ar: string, en: string): Localized => ({ ar, en });
const EGP = L("ج", "EGP");
const MIN = L("دقيقة", "min");
const KM = L("كم", "km");
const KG = L("كجم", "kg");
const HRS = L("ساعة", "h");
const DAYS = L("يوم", "days");
const n = (headline: Headline, key: string, label: Localized, def: number, scope: SettingDef["scope"], unit?: Localized, hint?: Localized): SettingDef => ({ key, headline, label, type: "number", default: def, scope, unit, hint });
const m = (headline: Headline, key: string, label: Localized, egp: number, scope: SettingDef["scope"], hint?: Localized): SettingDef => ({ key, headline, label, type: "money", default: major(egp), scope, unit: EGP, hint });
const p = (headline: Headline, key: string, label: Localized, bp: number, scope: SettingDef["scope"], hint?: Localized): SettingDef => ({ key, headline, label, type: "bp", default: bp, scope, unit: L("٪", "%"), hint });
const b = (headline: Headline, key: string, label: Localized, def: boolean, scope: SettingDef["scope"], hint?: Localized): SettingDef => ({ key, headline, label, type: "bool", default: def, scope, hint });
const s = (headline: Headline, key: string, label: Localized, def: string, scope: SettingDef["scope"], options: [string, string, string][]): SettingDef => ({ key, headline, label, type: "select", default: def, scope, options: options.map(([value, ar, en]) => ({ value, label: L(ar, en) })) });
const tm = (headline: Headline, key: string, label: Localized, def: string, scope: SettingDef["scope"]): SettingDef => ({ key, headline, label, type: "time", default: def, scope });

export const SETTINGS: SettingDef[] = [
  // 1 carriers
  n("carriers", "carriers.volumetricDivisor", L("قاسم الوزن الحجمي", "Volumetric divisor"), 5000, "platform", undefined, L("كجم = سم³ ÷ القاسم", "kg = cm³ ÷ divisor")),
  n("carriers", "carriers.maxQuotes", L("أقصى عدد عروض تظهر", "Max quotes shown"), 6, "org"),
  n("carriers", "carriers.weightPrice", L("وزن السعر في الترتيب", "Ranking weight: price"), 40, "platform"),
  n("carriers", "carriers.weightSpeed", L("وزن السرعة في الترتيب", "Ranking weight: speed"), 25, "platform"),
  n("carriers", "carriers.weightOnTime", L("وزن الالتزام بالمواعيد", "Ranking weight: on-time"), 20, "platform"),
  n("carriers", "carriers.weightRating", L("وزن التقييم", "Ranking weight: rating"), 15, "platform"),
  b("carriers", "carriers.requireInsurance", L("التأمين على البضاعة إجباري للشحنات فوق الحد", "Insurance required above the threshold"), true, "platform"),
  m("carriers", "carriers.insureAbove", L("حد التأمين الإجباري", "Mandatory insurance above"), 20_000, "platform"),
  n("carriers", "carriers.priceCardReviewDays", L("مراجعة كارت الأسعار كل", "Review price cards every"), 90, "platform", DAYS),
  p("carriers", "carriers.fuelIndexBp", L("مؤشر الوقود على كل الأسعار", "Fuel index on all prices"), 0, "platform"),
  n("carriers", "carriers.suspendOnTimePct", L("إيقاف تلقائي لو الالتزام أقل من", "Auto-suspend if on-time below"), 80, "platform", L("٪", "%")),
  p("carriers", "carriers.suspendDamageBp", L("إيقاف تلقائي لو نسبة التلف أعلى من", "Auto-suspend if damage rate above"), 300, "platform"),
  n("carriers", "carriers.suspendMinRating", L("إيقاف تلقائي لو التقييم أقل من", "Auto-suspend if rating below"), 3.5, "platform"),
  n("carriers", "carriers.suspendMinShipments", L("أقل عدد شحنات قبل الحكم", "Min shipments before judging"), 10, "platform"),
  n("carriers", "carriers.scoreDays", L("فترة كارت الأداء", "Scorecard period"), 30, "platform", DAYS),
  // 2 riders
  n("riders", "riders.maxKg", L("أقصى وزن لطلب الطيار", "Max weight for a rider order"), 25, "platform", KG),
  m("riders", "riders.maxValue", L("أقصى قيمة بضاعة مع طيار", "Max goods value with a rider"), 5000, "platform"),
  n("riders", "riders.maxKm", L("أقصى مسافة للطيار", "Max rider distance"), 15, "platform", KM),
  n("riders", "riders.bikeBelowKg", L("موتوسيكل بس لو الوزن أقل من", "Motorbike only below"), 10, "platform", KG),
  b("riders", "riders.allowCar", L("مسموح بعربية ملاكي", "Cars allowed"), true, "platform"),
  n("riders", "riders.batchMax", L("أقصى طلبات مع الطيار في رحلة", "Max orders per rider trip"), 3, "org"),
  n("riders", "riders.handoverMin", L("وقت التسليم عند الباب", "Hand-over time at the door"), 5, "platform", MIN),
  n("riders", "riders.gpsSec", L("إرسال الموقع كل", "Send GPS every"), 15, "platform", L("ثانية", "s")),
  b("riders", "riders.requireOtp", L("كود التسليم إجباري للطلبات الصغيرة", "Delivery code required on small orders"), false, "org"),
  n("riders", "riders.offerRadiusKm", L("عرض الطلب على الطيارين في نطاق", "Offer to riders within"), 5, "platform", KM),
  // 3 trucks
  n("trucks", "trucks.minKg", L("نقل من وزن", "Truck from weight"), 500, "platform", KG),
  b("trucks", "trucks.allowSupplierTrucks", L("المورد يقدر يستخدم عربياته", "Suppliers may use their own trucks"), true, "platform"),
  n("trucks", "trucks.loadMinPerTon", L("وقت التحميل لكل طن", "Loading time per ton"), 20, "platform", MIN),
  n("trucks", "trucks.maxDrops", L("أقصى نقط تسليم في الرحلة", "Max drops per trip"), 8, "org"),
  b("trucks", "trucks.requireLoadPhoto", L("صورة التحميل إجبارية", "Loading photo required"), true, "platform"),
  m("trucks", "trucks.helperFee", L("أجرة العتال", "Helper (loader) fee"), 150, "platform"),
  b("trucks", "trucks.dayHire", L("تأجير باليوم متاح", "Day hire available"), true, "platform"),
  b("trucks", "trucks.tollsPassThrough", L("الكارتة على العميل", "Tolls passed through"), true, "platform"),
  b("trucks", "trucks.nightAllowed", L("نقل بالليل جوه المدن", "Night trucking inside cities"), false, "platform", L("قرارات المرور بتمنع النقل الثقيل في ساعات معينة", "Traffic rules restrict heavy trucks at some hours")),
  n("trucks", "trucks.maxDrivingHours", L("أقصى ساعات سواقة في اليوم", "Max driving hours a day"), 10, "platform", HRS),
  // 4 mode
  s("mode", "mode.default", L("الطريقة الافتراضية", "Default mode"), "carrier", "org", [["carrier", "شركة شحن", "Carrier"], ["self", "المورد يوصّل", "Supplier delivers"], ["restaurant_pickup", "المطعم يستلم", "Restaurant picks up"]]),
  b("mode", "mode.allowSelf", L("المورد يقدر يوصّل بنفسه", "Supplier may deliver itself"), true, "platform"),
  b("mode", "mode.allowPickup", L("المطعم يقدر يستلم بنفسه", "Restaurant may pick up"), true, "platform"),
  p("mode", "mode.pickupDiscountBp", L("خصم الاستلام من المورد", "Pickup discount"), 300, "org"),
  b("mode", "mode.selfNeedsVehicle", L("التوصيل الذاتي محتاج بيانات العربية والسواق", "Self delivery needs vehicle & driver"), true, "platform"),
  n("mode", "mode.lockAfterMin", L("الطريقة تتقفل بعد الحجز بـ", "Mode locks after booking by"), 30, "org", MIN),
  b("mode", "mode.restaurantCanAsk", L("المطعم يطلب استلام بنفسه", "Restaurant can ask to pick up"), true, "org"),
  n("mode", "mode.pickupHoldHours", L("البضاعة تستنى المطعم", "Goods held for the restaurant"), 24, "org", HRS),
  b("mode", "mode.rateSelfDelivery", L("تقييم توصيل المورد يظهر للعملاء", "Self-delivery rating shown publicly"), true, "platform"),
  s("mode", "mode.payer", L("مين يدفع الشحن افتراضي", "Who pays freight by default"), "supplier", "org", [["supplier", "المورد", "Supplier"], ["restaurant", "المطعم", "Restaurant"], ["split", "مناصفة", "Split"]]),
  // 5 terms
  b("terms", "terms.requireAcceptance", L("الحجز محتاج قبول الشروط", "Booking needs accepted terms"), true, "platform"),
  s("terms", "terms.method", L("طريقة القبول", "Acceptance method"), "checkbox", "platform", [["checkbox", "علامة صح", "Checkbox"], ["signature", "توقيع", "Signature"]]),
  b("terms", "terms.reaccept", L("نسخة جديدة تحتاج قبول جديد", "New version needs re-acceptance"), true, "platform"),
  n("terms", "terms.graceMin", L("مهلة السماح للتأخير", "Late grace period"), 15, "platform", MIN),
  p("terms", "terms.capBp", L("سقف الغرامة من الأجرة", "Penalty cap (of freight)"), 10_000, "platform"),
  m("terms", "terms.capAbs", L("سقف الغرامة بالمبلغ", "Penalty cap (amount)"), 1500, "platform"),
  n("terms", "terms.claimHours", L("مدة تقديم الشكوى", "Claim window"), 24, "platform", HRS),
  n("terms", "terms.responseHours", L("مهلة رد شركة الشحن", "Carrier response time"), 48, "platform", HRS),
  n("terms", "terms.forceMajeureHours", L("أقصى مدة قوة قاهرة", "Max force-majeure period"), 24, "platform", HRS),
  m("terms", "terms.waiverUpTo", L("المتضرر يتنازل لحد", "Victim may waive up to"), 1000, "platform"),
  b("terms", "terms.silenceAccepts", L("السكوت = قبول الشكوى", "Silence accepts the claim"), true, "platform"),
  // 6 tracking & POD
  b("tracking", "pod.requireOtp", L("كود التسليم إجباري", "Delivery code required"), true, "platform"),
  b("tracking", "pod.requirePhoto", L("صورة التسليم إجبارية", "Delivery photo required"), true, "platform"),
  b("tracking", "pod.requireSignature", L("توقيع المستلم إجباري", "Receiver signature required"), false, "org"),
  n("tracking", "pod.geofenceM", L("التسليم في نطاق", "Deliver within"), 250, "platform", L("متر", "m")),
  s("tracking", "pod.chilledReadings", L("قراءات الحرارة للمبرد", "Chilled temperature readings"), "pickup_drop_interval", "platform", [["pickup_drop", "استلام وتسليم", "Pickup & drop"], ["pickup_drop_interval", "استلام وتسليم وكل فترة", "Pickup, drop and every interval"]]),
  n("tracking", "pod.tempEveryMin", L("قراءة حرارة كل", "Temperature reading every"), 30, "platform", MIN),
  n("tracking", "pod.etaEveryMin", L("تحديث الوصول المتوقع كل", "Recompute ETA every"), 5, "platform", MIN),
  b("tracking", "pod.notifyOnWay", L("بلّغ المطعم لما الشحنة تتحرك", "Tell the restaurant when it leaves"), true, "org"),
  b("tracking", "pod.notifyDelivered", L("بلّغ المورد بالتسليم", "Tell the supplier on delivery"), true, "org"),
  b("tracking", "pod.shareLink", L("رابط تتبع للمطعم", "Tracking link for the restaurant"), true, "org"),
  n("tracking", "pod.trailDays", L("الاحتفاظ بمسار الـGPS", "Keep GPS trails for"), 90, "platform", DAYS),
  // 7 dispatch
  n("dispatch", "dispatch.batchRadiusKm", L("تجميع موردين في نطاق", "Batch suppliers within"), 5, "platform", KM),
  n("dispatch", "dispatch.maxSuppliers", L("أقصى موردين في رحلة", "Max suppliers per trip"), 4, "platform"),
  n("dispatch", "dispatch.slackMin", L("سماحية فترة التسليم في التخطيط", "Window slack in planning"), 30, "platform", MIN),
  n("dispatch", "dispatch.serviceMin", L("وقت كل نقطة", "Time per stop"), 15, "platform", MIN),
  n("dispatch", "dispatch.backhaulKm", L("رحلة العودة: نطاق البحث", "Backhaul search radius"), 12, "platform", KM),
  p("dispatch", "dispatch.backhaulDiscountBp", L("خصم رحلة العودة", "Backhaul discount"), 2500, "platform"),
  b("dispatch", "dispatch.autoConsolidate", L("جمّع الشحنات تلقائي", "Consolidate automatically"), true, "org"),
  n("dispatch", "dispatch.cutoffHour", L("آخر ميعاد لتخطيط بكرة", "Planning cut-off for tomorrow"), 18, "org", L("الساعة", "hour")),
  s("dispatch", "dispatch.optimise", L("التخطيط يهتم بـ", "Optimise for"), "time", "org", [["time", "أقل وقت", "Least time"], ["distance", "أقل مسافة", "Least distance"]]),
  b("dispatch", "dispatch.fromDepot", L("الرحلة تبدأ من مخزن المورد", "Trips start at the supplier's depot"), true, "org"),
  // 8 wallets
  p("wallets", "wallet.commissionBp", L("عمولة سُفرة على الحجز", "Sufra commission per booking"), 800, "platform"),
  s("wallets", "wallet.payoutCycle", L("دورة التحويل لشركات الشحن", "Carrier payout cycle"), "weekly", "platform", [["daily", "يومي", "Daily"], ["weekly", "أسبوعي", "Weekly"], ["monthly", "شهري", "Monthly"]]),
  m("wallets", "wallet.payoutMin", L("أقل مبلغ للتحويل", "Minimum payout"), 500, "platform"),
  n("wallets", "wallet.codRemitDays", L("تسليم التحصيل للمورد خلال", "Hand COD to the supplier within"), 2, "platform", DAYS),
  n("wallets", "wallet.codOverdueDays", L("تنبيه تحصيل متأخر بعد", "COD overdue alert after"), 3, "platform", DAYS),
  p("wallets", "wallet.claimHoldBp", L("حجز من المستحقات للشكاوى المفتوحة", "Hold back for open claims"), 500, "platform"),
  b("wallets", "wallet.postToBooks", L("قيد الشحن في حسابات المطعم", "Post freight to the restaurant's books"), true, "org"),
  p("wallets", "wallet.vatBp", L("ضريبة القيمة المضافة على الشحن", "VAT on freight"), 1400, "platform"),
  p("wallets", "wallet.withholdingBp", L("خصم من المنبع (تقديري)", "Withholding tax (estimate)"), 100, "platform", L("يراجعه المحاسب", "To be confirmed by the accountant")),
  b("wallets", "wallet.negativeBlocks", L("رصيد سالب يوقف الحجز الجديد", "Negative balance blocks new bookings"), true, "platform"),
  // 9 delivery companies for customer orders
  b("partners", "cust.enabled", L("أسطول شركاء سُفرة لطلبات العملاء", "Sufra partner fleet for customer orders"), true, "org"),
  m("partners", "cust.feeCap", L("أقصى أجرة للطلب", "Max fee per order"), 80, "org"),
  n("partners", "cust.maxWaitMin", L("أقصى انتظار للطيار في الفرع", "Max rider wait at the branch"), 10, "org", MIN),
  b("partners", "cust.autoAssign", L("اسناد تلقائي لأفضل عرض", "Auto-assign the best offer"), false, "org"),
  b("partners", "cust.fallbackOwn", L("لو مفيش شريك ارجع لطيارينك", "Fall back to own riders"), true, "org"),
  n("partners", "cust.slaMin", L("زمن التوصيل المتفق عليه", "Agreed delivery time"), 45, "org", MIN),
  m("partners", "cust.latePerMin", L("غرامة تأخير طلب العميل للدقيقة", "Customer-order late fee per minute"), 1, "platform"),
  s("partners", "cust.cash", L("فلوس الطلب الكاش", "Cash for COD orders"), "rider_collects", "org", [["rider_collects", "الطيار يحصّل ويورد", "Rider collects & remits"], ["prepaid_only", "مدفوع مقدماً بس", "Prepaid only"]]),
  p("partners", "cust.commissionBp", L("عمولة سُفرة على طلب العميل", "Sufra commission per customer order"), 500, "platform"),
  n("partners", "cust.minRating", L("أقل تقييم للشريك", "Min partner rating"), 4.2, "platform"),
  n("partners", "cust.offerSec", L("مهلة قبول العرض", "Offer timeout"), 60, "platform", L("ثانية", "s")),
  // 10 branches
  b("branches", "branch.dropToBranch", L("التسليم على الفرع مش المقر", "Deliver to the branch, not head office"), true, "org"),
  b("branches", "branch.pickupFromBranch", L("طلبات العملاء تتاخد من فرعها", "Customer orders picked up at their branch"), true, "org"),
  tm("branches", "branch.receiveFrom", L("الاستلام من الساعة", "Receiving from"), "07:00", "branch"),
  tm("branches", "branch.receiveTo", L("الاستلام لحد الساعة", "Receiving until"), "14:00", "branch"),
  b("branches", "branch.quotePerBranch", L("الأسعار تتحسب لكل فرع", "Quote per branch location"), true, "org"),
  s("branches", "branch.defaultFor", L("الفرع الافتراضي لطلب المورد", "Default branch for a supplier order"), "ordering", "org", [["ordering", "الفرع اللي طلب", "The ordering branch"], ["nearest", "الأقرب للمورد", "Nearest to the supplier"], ["main", "الفرع الرئيسي", "Main branch"]]),
  b("branches", "branch.transfers", L("نقل بين الفروع بنفس النظام", "Inter-branch transfers through logistics"), true, "org"),
  b("branches", "branch.dockNotes", L("تعليمات الاستلام لكل فرع", "Receiving instructions per branch"), true, "branch"),
  s("branches", "branch.receiver", L("مين يستلم في الفرع", "Who receives at the branch"), "chef", "branch", [["chef", "الشيف", "Chef"], ["manager", "المدير", "Manager"], ["storekeeper", "أمين المخزن", "Storekeeper"]]),
  b("branches", "branch.splitOrders", L("طلب واحد لأكتر من فرع يتقسم شحنات", "One order for several branches splits into shipments"), true, "org"),
];

export type LogisticsSettings = Record<string, number | boolean | string>;
export const DEFAULT_SETTINGS: LogisticsSettings = Object.fromEntries(SETTINGS.map((d) => [d.key, d.default]));

export function withDefaults(stored: Record<string, unknown> | null | undefined): LogisticsSettings {
  const out: LogisticsSettings = { ...DEFAULT_SETTINGS };
  for (const d of SETTINGS) {
    const v = stored?.[d.key];
    if (v === undefined || v === null) continue;
    if (d.type === "bool" && typeof v === "boolean") out[d.key] = v;
    else if ((d.type === "select" || d.type === "time") && typeof v === "string") out[d.key] = v;
    else if (typeof v === "number" && Number.isFinite(v)) out[d.key] = v;
  }
  return out;
}
export const num = (s: LogisticsSettings, k: string) => Number(s[k] ?? DEFAULT_SETTINGS[k] ?? 0);
export const flag = (s: LogisticsSettings, k: string) => Boolean(s[k] ?? DEFAULT_SETTINGS[k]);
export const str = (s: LogisticsSettings, k: string) => String(s[k] ?? DEFAULT_SETTINGS[k] ?? "");
export const countByHeadline = () => Object.fromEntries(HEADLINES.map((h) => [h.id, SETTINGS.filter((x) => x.headline === h.id).length])) as Record<Headline, number>;
