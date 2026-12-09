import { describe, expect, it } from "vitest";
import { financeDb } from "../../finance/testDb";
import { findDuplicate, repeatsInScan, similarity } from "./dedupe";
import { applyImport, extraGroups, priceOf, problems, SAMPLE_MENU, sizeGroup, toReview, undoImport, units } from "./importPlan";
import { matchSupplier, prefillTotals, SAMPLE_RECEIPT, toPrefill } from "./receipt";

const row = (id: string, ar: string, en = "", price = 0) => ({ id, name: { ar, en }, price });

describe("duplicate detection", () => {
  it("finds the same dish written differently", () => {
    const menu = [row("a", "شاورمة فراخ", "Chicken Shawarma"), row("b", "كشري", "Koshary"), row("c", "عصير مانجا", "Mango juice")];
    expect(findDuplicate({ ar: "شاورما فراخ", en: "" }, menu)).toMatchObject({ id: "a", by: "exact" });
    expect(findDuplicate({ ar: "الكشري", en: "" }, menu)).toMatchObject({ id: "b" });
    expect(findDuplicate({ ar: "", en: "chicken shawarma!" }, menu)).toMatchObject({ id: "a", by: "exact" });
    expect(findDuplicate({ ar: "", en: "Mango juices" }, menu)).toMatchObject({ id: "c", by: "similar" });
    expect(findDuplicate({ ar: "فول", en: "Foul" }, menu)).toBeNull();
    expect(findDuplicate({ ar: "كشري", en: "" }, menu, new Set(["b"]))).toBeNull();
  });
  it("similarity is symmetric and bounded", () => {
    expect(similarity("كشري", "كشري")).toBe(1);
    expect(similarity("abc", "")).toBe(0);
    expect(similarity("Grilled chicken", "grilled chiken")).toBeGreaterThan(0.86);
    expect(similarity("Grilled chicken", "Fried fish")).toBeLessThan(0.4);
    expect(similarity("a b", "b a")).toBe(similarity("b a", "a b"));
  });
  it("spots items read twice in one scan", () => {
    expect([...repeatsInScan([{ ar: "كشري", en: "" }, { ar: "شاي", en: "" }, { ar: "الكشري", en: "Koshary" }])]).toEqual([[2, 0]]);
  });
});

describe("import mapping", () => {
  const menu = { cats: [{ id: "c-drinks", name: { ar: "المشروبات", en: "Drinks" } }], items: [{ id: "i-tea", name: { ar: "شاي بالنعناع", en: "Mint tea" }, price: units(12) }] };
  const st = toReview(SAMPLE_MENU, menu);

  it("maps categories by name and marks duplicates and repeats", () => {
    expect(st.cats.map((c) => c.target)).toEqual(["new", "new", "existing:c-drinks"]);
    const tea = st.rows.find((r) => r.nameAr === "شاي بالنعناع")!;
    expect(tea).toMatchObject({ action: "update", dupOf: "i-tea", dupScore: 1 });
    const koshary = st.rows.filter((r) => r.nameAr === "كشري");
    expect(koshary.map((r) => r.action)).toEqual(["new", "skip"]);
    expect(koshary[1].repeatOf).toBe(koshary[0].key);
  });
  it("turns sizes into a required size group priced by difference", () => {
    const g = sizeGroup([{ nameAr: "كبير", nameEn: "L", price: 75 }, { nameAr: "صغير", nameEn: "S", price: 45 }, { nameAr: "وسط", nameEn: "M", price: 60 }])!;
    expect(g.base).toBe(45);
    expect(g.group).toMatchObject({ required: true, min: 1, max: 1, multi: false });
    expect(g.options.map((o) => [o.name.ar, o.price / units(1), o.isDefault])).toEqual([["صغير", 0, true], ["وسط", 15, false], ["كبير", 30, false]]);
    expect(sizeGroup([{ nameAr: "واحد", nameEn: "", price: 10 }])).toBeNull();
    expect(priceOf({ price: 99, sizes: [{ nameAr: "S", nameEn: "", price: 45 }, { nameAr: "L", nameEn: "", price: 75 }] })).toBe(units(45));
  });
  it("extras keep required / multi as group limits", () => {
    const [g] = extraGroups([{ groupAr: "إضافات", groupEn: "Extras", required: false, multi: true, options: [{ nameAr: "بيض", nameEn: "Egg", price: 10 }, { nameAr: "جبنة", nameEn: "Cheese", price: 12.5 }] }]);
    expect(g.group).toMatchObject({ min: 0, max: 2, multi: true });
    expect(g.options[1].price).toBe(units(12.5));
  });
  it("lists what blocks the import", () => {
    expect(problems(st)).toEqual(["1 صنف من غير سعر"]); // the unreadable tagine price
    const fixed = { ...st, rows: st.rows.map((r) => (r.price === null && !r.sizes.length ? { ...r, price: 140 } : r)) };
    expect(problems(fixed)).toEqual([]);
    expect(problems({ ...st, rows: st.rows.map((r) => ({ ...r, action: "skip" as const })) })).toEqual(["مفيش أصناف مختارة للاستيراد"]);
  });
});

