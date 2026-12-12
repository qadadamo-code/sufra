import { describe, expect, it } from "vitest";
import type { Partner, PartnerApplication, PartnerKpis, RestaurantCreditInputs } from "@/data/partnerTypes";
import { major } from "@/lib/money";
import { defaultPolicy, policyProblems, withDefaults } from "./policy";
import { accountOk, ageOn, ibanOk, namesMatch, parseNationalId, phoneOk, runChecks, stepProblems, taxOk, type KnownParty } from "./checks";
import { gradeQuiz, DRIVER_QUIZ, suggestKind, plateOk } from "./checklist";
import { acceptanceScore, autoApproveDecision, riskScore, suggestOutcome } from "./scoring";
import { applyTier, ban, canTransition, decideAppeal, enforceExpiry, evaluateTier, expiryReminders, issueWarning, openAppeal, overrideTier, suspend, tierProgress, autoLift, addDays } from "./tiers";
import { creditLimit, creditWhatIf, punctualityFactor } from "./credit";

const NOW = "2026-12-12T10:00:00.000Z";
const policy = defaultPolicy(NOW);

function app(o: Partial<PartnerApplication> = {}, profile: Partial<PartnerApplication["profile"]> = {}): PartnerApplication {
  return {
    id: "a1", code: "P-000001", kind: "supplier", status: "draft", source: "web", step: 0,
    profile: { name: "مزارع النور", legalName: "شركة مزارع النور", contactName: "حسن علي", phone: "01001234567", email: "", governorate: "cairo", city: "", address: "", base: { lat: 30.05, lng: 31.24 }, taxId: "123456789", commercialRegistry: "", nationalId: "", yearsInBusiness: 5, branches: 1, references: "بنورّد لعشرين مطعم في القاهرة", monthlyVolume: 0, ...profile },
    categories: ["vegetables", "dry", "dairy"], vehicles: [], areas: [{ governorate: "cairo" }, { governorate: "giza" }, { governorate: "qalyubia" }],
    bank: { method: "bank", bankName: "بنك مصر", holder: "شركة مزارع النور", last4: "4321", hash: "h1", verified: false },
    docs: policy.kinds.supplier.apply.requiredDocs.map((slot) => ({ slot, fileName: "x.jpg", mime: "image/jpeg", size: 1000, path: `a1/${slot}/x.jpg`, uploadedAt: NOW, issuedAt: "2025-01-01", expiresAt: "2027-12-01", status: "uploaded" as const, note: "", history: [] })),
    terms: { version: policy.apply.termsVersion, acceptedAt: NOW, name: "حسن علي", device: "web", method: "checkbox+otp" },
    quiz: null, otpVerifiedAt: NOW, resumeCode: "ABCDEFGH", checks: [], score: null, risk: null, assignee: null, slaDueAt: null, infoRequests: [], ticks: {}, decision: null, pendingApproval: null, events: [], partnerId: null, nudges: [],
    createdAt: "2026-12-10T10:00:00.000Z", updatedAt: NOW, submittedAt: NOW,
    ...o,
  };
}

const K = (o: Partial<PartnerKpis> = {}): PartnerKpis => ({ jobs: 50, onTimePct: 95, cancelPct: 2, complaintsPer100: 1, rating: 4.5, ratingCount: 30, paymentPunctualityPct: 97, disputesLostPct: 0, windowDays: 30, jobsLast14: 20, jobsPrev14: 20, lastJobAt: NOW, ...o });

function partner(o: Partial<Partner> = {}): Partner {
  return {
    id: "p1", code: "PR-1", kind: "driver", ref: { kind: "driver", refId: "p1" }, name: "أحمد", phone: "01001234567", governorate: "cairo", status: "active", tier: "probation",
    tierSince: addDays(NOW, -40), activeSince: addDays(NOW, -40), belowSince: null, kpis: K(), tierHistory: [], warnings: [], suspensions: [], appeals: [], docs: [], bank: null, areas: [], vehicles: [], categories: [], branches: 1, applicationId: null, credit: null, accessCode: "1", fingerprints: [], createdAt: NOW, updatedAt: NOW,
    ...o,
  };
}

