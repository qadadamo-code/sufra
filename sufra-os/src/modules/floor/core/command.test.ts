import { describe, expect, it } from "vitest";
import { buildTurnModel, daypartOf, longSeated, occupancyForecast, predictFreeAt, predictStay, sizeOf } from "./predict";
import { assignmentOf, autoBalance, floorOrder, hull, lightestWaiter, linearPartition, moveTables, spread, waiterLoads } from "./sections";
import { comboSeatsFrom, quoteWait, rankForWalkIn, suggestCombos, zoneAccepts, type Candidate, type HostContext } from "./host";
import { banquetRows, patchesFor, templateForDate, unitSeats } from "./templates";
import { cleanOrder, cleanState, CLEAN_STEPS } from "./cleaning";
import { coversByHour, turnBySize, utilization, waiterFloorStats, type ClosedVisit } from "./reports";

const DINNER = 20 * 60;
const LUNCH = 13 * 60;
const v = (guests: number, dur: number, dayMinute = DINNER) => ({ openedAt: 1000, closedAt: 1000 + dur, guests, dayMinute });

describe("turn-time prediction", () => {
  it("buckets dayparts and party sizes", () => {
    expect(daypartOf(9 * 60)).toBe("morning");
    expect(daypartOf(LUNCH)).toBe("lunch");
    expect(daypartOf(17 * 60)).toBe("afternoon");
    expect(daypartOf(DINNER)).toBe("dinner");
    expect(daypartOf(23 * 60 + 30)).toBe("late");
    expect(daypartOf(-60)).toBe("late");
    expect([1, 2, 3, 5, 9].map(sizeOf)).toEqual(["2", "2", "4", "6", "8+"]);
  });

  it("falls back to the default stay without history", () => {
    expect(predictStay(null, 2, DINNER)).toBe(75);
    expect(predictStay(buildTurnModel([]), 4, DINNER)).toBe(90);
  });

  it("learns from history by size × daypart, blended with the prior", () => {
    const m = buildTurnModel([...Array.from({ length: 12 }, () => v(2, 50, LUNCH)), ...Array.from({ length: 12 }, () => v(2, 100, DINNER))]);
    const lunch = predictStay(m, 2, LUNCH);
    const dinner = predictStay(m, 2, DINNER);
    expect(lunch).toBeLessThan(65);
    expect(lunch).toBeGreaterThan(50);
    expect(dinner).toBeGreaterThan(90);
    // unseen daypart for that size → the size bucket overall
    const afternoon = predictStay(m, 2, 17 * 60);
    expect(afternoon).toBeGreaterThan(lunch);
    expect(afternoon).toBeLessThan(dinner);
  });

  it("ignores blips and forgotten checks", () => {
    const m = buildTurnModel([v(2, 2), v(2, 600), v(2, 60)]);
    expect(m.count).toBe(1);
  });

  it("predicts the free time from progress", () => {
    const seated = { openedAt: 0, guests: 2, dayMinute: DINNER };
    // just sat: free at the stay
    expect(predictFreeAt(null, seated, 10)).toBe(75);
    // asked for the bill: within 10 minutes
    expect(predictFreeAt(null, seated, 30, { billRequested: true })).toBe(40);
    // everything served early on: no later than ~30 min from now
    expect(predictFreeAt(null, seated, 20, { total: 4, served: 4 })).toBeLessThanOrEqual(50);
    // courses still held: at least 20 min per course
    expect(predictFreeAt(null, seated, 70, { total: 6, served: 3, held: 3 })).toBeGreaterThanOrEqual(90);
    // overstayed: soon, but never now
    expect(predictFreeAt(null, seated, 200)).toBe(205);
  });

  it("forecasts occupancy for the next hours", () => {
    const tables = [1, 2, 3, 4].map((i) => ({ id: `t${i}`, capacity: 4 }));
    const f = occupancyForecast(
      {
        tables,
        seated: [
          { tableIds: ["t1"], guests: 3, freeAt: 30 },
          { tableIds: ["t2"], guests: 2, freeAt: 100 },
        ],
        bookings: [{ start: 60, duration: 90, party: 4, tableIds: ["t3"] }],
        waiting: [2],
      },
      0,
      120,
      30,
    );
    expect(f.map((s) => s.at)).toEqual([0, 30, 60, 90, 120]);
    expect(f[0].busyTables).toBe(2);
    expect(f[0].covers).toBe(5);
    // t1 freed at 30 → the waiting pair sits there
    expect(f[1].covers).toBe(4);
    expect(f[2].arrivals).toBe(4);
    expect(f[2].busyTables).toBe(3);
    expect(f[4].pct).toBe(25); // only the booking on t3 is left
  });

  it("flags long stays past prediction (and past the zone max)", () => {
    const xs = longSeated(
      [
        { tableId: "a", openedAt: 0, guests: 2, dayMinute: DINNER },
        { tableId: "b", openedAt: 0, guests: 6, dayMinute: DINNER },
        { tableId: "c", openedAt: 0, guests: 6, dayMinute: DINNER, maxStay: 60 },
      ],
      null,
      100,
    );
    expect(xs).toEqual([
      { tableId: "c", over: 40 },
      { tableId: "a", over: 25 },
    ]);
  });
});

