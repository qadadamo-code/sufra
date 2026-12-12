/**
 * Numbers in speech: parse spoken quantities ("اتنين", "تلاتة", "two", "٣") and say amounts in words
 * ("تلتمية وعشرين جنيه"). Pure; used by intents, dictation, WhatsApp orders and the order read-back.
 */
import { norm } from "@/lib/arabic";
import type { Dialect } from "@/data/voiceTypes";

/** normalised word → value (Egyptian, Levantine, Gulf, MSA and English) */
const WORDS: Record<string, number> = {};
const add = (n: number, ...ws: string[]) => ws.forEach((w) => (WORDS[norm(w)] = n));
add(1, "واحد", "واحده", "وحده", "واحدة", "فرد", "one", "a", "an", "single");
add(2, "اتنين", "اثنين", "إثنين", "اثنان", "تنين", "ثنين", "two", "couple", "زوج", "جوز");
add(3, "تلاته", "تلاتة", "ثلاثه", "ثلاثة", "تلات", "ثلاث", "three");
add(4, "اربعه", "أربعة", "اربع", "أربع", "four");
add(5, "خمسه", "خمسة", "خمس", "five");
add(6, "سته", "ستة", "ست", "six");
add(7, "سبعه", "سبعة", "سبع", "seven");
add(8, "تمانيه", "ثمانية", "تمنيه", "تمانية", "تمن", "ثمان", "eight");
add(9, "تسعه", "تسعة", "تسع", "nine");
add(10, "عشره", "عشرة", "عشر", "ten");
add(11, "حداشر", "احدعشر", "إحدى عشر", "eleven");
add(12, "اتناشر", "اثنا عشر", "اثني عشر", "دسته", "دستة", "twelve", "dozen");
add(13, "تلتاشر", "ثلاثة عشر", "thirteen");
add(14, "اربعتاشر", "fourteen");
add(15, "خمستاشر", "fifteen");
add(16, "ستاشر", "sixteen");
add(17, "سبعتاشر", "seventeen");
add(18, "تمنتاشر", "eighteen");
add(19, "تسعتاشر", "nineteen");
add(20, "عشرين", "عشرون", "twenty");
add(30, "تلاتين", "ثلاثين", "thirty");
add(40, "اربعين", "أربعين", "forty");
add(50, "خمسين", "fifty");

/** One token → number: digits (Latin or Arabic-Indic) or a number word. */
export function numberToken(token: string): number | null {
  const t = norm(token);
  if (!t) return null;
  if (/^\d+$/.test(t)) return Number(t);
  const v = WORDS[t] ?? WORDS[t.replace(/^و/, "")];
  return v ?? null;
}

/** First quantity in a phrase (or null). "2 كشري" → 2, "كشري اتنين" → 2, "واحد وعشرين" → 21 */
export function firstNumber(text: string): number | null {
  const toks = norm(text).split(" ");
  for (let i = 0; i < toks.length; i++) {
    const n = numberToken(toks[i]);
    if (n === null) continue;
    // "واحد وعشرين"
    const next = toks[i + 1] ? numberToken(toks[i + 1]) : null;
    if (n < 10 && next !== null && next >= 20 && next % 10 === 0 && /^و/.test(toks[i + 1])) return n + next;
    return n;
  }
  return null;
}

/* ───────── amounts in words ───────── */

const ONES_EG = ["صفر", "واحد", "اتنين", "تلاتة", "أربعة", "خمسة", "ستة", "سبعة", "تمانية", "تسعة", "عشرة", "حداشر", "اتناشر", "تلتاشر", "أربعتاشر", "خمستاشر", "ستاشر", "سبعتاشر", "تمنتاشر", "تسعتاشر"];
const TENS_EG = ["", "", "عشرين", "تلاتين", "أربعين", "خمسين", "ستين", "سبعين", "تمانين", "تسعين"];
const HUNDREDS_EG = ["", "مية", "ميتين", "تلتمية", "ربعمية", "خمسمية", "ستمية", "سبعمية", "تمنمية", "تسعمية"];
const ONES_MSA = ["صفر", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة", "عشرة", "أحد عشر", "اثنا عشر", "ثلاثة عشر", "أربعة عشر", "خمسة عشر", "ستة عشر", "سبعة عشر", "ثمانية عشر", "تسعة عشر"];
const TENS_MSA = ["", "", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"];
const HUNDREDS_MSA = ["", "مئة", "مئتان", "ثلاثمئة", "أربعمئة", "خمسمئة", "ستمئة", "سبعمئة", "ثمانمئة", "تسعمئة"];
const ONES_EN = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS_EN = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

function under1000(n: number, d: Dialect): string {
  if (d === "en") {
    const h = Math.floor(n / 100);
    const r = n % 100;
    const rest = r < 20 ? (r ? ONES_EN[r] : "") : `${TENS_EN[Math.floor(r / 10)]}${r % 10 ? "-" + ONES_EN[r % 10] : ""}`;
    return [h ? `${ONES_EN[h]} hundred` : "", rest].filter(Boolean).join(" and ");
  }
  const msa = d === "msa";
  const ONES = msa ? ONES_MSA : ONES_EG;
  const TENS = msa ? TENS_MSA : TENS_EG;
  const HUND = msa ? HUNDREDS_MSA : HUNDREDS_EG;
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts: string[] = [];
  if (h) parts.push(HUND[h]);
  if (r) parts.push(r < 20 ? ONES[r] : r % 10 ? `${ONES[r % 10]} و${TENS[Math.floor(r / 10)]}` : TENS[Math.floor(r / 10)]);
  return parts.join(" و");
}

/** Whole number → words in the dialect (0 … 999,999). Larger numbers fall back to digits. */
export function numberWords(n: number, d: Dialect = "eg"): string {
  n = Math.round(Math.abs(n));
  if (n >= 1_000_000) return String(n);
  if (n === 0) return d === "en" ? "zero" : "صفر";
  const th = Math.floor(n / 1000);
  const r = n % 1000;
  const parts: string[] = [];
  if (th) {
    if (d === "en") parts.push(`${under1000(th, d)} thousand`);
    else if (th === 1) parts.push("ألف");
    else if (th === 2) parts.push(d === "msa" ? "ألفان" : "ألفين");
    else if (th <= 10) parts.push(`${under1000(th, d)} آلاف`);
    else parts.push(`${under1000(th, d)} ألف`);
  }
  if (r) parts.push(under1000(r, d));
  return parts.join(d === "en" ? " " : " و");
}

/** An amount in major units → spoken words ("مية وخمسين جنيه و٥٠ قرش" is simplified to whole units + "ونص"). */
export function amountWords(major: number, d: Dialect = "eg"): string {
  const whole = Math.floor(major + 1e-9);
  const frac = Math.round((major - whole) * 100);
  const base = numberWords(whole, d);
  if (!frac) return base;
  if (frac === 50) return d === "en" ? `${base} and a half` : `${base} ونص`;
  return d === "en" ? `${base} point ${String(frac).padStart(2, "0")}` : `${base} و${numberWords(frac, d)} ${d === "msa" ? "قرشًا" : "قرش"}`;
}

/** Quantity said before an item name: Egyptian "اتنين", English "two". */
export function qtyWords(q: number, d: Dialect): string {
  if (d === "en") return q < 20 ? ONES_EN[q] : String(q);
  if (q === 1) return d === "msa" ? "واحدًا من" : "واحد";
  return q < 20 ? (d === "msa" ? ONES_MSA : ONES_EG)[q] : String(q);
}