describe("validators", () => {
  it("phones, tax ids, national ids, IBAN", () => {
    expect(phoneOk("01012345678")).toBe(true);
    expect(phoneOk("+20 101 234 5678")).toBe(true);
    expect(phoneOk("01312345678")).toBe(false);
    expect(taxOk("123-456-789")).toBe(true);
    expect(taxOk("12345")).toBe(false);
    const n = parseNationalId("29801150101234");
    expect(n.ok && n.birth).toBe("1998-01-15");
    expect(parseNationalId("29802300101234").ok).toBe(false); // 30 Feb
    expect(parseNationalId("29801159901234").ok).toBe(false); // governorate 99
    expect(parseNationalId("19801150101234").ok).toBe(false); // century 1
    expect(ageOn("2008-12-13", NOW)).toBe(17);
    // EG IBAN (valid checksum example built with mod-97)
    expect(ibanOk("EG380019000500000000263180002")).toBe(true);
    expect(ibanOk("EG380019000500000000263180003")).toBe(false);
    expect(accountOk("wallet", "01012345678")).toBe(true);
    expect(accountOk("bank", "1234567890")).toBe(true);
    expect(plateOk("ن ب ص 4321")).toBe(true);
    expect(plateOk("hello")).toBe(false);
    expect(namesMatch("شركة مزارع النور", "مزارع النور للتوريد")).toBe(true);
    expect(namesMatch("أحمد علي", "محمود حسن")).toBe(false);
  });

  it("suggests the partner kind from words", () => {
    expect(suggestKind("عندي شركة وعندنا 20 طيار")).toBe("delivery_company");
    expect(suggestKind("موتوسيكل وعايز أشتغل")).toBe("driver");
    expect(suggestKind("تاجر جملة خضار")).toBe("supplier");
    expect(suggestKind("مطعم مشويات")).toBe("restaurant");
  });

  it("grades the quiz", () => {
    const right = DRIVER_QUIZ.map((q) => q.answer);
    expect(gradeQuiz(right, 80)).toMatchObject({ score: 100, passed: true });
    const wrong = [...right];
    wrong[0] = 2;
    wrong[1] = 2;
    expect(gradeQuiz(wrong, 80)).toMatchObject({ score: 75, passed: false });
  });
});

describe("wizard steps & automatic checks", () => {
  it("a complete supplier passes every step", () => {
    for (const st of ["profile", "catalog", "areas", "documents", "bank", "terms"] as const) expect(stepProblems(app(), st, policy, NOW)).toEqual([]);
  });

  it("flags missing docs, expired docs and an old criminal record", () => {
    const a = app({ docs: app().docs.slice(1) });
    expect(stepProblems(a, "documents", policy, NOW).length).toBeGreaterThan(0);
    const d = app({ kind: "driver", docs: [{ slot: "criminal_record", fileName: "f", mime: "image/jpeg", size: 1, path: "p", uploadedAt: NOW, issuedAt: "2026-07-01", expiresAt: null, status: "uploaded", note: "", history: [] }] });
    expect(stepProblems(d, "documents", policy, NOW).some((p) => /90/.test(p.en))).toBe(true);
  });

  it("detects duplicates and geo problems", () => {
    const other: KnownParty = { id: "x", status: "banned", phone: "01001234567", taxId: "", nationalId: "", bankHash: "h1", plates: [] };
    const checks = runChecks(app({ profile: { ...app().profile, base: { lat: 25.7, lng: 32.6 } } }), [other], policy, NOW);
    const by = (id: string) => checks.find((c) => c.id === id)!;
    expect(by("duplicate_phone").result).toBe("warn");
    expect(by("duplicate_bank").matches).toEqual(["x"]);
    expect(by("geo_sanity").result).toBe("warn"); // Luxor point, Cairo chosen
    const blocked = runChecks(app(), [other], { ...policy, review: { ...policy.review, duplicateAction: "block" } }, NOW);
    expect(blocked.find((c) => c.id === "duplicate_phone")!.result).toBe("fail");
  });
});

