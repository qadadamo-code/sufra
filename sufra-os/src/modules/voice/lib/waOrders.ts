/**
 * Orders and bookings that arrive as WhatsApp text (spec 4.8, 4.9). Parsed here (pure), confirmed by a cashier, then
 * opened through the POS ticket functions (pos/ops.openTicket + addLine) so they behave like any order.
 */
import { norm } from "@/lib/arabic";
import { parseDictation, type DictLine } from "./dictation";
import { parseWhen, partyOf } from "./intents";
import type { VoiceMenu } from "./menuMatch";

export interface WaOrderDraft {
  mode: "delivery" | "takeaway" | null;
  address: string | null;
  lines: DictLine[];
  unknown: string[];
  /** what to ask the customer before the order can go */
  missing: ("items" | "address" | "mode")[];
  /** a reply to send back that reads the order and asks for what is missing */
  reply: string;
}

const DELIVERY = ["توصيل", "دليفري", "ديليفري", "ابعت", "ابعتلي", "ابعتهولي", "يوصل", "على العنوان", "deliver", "delivery", "send to"];
const TAKEAWAY = ["تيك اواي", "تيك أواي", "هاجي اخده", "هعدي اخده", "استلام", "هستلم", "takeaway", "take away", "pickup", "pick up", "collect"];
const ADDRESS = /(?:العنوان|عنواني|عنوان|على|في|address|to)\s*[:：-]?\s*((?:شارع|ش|عماره|عمارة|برج|مدينه|مدينة|التجمع|الزمالك|المعادي|مصر الجديده|مصر الجديدة|مدينة نصر|المهندسين|الدقي|street|st|building|apt|flat)[^\n،,]*(?:[،,][^\n]*)?)/i;

const has = (t: string, ws: string[]) => ws.some((w) => ` ${t} `.includes(` ${norm(w)} `) || (norm(w).includes(" ") && t.includes(norm(w))));

export function parseWaOrder(text: string, menu: VoiceMenu): WaOrderDraft {
  const t = norm(text);
  const mode = has(t, TAKEAWAY) ? "takeaway" : has(t, DELIVERY) || ADDRESS.test(text) ? "delivery" : null;
  const addr = ADDRESS.exec(text)?.[1]?.trim() ?? null;
  // the address words must not be read as items
  const body = addr ? text.replace(addr, " ") : text;
  const d = parseDictation(body, menu);
  const missing: WaOrderDraft["missing"] = [];
  if (!d.lines.length) missing.push("items");
  if (!mode) missing.push("mode");
  else if (mode === "delivery" && !addr) missing.push("address");
  const names = d.lines.map((l) => {
    const it = menu.items.find((i) => i.id === l.itemId)!;
    return `${l.qty}× ${it.name.ar}${l.notes ? ` (${l.notes})` : ""}`;
  });
  const total = d.lines.reduce((a, l) => {
    const it = menu.items.find((i) => i.id === l.itemId)!;
    const mods = l.modifierIds.reduce((s, id) => s + (menu.modifiers.find((m) => m.id === id)?.price ?? 0), 0);
    return a + (it.price + mods) * l.qty;
  }, 0);
  const ask = missing.includes("items") ? "ممكن تقولنا تحب تطلب إيه؟" : missing.includes("mode") ? "توصيل ولا هتعدي تاخده؟" : missing.includes("address") ? "ابعتلنا العنوان بالتفصيل لو سمحت." : "نأكد الطلب؟ رد بـ «أيوه».";
  const reply = names.length ? `طلبك: ${names.join("، ")} — المجموع تقريبًا ${Math.round(total)} ${menu.currency === "SAR" ? "ريال" : "جنيه"}. ${ask}` : ask;
  return { mode, address: addr, lines: d.lines, unknown: d.unknown, missing, reply };
}

export interface WaBookingDraft {
  party: number | null;
  startsAt: string | null;
  label: string | null;
  missing: ("party" | "time")[];
}

/** Only when the message is about a booking (else null). */
export function parseWaBooking(text: string, now: Date): WaBookingDraft | null {
  const t = norm(text);
  if (!has(t, ["احجز", "حجز", "نحجز", "ترابيزه", "طاوله", "book", "reserve", "reservation", "table for"])) return null;
  const party = partyOf(text);
  const when = parseWhen(text, now);
  const missing: WaBookingDraft["missing"] = [];
  if (!party) missing.push("party");
  if (!when) missing.push("time");
  return { party, startsAt: when?.iso ?? null, label: when?.label ?? null, missing };
}

/** "WA-" + last 6 of the conversation id + minutes stamp: the order's external ref so finance/reports can tell the channel */
export const waExternalRef = (conversationId: string, at: Date) => `WA-${conversationId.replace(/-/g, "").slice(-6).toUpperCase()}-${String(at.getHours()).padStart(2, "0")}${String(at.getMinutes()).padStart(2, "0")}`;
