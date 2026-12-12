import { describe, expect, it } from "vitest";
import type { Partner, PartnerRef, TrustRating, TrustTxn } from "@/data/partnerTypes";
import { major } from "@/lib/money";
import { defaultPolicy } from "./policy";
import { cancel, createEscrow, EscrowError, free, freeze, fund, onReceipt, refund, release, releaseDue, remaining, scheduleRelease, settleFrozen } from "./escrow";
import { acceptOffer, award, decide, disputeMoney, openDispute, post, respond, tick, appealDispute, balanceOf, reverse, suggestSplit, logisticsLatePenalty } from "./disputes";
import { canRate, rate, summarize } from "./ratings";
import { churnRisk, collusionFlags, duplicateFlags, inQuietHours, nudgeFor, ratingFlags, funnel, queueHealth, slaState } from "./smart";
import { addHours, addDays } from "./tiers";
import { defaultTerms } from "@/modules/logistics/lib/terms";

const NOW = "2026-12-12T10:00:00.000Z";
const policy = defaultPolicy(NOW);
const buyer: PartnerRef = { kind: "restaurant", refId: "r1" };
const seller: PartnerRef = { kind: "supplier", refId: "s1" };

describe("escrow state machine (H4.3)", () => {
  const mk = () => fund(createEscrow("e", "t", buyer, seller, major(1000), NOW), "sys", NOW);

  it("holds then releases fully; nothing left to move", () => {
    const e = release(mk(), null, "sys", NOW);
    expect(e.state).toBe("released");
    expect(remaining(e)).toBe(0);
    expect(() => release(e, null, "sys", NOW)).toThrow(EscrowError);
  });

  it("cancels only before funding, refunds partly then fully", () => {
    expect(cancel(createEscrow("e", "t", buyer, seller, 5, NOW), "x", NOW).state).toBe("cancelled");
    expect(() => cancel(mk(), "x", NOW)).toThrow();
    const r1 = refund(mk(), major(400), "x", NOW);
    expect(r1.state).toBe("held");
    expect(r1.refunded).toBe(major(400));
    const r2 = release(r1, null, "x", NOW);
    expect(r2.state).toBe("split");
    expect(r2.released + r2.refunded).toBe(r2.held);
    expect(() => refund(mk(), major(2000), "x", NOW)).toThrow();
  });

  it("a probation supplier waits 24h after receipt; a gold one is paid at once", () => {
    const receipt = { method: "otp" as const, at: NOW, by: "x", geo: null, photo: null, shortAmount: 0, auto: false };
    const prob = onReceipt(mk(), receipt, "supplier", "probation", policy, NOW);
    expect(prob.state).toBe("release_scheduled");
    expect(prob.releaseAt).toBe(addHours(NOW, 24));
    expect(releaseDue(prob, addHours(NOW, 23))).toBe(prob);
    expect(releaseDue(prob, addHours(NOW, 25)).state).toBe("released");
    expect(onReceipt(mk(), receipt, "supplier", "gold", policy, NOW).state).toBe("released");
  });

  it("a short receipt freezes the short part, releases the rest on time, and a dispute settles the frozen part", () => {
    const receipt = { method: "photo" as const, at: NOW, by: "x", geo: null, photo: null, shortAmount: major(200), auto: false };
    let e = onReceipt(mk(), receipt, "supplier", "probation", policy, NOW);
    expect(e.state).toBe("frozen");
    expect(e.frozen).toBe(major(200));
    expect(free(e)).toBe(major(800));
    e = releaseDue(e, addHours(NOW, 25));
    expect(e.released).toBe(major(800));
    expect(e.state).toBe("frozen");
    expect(() => settleFrozen(e, major(100), major(50), "p", NOW)).toThrow();
    e = settleFrozen(e, major(50), major(150), "p", NOW);
    expect(e.state).toBe("split");
    expect(e.released).toBe(major(850));
    expect(e.refunded).toBe(major(150));
    expect(e.events.length).toBeGreaterThan(3);
  });

  it("freeze is limited to what remains; schedule only from held", () => {
    const e = freeze(mk(), major(5000), "x", NOW);
    expect(e.frozen).toBe(major(1000));
    expect(() => scheduleRelease(e, NOW, "x", NOW)).toThrow();
  });
});

