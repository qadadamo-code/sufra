/**
 * «الجرسون الذكي» — the wire format between the guest page and /api/ai-waiter, and the checks both sides run on it.
 *
 * Trust model: the model never orders anything. It can only *propose* (add to cart, call the waiter, ask for the
 * bill); the guest page shows each proposal as a card with a confirm button and runs the existing action only after a
 * tap. Everything that comes back is validated against the menu the page holds (ids, availability, option rules,
 * quantities), so a hallucinated or injected proposal is dropped, never executed.
 * Pure, relative imports only (bundled into api/_dist/waiter.cjs).
 */
import { dietOf, type Allergen, type DietInfo } from "./dietary";

export type Lang = "ar" | "en";
export type L2 = { ar: string; en: string };

/** The compact menu the page sends (prices in whole currency units, e.g. EGP). */
export interface WaiterMenu {
  restaurant: L2;
  currency: string;
  /** "inclusive" | "exclusive" of service + VAT */
  priceNote: string;
  categories: { id: string; name: L2 }[];
  items: WaiterItem[];
  groups: { id: string; name: L2; min: number; max: number; options: { id: string; name: L2; price: number }[] }[];
}
export interface WaiterItem {
  id: string;
  categoryId: string;
  name: L2;
  description: L2;
  price: number;
  tags: string[];
  available: boolean;
  groupIds: string[];
}

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

export interface WaiterContext {
  /** table QR page (dine-in) or the online ordering page */
  mode: "table" | "online";
  party?: number | null;
  budget?: number | null;
  /** what is already in the cart: item ids and quantities */
  cart?: { itemId: string; qty: number }[];
  /** the restaurant's rules (settings.guest.waiter) — enforced server-side too */
  rules?: WaiterRules;
}

/** What the owner controls (Settings → Guest experience → AI waiter). */
export interface WaiterRules {
  upsell: "off" | "gentle" | "active";
  maxUpsell: number;
  promoted: string[];
  excluded: string[];
  disclaimer: boolean;
  services: boolean;
  tone: "friendly" | "formal" | "playful";
  budgetHelper: boolean;
  houseNote: string;
}
export const DEFAULT_RULES: WaiterRules = { upsell: "gentle", maxUpsell: 1, promoted: [], excluded: [], disclaimer: true, services: true, tone: "friendly", budgetHelper: true, houseNote: "" };

export function parseRules(v: unknown): WaiterRules {
  const r = (v ?? {}) as Record<string, unknown>;
  const ids = (x: unknown) => (Array.isArray(x) ? x.map(id).filter(Boolean).slice(0, 40) : []);
  return {
    upsell: r.upsell === "off" || r.upsell === "active" ? r.upsell : "gentle",
    maxUpsell: Math.round(num(r.maxUpsell, 0, 3) ?? 1),
    promoted: ids(r.promoted),
    excluded: ids(r.excluded),
    disclaimer: r.disclaimer !== false,
    services: r.services !== false,
    tone: r.tone === "formal" || r.tone === "playful" ? r.tone : "friendly",
    budgetHelper: r.budgetHelper !== false,
    houseNote: clean(r.houseNote, 200),
  };
}

export interface WaiterRequest {
  slug: string;
  tableCode?: string | null;
  lang: Lang;
  messages: ChatTurn[];
  menu: WaiterMenu;
  context: WaiterContext;
}

export type ServiceAction = "call_waiter" | "request_bill" | "water" | "napkins";
export const SERVICE_ACTIONS: ServiceAction[] = ["call_waiter", "request_bill", "water", "napkins"];

export type Suggestion =
  | { kind: "add"; itemId: string; qty: number; optionIds: string[]; note: string; reason: string }
  | { kind: "service"; action: ServiceAction; reason: string };

export interface WaiterReply {
  ok: true;
  reply: string;
  suggestions: Suggestion[];
  /** items the answer talks about (shown as small cards) */
  itemIds: string[];
  source: "ai" | "local";
  model?: string;
}
export interface WaiterError {
  ok: false;
  error: "no_key" | "method" | "bad_body" | "too_big" | "rate_limited" | "ai_busy" | "ai_error" | "refusal";
  message: L2;
}

/* ───────── limits ───────── */
export const LIMITS = {
  bodyBytes: 160_000,
  turns: 12,
  turnChars: 600,
  items: 400,
  groups: 80,
  options: 30,
  textChars: 240,
  replyChars: 1400,
  suggestions: 6,
  qty: 10,
  noteChars: 120,
} as const;

