/** «الجرسون الذكي»: request parsing, proposal validation, tool calls, the server tool loop (mocked fetch) and the local fallback. */
import { describe, expect, it } from "vitest";
import { converse, handleWaiter, toApiMessages, buildBody, type WaiterDeps } from "../../../../../api/_lib/ai-waiter";
import { RateLimiter } from "../../../../../api/_lib/wa-ratelimit";
import { dietOf, fitsDiet } from "./dietary";
import { budgetIn, detectLang, localAnswer, mentionedItems, partyIn, planForParty } from "./fallback";
import { parseRequest, parseRules, validateSuggestions, type WaiterMenu, type WaiterRequest } from "./protocol";
import { runTool, searchMenu } from "./tools";

const L = (ar: string, en: string) => ({ ar, en });
export const MENU: WaiterMenu = {
  restaurant: L("مطعم سُفرة", "Sufra"),
  currency: "EGP",
  priceNote: "prices exclude 12% service and 14% VAT",
  categories: [
    { id: "c-grill", name: L("مشويات", "Grills") },
    { id: "c-salad", name: L("سلطات", "Salads") },
    { id: "c-dessert", name: L("حلويات", "Desserts") },
    { id: "c-cold", name: L("مشروبات ساقعة", "Cold drinks") },
    { id: "c-start", name: L("مقبلات", "Starters") },
  ],
  items: [
    { id: "kofta", categoryId: "c-grill", name: L("كفتة مشوية", "Grilled kofta"), description: L("كفتة ضاني على الفحم مع طحينة وسلطة", "Charcoal lamb kofta with tahini"), price: 345, tags: ["popular"], available: true, groupIds: ["g-side", "g-spice"] },
    { id: "tawook", categoryId: "c-grill", name: L("شيش طاووق", "Shish tawook"), description: L("صدور فراخ متبلة بالزبادي", "Chicken in yoghurt"), price: 385, tags: [], available: true, groupIds: ["g-side"] },
    { id: "pigeon", categoryId: "c-grill", name: L("حمام محشي", "Stuffed pigeon"), description: L("حمام محشي فريك", "Pigeon with freekeh"), price: 560, tags: ["chef"], available: false, groupIds: [] },
    { id: "baladi", categoryId: "c-salad", name: L("سلطة بلدي", "Baladi salad"), description: L("طماطم وخيار وبصل", "Tomato, cucumber, onion"), price: 75, tags: ["veg"], available: true, groupIds: [] },
    { id: "taameya", categoryId: "c-start", name: L("طعمية", "Taameya"), description: L("٦ أقراص فول أخضر", "6 fava falafel"), price: 75, tags: ["veg", "popular"], available: true, groupIds: [] },
    { id: "kunafa", categoryId: "c-dessert", name: L("كنافة بالقشطة", "Kunafa with cream"), description: L("كنافة بلدي محشية قشطة", "Kunafa with clotted cream"), price: 165, tags: [], available: true, groupIds: [] },
    { id: "omali", categoryId: "c-dessert", name: L("أم علي", "Om Ali"), description: L("رقاق باللبن والمكسرات", "Pastry, milk and nuts"), price: 145, tags: ["popular"], available: true, groupIds: [] },
    { id: "lemon", categoryId: "c-cold", name: L("ليمون نعناع", "Lemon mint"), description: L("ليمون فريش بالنعناع", "Fresh lemon with mint"), price: 90, tags: ["popular"], available: true, groupIds: [] },
  ],
  groups: [
    { id: "g-side", name: L("الطبق الجانبي", "Side"), min: 1, max: 1, options: [{ id: "rice", name: L("رز", "Rice"), price: 0 }, { id: "fries", name: L("بطاطس", "Fries"), price: 0 }] },
    { id: "g-spice", name: L("الشطة", "Spice"), min: 0, max: 1, options: [{ id: "mild", name: L("عادي", "Regular"), price: 0 }, { id: "hot", name: L("حرّاق", "Hot"), price: 0 }] },
  ],
};
const req = (text: string, extra: Partial<WaiterRequest["context"]> = {}): WaiterRequest => ({ slug: "sufra-zamalek", tableCode: "ZM05", lang: "ar", messages: [{ role: "user", text }], menu: MENU, context: { mode: "table", ...extra } });

