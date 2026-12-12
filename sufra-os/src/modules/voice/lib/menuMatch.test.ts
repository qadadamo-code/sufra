import { describe, expect, it } from "vitest";
import { bestItem, fromGuestMenu, matchCategory, matchItems, stemTokens, within } from "./menuMatch";
import { MENU } from "./testMenu";

describe("menu matching", () => {
  it("normalises ال, ة/ه and plural endings", () => {
    expect(stemTokens("الكفتة المشوية")).toEqual(["كفت", "مشوي"]);
    expect(within("كشرى", "كشري", 1)).toBe(true);
    expect(within("ملوخيه", "فراخ", 1)).toBe(false);
  });
  it("finds items by Arabic, English, partial and misspelled names", () => {
    expect(bestItem("عايز كشري", MENU)?.id).toBe("i-koshary");
    expect(bestItem("الملوخية", MENU)?.id).toBe("i-molokhia");
    expect(bestItem("one grilled kofta please", MENU)?.id).toBe("i-kofta");
    expect(bestItem("بيبسى", MENU)?.id).toBe("i-pepsi");
    expect(bestItem("بسبوسه", MENU)?.id).toBe("i-basbousa");
    expect(bestItem("بيتزا", MENU)).toBeNull();
  });
  it("aliases win", () => {
    expect(bestItem("واحد الطبق الكبير", { ...MENU, aliases: [{ say: "الطبق الكبير", itemId: "i-fattah" }] })?.id).toBe("i-fattah");
  });
  it("ranks the better match first", () => {
    const m = matchItems("رز بلبن", MENU);
    expect(m[0].item.id).toBe("i-ruz");
  });
  it("matches categories", () => {
    expect(matchCategory("الحلويات", MENU)?.id).toBe("c-dessert");
    expect(matchCategory("drinks", MENU)?.id).toBe("c-drinks");
  });
  it("adapts the guest menu (units → major)", () => {
    const vm = fromGuestMenu({
      restaurant: { id: "r", slug: "s", name: { ar: "س", en: "S" }, currency: "EGP", brandColor: "#000" },
      branch: null,
      table: null,
      categories: [{ id: "c", name: { ar: "ق", en: "C" }, sort: 1, icon: "" }],
      items: [{ id: "i", categoryId: "c", name: { ar: "كشري", en: "K" }, description: { ar: "", en: "" }, price: 7_500_000, tags: [], available: true, modifierGroupIds: [], imageUrl: null }],
      modifierGroups: [],
      modifiers: [],
      qrOrdering: { enabled: true, allowServiceCalls: true },
      pricing: { priceMode: "inclusive", serviceRate: 0, vatRate: 0, vatRegistered: false },
    });
    expect(vm.items[0].price).toBe(75);
  });
});
