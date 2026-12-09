/**
 * قراءة المنيو وفاتورة المورد بالذكاء الاصطناعي: the JSON shapes Claude must answer in, and the checks that turn its answer
 * into rows the screens can trust. Shared by the browser (cc/menu/scan) and the server (api/_lib/ai-*.ts), so it imports
 * nothing: no "@/" alias, no React, no Node.
 *
 * The schemas follow the structured-outputs rules: every object has `additionalProperties: false` and lists every property
 * in `required`; optional values are `anyOf [T, null]`; no numeric/string constraints (they are checked here instead).
 */

/* ───────────────────────── JSON schema helpers ───────────────────────── */

type Js = Record<string, unknown>;
const str = (description?: string): Js => (description ? { type: "string", description } : { type: "string" });
const num = (description?: string): Js => (description ? { type: "number", description } : { type: "number" });
const nullable = (s: Js): Js => ({ anyOf: [s, { type: "null" }] });
const arr = (items: Js, description?: string): Js => (description ? { type: "array", items, description } : { type: "array", items });
const obj = (properties: Record<string, Js>, description?: string): Js => ({
  type: "object",
  ...(description ? { description } : {}),
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

export const MENU_TAGS = ["spicy", "veg", "new", "popular", "chef", "kids", "gluten_free"] as const;
export type ScanTag = (typeof MENU_TAGS)[number];
export const CONFIDENCE = ["high", "medium", "low"] as const;
export type Confidence = (typeof CONFIDENCE)[number];

/* ───────────────────────── menu ───────────────────────── */

export interface ScanSize { nameAr: string; nameEn: string; price: number }
export interface ScanOption { nameAr: string; nameEn: string; price: number }
export interface ScanModifier { groupAr: string; groupEn: string; required: boolean; multi: boolean; options: ScanOption[] }
export interface ScanItem {
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  /** EGP (major units); null = the menu shows no single price (sizes only, or "سعر السوق") */
  price: number | null;
  sizes: ScanSize[];
  modifiers: ScanModifier[];
  notes: string;
  tags: ScanTag[];
  confidence: Confidence;
  /** 1-based page / image the item was read from */
  page: number | null;
}
export interface ScanCategory { nameAr: string; nameEn: string; items: ScanItem[] }
export interface MenuExtraction { restaurantName: string | null; currency: string; categories: ScanCategory[]; warnings: string[] }

const nameAr = str("Arabic name exactly as printed; translate to Egyptian Arabic if the menu is English-only");
const nameEn = str("English name; transliterate/translate if the menu is Arabic-only");

export const MENU_SCHEMA: Js = obj({
  restaurant_name: nullable(str("The restaurant's name if printed on the menu")),
  currency: str("ISO currency code of the prices, e.g. EGP"),
  categories: arr(
    obj({
      name_ar: nameAr,
      name_en: nameEn,
      items: arr(
        obj({
          name_ar: nameAr,
          name_en: nameEn,
          description_ar: str("Arabic description, or empty string"),
          description_en: str("English description, or empty string"),
          price: nullable(num("Base price in the menu currency, major units (e.g. 85.5). null when only size prices are printed")),
          sizes: arr(obj({ name_ar: nameAr, name_en: nameEn, price: num("Price of this size") }), "Size / portion variants with their own price (صغير، وسط، كبير…). Empty when none"),
          modifiers: arr(
            obj({
              group_ar: str("Option group name in Arabic (إضافات، صوصات…)"),
              group_en: str("Option group name in English"),
              required: { type: "boolean", description: "The guest must choose from this group" },
              multi: { type: "boolean", description: "More than one option may be chosen" },
              options: arr(obj({ name_ar: nameAr, name_en: nameEn, price: num("Extra price, 0 when free") })),
            }),
            "Add-ons, extras, sauces, choices printed for this item",
          ),
          notes: str("Anything else printed for the item (served with…, weight, pieces), or empty string"),
          tags: arr({ type: "string", enum: [...MENU_TAGS] }),
          confidence: { type: "string", enum: [...CONFIDENCE], description: "How sure the reading is (low = blurry / guessed price)" },
          page: nullable({ type: "integer", description: "1-based index of the image/page the item is on" }),
        }),
      ),
    }),
  ),
  warnings: arr(str(), "Short notes for the reviewer: unreadable parts, prices that look wrong, pages skipped"),
});

/* ───────────────────────── supplier invoice ───────────────────────── */

export interface ReceiptLine { description: string; qty: number; unit: string; unitPrice: number | null; lineTotal: number | null; vatRate: number | null }
export interface ReceiptExtraction {
  supplierName: string;
  supplierTaxId: string | null;
  invoiceNumber: string | null;
  /** YYYY-MM-DD */
  date: string | null;
  currency: string;
  lines: ReceiptLine[];
  subtotal: number | null;
  discount: number | null;
  vatAmount: number | null;
  /** percent, e.g. 14 */
  vatRate: number | null;
  total: number | null;
  confidence: Confidence;
  warnings: string[];
}

export const RECEIPT_SCHEMA: Js = obj({
  supplier_name: str("Seller / supplier name as printed, empty string if unreadable"),
  supplier_tax_id: nullable(str("Supplier tax registration number (رقم التسجيل الضريبي) if printed")),
  invoice_number: nullable(str("The supplier's invoice number")),
  date: nullable(str("Invoice date as YYYY-MM-DD")),
  currency: str("ISO currency code, e.g. EGP"),
  lines: arr(
    obj({
      description: str("Item as printed"),
      qty: num("Quantity"),
      unit: str("Unit as printed (كيلو، كرتونة، عدد، لتر…), empty string if none"),
      unit_price: nullable(num("Price per unit before VAT")),
      line_total: nullable(num("Line total as printed")),
      vat_rate: nullable(num("VAT percent for this line if printed (e.g. 14)")),
    }),
  ),
  subtotal: nullable(num("Total before VAT and discount")),
  discount: nullable(num("Discount on the whole invoice")),
  vat_amount: nullable(num("VAT amount (ضريبة القيمة المضافة)")),
  vat_rate: nullable(num("VAT percent for the invoice, e.g. 14")),
  total: nullable(num("Grand total payable")),
  confidence: { type: "string", enum: [...CONFIDENCE] },
  warnings: arr(str(), "Short notes for the reviewer: totals that do not add up, unreadable lines"),
});

/* ───────────────────────── validation (AI output → typed rows) ───────────────────────── */

export interface Checked<T> { ok: boolean; value: T; errors: string[] }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max = 400) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : typeof v === "number" ? String(v) : "");
/** Arabic-Indic digits and thousands separators are folded; negative / NaN / absurd → null */
export function money(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  let n: number;
  if (typeof v === "number") n = v;
  else if (typeof v === "string") {
    const s = v.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0)).replace(/٫/g, ".").replace(/[,٬\s]/g, "").replace(/[^\d.-]/g, "");
    n = s ? Number(s) : NaN;
  } else return null;
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) return null;
  return Math.round(n * 100) / 100;
}
const qtyOf = (v: unknown) => {
  const n = money(v);
  return n === null ? 0 : n;
};
const conf = (v: unknown): Confidence => (CONFIDENCE.includes(v as Confidence) ? (v as Confidence) : "medium");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const MAX_ITEMS = 1500;

