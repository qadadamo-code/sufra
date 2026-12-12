import { describe, expect, it } from "vitest";
import { DEFAULT_GUEST_SETTINGS } from "../../../data/guestTypes";
import { askWaiter, rulesFromSettings, waiterOn } from "./client";
import type { WaiterRequest } from "./protocol";
import { MENU } from "./waiter.test";

const req = (text: string, mode: "table" | "online" = "table"): WaiterRequest => ({ slug: "demo", tableCode: "T1", lang: "ar", messages: [{ role: "user", text }], menu: MENU, context: { mode, cart: [], rules: rulesFromSettings(DEFAULT_GUEST_SETTINGS.waiter) } });
const respond = (status: number, body: unknown) => async () => ({ status, json: async () => body });

describe("waiter client", () => {
  it("falls back to the local waiter on 501 (no key) with a notice", async () => {
    const r = await askWaiter(req("عندكم إيه نباتي؟"), respond(501, { ok: false, error: "no_key" }));
    expect(r.reply.source).toBe("local");
    expect(r.notice?.en).toMatch(/ANTHROPIC_API_KEY/);
    expect(r.reply.reply.length).toBeGreaterThan(0);
  });
  it("falls back on network errors", async () => {
    const r = await askWaiter(req("hi"), async () => {
      throw new Error("offline");
    });
    expect(r.reply.source).toBe("local");
  });
  it("re-validates AI suggestions on the client: unknown items and service actions online are dropped", async () => {
    const id = MENU.items.find((i) => i.available)!.id;
    const body = { ok: true, reply: "تمام", source: "ai", itemIds: [id, "ghost"], suggestions: [{ kind: "add", itemId: id, qty: 99, optionIds: [], note: "", reason: "" }, { kind: "add", itemId: "ghost", qty: 1, optionIds: [], note: "", reason: "" }, { kind: "service", action: "request_bill", reason: "" }] };
    const r = await askWaiter(req("x", "online"), respond(200, body));
    expect(r.reply.source).toBe("ai");
    expect(r.reply.itemIds).toEqual([id]);
    expect(r.reply.suggestions).toHaveLength(1);
    expect(r.reply.suggestions[0]).toMatchObject({ kind: "add", itemId: id, qty: 10 });
  });
  it("owner switches: off / per page; services off removes service proposals", async () => {
    const w = DEFAULT_GUEST_SETTINGS.waiter;
    expect(waiterOn({ ...w, enabled: false }, "table")).toBe(false);
    expect(waiterOn({ ...w, onOnline: false }, "online")).toBe(false);
    const rules = rulesFromSettings({ ...w, serviceActions: false });
    const body = { ok: true, reply: "ok", itemIds: [], suggestions: [{ kind: "service", action: "call_waiter", reason: "" }] };
    const r = await askWaiter({ ...req("x"), context: { mode: "table", rules } }, respond(200, body));
    expect(r.reply.suggestions).toEqual([]);
  });
  it("maps 429 and refusals to friendly replies without the local engine", async () => {
    expect((await askWaiter(req("x"), respond(429, { ok: false, error: "rate_limited" }))).reply.reply).toMatch(/ثواني/);
    expect((await askWaiter(req("x"), respond(422, { ok: false, error: "refusal" }))).reply.reply).toMatch(/مقدرش/);
  });
});
