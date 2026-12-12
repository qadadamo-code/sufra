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
