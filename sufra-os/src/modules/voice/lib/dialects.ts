/**
 * Dialect phrasebook: what the voice says, in the restaurant's dialect (spec 1.4). Egyptian is the default.
 * Every phrase is short so browser TTS voices (mostly MSA-trained) still sound natural.
 */
import type { Dialect } from "@/data/voiceTypes";

export interface DialectInfo {
  id: Dialect;
  label: { ar: string; en: string };
  /** BCP-47 tags in order of preference, for TTS voices and SpeechRecognition */
  tags: string[];
  lang: "ar" | "en";
  phrases: {
    hello: string;
    price: (amount: string, currency: string) => string;
    soldOut: string;
    allergens: (list: string) => string;
    category: (name: string, count: number) => string;
    orderIntro: (count: number) => string;
    total: (amount: string, currency: string) => string;
    confirmQ: string;
    added: (qty: string, name: string) => string;
    cancelled: string;
    didntGet: string;
    listening: string;
    late: (num: number, minutes: number) => string;
    rush: (count: number) => string;
    callWaiter: string;
    bill: string;
    bookingAsk: string;
    bookingDone: (party: number, when: string) => string;
    privacy: string;
  };
}

const AR_COUNT = (n: number, one: string, two: string, few: string, many: string) => (n === 1 ? one : n === 2 ? two : n >= 3 && n <= 10 ? `${n} ${few}` : `${n} ${many}`);

