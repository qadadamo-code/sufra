import { describe, expect, it } from "vitest";
import { BUSINESS_TYPES, SIZE_TIERS, buildPreset, rolesFor, DEFAULT_PROFILE, MODIFIERS } from "./presets";
import { categoryPresetFor, dayCloseBlockers, discountNeedsApproval, inCurrency, isAllergyNote, isKitchenOnly, kitchenNote, notesFor, profileOf, reasonsOf, receiptNote, roundTotal, serviceRateFor } from "./profile";
import { channelsFor, planApply } from "./apply";

const NOW = "2026-12-12T10:00:00.000Z";

describe("presets", () => {
  it("every business type and size builds a complete profile", () => {
    for (const t of BUSINESS_TYPES)
      for (const s of SIZE_TIERS) {
        const p = buildPreset(t.id, s.id);
        expect(p.businessType).toBe(t.id);
        expect(p.menu.categories.length).toBeGreaterThan(2);
        expect(p.kitchen.stations.length).toBeGreaterThan(1);
        expect(p.pos.voidReasons.length).toBeGreaterThan(2);
        expect(p.pos.paymentMethods.some((m) => m.kind === "cash" && m.on)).toBe(true);
        // every category routes to a station of the preset
        for (const c of p.menu.categories) expect(p.kitchen.stations.map((x) => x.key)).toContain(c.station);
        // every category's modifiers exist as templates
        for (const c of p.menu.categories) for (const m of c.modifiers) expect(MODIFIERS[m]).toBeTruthy();
        expect(p.roles.length).toBeGreaterThanOrEqual(3);
      }
  });

  it("is generic: no restaurant's own names", () => {
    const text = JSON.stringify(BUSINESS_TYPES.map((t) => buildPreset(t.id, "chain")));
    for (const bad of ["Westeros", "Bonbell", "Saqr", "صقر", "Mondial", "Speed"]) expect(text).not.toContain(bad);
  });

  it("presets are independent copies", () => {
    const a = buildPreset("cafe");
    a.pos.voidReasons.push("x");
    expect(buildPreset("cafe").pos.voidReasons).not.toContain("x");
  });

  it("shapes follow the kind of restaurant", () => {
    const fine = buildPreset("fine", "large");
    expect(fine.pos.seats && fine.pos.courses).toBe(true);
    expect(fine.pos.serviceCharge.removable).toBe(false);
    const cloud = buildPreset("cloud");
    expect(cloud.pos.orderTypes.dineIn).toBe(false);
    expect(cloud.pos.tableService).toBe("none");
    expect(cloud.pos.serviceCharge.rate).toBe(0);
    const cafe = buildPreset("cafe");
    expect(cafe.pos.tableService).toBe("counter");
    expect(cafe.notes.modifierTemplates.map((m) => m.key)).toContain("sugar");
    expect(buildPreset("bakery").pos.barcode).toBe(true);
    expect(buildPreset("pizza").notes.modifierTemplates.map((m) => m.key)).toEqual(expect.arrayContaining(["pizzaSize", "crust"]));
  });

  it("size tightens approvals", () => {
    expect(buildPreset("casual", "small").pos.approvals.voidAfterSend).toBe("reason");
    expect(buildPreset("casual", "chain").pos.approvals.maxDiscountPct).toBeLessThanOrEqual(5);
    expect(buildPreset("casual", "chain").pos.dayClose.perDevice).toBe(true);
    expect(rolesFor("small", "cafe").length).toBeLessThan(rolesFor("chain", "cafe").length);
    expect(rolesFor("small", "cafe").find((r) => r.role === "chef")?.name).toBe("باريستا");
    expect(rolesFor("medium", "cloud").some((r) => r.id === "captain")).toBe(false);
  });
});