/** strips control / bidi-override characters and caps length — every string from the menu or the guest goes through this */
export function clean(s: unknown, max: number = LIMITS.textChars): string {
  if (typeof s !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}
const l2 = (v: unknown, max?: number): L2 => {
  const o = (v ?? {}) as Partial<L2>;
  return { ar: clean(o.ar, max), en: clean(o.en, max) };
};
const id = (v: unknown) => (typeof v === "string" && /^[\w:.-]{1,80}$/.test(v) ? v : "");
const num = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);

/** Parses an untrusted request body into a well-formed WaiterRequest (throws "bad_body"). */
export function parseRequest(raw: unknown): WaiterRequest {
  const b = (raw ?? {}) as Record<string, unknown>;
  const slug = typeof b.slug === "string" && /^[a-z0-9-]{1,60}$/i.test(b.slug) ? b.slug : "";
  if (!slug) throw new Error("bad_body");
  const lang: Lang = b.lang === "en" ? "en" : "ar";
  const msgs = Array.isArray(b.messages) ? b.messages : [];
  const messages: ChatTurn[] = msgs
    .slice(-LIMITS.turns)
    .map((m) => ({ role: (m as ChatTurn)?.role === "assistant" ? ("assistant" as const) : ("user" as const), text: clean((m as ChatTurn)?.text, LIMITS.turnChars) }))
    .filter((m) => m.text);
  if (!messages.length || messages[messages.length - 1].role !== "user") throw new Error("bad_body");
  const m = (b.menu ?? {}) as Record<string, unknown>;
  const items = (Array.isArray(m.items) ? m.items : []).slice(0, LIMITS.items).map((x): WaiterItem => {
    const i = (x ?? {}) as Record<string, unknown>;
    return {
      id: id(i.id),
      categoryId: id(i.categoryId),
      name: l2(i.name, 80),
      description: l2(i.description),
      price: num(i.price, 0, 1_000_000) ?? 0,
      tags: (Array.isArray(i.tags) ? i.tags : []).slice(0, 12).map((t) => clean(t, 30)).filter(Boolean),
      available: i.available !== false,
      groupIds: (Array.isArray(i.groupIds) ? i.groupIds : []).slice(0, 12).map(id).filter(Boolean),
    };
  }).filter((i) => i.id && (i.name.ar || i.name.en));
  if (!items.length) throw new Error("bad_body");
  const menu: WaiterMenu = {
    restaurant: l2(m.restaurant, 80),
    currency: clean(m.currency, 8) || "EGP",
    priceNote: clean(m.priceNote, 160),
    categories: (Array.isArray(m.categories) ? m.categories : []).slice(0, 60).map((c) => ({ id: id((c as { id?: unknown })?.id), name: l2((c as { name?: unknown })?.name, 60) })).filter((c) => c.id),
    items,
    groups: (Array.isArray(m.groups) ? m.groups : []).slice(0, LIMITS.groups).map((g0) => {
      const g = (g0 ?? {}) as Record<string, unknown>;
      return {
        id: id(g.id),
        name: l2(g.name, 60),
        min: num(g.min, 0, 20) ?? 0,
        max: num(g.max, 1, 20) ?? 1,
        options: (Array.isArray(g.options) ? g.options : []).slice(0, LIMITS.options).map((o0) => {
          const o = (o0 ?? {}) as Record<string, unknown>;
          return { id: id(o.id), name: l2(o.name, 60), price: num(o.price, 0, 1_000_000) ?? 0 };
        }).filter((o) => o.id),
      };
    }).filter((g) => g.id),
  };
  const c = (b.context ?? {}) as Record<string, unknown>;
  const context: WaiterContext = {
    mode: c.mode === "online" ? "online" : "table",
    party: num(c.party, 1, 40),
    budget: num(c.budget, 0, 1_000_000),
    rules: parseRules(c.rules),
    cart: (Array.isArray(c.cart) ? c.cart : []).slice(0, 50).map((l) => ({ itemId: id((l as { itemId?: unknown })?.itemId), qty: num((l as { qty?: unknown })?.qty, 1, 50) ?? 1 })).filter((l) => l.itemId),
  };
  const tableCode = typeof b.tableCode === "string" && /^[A-Z0-9-]{1,16}$/i.test(b.tableCode) ? b.tableCode.toUpperCase() : null;
  return { slug, tableCode, lang, messages, menu, context };
}

/* ───────── menu helpers shared by the tools and the local fallback ───────── */

export const itemById = (menu: WaiterMenu, itemId: string) => menu.items.find((i) => i.id === itemId);
export const catName = (menu: WaiterMenu, catId: string) => menu.categories.find((c) => c.id === catId)?.name ?? { ar: "", en: "" };
export const groupsOf = (menu: WaiterMenu, item: WaiterItem) => item.groupIds.map((g) => menu.groups.find((x) => x.id === g)).filter((g): g is WaiterMenu["groups"][number] => !!g && g.options.length > 0);

