/**
 * 1. تنظيم الفروع: organisation → brands → branches → halls (zones), the branch profile, opening hours with holidays
 * and Ramadan, receipt header/footer inheritance, VAT mode and service charge, the branch lifecycle. Pure.
 */
import type { Branch, Localized, Zone, DiningTable } from "@/data/types";
import type { Brand, BranchProfile, BranchStatus, BranchesSettings, Interval, OrderType } from "@/data/branchTypes";
import { roundMinor, type Units } from "@/lib/money";
import { fmtHm, hm, localParts, addDays } from "./geo";

/* ───────────── tree ───────────── */

export interface HallNode {
  zone: Zone;
  tables: number;
  seats: number;
}
export interface BranchNode {
  branch: Branch;
  profile: BranchProfile | null;
  halls: HallNode[];
  seats: number;
}
export interface BrandNode {
  brand: Brand | null;
  branches: BranchNode[];
}
export interface OrgTree {
  brands: BrandNode[];
  branches: number;
  halls: number;
  seats: number;
}

/** seats of a table: its override, else 2 per 60 cm of the longer side (min 2) */
export const tableSeats = (t: Pick<DiningTable, "seatsOverride" | "w" | "h">) => t.seatsOverride ?? Math.max(2, Math.round(Math.max(t.w, t.h) / 60) * 2);

export function buildOrgTree(brands: Brand[], branches: Branch[], profiles: BranchProfile[], zones: Zone[], tables: DiningTable[]): OrgTree {
  const prof = new Map(profiles.map((p) => [p.branchId, p]));
  const node = (b: Branch): BranchNode => {
    const halls = zones
      .filter((z) => z.branchId === b.id && !z.closed)
      .sort((a, c) => a.sort - c.sort)
      .map((zone) => {
        const ts = tables.filter((t) => t.zoneId === zone.id && t.active);
        return { zone, tables: ts.length, seats: ts.reduce((s, t) => s + tableSeats(t), 0) };
      });
    const seats = halls.reduce((s, h) => s + h.seats, 0) || prof.get(b.id)?.seats || 0;
    return { branch: b, profile: prof.get(b.id) ?? null, halls, seats };
  };
  const known = new Set(brands.map((b) => b.id));
  const out: BrandNode[] = brands.map((brand) => ({ brand, branches: branches.filter((b) => prof.get(b.id)?.brandId === brand.id).map(node) }));
  const loose = branches.filter((b) => !known.has(prof.get(b.id)?.brandId ?? ""));
  if (loose.length) out.push({ brand: null, branches: loose.map(node) });
  const all = out.flatMap((x) => x.branches);
  return { brands: out, branches: all.length, halls: all.reduce((s, b) => s + b.halls.length, 0), seats: all.reduce((s, b) => s + b.seats, 0) };
}

/* ───────────── profile ───────────── */

export interface FieldError {
  field: string;
  message: Localized;
}
const PHONE_EG = /^(0(1[0125]\d{8}|[2-9]\d{7,8}))$/;
const TAX_EG = /^\d{9}$/;

