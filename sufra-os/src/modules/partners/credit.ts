/**
 * Restaurant credit limit — حد الائتمان التلقائي (H4.8). Computed from the level and the restaurant's history; pure.
 *
 *   limit = min(cap(level), avgMonthlyPurchases × purchaseFactor × punctuality × tenure × late × disputes)
 *           rounded DOWN to `roundToEgp`; 0 for trial, after a bounced payment, or while > 30 days overdue.
 */
import type { Localized } from "@/data/types";
import type { PlatformPolicy, RestaurantCreditInputs, RestaurantLevel } from "@/data/partnerTypes";
import { major, UNITS_PER_MAJOR, type Units } from "@/lib/money";

export interface CreditFactor {
  key: "base" | "punctuality" | "tenure" | "late" | "disputes" | "cap";
  label: Localized;
  value: number;
}

export interface CreditResult {
  limit: Units;
  available: Units;
  cap: Units;
  termsDays: number;
  frozen: boolean;
  reason: Localized | null;
  factors: CreditFactor[];
}

export function punctualityFactor(pct: number): number {
  return pct >= 98 ? 1.2 : pct >= 95 ? 1 : pct >= 90 ? 0.8 : pct >= 80 ? 0.5 : 0.2;
}
export function tenureFactor(months: number): number {
  return months >= 12 ? 1.2 : months >= 6 ? 1.1 : months >= 3 ? 1 : 0.7;
}

export function creditLimit(level: RestaurantLevel, x: RestaurantCreditInputs, punctualityPct: number, policy: PlatformPolicy): CreditResult {
  const c = policy.trust.credit;
  const cap = major(c.maxByLevel[level]);
  const termsDays = c.termsDays[level];
  const zero = (reason: Localized, frozen: boolean): CreditResult => ({ limit: 0, available: 0, cap, termsDays, frozen, reason, factors: [] });
  if (!c.enabled) return zero({ ar: "الآجل مقفول على المنصة", en: "Credit is switched off" }, false);
  if (level === "trial" || cap <= 0) return zero({ ar: "المستوى التجريبي من غير آجل — اتوثّق الأول", en: "No credit at trial level — get verified first" }, false);
  if (x.bounced90d > 0) return zero({ ar: `دفعة اترفضت — الآجل متوقف ${c.bounceFreezeDays} يوم`, en: `A bounced payment — credit frozen for ${c.bounceFreezeDays} days` }, true);
  if (x.overdueDays > 30) return zero({ ar: "فيه فاتورة متأخرة أكتر من 30 يوم", en: "An invoice is more than 30 days overdue" }, true);

  const base = x.avgMonthlyPurchases * c.purchaseFactor;
  const fp = punctualityFactor(punctualityPct);
  const ft = tenureFactor(x.monthsActive);
  const fl = 1 - 0.1 * Math.min(5, x.latePayments90d);
  const fd = 1 - 0.05 * Math.min(5, x.disputesLost90d);
  const raw = base * fp * ft * fl * fd;
  const step = c.roundToEgp * UNITS_PER_MAJOR;
  const limit = Math.max(0, Math.floor(Math.min(cap, raw) / step) * step);
  const factors: CreditFactor[] = [
    { key: "base", label: { ar: `${c.purchaseFactor * 100}% من متوسط المشتريات الشهرية`, en: `${c.purchaseFactor * 100}% of average monthly purchases` }, value: base },
    { key: "punctuality", label: { ar: `الالتزام بالدفع ${punctualityPct}%`, en: `Payment punctuality ${punctualityPct}%` }, value: fp },
    { key: "tenure", label: { ar: `${x.monthsActive} شهر على سُفرة`, en: `${x.monthsActive} month(s) on Sufra` }, value: ft },
    { key: "late", label: { ar: `${x.latePayments90d} دفعة متأخرة (90 يوم)`, en: `${x.latePayments90d} late payment(s) (90 days)` }, value: fl },
    { key: "disputes", label: { ar: `${x.disputesLost90d} نزاع خسران`, en: `${x.disputesLost90d} dispute(s) lost` }, value: fd },
    { key: "cap", label: { ar: "الحد الأقصى للمستوى", en: "Level cap" }, value: cap },
  ];
  return { limit, available: Math.max(0, limit - x.outstanding), cap, termsDays, frozen: false, reason: raw > cap ? { ar: "وصلت للحد الأقصى لمستواك", en: "At your level's cap" } : null, factors };
}

/** S.9: what would raise the limit (each tip alone) */
export function creditWhatIf(level: RestaurantLevel, x: RestaurantCreditInputs, punctualityPct: number, policy: PlatformPolicy): { tip: Localized; gain: Units }[] {
  const now = creditLimit(level, x, punctualityPct, policy).limit;
  const tips: { tip: Localized; gain: Units }[] = [];
  const tryIt = (tip: Localized, y: RestaurantCreditInputs, p = punctualityPct) => {
    const gain = creditLimit(level, y, p, policy).limit - now;
    if (gain > 0) tips.push({ tip, gain });
  };
  if (punctualityPct < 98) tryIt({ ar: "ادفع الفواتير في ميعادها (98%+)", en: "Pay invoices on time (98%+)" }, x, 98);
  if (x.latePayments90d > 0) tryIt({ ar: "من غير دفعات متأخرة لمدة 90 يوم", en: "No late payments for 90 days" }, { ...x, latePayments90d: 0 });
  if (x.overdueDays > 30) tryIt({ ar: "سدّد الفاتورة المتأخرة", en: "Settle the overdue invoice" }, { ...x, overdueDays: 0 });
  if (x.disputesLost90d > 0) tryIt({ ar: "قلّل النزاعات الخسرانة", en: "Fewer lost disputes" }, { ...x, disputesLost90d: 0 });
  return tips.sort((a, b) => b.gain - a.gain);
}