describe("acceptance score & risk (H2.7, S.1, S.2)", () => {
  it("scores a strong applicant high with low risk and auto-approves only when enabled", () => {
    const a = app();
    const checks = runChecks(a, [], policy, NOW);
    const s = acceptanceScore(a, checks, policy, NOW);
    expect(s.total).toBeGreaterThanOrEqual(85);
    expect(s.parts.reduce((x, p) => x + p.weight, 0)).toBe(100);
    const r = riskScore(a, checks, [], NOW);
    expect(r.level).toBe("low");
    expect(autoApproveDecision(a, checks, s.total, r.score, policy).auto).toBe(false);
    const on = structuredClone(policy);
    on.kinds.supplier.review.autoApprove = true;
    expect(autoApproveDecision(a, checks, s.total, r.score, on).auto).toBe(true);
    expect(suggestOutcome(s.total, r.score, checks, policy, "supplier").outcome).toBe("approve");
  });

  it("caps the score at 40 on a failed check and raises risk for duplicates of banned partners", () => {
    const a = app({ otpVerifiedAt: null }, { taxId: "12" });
    const banned: KnownParty = { id: "b", status: "banned", phone: "", taxId: "", nationalId: "", bankHash: "h1", plates: [] };
    const checks = runChecks(a, [banned], policy, NOW);
    const s = acceptanceScore(a, checks, policy, NOW);
    expect(s.total).toBeLessThanOrEqual(40);
    const r = riskScore(a, checks, [banned], NOW);
    expect(r.score).toBeGreaterThanOrEqual(60);
    expect(r.level).toBe("high");
    const on = structuredClone(policy);
    on.kinds.supplier.review.autoApprove = true;
    expect(autoApproveDecision(a, checks, s.total, r.score, on).auto).toBe(false);
  });

  it("flags a too-fast submission", () => {
    const a = app({ createdAt: "2026-12-12T09:58:00.000Z" });
    expect(riskScore(a, [], [], NOW).reasons.some((x) => /fast/.test(x.en))).toBe(true);
  });
});

