import { describe, expect, it } from "vitest";
import { DEFAULT_GUEST_SETTINGS } from "../../data/guestTypes";
import { bookingNote, confirmationText, depositQuote, icsFor, isPeak, OCCASIONS, occasionsFor, reminderTimes, waNumber, whatsappLink } from "./bookingExtras";

const B = { ...DEFAULT_GUEST_SETTINGS.booking, deposit: "large_parties" as const, depositMinParty: 6, depositPerGuest: 100, refundHours: 24 };

describe("public booking extras", () => {
  it("deposits: none for small parties, per-guest for large ones, refund window before the slot", () => {
    const at = new Date("2026-12-15T18:00:00Z");
    expect(depositQuote(B, 4, at).amount).toBe(0);
    const q = depositQuote(B, 6, at);
    expect(q.amount).toBe(600);
    expect(q.refundUntil?.toISOString()).toBe("2026-12-14T18:00:00.000Z");
  });
  it("peak uses Cairo time", () => {
    const s = { ...B, peakDays: [4], peakFromHour: 19 };
    expect(isPeak(s, new Date("2026-12-10T17:30:00Z"))).toBe(true); // Thu 19:30 Cairo
    expect(isPeak(s, new Date("2026-12-10T16:30:00Z"))).toBe(false); // Thu 18:30 Cairo
  });
  it("WhatsApp click-to-chat: Egyptian numbers, Arabic digits, landlines, junk", () => {
    expect(waNumber("0100 123 4567")).toBe("201001234567");
    expect(waNumber("٠١٠٠١٢٣٤٥٦٧")).toBe("201001234567");
    expect(waNumber("+20 100 123 4567")).toBe("201001234567");
    expect(waNumber("0227351234")).toBe("20227351234");
    expect(waNumber("abc")).toBeNull();
    const link = whatsappLink("01001234567", confirmationText({ restaurant: "سفرة", when: "الخميس 8:00", party: 4, name: "منى", occasion: OCCASIONS.birthday!, lang: "ar" }));
    expect(link).toMatch(/^https:\/\/wa\.me\/201001234567\?text=/);
    expect(decodeURIComponent(link!.split("text=")[1]!)).toContain("عيد ميلاد");
    expect(whatsappLink(null, "x")).toBeNull();
  });
  it("occasions + note, reminders in the future only, ics", () => {
    expect(occasionsFor({ ...B, occasions: ["birthday", "custom"] }).map((o) => o.id)).toEqual(["birthday", "custom"]);
    expect(bookingNote(OCCASIONS.anniversary!, " window please ")).toBe("💍 عيد جواز · Anniversary — window please");
    const start = new Date("2026-12-20T18:00:00Z");
    expect(reminderTimes(start, [2, 24, 24, 0], new Date("2026-12-20T00:00:00Z")).map((d) => d.toISOString())).toEqual(["2026-12-20T16:00:00.000Z"]);
    const ics = icsFor({ title: "Dinner, Sufra", startsAt: start, minutes: 90, location: "Zamalek", id: "r1" });
    expect(ics).toContain("DTSTART:20261220T180000Z");
    expect(ics).toContain("SUMMARY:Dinner\\, Sufra");
  });
});