export function validateProfile(p: BranchProfile, s: BranchesSettings): FieldError[] {
  const e: FieldError[] = [];
  const err = (field: string, ar: string, en: string) => e.push({ field, message: { ar, en } });
  if (!p.address.ar.trim()) err("address", "العنوان مطلوب", "Address is required");
  if (!p.city.trim()) err("city", "المدينة مطلوبة", "City is required");
  if (s.org.requireGeo && !p.geo) err("geo", "حدد موقع الفرع على الخريطة", "Pin the branch on the map");
  if (p.geo && (Math.abs(p.geo.lat) > 90 || Math.abs(p.geo.lng) > 180)) err("geo", "إحداثيات غير صحيحة", "Invalid coordinates");
  const phone = p.phone.replace(/[\s-]/g, "");
  if (!phone) err("phone", "تليفون الفرع مطلوب", "Branch phone is required");
  else if (p.currency === "EGP" && !PHONE_EG.test(phone)) err("phone", "رقم تليفون مصري غير صحيح", "Not a valid Egyptian phone number");
  if (s.org.requireTaxIds && p.status === "active") {
    if (!p.taxRegNo) err("taxRegNo", "رقم التسجيل الضريبي مطلوب للفرع الشغال", "Tax registration number required for an active branch");
    else if (p.currency === "EGP" && !TAX_EG.test(p.taxRegNo.replace(/-/g, ""))) err("taxRegNo", "رقم التسجيل الضريبي ٩ أرقام", "Tax registration number is 9 digits");
  }
  if (p.vatBp < 0 || p.vatBp > 3000) err("vatBp", "نسبة الضريبة بين ٠ و٣٠٪", "VAT between 0 and 30%");
  for (const [k, v] of Object.entries(p.serviceBp)) if (v < 0 || v > 2500) err(`serviceBp.${k}`, "الخدمة بين ٠ و٢٥٪", "Service between 0 and 25%");
  if (p.receiptHeader.length > 6) err("receiptHeader", "أقصى ٦ سطور في رأس الفاتورة", "At most 6 header lines");
  if (p.receiptFooter.length > 8) err("receiptFooter", "أقصى ٨ سطور في ذيل الفاتورة", "At most 8 footer lines");
  for (const [wd, list] of Object.entries(p.hours)) for (const iv of list) if (!validInterval(iv)) err(`hours.${wd}`, "وقت غير صحيح", "Invalid time");
  if (p.ramadan.enabled && p.ramadan.from > p.ramadan.to) err("ramadan", "بداية رمضان بعد نهايته", "Ramadan start is after its end");
  const dup = p.specialDays.map((d) => d.date).find((d, i, a) => a.indexOf(d) !== i);
  if (dup) err("specialDays", `اليوم ${dup} متكرر`, `Day ${dup} is listed twice`);
  return e;
}
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const validInterval = (iv: Interval) => HHMM.test(iv.open) && HHMM.test(iv.close) && iv.open !== iv.close;

/** a fresh profile for a branch, from the organisation defaults */
export function defaultProfile(b: Pick<Branch, "id" | "address" | "phone" | "etaBranchCode"> & { code?: number | null }, s: BranchesSettings, existingCodes: string[] = []): BranchProfile {
  const day: Interval[] = [{ open: "12:00", close: "01:00" }];
  return {
    branchId: b.id,
    code: branchCodeFor(b, existingCodes, s.org.branchCodePrefix),
    brandId: null,
    status: "draft",
    city: "",
    area: "",
    address: b.address,
    geo: null,
    phone: b.phone ?? "",
    whatsapp: "",
    email: "",
    taxRegNo: "",
    commercialRegNo: "",
    etaBranchCode: b.etaBranchCode,
    currency: s.org.defaultCurrency,
    vatMode: s.org.defaultVatMode,
    vatBp: s.org.defaultVatBp,
    serviceBp: { dineIn: s.org.defaultServiceBp, takeaway: 0, delivery: 0 },
    receiptHeader: [],
    receiptFooter: [],
    hours: { 0: day, 1: day, 2: day, 3: day, 4: day, 5: day, 6: day },
    specialDays: [],
    ramadan: { enabled: s.org.ramadanAuto, from: "", to: "", intervals: [{ open: "19:00", close: "03:00" }] },
    seats: 0,
    managerId: null,
    openedOn: null,
  };
}

/** copy a branch's setup for a new branch: hours, money and receipt lines — never its identity (tax ids, geo, phone) */
export function cloneProfile(src: BranchProfile, branchId: string): BranchProfile {
  return { ...structuredClone(src), branchId, code: undefined, status: "draft", geo: null, phone: "", whatsapp: "", email: "", taxRegNo: "", commercialRegNo: "", etaBranchCode: "", managerId: null, openedOn: null, specialDays: [] };
}