describe("tiers & lifecycle (H3)", () => {
  it("status transitions", () => {
    expect(canTransition("draft", "submitted")).toBe(true);
    expect(canTransition("active", "suspended")).toBe(true);
    expect(canTransition("banned", "active")).toBe(false);
    expect(canTransition("rejected", "active")).toBe(false);
  });

  it("probation → approved after the period, jobs and thresholds", () => {
    const p = partner({ tierSince: addDays(NOW, -15), kpis: K({ jobs: 30 }) });
    expect(applyTier(p, policy, NOW).partner.tier).toBe("approved"); // drivers: 14-day probation
    expect(evaluateTier(partner({ tierSince: addDays(NOW, -5) }), policy, NOW).to).toBeNull();
    expect(evaluateTier(partner({ kpis: K({ jobs: 5 }) }), policy, NOW).to).toBeNull();
    expect(evaluateTier(partner({ kpis: K({ onTimePct: 80 }) }), policy, NOW).to).toBeNull();
  });

  it("approved → gold needs gold KPIs, volume and months; an open warning blocks promotion", () => {
    const gold = K({ jobs: 200, onTimePct: 98, cancelPct: 1, complaintsPer100: 0.5, rating: 4.8 });
    const p = partner({ tier: "approved", activeSince: addDays(NOW, -120), kpis: gold });
    expect(evaluateTier(p, policy, NOW).to).toBe("gold");
    expect(evaluateTier({ ...p, activeSince: addDays(NOW, -40) }, policy, NOW).to).toBeNull();
    const warned = { ...p, warnings: [{ id: "w", at: NOW, reason: { ar: "", en: "" }, kpi: null, expiresAt: addDays(NOW, 10), acknowledgedAt: null, severe: false }] };
    expect(evaluateTier(warned, policy, NOW).to).toBeNull();
  });

  it("demotes only after the grace period", () => {
    const p = partner({ tier: "gold", kpis: K({ onTimePct: 90 }) });
    const d1 = evaluateTier(p, policy, NOW);
    expect(d1.to).toBeNull();
    expect(d1.belowSince).toBe(NOW);
    const later = evaluateTier({ ...p, belowSince: addDays(NOW, -15) }, policy, NOW);
    expect(later.to).toBe("approved");
    expect(later.cause).toBe("demotion");
    // back above → the grace resets
    expect(evaluateTier({ ...p, kpis: K({ onTimePct: 99, cancelPct: 1, complaintsPer100: 0.5, rating: 4.8 }), belowSince: addDays(NOW, -5) }, policy, NOW).belowSince).toBeNull();
  });

  it("restaurant levels: trial → verified → partner → chain", () => {
    const docs = policy.kinds.restaurant.apply.requiredDocs.map((slot) => ({ slot, fileName: "", mime: "image/jpeg", size: 1, path: "", uploadedAt: NOW, issuedAt: null, expiresAt: null, status: "accepted" as const, note: "", history: [] }));
    const r = partner({ kind: "restaurant", ref: { kind: "restaurant", refId: "r" }, tier: "trial", docs, kpis: K({ jobs: 3 }) });
    expect(evaluateTier(r, policy, NOW).to).toBe("verified");
    expect(evaluateTier({ ...r, docs: [] }, policy, NOW).to).toBeNull();
    const v = { ...r, tier: "verified" as const, activeSince: addDays(NOW, -100), kpis: K({ paymentPunctualityPct: 96 }) };
    expect(evaluateTier(v, policy, NOW).to).toBe("partner");
    expect(evaluateTier({ ...v, branches: 4 }, policy, NOW).to).toBe("chain");
    const bad = { ...v, tier: "partner" as const, kpis: K({ paymentPunctualityPct: 70 }), belowSince: addDays(NOW, -20) };
    expect(evaluateTier(bad, policy, NOW).to).toBe("verified");
  });

  it("warnings lead to suspension; timed suspension lifts; ban needs two people", () => {
    let p = partner({ tier: "approved" });
    const w = (id: string) => issueWarning(p, { ar: "تأخير", en: "late" }, policy, NOW, { id });
    let r = w("1");
    p = r.partner;
    r = w("2");
    p = r.partner;
    expect(r.suspended).toBe(false);
    r = w("3");
    expect(r.suspended).toBe(true);
    p = r.partner;
    expect(p.status).toBe("suspended");
    expect(autoLift(p, addDays(NOW, 8)).status).toBe("active");
    expect(autoLift(p, addDays(NOW, 3)).status).toBe("suspended");
    expect(issueWarning(partner(), { ar: "غش", en: "fraud" }, policy, NOW, { id: "s", severe: true }).suspended).toBe(true);
    expect(() => ban(p, "مخالفة جسيمة متكررة", "a", null, policy, NOW)).toThrow();
    expect(() => ban(p, "مخالفة جسيمة متكررة", "a", "a", policy, NOW)).toThrow();
    expect(() => ban(p, "مخالفة جسيمة متكررة", "system", "b", policy, NOW)).toThrow();
    expect(ban(p, "مخالفة جسيمة متكررة", "a", "b", policy, NOW).status).toBe("banned");
  });

  it("appeals: within the window, once; accepting lifts the suspension", () => {
    const s = suspend(partner(), { ar: "x", en: "x" }, 7, "platform", NOW);
    const a = openAppeal(s, { id: "ap", target: "suspension", targetId: "", message: "كان عندي ظرف طارئ" }, policy, addDays(NOW, 2));
    expect(() => openAppeal(a, { id: "ap2", target: "suspension", targetId: "", message: "مرة تانية لو سمحت" }, policy, addDays(NOW, 2))).toThrow();
    expect(() => openAppeal(s, { id: "ap3", target: "suspension", targetId: "", message: "متأخر شوية" }, policy, addDays(NOW, 9))).toThrow();
    expect(decideAppeal(a, "ap", true, "platform", "مقبول", addDays(NOW, 3)).status).toBe("active");
    expect(decideAppeal(a, "ap", false, "platform", "مرفوض", addDays(NOW, 3)).status).toBe("suspended");
  });

  it("document expiry: reminders at 30/14/3 days, suspension after the grace", () => {
    const doc = (expiresAt: string) => ({ slot: "driving_licence" as const, fileName: "", mime: "image/jpeg", size: 1, path: "", uploadedAt: NOW, issuedAt: null, expiresAt, status: "accepted" as const, note: "", history: [] });
    expect(expiryReminders(partner({ docs: [doc(addDays(NOW, 14))] }), policy, NOW)).toHaveLength(1);
    expect(expiryReminders(partner({ docs: [doc(addDays(NOW, 13))] }), policy, NOW)).toHaveLength(0);
    expect(enforceExpiry(partner({ docs: [doc(addDays(NOW, -3))] }), policy, NOW, "w").action).toBe("none");
    expect(enforceExpiry(partner({ docs: [doc(addDays(NOW, -8))] }), policy, NOW, "w").action).toBe("suspended");
    const warnOnly = structuredClone(policy);
    warnOnly.kinds.driver.tiers.expiredDocAction = "warn";
    expect(enforceExpiry(partner({ docs: [doc(addDays(NOW, -8))] }), warnOnly, NOW, "w").action).toBe("warned");
  });

  it("manual override needs a valid tier and a reason; progress shows the focus KPI", () => {
    expect(() => overrideTier(partner(), "chain", "x", "سبب كافي جداً هنا", NOW)).toThrow();
    expect(() => overrideTier(partner(), "gold", "x", "قصير", NOW)).toThrow();
    expect(overrideTier(partner(), "gold", "x", "أداء استثنائي في رمضان", NOW).tier).toBe("gold");
    const tp = tierProgress(partner({ tier: "approved", kpis: K({ jobs: 40 }) }), policy, NOW);
    expect(tp.next).toBe("gold");
    expect(tp.focus).not.toBeNull();
  });
});

