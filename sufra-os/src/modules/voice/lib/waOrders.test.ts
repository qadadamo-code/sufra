import { describe, expect, it } from "vitest";
import { parseWaBooking, parseWaOrder, waExternalRef } from "./waOrders";
import { MENU } from "./testMenu";

const now = new Date(2026, 11, 12, 18, 0, 0);

describe("WhatsApp orders and bookings", () => {
  it("parses a delivery order with an address", () => {
    const d = parseWaOrder("عايز ٢ كشري وواحد بيبسي توصيل، العنوان: شارع ٩ المعادي عمارة ١٢", MENU);
    expect(d.mode).toBe("delivery");
    expect(d.address).toMatch(/شارع/);
    expect(d.lines.map((l) => [l.itemId, l.qty])).toEqual([["i-koshary", 2], ["i-pepsi", 1]]);
    expect(d.missing).toEqual([]);
    expect(d.reply).toContain("المجموع تقريبًا 175");
  });
  it("asks for what is missing", () => {
    expect(parseWaOrder("عايز كشري توصيل", MENU).missing).toEqual(["address"]);
    expect(parseWaOrder("عايز كشري", MENU).missing).toEqual(["mode"]);
    expect(parseWaOrder("takeaway please", MENU).missing).toEqual(["items"]);
    expect(parseWaOrder("هعدي اخده، 1 كفتة مشوية", MENU).mode).toBe("takeaway");
  });
  it("bookings", () => {
    const b = parseWaBooking("ممكن احجز ترابيزة لـ 6 النهارده الساعة 9 بالليل", now)!;
    expect(b.party).toBe(6);
    expect(new Date(b.startsAt!).getHours()).toBe(21);
    expect(b.missing).toEqual([]);
    expect(parseWaBooking("عايز احجز", now)!.missing).toEqual(["party", "time"]);
    expect(parseWaBooking("عايز كشري", now)).toBeNull();
  });
  it("external ref marks the WhatsApp channel", () => {
    expect(waExternalRef("abc-123-def456", new Date(2026, 0, 1, 9, 5))).toBe("WA-DEF456-0905");
  });
});
