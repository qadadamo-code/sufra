/**
 * What did the guest just say? (spec 2.5–2.12). Local, keyless intent parser for Egyptian, Levantine, Gulf, MSA and
 * English. Order-changing intents (add / remove / bill / booking) are proposals: the dialog asks for a confirmation.
 * Anything it cannot place goes to the smart waiter (/api/ai-waiter or its local fallback) as a free question.
 */
import { norm } from "@/lib/arabic";
import { parseDictation, type DictLine } from "./dictation";
import { firstNumber, numberToken } from "./numbers";
import { matchCategory, matchItems, type VoiceMenu } from "./menuMatch";

export type VoiceIntent =
  | { kind: "stop" }
  | { kind: "yes" }
  | { kind: "no" }
  | { kind: "repeat" }
  | { kind: "slower" }
  | { kind: "faster" }
  | { kind: "read_order" }
  | { kind: "read_category"; categoryId: string }
  | { kind: "call_waiter" }
  | { kind: "request_bill" }
  | { kind: "water" }
  | { kind: "napkins" }
  | { kind: "book_table"; party: number | null; when: string | null; whenLabel: string | null }
  | { kind: "ask_price"; itemId: string }
  | { kind: "ask_ingredients"; itemId: string }
  | { kind: "ask_allergens"; itemId: string }
  | { kind: "remove_item"; itemId: string; qty: number | null }
  | { kind: "more_of_last"; qty: number }
  | { kind: "add_item"; lines: DictLine[] }
  | { kind: "question"; text: string };

export type IntentKind = VoiceIntent["kind"];

/** Intents that change the order or create something: always confirmed (spec 2.12). */
export const NEEDS_CONFIRM: ReadonlySet<IntentKind> = new Set(["add_item", "remove_item", "more_of_last", "request_bill", "book_table", "call_waiter"]);

const has = (t: string, words: readonly string[]) => words.some((w) => {
  const n = norm(w);
  return n && (` ${t} `.includes(` ${n} `) || (n.includes(" ") && t.includes(n)));
});
const starts = (t: string, words: readonly string[]) => words.some((w) => t === norm(w) || t.startsWith(norm(w) + " "));

export const YES = ["ايوه", "أيوه", "ايوا", "اه", "آه", "اي", "إي", "ايوة", "تمام", "ماشي", "يلا", "اكيد", "أكيد", "نعم", "طيب", "اوكي", "اوك", "اكد", "أكد", "كده", "yes", "yeah", "yep", "sure", "ok", "okay", "confirm", "go ahead", "correct", "right", "صح", "مظبوط", "ابشر", "زين", "تمام كده"];
export const NO = ["لا", "لأ", "لاء", "لاا", "مش عايز", "مش عاوز", "بلاش", "الغي", "ألغي", "لغي", "كانسل", "no", "nope", "cancel", "dont", "don't", "never mind", "مو", "ما بدي", "ما ابغى", "لا شكرا"];
const STOP = ["استنى", "استني", "خلاص", "اسكت", "بس بس", "وقف", "ستوب", "stop", "wait", "enough", "hold on", "shh", "هدي", "لحظه"];
const REPEAT = ["عيد", "تاني", "قول تاني", "كرر", "repeat", "again", "say again", "what", "ايه بتقول", "مش سامع", "معلش"];
const SLOWER = ["براحه", "بالراحه", "ابطأ", "على مهلك", "slower", "slow down", "شويه شويه"];
const FASTER = ["اسرع", "بسرعه", "faster", "speed up"];
const READ_ORDER = ["طلبي ايه", "طلبت ايه", "اقرا الطلب", "اقرأ الطلب", "قولي الطلب", "عيد الطلب", "الطلب كله", "read my order", "read the order", "what did i order", "my order", "شو طلبت", "وش طلبت", "راجع الطلب", "اقرالي", "اكد الطلب", "ابعت الطلب", "اطلب كده", "confirm my order", "place the order", "place my order"];
const BILL = ["الحساب", "الشيك", "الفاتوره", "الفاتورة", "فاتوره", "حسابنا", "عايزين نحاسب", "نحاسب", "the bill", "bill", "check please", "the check", "pay", "ادفع", "الدفع"];
const WAITER = ["الجرسون", "جرسون", "الويتر", "ويتر", "نادي", "ناديلي", "حد ييجي", "المباشر", "النادل", "waiter", "call someone", "service please", "staff", "help me"];
const WATER = ["مياه", "مايه", "مية", "ميه", "ماء", "water"];
const NAPKINS = ["مناديل", "منديل", "فوط", "napkin", "napkins", "tissues"];
const BOOK = ["احجز", "حجز", "نحجز", "ترابيزه لـ", "ترابيزة لـ", "طاوله ل", "book", "reserve", "reservation", "a table for"];
const PRICE = ["بكام", "بكم", "سعر", "سعره", "سعرها", "كام", "قديش", "كم سعر", "how much", "price", "cost", "costs"];
const INGREDIENTS = ["مكونات", "مكوناته", "فيه ايه", "فيها ايه", "معمول من", "معموله من", "عباره عن", "ايه هو", "ايه هي", "شو فيه", "وش فيه", "ingredients", "what's in", "whats in", "made of", "what is", "describe"];
const ALLERGY = ["حساسيه", "حساسية", "جلوتين", "قمح", "لبن", "البان", "ألبان", "مكسرات", "سوداني", "فول سوداني", "سمسم", "بيض", "سمك", "جمبري", "صويا", "allergy", "allergic", "allergen", "allergens", "gluten", "dairy", "nuts", "peanut", "sesame", "egg", "shellfish", "lactose", "vegan", "نباتي"];
const REMOVE = ["شيل", "شيلي", "امسح", "الغي", "ألغي", "لغي", "مش عايز ال", "مش عاوز ال", "remove", "delete", "take off", "cancel the", "no more"];
const MORE = ["كمان واحد", "كمان واحده", "واحد كمان", "زود واحد", "one more", "another one", "another", "كمان"];
const MENU_ASK = ["عندكم ايه", "عندك ايه", "ايه اللي عندكم", "اقرا", "اقرأ", "اقرالي", "اسمعني", "شو عندكم", "وش عندكم", "what do you have", "read", "list"];

