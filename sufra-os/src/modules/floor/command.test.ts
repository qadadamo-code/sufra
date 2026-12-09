import { describe, expect, it } from "vitest";
import { buildSeed, staffId } from "@/data/seed";
import { seedId } from "@/lib/id";
import { deriveCommand, localDay, matchesFilter, zoneKindOf, type CommandRows } from "./command";
import { deriveFloor } from "./model";

const tid = (n: number) => seedId(`sufra-zamalek:table:${n}`);

describe("floor command center on the demo restaurant", () => {
  const now = new Date();
  const { data } = buildSeed(now);
  const zones = data.zones.filter((z) => data.tables.some((t) => t.zoneId === z.id));
  const tables = data.tables.filter((t) => zones.some((z) => z.id === t.zoneId));
  const checks = data.checks.filter((c) => c.status === "open" || c.status === "bill_requested");
  const orders = data.orders.filter((o) => ["open", "sent", "ready", "served"].includes(o.status));
  const view = deriveFloor({ zones, tables, decor: data.floorDecor, links: data.tableLinks, checks, orders, reservations: data.reservations, calls: data.serviceCalls.filter((c) => c.status === "open" || c.status === "ack"), members: data.memberships, now: now.getTime() });
  const rows: CommandRows = {
    sections: data.floorSections,
    shifts: data.sectionShifts.filter((s) => s.day === localDay(now)),
    shiftsAll: data.sectionShifts,
    combos: data.tableCombos,
    templates: data.floorTemplates,
    busser: [],
    history: data.checks.filter((c) => c.status === "paid"),
    hallCalls: [],
    customers: data.customers,
    day: localDay(now),
  };
  const cmd = deriveCommand({ view, tables, zones, checks, orders, items: data.orderItems.filter((i) => orders.some((o) => o.id === i.orderId)), reservations: data.reservations, waiting: [], members: data.memberships, rows, now: now.getTime() });

  it("knows every table, its section and today's waiter", () => {
    for (const t of tables) expect(cmd.intel.has(t.id)).toBe(true);
    expect(cmd.intel.get(tid(1))!.assignedWaiterId).toBe(staffId("waiter1"));
    expect(cmd.intel.get(tid(5))!.assignedWaiterId).toBe(staffId("waiter2"));
    expect(cmd.intel.get(tid(10))!.sectionColor).toBeTruthy();
  });

  it("predicts a free time for seated tables only", () => {
    for (const tv of view.tables.values()) {
      const i = cmd.intel.get(tv.table.id)!;
      if (tv.check) expect(i.freeAt).toBeGreaterThan(now.getTime() / 60000);
      else expect(i.freeAt).toBeNull();
    }
  });

  it("flags what needs attention and counts the waiters' load", () => {
    expect(cmd.intel.get(tid(10))!.attention).toContain("dirty");
    expect(cmd.attentionCount).toBeGreaterThan(0);
    const w1 = cmd.loads.find((l) => l.waiterId === staffId("waiter1"))!;
    expect(w1.tables).toBeGreaterThanOrEqual(4);
    expect(cmd.forecast).toHaveLength(13);
  });

  it("filters my section / needs attention", () => {
    const tv = view.tables.get(tid(1))!;
    expect(matchesFilter("mine", tv, cmd.intel.get(tid(1)), staffId("waiter1"))).toBe(true);
    expect(matchesFilter("mine", tv, cmd.intel.get(tid(1)), staffId("waiter3"))).toBe(false);
    expect(matchesFilter("attention", view.tables.get(tid(10))!, cmd.intel.get(tid(10)), null)).toBe(true);
  });

  it("guesses a zone's kind from its name", () => {
    expect(zoneKindOf({ name: { ar: "التراس", en: "Terrace" } })).toBe("terrace");
    expect(zoneKindOf({ name: { ar: "الروف", en: "Rooftop" } })).toBe("rooftop");
    expect(zoneKindOf({ name: { ar: "الصالة", en: "Main hall" } })).toBe("indoor");
    expect(zoneKindOf({ name: { ar: "x", en: "x" }, kind: "vip" })).toBe("vip");
  });
});
