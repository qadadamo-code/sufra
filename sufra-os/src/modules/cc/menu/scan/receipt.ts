/**
 * مسح فاتورة المورد: the AI reading of a supplier invoice → a prefilled purchase invoice (the cc finance InvoiceDialog).
 * The supplier is matched by tax number then name, each line by the raw material's name (and its supplier list first).
 * Nothing is posted here: the accountant reviews the invoice and presses «حفظ وترحيل» himself. Pure: tested in receipt.test.ts.
 */
import { findDuplicate } from "./dedupe";
import { round2, type ReceiptExtraction } from "./schema";

export interface ReceiptPrefillLine {
  /** the raw material (stock item) it enters, "" = not matched yet */
  itemId: string;
  /** the line as printed, so the reviewer knows what to pick */
  memo: string;
  qty: number;
  unit: string;
  /** EGP per unit, before VAT */
  price: number;
  /** percent (14) */
  vat: number;
  matchedBy: "exact" | "similar" | null;
}
export interface ReceiptPrefill {
  supplierId: string;
  /** the printed supplier name when no supplier matched (to add it) */
  supplierName: string;
  date: string;
  invoiceNo: string;
  /** EGP off the whole invoice, before VAT */
  discount: number;
  note: string;
  lines: ReceiptPrefillLine[];
  attachments: { name: string; url: string }[];
  /** the printed totals, to compare with what the invoice dialog computes */
  printed: { subtotal: number | null; vat: number | null; total: number | null };
}

interface SupplierRow { id: string; name: string; status?: string; data?: Record<string, unknown> }
interface ItemRow { id: string; name: { ar: string; en: string }; vatBp?: number; supplierIds?: string[]; active?: boolean }

const digits = (s: unknown) => String(s ?? "").replace(/\D/g, "");

export function matchSupplier(x: Pick<ReceiptExtraction, "supplierName" | "supplierTaxId">, suppliers: SupplierRow[]): string {
  const live = suppliers.filter((s) => s.status !== "archived");
  const tax = digits(x.supplierTaxId);
  if (tax.length >= 6) {
    const byTax = live.find((s) => digits(s.data?.taxId) === tax);
    if (byTax) return byTax.id;
  }
  if (!x.supplierName) return "";
  const hit = findDuplicate({ ar: x.supplierName, en: x.supplierName }, live.map((s) => ({ id: s.id, name: { ar: s.name, en: s.name } })));
  return hit?.id ?? "";
}

/** the reading + the books now → the invoice the dialog opens with */
export function toPrefill(x: ReceiptExtraction, ctx: { suppliers: SupplierRow[]; items: ItemRow[]; today: string; attachments?: { name: string; url: string }[] }): ReceiptPrefill {
  const supplierId = matchSupplier(x, ctx.suppliers);
  const items = ctx.items.filter((i) => i.active !== false);
  // the supplier's own raw materials are tried first
  const mine = supplierId ? items.filter((i) => i.supplierIds?.includes(supplierId)) : [];
  const lines = x.lines.map((l): ReceiptPrefillLine => {
    const hit = (mine.length ? findDuplicate({ ar: l.description, en: l.description }, mine) : null) ?? findDuplicate({ ar: l.description, en: l.description }, items);
    const item = hit ? items.find((i) => i.id === hit.id) : undefined;
    const vat = l.vatRate ?? x.vatRate ?? (item?.vatBp !== undefined ? item.vatBp / 100 : x.vatAmount ? 14 : 0);
    return { itemId: item?.id ?? "", memo: [l.description, l.unit].filter(Boolean).join(" · "), qty: l.qty, unit: l.unit, price: round2(l.unitPrice ?? 0), vat, matchedBy: hit?.by ?? null };
  });
  const notes = [`مقروءة من صورة فاتورة المورد${x.invoiceNumber ? ` رقم ${x.invoiceNumber}` : ""} — راجع البنود قبل الترحيل`, ...x.warnings];
  return {
    supplierId,
    supplierName: supplierId ? "" : x.supplierName,
    date: x.date && x.date <= ctx.today ? x.date : ctx.today,
    invoiceNo: x.invoiceNumber ?? "",
    discount: x.discount ?? 0,
    note: notes.join("\n").slice(0, 900),
    lines,
    attachments: ctx.attachments ?? [],
    printed: { subtotal: x.subtotal, vat: x.vatAmount, total: x.total },
  };
}

/** what the prefilled invoice adds up to (before the dialog's own rounding), to show next to the printed total */
export function prefillTotals(p: Pick<ReceiptPrefill, "lines" | "discount">) {
  const net = round2(p.lines.reduce((s, l) => s + l.qty * l.price, 0) - p.discount);
  const vat = round2(p.lines.reduce((s, l) => s + l.qty * l.price * (l.vat / 100), 0));
  return { net, vat, total: round2(net + vat) };
}

export const SAMPLE_RECEIPT: ReceiptExtraction = {
  supplierName: "شركة النيل للخضار والفاكهة",
  supplierTaxId: "512-889-301",
  invoiceNumber: "INV-24871",
  date: "2026-12-08",
  currency: "EGP",
  lines: [
    { description: "طماطم", qty: 25, unit: "كيلو", unitPrice: 18, lineTotal: 450, vatRate: 0 },
    { description: "بصل أحمر", qty: 20, unit: "كيلو", unitPrice: 14, lineTotal: 280, vatRate: 0 },
    { description: "زيت عباد الشمس 18 لتر", qty: 2, unit: "جركن", unitPrice: 1450, lineTotal: 2900, vatRate: 14 },
    { description: "ليمون بلدي", qty: 5, unit: "كيلو", unitPrice: 40, lineTotal: 200, vatRate: 0 },
  ],
  subtotal: 3830,
  discount: null,
  vatAmount: 406,
  vatRate: null,
  total: 4236,
  confidence: "high",
  warnings: [],
};
