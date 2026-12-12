/**
 * Acceptance score (rubric, 0–100), applicant risk score (0–100, explainable) and the auto-approve rule. Pure.
 */
import type { Localized } from "@/data/types";
import type { AutoCheck, PartnerApplication, PlatformPolicy, ScorePart } from "@/data/partnerTypes";
import { DRIVER_QUIZ } from "./checklist";
import { docProblems, hardFail, type KnownParty } from "./checks";
import { major } from "@/lib/money";

export const PART_LABEL: Record<ScorePart, Localized> = {
  documents: { ar: "المستندات", en: "Documents" },
  checks: { ar: "الفحوص التلقائية", en: "Automatic checks" },
  experience: { ar: "الخبرة", en: "Experience" },
  coverage: { ar: "التغطية", en: "Coverage" },
  capacity: { ar: "الطاقة", en: "Capacity" },
  quiz: { ar: "الاختبار", en: "Quiz" },
  references: { ar: "المراجع", en: "References" },
};

export interface ScoreBreakdown {
  total: number;
  capped: boolean;
  parts: { key: ScorePart; weight: number; got: number }[];
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

export function acceptanceScore(app: PartnerApplication, checks: AutoCheck[], policy: PlatformPolicy, now: string): ScoreBreakdown {
  const kp = policy.kinds[app.kind];
  const weights = kp.review.rubricWeights;
  const required = kp.apply.requiredDocs;
  const validDocs = app.docs.filter((d) => required.includes(d.slot) && d.status !== "rejected" && d.status !== "missing" && docProblems(d, policy, now).length === 0);
  const got: Record<ScorePart, number> = {
    documents: required.length ? clamp01(new Set(validDocs.map((d) => d.slot)).size / required.length) : 1,
    checks: checks.length ? checks.reduce((s, c) => s + (c.result === "pass" ? 1 : c.result === "warn" ? 0.5 : 0), 0) / checks.length : 0,
    experience: clamp01(app.profile.yearsInBusiness / (app.kind === "driver" ? 3 : 5)),
    coverage: clamp01(app.areas.reduce((s, a) => s + (a.radiusKm ? Math.min(2, a.radiusKm / 10) : 1), 0) / 3),
    capacity:
      app.kind === "supplier" ? clamp01(app.categories.length / 3)
      : app.kind === "restaurant" ? clamp01(app.profile.branches / 3)
      : clamp01(app.vehicles.length / Math.max(1, kp.apply.minVehicles * 2)),
    quiz: app.quiz ? clamp01(app.quiz.score / 100) : 0,
    references: app.profile.references.trim().length >= 20 ? 1 : app.profile.references.trim() ? 0.5 : 0,
  };
  const parts = (Object.keys(weights) as ScorePart[]).filter((k) => weights[k] > 0).map((k) => ({ key: k, weight: weights[k], got: got[k] }));
  const sumW = parts.reduce((s, p) => s + p.weight, 0) || 1;
  let total = Math.round((parts.reduce((s, p) => s + p.weight * p.got, 0) / sumW) * 100);
  const capped = hardFail(checks) && total > 40;
  if (capped) total = 40;
  return { total, capped, parts };
}

export interface RiskResult {
  score: number;
  level: "low" | "medium" | "high";
  reasons: Localized[];
}

export function riskLevel(score: number): RiskResult["level"] {
  return score < 30 ? "low" : score < 60 ? "medium" : "high";
}

export function riskScore(app: PartnerApplication, checks: AutoCheck[], others: KnownParty[], now: string): RiskResult {
  let s = 0;
  const reasons: Localized[] = [];
  const add = (n: number, r: Localized) => {
    s += n;
    reasons.push(r);
  };
  const bad = new Set(others.filter((o) => o.status === "rejected" || o.status === "banned").map((o) => o.id));
  for (const c of checks) {
    if (c.id.startsWith("duplicate_")) {
      if (!c.matches?.length) continue;
      const weight = c.id === "duplicate_bank" ? 25 : c.id === "duplicate_id" ? 20 : 12;
      const badHits = c.matches.filter((m) => bad.has(m)).length;
      add(weight + badHits * 20, badHits ? { ar: `${c.detail.ar} — منهم مرفوض/محظور`, en: `${c.detail.en} — incl. rejected/banned` } : c.detail);
    } else if (c.result === "fail") {
      add(c.id === "docs_complete" || c.id === "quiz" || c.id === "otp" ? 8 : 15, c.detail);
    } else if (c.result === "warn") {
      add(8, c.detail);
    }
  }
  if (app.submittedAt) {
    const mins = (Date.parse(app.submittedAt) - Date.parse(app.createdAt)) / 60_000;
    if (mins >= 0 && mins < 4) add(10, { ar: "التقديم اتعمل بسرعة غير طبيعية", en: "Submitted unusually fast" });
  }
  if (app.kind === "restaurant" && app.profile.monthlyVolume > major(1_000_000) && app.profile.yearsInBusiness < 1)
    add(10, { ar: "حجم شراء كبير لمطعم جديد", en: "High volume for a brand-new restaurant" });
  if (app.infoRequests.length >= 2) add(5, { ar: "أكتر من طلب بيانات", en: "Several info requests" });
  void now;
  const score = Math.min(100, Math.round(s));
  return { score, level: riskLevel(score), reasons };
}

export type AutoOutcome = { auto: true } | { auto: false; why: Localized };

/** S.2 / H2.8: auto-approve when enabled, scored high, low risk, no failed check and no duplicate. */
export function autoApproveDecision(app: PartnerApplication, checks: AutoCheck[], score: number, risk: number, policy: PlatformPolicy): AutoOutcome {
  const r = policy.kinds[app.kind].review;
  if (!r.autoApprove) return { auto: false, why: { ar: "القبول التلقائي مقفول", en: "Auto-approve is off" } };
  if (hardFail(checks)) return { auto: false, why: { ar: "فيه فحص فاشل", en: "A check failed" } };
  if (checks.some((c) => c.id.startsWith("duplicate_") && c.matches?.length)) return { auto: false, why: { ar: "فيه تكرار", en: "Duplicates found" } };
  if (score < r.autoApproveMinScore) return { auto: false, why: { ar: `الدرجة ${score} أقل من ${r.autoApproveMinScore}`, en: `Score ${score} below ${r.autoApproveMinScore}` } };
  if (risk > r.autoApproveMaxRisk) return { auto: false, why: { ar: `المخاطرة ${risk} أعلى من ${r.autoApproveMaxRisk}`, en: `Risk ${risk} above ${r.autoApproveMaxRisk}` } };
  return { auto: true };
}

/** suggested reviewer outcome (H2.6 smart) */
export function suggestOutcome(score: number, risk: number, checks: AutoCheck[], policy: PlatformPolicy, kind: PartnerApplication["kind"]): { outcome: "approve" | "reject" | "info"; why: Localized } {
  const min = policy.kinds[kind].review.minScoreToApprove;
  const failed = checks.filter((c) => c.result === "fail");
  if (failed.some((c) => c.id === "docs_complete" || c.id === "doc_validity" || c.id === "otp" || c.id === "bank_format")) return { outcome: "info", why: { ar: "اطلب المستندات/البيانات الناقصة", en: "Ask for the missing documents/data" } };
  if (risk >= 60 || failed.some((c) => c.id === "national_id")) return { outcome: "reject", why: { ar: "مخاطرة عالية أو بيانات هوية غلط", en: "High risk or invalid identity data" } };
  if (score >= min) return { outcome: "approve", why: { ar: `الدرجة ${score} ≥ ${min}`, en: `Score ${score} ≥ ${min}` } };
  return { outcome: "info", why: { ar: "الدرجة قليلة — اطلب مراجع أو خبرة", en: "Low score — ask for references or experience" } };
}

export const QUIZ_LENGTH = DRIVER_QUIZ.length;
