/**
 * Validators and the automatic checks that run when an application is saved / submitted. Pure (hashing uses WebCrypto).
 */
import type { Localized } from "@/data/types";
import type { AutoCheck, BankDetails, DocSlot, PartnerApplication, PartnerDocument, PlatformPolicy } from "@/data/partnerTypes";
import { DRIVER_QUIZ, GOVERNORATE_CODES, governorate, inEgypt, km, normPlate, plateOk, stepsFor, type StepId } from "./checklist";
import { EXPIRING_SLOTS, SLOT_LABEL } from "./policy";

/* ───────── field validators ───────── */

export const normPhone = (p: string) => {
  const d = p.replace(/\D/g, "");
  if (d.startsWith("20") && d.length === 12) return "0" + d.slice(2);
  if (d.startsWith("0020")) return "0" + d.slice(4);
  return d;
};
export const phoneOk = (p: string) => /^01[0125]\d{8}$/.test(normPhone(p));
export const normTax = (t: string) => t.replace(/\D/g, "");
/** Egyptian tax registration number: 9 digits (shown as 123-456-789) */
export const taxOk = (t: string) => /^\d{9}$/.test(normTax(t));
export const emailOk = (e: string) => !e || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim());

/**
 * Egyptian national id: C YY MM DD GG SSSS K (14 digits). C = 2 (1900s) / 3 (2000s); a real birth date; a known
 * governorate code. Returns the birth date and sex when valid.
 */
export function parseNationalId(nid: string): { ok: true; birth: string; governorate: string; male: boolean } | { ok: false; why: Localized } {
  const d = nid.replace(/\D/g, "");
  if (d.length !== 14) return { ok: false, why: { ar: "الرقم القومي 14 رقم", en: "The national id has 14 digits" } };
  const c = d[0];
  if (c !== "2" && c !== "3") return { ok: false, why: { ar: "أول رقم لازم 2 أو 3", en: "The first digit must be 2 or 3" } };
  const year = (c === "2" ? 1900 : 2000) + Number(d.slice(1, 3));
  const month = Number(d.slice(3, 5));
  const day = Number(d.slice(5, 7));
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return { ok: false, why: { ar: "تاريخ الميلاد في الرقم غلط", en: "The birth date in the id is invalid" } };
  const gov = d.slice(7, 9);
  if (!GOVERNORATE_CODES.has(gov)) return { ok: false, why: { ar: "كود المحافظة في الرقم غلط", en: "Unknown governorate code" } };
  return { ok: true, birth: dt.toISOString().slice(0, 10), governorate: gov, male: Number(d[12]) % 2 === 1 };
}

export function ageOn(birth: string, now: string): number {
  const b = new Date(birth);
  const n = new Date(now);
  let a = n.getUTCFullYear() - b.getUTCFullYear();
  if (n.getUTCMonth() < b.getUTCMonth() || (n.getUTCMonth() === b.getUTCMonth() && n.getUTCDate() < b.getUTCDate())) a--;
  return a;
}

/** IBAN EG: "EG" + 27 digits, mod-97 = 1. Local account numbers: 8–20 digits. Wallets: an Egyptian mobile. */
export function accountOk(method: BankDetails["method"], acc: string): boolean {
  const s = acc.replace(/\s+/g, "").toUpperCase();
  if (method === "wallet") return phoneOk(s);
  if (method === "instapay") return /^[a-z0-9._-]{3,}@instapay$/i.test(s) || phoneOk(s);
  if (s.startsWith("EG")) return ibanOk(s);
  return /^\d{8,20}$/.test(s);
}
export function ibanOk(iban: string): boolean {
  const s = iban.replace(/\s+/g, "").toUpperCase();
  if (!/^EG\d{27}$/.test(s)) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  const digits = moved.replace(/[A-Z]/g, (ch) => String(ch.charCodeAt(0) - 55));
  let r = 0;
  for (const ch of digits) r = (r * 10 + Number(ch)) % 97;
  return r === 1;
}
export const maskAccount = (acc: string) => `•••• ${acc.replace(/\s+/g, "").slice(-4)}`;

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export const hashAccount = (acc: string) => sha256Hex(acc.replace(/\s+/g, "").toUpperCase());

