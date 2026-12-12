import { describe, expect, it } from "vitest";
import { inQuiet, kitchenAlerts, ticketAges } from "./kitchenAlerts";

const now = new Date(2026, 11, 12, 20, 0, 0);
const ago = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
const cfg = { lateMin: 15, rushThreshold: 3, repeatMin: 5, quietFrom: "", quietTo: "" };

describe("kitchen voice alerts", () => {
  const orders = [
    { id: "o1", number: 12, status: "sent" },
    { id: "o2", number: 13, status: "sent" },
    { id: "o3", number: 14, status: "ready" },
  ];
  const items = [
    { orderId: "o1", status: "preparing", firedAt: ago(18) },
    { orderId: "o2", status: "sent", firedAt: ago(4) },
    { orderId: "o3", status: "ready", firedAt: ago(30) },
  ];
  it("ages only live tickets", () => {
    const a = ticketAges(orders, items, now.getTime());
    expect(a.map((x) => [x.order.number, x.minutes])).toEqual([[12, 18], [13, 4]]);
  });
  it("says late tickets once per repeat bucket", () => {
    const r1 = kitchenAlerts(orders, items, now, cfg, "eg", new Set());
    expect(r1.alerts).toHaveLength(1);
    expect(r1.alerts[0].text).toBe("طلب رقم 12 متأخر 18 دقيقة.");
    const r2 = kitchenAlerts(orders, items, now, cfg, "eg", new Set([r1.alerts[0].key]));
    expect(r2.alerts).toHaveLength(0);
    const later = new Date(now.getTime() + 3 * 60_000);
    expect(kitchenAlerts(orders, items, later, cfg, "eg", new Set([r1.alerts[0].key])).alerts).toHaveLength(1);
  });
  it("rush with hysteresis", () => {
    const many = Array.from({ length: 4 }, (_, i) => ({ id: `r${i}`, number: 20 + i, status: "sent" }));
    const its = many.map((o) => ({ orderId: o.id, status: "sent", firedAt: ago(2) }));
    const r = kitchenAlerts(many, its, now, cfg, "en", new Set());
    expect(r.rush.on).toBe(true);
    expect(r.alerts.find((a) => a.kind === "rush")?.text).toMatch(/Rush! 4 new orders/);
    // still 2 → stays on (3-2=1 needed to turn off)
    expect(kitchenAlerts(many.slice(0, 2), its.slice(0, 2), now, cfg, "en", new Set(), r.rush).rush.on).toBe(true);
    expect(kitchenAlerts(many.slice(0, 1), its.slice(0, 1), now, cfg, "en", new Set(), r.rush).rush.on).toBe(false);
  });
  it("quiet hours (also across midnight)", () => {
    expect(inQuiet(new Date(2026, 0, 1, 23, 30), "23:00", "06:00")).toBe(true);
    expect(inQuiet(new Date(2026, 0, 1, 5, 0), "23:00", "06:00")).toBe(true);
    expect(inQuiet(new Date(2026, 0, 1, 12, 0), "23:00", "06:00")).toBe(false);
    expect(kitchenAlerts(orders, items, now, { ...cfg, quietFrom: "19:00", quietTo: "21:00" }, "eg", new Set()).alerts).toEqual([]);
  });
});