describe("sections & auto-balance", () => {
  it("splits a list into even contiguous runs", () => {
    expect(linearPartition([4, 4, 4, 4], 2)).toEqual([[0, 1], [2, 3]]);
    const runs = linearPartition([2, 2, 2, 6, 2, 2], 3);
    const sums = runs.map((r) => r.reduce((s, i) => s + [2, 2, 2, 6, 2, 2][i], 0));
    expect(Math.max(...sums)).toBe(6);
    expect(runs.flat()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(linearPartition([3], 3)).toEqual([[0], [], []]);
    expect(linearPartition([], 2)).toEqual([[], []]);
  });

  it("walks the floor in serpentine rows, zone by zone", () => {
    const t = (id: string, zoneId: string, x: number, y: number) => ({ id, zoneId, x, y, capacity: 4 });
    const order = floorOrder([t("b", "z1", 500, 100), t("a", "z1", 100, 100), t("d", "z1", 100, 500), t("c", "z1", 500, 500), t("e", "z2", 0, 0)], ["z1", "z2"]);
    expect(order.map((x) => x.id)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("balances seats between waiters with neighbouring tables", () => {
    const tables = Array.from({ length: 12 }, (_, i) => ({ id: `t${i + 1}`, zoneId: i < 8 ? "hall" : "terrace", x: (i % 4) * 200, y: Math.floor(i / 4) * 300, capacity: i % 3 === 0 ? 6 : 4 }));
    const out = autoBalance(tables, ["w1", "w2", "w3"], { zoneOrder: ["hall", "terrace"] });
    const seats = [...out.values()].map((ids) => ids.reduce((s, id) => s + tables.find((t) => t.id === id)!.capacity, 0));
    expect([...out.values()].flat().sort()).toEqual(tables.map((t) => t.id).sort());
    expect(spread(seats)).toBeLessThanOrEqual(6);
    // runs are contiguous in floor order, so the first waiter starts at the first table
    expect(out.get("w1")![0]).toBe("t1");
  });

  it("can balance on live covers instead of seats", () => {
    const tables = ["a", "b", "c", "d"].map((id, i) => ({ id, zoneId: "z", x: i * 200, y: 0, capacity: 4 }));
    const covers: Record<string, number> = { a: 8, b: 1, c: 1, d: 1 };
    const out = autoBalance(tables, ["w1", "w2"], { weight: (t) => covers[t.id] });
    expect(out.get("w1")).toEqual(["a"]);
    expect(out.get("w2")).toEqual(["b", "c", "d"]);
  });

  it("maps tables to the waiter on shift, a half-day shift winning over all-day", () => {
    const sections = [
      { id: "s1", tableIds: ["t1", "t2"] },
      { id: "s2", tableIds: ["t3"] },
    ];
    const shifts = [
      { sectionId: "s1", waiterId: "w1", shift: "all" as const },
      { sectionId: "s1", waiterId: "w2", shift: "pm" as const },
      { sectionId: "s2", waiterId: "w3", shift: "am" as const },
    ];
    expect(Object.fromEntries(assignmentOf(sections, shifts, "am"))).toEqual({ t1: "w1", t2: "w1", t3: "w3" });
    expect(Object.fromEntries(assignmentOf(sections, shifts, "pm"))).toEqual({ t1: "w2", t2: "w2" });
  });

  it("counts each waiter's load and finds the lightest", () => {
    const assign = new Map([["t1", "w1"], ["t2", "w1"], ["t3", "w2"]]);
    const loads = waiterLoads(["w1", "w2", "w3"], assign, [
      { tableId: "t1", guests: 4, spend: 100, open: true },
      { tableId: "t2", guests: 2, spend: 50, open: true },
      { tableId: "t3", guests: 2, spend: 70, open: true, waiterId: "w3" },
      { tableId: "t3", guests: 9, spend: 0, open: false },
    ]);
    const by = Object.fromEntries(loads.map((l) => [l.waiterId, l]));
    expect(by.w1).toMatchObject({ tables: 2, activeTables: 2, covers: 6, spend: 150 });
    expect(by.w2).toMatchObject({ tables: 1, activeTables: 0, covers: 0 });
    expect(by.w3).toMatchObject({ activeTables: 1, covers: 2 });
    expect(lightestWaiter(loads)).toBe("w2");
  });

  it("moves tables between sections without duplicates", () => {
    const s = moveTables([{ id: "a", tableIds: ["1", "2"] }, { id: "b", tableIds: ["3"] }], ["2"], "b");
    expect(s).toEqual([{ id: "a", tableIds: ["1"] }, { id: "b", tableIds: ["3", "2"] }]);
  });

  it("draws a convex hull", () => {
    const h = hull([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 10 }, { x: 0, y: 10 }]);
    expect(h).toHaveLength(4);
    expect(h).not.toContainEqual({ x: 5, y: 5 });
  });
});

describe("combos & host stand", () => {
  const combos = [
    { id: "c1", name: "5+6", tableIds: ["t5", "t6"], seats: 10 },
    { id: "c2", name: "11+12", tableIds: ["t11", "t12"], seats: 6 },
    { id: "c3", name: "1+2+3", tableIds: ["t1", "t2", "t3"], seats: 12 },
  ];
  it("suggests free combos that fit, least waste first", () => {
    expect(suggestCombos(9, combos, () => true).map((x) => x.combo.id)).toEqual(["c1", "c3"]);
    expect(suggestCombos(9, combos, (id) => id !== "t6").map((x) => x.combo.id)).toEqual(["c3"]);
    expect(suggestCombos(6, combos, () => true)[0].combo.id).toBe("c2");
    // 2 guests at a 10-seat combo is a waste
    expect(suggestCombos(2, combos, () => true)).toEqual([]);
    expect(comboSeatsFrom([6, 6])).toBe(10);
  });

  it("applies zone capacity rules", () => {
    expect(zoneAccepts({ closed: true }, 2, 0)).toEqual({ ok: false, reason: "closed" });
    expect(zoneAccepts({ rules: { minParty: 6 } }, 2, 0)).toEqual({ ok: false, reason: "too_small" });
    expect(zoneAccepts({ rules: { maxParty: 4 } }, 6, 0)).toEqual({ ok: false, reason: "too_big" });
    expect(zoneAccepts({ rules: { maxCovers: 20 } }, 4, 18)).toEqual({ ok: false, reason: "full" });
    expect(zoneAccepts({ rules: { maxCovers: 20 } }, 2, 18).ok).toBe(true);
    expect(zoneAccepts(null, 50, 999).ok).toBe(true);
  });

  const ctx = (o: Partial<HostContext> = {}): HostContext => ({ party: 4, stay: 90, loads: new Map([["w1", 12], ["w2", 2]]), zones: new Map(), zoneCovers: new Map(), ...o });
  const c = (id: string, o: Partial<Candidate> = {}): Candidate => ({ tableIds: [id], capacity: 4, zoneId: "hall", waiterId: "w1", freeIn: 0, bookingIn: null, ...o });

  it("ranks walk-in tables: fit, free now, lightest section", () => {
    const r = rankForWalkIn([c("busy-section"), c("light", { waiterId: "w2" }), c("big", { capacity: 8 }), c("small", { capacity: 2 })], ctx());
    expect(r[0].tableIds).toEqual(["light"]);
    expect(r[0].reasons).toContain("light");
    expect(r.map((x) => x.tableIds[0])).not.toContain("small");
  });

  it("skips tables with a booking soon, closed zones and long waits", () => {
    const r = rankForWalkIn(
      [c("booked", { bookingIn: 60 }), c("vip", { zoneId: "vip" }), c("later", { freeIn: 120 }), c("soon", { freeIn: 15 })],
      ctx({ zones: new Map([["vip", { rules: { minParty: 8 } }]]) }),
    );
    expect(r.map((x) => x.tableIds[0])).toEqual(["soon"]);
    expect(r[0].reasons).toContain("soon");
  });

  it("quotes waits honestly with the queue ahead", () => {
    const tables = [
      { capacity: 4, freeIn: 0 },
      { capacity: 4, freeIn: 20 },
      { capacity: 2, freeIn: 5 },
    ];
    expect(quoteWait(4, tables)).toBe(0);
    expect(quoteWait(4, tables, [4])).toBe(30);
    expect(quoteWait(2, tables, [4, 4])).toBe(15);
    expect(quoteWait(10, tables)).toBeNull();
  });
});

describe("layout templates & banquet", () => {
  const t = (id: string, x: number, active = true) => ({ id, zoneId: "z", x, y: 0, w: 80, h: 80, rotation: 0, shape: "square" as const, active, seatsOverride: null });
  it("diffs the current floor against a template", () => {
    const p = patchesFor([t("a", 0), t("b", 100), t("c", 200)], { tables: [t("a", 0), t("b", 150), t("c", 200, false), t("gone", 5)] });
    expect(p).toEqual([
      { id: "b", patch: { x: 150 } },
      { id: "c", patch: { active: false } },
    ]);
  });

  it("picks the template for a date (date beats weekday)", () => {
    const tpls = [
      { id: "wk", weekdays: [0, 1, 2, 3], dates: [] as string[] },
      { id: "we", weekdays: [4, 5, 6], dates: [] as string[] },
      { id: "ev", weekdays: [] as number[], dates: ["2026-12-24"] },
    ];
    expect(templateForDate(tpls, new Date(2026, 11, 20))!.id).toBe("wk"); // Sunday
    expect(templateForDate(tpls, new Date(2026, 11, 25))!.id).toBe("we"); // Friday
    expect(templateForDate(tpls, new Date(2026, 11, 24))!.id).toBe("ev");
    expect(templateForDate([], new Date())).toBeNull();
  });

  it("lays out banquet rows that seat the guests and fit the room", () => {
    const zone = { width: 1600, height: 1100 };
    const rows = banquetRows({ zone, guests: 40 });
    expect(rows.length * unitSeats({ w: 180, h: 80 })).toBeGreaterThanOrEqual(40);
    for (const r of rows) {
      expect(r.x - r.w / 2).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w / 2).toBeLessThanOrEqual(zone.width);
      expect(r.y + r.h / 2).toBeLessThanOrEqual(zone.height);
    }
    // units in a row touch end to end
    const row = rows.filter((r) => r.y === rows[0].y).sort((a, b) => a.x - b.x);
    expect(row[1].x - row[0].x).toBe(180);
  });
});

describe("cleaning & reports", () => {
  it("tracks a busser task", () => {
    const now = Date.parse("2026-12-09T20:10:00Z");
    const s = cleanState({ status: "doing", checklist: { clear: true, wipe: true }, startedAt: "2026-12-09T20:07:00Z" }, Date.parse("2026-12-09T20:00:00Z"), now);
    expect(s).toMatchObject({ waited: 10, working: 3, late: true, done: 2, total: CLEAN_STEPS.length, complete: false });
    expect(cleanState(null, null, now)).toMatchObject({ waited: 0, working: null, late: false });
    expect(cleanOrder([{ id: "a", waited: 2, bookingIn: null }, { id: "b", waited: 9, bookingIn: null }, { id: "c", waited: 1, bookingIn: 20 }]).map((x) => x.id)).toEqual(["c", "b", "a"]);
  });

  const visit = (o: Partial<ClosedVisit>): ClosedVisit => ({ tableIds: ["t1"], zoneId: "hall", waiterId: "w1", openedAt: 0, closedAt: 60, guests: 2, total: 1000, dayMinute: DINNER, ...o });
  it("reports covers by hour, turn by size, utilization and waiter stats", () => {
    const vs = [visit({}), visit({ guests: 4, closedAt: 90, zoneId: "terrace" }), visit({ waiterId: "w2", openedAt: 60, closedAt: 120, dayMinute: LUNCH, total: 3000 })];
    const h = coversByHour(vs);
    expect(h[20].covers).toBe(6);
    expect(h[20].byZone.get("terrace")).toBe(4);
    expect(h[13].covers).toBe(2);
    const t = turnBySize(vs);
    expect(t.find((x) => x.bucket === "2")).toMatchObject({ avg: 60, count: 2 });
    expect(t.find((x) => x.bucket === "4")).toMatchObject({ avg: 90, count: 1 });
    const u = utilization(vs, [{ id: "t1", capacity: 4 }, { id: "t2", capacity: 2 }], 0, 240);
    expect(u[0].pct).toBe(50); // busy 0–120 of 240
    expect(u[0].turns).toBe(3);
    expect(u[1].pct).toBe(0);
    const w = waiterFloorStats(vs, [{ waiterId: "w1", createdAt: 0, ackAt: 2 }, { waiterId: "w1", createdAt: 10, ackAt: 14 }]);
    expect(w[0]).toMatchObject({ waiterId: "w2", sales: 3000 });
    expect(w.find((x) => x.waiterId === "w1")).toMatchObject({ tables: 2, covers: 6, avgTurn: 75, response: 3 });
  });
});
