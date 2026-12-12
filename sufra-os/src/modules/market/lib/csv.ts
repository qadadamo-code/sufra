/**
 * Supplier catalogue CSV import. One row per product pack:
 *   key,name_ar,name_en,category,base_unit,pack_id,pack_label,pack_base,price_egp,stock,vat_pct,grade,brand,origin,tier_min_qty,tier_price_egp
 * Rows with the same key+grade+brand become one product with several packs. Pure.
 */
import type { BaseUnitKind, MarketCategory, MarketProduct } from "@/data/marketTypes";
import { egp } from "./pricing";

export const CSV_HEADER = "key,name_ar,name_en,category,base_unit,pack_id,pack_label,pack_base,price_egp,stock,vat_pct,grade,brand,origin,tier_min_qty,tier_price_egp";
const CATS: MarketCategory[] = ["poultry", "meat", "produce", "dairy", "spices", "dry", "bakery", "packaging", "cleaning", "beverages", "oils"];

/** splits one CSV line, honouring "quoted, values" and "" escapes */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { out.push(cur.trim()); cur = ""; }
    else cur += c;
  }
  out.push(cur.trim());
  return out;
}

export type CsvProduct = Omit<MarketProduct, "id" | "createdAt" | "updatedAt" | "supplierId">;
export interface CsvResult { products: CsvProduct[]; errors: { line: number; message: string }[] }

export function parseCatalogCsv(text: string): CsvResult {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const errors: CsvResult["errors"] = [];
  if (!lines.length) return { products: [], errors: [{ line: 0, message: "الملف فاضي" }] };
  const head = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const col = (name: string) => head.indexOf(name);
  for (const need of ["key", "name_ar", "category", "base_unit", "pack_base", "price_egp"]) if (col(need) < 0) errors.push({ line: 1, message: `عمود ناقص: ${need}` });
  if (errors.length) return { products: [], errors };
  const by = new Map<string, CsvProduct>();
  lines.slice(1).forEach((raw, i) => {
    const n = i + 2;
    const v = splitCsvLine(raw);
    const get = (name: string) => (col(name) >= 0 ? v[col(name)] ?? "" : "");
    const key = get("key").toLowerCase();
    const category = get("category") as MarketCategory;
    const unit = get("base_unit") as BaseUnitKind;
    const base = Number(get("pack_base"));
    const price = Number(get("price_egp"));
    if (!key || !get("name_ar")) return void errors.push({ line: n, message: "الكود والاسم مطلوبين" });
    if (!CATS.includes(category)) return void errors.push({ line: n, message: `قسم غير معروف: ${category}` });
    if (!["g", "ml", "pc"].includes(unit)) return void errors.push({ line: n, message: "الوحدة الأساسية g أو ml أو pc" });
    if (!(base > 0) || !(price > 0)) return void errors.push({ line: n, message: "كمية العبوة والسعر لازم أكبر من صفر" });
    const grade = get("grade"), brand = get("brand");
    const id = `${key}|${grade}|${brand}`;
    const tierMin = Number(get("tier_min_qty")), tierPrice = Number(get("tier_price_egp"));
    const pack = { id: get("pack_id") || `p${base}`, label: { ar: get("pack_label") || `${base}`, en: get("pack_label") || `${base}` }, base, price: egp(price), tiers: tierMin > 0 && tierPrice > 0 ? [{ minQty: tierMin, price: egp(tierPrice) }] : [] };
    const cur = by.get(id);
    if (cur) {
      if (cur.packs.some((p) => p.id === pack.id)) return void errors.push({ line: n, message: `عبوة مكررة ${pack.id}` });
      cur.packs.push(pack);
      return;
    }
    by.set(id, {
      category, key, name: { ar: get("name_ar"), en: get("name_en") || get("name_ar") }, synonyms: [], brand, grade, origin: get("origin"), colour: "", photo: null, baseUnit: unit, packs: [pack],
      stock: Math.max(0, Math.floor(Number(get("stock")) || 0)), minQty: 1, vatBp: Math.round((Number(get("vat_pct")) || 0) * 100), certified: false, active: true, promo: null,
    });
  });
  return { products: [...by.values()], errors };
}

/** the supplier's catalogue back to CSV (same columns), for editing in a spreadsheet */
export function catalogToCsv(products: CsvProduct[]): string {
  const esc = (s: string | number) => (/[",\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s));
  const rows = products.flatMap((p) => p.packs.map((k) => [p.key, p.name.ar, p.name.en, p.category, p.baseUnit, k.id, k.label.ar, k.base, k.price / 100_000, p.stock, p.vatBp / 100, p.grade, p.brand, p.origin, k.tiers[0]?.minQty ?? "", k.tiers[0] ? k.tiers[0].price / 100_000 : ""].map(esc).join(",")));
  return [CSV_HEADER, ...rows].join("\n");
}