describe("profile rules", () => {
  it("fills a missing or partial profile from the defaults", () => {
    expect(profileOf(null)).toBe(DEFAULT_PROFILE);
    const p = profileOf({ profile: { pos: { voidReasons: ["a"] }, notes: { maxChips: 3 } } });
    expect(p.pos.voidReasons).toEqual(["a"]);
    expect(p.pos.discountReasons.length).toBeGreaterThan(0);
    expect(p.pos.approvals.maxDiscountPct).toBe(DEFAULT_PROFILE.pos.approvals.maxDiscountPct);
    expect(p.notes.maxChips).toBe(3);
  });

  it("matches categories by name and gives their notes first", () => {
    const p = buildPreset("grill");
    expect(categoryPresetFor(p, { ar: "برجر", en: "" })?.key).toBe("burgers");
    expect(categoryPresetFor(p, "Burgers")?.key).toBe("burgers");
    expect(categoryPresetFor(p, { ar: "برجر بيف", en: "" })?.key).toBe("burgers");
    expect(categoryPresetFor(p, "كشري")).toBeNull();
    const chips = notesFor(p, { ar: "برجر" }, ["من غير بصل", "صوص زيادة"]);
    expect(chips[0]).toBe("من غير بصل");
    expect(chips.filter((x) => x === "من غير بصل").length).toBe(1);
    expect(chips).toContain("صوص زيادة");
    expect(chips.length).toBeLessThanOrEqual(p.notes.maxChips);
    const off = { ...p, notes: { ...p.notes, learnFromHistory: false } };
    expect(notesFor(off, "برجر", ["صوص زيادة"])).not.toContain("صوص زيادة");
  });

  it("allergy and kitchen-only notes", () => {
    const p = DEFAULT_PROFILE;
    expect(isAllergyNote(p, "عنده حساسية مكسرات")).toBe(true);
    expect(isAllergyNote(p, "من غير بصل")).toBe(false);
    expect(isKitchenOnly(p, "! الزبون صعب")).toBe(true);
    expect(kitchenNote(p, "! الزبون صعب")).toBe("الزبون صعب");
    expect(receiptNote(p, "من غير بصل")).toBe("");
    const onReceipt = { ...p, notes: { ...p.notes, notesOnReceipt: true } };
    expect(receiptNote(onReceipt, "من غير بصل")).toBe("من غير بصل");
    expect(receiptNote(onReceipt, "! سر")).toBe("");
  });

  it("reasons, approvals, service, currency, rounding, day close", () => {
    const p = buildPreset("casual", "medium");
    expect(reasonsOf(p, "void")[0]).toEqual({ ar: p.pos.voidReasons[0], en: p.pos.voidReasons[0] });
    expect(discountNeedsApproval(p, p.pos.approvals.maxDiscountPct)).toBe(false);
    expect(discountNeedsApproval(p, p.pos.approvals.maxDiscountPct + 1)).toBe(true);
    expect(serviceRateFor(p, "dine_in", 2)).toBe(12);
    expect(serviceRateFor(p, "takeaway", 2)).toBe(0);
    const min = { ...p, pos: { ...p.pos, serviceCharge: { ...p.pos.serviceCharge, minGuests: 6 } } };
    expect(serviceRateFor(min, "dine_in", 4)).toBe(0);
    expect(serviceRateFor(min, "dine_in", 6)).toBe(12);
    expect(inCurrency(p, 500, "USD")).toBeNull();
    const fx = { ...p, pos: { ...p.pos, multiCurrency: { ...p.pos.multiCurrency, on: true } } };
    expect(inCurrency(fx, 500, "USD")).toBe(10);
    expect(roundTotal({ ...p, pos: { ...p.pos, rounding: 5 } }, 117)).toBe(115);
    expect(roundTotal({ ...p, pos: { ...p.pos, rounding: 0.5 } }, 117.3)).toBe(117.5);
    expect(roundTotal(p, 117.3)).toBe(117.3);
    const all = new Set(p.pos.dayClose.steps.map((s) => s.id));
    expect(dayCloseBlockers(p, all)).toEqual([]);
    expect(dayCloseBlockers(p, new Set()).length).toBe(p.pos.dayClose.steps.filter((s) => s.required).length);
  });
});