describe("restaurant credit limit (H4.8)", () => {
  const base: RestaurantCreditInputs = { monthsActive: 6, avgMonthlyPurchases: major(100_000), latePayments90d: 0, bounced90d: 0, disputesLost90d: 0, overdueDays: 0, outstanding: major(10_000) };

  it("is zero at trial, after a bounce or when long overdue", () => {
    expect(creditLimit("trial", base, 100, policy).limit).toBe(0);
    expect(creditLimit("partner", { ...base, bounced90d: 1 }, 100, policy)).toMatchObject({ limit: 0, frozen: true });
    expect(creditLimit("partner", { ...base, overdueDays: 31 }, 100, policy)).toMatchObject({ limit: 0, frozen: true });
  });

  it("follows purchases × punctuality × tenure, capped by level and rounded down to 500 EGP", () => {
    // 100k × 0.5 × 1.0 (96%) × 1.1 (6 months) = 55 000 → verified cap 20 000
    expect(creditLimit("verified", base, 96, policy).limit).toBe(major(20_000));
    const p = creditLimit("partner", base, 96, policy);
    expect(p.limit).toBe(major(55_000));
    expect(p.available).toBe(major(45_000));
    expect(p.termsDays).toBe(30);
    // late payments and lost disputes reduce it: 55 000 × 0.8 × 0.95 = 41 800 → 41 500
    expect(creditLimit("partner", { ...base, latePayments90d: 2, disputesLost90d: 1 }, 96, policy).limit).toBe(major(41_500));
    expect(creditLimit("chain", { ...base, avgMonthlyPurchases: major(5_000_000) }, 99, policy).limit).toBe(major(500_000));
    expect(punctualityFactor(79)).toBe(0.2);
  });

  it("what-if tips are sorted by gain", () => {
    const tips = creditWhatIf("partner", { ...base, latePayments90d: 3 }, 90, policy);
    expect(tips.length).toBeGreaterThan(0);
    expect(tips[0].gain).toBeGreaterThanOrEqual(tips[tips.length - 1].gain);
  });
});

describe("policy", () => {
  it("defaults are valid; bad edits are caught; stored policies get new settings", () => {
    expect(policyProblems(policy)).toEqual([]);
    const bad = structuredClone(policy);
    bad.kinds.driver.tiers.goldMin.onTimePct = 50;
    bad.trust.dispute.respondHours = 80;
    expect(policyProblems(bad).length).toBe(2);
    const old = { ...policy, smart: undefined } as unknown as typeof policy;
    expect(withDefaults(old).smart.churnAlertMin).toBe(60);
  });
});