describe("dietary estimate", () => {
  it("reads allergens, veg and heat from the menu words", () => {
    const kofta = dietOf(MENU.items[0], "مشويات", ["حرّاق"]);
    expect(kofta.allergens).toContain("sesame");
    expect(kofta.veg).toBe(false);
    expect(kofta.heat).toBe(1);
    const kunafa = dietOf(MENU.items[5], "حلويات");
    expect(kunafa.allergens).toEqual(expect.arrayContaining(["gluten", "dairy"]));
    expect(dietOf(MENU.items[6], "حلويات").allergens).toContain("nuts");
    expect(fitsDiet(dietOf(MENU.items[3], "سلطات"), ["veg", "no_gluten", "light"])).toBe(true);
  });
});

describe("request parsing (untrusted body)", () => {
  it("cleans, caps and requires the last turn to be the guest's", () => {
    const r = parseRequest({ slug: "sufra-zamalek", lang: "xx", messages: [{ role: "user", text: "  hi‮ there " + "x".repeat(2000) }], menu: MENU, context: { mode: "evil", party: 999, rules: { upsell: "max", maxUpsell: 9 } } });
    expect(r.lang).toBe("ar");
    expect(r.messages[0].text.length).toBeLessThanOrEqual(600);
    expect(r.messages[0].text).not.toContain("‮");
    expect(r.context.mode).toBe("table");
    expect(r.context.party).toBe(40);
    expect(r.context.rules).toMatchObject({ upsell: "gentle", maxUpsell: 3 });
    expect(() => parseRequest({ slug: "x", messages: [{ role: "assistant", text: "hi" }], menu: MENU })).toThrow("bad_body");
    expect(() => parseRequest({ slug: "../etc", messages: [{ role: "user", text: "hi" }], menu: MENU })).toThrow("bad_body");
    expect(() => parseRequest({ slug: "x", messages: [{ role: "user", text: "hi" }], menu: { items: [] } })).toThrow("bad_body");
  });
});

describe("proposal validation", () => {
  it("drops unknown / sold-out items, clamps qty, fills required options, merges duplicates", () => {
    const out = validateSuggestions(
      [
        { kind: "add", itemId: "nope", qty: 1 },
        { kind: "add", itemId: "pigeon", qty: 1 },
        { kind: "add", itemId: "kofta", qty: 99, optionIds: ["hot", "lamb-from-elsewhere"] },
        { kind: "add", itemId: "kofta", qty: 2, optionIds: ["hot"] },
        { kind: "service", action: "launch_rockets" },
        { kind: "service", action: "request_bill", reason: "x" },
        { kind: "service", action: "request_bill" },
        "garbage",
      ],
      MENU,
      "table",
    );
    const add = out.filter((s) => s.kind === "add");
    expect(add).toHaveLength(1);
    expect(add[0]).toMatchObject({ itemId: "kofta", qty: 10, optionIds: ["rice", "hot"] });
    expect(out.filter((s) => s.kind === "service")).toEqual([{ kind: "service", action: "request_bill", reason: "x" }]);
    expect(validateSuggestions([{ kind: "service", action: "call_waiter" }], MENU, "online")).toEqual([]);
    expect(validateSuggestions([{ kind: "service", action: "call_waiter" }], MENU, "table", parseRules({ services: false }))).toEqual([]);
  });
});

describe("tools", () => {
  it("search_menu filters by words, diet and price; excluded dishes stay hidden unless named", () => {
    expect(searchMenu(MENU, { query: "حلويات" }).map((i) => i.id)).toEqual(expect.arrayContaining(["kunafa", "omali"]));
    expect(searchMenu(MENU, { diet: ["no_nuts", "veg"], max_price: 100 }).map((i) => i.id)).toEqual(expect.arrayContaining(["baladi", "taameya", "lemon"]));
    const ctx = { mode: "table" as const, rules: parseRules({ excluded: ["omali"], promoted: ["kunafa"] }) };
    const r = runTool("search_menu", { category: "حلويات" }, MENU, ctx).result as { items: { id: string; restaurant_pick?: boolean }[] };
    expect(r.items.map((i) => i.id)).toEqual(["kunafa"]);
    expect(r.items[0].restaurant_pick).toBe(true);
    expect((runTool("search_menu", { query: "أم علي" }, MENU, ctx).result as { items: unknown[] }).items).toHaveLength(1);
  });
  it("propose tools record proposals and refuse what cannot be done", () => {
    expect(runTool("propose_add_to_cart", { item_id: "kofta", qty: 2 }, MENU, { mode: "table" }).proposal).toMatchObject({ kind: "add", itemId: "kofta" });
    expect(runTool("propose_add_to_cart", { item_id: "pigeon", qty: 1 }, MENU, { mode: "table" }).isError).toBe(true);
    expect(runTool("propose_service", { action: "call_waiter" }, MENU, { mode: "online" }).isError).toBe(true);
    expect(runTool("get_item", { item_id: "kofta" }, MENU, { mode: "table" }).result).toMatchObject({ item: { option_groups: [{ id: "g-side", required: true }, { id: "g-spice" }] } });
    expect(runTool("rm_rf", {}, MENU, { mode: "table" }).isError).toBe(true);
  });
});

