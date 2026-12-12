import { beforeEach, describe, expect, it } from "vitest";
import { major } from "@/lib/money";
import { DEMO_RESTAURANT_ID } from "@/data/seedIds";
import { getState, replaceState, setClock } from "./store";
import { seedPartners } from "./seed";
import * as svc from "./service";
import * as api from "./api";
import { DRIVER_QUIZ } from "./checklist";
import { addHours } from "./tiers";

let t = "2026-12-12T10:00:00.000Z";
const at = (iso: string) => (t = iso);

beforeEach(() => {
  t = "2026-12-12T10:00:00.000Z";
  setClock(() => t);
  replaceState(seedPartners(t), false);
});

function fillDriver() {
  const a = svc.newApplication("driver", "app");
  const s = getState();
  const docs = s.policy.kinds.driver.apply.requiredDocs.map((slot) => ({ slot, fileName: `${slot}.jpg`, mime: "image/jpeg", size: 2000, path: `${a.id}/${slot}/x.jpg`, uploadedAt: t, issuedAt: slot === "criminal_record" ? "2026-11-20" : null, expiresAt: ["national_id_front", "driving_licence", "vehicle_licence"].includes(slot) ? "2028-01-01" : null }));
  svc.saveApplication({ ...a, profile: { ...a.profile, name: "حمدي سالم", legalName: "حمدي سالم عبد الله", contactName: "حمدي سالم", phone: "01277788899", governorate: "giza", base: { lat: 30.0, lng: 31.2 }, nationalId: "29505052101239", yearsInBusiness: 4 }, vehicles: [{ type: "motorbike", plate: "ح س 1234", capacityKg: 20, chilled: false, licenceExpiresAt: null }], areas: [{ governorate: "giza", radiusKm: 10, center: { lat: 30, lng: 31.2 } }], bank: { method: "wallet", bankName: "فودافون كاش", holder: "حمدي سالم عبد الله", last4: "8899", hash: "fresh-hash", verified: false } }, ["profile"]);
  for (const d of docs) svc.putDocument({ appId: a.id }, d);
  svc.takeQuiz(a.id, DRIVER_QUIZ.map((q) => q.answer));
  expect(svc.verifyOtp(a.id, "111111")).toBe(false);
  expect(svc.verifyOtp(a.id, svc.DEMO_OTP)).toBe(true);
  svc.acceptTerms(a.id, "حمدي سالم");
  return a.id;
}

describe("application → review → partner", () => {
  it("the seed is coherent", () => {
    const s = getState();
    expect(s.partners.length).toBeGreaterThan(15);
    expect(s.applications.some((a) => a.status === "under_review")).toBe(true);
    expect(s.flags.some((f) => f.kind === "collusion")).toBe(true);
    expect(s.flags.some((f) => f.kind === "duplicate_bank" || f.kind === "duplicate_phone")).toBe(true);
    for (const e of s.escrows) expect(e.released + e.refunded).toBeLessThanOrEqual(e.held);
  });

  it("submits into the queue with SLA, an assignee, score and risk; resumes by code", () => {
    const id = fillDriver();
    const a = svc.submitApplication(id);
    expect(a.status).toBe("under_review");
    expect(a.slaDueAt).toBe(addHours(t, 24));
    expect(a.assignee).toBeTruthy();
    expect(a.score).toBeGreaterThan(60);
    expect(svc.resumeApplication(a.resumeCode)?.id).toBe(id);
    expect(() => svc.saveApplication(a)).toThrow();
  });

  it("auto-approves when the policy allows", () => {
    const p = structuredClone(getState().policy);
    p.kinds.driver.review.autoApprove = true;
    p.kinds.driver.review.autoApproveMinScore = 60;
    svc.savePolicy(p, "platform");
    const a = svc.submitApplication(fillDriver());
    expect(a.status).toBe("active");
    expect(a.decision?.by).toBe("auto");
    const st = api.standingByPartnerId(a.partnerId!);
    expect(st).toMatchObject({ status: "active", tier: "probation", canTransact: true });
  });

  it("refuses an incomplete submission", () => {
    const a = svc.newApplication("supplier");
    expect(() => svc.submitApplication(a.id)).toThrow();
  });

  it("info request pauses the SLA and the answer resumes it", () => {
    const a = svc.submitApplication(fillDriver());
    svc.requestInfo(a.id, ["photo"], "الصورة مش واضحة", "منى");
    expect(getState().applications.find((x) => x.id === a.id)!.status).toBe("info_requested");
    at(addHours(t, 5));
    const b = svc.submitApplication(a.id);
    expect(b.status).toBe("under_review");
    expect(b.slaDueAt).toBe(addHours(a.slaDueAt!, 5));
  });

  it("risky approvals need two reviewers; rejections need reasons", () => {
    const a = svc.submitApplication(fillDriver());
    replaceState({ ...getState(), applications: getState().applications.map((x) => (x.id === a.id ? { ...x, risk: 70 } : x)) }, false);
    expect(svc.decide(a.id, "approved", [], "تمام كله سليم", "منى")).toBe("needs_second");
    expect(() => svc.decide(a.id, "approved", [], "تمام كله سليم", "منى")).toThrow();
    const done = svc.decide(a.id, "approved", [], "تمام كله سليم", "طارق");
    expect(done !== "needs_second" && done.decision?.secondBy).toBe("منى");
    const b = svc.submitApplication(fillDriver());
    expect(() => svc.decide(b.id, "rejected", [], "", "منى")).toThrow();
    expect(svc.decide(b.id, "rejected", ["docs_invalid"], "", "منى")).toMatchObject({ status: "rejected" });
  });
});

