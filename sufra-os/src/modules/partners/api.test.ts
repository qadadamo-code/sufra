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