describe("apply", () => {
  const tax = { vatRegistered: true, vatRate: 14, vatCode: { type: "T1", subType: "V009" }, serviceRate: 12, serviceModes: ["dine_in" as const], vatOnService: true, serviceCode: null, priceMode: "inclusive" as const, vatOnDelivery: true, taxDecimals: 2, taxId: "", commercialRegister: "", activityCode: "" };
  const invoice = { header: { ar: "", en: "" }, footer: { ar: "", en: "" }, showLogo: false, showQr: false, showTaxBreakdown: true, showWaiter: true, language: "ar" as const, paperWidth: 80 as const };

  it("adds only what is missing and maps the profile onto settings", () => {
    const p = buildPreset("cafe", "small");
    const plan = planApply(p, {
      settings: { tax, tipsEnabled: false, discountApprovalPct: 10, salesChannels: [], kitchen: undefined, invoice },
      categories: [{ id: "c1", name: { ar: "مشروبات ساخنة", en: "" } }],
      stations: [{ id: "s1", name: { ar: "البار", en: "Bar" } }],
      groups: [{ id: "g1", name: { ar: "السكر", en: "" } }],
      now: NOW,
    });
    expect(plan.categories.map((c) => c.key)).not.toContain("hot");
    expect(plan.categories.length).toBe(p.menu.categories.length - 1);
    expect(plan.stations.map((s) => s.key)).not.toContain("bar");
    expect(plan.groups.map((g) => g.key)).not.toContain("sugar");
    expect(plan.settings.profile.appliedAt).toBe(NOW);
    expect(plan.settings.tax?.serviceRate).toBe(0);
    expect(plan.settings.tipsEnabled).toBe(p.pos.tips.on);
    expect(plan.settings.discountApprovalPct).toBe(p.pos.approvals.maxDiscountPct);
    expect(plan.settings.kitchen).toEqual({ amberMin: p.kitchen.amberMin, redMin: p.kitchen.redMin, sound: p.kitchen.sound });
    // required groups need at least one pick
    for (const g of plan.groups) if (g.required) expect(g.min).toBeGreaterThanOrEqual(1);
  });

  it("channels follow the order types and keep a restaurant's own channels", () => {
    const cloud = buildPreset("cloud");
    const fresh = channelsFor(cloud, undefined, true);
    expect(fresh.find((c) => c.kind === "dine_in")?.visible).toBe(false);
    expect(fresh.find((c) => c.kind === "aggregator")?.markupPct).toBe(cloud.menu.aggregatorMarkupPct);
    expect(fresh.every((c) => c.tax)).toBe(true);
    const own = [{ id: "x", name: "صالة VIP", kind: "dine_in" as const, level: 1 as const, tax: true, service: true, visible: true }, { id: "y", name: "تيك", kind: "takeaway" as const, level: 1 as const, tax: true, service: false, visible: false }];
    const kept = channelsFor(cloud, own, true);
    expect(kept.map((c) => c.id)).toEqual(["x", "y"]);
    expect(kept[0].visible).toBe(false);
    expect(kept[1].visible).toBe(false);
  });
});

import { parseNums, setPath } from "./ProfileSettings";
describe("profile editor helpers", () => {
  it("setPath writes deep without mutating", () => {
    const p = buildPreset("cafe", "small");
    const q = setPath(p, "pos.tips.on", !p.pos.tips.on);
    expect(q.pos.tips.on).toBe(!p.pos.tips.on);
    expect(q.pos.voidReasons).toBe(p.pos.voidReasons);
    expect(q).not.toBe(p);
  });
  it("parseNums accepts Arabic commas and drops junk", () => {
    expect(parseNums("10، 15 ,x, 20")).toEqual([10, 15, 20]);
    expect(parseNums("")).toEqual([]);
  });
});