/** the code of a new branch: its store number under the prefix when it has one and that code is free, else the next free code */
export function branchCodeFor(b: { code?: number | null }, existing: string[], prefix = "BR"): string {
  const p = (prefix || "BR").trim().toUpperCase();
  if (b.code != null && b.code > 0) {
    const c = `${p}-${String(b.code).padStart(2, "0")}`;
    if (!existing.includes(c)) return c;
  }
  return nextBranchCode(existing.filter((c) => c.startsWith(`${p}-`)), p);
}
/** next free branch code: BR-01, BR-02 … (fills the first gap) */
export function nextBranchCode(existing: string[], prefix = "BR"): string {
  const used = new Set(existing.map((c) => Number(/(\d+)$/.exec(c)?.[1] ?? 0)));
  let n = 1;
  while (used.has(n)) n++;
  return `${prefix}-${String(n).padStart(2, "0")}`;
}

/* ───────────── lifecycle ───────────── */

const FLOW: Record<BranchStatus, BranchStatus[]> = { draft: ["active", "closed"], active: ["paused", "closed"], paused: ["active", "closed"], closed: [] };
/** may `role` move a branch from `from` to `to`? Opening/closing is the owner's; pausing is the manager's too */
export function canTransition(from: BranchStatus, to: BranchStatus, role: string): boolean {
  if (!FLOW[from].includes(to)) return false;
  if (to === "closed" || from === "draft") return role === "owner" || role === "admin";
  return ["owner", "admin", "manager"].includes(role);
}
export const nextStatuses = (from: BranchStatus) => FLOW[from];

/* ───────────── hours ───────────── */

export type HoursSource = "special" | "ramadan" | "weekly";

let hijriFmt: Intl.DateTimeFormat | null | undefined;
/** the Umm al-Qura Hijri month (1–12) of a calendar day, or null when the runtime has no Islamic calendar */
export function hijriMonth(day: string): number | null {
  try {
    hijriFmt ??= new Intl.DateTimeFormat("en-u-ca-islamic-umalqura", { timeZone: "UTC", month: "numeric" });
    const m = Number(hijriFmt.formatToParts(new Date(`${day}T12:00:00Z`)).find((x) => x.type === "month")?.value);
    return Number.isFinite(m) && m >= 1 && m <= 12 ? m : null;
  } catch {
    hijriFmt = null;
    return null;
  }
}
/** is this calendar day in Ramadan (Hijri month 9, Umm al-Qura)? */
export const isRamadanDay = (day: string) => hijriMonth(day) === 9;
/** the Ramadan that contains `day`, or the next one (within ~13 months): first and last calendar day */
export function ramadanRange(day: string): { from: string; to: string } | null {
  let d = day;
  if (hijriMonth(d) === null) return null;
  for (let i = 0; i < 400 && !isRamadanDay(d); i++) d = addDays(d, 1);
  if (!isRamadanDay(d)) return null;
  let from = d;
  while (isRamadanDay(addDays(from, -1))) from = addDays(from, -1);
  let to = d;
  while (isRamadanDay(addDays(to, 1))) to = addDays(to, 1);
  return { from, to };
}
/** is this day inside the branch's Ramadan hours? the typed range, or (with «مواعيد رمضان تلقائي» and no range) the Hijri calendar */
export function inRamadan(r: BranchProfile["ramadan"], day: string, auto = false): boolean {
  if (!r.enabled) return false;
  if (r.from && r.to) return day >= r.from && day <= r.to;
  return auto && isRamadanDay(day);
}
/** the windows of a calendar day: a special day wins, then Ramadan, then the weekday */
export function hoursFor(p: Pick<BranchProfile, "hours" | "specialDays" | "ramadan">, day: string, ramadanAuto = false): { intervals: Interval[]; source: HoursSource; label: string } {
  const sp = p.specialDays.find((d) => d.date === day);
  if (sp) return { intervals: sp.closed ? [] : sp.intervals, source: "special", label: sp.label };
  if (inRamadan(p.ramadan, day, ramadanAuto)) return { intervals: p.ramadan.intervals, source: "ramadan", label: "رمضان" };
  const wd = new Date(`${day}T12:00:00Z`).getUTCDay();
  return { intervals: p.hours[wd] ?? [], source: "weekly", label: "" };
}

