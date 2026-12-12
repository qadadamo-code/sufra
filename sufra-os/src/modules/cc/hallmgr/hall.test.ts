import { describe, expect, it } from "vitest";
import type { HallTable } from "@/data/branchTypes";
import { major } from "@/lib/money";
import { DEFAULT_SETTINGS, mergeSettings } from "../branches/settings";
import {
  align, autoNumber, balanceSections, canMerge, canMove, canMoveParty, canWaitMove, crowded, deriveState, distribute, HALL_STATES, hallKpis, isNoShow, nextStates, notifyLink,
  quoteWait, readyMessage, seatSuggestions, snap, splitPlan, stateAlerts, toTableStatus, waiterLoads,
} from "./hall";

const S = DEFAULT_SETTINGS;
const NOW = Date.parse("2026-12-12T20:00:00Z");
const min = (m: number) => NOW - m * 60_000;
const t = (id: string, x: Partial<HallTable> = {}): HallTable => ({ id, label: id, seats: 4, minSeats: 1, zoneId: "z1", sectionId: null, waiterId: "w1", state: "free", since: min(0), seatedAt: null, party: 0, total: 0, tags: [], x: 0, y: 0, w: 80, h: 80, ...x });

describe("state machine", () => {
  it("has the nine states", () => expect(HALL_STATES.map((s) => s.id)).toEqual(["free", "reserved", "seated", "ordered", "eating", "bill", "paid", "dirty", "blocked"]));
  it("allows the service flow by the right roles", () => {
    expect(canMove("free", "seated", "waiter")).toBe(true);
    expect(canMove("seated", "ordered", "waiter")).toBe(true);
    expect(canMove("bill", "paid", "cashier")).toBe(true);
    expect(canMove("paid", "dirty", "cashier")).toBe(true);
    expect(canMove("dirty", "free", "waiter")).toBe(true);
    expect(canMove("free", "blocked", "waiter")).toBe(false);
    expect(canMove("free", "blocked", "owner")).toBe(true);
    expect(canMove("free", "paid", "manager")).toBe(false);
    expect(canMove("free", "seated", "kitchen")).toBe(false);
    expect(nextStates("dirty")).toEqual(["free"]);
    expect(toTableStatus("eating")).toBe("ordered");
    expect(toTableStatus("paid")).toBe("bill");
  });
  it("derives eating and paid from the check and the marks", () => {
    expect(deriveState({ status: "ordered", statusSince: "2026-12-12T19:00:00Z" }, null, true, null)).toBe("eating");
    expect(deriveState({ status: "ordered", statusSince: null }, { status: "open", paid: major(500), total: major(500) }, false, null)).toBe("paid");
    expect(deriveState({ status: "ordered", statusSince: "2026-12-12T19:00:00Z" }, null, false, { state: "eating", at: "2026-12-12T19:30:00Z" })).toBe("eating");
    // a mark older than the table's status is stale
    expect(deriveState({ status: "seated", statusSince: "2026-12-12T19:40:00Z" }, null, false, { state: "eating", at: "2026-12-12T19:30:00Z" })).toBe("seated");
  });
});

describe("timers & alerts", () => {
  it("flags tables stuck in a state and parties past the turn target", () => {
    const a = stateAlerts([t("1", { state: "dirty", since: min(12) }), t("2", { state: "eating", since: min(10), seatedAt: min(80), party: 2 }), t("3", { state: "free", since: min(500) })], S, NOW);
    expect(a.map((x) => `${x.tableId}:${x.kind}:${x.severity}`)).toEqual(["1:state:danger", "2:turn:warn"]);
  });
});

