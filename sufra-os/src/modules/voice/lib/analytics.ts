/**
 * Conversation analytics (spec headline 5): response times, chat → order conversion, top questions, sentiment,
 * branch / staff comparison, volume by hour, SLA compliance, voice sessions. Pure and deterministic.
 */
import { norm } from "@/lib/arabic";
import type { Message, Order } from "@/data/types";
import type { VoiceSession } from "@/data/voiceTypes";
import type { Conv } from "./waInbox";

/* ───────── sentiment ───────── */

const POS = ["حلو", "حلوه", "جميل", "جميله", "تحفه", "تحفة", "روعه", "روعة", "ممتاز", "ممتازه", "عظيم", "جامد", "فظيع", "شكرا", "متشكر", "متشكرين", "تسلم", "تسلموا", "تسلم ايدك", "يسلمو", "الله ينور", "حبيت", "عجبني", "عجبنا", "لذيذ", "طعم", "سخن", "بسرعه", "رائع", "مبدع", "مية مية", "١٠٠ ١٠٠", "زي الفل", "great", "good", "love", "loved", "amazing", "excellent", "delicious", "thanks", "thank", "perfect", "awesome", "nice", "tasty", "fast"];
const NEG = ["وحش", "وحشه", "سيء", "سئ", "زفت", "مقرف", "بارد", "ساقع", "متأخر", "متاخر", "اتاخر", "اتأخر", "اتأخرتوا", "ناقص", "غلط", "محروق", "نيء", "مالح", "زعلان", "زهقت", "مش كويس", "مش حلو", "اسوأ", "اوحش", "شكوى", "مستاء", "حرام", "نصب", "بطيء", "ريحه", "شعره", "bad", "terrible", "awful", "cold", "late", "worst", "disgusting", "wrong", "missing", "slow", "refund", "angry", "never again", "horrible"];
const POS_EMOJI = /[😍🥰😋👍👌❤️💯🙏😊😀🤩✨🔥]/u;
const NEG_EMOJI = /[😡😠🤬👎😞😢😭🤢🤮💔]/u;
const NEGATORS = ["مش", "مو", "ما", "مافي", "not", "no", "never", "isnt", "wasnt", "don't", "didnt"].map(norm);

export type Sentiment = "positive" | "neutral" | "negative";

/** −1 … 1 for one message (lexicon + negation + emojis + "!!!" intensity) */
export function sentimentScore(text: string): number {
  const raw = text ?? "";
  const toks = norm(raw).split(" ").filter(Boolean);
  let s = 0;
  const hit = (list: string[], i: number) => list.some((w) => {
    const ws = norm(w).split(" ");
    return ws.every((x, k) => toks[i + k] === x || (k === ws.length - 1 && x.length >= 4 && toks[i + k]?.startsWith(x)));
  });
  for (let i = 0; i < toks.length; i++) {
    const negated = i > 0 && NEGATORS.includes(toks[i - 1]);
    if (hit(NEG, i)) s += negated ? 0.5 : -1;
    else if (hit(POS, i)) s += negated ? -1 : 1;
  }
  if (POS_EMOJI.test(raw)) s += 1;
  if (NEG_EMOJI.test(raw)) s -= 1.5;
  if (/!{2,}/.test(raw) && s < 0) s -= 0.5;
  return Math.max(-1, Math.min(1, s / 2));
}

export const sentimentOf = (text: string): Sentiment => {
  const s = sentimentScore(text);
  return s <= -0.2 ? "negative" : s >= 0.2 ? "positive" : "neutral";
};

/** Conversation mood: the last three customer messages, the latest counting most. */
export function conversationSentiment(inbound: string[]): Sentiment {
  const last = inbound.slice(-3);
  if (!last.length) return "neutral";
  const w = [0.2, 0.3, 0.5].slice(-last.length);
  const sum = w.reduce((a, b) => a + b, 0);
  const s = last.reduce((a, t, i) => a + sentimentScore(t) * w[i], 0) / sum;
  return s <= -0.15 ? "negative" : s >= 0.2 ? "positive" : "neutral";
}

/* ───────── questions ───────── */

export type QuestionKind = "price" | "menu" | "hours" | "location" | "delivery_time" | "booking" | "complaint" | "allergy" | "payment" | "offers" | "order" | "other";