export interface OpenState {
  open: boolean;
  /** HH:MM it closes (when open) */
  closesAt: string | null;
  /** the next opening (day + HH:MM) when closed, within a week */
  opensAt: { day: string; time: string } | null;
  source: HoursSource;
}
/**
 * Is the branch open at this instant (Africa/Cairo)? A window that closes after midnight belongs to the day it opened,
 * so 01:30 on Saturday is inside Friday's 12:00–02:00.
 */
export function isOpenAt(p: Pick<BranchProfile, "hours" | "specialDays" | "ramadan">, at: Date | number, tz = "Africa/Cairo", ramadanAuto = false): OpenState {
  const { day, minutes } = localParts(at, tz);
  const today = hoursFor(p, day, ramadanAuto);
  for (const iv of today.intervals) {
    const o = hm(iv.open);
    const c = hm(iv.close);
    if (c > o ? minutes >= o && minutes < c : minutes >= o) return { open: true, closesAt: iv.close, opensAt: null, source: today.source };
  }
  const y = hoursFor(p, addDays(day, -1), ramadanAuto);
  for (const iv of y.intervals) {
    const o = hm(iv.open);
    const c = hm(iv.close);
    if (c < o && minutes < c) return { open: true, closesAt: iv.close, opensAt: null, source: y.source };
  }
  for (let i = 0; i < 8; i++) {
    const d = addDays(day, i);
    const h = hoursFor(p, d, ramadanAuto);
    const next = h.intervals.map((iv) => hm(iv.open)).filter((o) => i > 0 || o > minutes).sort((a, b) => a - b)[0];
    if (next !== undefined) return { open: false, closesAt: null, opensAt: { day: d, time: fmtHm(next) }, source: today.source };
  }
  return { open: false, closesAt: null, opensAt: null, source: today.source };
}

/** total opening minutes of a day */
export const openMinutes = (intervals: Interval[]) => intervals.reduce((s, iv) => s + ((hm(iv.close) - hm(iv.open) + 1440) % 1440 || 1440), 0);

/* ───────────── receipt & money ───────────── */

/** header/footer of a branch's receipt: brand name + branch lines + legal lines; the org footer is kept unless the branch has its own */
export function receiptLines(org: { header: string[]; footer: string[] }, brand: Brand | null, p: BranchProfile, branchName: string, inheritFooter = true): { header: string[]; footer: string[] } {
  const header = [brand?.name.ar ?? "", branchName, p.address.ar, p.phone ? `ت: ${p.phone}` : "", ...org.header, ...p.receiptHeader];
  if (p.taxRegNo) header.push(`رقم التسجيل الضريبي: ${p.taxRegNo}`);
  if (p.commercialRegNo) header.push(`س.ت: ${p.commercialRegNo}`);
  const footer = p.receiptFooter.length ? (inheritFooter ? [...p.receiptFooter, ...org.footer] : p.receiptFooter) : org.footer;
  return { header: header.filter(Boolean), footer: footer.filter(Boolean) };
}

export interface PriceBreakdown {
  net: Units;
  service: Units;
  vat: Units;
  total: Units;
}
/**
 * The bill of a menu amount at this branch. Exclusive: VAT is added; inclusive: the menu amount already holds the VAT.
 * Service is charged on the net, and VAT is charged on net + service (Egyptian practice). Rounded to piastres.
 */
export function priceBreakdown(amount: Units, p: Pick<BranchProfile, "vatMode" | "vatBp" | "serviceBp">, type: OrderType): PriceBreakdown {
  const v = p.vatBp / 10_000;
  const s = (p.serviceBp[type] ?? 0) / 10_000;
  const net = roundMinor(p.vatMode === "inclusive" ? amount / (1 + v) : amount);
  const service = roundMinor(net * s);
  const vat = roundMinor((net + service) * v);
  return { net, service, vat, total: net + service + vat };
}

/** capacity of every hall of a branch (for the profile and the HQ board) */
export function capacitySummary(zones: Zone[], tables: DiningTable[], branchId: string) {
  const zs = zones.filter((z) => z.branchId === branchId && !z.closed);
  const ts = tables.filter((t) => t.branchId === branchId && t.active);
  return { halls: zs.length, tables: ts.length, seats: ts.reduce((s, t) => s + tableSeats(t), 0) };
}
