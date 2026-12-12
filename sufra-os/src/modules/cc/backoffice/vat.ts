/**
 * ضريبة القيمة المضافة والفاتورة الإلكترونية — Egyptian VAT on a restaurant bill, the monthly VAT return, and the
 * ETA (مصلحة الضرائب) e-receipt / e-invoice readiness check. The signing and submission client itself lives in
 * sufra-finance/src/eta-*.ts; this file only decides whether a branch is ready to switch it on.
 */
import type { Pt } from "@/data/backOfficeTypes";
import { roundPt } from "./money";

export interface BillInput {
  /** sum of the lines before discount, excluding VAT (or including it when pricesIncludeVat) */
  subtotal: Pt;
  discount: Pt;
  serviceRate: number; // 0.12
  vatRate: number; // 0.14
  pricesIncludeVat: boolean;
  /** Egyptian practice: the service charge is part of the VAT base. Setting `fin.vatOnService`. */
  vatOnService: boolean;
  deliveryFee?: Pt;
  vatOnDelivery?: boolean;
  /** some local authorities levy a table/municipal tax on dine-in; 0 by default */
  tableTaxRate?: number;
}
export interface Bill { net: Pt; discount: Pt; service: Pt; vatBase: Pt; vat: Pt; tableTax: Pt; deliveryFee: Pt; total: Pt }

/**
 * Bill maths. With prices that include VAT the subtotal is first taken back to its net (÷ 1.14), discounts are always
 * applied on the net, service is charged on the discounted net, VAT on (discounted net + service [+ delivery]).
 */
export function computeBill(x: BillInput): Bill {
  const net = x.pricesIncludeVat ? roundPt(x.subtotal / (1 + x.vatRate)) : x.subtotal;
  const discount = x.pricesIncludeVat ? roundPt(x.discount / (1 + x.vatRate)) : x.discount;
  if (discount > net) throw new Error("discount exceeds the bill");
  const after = net - discount;
  const service = roundPt(after * x.serviceRate);
  const deliveryFee = x.deliveryFee ?? 0;
  const vatBase = after + (x.vatOnService ? service : 0) + (x.vatOnDelivery ? deliveryFee : 0);
  const vat = roundPt(vatBase * x.vatRate);
  const tableTax = roundPt(after * (x.tableTaxRate ?? 0));
  return { net, discount, service, vatBase, vat, tableTax, deliveryFee, total: after + service + vat + tableTax + deliveryFee };
}

/** VAT inside a VAT-inclusive amount */
export const vatInside = (gross: Pt, rate: number): Pt => gross - roundPt(gross / (1 + rate));

export interface VatReturn { month: string; output: Pt; input: Pt; carryIn: Pt; net: Pt; payable: Pt; carryOut: Pt }

/**
 * إقرار القيمة المضافة: output − input − credit carried from earlier months. A negative result is carried forward
 * (not refunded) — the default Egyptian treatment for a restaurant.
 */
export function vatReturns(months: readonly { month: string; output: Pt; input: Pt }[], openingCredit: Pt = 0): VatReturn[] {
  let carry = openingCredit;
  return [...months].sort((a, b) => a.month.localeCompare(b.month)).map((m) => {
    const net = m.output - m.input - carry;
    const payable = Math.max(0, net);
    const carryOut = Math.max(0, -net);
    const row = { month: m.month, output: m.output, input: m.input, carryIn: carry, net, payable, carryOut };
    carry = carryOut;
    return row;
  });
}

/** the return for a month is due by the end of the following month */
export const vatDueDate = (month: string): string => {
  const [y, m] = month.split("-").map(Number);
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
};

// ───────────────────────────── ETA readiness ─────────────────────────────
export interface EtaSetup {
  rin: string; // رقم التسجيل الضريبي — 9 digits
  companyName: string;
  activityCode: string; // ISIC 4 digits, restaurants 5610
  branchCode: string; // the branch id registered on the portal ("0" for the head office)
  address: { governate: string; regionCity: string; street: string; buildingNumber: string };
  posSerial: string;
  posOsVersion: string;
  /** names of the env vars that hold the POS client id / secret; values never live in the browser */
  envPresent: { ETA_CLIENT_ID: boolean; ETA_CLIENT_SECRET: boolean };
  itemsTotal: number;
  itemsCoded: number; // items with an EGS / GS1 code
  environment: "preprod" | "prod";
  lastSubmitOk?: string | null;
}
export interface ReadinessItem { id: string; ok: boolean; label: { ar: string; en: string }; fix?: string }

export function etaReadiness(s: EtaSetup): { items: ReadinessItem[]; score: number; ready: boolean } {
  const item = (id: string, ok: boolean, ar: string, en: string, fix?: string): ReadinessItem => ({ id, ok, label: { ar, en }, ...(ok ? {} : fix ? { fix } : {}) });
  const items = [
    item("rin", /^\d{9}$/.test(s.rin), "رقم التسجيل الضريبي (9 أرقام)", "Tax registration number (9 digits)", "اكتب رقم التسجيل من البطاقة الضريبية"),
    item("name", s.companyName.trim().length >= 3, "اسم الشركة كما في السجل", "Registered company name"),
    item("activity", /^\d{4}$/.test(s.activityCode), "كود النشاط (ISIC)", "Activity code (ISIC)", "المطاعم: 5610"),
    item("branch", s.branchCode.trim() !== "", "كود الفرع على البوابة", "Branch code on the portal", "الفرع الرئيسي = 0"),
    item("address", Object.values(s.address).every((v) => v.trim() !== ""), "عنوان الفرع كامل", "Full branch address"),
    item("pos", s.posSerial.trim() !== "" && s.posOsVersion.trim() !== "", "سيريال جهاز الكاشير ونظام التشغيل", "POS serial & OS version"),
    item("client_id", s.envPresent.ETA_CLIENT_ID, "مفتاح ETA_CLIENT_ID", "ETA_CLIENT_ID env", "needs owner setup: ETA_CLIENT_ID"),
    item("client_secret", s.envPresent.ETA_CLIENT_SECRET, "مفتاح ETA_CLIENT_SECRET", "ETA_CLIENT_SECRET env", "needs owner setup: ETA_CLIENT_SECRET"),
    item("codes", s.itemsTotal > 0 && s.itemsCoded === s.itemsTotal, `أكواد الأصناف (${s.itemsCoded}/${s.itemsTotal})`, "Item codes (EGS/GS1)", "سجّل أكواد EGS للأصناف الناقصة"),
    item("test", !!s.lastSubmitOk, "إرسال تجريبي ناجح", "A successful test submission", "ابعت إيصال تجريبي على بيئة preprod"),
  ];
  const score = Math.round((items.filter((i) => i.ok).length / items.length) * 100);
  return { items, score, ready: items.every((i) => i.ok) };
}

/** a receipt must reach ETA within this many hours of issue (the portal rejects later ones as "late") */
export const ETA_SUBMIT_HOURS = 24 * 3;