describe("the stable API other teams use", () => {
  it("standing, logistics shape, credit, and the change feed", () => {
    const karim = getState().partners.find((p) => p.name === "كريم حسن")!;
    const st = api.getStanding(karim.ref);
    expect(st).toMatchObject({ version: 1, status: "suspended", suspended: true, canTransact: false });
    expect(api.toLogisticsStanding(st)).toMatchObject({ status: "suspended", suspended: true });
    const unknown = api.getStanding({ kind: "supplier", refId: "nope" });
    expect(unknown.canTransact).toBe(true);
    expect(api.canTransact({ kind: "supplier", refId: "nope" }, { strict: true }).ok).toBe(false);
    const credit = api.creditLimitFor(DEMO_RESTAURANT_ID);
    expect(credit.level).toBe("verified");
    expect(credit.limit).toBe(major(20_000));
    const seen: string[] = [];
    const off = api.onStandingChange((refs) => seen.push(...refs.map((r) => r.refId)));
    svc.liftPartner(karim.id, "platform");
    off();
    expect(seen).toContain(karim.ref.refId);
    expect(api.getStanding(karim.ref).canTransact).toBe(true);
  });

  it("market escrow: hold → receipt (short) → dispute → decision settles the money", () => {
    const supplier = getState().partners.find((p) => p.name === "ألبان المنوفية")!; // probation: 24h release delay
    const { escrow } = api.holdEscrow({ orderId: "mo-77", restaurantId: DEMO_RESTAURANT_ID, supplierId: supplier.ref.refId, amount: major(2000) });
    expect(escrow?.state).toBe("held");
    expect(api.holdEscrow({ orderId: "mo-77", restaurantId: DEMO_RESTAURANT_ID, supplierId: supplier.ref.refId, amount: major(2000) }).txn.id).toBeTruthy(); // idempotent
    const after = api.confirmReceipt("mo-77", { method: "photo", by: "أمين المخزن", shortAmount: major(300) });
    expect(after?.state).toBe("frozen");
    expect(after?.frozen).toBe(major(300));
    const d = getState().disputes.find((x) => x.status === "open" && x.claimed === major(300))!;
    at(addHours(t, 25));
    svc.runDaily();
    const esc = getState().disputes.find((x) => x.id === d.id)!;
    expect(esc.status).toBe("escalated");
    expect(api.escrowFor("mo-77")?.released).toBe(major(1700)); // the undisputed part, after the 24h delay
    svc.decideDispute(d.id, { outcome: "split", splitPct: 50, penalty: 0, note: "نص ونص" }, "منى");
    const final = api.escrowFor("mo-77")!;
    expect(final.state).toBe("split");
    expect(final.refunded).toBe(major(150));
    expect(final.released).toBe(major(1850));
    expect(getState().ledger.some((l) => l.ref === `dispute:${d.id}:comp`)).toBe(true);
  });

  it("records logistics late penalties once", async () => {
    const { defaultTerms } = await import("@/modules/logistics/lib/terms");
    const terms = defaultTerms();
    const x = { shipmentId: "sh-9", carrierId: "c-9", minutesLate: terms.sla.deliveryGraceMin + 120, freight: major(800), terms };
    expect(api.recordLatePenalty(x)).toBe(true);
    expect(api.recordLatePenalty(x)).toBe(false);
  });

  it("ratings only after a received transaction", () => {
    const tx = getState().txns.find((x) => x.status === "received")!;
    svc.rateTxn(tx.id, tx.buyer, tx.seller, 5, ["on_time"], "");
    expect(() => svc.rateTxn(tx.id, tx.buyer, tx.seller, 4, [], "")).toThrow();
    const placed = getState().txns.find((x) => x.status === "placed")!;
    expect(() => svc.rateTxn(placed.id, placed.buyer, placed.seller, 5, [], "")).toThrow();
  });

  it("the daily run lifts timed suspensions, escalates silent disputes, and writes an audit line", () => {
    at(addHours(t, 24 * 5));
    const r = svc.runDaily();
    expect(r.lifted).toBeGreaterThanOrEqual(1);
    expect(r.disputesEscalated).toBeGreaterThanOrEqual(1);
    expect(getState().audit[0].action).toBe("daily.run");
  });
});