describe("applyImport / undoImport on the local database", () => {
  it("writes categories, items, option groups; updates the duplicate; undo restores everything", async () => {
    const db = await financeDb();
    const before = { cats: await db.list("menuCategories"), items: await db.list("menuItems"), groups: await db.list("modifierGroups"), mods: await db.list("modifiers") };
    // an item already on the menu that the scan updates
    const cat = before.cats[0] ?? (await db.insert("menuCategories", { name: { ar: "المشروبات", en: "Drinks" }, sort: 1, color: "#0d5a53", icon: "cup", stationId: null, active: true }));
    const tea = await db.insert("menuItems", { categoryId: cat.id, name: { ar: "شاي بالنعناع", en: "" }, description: { ar: "", en: "" }, price: units(12), cost: null, sku: null, stationId: null, modifierGroupIds: [], tags: [], prepMinutes: 5, available: true, vatExempt: false, imageUrl: null, sort: 99, active: true });
    const menu = { cats: await db.list("menuCategories"), items: await db.list("menuItems") };
    const st = toReview(SAMPLE_MENU, menu);
    st.rows = st.rows.map((r) => (r.price === null && !r.sizes.length ? { ...r, price: 140 } : r));
    const log = await applyImport(db, st, menu, null);
    const items = await db.list("menuItems");
    const added = items.filter((i) => log.inserted.some((x) => x.c === "menuItems" && x.id === i.id));
    expect(log.counts.added).toBe(added.length);
    expect(log.counts.updated).toBe(log.updated.length);
    expect(log.updated.some((u) => u.id === tea.id)).toBe(true);
    expect((await db.get("menuItems", tea.id))!.price).toBe(units(15));
    expect((await db.get("menuItems", tea.id))!.name.en).toBe("Mint tea");
    const koshary = added.find((i) => i.name.ar === "كشري")!;
    expect(koshary.price).toBe(units(45));
    expect(koshary.modifierGroupIds).toHaveLength(1);
    const sizeMods = (await db.list("modifiers")).filter((m) => m.groupId === koshary.modifierGroupIds[0]);
    expect(sizeMods.map((m) => m.price / units(1)).sort((a, b) => a - b)).toEqual([0, 15, 30]);
    const foul = added.find((i) => i.name.ar === "فول بالزيت الحار")!;
    expect(foul.description.ar).toContain("يقدم مع عيش بلدي");
    expect(foul.tags).toEqual(["veg"]);
    expect(log.counts.categories).toBeGreaterThanOrEqual(1);

    await undoImport(db, log);
    expect((await db.list("menuItems")).length).toBe(before.items.length + 1); // + the tea we added ourselves
    expect((await db.list("modifierGroups")).length).toBe(before.groups.length);
    expect((await db.list("modifiers")).length).toBe(before.mods.length);
    expect((await db.get("menuItems", tea.id))!.price).toBe(units(12));
    expect((await db.get("menuItems", tea.id))!.name.en).toBe("");
  });
});

describe("supplier invoice → purchase invoice prefill", () => {
  const suppliers = [{ id: "s1", name: "النيل للخضار", status: "active", data: { taxId: "512889301" } }, { id: "s2", name: "مخابز الأمل", status: "active", data: {} }];
  const items = [
    { id: "t", name: { ar: "طماطم", en: "Tomato" }, vatBp: 0, supplierIds: ["s1"] },
    { id: "o", name: { ar: "بصل احمر", en: "Red onion" }, vatBp: 0 },
    { id: "oil", name: { ar: "زيت عباد الشمس", en: "Sunflower oil" }, vatBp: 1400 },
  ];
  it("matches the supplier by tax number, then by name", () => {
    expect(matchSupplier({ supplierName: "أي اسم", supplierTaxId: "512-889-301" }, suppliers)).toBe("s1");
    expect(matchSupplier({ supplierName: "مخابز الامل", supplierTaxId: null }, suppliers)).toBe("s2");
    expect(matchSupplier({ supplierName: "مورد جديد", supplierTaxId: null }, suppliers)).toBe("");
  });
  it("prefills lines (never posts) and keeps what it could not match for review", () => {
    const p = toPrefill(SAMPLE_RECEIPT, { suppliers, items, today: "2026-12-09" });
    expect(p.supplierId).toBe("s1");
    expect(p.invoiceNo).toBe("INV-24871");
    expect(p.date).toBe("2026-12-08");
    expect(p.lines.map((l) => l.itemId)).toEqual(["t", "o", "", ""]);
    expect(p.lines[0]).toMatchObject({ qty: 25, price: 18, vat: 0, matchedBy: "exact" });
    expect(p.lines[2]).toMatchObject({ memo: "زيت عباد الشمس 18 لتر · جركن", vat: 14 });
    expect(p.note).toContain("راجع البنود");
    expect(prefillTotals(p)).toEqual({ net: 3830, vat: 406, total: 4236 });
    // a future date on the paper falls back to today
    expect(toPrefill({ ...SAMPLE_RECEIPT, date: "2027-01-01" }, { suppliers, items, today: "2026-12-09" }).date).toBe("2026-12-09");
  });
});
