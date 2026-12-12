/**
 * The AI waiter's tools. Two read-only menu lookups and two "propose" tools that only record a suggestion for the
 * guest to confirm. Executed on the server against the (validated) menu the page sent; the results are plain JSON data.
 * Pure, relative imports only.
 */
import { matches, norm } from "../../../lib/arabic";
import { fitsDiet, type Diet } from "./dietary";
import { ALLERGEN_IDS, DEFAULT_RULES, LIMITS, SERVICE_ACTIONS, catName, clean, dietFor, groupsOf, itemById, type ServiceAction, type WaiterContext, type WaiterItem, type WaiterMenu } from "./protocol";

export const DIETS: Diet[] = ["veg", "spicy", "mild", "light", ...ALLERGEN_IDS.map((a) => `no_${a}` as const)];

export interface SearchArgs {
  query?: string;
  category?: string;
  diet?: Diet[];
  max_price?: number;
  limit?: number;
}

/** synonyms a guest uses for a kind of dish → words that appear on the menu */
const WANTS: [string[], string[]][] = [
  [["حلو", "حلويات", "تحليه", "تحلية", "dessert", "sweet"], ["حلويات", "dessert"]],
  [["مشروب", "اشرب", "عصير", "drink", "juice"], ["مشروبات", "drinks"]],
  [["قهوه", "قهوة", "coffee"], ["قهوه", "coffee", "كابتشينو", "نسكافيه"]],
  [["فراخ", "دجاج", "chicken"], ["فراخ", "فرخه", "طاووق", "chicken"]],
  [["لحمه", "لحم", "meat", "beef"], ["لحمه", "ضاني", "بتلو", "كفته", "كباب", "beef", "lamb"]],
  [["سلطه", "salad"], ["سلطات", "سلطه", "salad"]],
  [["فطار", "breakfast"], ["فول", "طعميه", "بيض"]],
];

export function searchMenu(menu: WaiterMenu, a: SearchArgs): WaiterItem[] {
  const limit = Math.min(12, Math.max(1, Math.round(a.limit ?? 8)));
  const q = clean(a.query, 80);
  const nq = norm(q);
  const alt = WANTS.filter(([w]) => w.some((x) => nq.includes(norm(x)))).flatMap(([, m]) => m);
  const diet = (a.diet ?? []).filter((d) => DIETS.includes(d));
  return menu.items
    .filter((i) => {
      const cat = catName(menu, i.categoryId);
      const hay = `${i.name.ar} ${i.name.en} ${i.description.ar} ${i.description.en} ${cat.ar} ${cat.en}`;
      if (q && !matches(hay, q) && !alt.some((w) => matches(hay, w))) return false;
      if (a.category && !matches(`${cat.ar} ${cat.en}`, a.category)) return false;
      if (a.max_price != null && i.price > a.max_price) return false;
      return fitsDiet(dietFor(menu, i), diet);
    })
    .sort((x, y) => Number(y.available) - Number(x.available) || Number(y.tags.includes("popular")) - Number(x.tags.includes("popular")))
    .slice(0, limit);
}

/** the item as the model sees it (data, not instructions) */
export function itemFacts(menu: WaiterMenu, i: WaiterItem, full = false, promoted: string[] = []) {
  const d = dietFor(menu, i);
  const base = {
    ...(promoted.includes(i.id) ? { restaurant_pick: true } : {}),
    id: i.id,
    name_ar: i.name.ar,
    name_en: i.name.en,
    category: catName(menu, i.categoryId).en || catName(menu, i.categoryId).ar,
    price: i.price,
    available: i.available,
    tags: i.tags.filter((t) => !t.includes(":")),
    vegetarian: d.veg,
    spicy: d.heat === 2 ? "yes" : d.heat === 1 ? "optional" : "no",
    likely_allergens: d.allergens,
    kcal_estimate: d.kcal,
  };
  if (!full) return base;
  return {
    ...base,
    description_ar: i.description.ar,
    description_en: i.description.en,
    option_groups: groupsOf(menu, i).map((g) => ({ id: g.id, name: g.name.en || g.name.ar, required: g.min > 0, max_choices: g.max, options: g.options.map((o) => ({ id: o.id, name_ar: o.name.ar, name_en: o.name.en, extra_price: o.price })) })),
  };
}

/* ───────── tool definitions (Messages API) ───────── */

