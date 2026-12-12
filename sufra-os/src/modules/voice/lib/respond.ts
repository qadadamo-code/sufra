/**
 * One voice turn → what to say and what to propose (spec 2.5–2.12). Pure: the page applies the confirmed action
 * (cart add/remove, service call, booking link, place order). Free questions go to the smart waiter (`ask_ai`).
 */
import type { Dialect } from "@/data/voiceTypes";
import { ALLERGENS, dietOf } from "@/modules/guest/waiter/dietary";
import { currencyWord, dialectInfo } from "./dialects";
import type { VoiceIntent } from "./intents";
import type { VoiceMenu } from "./menuMatch";
import { amountWords, qtyWords } from "./numbers";
import { orderReadback, speakableCategory, speechText, type ReadbackLine } from "./tts";

export type ServiceKind = "waiter" | "bill" | "water" | "napkins";

export type VoiceAction =
  | { kind: "add"; lines: { itemId: string; qty: number; modifierIds: string[]; notes: string }[] }
  | { kind: "remove"; itemId: string; qty: number | null }
  | { kind: "service"; type: ServiceKind }
  | { kind: "book"; party: number | null; when: string | null }
  | { kind: "place_order" };

export interface TurnResult {
  say: string;
  /** an order-changing proposal waiting for yes / no */
  pending?: { action: VoiceAction; prompt: string } | null;
  effect?: "stop" | "repeat" | "slower" | "faster" | "ask_ai" | "confirm" | "decline";
}

export interface RespondCtx {
  menu: VoiceMenu;
  dialect: Dialect;
  cart: ReadbackLine[];
  mode: "table" | "online";
  ordering: boolean;
  allowBooking: boolean;
  allowBill: boolean;
  serviceCalls: boolean;
  readPrices?: boolean;
  lastItemId?: string | null;
}

const nm = (n: { ar: string; en: string }, d: Dialect) => (d === "en" ? n.en || n.ar : n.ar || n.en);