/** "الساعة ٩ بالليل بكرة" → ISO + label. Restaurant hours: 1–11 without a marker means the evening. */
export function parseWhen(text: string, now: Date): { iso: string; label: string } | null {
  const t = ` ${norm(text)} `;
  const MARK = "(ونص|و نص|وربع|الا ربع|الصبح|صباحا|بالليل|مساء|المسا|بليل|الضهر|العصر|am|pm)";
  // "الساعة ٩ ونص" / "at 7" (prefix) · "9 بالليل" / "7pm" (marker) · "8 30" (from 8:30 after normalising)
  const m =
    new RegExp(`\\s(?:الساعه|ساعه|at)\\s*(\\d{1,2})(?:\\s(\\d{2}))?\\s*${MARK}?(?=\\s)`).exec(t) ??
    new RegExp(`\\s(\\d{1,2})(?:\\s(\\d{2}))?\\s*${MARK}(?=\\s)`).exec(t) ??
    /\s(\d{1,2})\s(\d{2})(?=\s)()/.exec(t);
  const wordHour = /\s(?:الساعه|ساعه)\s+(\S+)/.exec(t);
  let h: number | null = m ? Number(m[1]) : wordHour ? numberToken(wordHour[1]) : null;
  if (h === null || h > 24) return null;
  let min = m?.[2] ? Number(m[2]) : 0;
  const mark = m?.[3] || (/(بالليل|مساء|المسا|بليل|pm)/.exec(t)?.[1] ?? (/(الصبح|صباحا|am)/.exec(t)?.[1] ?? null));
  if (/نص/.test(m?.[3] ?? "") || /\sونص\s/.test(t)) min = 30;
  if (/ربع/.test(m?.[3] ?? "") && !/الا/.test(m?.[3] ?? "")) min = 15;
  const pm = /(بالليل|مساء|المسا|بليل|pm|العصر)/.test(`${mark ?? ""} ${t}`);
  const am = !pm && /(الصبح|صباحا|\dam|\sam\s)/.test(`${mark ?? ""} ${t}`);
  if (pm && h < 12) h += 12;
  else if (!am && !pm && h >= 1 && h <= 11) h += 12; // a dinner booking
  if (/الضهر/.test(mark ?? "") && h < 12) h += 12;
  const d = new Date(now);
  if (/\s(?:بعد بكره|day after tomorrow)\s/.test(t)) d.setDate(d.getDate() + 2);
  else if (/\s(?:بكره|بكرا|tomorrow|غدا|بكرى)\s/.test(t)) d.setDate(d.getDate() + 1);
  d.setHours(h % 24, min, 0, 0);
  if (d.getTime() < now.getTime() - 5 * 60_000) d.setDate(d.getDate() + 1);
  const day = d.toDateString() === now.toDateString() ? "النهارده" : "بكرة";
  const hh = d.getHours() % 12 || 12;
  const label = `${day} الساعة ${hh}${d.getMinutes() ? ":" + String(d.getMinutes()).padStart(2, "0") : ""} ${d.getHours() >= 12 ? "مساءً" : "صباحًا"}`;
  return { iso: d.toISOString(), label };
}