export const DIALECTS: Record<Dialect, DialectInfo> = {
  eg: {
    id: "eg",
    label: { ar: "مصري", en: "Egyptian" },
    tags: ["ar-EG", "ar-SA", "ar"],
    lang: "ar",
    phrases: {
      hello: "أهلًا بيك! قولّي تحب تاكل إيه.",
      price: (a, c) => `بـ ${a} ${c}`,
      soldOut: "للأسف خلصان النهارده.",
      allergens: (l) => `ممكن يكون فيه: ${l}.`,
      category: (n, c) => `قسم ${n}، فيه ${AR_COUNT(c, "صنف واحد", "صنفين", "أصناف", "صنف")}.`,
      orderIntro: (c) => `طلبك فيه ${AR_COUNT(c, "صنف واحد", "صنفين", "أصناف", "صنف")}:`,
      total: (a, c) => `المجموع ${a} ${c}.`,
      confirmQ: "أأكد الطلب؟ قول أيوه أو لأ.",
      added: (q, n) => `تمام، ضفت ${q} ${n}.`,
      cancelled: "ماشي، لغيت.",
      didntGet: "معلش مسمعتش كويس، ممكن تعيد؟",
      listening: "بسمعك…",
      late: (num, m) => `طلب رقم ${num} متأخر ${m} دقيقة.`,
      rush: (c) => `زحمة! فيه ${c} طلبات جديدة في آخر عشر دقايق.`,
      callWaiter: "تمام، بنادي الجرسون حالًا.",
      bill: "حاضر، الحساب جاي.",
      bookingAsk: "تحب تحجز لكام فرد وإمتى؟",
      bookingDone: (p, w) => `اتسجل طلب حجز لـ ${p} أفراد ${w}، وهنأكدلك على واتساب.`,
      privacy: "مش بنسجل صوتك، بنحوّله لكلام بس.",
    },
  },
  lev: {
    id: "lev",
    label: { ar: "شامي", en: "Levantine" },
    tags: ["ar-JO", "ar-LB", "ar-SY", "ar-SA", "ar"],
    lang: "ar",
    phrases: {
      hello: "أهلين! قلّي شو بتحب تاكل.",
      price: (a, c) => `سعره ${a} ${c}`,
      soldOut: "للأسف خلصان اليوم.",
      allergens: (l) => `ممكن يكون فيه: ${l}.`,
      category: (n, c) => `قسم ${n}، فيه ${AR_COUNT(c, "صنف واحد", "صنفين", "أصناف", "صنف")}.`,
      orderIntro: (c) => `طلبك فيه ${AR_COUNT(c, "صنف واحد", "صنفين", "أصناف", "صنف")}:`,
      total: (a, c) => `المجموع ${a} ${c}.`,
      confirmQ: "بأكّد الطلب؟ قول إي أو لا.",
      added: (q, n) => `تمام، زدت ${q} ${n}.`,
      cancelled: "ماشي، لغيت.",
      didntGet: "عفوًا ما سمعت منيح، فيك تعيد؟",
      listening: "عم إسمعك…",
      late: (num, m) => `طلب رقم ${num} متأخر ${m} دقيقة.`,
      rush: (c) => `في ضغط! ${c} طلبات جديدة بآخر عشر دقايق.`,
      callWaiter: "تكرم، عم نادي الجرسون.",
      bill: "تكرم، الحساب جاي.",
      bookingAsk: "لكم شخص بدك تحجز وإيمتى؟",
      bookingDone: (p, w) => `انسجل طلب حجز لـ ${p} أشخاص ${w}، ورح نأكدلك عالواتساب.`,
      privacy: "ما منسجل صوتك، بس منحوّله لكلام.",
    },
  },
  gulf: {
    id: "gulf",
    label: { ar: "خليجي", en: "Gulf" },
    tags: ["ar-SA", "ar-AE", "ar-KW", "ar-QA", "ar"],
    lang: "ar",
    phrases: {
      hello: "هلا والله! قل لي وش تبي تاكل.",
      price: (a, c) => `سعره ${a} ${c}`,
      soldOut: "للأسف خلص اليوم.",
      allergens: (l) => `ممكن يحتوي على: ${l}.`,
      category: (n, c) => `قسم ${n}، فيه ${AR_COUNT(c, "صنف واحد", "صنفين", "أصناف", "صنف")}.`,
      orderIntro: (c) => `طلبك فيه ${AR_COUNT(c, "صنف واحد", "صنفين", "أصناف", "صنف")}:`,
      total: (a, c) => `المجموع ${a} ${c}.`,
      confirmQ: "أأكد الطلب؟ قل إي أو لا.",
      added: (q, n) => `أبشر، ضفت ${q} ${n}.`,
      cancelled: "تم، لغيته.",
      didntGet: "المعذرة ما سمعتك زين، تعيد؟",
      listening: "أسمعك…",
      late: (num, m) => `طلب رقم ${num} متأخر ${m} دقيقة.`,
      rush: (c) => `زحمة! ${c} طلبات جديدة في آخر عشر دقايق.`,
      callWaiter: "أبشر، بنادي المباشر الحين.",
      bill: "أبشر، الفاتورة جاية.",
      bookingAsk: "تبي تحجز لكم شخص ومتى؟",
      bookingDone: (p, w) => `انسجل طلب حجز لـ ${p} أشخاص ${w}، وبنأكد لك على الواتساب.`,
      privacy: "ما نسجل صوتك، نحوّله لنص بس.",
    },
  },
  msa: {
    id: "msa",
    label: { ar: "فصحى", en: "Modern Standard Arabic" },
    tags: ["ar-SA", "ar-EG", "ar"],
    lang: "ar",
    phrases: {
      hello: "أهلًا وسهلًا! أخبرني ماذا تحب أن تأكل.",
      price: (a, c) => `سعره ${a} ${c}`,
      soldOut: "للأسف نفد اليوم.",
      allergens: (l) => `قد يحتوي على: ${l}.`,
      category: (n, c) => `قسم ${n}، ويضم ${AR_COUNT(c, "صنفًا واحدًا", "صنفين", "أصناف", "صنفًا")}.`,
      orderIntro: (c) => `طلبك يتضمن ${AR_COUNT(c, "صنفًا واحدًا", "صنفين", "أصناف", "صنفًا")}:`,
      total: (a, c) => `الإجمالي ${a} ${c}.`,
      confirmQ: "هل أؤكد الطلب؟ قل نعم أو لا.",
      added: (q, n) => `حسنًا، أضفت ${q} ${n}.`,
      cancelled: "حسنًا، تم الإلغاء.",
      didntGet: "عذرًا لم أسمع جيدًا، هل تعيد؟",
      listening: "أستمع إليك…",
      late: (num, m) => `الطلب رقم ${num} متأخر ${m} دقيقة.`,
      rush: (c) => `ضغط عمل! ${c} طلبات جديدة في آخر عشر دقائق.`,
      callWaiter: "حسنًا، سأستدعي النادل الآن.",
      bill: "حسنًا، الفاتورة في الطريق.",
      bookingAsk: "لكم شخص تريد الحجز ومتى؟",
      bookingDone: (p, w) => `سُجّل طلب حجز لـ ${p} أشخاص ${w}، وسنؤكده عبر واتساب.`,
      privacy: "لا نسجل صوتك، نحوّله إلى نص فقط.",
    },
  },
  en: {
    id: "en",
    label: { ar: "إنجليزي", en: "English" },
    tags: ["en-US", "en-GB", "en"],
    lang: "en",
    phrases: {
      hello: "Hi! Tell me what you'd like to eat.",
      price: (a, c) => `${a} ${c}`,
      soldOut: "Sorry, it's sold out today.",
      allergens: (l) => `May contain: ${l}.`,
      category: (n, c) => `${n}: ${c} ${c === 1 ? "dish" : "dishes"}.`,
      orderIntro: (c) => `Your order has ${c} ${c === 1 ? "item" : "items"}:`,
      total: (a, c) => `Total ${a} ${c}.`,
      confirmQ: "Shall I confirm the order? Say yes or no.",
      added: (q, n) => `Done, added ${q} ${n}.`,
      cancelled: "Okay, cancelled.",
      didntGet: "Sorry, I didn't catch that. Could you repeat?",
      listening: "Listening…",
      late: (num, m) => `Order ${num} is ${m} minutes late.`,
      rush: (c) => `Rush! ${c} new orders in the last ten minutes.`,
      callWaiter: "Sure, calling the waiter now.",
      bill: "Sure, the bill is on its way.",
      bookingAsk: "For how many people, and when?",
      bookingDone: (p, w) => `Booking request for ${p} people ${w} sent; we'll confirm on WhatsApp.`,
      privacy: "We don't record your voice; it's only turned into text.",
    },
  },
};

export const dialectInfo = (d: Dialect | null | undefined): DialectInfo => DIALECTS[d ?? "eg"] ?? DIALECTS.eg;

/** Currency word per dialect/language */
export function currencyWord(currency: string, d: Dialect): string {
  const en = d === "en";
  if (currency === "SAR") return en ? "riyals" : "ريال";
  if (currency === "AED") return en ? "dirhams" : "درهم";
  if (currency === "JOD") return en ? "dinars" : "دينار";
  return en ? "pounds" : "جنيه";
}
