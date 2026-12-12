import { describe, expect, it } from "vitest";
import { cairoDate, eligible, FREQ_CAP_PER_DAY, pickSponsored, recordSeen, SPONSORED_LABEL, type SponsoredAd } from "./sponsored";
import { SPONSORED_ADS } from "./sponsored-config";
import { bySlug } from "./data";

const ad = (x: Partial<SponsoredAd>): SponsoredAd => ({ id: "a", slug: "s", placement: "search_top", status: "live", bidModel: "cpc", bid: 300, quality: 0.6, bookingRate: 0.1, dailyBudget: 10_000, spentToday: 0, startsOn: "2026-01-01", endsOn: "2026-12-31", targeting: { cities: ["cairo"], areas: [], cuisines: [] }, ...x });
const q = { placement: "search_top" as const, city: "cairo", date: "2026-06-01" };
const known = new Set(["s", "t", "u", "v"]);

describe("sponsored selection", () => {
  it("label is fixed and Arabic-first", () => expect(SPONSORED_LABEL.ar).toBe("مُموَّل"));
  it("only live, in-date, in-budget, good-quality ads", () => {
    expect(eligible(ad({}), q)).toBe(true);
    expect(eligible(ad({ status: "approved" }), q)).toBe(false);
    expect(eligible(ad({ status: "pending_review" }), q)).toBe(false);
    expect(eligible(ad({ endsOn: "2026-05-31" }), q)).toBe(false);
    expect(eligible(ad({ spentToday: 10_000 }), q)).toBe(false);
    expect(eligible(ad({ quality: 0.2 }), q)).toBe(false);
  });
  it("targets city, area and cuisine", () => {
    expect(eligible(ad({}), { ...q, city: "alex" })).toBe(false);
    expect(eligible(ad({ targeting: { cities: [], areas: ["maadi"], cuisines: [] } }), { ...q, area: "zamalek" })).toBe(false);
    expect(eligible(ad({ targeting: { cities: [], areas: ["maadi"], cuisines: [] } }), { ...q, area: "maadi" })).toBe(true);
    expect(eligible(ad({ targeting: { cities: [], areas: ["maadi"], cuisines: [] } }), q)).toBe(false); // area ad needs an area/cuisine search
    expect(eligible(ad({ targeting: { cities: [], areas: [], cuisines: ["grill"] } }), { ...q, cuisine: "pizza" })).toBe(false);
  });
  it("ranks by bid × quality, CPB converted with booking rate, slots capped", () => {
    const ads = [ad({ id: "1", slug: "s", bid: 300, quality: 0.5 }), ad({ id: "2", slug: "t", bid: 200, quality: 0.9 }), ad({ id: "3", slug: "u", bidModel: "cpb", bid: 3000, bookingRate: 0.1, quality: 0.6 })];
    expect(pickSponsored(ads, q, { known }).map((a) => a.id)).toEqual(["2", "3"]);
  });
  it("drops unknown slugs, excluded slugs and duplicates", () => {
    const ads = [ad({ id: "1", slug: "gone" }), ad({ id: "2", slug: "s" }), ad({ id: "3", slug: "s", bid: 100 }), ad({ id: "4", slug: "t" })];
    expect(pickSponsored(ads, q, { known, exclude: new Set(["t"]) }).map((a) => a.id)).toEqual(["2"]);
  });
  it("frequency cap per browser per day, reset on a new date", () => {
    let st = recordSeen(null, "2026-06-01", []);
    for (let i = 0; i < FREQ_CAP_PER_DAY; i++) st = recordSeen(st, "2026-06-01", ["1"]);
    expect(pickSponsored([ad({ id: "1" })], q, { known, seen: st.seen })).toEqual([]);
    expect(recordSeen(st, "2026-06-02", ["1"]).seen["1"]).toBe(1);
  });
  it("Cairo date", () => expect(cairoDate(new Date("2026-06-01T22:30:00Z"))).toBe("2026-06-02"));
  it("demo feed points at real marketplace places", () => {
    for (const a of SPONSORED_ADS) expect(bySlug[a.slug], a.slug).toBeTruthy();
  });
});