describe("merge / split / move", () => {
  it("merge rules", () => {
    expect(canMerge([t("1")], S).ok).toBe(false);
    expect(canMerge([t("1", { state: "seated" }), t("2")], S).ok).toBe(true);
    expect(canMerge([t("1", { state: "seated" }), t("2", { state: "ordered" })], S).ok).toBe(false);
    expect(canMerge([t("1"), t("2", { state: "dirty" })], S).ok).toBe(false);
    expect(canMerge([t("1"), t("2", { zoneId: "z2" })], S).ok).toBe(false);
    expect(canMerge([t("1"), t("2", { zoneId: "z2" })], mergeSettings({ hall: { allowMergeAcrossZones: true } })).ok).toBe(true);
  });
  it("split leaves used tables dirty and unused free", () => {
    expect(splitPlan([t("1"), t("2"), t("3")], "1", ["2"])).toEqual([{ tableId: "2", state: "dirty" }, { tableId: "3", state: "free" }]);
  });
  it("move needs a free table big enough", () => {
    const from = t("1", { state: "eating", party: 5 });
    expect(canMoveParty(from, t("2", { seats: 6 })).ok).toBe(true);
    expect(canMoveParty(from, t("2", { seats: 4 })).ok).toBe(false);
    expect(canMoveParty(from, t("2", { seats: 6, state: "dirty" })).ok).toBe(false);
    expect(canMoveParty(t("9"), t("2")).ok).toBe(false);
  });
});

describe("waiters & sections", () => {
  it("loads count only occupied tables", () => {
    const l = waiterLoads([t("1", { state: "eating", party: 4 }), t("2", { state: "bill", party: 2 }), t("3")], ["w1", "w2"]);
    expect(l).toEqual([{ waiterId: "w1", tables: 2, covers: 6, needy: 1 }, { waiterId: "w2", tables: 0, covers: 0, needy: 0 }]);
  });
  it("balances seats over waiters in contiguous runs", () => {
    const tables = Array.from({ length: 8 }, (_, i) => t(String(i), { x: (i % 4) * 100, y: Math.floor(i / 4) * 200, seats: i < 4 ? 4 : 2 }));
    const s = balanceSections(tables, ["a", "b"]);
    const seats = (ids: string[]) => ids.reduce((sum, id) => sum + tables.find((x) => x.id === id)!.seats, 0);
    expect(Math.abs(seats(s.a) - seats(s.b))).toBeLessThanOrEqual(4);
    expect(s.a.length + s.b.length).toBe(8);
  });
});

describe("seating suggestions", () => {
  const tables = [
    t("A", { seats: 2, tags: ["window"], waiterId: "w1" }),
    t("B", { seats: 4, waiterId: "w2" }),
    t("C", { seats: 6, waiterId: "w1" }),
    t("D", { seats: 4, x: 100, waiterId: "w2" }),
    t("E", { seats: 4, x: 0, y: 0, state: "eating", party: 4, waiterId: "w1", seatedAt: min(30) }),
  ];
  it("perfect fit and preferences rank first", () => {
    expect(seatSuggestions(2, ["window"], tables, S)[0].tableIds).toEqual(["A"]);
    expect(seatSuggestions(4, [], tables, S)[0].labels).toEqual(["B"]);
  });
  it("big parties get neighbouring pairs", () => {
    const s = seatSuggestions(8, [], tables, S);
    expect(s.some((o) => o.tableIds.length === 2 && o.seats >= 8)).toBe(true);
    expect(s.every((o) => o.seats >= 8)).toBe(true);
  });
  it("balances waiter load and honours a requested waiter", () => {
    const top = seatSuggestions(4, [], [t("X", { waiterId: "busy" }), t("Y", { waiterId: "idle" }), t("Z", { waiterId: "busy", state: "eating", party: 20 })], S)[0];
    expect(top.waiterId).toBe("idle");
    expect(seatSuggestions(4, [], tables, S, { waiterId: "w1" })[0].waiterId).toBe("w1");
  });
  it("seatPreferSection: the asked-for waiter's section wins, and pairs stay in one section", () => {
    const on = { ...S, hall: { ...S.hall, seatPreferSection: true } };
    const off = { ...S, hall: { ...S.hall, seatPreferSection: false } };
    // B (w2, 4 seats) fits 4 perfectly; C (w1, 6 seats) is the asked-for waiter's table
    const ts = [t("B", { seats: 4, waiterId: "w2" }), t("C", { seats: 6, x: 400, waiterId: "w1" })];
    expect(seatSuggestions(4, [], ts, on, { waiterId: "w1" })[0].labels).toEqual(["C"]);
    expect(seatSuggestions(4, [], ts, off, { waiterId: "w1" })[0].labels).toEqual(["B"]);
    // two neighbouring pairs for 8: one inside w1's section, one across sections
    const pairs = [t("P", { seats: 4, x: 0, waiterId: "w1" }), t("Q", { seats: 4, x: 100, waiterId: "w1" }), t("R", { seats: 4, x: 200, waiterId: "w2" })];
    const top = seatSuggestions(8, [], pairs, on)[0];
    expect(top.labels.sort()).toEqual(["P", "Q"]);
    expect(top.reasons.some((r) => r.en === "Both tables in one section")).toBe(true);
    const across = seatSuggestions(8, [], pairs, on).find((o) => o.labels.includes("R"))!;
    const acrossOff = seatSuggestions(8, [], pairs, off).find((o) => o.labels.includes("R"))!;
    expect(across.score).toBeLessThan(acrossOff.score);
  });
});

