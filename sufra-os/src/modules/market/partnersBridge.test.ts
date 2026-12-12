import { describe, expect, it } from "vitest";
import { supplierTrust } from "./partnersBridge";
import { marketPartner } from "./hooks";

describe("market ↔ Partners & Trust bridge", () => {
  it("unknown suppliers stay open (not onboarded yet); hooks are installed on import", () => {
    expect(supplierTrust("not-in-partners").canTransact).toBe(true);
    expect(marketPartner().standing("not-in-partners").canTransact).toBe(true);
    const c = marketPartner().restaurantCredit("not-in-partners");
    expect(c?.managed).toBe(false);
  });
});

describe("market orders are source-keyed in Partners", () => {
  it("escrow hold / dispute / GRN release all use { sourceType: market_order }", async () => {
    const { escrowFor, txnFor } = await import("@/modules/partners/api");
    const { marketSource, openPartnersDispute } = await import("./partnersBridge");
    const order = { id: "mo-bridge-1", restaurantId: "r-bridge", supplierId: "s-bridge", totals: { total: 1_000_000 }, grn: null } as never;
    await marketPartner().escrowHold(order);
    const t = txnFor(marketSource("mo-bridge-1"));
    expect(t?.kind).toBe("market_order");
    expect(t?.buyer).toEqual({ kind: "restaurant", refId: "r-bridge" });
    // the GRN comes first (market disputes are opened from the receipt), with the short part held
    await marketPartner().escrowRelease({ ...(order as object), grn: { no: "GRN-9", by: "chef" } } as never, 0);
    expect(txnFor(marketSource("mo-bridge-1"))?.receipt?.method).toBe("grn");
    const ok = openPartnersDispute({ kind: "wrong_qty", lines: [{ lineId: "l1", qty: 1, amount: 200_000 }], note: "ناقص", events: [{ by: "chef" }] } as never, order);
    expect(ok).toBe(true);
    expect(txnFor(marketSource("mo-bridge-1"))?.status).toBe("disputed");
    expect(openPartnersDispute({ kind: "missing", lines: [], note: "", events: [] } as never, { ...(order as object), id: "mo-unpaid" } as never)).toBe(false);
    expect(escrowFor(marketSource("mo-bridge-1"))).not.toBeNull();
    // a short GRN opens the Partners dispute itself; the market dispute then links to it
    const o2 = { ...(order as object), id: "mo-bridge-2" } as never;
    await marketPartner().escrowHold(o2);
    await marketPartner().escrowRelease({ ...(o2 as object), grn: { no: "GRN-10", by: "chef" } } as never, 100_000);
    expect(txnFor(marketSource("mo-bridge-2"))?.status).toBe("disputed");
    expect(openPartnersDispute({ kind: "missing", lines: [{ lineId: "l1", qty: 1, amount: 100_000 }], note: "ناقص كرتونة", events: [] } as never, o2)).toBe(true);
  });
});