const txn = (o: Partial<TrustTxn> = {}): TrustTxn => ({ id: "t1", code: "TX-1", kind: "market_order", refId: "mo1", buyer, seller, carrier: null, amount: major(1000), status: "received", placedAt: addHours(NOW, -30), deliveredAt: addHours(NOW, -5), receipt: { method: "otp", at: addHours(NOW, -5), by: "x", geo: null, photo: null, shortAmount: 0, auto: false }, escrowId: "e", ...o });

describe("disputes 24/48/72 (H4.4–H4.7)", () => {
  const open = (at = NOW) => openDispute({ id: "d", code: "DSP-1", txn: txn(), openedBy: buyer, against: seller, reason: "quality", claimed: major(300), description: "طماطم مضروبة" }, [], policy, at);

  it("opens within the window with the three clocks", () => {
    const d = open();
    expect(d.respondBy).toBe(addHours(NOW, 24));
    expect(d.escalateAt).toBe(addHours(NOW, 48));
    expect(d.decideBy).toBe(addHours(NOW, 72));
    expect(() => openDispute({ id: "d2", code: "x", txn: txn(), openedBy: buyer, against: seller, reason: "quality", claimed: major(300), description: "تاني" }, [d], policy, NOW)).toThrow();
    expect(() => openDispute({ id: "d3", code: "x", txn: txn({ receipt: { ...txn().receipt!, at: addHours(NOW, -50) } }), openedBy: buyer, against: seller, reason: "quality", claimed: 1, description: "متأخر جداً" }, [], policy, NOW)).toThrow();
    expect(() => openDispute({ id: "d4", code: "x", txn: txn(), openedBy: buyer, against: seller, reason: "quality", claimed: major(2000), description: "أكتر من الطلب" }, [], policy, NOW)).toThrow();
    expect(() => openDispute({ id: "d5", code: "x", txn: txn({ status: "placed", receipt: null, deliveredAt: null }), openedBy: buyer, against: seller, reason: "late", claimed: 1, description: "مستني" }, [], policy, NOW)).toThrow();
  });

  it("escalates on silence after 24h, and when unresolved at 48h", () => {
    const d = open();
    expect(tick(d, addHours(NOW, 23)).status).toBe("open");
    expect(tick(d, addHours(NOW, 24)).status).toBe("escalated");
    const r = respond(d, seller, "هنعوّض", major(100), addHours(NOW, 2));
    expect(tick(r, addHours(NOW, 30)).status).toBe("responded");
    expect(tick(r, addHours(NOW, 48)).status).toBe("escalated");
  });

  it("an accepted offer resolves without the platform", () => {
    const r = respond(open(), seller, "نص المبلغ", major(150), NOW);
    expect(() => acceptOffer(r, seller, NOW)).toThrow();
    const a = acceptOffer(r, buyer, NOW);
    expect(a.status).toBe("resolved");
    expect(a.settlement).toBe(major(150));
    const m = disputeMoney(a, txn(), major(300));
    expect(m.toPayer).toBe(major(150));
    expect(m.toPayee).toBe(major(150));
  });

  it("the platform decides: award rules, cap, money and penalty ledger", () => {
    expect(award(major(300), major(1000), { outcome: "split", splitPct: 50 }, policy)).toBe(major(150));
    expect(award(major(300), major(1000), { outcome: "respondent", splitPct: 0 }, policy)).toBe(0);
    const capped = structuredClone(policy);
    capped.trust.compensationCapBp = 1000; // 10%
    expect(award(major(300), major(1000), { outcome: "claimant", splitPct: 0 }, capped)).toBe(major(100));
    const esc = tick(open(), addHours(NOW, 25));
    expect(() => decide(open(), { outcome: "claimant", splitPct: 0, penalty: 0, note: "واضح" }, txn(), "p", policy, NOW)).toThrow();
    const d = decide(esc, { outcome: "claimant", splitPct: 0, penalty: major(50), note: "الصور واضحة" }, txn(), "p", policy, addHours(NOW, 30));
    expect(d.decision!.award).toBe(major(300));
    const m = disputeMoney(d, txn(), major(300));
    expect(m.toPayer).toBe(major(300));
    expect(m.toPayee).toBe(0);
    expect(m.ledger.find((l) => l.type === "penalty")!.amount).toBe(-major(50));
    expect(appealDispute(d, seller, "عندي دليل جديد", policy, addHours(NOW, 40)).status).toBe("appealed");
    expect(() => appealDispute(d, seller, "متأخر", policy, addDays(NOW, 20))).toThrow();
  });

  it("ledger posting is idempotent; reversal; balances", () => {
    const e = { id: "l1", party: seller, type: "penalty" as const, amount: -major(50), ref: "x:1", source: "manual" as const, at: NOW, note: "", reversedBy: null };
    let l = post([], e);
    expect(post(l, { ...e, id: "l2" })).toBe(l);
    expect(balanceOf(l, seller)).toBe(-major(50));
    l = reverse(l, "l1", "l3", "p", NOW);
    expect(balanceOf(l, seller)).toBe(0);
    expect(() => reverse(l, "l1", "l4", "p", NOW)).toThrow();
  });

  it("consumes the Logistics late-penalty ladder", () => {
    const terms = defaultTerms();
    const carrier: PartnerRef = { kind: "shipping_company", refId: "c1" };
    expect(logisticsLatePenalty({ id: "x", shipmentId: "sh1", carrier, minutesLate: terms.sla.deliveryGraceMin, freight: major(500), terms, now: NOW })).toBeNull();
    const p = logisticsLatePenalty({ id: "x", shipmentId: "sh1", carrier, minutesLate: terms.sla.deliveryGraceMin + 90, freight: major(500), terms, now: NOW });
    expect(p).not.toBeNull();
    expect(p!.amount).toBeLessThan(0);
    expect(p!.ref).toBe("lgx:sh1:late");
  });

  it("suggests the median split of similar decided disputes", () => {
    const decided = [20, 50, 80].map((splitPct, i) => ({ ...open(), id: `x${i}`, decision: { outcome: "split" as const, award: 0, penalty: 0, splitPct, note: "", by: "", at: NOW } }));
    expect(suggestSplit("quality", decided)).toBe(50);
    expect(suggestSplit("late", decided)).toBeNull();
  });
});