/** Arabic/Latin name match (loose): same words after normalising alef/yaa/taa marbuta, order free. */
export function namesMatch(a: string, b: string): boolean {
  const norm = (s: string) =>
    s.replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/[^\p{L}\s]/gu, "").toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  const A = new Set(norm(a));
  const B = norm(b);
  if (!A.size || !B.length) return false;
  const common = B.filter((w) => A.has(w)).length;
  return common >= Math.min(2, A.size, B.length);
}

/* ───────── documents ───────── */

export type DocProblem = { slot: DocSlot; why: Localized };
export function docProblems(doc: PartnerDocument, policy: PlatformPolicy, now: string): Localized[] {
  const out: Localized[] = [];
  if (!policy.apply.allowedMime.includes(doc.mime)) out.push({ ar: "نوع الملف مش مسموح", en: "File type not allowed" });
  if (doc.size > policy.apply.maxFileMb * 1024 * 1024) out.push({ ar: `الملف أكبر من ${policy.apply.maxFileMb} ميجا`, en: `File is larger than ${policy.apply.maxFileMb} MB` });
  if (EXPIRING_SLOTS.includes(doc.slot) && doc.slot !== "criminal_record" && !doc.expiresAt) out.push({ ar: "اكتب تاريخ الانتهاء", en: "Enter the expiry date" });
  if (doc.expiresAt && doc.expiresAt.slice(0, 10) <= now.slice(0, 10)) out.push({ ar: "المستند منتهي", en: "The document has expired" });
  if (doc.slot === "criminal_record") {
    if (!doc.issuedAt) out.push({ ar: "اكتب تاريخ إصدار الفيش", en: "Enter the issue date" });
    else if ((Date.parse(now) - Date.parse(doc.issuedAt)) / 86_400_000 > policy.apply.criminalRecordMaxAgeDays)
      out.push({ ar: `الفيش أقدم من ${policy.apply.criminalRecordMaxAgeDays} يوم`, en: `Older than ${policy.apply.criminalRecordMaxAgeDays} days` });
  }
  return out;
}

export function missingDocs(app: Pick<PartnerApplication, "kind" | "docs">, policy: PlatformPolicy): DocSlot[] {
  const have = new Set(app.docs.filter((d) => d.status !== "rejected" && d.status !== "missing").map((d) => d.slot));
  return policy.kinds[app.kind].apply.requiredDocs.filter((s) => !have.has(s));
}

/* ───────── per-step validation (wizard) ───────── */

