import { describe, expect, it } from "vitest";
import { channelFor, defaultChannels, modeOf, soldOn, soldPatch } from "./channels";

describe("قنوات البيع لكل صنف", () => {
  const [dine, take, , talabat] = defaultChannels(null);
  it("an item switched off for a channel is gone from it only", () => {
    const item = { offChannels: [talabat.id], hiddenOn: [] };
    expect(soldOn(item, talabat)).toBe(false);
    expect(soldOn(item, dine)).toBe(true);
    expect(soldOn(soldPatch(item, talabat, true), talabat)).toBe(true);
  });
  it("switching on lifts an old kind-wide hide", () => {
    const item = { offChannels: [], hiddenOn: ["dine_in" as const] };
    expect(soldOn(item, dine)).toBe(false);
    expect(soldPatch(item, dine, true)).toEqual({ offChannels: [], hiddenOn: [] });
  });
  it("aggregators take orders as pick-up and are found by id", () => {
    expect(talabat.kind).toBe("aggregator");
    expect(modeOf("aggregator")).toBe("takeaway");
    expect(channelFor({ salesChannels: [], tax: null as never }, { channelId: "talabat", mode: "takeaway" })?.id).toBe("talabat");
    expect(channelFor({ salesChannels: [], tax: null as never }, { channelId: null, mode: "takeaway" })?.id).toBe(take.id);
  });
});

describe("channel markup (شركات التوصيل والتطبيقات)", () => {
  it("adds the % on the level price and rounds up to a whole pound", async () => {
    const { channelPrice, priced } = await import("./channels");
    const item = { price: 100_00000 as never, price2: null, price3: null } as never;
    expect(channelPrice(item, { level: 1, markupPct: 0 })).toBe(100_00000);
    expect(channelPrice(item, { level: 1, markupPct: 15 })).toBe(115_00000);
    expect(channelPrice({ price: 9_950_000, price2: null, price3: null } as never, { level: 1, markupPct: 10 })).toBe(110 * 100_000);
    expect(priced({ level: 1, markupPct: 0 })).toBe(false);
    expect(priced({ level: 1, markupPct: 5 })).toBe(true);
  });
});