export function respond(intent: VoiceIntent, c: RespondCtx): TurnResult {
  const P = dialectInfo(c.dialect).phrases;
  const en = c.dialect === "en";
  const item = (id: string) => c.menu.items.find((i) => i.id === id) ?? null;
  const cur = currencyWord(c.menu.currency, c.dialect);
  const noTable = en ? "That works from your table's QR code — ask the staff." : "الطلب ده بيشتغل من كود الترابيزة — اسأل الجرسون.";

  switch (intent.kind) {
    case "stop":
      return { say: "", effect: "stop" };
    case "repeat":
      return { say: "", effect: "repeat" };
    case "slower":
      return { say: en ? "Sure, slower." : "حاضر، هبطّأ.", effect: "slower" };
    case "faster":
      return { say: en ? "Sure, faster." : "حاضر، هسرّع.", effect: "faster" };
    case "yes":
      return { say: "", effect: "confirm" };
    case "no":
      return { say: P.cancelled, effect: "decline" };
    case "read_order": {
      if (!c.cart.length) return { say: en ? "Your order is empty so far. Tell me what you'd like." : "طلبك لسه فاضي. قولّي تحب تاكل إيه." };
      const text = orderReadback(c.cart, c.menu, c.dialect);
      if (c.mode === "table" && c.ordering) return { say: text, pending: { action: { kind: "place_order" }, prompt: text } };
      return { say: text.replace(P.confirmQ, "").trim() + (en ? " Tap checkout when you're ready." : " اضغط «كمّل الطلب» لما تكون جاهز.") };
    }
    case "read_category":
      return { say: speakableCategory(c.menu, intent.categoryId, { dialect: c.dialect, readPrices: c.readPrices }) };
    case "ask_price": {
      const i = item(intent.itemId);
      if (!i) return { say: P.didntGet };
      return { say: `${nm(i.name, c.dialect)} ${P.price(amountWords(i.price, c.dialect), cur)}.${i.available ? "" : " " + P.soldOut}` };
    }
    case "ask_ingredients": {
      const i = item(intent.itemId);
      if (!i) return { say: P.didntGet };
      const desc = nm(i.description, c.dialect);
      return { say: desc ? `${nm(i.name, c.dialect)}: ${desc}` : en ? `I don't have the ingredients of ${nm(i.name, c.dialect)} — ask your waiter.` : `مش عندي مكونات ${nm(i.name, c.dialect)} بالتفصيل — اسأل الجرسون.` };
    }
    case "ask_allergens": {
      const i = item(intent.itemId);
      if (!i) return { say: P.didntGet };
      const a = dietOf({ name: i.name, description: i.description, tags: i.tags }).allergens;
      const tail = en ? " Please confirm with the staff for severe allergies." : " لو الحساسية شديدة اتأكد من الجرسون.";
      if (!a.length) return { say: (en ? `Nothing in the description of ${nm(i.name, c.dialect)} points to a common allergen.` : `وصف ${nm(i.name, c.dialect)} مفيهوش حاجة من مسببات الحساسية المعروفة.`) + tail };
      return { say: `${nm(i.name, c.dialect)}: ${P.allergens(a.map((x) => ALLERGENS[x][en ? "en" : "ar"]).join(en ? ", " : "، "))}${tail}` };
    }
    case "add_item": {
      if (!c.ordering) return { say: en ? "Ordering from this page is off — your waiter will take it." : "الطلب من الصفحة دي مقفول — الجرسون هياخد طلبك." };
      const lines = intent.lines.filter((l) => item(l.itemId)?.available);
      const sold = intent.lines.filter((l) => item(l.itemId) && !item(l.itemId)!.available);
      if (!lines.length) return { say: sold.length ? `${nm(item(sold[0].itemId)!.name, c.dialect)} ${P.soldOut}` : P.didntGet };
      const said = lines.map((l) => `${qtyWords(l.qty, c.dialect)} ${nm(item(l.itemId)!.name, c.dialect)}${l.notes ? ` (${l.notes})` : ""}`).join(en ? ", " : " و");
      const prompt = speechText(`${en ? "Add" : "أضيف"} ${said}${en ? "?" : "؟"}${sold.length ? " " + `${nm(item(sold[0].itemId)!.name, c.dialect)} ${P.soldOut}` : ""}`, 600);
      return { say: prompt, pending: { action: { kind: "add", lines: lines.map(({ itemId, qty, modifierIds, notes }) => ({ itemId, qty, modifierIds, notes })) }, prompt } };
    }
    case "more_of_last": {
      const i = c.lastItemId ? item(c.lastItemId) : null;
      if (!i || !c.ordering) return { say: P.didntGet };
      const prompt = `${en ? "Add" : "أضيف"} ${qtyWords(intent.qty, c.dialect)} ${nm(i.name, c.dialect)} ${en ? "more?" : "كمان؟"}`;
      return { say: prompt, pending: { action: { kind: "add", lines: [{ itemId: i.id, qty: intent.qty, modifierIds: [], notes: "" }] }, prompt } };
    }
    case "remove_item": {
      const i = item(intent.itemId);
      if (!i || !c.cart.some((l) => l.itemId === intent.itemId)) return { say: en ? "That isn't in your order." : "الصنف ده مش في طلبك." };
      const prompt = `${en ? "Remove" : "أشيل"} ${intent.qty ? qtyWords(intent.qty, c.dialect) + " " : ""}${nm(i.name, c.dialect)}${en ? "?" : "؟"}`;
      return { say: prompt, pending: { action: { kind: "remove", itemId: i.id, qty: intent.qty }, prompt } };
    }
    case "call_waiter":
    case "water":
    case "napkins":
    case "request_bill": {
      if (c.mode !== "table" || !c.serviceCalls) return { say: noTable };
      if (intent.kind === "request_bill" && !c.allowBill) return { say: en ? "Please ask your waiter for the bill." : "اطلب الحساب من الجرسون لو سمحت." };
      const type: ServiceKind = intent.kind === "call_waiter" ? "waiter" : intent.kind === "request_bill" ? "bill" : intent.kind;
      const prompt =
        type === "waiter" ? (en ? "Call the waiter?" : "أنادي الجرسون؟") : type === "bill" ? (en ? "Ask for the bill?" : "أطلب الحساب؟") : type === "water" ? (en ? "Ask for water?" : "أطلب مية؟") : en ? "Ask for napkins?" : "أطلب مناديل؟";
      return { say: prompt, pending: { action: { kind: "service", type }, prompt } };
    }
    case "book_table": {
      if (!c.allowBooking) return { say: en ? "Booking by voice is off here — use the booking page." : "الحجز بالصوت مقفول هنا — احجز من صفحة الحجز." };
      if (!intent.party || !intent.when) return { say: P.bookingAsk };
      const prompt = en ? `Book a table for ${intent.party} ${intent.whenLabel ?? ""}?` : `أحجز ترابيزة لـ ${intent.party} ${intent.whenLabel ?? ""}؟`;
      return { say: prompt, pending: { action: { kind: "book", party: intent.party, when: intent.when }, prompt } };
    }
    case "question":
      return { say: "", effect: "ask_ai" };
  }
}

/** what to say once a proposal was confirmed */
export function doneText(a: VoiceAction, menu: VoiceMenu, d: Dialect): string {
  const P = dialectInfo(d).phrases;
  const en = d === "en";
  switch (a.kind) {
    case "add":
      return a.lines.map((l) => P.added(qtyWords(l.qty, d), nm(menu.items.find((i) => i.id === l.itemId)?.name ?? { ar: "", en: "" }, d))).join(" ");
    case "remove":
      return en ? "Removed." : "شلته.";
    case "service":
      return a.type === "bill" ? P.bill : a.type === "waiter" ? P.callWaiter : en ? "On its way." : "جاي حالًا.";
    case "book":
      return en ? "Opening the booking page with your details." : "بفتحلك صفحة الحجز بالتفاصيل دي.";
    case "place_order":
      return en ? "Sending your order to the kitchen." : "ببعت طلبك للمطبخ.";
  }
}