const Q_RULES: [QuestionKind, string[]][] = [
  ["complaint", ["شكوى", "وحش", "بارد", "اتاخر", "اتأخر", "ناقص", "غلط", "complaint", "cold", "wrong", "missing"]],
  ["delivery_time", ["فين الطلب", "فين الاوردر", "هيوصل امتى", "هيوصل إمتى", "لسه موصلش", "الطيار", "where is my order", "how long", "eta"]],
  ["booking", ["احجز", "حجز", "ترابيزه", "book", "reserve", "table for"]],
  ["allergy", ["حساسيه", "جلوتين", "مكسرات", "نباتي", "allergy", "gluten", "vegan", "nuts"]],
  ["price", ["بكام", "بكم", "سعر", "الاسعار", "كام", "how much", "price"]],
  ["hours", ["مفتوحين", "بتفتحوا", "بتقفلوا", "مواعيد", "شغالين", "open", "close", "hours"]],
  ["location", ["العنوان", "عنوانكم", "فين المطعم", "لوكيشن", "location", "address", "where are you"]],
  ["payment", ["فيزا", "انستاباي", "فودافون كاش", "كاش", "pay", "card", "instapay"]],
  ["offers", ["عرض", "عروض", "خصم", "كوبون", "offer", "discount", "promo", "deal"]],
  ["menu", ["منيو", "المنيو", "عندكم ايه", "فيه ايه", "menu", "what do you have"]],
  ["order", ["عايز", "عاوز", "اطلب", "ابعتلي", "هات", "order", "i want"]],
];

export function classifyQuestion(text: string): QuestionKind {
  const t = ` ${norm(text)} `;
  for (const [k, ws] of Q_RULES) if (ws.some((w) => t.includes(` ${norm(w)}`) || (norm(w).length >= 5 && t.includes(norm(w))))) return k;
  return "other";
}

export const QUESTION_LABEL: Record<QuestionKind, { ar: string; en: string }> = {
  price: { ar: "أسعار", en: "Prices" },
  menu: { ar: "المنيو", en: "Menu" },
  hours: { ar: "المواعيد", en: "Opening hours" },
  location: { ar: "العنوان", en: "Location" },
  delivery_time: { ar: "الطلب فين", en: "Where's my order" },
  booking: { ar: "حجز", en: "Booking" },
  complaint: { ar: "شكوى", en: "Complaint" },
  allergy: { ar: "حساسية / نباتي", en: "Allergy / diet" },
  payment: { ar: "طرق الدفع", en: "Payment" },
  offers: { ar: "عروض", en: "Offers" },
  order: { ar: "طلب أكل", en: "Food order" },
  other: { ar: "أخرى", en: "Other" },
};

/* ───────── response times ───────── */

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pct = (xs: number[], p: number) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

export interface ResponseTimes {
  /** seconds from first customer message to the first human answer, per conversation */
  first: number[];
  /** every customer message → next answer (same session, ≤ 24 h) */
  all: number[];
  medianFirst: number | null;
  p90First: number | null;
  avgReply: number | null;
  withinTarget: number;
}

const isHuman = (m: Message) => m.direction === "out" && !!m.sentBy;
const isOut = (m: Message, excludeAutomated: boolean) => m.direction === "out" && (!excludeAutomated || !!m.sentBy);

export function responseTimes(messages: Message[], targetSec: number, excludeAutomated = true): ResponseTimes {
  const byConv = new Map<string, Message[]>();
  for (const m of messages) {
    if (m.kind === "system") continue;
    if (!byConv.has(m.conversationId)) byConv.set(m.conversationId, []);
    byConv.get(m.conversationId)!.push(m);
  }
  const first: number[] = [];
  const all: number[] = [];
  for (const ms of byConv.values()) {
    ms.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const fi = ms.findIndex((m) => m.direction === "in");
    if (fi >= 0) {
      const ans = ms.slice(fi + 1).find((m) => (excludeAutomated ? isHuman(m) : m.direction === "out"));
      if (ans) first.push((Date.parse(ans.createdAt) - Date.parse(ms[fi].createdAt)) / 1000);
    }
    let waiting: Message | null = null;
    for (const m of ms) {
      if (m.direction === "in") waiting ??= m;
      else if (waiting && isOut(m, excludeAutomated)) {
        const d = (Date.parse(m.createdAt) - Date.parse(waiting.createdAt)) / 1000;
        if (d <= 86_400) all.push(d);
        waiting = null;
      }
    }
  }
  return {
    first,
    all,
    medianFirst: median(first),
    p90First: pct(first, 90),
    avgReply: all.length ? all.reduce((a, b) => a + b, 0) / all.length : null,
    withinTarget: first.length ? first.filter((x) => x <= targetSec).length / first.length : 0,
  };
}

/* ───────── conversion ───────── */

export interface Conversion {
  conversations: number;
  converted: number;
  rate: number;
  /** order totals are not on Order; caller passes a lookup (major units) */
  revenue: number;
  convertedIds: string[];
}