/** Claude's menu answer → a clean MenuExtraction. Nameless items are dropped (and reported); errors never throw. */
export function validateMenu(raw: unknown): Checked<MenuExtraction> {
  const errors: string[] = [];
  const out: MenuExtraction = { restaurantName: null, currency: "EGP", categories: [], warnings: [] };
  if (!isObj(raw)) return { ok: false, value: out, errors: ["not an object"] };
  out.restaurantName = text(raw.restaurant_name) || null;
  out.currency = (text(raw.currency, 8).toUpperCase().replace(/[^A-Z]/g, "") || "EGP").slice(0, 3);
  out.warnings = list(raw.warnings).map((w) => text(w, 300)).filter(Boolean).slice(0, 40);
  if (!Array.isArray(raw.categories)) errors.push("categories missing");
  let count = 0;
  for (const [ci, c] of list(raw.categories).entries()) {
    if (!isObj(c)) {
      errors.push(`category ${ci + 1}: not an object`);
      continue;
    }
    const cat: ScanCategory = { nameAr: text(c.name_ar, 120), nameEn: text(c.name_en, 120), items: [] };
    if (!cat.nameAr && !cat.nameEn) cat.nameAr = `فئة ${ci + 1}`;
    for (const [ii, it] of list(c.items).entries()) {
      if (!isObj(it)) continue;
      const item: ScanItem = {
        nameAr: text(it.name_ar, 160),
        nameEn: text(it.name_en, 160),
        descriptionAr: text(it.description_ar, 600),
        descriptionEn: text(it.description_en, 600),
        price: money(it.price),
        sizes: list(it.sizes)
          .filter(isObj)
          .map((s) => ({ nameAr: text(s.name_ar, 80), nameEn: text(s.name_en, 80), price: money(s.price) ?? NaN }))
          .filter((s) => (s.nameAr || s.nameEn) && Number.isFinite(s.price))
          .slice(0, 12),
        modifiers: list(it.modifiers)
          .filter(isObj)
          .map((g) => ({
            groupAr: text(g.group_ar, 80),
            groupEn: text(g.group_en, 80),
            required: g.required === true,
            multi: g.multi === true,
            options: list(g.options)
              .filter(isObj)
              .map((o) => ({ nameAr: text(o.name_ar, 80), nameEn: text(o.name_en, 80), price: money(o.price) ?? 0 }))
              .filter((o) => o.nameAr || o.nameEn)
              .slice(0, 40),
          }))
          .filter((g) => g.options.length && (g.groupAr || g.groupEn))
          .slice(0, 12),
        notes: text(it.notes, 300),
        tags: [...new Set(list(it.tags).filter((t): t is ScanTag => MENU_TAGS.includes(t as ScanTag)))],
        confidence: conf(it.confidence),
        page: typeof it.page === "number" && Number.isInteger(it.page) && it.page > 0 ? it.page : null,
      };
      if (!item.nameAr && !item.nameEn) {
        errors.push(`category ${ci + 1} item ${ii + 1}: no name`);
        continue;
      }
      if (item.price === null && item.sizes.length) item.price = Math.min(...item.sizes.map((s) => s.price));
      if (count++ >= MAX_ITEMS) {
        errors.push(`more than ${MAX_ITEMS} items: the rest were dropped`);
        break;
      }
      cat.items.push(item);
    }
    if (cat.items.length) out.categories.push(cat);
  }
  return { ok: Array.isArray(raw.categories) && out.categories.length > 0, value: out, errors };
}

