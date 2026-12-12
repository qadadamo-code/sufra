/**
 * The local waiter: rule-based answers straight from the menu data, used when /api/ai-waiter is not configured
 * (501), busy, offline, or in the local demo. Same reply shape as the AI, same rule: it only *proposes*.
 * Egyptian Arabic first, English when the guest writes English. Pure, relative imports only.
 */
import { norm } from "../../../lib/arabic";
import { ALLERGENS, fitsDiet, type Allergen, type Diet } from "./dietary";
import { DEFAULT_RULES, catName, dietFor, defaultOptions, validateSuggestions, type ChatTurn, type Lang, type Suggestion, type WaiterContext, type WaiterItem, type WaiterMenu, type WaiterReply } from "./protocol";
import { searchMenu } from "./tools";

export const detectLang = (s: string, fallback: Lang = "ar"): Lang => (/[؀-ۿ]/.test(s) ? "ar" : /[a-z]/i.test(s) ? "en" : fallback);

const ALLERGEN_WORDS: [Allergen, string[]][] = [
  ["gluten", ["جلوتين", "جلوتن", "قمح", "gluten", "wheat", "celiac", "سيلياك"]],
  ["dairy", ["لاكتوز", "البان", "ألبان", "لبن", "dairy", "lactose", "milk"]],
  ["nuts", ["مكسرات", "سوداني", "nuts", "nut", "peanut"]],
  ["sesame", ["سمسم", "طحينه", "sesame", "tahini"]],
  ["egg", ["بيض", "egg", "eggs"]],
  ["fish", ["سمك", "fish"]],
  ["shellfish", ["جمبري", "قشريات", "shellfish", "shrimp"]],
  ["soy", ["صويا", "soy"]],
];

const NUM_WORDS: Record<string, number> = { واحد: 1, واحده: 1, اتنين: 2, اثنين: 2, تلاته: 3, ثلاثه: 3, تلات: 3, اربعه: 4, اربع: 4, خمسه: 5, خمس: 5, سته: 6, ست: 6, سبعه: 7, تمانيه: 8, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };

const any = (t: string, words: string[]) => words.some((w) => {
  const n = norm(w);
  return ` ${t} `.includes(` ${n} `) || (n.length >= 4 && t.includes(n));
});

/** items named in the text, longest name first (so "شاي بلبن" wins over "شاي") */
export function mentionedItems(menu: WaiterMenu, text: string): WaiterItem[] {
  const t = ` ${norm(text)} `;
  const strip = (w: string) => w.replace(/^(?:ال|وال|بال)(?=..)/, "");
  const tWords = t.trim().split(" ").map(strip);
  const hits: { i: WaiterItem; score: number }[] = [];
  for (const i of menu.items) {
    let best = 0;
    for (const name of [i.name.ar, i.name.en]) {
      const n = norm(name);
      if (!n) continue;
      if (t.includes(` ${n} `) || t.includes(n)) best = Math.max(best, n.length + 10);
      else {
        // every significant word of the dish name appears (ignoring the article)
        const ws = n.split(" ").map(strip).filter((w) => w.length > 2);
        if (ws.length && ws.every((w) => tWords.some((x) => x === w || (w.length > 3 && x.startsWith(w))))) best = Math.max(best, ws.join("").length);
        else {
          // one distinctive word is enough ("kofta" → "Grilled kofta") when no other dish shares it
          const w = ws.find((x) => x.length > 3 && tWords.includes(x) && menu.items.filter((o) => norm(`${o.name.ar} ${o.name.en}`).includes(x)).length === 1);
          if (w) best = Math.max(best, w.length / 2);
        }
      }
    }
    if (best) hits.push({ i, score: best });
  }
  hits.sort((a, b) => b.score - a.score);
  // drop items whose name is contained in a longer hit ("شاي" inside "شاي بلبن")
  return hits.filter((h, k) => !hits.slice(0, k).some((o) => o.score > h.score && norm(o.i.name.ar).includes(norm(h.i.name.ar)) && o.score >= 10)).map((h) => h.i);
}