/** A conversation converts when a message links an order, or the customer orders within the window after writing. */
export function conversion(convs: Conv[], messages: Message[], orders: Pick<Order, "id" | "customerId" | "openedAt" | "externalRef" | "status">[], windowHours: number, orderTotal: (orderId: string) => number = () => 0): Conversion {
  const used = new Set<string>();
  const convertedIds: string[] = [];
  let revenue = 0;
  for (const c of convs) {
    const ms = messages.filter((m) => m.conversationId === c.id);
    const linked = ms.find((m) => m.orderId && !used.has(m.orderId))?.orderId ?? null;
    let orderId = linked;
    if (!orderId) {
      const firstIn = ms.filter((m) => m.direction === "in").map((m) => Date.parse(m.createdAt)).sort((a, b) => a - b)[0];
      if (firstIn !== undefined) {
        const o = orders.find((o) => o.status !== "void" && !used.has(o.id) && ((c.customerId && o.customerId === c.customerId) || (o.externalRef ?? "").startsWith(`WA-${c.id.replace(/-/g, "").slice(-6).toUpperCase()}`)) && Date.parse(o.openedAt) >= firstIn && Date.parse(o.openedAt) - firstIn <= windowHours * 3_600_000);
        orderId = o?.id ?? null;
      }
    }
    if (orderId) {
      used.add(orderId);
      convertedIds.push(c.id);
      revenue += orderTotal(orderId);
    }
  }
  return { conversations: convs.length, converted: convertedIds.length, rate: convs.length ? convertedIds.length / convs.length : 0, revenue, convertedIds };
}

/* ───────── breakdowns ───────── */

export function topQuestions(messages: Message[], n = 10): { kind: QuestionKind; count: number; sample: string }[] {
  const m = new Map<QuestionKind, { count: number; sample: string }>();
  for (const x of messages) {
    if (x.direction !== "in" || !x.body.trim()) continue;
    const k = classifyQuestion(x.body);
    const cur = m.get(k) ?? { count: 0, sample: x.body };
    cur.count++;
    m.set(k, cur);
  }
  return [...m.entries()].map(([kind, v]) => ({ kind, ...v })).sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind)).slice(0, n);
}

/** inbound per hour of day (0–23, local time) */
export function volumeByHour(messages: Message[]): number[] {
  const h = Array.from({ length: 24 }, () => 0);
  for (const m of messages) if (m.direction === "in") h[new Date(m.createdAt).getHours()]++;
  return h;
}

export interface GroupRow {
  key: string;
  conversations: number;
  medianFirst: number | null;
  negative: number;
}

export function byGroup(convs: Conv[], messages: Message[], keyOf: (c: Conv) => string, targetSec: number): GroupRow[] {
  const groups = new Map<string, Conv[]>();
  for (const c of convs) {
    const k = keyOf(c);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(c);
  }
  return [...groups.entries()].map(([key, cs]) => {
    const ids = new Set(cs.map((c) => c.id));
    const ms = messages.filter((m) => ids.has(m.conversationId));
    const neg = cs.filter((c) => conversationSentiment(ms.filter((m) => m.conversationId === c.id && m.direction === "in").map((m) => m.body)) === "negative").length;
    return { key, conversations: cs.length, medianFirst: responseTimes(ms, targetSec).medianFirst, negative: neg };
  }).sort((a, b) => b.conversations - a.conversations);
}

export function voiceSummary(sessions: VoiceSession[]) {
  const intents: Record<string, number> = {};
  let turns = 0;
  let orders = 0;
  let seconds = 0;
  for (const s of sessions) {
    turns += s.turns;
    orders += s.ordersPlaced;
    seconds += s.durationSec;
    for (const [k, v] of Object.entries(s.intents)) intents[k] = (intents[k] ?? 0) + v;
  }
  const bySurface = sessions.reduce<Record<string, number>>((a, s) => ((a[s.surface] = (a[s.surface] ?? 0) + 1), a), {});
  return { sessions: sessions.length, turns, orders, minutes: Math.round(seconds / 60), intents, bySurface, audioStored: sessions.filter((s) => s.audioStored).length };
}

/** Rows → CSV with a BOM so Excel opens Arabic correctly. */
export function toCsv(head: string[], rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    const s = v === null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\n");
}

/** Messages in a period (today / 7d / 30d, local midnight boundaries). */
export function since(period: "today" | "7d" | "30d", now: Date): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  if (period === "7d") d.setDate(d.getDate() - 6);
  if (period === "30d") d.setDate(d.getDate() - 29);
  return d.getTime();
}
