/** api.ts additions for Logistics: suspension requests / reinstatement through the policy, escrow by any source. */
import { beforeEach, describe, expect, it } from "vitest";
import { major } from "@/lib/money";
import { getState, replaceState, setClock } from "./store";
import { seedPartners } from "./seed";
import * as api from "./api";
import * as svc from "./service";

const T = "2026-12-12T10:00:00.000Z";
beforeEach(() => {
  setClock(() => T);
  replaceState(seedPartners(T), false);
});

const activeCarrier = () => getState().partners.find((p) => (p.kind === "shipping_company" || p.kind === "driver") && p.status === "active" && p.warnings.filter((w) => w.expiresAt > T).length === 0)!;

describe("requestSuspension / reinstate", () => {
  it("a request becomes a warning with the evidence and source; suspension only past the limit", () => {
    const p = activeCarrier();
    const limit = getState().policy.kinds[p.kind].tiers.warningsBeforeSuspend;
    const ev = [{ kind: "record" as const, note: "تأخير 3 ساعات", refType: "shipment", refId: "SH-1" }];
    const r1 = api.requestSuspension(p.id, "تأخير متكرر", ev, { source: "logistics" });
    expect(r1.outcome).toBe("warned");
    const w = getState().partners.find((x) => x.id === p.id)!.warnings[0];
    expect(w.source).toBe("logistics");
    expect(w.evidence?.[0].refId).toBe("SH-1");
    expect(getState().audit.some((a) => a.action === "suspension.requested" && a.entityId === p.id)).toBe(true);
    let last = r1;
    for (let i = 0; i < limit; i++) last = api.requestSuspension(p.ref, { ar: "تأخير", en: "Late" }, ev, { source: "logistics" });
    expect(last.outcome).toBe("suspended");
    expect(last.standing!.canTransact).toBe(false);
    expect(api.requestSuspension(p.id, "تاني", ev).outcome).toBe("already_suspended");
  });

  it("severe needs evidence: without it the request is only a warning", () => {
    const p = activeCarrier();
    expect(api.requestSuspension(p.id, "سرقة", [], { severe: true, source: "logistics" }).outcome).toBe("warned");
    const q = getState().partners.find((x) => x.id !== p.id && x.kind === p.kind && x.status === "active")!;
    expect(api.requestSuspension(q.id, "سرقة", [{ kind: "photo", note: "صورة الشحنة", path: "x/evidence/y.jpg" }], { severe: true, source: "logistics" }).outcome).toBe("suspended");
  });

  it("reinstate lifts a suspension, accepts the open appeal, and never lifts a ban", () => {
    const p = activeCarrier();
    api.requestSuspension(p.id, "سرقة", [{ kind: "note", note: "بلاغ" }], { severe: true, source: "logistics" });
    svc.openAppeal(p.id, "suspension", "0", "الشحنة اتسلمت كاملة وده إيصال الاستلام");
    const r = api.reinstate(p.ref, "اتضح إن البلاغ غلط", { source: "logistics" });
    expect(r.outcome).toBe("reinstated");
    const after = getState().partners.find((x) => x.id === p.id)!;
    expect(after.status).toBe("active");
    expect(after.appeals[0].status).toBe("accepted");
    expect(getState().audit[0].action).toBe("status.reinstated");
    expect(api.reinstate(p.id, "تاني").outcome).toBe("already_active");
    expect(api.reinstate("nope", "x").outcome).toBe("not_found");
    const banned = getState().partners.find((x) => x.status === "banned");
    if (banned) expect(api.reinstate(banned.id, "x").outcome).toBe("banned");
  });
});

describe("escrow by any source reference", () => {
  it("a Logistics shipment: hold → lookup → release by proof of delivery; Market's old signature still works", () => {
    const carrier = activeCarrier();
    const buyer = getState().partners.find((p) => p.kind === "restaurant" && p.status === "active")!;
    const src = { sourceType: "shipment" as const, sourceId: "SH-9001" };
    const h = api.holdEscrowFor(src, { buyer: buyer.ref, seller: carrier.ref, amount: major(400), funded: true });
    expect(h.txn.kind).toBe("shipment");
    expect(api.holdEscrowFor(src, { buyer: buyer.ref, seller: carrier.ref, amount: major(400), funded: true }).txn.id).toBe(h.txn.id); // idempotent
    expect(api.txnFor(src)!.id).toBe(h.txn.id);
    const v = api.releaseEscrow(src, { method: "otp", by: "logistics" });
    expect(api.releaseEscrow(src, { method: "otp", by: "logistics" })?.state).toBe(v?.state); // idempotent
    if (h.escrow) {
      expect(api.escrowFor(src)!.escrowId).toBe(h.escrow.escrowId);
      expect(["release_scheduled", "released"]).toContain(v!.state);
    } else expect(v).toBeNull();
    expect(api.txnFor(src)!.status).toBe("received");
    // old Market calls keep working
    const sup = getState().partners.find((p) => p.kind === "supplier" && p.status === "active")!;
    const m = api.holdEscrow({ orderId: "MO-77", restaurantId: buyer.ref.refId, supplierId: sup.ref.refId, amount: major(200), funded: true });
    expect(api.escrowFor("MO-77")?.escrowId ?? null).toBe(m.escrow?.escrowId ?? null);
    expect(api.escrowFor({ sourceType: "market_order", sourceId: "MO-77" })?.escrowId ?? null).toBe(m.escrow?.escrowId ?? null);
    expect(api.escrowFor({ sourceType: "delivery", sourceId: "MO-77" })).toBeNull();
  });
});