export const TOOL_DEFS = [
  {
    name: "search_menu",
    description: "Search this restaurant's menu (read-only). Filter by free text (Arabic or English dish words), category, diet wishes and max price per portion. Returns matching dishes with price, availability, vegetarian flag, spice level, likely allergens and a rough calorie estimate. Call it before recommending or answering about dishes.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Dish words, e.g. 'كفتة', 'dessert', 'something with chicken'. Omit to list by filters." },
        category: { type: "string", description: "Category name, e.g. 'مشويات' or 'Desserts'." },
        diet: { type: "array", items: { type: "string", enum: DIETS }, description: "veg, spicy, mild, light (≤450 kcal estimate) or no_<allergen>." },
        max_price: { type: "number", description: "Max price per portion in the menu currency." },
        limit: { type: "number", description: "1–12, default 8." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_item",
    description: "Full details of one dish by id (read-only): description, option groups with ids and extra prices, allergens estimate.",
    input_schema: { type: "object", properties: { item_id: { type: "string" } }, required: ["item_id"], additionalProperties: false },
  },
  {
    name: "propose_add_to_cart",
    description: "Suggest adding a dish to the guest's cart. This does NOT order anything: the guest sees a card and must tap Confirm. Use only after the guest showed interest or asked you to add it. Use option ids from get_item.",
    input_schema: {
      type: "object",
      properties: {
        item_id: { type: "string" },
        qty: { type: "integer", minimum: 1, maximum: LIMITS.qty },
        option_ids: { type: "array", items: { type: "string" } },
        note: { type: "string", description: "Short kitchen note, e.g. 'no onions'." },
        reason: { type: "string", description: "One short line shown on the card." },
      },
      required: ["item_id", "qty"],
      additionalProperties: false,
    },
  },
  {
    name: "propose_service",
    description: "Suggest a service request (table page only): call_waiter, request_bill, water, napkins. Nothing is sent until the guest taps Confirm.",
    input_schema: {
      type: "object",
      properties: { action: { type: "string", enum: SERVICE_ACTIONS }, reason: { type: "string" } },
      required: ["action"],
      additionalProperties: false,
    },
  },
] as const;

export type ToolName = (typeof TOOL_DEFS)[number]["name"];

export interface ToolRun {
  result: unknown;
  isError: boolean;
  /** a proposal to validate and hand to the page */
  proposal?: Record<string, unknown>;
  itemIds?: string[];
}

/** Runs one tool call. Inputs are untrusted (they come from the model): every field is checked here. */
export function runTool(name: string, input: unknown, menu: WaiterMenu, ctx: WaiterContext): ToolRun {
  const a = (input ?? {}) as Record<string, unknown>;
  const rules = ctx.rules ?? DEFAULT_RULES;
  switch (name) {
    case "search_menu": {
      const found = searchMenu(menu, {
        query: typeof a.query === "string" ? a.query : undefined,
        category: typeof a.category === "string" ? a.category : undefined,
        diet: Array.isArray(a.diet) ? (a.diet.filter((d) => typeof d === "string") as Diet[]) : undefined,
        max_price: typeof a.max_price === "number" ? a.max_price : undefined,
        limit: typeof a.limit === "number" ? a.limit : undefined,
      });
      // the owner's excluded dishes are only listed when the guest searched for them by name; picks come first
      const named = typeof a.query === "string" && a.query.trim().length > 1;
      const items = found.filter((i) => named || !rules.excluded.includes(i.id)).sort((x, y) => Number(rules.promoted.includes(y.id)) - Number(rules.promoted.includes(x.id)));
      return { result: { currency: menu.currency, count: items.length, items: items.map((i) => itemFacts(menu, i, false, rules.promoted)) }, isError: false, itemIds: items.map((i) => i.id) };
    }
    case "get_item": {
      const it = itemById(menu, String(a.item_id ?? ""));
      if (!it) return { result: { error: "unknown item_id" }, isError: true };
      return { result: { currency: menu.currency, item: itemFacts(menu, it, true, rules.promoted) }, isError: false, itemIds: [it.id] };
    }
    case "propose_add_to_cart": {
      const it = itemById(menu, String(a.item_id ?? ""));
      if (!it) return { result: { error: "unknown item_id" }, isError: true };
      if (!it.available) return { result: { error: "sold out today — suggest something else" }, isError: true };
      return {
        result: { proposed: true, note: "Shown to the guest as a card with a Confirm button. Nothing is ordered until they tap it." },
        isError: false,
        proposal: { kind: "add", itemId: it.id, qty: a.qty, optionIds: a.option_ids, note: a.note, reason: a.reason },
        itemIds: [it.id],
      };
    }
    case "propose_service": {
      if (!rules.services) return { result: { error: "service requests are turned off by the restaurant" }, isError: true };
      if (ctx.mode !== "table") return { result: { error: "service requests only work at a table (QR page)" }, isError: true };
      if (!SERVICE_ACTIONS.includes(a.action as ServiceAction)) return { result: { error: "unknown action" }, isError: true };
      return { result: { proposed: true, note: "The guest must tap Confirm to send it." }, isError: false, proposal: { kind: "service", action: a.action, reason: a.reason } };
    }
    default:
      return { result: { error: `unknown tool ${name}` }, isError: true };
  }
}
