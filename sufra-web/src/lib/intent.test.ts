import { describe, expect, it } from "vitest";
import { loadSaved, parseIntent, relaxOptions, saveSearch, vegFriendly } from "./intent";
import { restaurants } from "./data";
import { matchScore } from "./search";

describe("search intent", () => {
  it("Egyptian Arabic: type + features + time, the rest stays a text query", () => {
    const i = parseIntent("كافيه فيه واي فاي مفتوح دلوقتي قريب");
    expect(i.type).toBe("cafe");
    expect(i.amenities).toEqual(["wifi"]);
    expect(i.open).toBe(true);
    expect(i.near).toBe(true);
    expect(i.rest).toBe("");
  });
  it("English + typos via synonyms, keeps dish words", () => {
    const i = parseIntent("cheap koshari with outdoor seating");
    expect(i.cheap).toBe(true);
    expect(i.amenities).toContain("outdoor");
    expect(i.rest).toMatch(/كشري|koshari/);
  });
  it("shisha / family / parking / veg / rooftop", () => {
    const i = parseIntent("مكان عائلي فيه شيشة وركنة ونباتي على الروف");
    expect(i.amenities).toEqual(expect.arrayContaining(["kids", "shisha", "parking", "rooftop"]));
    expect(i.veg).toBe(true);
  });
  it("plain queries are untouched", () => {
    expect(parseIntent("أبو طارق").chips).toEqual([]);
    expect(parseIntent("أبو طارق").rest.length).toBeGreaterThan(0);
  });
  it("new synonyms make feature words searchable in text too", () => {
    expect(restaurants.some((r) => matchScore(r, "koshary") > 0)).toBe(true);
  });
});

describe("relax + saved + veg", () => {
  it("suggests the filter that brings back the most places", () => {
    const r = relaxOptions(["open", "wifi", "km"], (k) => ({ open: 0, wifi: 12, km: 4 })[k]!);
    expect(r.map((x) => x.key)).toEqual(["wifi", "km"]);
  });
  it("saved searches dedupe by filters (ignoring view/sort) and cap at 12", () => {
    let l = saveSearch([], "واي فاي", "city=cairo&am=wifi", 1);
    l = saveSearch(l, "واي فاي 2", "city=cairo&am=wifi&view=map", 2);
    expect(l).toHaveLength(1);
    for (let k = 0; k < 20; k++) l = saveSearch(l, `s${k}`, `q=${k}`, 10 + k);
    expect(l).toHaveLength(12);
    expect(loadSaved({ getItem: () => "garbage" })).toEqual([]);
  });
  it("veg-friendly is an estimate from the cuisine", () => {
    const eg = restaurants.find((r) => r.cuisine === "egyptian")!;
    expect(vegFriendly(eg)).toBe(true);
  });
});