export function stepProblems(app: PartnerApplication, step: StepId, policy: PlatformPolicy, now: string): Localized[] {
  const kp = policy.kinds[app.kind];
  const p = app.profile;
  const out: Localized[] = [];
  const need = (ok: boolean, ar: string, en: string) => void (!ok && out.push({ ar, en }));
  switch (step) {
    case "profile":
      need(p.name.trim().length >= 2, "اكتب الاسم", "Enter the name");
      need(phoneOk(p.phone), "رقم موبايل مصري صحيح (01xxxxxxxxx)", "A valid Egyptian mobile (01xxxxxxxxx)");
      need(emailOk(p.email), "البريد الإلكتروني غلط", "Invalid e-mail");
      need(!!governorate(p.governorate), "اختار المحافظة", "Pick the governorate");
      if (app.kind === "driver") {
        const n = parseNationalId(p.nationalId);
        if (!n.ok) out.push(n.why);
        else need(ageOn(n.birth, now) >= 18, "لازم سنك 18 سنة أو أكتر", "You must be 18 or older");
      } else {
        need(taxOk(p.taxId), "رقم التسجيل الضريبي 9 أرقام", "Tax registration number: 9 digits");
        need(p.legalName.trim().length >= 2, "اكتب الاسم القانوني (زي السجل)", "Enter the legal name (as registered)");
      }
      break;
    case "catalog":
      need(app.categories.length > 0, "اختار صنف واحد على الأقل", "Pick at least one category");
      break;
    case "fleet":
      need(app.vehicles.length >= Math.max(1, kp.apply.minVehicles), `لازم ${Math.max(1, kp.apply.minVehicles)} مركبة على الأقل`, `At least ${Math.max(1, kp.apply.minVehicles)} vehicle(s)`);
      if (app.vehicles.some((v) => v.type !== "bicycle" && !plateOk(v.plate))) out.push({ ar: "رقم لوحة غلط", en: "Invalid plate number" });
      break;
    case "areas":
      need(app.areas.length > 0, "اختار منطقة خدمة واحدة على الأقل", "Pick at least one service area");
      if (app.areas.some((a) => (a.radiusKm ?? 0) > kp.apply.maxServiceRadiusKm)) out.push({ ar: `أقصى نطاق ${kp.apply.maxServiceRadiusKm} كم`, en: `Max radius ${kp.apply.maxServiceRadiusKm} km` });
      if (p.base && !inEgypt(p.base)) out.push({ ar: "النقطة على الخريطة برّه مصر", en: "The map point is outside Egypt" });
      break;
    case "documents": {
      const miss = missingDocs(app, policy);
      if (miss.length) out.push({ ar: `ناقص: ${miss.map((s) => SLOT_LABEL[s].ar).join("، ")}`, en: `Missing: ${miss.map((s) => SLOT_LABEL[s].en).join(", ")}` });
      for (const d of app.docs) for (const w of docProblems(d, policy, now)) out.push({ ar: `${SLOT_LABEL[d.slot].ar}: ${w.ar}`, en: `${SLOT_LABEL[d.slot].en}: ${w.en}` });
      break;
    }
    case "bank":
      if (kp.apply.bankRequired || app.bank) {
        need(!!app.bank, "اكتب بيانات الحساب", "Enter the payout account");
        if (app.bank) {
          need(!!app.bank.last4 && !!app.bank.hash, "رقم الحساب غلط", "Invalid account number");
          need(app.bank.holder.trim().length >= 3, "اسم صاحب الحساب", "Account holder name");
          need(app.bank.method !== "wallet" || kp.apply.walletAllowed, "المحافظ مش مسموحة للنوع ده", "Wallets are not allowed for this type");
        }
      }
      break;
    case "quiz":
      if (kp.apply.quizRequired) need(!!app.quiz?.passed, "لازم تنجح في الاختبار", "You must pass the quiz");
      break;
    case "terms":
      need(app.terms?.version === policy.apply.termsVersion, "وافق على الشروط (النسخة الحالية)", "Accept the current terms");
      if (kp.apply.requireOtp) need(!!app.otpVerifiedAt, "أكّد رقم الموبايل بالكود", "Verify your phone with the code");
      break;
    case "review":
      for (const s of stepsFor(app.kind).filter((s) => s !== "review")) out.push(...stepProblems(app, s, policy, now));
      break;
  }
  return out;
}

/** % of required inputs done (the applicant's "مكتمل X%") */
export function completion(app: PartnerApplication, policy: PlatformPolicy, now: string): number {
  const steps = stepsFor(app.kind).filter((s) => s !== "review");
  const ok = steps.filter((s) => stepProblems(app, s, policy, now).length === 0).length;
  return Math.round((ok / steps.length) * 100);
}

/* ───────── automatic checks ───────── */

export interface KnownParty {
  id: string;
  /** "rejected" / "banned" weigh double in risk */
  status: string;
  phone: string;
  taxId: string;
  nationalId: string;
  bankHash: string | null;
  plates: string[];
}

export function partyOfApp(a: PartnerApplication): KnownParty {
  return { id: a.id, status: a.status, phone: normPhone(a.profile.phone), taxId: normTax(a.profile.taxId), nationalId: a.profile.nationalId.replace(/\D/g, ""), bankHash: a.bank?.hash ?? null, plates: a.vehicles.map((v) => normPlate(v.plate)).filter(Boolean) };
}

const L = (ar: string, en: string): Localized => ({ ar, en });

