import { describe, expect, it } from "vitest";
import { afterWakeWord, confirmAnswer, NEEDS_CONFIRM, parseVoiceIntent, parseWhen, partyOf } from "./intents";
import { MENU } from "./testMenu";

const now = new Date(2026, 11, 12, 18, 0, 0);
const k = (t: string, ctx = {}) => parseVoiceIntent(t, MENU, { now, ...ctx }).kind;

describe("voice intents", () => {
  it("adds items (Egyptian, Gulf, English)", () => {
    const i = parseVoiceIntent("عايز اتنين كشري وواحد بيبسي", MENU);
    expect(i.kind).toBe("add_item");
    if (i.kind === "add_item") expect(i.lines.map((l) => [l.itemId, l.qty])).toEqual([["i-koshary", 2], ["i-pepsi", 1]]);
    expect(k("ابغى كفتة مشوية")).toBe("add_item");
    expect(k("I want one koshary")).toBe("add_item");
  });
  it("questions about price, ingredients and allergens", () => {
    expect(k("الكشري بكام")).toBe("ask_price");
    expect(k("how much is the pepsi")).toBe("ask_price");
    expect(k("الملوخية فيها ايه")).toBe("ask_ingredients");
    expect(k("البسبوسة فيها مكسرات؟")).toBe("ask_allergens");
    expect(k("is the koshary gluten free")).toBe("ask_allergens");
  });
  it("service calls and bill", () => {
    expect(k("ممكن الحساب")).toBe("request_bill");
    expect(k("نادي الجرسون لو سمحت")).toBe("call_waiter");
    expect(k("عايزين مياه")).toBe("water");
    expect(k("مناديل")).toBe("napkins");
  });
  it("booking with party and time", () => {
    const i = parseVoiceIntent("عايز احجز ترابيزة لـ ٤ بكرة الساعة ٩", MENU, { now });
    expect(i.kind).toBe("book_table");
    if (i.kind === "book_table") {
      expect(i.party).toBe(4);
      expect(new Date(i.when!).getHours()).toBe(21);
      expect(new Date(i.when!).getDate()).toBe(13);
    }
  });
  it("yes/no only when short or awaited; stop and repeat", () => {
    expect(k("أيوه")).toBe("yes");
    expect(k("لأ")).toBe("no");
    expect(k("تمام كده أكد", { awaitingConfirm: true })).toBe("yes");
    expect(k("استنى")).toBe("stop");
    expect(k("عيد تاني")).toBe("repeat");
    expect(k("بالراحة شوية")).toBe("slower");
    expect(k("اقرا الطلب")).toBe("read_order");
  });
  it("remove, one more, category and free questions", () => {
    expect(k("شيل البيبسي")).toBe("remove_item");
    expect(parseVoiceIntent("كمان واحد", MENU, { lastItemId: "i-koshary" })).toEqual({ kind: "more_of_last", qty: 1 });
    expect(k("الحلويات")).toBe("read_category");
    expect(k("انتو مفتوحين لحد امتى")).toBe("question");
  });
  it("order-changing intents need confirmation", () => {
    expect(NEEDS_CONFIRM.has("add_item")).toBe(true);
    expect(NEEDS_CONFIRM.has("ask_price")).toBe(false);
  });
  it("time and party parsing", () => {
    expect(new Date(parseWhen("الساعة 8 ونص", now)!.iso).getMinutes()).toBe(30);
    expect(new Date(parseWhen("at 7pm", now)!.iso).getHours()).toBe(19);
    expect(new Date(parseWhen("الساعة ١١ الصبح", now)!.iso).getDate()).toBe(13); // 11am already passed → tomorrow
    expect(parseWhen("كشري", now)).toBeNull();
    expect(partyOf("احنا 6")).toBe(6);
    expect(partyOf("for 2 people")).toBe(2);
  });
  it("confirm answers and wake word", () => {
    expect(confirmAnswer("ماشي")).toBe("yes");
    expect(confirmAnswer("لا شكرا")).toBe("no");
    expect(confirmAnswer("كشري")).toBeNull();
    expect(afterWakeWord("يا سفرة عايز كشري", "يا سفرة")).toBe("عايز كشري");
    expect(afterWakeWord("عايز كشري", "يا سفرة")).toBeNull();
    expect(afterWakeWord("عايز كشري", "")).toBe("عايز كشري");
  });
});