describe("ratings (H4.1)", () => {
  it("only after receipt, once per side, within the window; blind until both rate", () => {
    expect(canRate(txn({ status: "delivered", receipt: null }), buyer, seller, [], policy, NOW).ok).toBe(false);
    expect(canRate(txn(), buyer, buyer, [], policy, NOW).ok).toBe(false);
    expect(canRate(txn(), buyer, { kind: "driver", refId: "zz" }, [], policy, NOW).ok).toBe(false);
    expect(canRate(txn(), buyer, seller, [], policy, addDays(NOW, 8)).ok).toBe(false);
    let rs = rate(txn(), { id: "1", from: buyer, to: seller, stars: 5, tags: ["on_time", "nope"], comment: "" }, [], policy, NOW);
    expect(rs[0].revealedAt).toBeNull();
    expect(rs[0].tags).toEqual(["on_time"]);
    expect(() => rate(txn(), { id: "2", from: buyer, to: seller, stars: 4, tags: [], comment: "" }, rs, policy, NOW)).toThrow();
    rs = rate(txn(), { id: "3", from: seller, to: buyer, stars: 4, tags: [], comment: "" }, rs, policy, NOW);
    expect(rs.every((r) => r.revealedAt)).toBe(true);
    expect(() => rate(txn({ id: "t9" }), { id: "4", from: buyer, to: seller, stars: 6, tags: [], comment: "" }, [], policy, NOW)).toThrow();
  });

  it("summary hides the average under the minimum count and uses a Bayesian average", () => {
    const mk = (i: number, stars: number): TrustRating => ({ id: String(i), txnId: `t${i}`, from: buyer, to: seller, stars, tags: ["quality"], comment: "", at: NOW, revealedAt: NOW });
    expect(summarize([mk(1, 5), mk(2, 5)], seller, policy).average).toBeNull();
    const s = summarize([1, 2, 3, 4, 5].map((i) => mk(i, 5)), seller, policy);
    expect(s.average).toBe(4.8); // (25 + 22.5) / 10 = 4.75 → 4.8
    expect(s.raw).toBe(5);
    expect(s.topTags).toEqual(["quality"]);
  });
});

