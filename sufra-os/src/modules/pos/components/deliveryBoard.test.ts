import { describe, expect, it } from "vitest";
import { rankOf, stageOf } from "./DeliveryBoard";

describe("delivery board", () => {
  it("works out the stage", () => {
    expect(stageOf({ deliveryStatus: "pending" }, [{ status: "sent" }, { status: "ready" }])).toBe("kitchen");
    expect(stageOf({ deliveryStatus: "pending" }, [{ status: "ready" }, { status: "void" }])).toBe("pass");
    expect(stageOf({ deliveryStatus: "picked_up" }, [{ status: "sent" }])).toBe("road");
    expect(stageOf({ deliveryStatus: "delivered" }, [])).toBe("delivered");
  });
  it("orders open before closed, as Saqr listed", () => {
    const order = [rankOf(true, "kitchen"), rankOf(true, "pass"), rankOf(true, "road"), rankOf(true, "delivered"), rankOf(false, "road"), rankOf(false, "pass"), rankOf(false, "delivered")];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});