/** Claude's invoice answer → a clean ReceiptExtraction, with a warning when the lines don't add up to the total. */
export function validateReceipt(raw: unknown): Checked<ReceiptExtraction> {
  const errors: string[] = [];
  const out: ReceiptExtraction = { supplierName: "", supplierTaxId: null, invoiceNumber: null, date: null, currency: "EGP", lines: [], subtotal: null, discount: null, vatAmount: null, vatRate: null, total: null, confidence: "medium", warnings: [] };
  if (!isObj(raw)) return { ok: false, value: out, errors: ["not an object"] };
  out.supplierName = text(raw.supplier_name, 160);
  out.supplierTaxId = text(raw.supplier_tax_id, 40).replace(/[^\d-]/g, "") || null;
  out.invoiceNumber = text(raw.invoice_number, 60) || null;
  const d = text(raw.date, 20);
  out.date = /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) ? d : null;
  if (d && !out.date) errors.push(`date "${d}" is not YYYY-MM-DD`);
  out.currency = (text(raw.currency, 8).toUpperCase().replace(/[^A-Z]/g, "") || "EGP").slice(0, 3);
  out.subtotal = money(raw.subtotal);
  out.discount = money(raw.discount);
  out.vatAmount = money(raw.vat_amount);
  out.vatRate = money(raw.vat_rate);
  if (out.vatRate !== null && out.vatRate > 100) out.vatRate = null;
  out.total = money(raw.total);
  out.confidence = conf(raw.confidence);
  out.warnings = list(raw.warnings).map((w) => text(w, 300)).filter(Boolean).slice(0, 40);
  for (const [i, l] of list(raw.lines).entries()) {
    if (!isObj(l)) continue;
    const line: ReceiptLine = { description: text(l.description, 200), qty: qtyOf(l.qty), unit: text(l.unit, 30), unitPrice: money(l.unit_price), lineTotal: money(l.line_total), vatRate: money(l.vat_rate) };
    if (!line.description) {
      errors.push(`line ${i + 1}: no description`);
      continue;
    }
    if (line.qty <= 0) line.qty = 1;
    if (line.unitPrice === null && line.lineTotal !== null) line.unitPrice = Math.round((line.lineTotal / line.qty) * 100) / 100;
    if (line.vatRate !== null && line.vatRate > 100) line.vatRate = null;
    out.lines.push(line);
    if (out.lines.length >= 300) break;
  }
  // the reviewer sees a warning when the printed total and the lines disagree by more than 1 EGP
  const sum = out.lines.reduce((s, l) => s + (l.lineTotal ?? (l.unitPrice ?? 0) * l.qty), 0);
  const expected = out.subtotal ?? (out.total !== null ? out.total - (out.vatAmount ?? 0) + (out.discount ?? 0) : null);
  if (expected !== null && out.lines.length && Math.abs(sum - expected) > 1) out.warnings.push(`مجموع البنود ${round2(sum)} لا يساوي إجمالي الفاتورة قبل الضريبة ${round2(expected)} — راجع البنود`);
  return { ok: out.lines.length > 0 || !!out.supplierName, value: out, errors };
}

export const round2 = (n: number) => Math.round(n * 100) / 100;

/* ───────────────────────── wire format (server ⇄ browser) ───────────────────────── */

export interface AiFile { name: string; type: string; /** base64, no data: prefix */ data: string }
export interface AiReadRequest { files?: AiFile[]; url?: string; restaurantId?: string; lang?: "ar" | "en"; hint?: string }
export interface AiUsage { inputTokens: number; outputTokens: number }
export type AiReadResponse<T> =
  | { ok: true; result: T; warnings: string[]; model: string; usage: AiUsage | null }
  | { ok: false; error: string; message: { ar: string; en: string } };

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const PDF_TYPE = "application/pdf";
/** Vercel caps a function's request body at 4.5 MB: base64 of all files together stays under this */
export const MAX_BODY_BYTES = 4_400_000;
export const MAX_FILES = 10;