function qtyIn(text: string): number {
  const t = norm(text);
  const d = /(?:^|\s)(\d{1,2})(?:\s|$)/.exec(t);
  if (d) return Math.min(10, Math.max(1, Number(d[1])));
  for (const w of t.split(" ")) if (NUM_WORDS[w]) return NUM_WORDS[w];
  return 1;
}

/** "احنا 4" / "for 3 people" → 4 ; "ميزانية 800" / "under 500" / "ب 300 جنيه" → 800 */
export function partyIn(text: string): number | null {
  const t = norm(text);
  const m = /(?:احنا|نحن|عددنا|we are|we're|party of|for)\s*(\d{1,2}|[a-zء-ي]+)/.exec(t) ?? /(\d{1,2}|[a-zء-ي]+)\s*(?:اشخاص|افراد|انفار|نفر|people|persons|guests)/.exec(t);
  if (!m) return null;
  const v = /^\d+$/.test(m[1]) ? Number(m[1]) : NUM_WORDS[m[1]];
  return v && v > 0 && v <= 40 ? v : null;
}
export function budgetIn(text: string): number | null {
  const t = norm(text);
  const m = /(?:ميزانيه|ميزانيتنا|budget|under|less than|اقل من|تحت|حدود|ب)\s*(\d{2,6})/.exec(t) ?? /(\d{2,6})\s*(?:جنيه|ج|egp|pounds|le)/.exec(t);
  return m ? Number(m[1]) : null;
}

const money = (v: number, cur: string, lang: Lang) => (lang === "ar" ? `${v.toLocaleString("en")} ${cur === "EGP" ? "ج.م" : cur}` : `${cur} ${v.toLocaleString("en")}`);
const nm = (i: WaiterItem, lang: Lang) => i.name[lang] || i.name.ar || i.name.en;

/** A sensible spread for the table: mains for ~2/3 of the party, a shared starter or salad, drinks, within budget. */
export function planForParty(menu: WaiterMenu, party: number, budget: number | null, excluded: string[] = []): { itemId: string; qty: number }[] {
  const avail = menu.items.filter((i) => i.available && !excluded.includes(i.id));
  const isCat = (i: WaiterItem, words: string[]) => any(norm(`${catName(menu, i.categoryId).ar} ${catName(menu, i.categoryId).en}`), words);
  const pop = (a: WaiterItem, b: WaiterItem) => Number(b.tags.includes("popular")) - Number(a.tags.includes("popular")) || a.price - b.price;
  const mains = avail.filter((i) => isCat(i, ["مشويات", "طواجن", "محاشي", "grill", "tagine", "main", "stuffed"])).sort(pop);
  const sides = avail.filter((i) => isCat(i, ["سلطات", "مقبلات", "salad", "starter"])).sort(pop);
  const drinks = avail.filter((i) => isCat(i, ["مشروبات", "drink"])).sort(pop);
  const plan: { itemId: string; qty: number }[] = [];
  const nMains = Math.max(1, Math.round(party * 0.75));
  const chosen = mains.slice(0, Math.min(3, nMains));
  chosen.forEach((m) => plan.push({ itemId: m.id, qty: 0 }));
  for (let k = 0; k < nMains && chosen.length; k++) plan[k % chosen.length].qty++;
  sides.slice(0, party >= 4 ? 2 : 1).forEach((s) => plan.push({ itemId: s.id, qty: 1 }));
  if (drinks[0]) plan.push({ itemId: drinks[0].id, qty: party });
  if (budget != null) {
    const total = () => plan.reduce((a, l) => a + (menu.items.find((i) => i.id === l.itemId)?.price ?? 0) * l.qty, 0);
    // trim the priciest lines until it fits
    while (plan.length > 1 && total() > budget) {
      const priciest = plan.reduce((x, l) => ((menu.items.find((i) => i.id === l.itemId)?.price ?? 0) > (menu.items.find((i) => i.id === x.itemId)?.price ?? 0) ? l : x));
      const cheaper = mains.filter((m) => m.price < (menu.items.find((i) => i.id === priciest.itemId)?.price ?? 0) && !plan.some((l) => l.itemId === m.id)).sort((a, b) => a.price - b.price)[0];
      if (cheaper && mains.some((m) => m.id === priciest.itemId)) priciest.itemId = cheaper.id;
      else if (priciest.qty > 1) priciest.qty--;
      else plan.splice(plan.indexOf(priciest), 1);
    }
  }
  return plan;
}

/** The "goes well with" pick: a drink or a dessert the cart does not have yet. */
export function pairingFor(menu: WaiterMenu, cart: { itemId: string }[], excluded: string[] = []): WaiterItem | null {
  const inCart = new Set(cart.map((c) => c.itemId));
  const cats = cart.map((c) => norm(catName(menu, menu.items.find((i) => i.id === c.itemId)?.categoryId ?? "").en + " " + catName(menu, menu.items.find((i) => i.id === c.itemId)?.categoryId ?? "").ar));
  const hasDrink = cats.some((c) => c.includes("drink") || c.includes("مشروبات"));
  const hasDessert = cats.some((c) => c.includes("dessert") || c.includes("حلويات"));
  const want = !hasDrink ? ["drink", "مشروبات"] : !hasDessert ? ["dessert", "حلويات"] : null;
  if (!want) return null;
  return menu.items.filter((i) => i.available && !inCart.has(i.id) && !excluded.includes(i.id) && any(norm(`${catName(menu, i.categoryId).en} ${catName(menu, i.categoryId).ar}`), want)).sort((a, b) => Number(b.tags.includes("popular")) - Number(a.tags.includes("popular")))[0] ?? null;
}

export function localAnswer(input: { messages: ChatTurn[]; lang: Lang; menu: WaiterMenu; context: WaiterContext }): WaiterReply {
  const { menu, context } = input;
  const last = input.messages[input.messages.length - 1]?.text ?? "";
  const lang = detectLang(last, input.lang);
  const L = (ar: string, en: string) => (lang === "ar" ? ar : en);
  const t = norm(last);
  const items = mentionedItems(menu, last);
  const cur = menu.currency;
  const rules = context.rules ?? DEFAULT_RULES;
  const upsell = rules.upsell !== "off" && rules.maxUpsell > 0;
  const reply = (text: string, suggestions: Suggestion[] = [], itemIds: string[] = []): WaiterReply => ({ ok: true, reply: text, suggestions: validateSuggestions(suggestions, menu, context.mode, rules), itemIds: [...new Set(itemIds)].slice(0, 6), source: "local" });
  const allergen = ALLERGEN_WORDS.find(([, ws]) => any(t, ws))?.[0] ?? null;
  const table = context.mode === "table" && rules.services;

  // service
  if (any(t, ["الحساب", "الشيك", "حسابنا", "bill", "check please", "the check"])) {
    return table ? reply(L("تحت أمرك — أطلبلك الحساب؟ تقدر كمان تدفع وتقسّم من الموبايل.", "Sure — shall I ask for the bill? You can also pay and split from your phone."), [{ kind: "service", action: "request_bill", reason: L("طلب الحساب", "Ask for the bill") }]) : reply(L("الحساب بيتحسب في السلة قبل ما تأكد الطلب.", "Your total is shown in the cart before you confirm."));
  }
  if (any(t, ["نادي الجرسون", "الجرسون", "جرسون", "حد ييجي", "waiter", "call someone", "server"])) {
    return table ? reply(L("أكيد — أنادي الجرسون على ترابيزتك؟", "Of course — shall I call your waiter to the table?"), [{ kind: "service", action: "call_waiter", reason: L("نداء الجرسون", "Call the waiter") }]) : reply(L("لو محتاج مساعدة كلّم المطعم من زرار التواصل فوق.", "For help, contact the restaurant with the button at the top."));
  }
  if (table && any(t, ["مياه", "ميه", "ماية", "water"]) && !items.length) return reply(L("أبعتلهم يجيبولك مياه؟", "Shall I ask them to bring water?"), [{ kind: "service", action: "water", reason: L("مياه للترابيزة", "Water for the table") }]);
  if (table && any(t, ["مناديل", "napkins", "tissues"])) return reply(L("أطلبلك مناديل؟", "Shall I ask for napkins?"), [{ kind: "service", action: "napkins", reason: L("مناديل", "Napkins") }]);

  // add to cart
  if (items.length && any(t, ["ضيف", "زود", "هات", "هاتلي", "عايز", "عاوز", "اطلب", "اطلبلي", "خدلي", "add", "i want", "i'd like", "i will have", "ill have", "order", "get me"])) {
    const qty = qtyIn(last.replace(/\d+\s*(?:ج|جنيه|egp)/gi, ""));
    const it = items[0];
    if (!it.available) return reply(L(`${nm(it, lang)} خلص النهارده للأسف 😔 تحب حاجة شبهه؟`, `Sorry, ${nm(it, lang)} is sold out today. Want something similar?`), [], [it.id]);
    const note = /من غير|بدون|without|no /.exec(last) ? last.slice(last.search(/من غير|بدون|without|no /)).slice(0, 80) : "";
    return reply(
      L(`تمام — ${qty > 1 ? `${qty} ` : ""}${nm(it, lang)} (${money(it.price, cur, lang)}). أكد من الكارت تحت وأنا أحطه في السلة.`, `Got it — ${qty > 1 ? `${qty} × ` : ""}${nm(it, lang)} (${money(it.price, cur, lang)}). Confirm on the card below and I'll put it in your cart.`),
      [{ kind: "add", itemId: it.id, qty, optionIds: defaultOptions(menu, it), note, reason: L("من طلبك", "As you asked") }],
      [it.id],
    );
  }

  // allergen questions
  if (allergen) {
    const al = ALLERGENS[allergen][lang];
    if (items.length) {
      const it = items[0];
      const d = dietFor(menu, it);
      const yes = d.allergens.includes(allergen);
      return reply(
        L(`${nm(it, lang)}: ${yes ? `غالبًا فيه ${al}` : `مش باين إن فيه ${al}`} حسب مكوّنات المنيو. ده تقدير — لو عندك حساسية قول للجرسون يتأكد من المطبخ.`, `${nm(it, lang)}: ${yes ? `likely contains ${al.toLowerCase()}` : `no ${al.toLowerCase()} listed`} from the menu ingredients. This is an estimate — for a real allergy, ask your waiter to confirm with the kitchen.`),
        table ? [{ kind: "service", action: "call_waiter", reason: L("أسأل المطبخ عن الحساسية", "Check the allergy with the kitchen") }] : [],
        [it.id],
      );
    }
    const safe = searchMenu(menu, { diet: [`no_${allergen}` as Diet], limit: 6 }).filter((i) => i.available);
    return reply(
      L(`أصناف غالبًا من غير ${al}: ${safe.map((i) => nm(i, lang)).join("، ")}. ده تقدير من المكوّنات — أكّد مع الجرسون لو الحساسية شديدة.`, `Dishes likely free of ${al.toLowerCase()}: ${safe.map((i) => nm(i, lang)).join(", ")}. Estimated from ingredients — confirm with your waiter for a severe allergy.`),
      [],
      safe.map((i) => i.id),
    );
  }

  // spice
  if (any(t, ["حار", "حراق", "شطه", "spicy", "hot", "chili"])) {
    if (items.length) {
      const it = items[0];
      const h = dietFor(menu, it).heat;
      return reply(L(`${nm(it, lang)}: ${h === 2 ? "حرّاق" : h === 1 ? "عادي، وتقدر تختاره حرّاق من الاختيارات" : "مش حرّاق"}.`, `${nm(it, lang)}: ${h === 2 ? "spicy" : h === 1 ? "mild, and you can choose it hot" : "not spicy"}.`), [], [it.id]);
    }
    const hot = menu.items.filter((i) => i.available && dietFor(menu, i).heat > 0).slice(0, 5);
    return reply(hot.length ? L(`لو بتحب الحراق: ${hot.map((i) => nm(i, lang)).join("، ")} — اختار «حرّاق» من الاختيارات.`, `For heat: ${hot.map((i) => nm(i, lang)).join(", ")} — pick "Hot" in the options.`) : L("مفيش أصناف حرّاقة في المنيو.", "Nothing spicy on this menu."), [], hot.map((i) => i.id));
  }

  // vegetarian
  if (any(t, ["نباتي", "vegetarian", "vegan", "veggie", "من غير لحمه", "no meat"])) {
    const veg = searchMenu(menu, { diet: ["veg"], limit: 6 }).filter((i) => i.available);
    return reply(L(`النباتي عندنا: ${veg.map((i) => nm(i, lang)).join("، ")}.`, `Vegetarian picks: ${veg.map((i) => nm(i, lang)).join(", ")}.`), [], veg.map((i) => i.id));
  }

  // calories / light
  if (any(t, ["سعرات", "كالوري", "دايت", "رجيم", "خفيف", "calories", "kcal", "light", "diet", "healthy"])) {
    if (items.length) {
      const it = items[0];
      const k = dietFor(menu, it).kcal;
      return reply(L(`${nm(it, lang)} حوالي ${k ?? "؟"} سعر حراري للطبق (تقديري).`, `${nm(it, lang)} is about ${k ?? "?"} kcal per portion (estimate).`), [], [it.id]);
    }
    const light = searchMenu(menu, { diet: ["light"], limit: 12 }).filter((i) => i.available && (dietFor(menu, i).kcal ?? 0) >= 60).slice(0, 5);
    return reply(L(`أخف الاختيارات: ${light.map((i) => `${nm(i, lang)} (~${dietFor(menu, i).kcal})`).join("، ")} — السعرات تقديرية.`, `Lighter picks: ${light.map((i) => `${nm(i, lang)} (~${dietFor(menu, i).kcal})`).join(", ")} — calories are estimates.`), [], light.map((i) => i.id));
  }

  // price
  if (any(t, ["بكام", "سعر", "السعر", "كام", "price", "how much", "cost", "ارخص", "cheapest", "cheap"])) {
    if (items.length) return reply(items.slice(0, 3).map((i) => `${nm(i, lang)}: ${money(i.price, cur, lang)}${i.available ? "" : L(" (خلص)", " (sold out)")}`).join(lang === "ar" ? " · " : " · ") + (menu.priceNote ? ` — ${menu.priceNote}` : ""), [], items.map((i) => i.id));
    const cheap = menu.items.filter((i) => i.available).sort((a, b) => a.price - b.price).slice(0, 5);
    return reply(L(`أرخص الأصناف: ${cheap.map((i) => `${nm(i, lang)} ${money(i.price, cur, lang)}`).join("، ")}.`, `Lowest prices: ${cheap.map((i) => `${nm(i, lang)} ${money(i.price, cur, lang)}`).join(", ")}.`), [], cheap.map((i) => i.id));
  }

  // party / budget
  const party = partyIn(last) ?? context.party ?? null;
  const budget = budgetIn(last) ?? context.budget ?? null;
  if (rules.budgetHelper && (partyIn(last) || budgetIn(last))) {
    const p = party ?? 2;
    const plan = planForParty(menu, p, budget, rules.excluded);
    const total = plan.reduce((a, l) => a + (menu.items.find((i) => i.id === l.itemId)?.price ?? 0) * l.qty, 0);
    const lines = plan.map((l) => `${l.qty}× ${nm(menu.items.find((i) => i.id === l.itemId)!, lang)}`);
    return reply(
      L(`اقتراحي لـ ${p} ${p > 2 ? "أشخاص" : "أفراد"}${budget ? ` في حدود ${money(budget, cur, lang)}` : ""}: ${lines.join("، ")} — الإجمالي حوالي ${money(total, cur, lang)} قبل الخدمة والضريبة. تحب أضيفهم؟`, `For ${p}${budget ? ` within ${money(budget, cur, lang)}` : ""}: ${lines.join(", ")} — about ${money(total, cur, lang)} before service and VAT. Add them?`),
      plan.map((l) => ({ kind: "add" as const, itemId: l.itemId, qty: l.qty, optionIds: defaultOptions(menu, menu.items.find((i) => i.id === l.itemId)!), note: "", reason: L("من اقتراح الجرسون", "Waiter's suggestion") })),
      plan.map((l) => l.itemId),
    );
  }

  // a named dish → describe it (+ pairing)
  if (items.length) {
    const it = items[0];
    const d = dietFor(menu, it);
    const bits = [
      it.description[lang] || it.description.ar,
      money(it.price, cur, lang),
      d.veg ? L("نباتي", "vegetarian") : "",
      d.heat === 2 ? L("حرّاق", "spicy") : "",
      d.allergens.length ? L(`ممكن يكون فيه: ${d.allergens.map((a) => ALLERGENS[a].ar).join("، ")}`, `may contain: ${d.allergens.map((a) => ALLERGENS[a].en.toLowerCase()).join(", ")}`) : "",
    ].filter(Boolean);
    const pair = upsell ? pairingFor(menu, [{ itemId: it.id }, ...(context.cart ?? [])], rules.excluded) : null;
    return reply(
      `${nm(it, lang)} — ${bits.join(" · ")}.${it.available ? "" : L(" للأسف خلص النهارده.", " Sold out today.")}${pair ? L(` وبيحلى معاه ${nm(pair, lang)}.`, ` Goes well with ${nm(pair, lang)}.`) : ""}`,
      it.available ? [{ kind: "add", itemId: it.id, qty: 1, optionIds: defaultOptions(menu, it), note: "", reason: L("ضيفه للطلب", "Add to your order") }] : [],
      [it.id, ...(pair ? [pair.id] : [])],
    );
  }

  // recommendations (and pairing with what is in the cart)
  if (any(t, ["ترشح", "رشحلي", "اقترح", "اقتراح", "ايه الحلو", "ايه احسن", "احسن حاجه", "مش عارف", "جعان", "recommend", "suggest", "best", "popular", "what's good", "hungry", "surprise"]) || (context.cart?.length && any(t, ["كمان", "ايه كمان", "more", "else", "with it", "معاه"]))) {
    const pair = upsell && context.cart?.length ? pairingFor(menu, context.cart, rules.excluded) : null;
    const picks = menu.items
      .filter((i) => i.available && !rules.excluded.includes(i.id) && (rules.promoted.includes(i.id) || i.tags.includes("popular") || i.tags.includes("chef")) && (!budget || i.price <= budget))
      .sort((a, b) => Number(rules.promoted.includes(b.id)) - Number(rules.promoted.includes(a.id)))
      .slice(0, 4);
    return reply(
      pair
        ? L(`مع طلبك، ${nm(pair, lang)} (${money(pair.price, cur, lang)}) هيبقى حلو. وكمان الناس بتحب: ${picks.map((i) => nm(i, lang)).join("، ")}.`, `With your order, ${nm(pair, lang)} (${money(pair.price, cur, lang)}) works great. Guests also love: ${picks.map((i) => nm(i, lang)).join(", ")}.`)
        : L(`الأكثر طلبًا واختيار الشيف: ${picks.map((i) => `${nm(i, lang)} (${money(i.price, cur, lang)})`).join("، ")}.`, `Most ordered & chef's picks: ${picks.map((i) => `${nm(i, lang)} (${money(i.price, cur, lang)})`).join(", ")}.`),
      pair ? [{ kind: "add", itemId: pair.id, qty: Math.max(1, party ?? 1), optionIds: defaultOptions(menu, pair), note: "", reason: L("بيحلى مع طلبك", "Pairs with your order") }] : [],
      [...(pair ? [pair.id] : []), ...picks.map((i) => i.id)],
    );
  }

  // a category word ("حلويات", "drinks")
  const byWord = searchMenu(menu, { query: last, limit: 6 }).filter((i) => i.available);
  if (byWord.length && t.length >= 3) return reply(L(`عندنا: ${byWord.map((i) => `${nm(i, lang)} (${money(i.price, cur, lang)})`).join("، ")}.`, `We have: ${byWord.map((i) => `${nm(i, lang)} (${money(i.price, cur, lang)})`).join(", ")}.`), [], byWord.map((i) => i.id));

  return reply(
    L(
      `أهلًا! أنا الجرسون الذكي 👋 اسألني عن أي أكلة (المكوّنات، الحساسية، الحراق، السعر)، أو قولي «احنا 4 وميزانيتنا 1500» وأنا أقترح${table ? "، أو «نادي الجرسون»" : ""}.`,
      `Hi! I'm the smart waiter 👋 Ask me about any dish (ingredients, allergens, spice, price), or say "we're 4 with 1500 EGP" and I'll suggest${table ? ', or "call the waiter"' : ""}.`,
    ),
  );
}

/** Is the guest's diet wish met by an item? re-exported for the menu filters */
export { fitsDiet };
