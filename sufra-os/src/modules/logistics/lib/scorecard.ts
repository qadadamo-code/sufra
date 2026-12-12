/**
 * Carrier scorecards and the automatic suspension rule. Onboarding, KYC and acceptance tiers belong to the Partners
 * team: logistics reads a carrier's standing through `partnerStanding` (lib/partners.ts) and only *recommends* a
 * suspension from performance; the hook applies it.
 * Pure. Tested in logistics.test.ts.
 */
import type { Localized } from "@/data/types";
import type { DisputeData, ShipmentData } from "@/data/logisticsTypes";
import type { Units } from "@/lib/money";
import { minutesAfter } from "./terms";

export interface Scorecard {
  carrierId: string;
  shipments: number;
  delivered: number;
  failed: number;
  onTime: number;
  onTimePct: number;
  avgLateMin: number;
  damaged: number;
  /** damaged ÷ delivered, basis points */
  damageBp: number;
  claims: number;
  claimsAgainst: Units;
  tempBreaks: number;
  rating: number;
}

export function scorecard(
  carrierId: string,
  shipments: { carrierId: string | null; createdAt: string; status: string; data: ShipmentData }[],
  disputes: { status: string; data: DisputeData }[],
  rating: number,
  opts: { days: number; now: number; graceMin: number; chilledMaxC?: number },
): Scorecard {
  const since = opts.now - opts.days * 86_400_000;
  const mine = shipments.filter((s) => s.carrierId === carrierId && Date.parse(s.createdAt) >= since);
  const delivered = mine.filter((s) => s.data.deliveredAt);
  let onTime = 0, lateSum = 0, lateN = 0, damaged = 0, temp = 0;
  for (const s of delivered) {
    const late = minutesAfter(s.data.window.to, s.data.deliveredAt!) - opts.graceMin;
    if (late <= 0) onTime++; else { lateSum += late; lateN++; }
    if (s.data.pod?.damaged) damaged++;
    if (s.data.pod?.tempC !== undefined && s.data.pod?.tempC !== null && s.data.items.some((i) => i.chilled) && s.data.pod.tempC > (opts.chilledMaxC ?? 5)) temp++;
  }
  const myClaims = disputes.filter((d) => d.data.against.kind === "carrier" && d.data.against.id === carrierId && Date.parse(d.data.messages[0]?.at ?? d.data.responseDueAt) >= since - 2 * 86_400_000);
  return {
    carrierId,
    shipments: mine.length,
    delivered: delivered.length,
    failed: mine.filter((s) => s.status === "failed" || s.status === "returned" || s.status === "returning").length,
    onTime,
    onTimePct: delivered.length ? Math.round((onTime / delivered.length) * 1000) / 10 : 100,
    avgLateMin: lateN ? Math.round(lateSum / lateN) : 0,
    damaged,
    damageBp: delivered.length ? Math.round((damaged / delivered.length) * 10_000) : 0,
    claims: myClaims.length,
    claimsAgainst: myClaims.reduce((a, d) => a + (d.data.decision?.liable === "carrier" ? d.data.decision.amount : 0), 0),
    tempBreaks: temp,
    rating,
  };
}

export interface SuspendRule {
  minOnTimePct: number;
  maxDamageBp: number;
  minRating: number;
  minShipments: number;
}
/** Why the carrier should be suspended (null = keep). Small samples are never judged. */
export function suspendReason(s: Scorecard, r: SuspendRule): Localized | null {
  if (s.delivered < r.minShipments) return null;
  if (s.onTimePct < r.minOnTimePct) return { ar: `الالتزام بالمواعيد ${s.onTimePct}٪ أقل من ${r.minOnTimePct}٪`, en: `On-time ${s.onTimePct}% below ${r.minOnTimePct}%` };
  if (s.damageBp > r.maxDamageBp) return { ar: `نسبة التلف ${s.damageBp / 100}٪ أعلى من ${r.maxDamageBp / 100}٪`, en: `Damage rate ${s.damageBp / 100}% above ${r.maxDamageBp / 100}%` };
  if (s.rating > 0 && s.rating < r.minRating) return { ar: `التقييم ${s.rating} أقل من ${r.minRating}`, en: `Rating ${s.rating} below ${r.minRating}` };
  return null;
}

/** A grade for the directory badge. */
export function grade(s: Scorecard): "A" | "B" | "C" | "D" | "new" {
  if (s.delivered < 5) return "new";
  const pts = s.onTimePct - s.damageBp / 50 + (s.rating - 4) * 10;
  return pts >= 95 ? "A" : pts >= 85 ? "B" : pts >= 75 ? "C" : "D";
}
