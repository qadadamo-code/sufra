import { describe, expect, it } from "vitest";
import { MENU_SCHEMA, RECEIPT_SCHEMA, money, validateMenu, validateReceipt } from "./schema";

/** structured outputs: every object closes its properties and requires all of them; no numeric/string constraints */
function checkStrict(s: unknown, path = "$"): string[] {
  const bad: string[] = [];
  if (!s || typeof s !== "object") return bad;
  const o = s as Record<string, unknown>;
  for (const k of ["minimum", "maximum", "minLength", "maxLength", "multipleOf", "pattern"]) if (k in o) bad.push(`${path}: ${k}`);
  if (o.type === "object") {
    if (o.additionalProperties !== false) bad.push(`${path}: additionalProperties`);
    const props = Object.keys((o.properties as object) ?? {});
    const req = (o.required as string[]) ?? [];
    if (props.length !== req.length || props.some((p) => !req.includes(p))) bad.push(`${path}: required`);
    for (const [k, v] of Object.entries((o.properties as object) ?? {})) bad.push(...checkStrict(v, `${path}.${k}`));
  }
  if (o.items) bad.push(...checkStrict(o.items, `${path}[]`));
  if (Array.isArray(o.anyOf)) o.anyOf.forEach((v, i) => bad.push(...checkStrict(v, `${path}|${i}`)));
  return bad;
}

describe("AI output schemas", () => {
  it("follow the structured-output rules", () => {
    expect(checkStrict(MENU_SCHEMA)).toEqual([]);
    expect(checkStrict(RECEIPT_SCHEMA)).toEqual([]);
  });
  it("serialise to JSON (sent as-is in output_config.format)", () => {
    expect(JSON.parse(JSON.stringify(MENU_SCHEMA))).toEqual(MENU_SCHEMA);
  });
});

describe("money()", () => {
  it("reads numbers, Arabic-Indic digits and separators", () => {
    expect(money(85)).toBe(85);
    expect(money("٨٥٫٥")).toBe(85.5);
    expect(money("1,250 ج.م")).toBe(1250);
    expect(money("۱۲۰")).toBe(120);
  });
  it("rejects negative, empty and absurd values", () => {
    expect(money(-3)).toBeNull();
    expect(money("")).toBeNull();
    expect(money("سعر السوق")).toBeNull();
    expect(money(1e9)).toBeNull();
    expect(money(null)).toBeNull();
  });
});

const goodMenu = {
  restaurant_name: "كشري التحرير",
  currency: "egp",
  warnings: ["page 3 blurry"],
  categories: [
    {
      name_ar: "كشري",
      name_en: "Koshary",
      items: [
        { name_ar: "كشري", name_en: "Koshary", description_ar: "", description_en: "", price: null, sizes: [{ name_ar: "صغير", name_en: "S", price: 30 }, { name_ar: "كبير", name_en: "L", price: "٥٠" }], modifiers: [], notes: "", tags: ["veg", "unknown"], confidence: "high", page: 1 },
        { name_ar: "", name_en: "", description_ar: "", description_en: "", price: 10, sizes: [], modifiers: [], notes: "", tags: [], confidence: "low", page: null },
        { name_ar: "رز بلبن", name_en: "Rice pudding", description_ar: "  بالمكسرات  ", description_en: "", price: "25", sizes: [], modifiers: [{ group_ar: "إضافات", group_en: "Extras", required: false, multi: true, options: [{ name_ar: "مكسرات", name_en: "Nuts", price: 10 }, { name_ar: "", name_en: "", price: 1 }] }], notes: "", tags: [], confidence: "weird", page: 2.5 },
      ],
    },
    { name_ar: "فاضية", name_en: "Empty", items: [] },
  ],
};

describe("validateMenu", () => {
  it("cleans a typical answer", () => {
    const r = validateMenu(goodMenu);
    expect(r.ok).toBe(true);
    expect(r.value.currency).toBe("EGP");
    expect(r.value.categories).toHaveLength(1); // the empty category is dropped
    const [k, , ] = r.value.categories[0].items;
    expect(k.price).toBe(30); // smallest size becomes the price
    expect(k.sizes.map((s) => s.price)).toEqual([30, 50]);
    expect(k.tags).toEqual(["veg"]);
    const pudding = r.value.categories[0].items[1];
    expect(pudding.descriptionAr).toBe("بالمكسرات");
    expect(pudding.modifiers[0].options).toHaveLength(1);
    expect(pudding.confidence).toBe("medium");
    expect(pudding.page).toBeNull();
    expect(r.errors).toEqual(["category 1 item 2: no name"]);
  });
  it("never throws on garbage", () => {
    expect(validateMenu(null).ok).toBe(false);
    expect(validateMenu("text").ok).toBe(false);
    expect(validateMenu({ categories: "x" }).ok).toBe(false);
    expect(validateMenu({ categories: [{ items: [{}] }] }).ok).toBe(false);
  });
});

describe("validateReceipt", () => {
  const raw = {
    supplier_name: "شركة النيل",
    supplier_tax_id: "512-889-301",
    invoice_number: "A-77",
    date: "2026-12-08",
    currency: "EGP",
    lines: [
      { description: "طماطم", qty: 25, unit: "كيلو", unit_price: 18, line_total: 450, vat_rate: 0 },
      { description: "زيت", qty: 0, unit: "", unit_price: null, line_total: 1450, vat_rate: 140 },
      { description: "", qty: 1, unit: "", unit_price: 1, line_total: 1, vat_rate: null },
    ],
    subtotal: 1900,
    discount: null,
    vat_amount: 203,
    vat_rate: 14,
    total: 2103,
    confidence: "high",
    warnings: [],
  };
  it("fills unit prices from totals and keeps the printed numbers", () => {
    const r = validateReceipt(raw);
    expect(r.ok).toBe(true);
    expect(r.value.lines).toHaveLength(2);
    expect(r.value.lines[1]).toMatchObject({ qty: 1, unitPrice: 1450, vatRate: null });
    expect(r.value.total).toBe(2103);
    expect(r.value.warnings).toEqual([]);
  });
  it("warns when the lines do not add up and rejects bad dates", () => {
    const r = validateReceipt({ ...raw, subtotal: 5000, date: "08/12/2026" });
    expect(r.value.date).toBeNull();
    expect(r.errors.some((e) => e.includes("YYYY-MM-DD"))).toBe(true);
    expect(r.value.warnings[0]).toContain("لا يساوي");
  });
});