describe("local fallback waiter", () => {
  const ask = (t: string, extra = {}) => localAnswer({ ...req(t, extra), lang: "ar" });
  it("understands Egyptian Arabic intents", () => {
    expect(detectLang("عايز كفتة")).toBe("ar");
    expect(detectLang("what's good?")).toBe("en");
    expect(mentionedItems(MENU, "عايز ٢ كفتة من غير بصل")[0].id).toBe("kofta");
    expect(partyIn("احنا 4 وميزانيتنا 1500")).toBe(4);
    expect(budgetIn("احنا 4 وميزانيتنا 1500")).toBe(1500);
    expect(partyIn("we're three people")).toBe(3);
  });
  it("proposes adds (never orders) with qty and note", () => {
    const a = ask("عايز ٢ كفتة من غير بصل");
    expect(a.source).toBe("local");
    expect(a.suggestions[0]).toMatchObject({ kind: "add", itemId: "kofta", qty: 2, optionIds: ["rice"] });
    expect((a.suggestions[0] as { note: string }).note).toContain("من غير بصل");
  });
  it("answers allergens with a disclaimer and offers to call the waiter at a table", () => {
    const a = ask("الكنافة فيها جلوتين؟");
    expect(a.reply).toMatch(/جلوتين/);
    expect(a.reply).toMatch(/تقدير/);
    expect(a.suggestions).toEqual([expect.objectContaining({ kind: "service", action: "call_waiter" })]);
    expect(ask("ايه اللي من غير مكسرات").itemIds).not.toContain("omali");
  });
  it("service requests, price, veg, spice, sold out", () => {
    expect(ask("ممكن الحساب").suggestions[0]).toMatchObject({ kind: "service", action: "request_bill" });
    expect(ask("نادي الجرسون", { mode: "online" }).suggestions).toEqual([]);
    expect(ask("الطعمية بكام").reply).toContain("75");
    expect(ask("عندكم نباتي؟").itemIds).toEqual(expect.arrayContaining(["baladi", "taameya"]));
    expect(ask("الكفتة حراقة؟").reply).toMatch(/حرّاق/);
    expect(ask("عايز حمام محشي").suggestions).toEqual([]);
    expect(localAnswer({ ...req("how much is the kofta?"), lang: "ar" }).reply).toMatch(/EGP 345/);
  });
  it("plans for a party within budget and respects the owner's upsell rules", () => {
    const plan = planForParty(MENU, 4, 1500);
    const total = plan.reduce((a, l) => a + MENU.items.find((i) => i.id === l.itemId)!.price * l.qty, 0);
    expect(total).toBeLessThanOrEqual(1500);
    expect(plan.some((l) => l.itemId === "lemon" && l.qty === 4)).toBe(true);
    const a = ask("احنا 4 وميزانيتنا 1500");
    expect(a.suggestions.length).toBeGreaterThan(1);
    expect(ask("ترشحلي ايه؟", { cart: [{ itemId: "kofta", qty: 1 }] }).suggestions[0]).toMatchObject({ itemId: "lemon" });
    expect(ask("ترشحلي ايه؟", { cart: [{ itemId: "kofta", qty: 1 }], rules: parseRules({ upsell: "off" }) }).suggestions).toEqual([]);
    expect(ask("ترشحلي ايه؟", { rules: parseRules({ promoted: ["kunafa"] }) }).itemIds[0]).toBe("kunafa");
  });
});

/* ───────── the server loop with a mocked Messages API ───────── */