export function runChecks(app: PartnerApplication, others: KnownParty[], policy: PlatformPolicy, now: string): AutoCheck[] {
  const kp = policy.kinds[app.kind];
  const p = app.profile;
  const me = partyOfApp(app);
  const rest = others.filter((o) => o.id !== app.id && o.id !== app.partnerId);
  const out: AutoCheck[] = [];
  const dup = (id: AutoCheck["id"], label: Localized, pick: (o: KnownParty) => boolean) => {
    const m = rest.filter(pick).map((o) => o.id);
    out.push(m.length ? { id, result: policy.review.duplicateAction === "block" ? "fail" : "warn", detail: { ar: `${label.ar} متسجّل قبل كده (${m.length})`, en: `${label.en} already registered (${m.length})` }, matches: m } : { id, result: "pass", detail: L("مفيش تكرار", "No duplicate") });
  };

  if (kp.apply.requireOtp) out.push({ id: "otp", result: app.otpVerifiedAt ? "pass" : "fail", detail: app.otpVerifiedAt ? L("الموبايل متأكد", "Phone verified") : L("الموبايل مش متأكد", "Phone not verified") });
  if (app.kind !== "driver") out.push({ id: "tax_format", result: taxOk(p.taxId) ? "pass" : "fail", detail: taxOk(p.taxId) ? L("صيغة الرقم الضريبي سليمة", "Tax id format OK") : L("الرقم الضريبي لازم 9 أرقام", "Tax id must be 9 digits") });
  if (app.kind === "driver" || p.nationalId) {
    const n = parseNationalId(p.nationalId);
    out.push(n.ok ? { id: "national_id", result: ageOn(n.birth, now) >= 18 ? "pass" : "fail", detail: L(`مواليد ${n.birth}`, `Born ${n.birth}`) } : { id: "national_id", result: "fail", detail: n.why });
  }
  dup("duplicate_phone", L("رقم الموبايل", "The phone"), (o) => !!me.phone && o.phone === me.phone);
  if (me.taxId) dup("duplicate_tax", L("الرقم الضريبي", "The tax id"), (o) => o.taxId === me.taxId);
  if (me.nationalId) dup("duplicate_id", L("الرقم القومي", "The national id"), (o) => o.nationalId === me.nationalId);
  if (me.bankHash) dup("duplicate_bank", L("الحساب البنكي", "The bank account"), (o) => o.bankHash === me.bankHash);
  if (me.plates.length) dup("duplicate_plate", L("رقم اللوحة", "A plate"), (o) => o.plates.some((x) => me.plates.includes(x)));

  const gov = governorate(p.governorate);
  if (p.base && gov) {
    const d = km(p.base, gov.center);
    const ok = inEgypt(p.base) && d <= policy.review.geoMaxKmFromGovernorate;
    out.push({ id: "geo_sanity", result: ok ? "pass" : inEgypt(p.base) ? "warn" : "fail", detail: ok ? L(`على بعد ${Math.round(d)} كم من مركز المحافظة`, `${Math.round(d)} km from the governorate centre`) : L(`الموقع بعيد ${Math.round(d)} كم عن المحافظة المختارة`, `Location is ${Math.round(d)} km from the chosen governorate`) });
  }
  const miss = missingDocs(app, policy);
  out.push({ id: "docs_complete", result: miss.length ? "fail" : "pass", detail: miss.length ? L(`ناقص ${miss.length} مستند`, `${miss.length} document(s) missing`) : L("كل المستندات موجودة", "All documents present") });
  const bad = app.docs.filter((d) => docProblems(d, policy, now).length > 0);
  out.push({ id: "doc_validity", result: bad.length ? "fail" : "pass", detail: bad.length ? L(`مستندات منتهية أو ناقصة البيانات: ${bad.map((d) => SLOT_LABEL[d.slot].ar).join("، ")}`, `Expired or incomplete: ${bad.map((d) => SLOT_LABEL[d.slot].en).join(", ")}`) : L("المستندات سارية", "Documents valid") });
  if (kp.apply.bankRequired || app.bank) {
    const okBank = !!app.bank && !!app.bank.hash && app.bank.last4.length === 4;
    const nameOk = !!app.bank && (namesMatch(app.bank.holder, p.legalName || p.name) || namesMatch(app.bank.holder, p.contactName));
    out.push({ id: "bank_format", result: !okBank ? "fail" : nameOk ? "pass" : "warn", detail: !okBank ? L("بيانات الحساب ناقصة", "Payout account missing") : nameOk ? L("اسم صاحب الحساب مطابق", "Holder name matches") : L("اسم صاحب الحساب مختلف عن الاسم القانوني", "Holder differs from the legal name") });
  }
  if (kp.apply.quizRequired) out.push({ id: "quiz", result: app.quiz?.passed ? "pass" : "fail", detail: app.quiz ? L(`النتيجة ${app.quiz.score}% من ${DRIVER_QUIZ.length} أسئلة`, `Score ${app.quiz.score}%`) : L("ماختبرش لسه", "Not taken") });
  if (kp.apply.minVehicles > 0) {
    const ok = app.vehicles.length >= kp.apply.minVehicles;
    out.push({ id: "fleet_size", result: ok ? "pass" : "fail", detail: L(`${app.vehicles.length} مركبة (المطلوب ${kp.apply.minVehicles})`, `${app.vehicles.length} vehicle(s) (min ${kp.apply.minVehicles})`) });
  }
  return out;
}

export const hardFail = (checks: AutoCheck[]) => checks.some((c) => c.result === "fail");