const dietCache = new WeakMap<WaiterItem, DietInfo>();
export function dietFor(menu: WaiterMenu, item: WaiterItem): DietInfo {
  let d = dietCache.get(item);
  if (!d) {
    const opts = groupsOf(menu, item).flatMap((g) => g.options.flatMap((o) => [o.name.ar, o.name.en]));
    d = dietOf(item, `${catName(menu, item.categoryId).ar} ${catName(menu, item.categoryId).en}`, opts);
    dietCache.set(item, d);
  }
  return d;
}

/** default options for an item: the first option of each required group */
export function defaultOptions(menu: WaiterMenu, item: WaiterItem): string[] {
  return groupsOf(menu, item).flatMap((g) => (g.min > 0 ? g.options.slice(0, g.min).map((o) => o.id) : []));
}

/**
 * Keeps only proposals that are executable on this menu: an available item, 1–10 portions, options that belong to the
 * item's groups and respect min/max (missing required options are filled with the defaults), a short clean note;
 * service actions from the fixed list, and only on the table page. Duplicates are merged.
 */
export function validateSuggestions(raw: unknown, menu: WaiterMenu, mode: WaiterContext["mode"], rules: WaiterRules = DEFAULT_RULES): Suggestion[] {
  const out: Suggestion[] = [];
  for (const s0 of Array.isArray(raw) ? raw.slice(0, 20) : []) {
    const s = (s0 ?? {}) as Record<string, unknown>;
    if (s.kind === "service") {
      const action = s.action as ServiceAction;
      if (mode !== "table" || !rules.services || !SERVICE_ACTIONS.includes(action) || out.some((x) => x.kind === "service" && x.action === action)) continue;
      out.push({ kind: "service", action, reason: clean(s.reason, 160) });
      continue;
    }
    if (s.kind !== "add") continue;
    const item = itemById(menu, String(s.itemId ?? ""));
    // excluded dishes can still be added when the guest named them — the model only proposes what was asked
    if (!item || !item.available) continue;
    const qty = Math.round(num(s.qty, 1, LIMITS.qty) ?? 1);
    const groups = groupsOf(menu, item);
    const wanted = (Array.isArray(s.optionIds) ? s.optionIds : []).map(String);
    let optionIds: string[] = [];
    for (const g of groups) {
      const picked = [...new Set(wanted.filter((w) => g.options.some((o) => o.id === w)))].slice(0, g.max);
      optionIds.push(...(picked.length >= g.min ? picked : g.options.slice(0, g.min).map((o) => o.id)));
    }
    optionIds = [...new Set(optionIds)];
    const note = clean(s.note, LIMITS.noteChars);
    const dup = out.find((x) => x.kind === "add" && x.itemId === item.id && x.optionIds.join() === optionIds.join() && x.note === note);
    if (dup && dup.kind === "add") dup.qty = Math.min(LIMITS.qty, dup.qty + qty);
    else out.push({ kind: "add", itemId: item.id, qty, optionIds, note, reason: clean(s.reason, 160) });
  }
  return out.slice(0, LIMITS.suggestions);
}

export const ALLERGEN_IDS = ["gluten", "dairy", "egg", "nuts", "sesame", "fish", "shellfish", "soy"] as const satisfies readonly Allergen[];

export const ERR_MSG: Record<WaiterError["error"], L2> = {
  no_key: { ar: "الجرسون الذكي مش متفعّل على السيرفر لسه (ANTHROPIC_API_KEY ناقص) — بنرد عليك من المنيو مباشرةً.", en: "The smart waiter isn't enabled on the server yet (ANTHROPIC_API_KEY is missing) — answering straight from the menu." },
  method: { ar: "الطلب لازم يكون POST.", en: "Use POST." },
  bad_body: { ar: "الرسالة مش مفهومة.", en: "The message could not be read." },
  too_big: { ar: "الرسالة طويلة قوي.", en: "The message is too long." },
  rate_limited: { ar: "رسايل كتير ورا بعض — استنى ثواني وجرّب تاني.", en: "Too many messages — wait a few seconds." },
  ai_busy: { ar: "الجرسون الذكي مشغول دلوقتي، بنرد من المنيو.", en: "The smart waiter is busy, answering from the menu." },
  ai_error: { ar: "حصلت مشكلة، بنرد من المنيو.", en: "Something went wrong, answering from the menu." },
  refusal: { ar: "مقدرش أساعد في ده — اسألني عن المنيو أو الخدمة.", en: "I can't help with that — ask me about the menu or service." },
};