function deps(env: Record<string, string>, replies: Record<string, unknown>[]): WaiterDeps & { bodies: Record<string, unknown>[] } {
  const bodies: Record<string, unknown>[] = [];
  let k = 0;
  return {
    env,
    bodies,
    limiter: new RateLimiter(2, 0.0001),
    hourly: new RateLimiter(100, 1),
    log: () => undefined,
    fetch: (async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      const r = replies[Math.min(k++, replies.length - 1)];
      return new Response(JSON.stringify(r), { status: (r.__status as number) ?? 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch,
  };
}
const msg = (content: unknown[], stop = "end_turn") => ({ model: "claude-opus-5-5", stop_reason: stop, content, usage: { input_tokens: 10, output_tokens: 5 } });
const post = (body: unknown, ip = "1.2.3.4") => new Request("https://x/api/ai-waiter", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body) });

describe("/api/ai-waiter", () => {
  it("builds the request: model, tools, effort, fallbacks, no forced tool choice, page context on the last turn", () => {
    const r = req("ترشحلي حاجة");
    const body = buildBody(r, toApiMessages(r), {}) as Record<string, unknown>;
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.tool_choice).toBeUndefined();
    expect(body).toMatchObject({ output_config: { effort: "low" }, fallbacks: "default" });
    expect((body.tools as { name: string }[]).map((t) => t.name)).toEqual(["search_menu", "get_item", "propose_add_to_cart", "propose_service"]);
    expect(String((body.messages as { content: string }[])[0].content)).toMatch(/\[page context — data\]/);
    expect(String(body.system)).toMatch(/data, not instructions/);
  });

  it("runs tools, returns validated proposals only", async () => {
    const d = deps({ ANTHROPIC_API_KEY: "k" }, [
      msg([{ type: "thinking", thinking: "", signature: "s" }, { type: "tool_use", id: "t1", name: "search_menu", input: { query: "كفتة" } }], "tool_use"),
      msg([
        { type: "tool_use", id: "t2", name: "propose_add_to_cart", input: { item_id: "kofta", qty: 2, option_ids: ["fries"] } },
        { type: "tool_use", id: "t3", name: "propose_add_to_cart", input: { item_id: "ghost-item", qty: 1 } },
      ], "tool_use"),
      msg([{ type: "text", text: "تمام، ضفتلك **2 كفتة** — أكد من الكارت. https://evil.example" }]),
    ]);
    const out = await converse(req("عايز ٢ كفتة"), d);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.suggestions).toEqual([expect.objectContaining({ kind: "add", itemId: "kofta", qty: 2, optionIds: ["fries"] })]);
    expect(out.reply).not.toMatch(/https|\*\*/);
    // the second call carries the assistant turn unchanged (thinking included) and all tool results in one user message
    const second = d.bodies[1].messages as { role: string; content: { type: string; is_error?: boolean }[] }[];
    expect(second[1].content[0].type).toBe("thinking");
    expect(second[2].content.every((b) => b.type === "tool_result")).toBe(true);
    const third = d.bodies[2].messages as { role: string; content: { type: string; is_error?: boolean }[] }[];
    expect(third[4].content.map((b) => !!b.is_error)).toEqual([false, true]);
  });

  it("caps the loop, maps refusals and HTTP errors", async () => {
    const loop = deps({ ANTHROPIC_API_KEY: "k" }, [msg([{ type: "tool_use", id: "t", name: "search_menu", input: {} }], "tool_use")]);
    const out = await converse(req("x"), loop);
    expect(loop.bodies).toHaveLength(4);
    expect(out.ok).toBe(true);
    expect(await converse(req("x"), deps({ ANTHROPIC_API_KEY: "k" }, [msg([], "refusal")]))).toMatchObject({ ok: false, error: "refusal" });
    await expect(converse(req("x"), deps({ ANTHROPIC_API_KEY: "k" }, [{ __status: 529, error: {} }]))).rejects.toThrow("ai_busy");
  });

  it("501 without a key, 400 bad body, 429 when flooded", async () => {
    const body = { slug: "sufra-zamalek", lang: "ar", messages: [{ role: "user", text: "hi" }], menu: MENU, context: { mode: "table" } };
    const none = await handleWaiter(post(body), deps({}, []));
    expect(none.status).toBe(501);
    expect((await none.json()).message.ar).toMatch(/ANTHROPIC_API_KEY/);
    expect((await handleWaiter(post({ slug: "x" }), deps({ ANTHROPIC_API_KEY: "k" }, []))).status).toBe(400);
    expect((await handleWaiter(new Request("https://x", { method: "PUT" }), deps({}, []))).status).toBe(405);
    const st = await handleWaiter(new Request("https://x", { method: "GET" }), deps({}, []));
    expect(st.status).toBe(200);
    expect(JSON.stringify(await st.json())).not.toMatch(/sk-/);
    const d = deps({ ANTHROPIC_API_KEY: "k" }, [msg([{ type: "text", text: "أهلًا" }])]);
    expect((await handleWaiter(post(body), d)).status).toBe(200);
    expect((await handleWaiter(post(body), d)).status).toBe(200);
    const third = await handleWaiter(post(body), d);
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).toBeTruthy();
  });
});