export function partyOf(text: string): number | null {
  const t = ` ${norm(text)} `;
  const m = /\s(?:ل|لـ|for)\s*(\S+)(?:\s+(?:افراد|اشخاص|نفر|people|persons))?(?=\s)/.exec(t) ?? /\s(\S+)\s+(?:افراد|اشخاص|نفر|people|persons|guests)(?=\s)/.exec(t) ?? /\s(?:احنا|we are|were)\s+(\S+)(?=\s)/.exec(t);
  if (!m) return null;
  const n = numberToken(m[1]);
  return n !== null && n >= 1 && n <= 60 ? n : null;
}

export interface IntentContext {
  /** a confirmation is waiting: short words mean yes/no */
  awaitingConfirm?: boolean;
  /** the last item added (for "one more") */
  lastItemId?: string | null;
  now?: Date;
}

export function parseVoiceIntent(text: string, menu: VoiceMenu, ctx: IntentContext = {}): VoiceIntent {
  const t = norm(text);
  if (!t) return { kind: "question", text: "" };
  const words = t.split(" ").length;

  if (words <= 3 && has(t, STOP)) return { kind: "stop" };
  if (ctx.awaitingConfirm || words <= 3) {
    if (starts(t, NO) || (words <= 3 && has(t, NO))) return { kind: "no" };
    if (starts(t, YES) || (words <= 3 && has(t, YES))) return { kind: "yes" };
  }
  if (words <= 4 && has(t, SLOWER)) return { kind: "slower" };
  if (words <= 4 && has(t, FASTER)) return { kind: "faster" };
  if (words <= 4 && has(t, REPEAT) && !matchItems(t, menu).length) return { kind: "repeat" };
  if (has(t, READ_ORDER)) return { kind: "read_order" };

  const items = matchItems(t, menu);
  const item = items[0]?.item ?? null;

  if (has(t, BOOK) && !item) {
    const when = parseWhen(t, ctx.now ?? new Date());
    return { kind: "book_table", party: partyOf(t), when: when?.iso ?? null, whenLabel: when?.label ?? null };
  }
  if (!item && has(t, BILL)) return { kind: "request_bill" };
  if (!item && has(t, NAPKINS)) return { kind: "napkins" };
  if (!item && words <= 5 && has(t, WATER) && !has(t, PRICE)) return { kind: "water" };
  if (!item && has(t, WAITER)) return { kind: "call_waiter" };

  if (item) {
    if (has(t, ALLERGY)) return { kind: "ask_allergens", itemId: item.id };
    if (has(t, PRICE)) return { kind: "ask_price", itemId: item.id };
    if (has(t, INGREDIENTS) || /\?|؟/.test(text)) return { kind: "ask_ingredients", itemId: item.id };
    if (has(t, REMOVE)) return { kind: "remove_item", itemId: item.id, qty: firstNumber(t) };
    const d = parseDictation(text, menu);
    if (d.lines.length) return { kind: "add_item", lines: d.lines };
  }
  if (ctx.lastItemId && has(t, MORE)) return { kind: "more_of_last", qty: Math.max(1, firstNumber(t.replace(/كمان/g, "")) ?? 1) };
  const cat = matchCategory(t, menu);
  if (cat && (has(t, MENU_ASK) || words <= 3)) return { kind: "read_category", categoryId: cat.id };
  return { kind: "question", text };
}

/** Is a heard phrase an answer to a pending confirmation? */
export function confirmAnswer(text: string): "yes" | "no" | null {
  const t = norm(text);
  if (!t) return null;
  if (starts(t, NO) || has(t, NO)) return "no";
  if (starts(t, YES) || has(t, YES)) return "yes";
  return null;
}

/** Wake word present at the start (hands-free with a wake word) → the rest of the phrase, else null. */
export function afterWakeWord(text: string, wake: string): string | null {
  const w = norm(wake);
  if (!w) return text;
  const t = norm(text);
  const i = t.indexOf(w);
  return i >= 0 && i <= 6 ? t.slice(i + w.length).trim() : null;
}