describe("Market additions: probation caps and GRN receipts", () => {
  it("standing carries the probation caps only while on probation; checkProbationCaps applies them", () => {
    const s = getState();
    const sup = s.partners.find((p) => p.kind === "supplier" && p.status === "active")!;
    const caps = api.probationCaps("supplier");
    expect(caps.maxOrderValue).toBe(s.policy.kinds.supplier.tiers.probationCaps.maxOrderValue);
    expect(caps.maxOpenOrders).toBeGreaterThan(0);
    // put the supplier on probation / take it off
    replaceState({ ...s, partners: s.partners.map((p) => (p.id === sup.id ? { ...p, tier: "probation" as const } : p)) }, false);
    const st = api.getStanding(sup.ref);
    expect(st.limits).toEqual(caps);
    expect(api.checkProbationCaps(sup.ref, { orderValue: caps.maxOrderValue!, openOrders: 0 })).toMatchObject({ ok: true, reason: null });
    expect(api.checkProbationCaps(sup.ref, { orderValue: caps.maxOrderValue! + 1, openOrders: 0 })).toMatchObject({ ok: false, reason: "max_order_value" });
    expect(api.checkProbationCaps(sup.ref, { orderValue: major(10), openOrders: caps.maxOpenOrders! })).toMatchObject({ ok: false, reason: "max_open_orders" });
    replaceState({ ...getState(), partners: getState().partners.map((p) => (p.id === sup.id ? { ...p, tier: "approved" as const } : p)) }, false);
    expect(api.getStanding(sup.ref).limits).toBeNull();
    expect(api.checkProbationCaps(sup.ref, { orderValue: major(10_000_000), openOrders: 999 }).ok).toBe(true);
    // unknown partners are not capped
    expect(api.getStanding({ kind: "supplier", refId: "nobody" }).limits).toBeNull();
  });

  it("a policy stored before caps existed gets the defaults (and suppliers get the GRN method)", async () => {
    const { withDefaults, defaultPolicy } = await import("./policy");
    const old = defaultPolicy();
    const stripped = JSON.parse(JSON.stringify(old)) as typeof old;
    for (const k of Object.keys(stripped.kinds) as (keyof typeof stripped.kinds)[]) delete (stripped.kinds[k].tiers as Partial<typeof old.kinds.supplier.tiers>).probationCaps;
    stripped.kinds.supplier.trust.receiptMethods = ["otp", "photo"];
    const p = withDefaults(stripped);
    expect(p.kinds.driver.tiers.probationCaps).toEqual(old.kinds.driver.tiers.probationCaps);
    expect(p.kinds.supplier.trust.receiptMethods).toContain("grn");
    // an admin who removed GRN on a current policy keeps it removed
    const current = JSON.parse(JSON.stringify(old)) as typeof old;
    current.kinds.supplier.trust.receiptMethods = ["otp"];
    expect(withDefaults(current).kinds.supplier.trust.receiptMethods).toEqual(["otp"]);
  });

  it("confirmReceipt with method grn stores the GRN number; without it the call is refused", () => {
    const buyer = getState().partners.find((p) => p.kind === "restaurant" && p.status === "active")!;
    const sup = getState().partners.find((p) => p.kind === "supplier" && p.status === "active")!;
    api.holdEscrow({ orderId: "MO-GRN", restaurantId: buyer.ref.refId, supplierId: sup.ref.refId, amount: major(300), funded: true });
    expect(() => api.confirmReceipt("MO-GRN", { method: "grn", by: "market" })).toThrow(/GRN/);
    expect(api.txnFor({ sourceType: "market_order", sourceId: "MO-GRN" })!.receipt).toBeNull();
    api.confirmReceipt("MO-GRN", { method: "grn", grnRef: " GRN-000123 ", by: "market" });
    const t = api.txnFor({ sourceType: "market_order", sourceId: "MO-GRN" })!;
    expect(t.status).toBe("received");
    expect(t.receipt).toMatchObject({ method: "grn", grnRef: "GRN-000123" });
    // the old call shape still works (otp, no grnRef)
    api.holdEscrow({ orderId: "MO-OTP", restaurantId: buyer.ref.refId, supplierId: sup.ref.refId, amount: major(100), funded: true });
    api.confirmReceipt("MO-OTP", { method: "otp", by: "market" });
    expect(api.txnFor({ sourceType: "market_order", sourceId: "MO-OTP" })!.receipt?.grnRef).toBeUndefined();
  });
});

describe("openDisputeFor (Market's dispute on its order)", () => {
  it("opens one dispute on the source's transaction, freezes the claim, and is idempotent", () => {
    const buyer = getState().partners.find((p) => p.kind === "restaurant" && p.status === "active")!;
    const sup = getState().partners.find((p) => p.kind === "supplier" && p.status === "active")!;
    const src = { sourceType: "market_order" as const, sourceId: "MO-DSP" };
    const x = { openedBy: buyer.ref, against: sup.ref, reason: "quality" as const, claimed: major(50), description: "الطماطم بايظة في نص الكرتونة", by: "market" };
    expect(api.openDisputeFor({ sourceType: "market_order", sourceId: "none" }, x)).toBeNull();
    const h = api.holdEscrow({ orderId: "MO-DSP", restaurantId: buyer.ref.refId, supplierId: sup.ref.refId, amount: major(300), funded: true });
    expect(api.openDisputeFor(src, x)).toBeNull(); // nothing delivered yet
    api.confirmReceipt("MO-DSP", { method: "otp", by: "market" });
    const d = api.openDisputeFor(src, x)!;
    expect(d.txnId).toBe(h.txn.id);
    expect(api.openDisputeFor(src, x)!.id).toBe(d.id);
    expect(getState().disputes.filter((y) => y.txnId === h.txn.id)).toHaveLength(1);
    expect(api.txnFor(src)!.status).toBe("disputed");
  });
});