const P = (id: string, o: Partial<Partner> = {}): Partner => ({
  id, code: id, kind: "supplier", ref: { kind: "supplier", refId: id }, name: id, phone: `0100000000${id.length}`, governorate: "cairo", status: "active", tier: "approved", tierSince: NOW, activeSince: addDays(NOW, -60), belowSince: null,
  kpis: { jobs: 40, onTimePct: 95, cancelPct: 2, complaintsPer100: 1, rating: 4.5, ratingCount: 10, paymentPunctualityPct: 0, disputesLostPct: 0, windowDays: 30, jobsLast14: 10, jobsPrev14: 10, lastJobAt: addDays(NOW, -1) },
  tierHistory: [], warnings: [], suspensions: [], appeals: [], docs: [], bank: null, areas: [], vehicles: [], categories: [], branches: 1, applicationId: null, credit: null, accessCode: "", fingerprints: [], createdAt: NOW, updatedAt: NOW, ...o,
});

describe("smart layer (H6.4, H6.5, S.3, S.4)", () => {
  it("duplicate bank accounts", () => {
    const f = duplicateFlags([P("a", { bank: { method: "bank", bankName: "", holder: "", last4: "1", hash: "H", verified: true } }), P("b", { bank: { method: "bank", bankName: "", holder: "", last4: "1", hash: "H", verified: true } }), P("c")], NOW);
    expect(f.find((x) => x.kind === "duplicate_bank")!.partnerIds).toEqual(["a", "b"]);
  });

  it("reciprocal 5★ and bursts", () => {
    const a = P("a");
    const b = P("bb", { kind: "restaurant", ref: { kind: "restaurant", refId: "bb" } });
    const rs: TrustRating[] = [];
    for (let i = 0; i < 3; i++) {
      rs.push({ id: `x${i}`, txnId: `t${i}`, from: a.ref, to: b.ref, stars: 5, tags: [], comment: "", at: addDays(NOW, -i), revealedAt: NOW });
      rs.push({ id: `y${i}`, txnId: `t${i}`, from: b.ref, to: a.ref, stars: 5, tags: [], comment: "", at: addDays(NOW, -i), revealedAt: NOW });
    }
    const f = ratingFlags(rs, [a, b], policy, NOW);
    expect(f.some((x) => x.kind === "rating_reciprocal")).toBe(true);
    const burst = [0, 1, 2, 3, 4].map((i) => ({ id: `z${i}`, txnId: `q${i}`, from: b.ref, to: a.ref, stars: 5, tags: [], comment: "", at: addDays(NOW, -1), revealedAt: NOW }));
    expect(ratingFlags(burst, [a, b], policy, NOW).some((x) => x.kind === "rating_burst")).toBe(true);
  });

  it("collusion: most volume to one buyer and a shared device", () => {
    const s = P("s", { fingerprints: ["dev1"] });
    const b = P("b", { kind: "restaurant", ref: { kind: "restaurant", refId: "b" }, fingerprints: ["dev1"] });
    const ts = Array.from({ length: 10 }, (_, i) => ({ ...txn(), id: `t${i}`, buyer: b.ref, seller: s.ref, status: "closed" as const }));
    expect(collusionFlags(ts, [s, b], [], policy, NOW).map((f) => f.severity)).toEqual(["high"]);
    expect(collusionFlags(ts, [s, { ...b, fingerprints: [], phone: "01" }], [], policy, NOW)).toEqual([]);
  });

  it("churn risk rises with idle days and a falling trend", () => {
    expect(churnRisk(P("a"), [], NOW).level).toBe("low");
    const c = churnRisk(P("a", { kpis: { ...P("a").kpis, lastJobAt: addDays(NOW, -20), jobsLast14: 1, jobsPrev14: 10 } }), [], NOW);
    expect(c.score).toBeGreaterThanOrEqual(60);
    expect(c.level).toBe("high");
  });

  it("nudges respect the delay, the quiet hours (Cairo) and the weekly cap", () => {
    expect(inQuietHours("2026-12-12T21:30:00.000Z", policy.smart.quietHours)).toBe(true); // 23:30 Cairo
    expect(inQuietHours("2026-12-12T10:00:00.000Z", policy.smart.quietHours)).toBe(false);
    const a = { id: "a", code: "P-1", kind: "supplier" as const, status: "draft" as const, source: "web" as const, step: 0, profile: { name: "x", legalName: "", contactName: "حسن", phone: "", email: "", governorate: "cairo", city: "", address: "", base: null, taxId: "", commercialRegistry: "", nationalId: "", yearsInBusiness: 0, branches: 1, references: "", monthlyVolume: 0 }, categories: [], vehicles: [], areas: [], bank: null, docs: [], terms: null, quiz: null, otpVerifiedAt: null, resumeCode: "ABCD", checks: [], score: null, risk: null, assignee: null, slaDueAt: null, infoRequests: [], ticks: {}, decision: null, pendingApproval: null, events: [], partnerId: null, nudges: [], createdAt: addDays(NOW, -2), updatedAt: addDays(NOW, -2), submittedAt: null };
    const n = nudgeFor(a, policy, NOW);
    expect(n?.step).toBe("profile");
    expect(nudgeFor({ ...a, updatedAt: addHours(NOW, -2) }, policy, NOW)).toBeNull();
    expect(nudgeFor({ ...a, nudges: [1, 2, 3].map(() => ({ at: addDays(NOW, -1), channel: "sms", step: "profile" })) }, policy, NOW)).toBeNull();
  });

  it("funnel & queue health", () => {
    const base = { kind: "driver" as const, decision: null, partnerId: null, assignee: "x", risk: 10, infoRequests: [] };
    const apps = [
      { ...base, id: "1", status: "under_review", submittedAt: addHours(NOW, -30), slaDueAt: addHours(NOW, -6) },
      { ...base, id: "2", status: "under_review", submittedAt: addHours(NOW, -20), slaDueAt: addHours(NOW, 4) },
      { ...base, id: "3", status: "info_requested", submittedAt: addHours(NOW, -20), slaDueAt: addHours(NOW, 4) },
      { ...base, id: "4", status: "active", submittedAt: addHours(NOW, -50), slaDueAt: null, decision: { outcome: "approved", reasons: [], note: "", by: "", at: addHours(NOW, -40), secondBy: null }, partnerId: "p" },
    ] as unknown as Parameters<typeof funnel>[0];
    expect(slaState(apps[0], policy, NOW)).toBe("overdue");
    expect(slaState(apps[1], policy, NOW)).toBe("due_soon");
    expect(slaState(apps[2], policy, NOW)).toBe("paused");
    const q = queueHealth(apps, policy, NOW);
    expect(q).toMatchObject({ waiting: 3, overdue: 1, dueSoon: 1, paused: 1, withinSlaPct: 100 });
    const f = funnel(apps, [P("p", { kind: "driver" })], policy, NOW);
    expect(f[0]).toMatchObject({ applied: 4, verified: 1, active: 1 });
  });
});