describe("waitlist", () => {
  it("quotes 0 when a table is free and nobody is ahead", () => {
    expect(quoteWait(2, [t("1")], [], S, NOW)).toBe(0);
  });
  it("quotes from when fitting tables free up, rounded to 5 minutes", () => {
    const q = quoteWait(4, [t("1", { state: "eating", seatedAt: min(60), since: min(20) }), t("2", { seats: 2 })], [], S, NOW);
    expect(q % 5).toBe(0);
    expect(q).toBeGreaterThanOrEqual(20);
    const later = quoteWait(4, [t("1", { state: "eating", seatedAt: min(60), since: min(20) })], [{ party: 4, status: "waiting" }, { party: 3, status: "waiting" }], S, NOW);
    expect(later).toBeGreaterThan(q);
  });
  it("status flow, no-show after the hold time, message and links", () => {
    expect(canWaitMove("waiting", "notified")).toBe(true);
    expect(canWaitMove("seated", "waiting")).toBe(false);
    expect(isNoShow({ status: "notified", notifiedAt: new Date(min(11)).toISOString() }, S, NOW)).toBe(true);
    expect(isNoShow({ status: "notified", notifiedAt: new Date(min(5)).toISOString() }, S, NOW)).toBe(false);
    expect(readyMessage({ name: "رنا" }, "سُفرة", 10).ar).toContain("رنا");
    expect(notifyLink("whatsapp", "01005551302", "x")).toBe("https://wa.me/201005551302?text=x");
    expect(notifyLink("sms", "01005551302", "a b")).toBe("sms:01005551302?body=a%20b");
  });
});

describe("KPIs", () => {
  it("turn time, covers per waiter, RevPASH and seat use", () => {
    const H = 3600_000;
    const k = hallKpis([
      { tableId: "1", waiterId: "w1", seats: 4, party: 4, seatedAt: 0, leftAt: H, total: major(1200) },
      { tableId: "2", waiterId: "w2", seats: 2, party: 2, seatedAt: 0, leftAt: 2 * H, total: major(800) },
    ], 10, 10);
    expect(k).toMatchObject({ turns: 2, covers: 6, avgTurnMin: 90, medianTurnMin: 90, coversPerWaiter: { w1: 4, w2: 2 }, revenue: major(2000), revPash: major(20), avgCheckPerCover: Math.round(major(2000) / 6) });
    expect(k.seatUseBp).toBe(800);
    expect(hallKpis([], 0, 0).revPash).toBe(0);
  });
});

describe("floor editor helpers", () => {
  const boxes = [{ id: "a", x: 10, y: 0, w: 80, h: 80 }, { id: "b", x: 130, y: 33, w: 120, h: 80 }, { id: "c", x: 400, y: 70, w: 80, h: 80 }];
  it("snap, align, distribute", () => {
    expect(snap(47, 10)).toBe(50);
    expect(snap(47, 0)).toBe(47);
    expect(align(boxes, "top").map((b) => b.y)).toEqual([0, 0, 0]);
    expect(align(boxes, "left").map((b) => b.x - b.w / 2)).toEqual([-30, -30, -30]);
    expect(distribute(boxes, "x").map((b) => b.x)).toEqual([10, 205, 400]);
  });
  it("numbers right-to-left by rows and finds crowded tables", () => {
    expect(autoNumber([{ id: "l", x: 0, y: 0, w: 80, h: 80 }, { id: "r", x: 500, y: 0, w: 80, h: 80 }, { id: "d", x: 300, y: 400, w: 80, h: 80 }])).toEqual({ r: "1", l: "2", d: "3" });
    expect(crowded(boxes)).toEqual([["a", "b"]]);
  });
});
