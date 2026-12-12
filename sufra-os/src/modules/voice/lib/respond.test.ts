import { describe, expect, it } from "vitest";
import { parseVoiceIntent } from "./intents";
import { doneText, respond, type RespondCtx } from "./respond";
import { MENU } from "./testMenu";

const base: RespondCtx = { menu: MENU, dialect: "eg", cart: [], mode: "table", ordering: true, allowBooking: true, allowBill: true, serviceCalls: true };
const turn = (t: string, c: Partial<RespondCtx> = {}) => respond(parseVoiceIntent(t, MENU, { now: new Date(2026, 11, 12, 18) }), { ...base, ...c });

describe("voice responder", () => {
  it("proposes adds and never applies them by itself", () => {
    const r = turn("عايز اتنين كشري وواحد بيبسي");
    expect(r.pending?.action).toEqual({ kind: "add", lines: [expect.objectContaining({ itemId: "i-koshary", qty: 2 }), expect.objectContaining({ itemId: "i-pepsi", qty: 1 })] });
    expect(r.say).toContain("أضيف");
  });
  it("refuses sold-out items and keeps the rest", () => {
    const only = turn("عايز فتة باللحمة");
    expect(only.pending).toBeUndefined();
    expect(only.say).toContain("خلصان");
    const mixed = turn("عايز فتة باللحمة وواحد بيبسي");
    expect(mixed.pending?.action.kind).toBe("add");
    if (mixed.pending?.action.kind === "add") expect(mixed.pending.action.lines.map((l) => l.itemId)).toEqual(["i-pepsi"]);
  });
  it("answers price, ingredients and allergens locally", () => {
    expect(turn("الكشري بكام").say).toContain("خمسة وسبعين");
    expect(turn("الملوخية فيها ايه").say).toContain("نص فرخة");
    expect(turn("البسبوسة فيها مكسرات؟").say).toMatch(/مكسرات/);
  });
  it("reads the order back and asks to place it (table) — readback before confirm", () => {
    const r = turn("اقرالي الطلب", { cart: [{ itemId: "i-koshary", qty: 2 }] });
    expect(r.pending?.action.kind).toBe("place_order");
    expect(r.say).toContain("كشري");
    const online = turn("اقرالي الطلب", { cart: [{ itemId: "i-koshary", qty: 1 }], mode: "online" });
    expect(online.pending).toBeUndefined();
  });
  it("service calls only at a table, bill only when allowed", () => {
    expect(turn("ممكن الحساب").pending?.action).toEqual({ kind: "service", type: "bill" });
    expect(turn("ممكن الحساب", { allowBill: false }).pending).toBeUndefined();
    expect(turn("نادي الجرسون لو سمحت", { mode: "online" }).pending).toBeUndefined();
  });
  it("booking asks for what is missing", () => {
    expect(turn("عايز احجز ترابيزة").say).toContain("لكام فرد");
    expect(turn("عايز احجز ترابيزة لـ ٤ بكرة الساعة ٩").pending?.action).toMatchObject({ kind: "book", party: 4 });
    expect(turn("عايز احجز ترابيزة لـ ٤ بكرة الساعة ٩", { allowBooking: false }).pending).toBeUndefined();
  });
  it("hands free questions to the smart waiter", () => {
    expect(turn("ايه احسن حاجة عندكم النهارده").effect).toBe("ask_ai");
  });
  it("ordering off: no proposals", () => {
    expect(turn("عايز واحد كشري", { ordering: false }).pending).toBeUndefined();
  });
  it("confirmation text", () => {
    expect(doneText({ kind: "add", lines: [{ itemId: "i-pepsi", qty: 1, modifierIds: [], notes: "" }] }, MENU, "eg")).toContain("بيبسي");
    expect(doneText({ kind: "service", type: "bill" }, MENU, "en")).toMatch(/bill/i);
  });
});
