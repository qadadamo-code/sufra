import { describe, expect, it } from "vitest";
import type { BranchLive } from "@/data/branchTypes";
import { major } from "@/lib/money";
import { deriveLive, hasActivity, liveBoard, shiftCovers, type LiveRows } from "./live";

// 2026-12-12 20:00 Cairo (UTC+2)
const NOW = Date.parse("2026-12-12T18:00:00Z");
const O = { now: NOW, tz: "Africa/Cairo", kitchenLateMin: 20 };
const at = (hhmm: string, day = "2026-12-12") => new Date(Date.parse(`${day}T${hhmm}:00+02:00`)).toISOString();
const empty = (): LiveRows => ({ checks: [], orders: [], items: [], tables: [], payments: [], shifts: [], cashMoves: [], rota: [], punches: [], waiting: {} });

function rows(): LiveRows {
  return {
    checks: [
      { branchId: "A", status: "paid", guests: 4, total: major(800), discountTotal: major(50), openedAt: at("13:00"), closedAt: at("14:10") },
      { branchId: "A", status: "paid", guests: 2, total: major(300), discountTotal: 0, openedAt: at("23:00", "2026-12-11"), closedAt: at("23:50", "2026-12-11") }, // yesterday
      { branchId: "A", status: "open", guests: 3, total: major(420), discountTotal: 0, openedAt: at("19:30"), closedAt: null },
      { branchId: "A", status: "void", guests: 9, total: major(999), discountTotal: 0, openedAt: at("12:00"), closedAt: at("12:05") },
      { branchId: "B", status: "paid", guests: 2, total: major(200), discountTotal: 0, openedAt: at("12:00"), closedAt: at("12:40") },
    ],
    orders: [
      { id: "o1", branchId: "A", status: "closed", openedAt: at("13:05") },
      { id: "o2", branchId: "A", status: "sent", openedAt: at("19:35") },
      { id: "o3", branchId: "A", status: "void", openedAt: at("12:00") },
    ],
    items: [
      { orderId: "o1", status: "served", qty: 2, unitPrice: major(100), firedAt: at("13:10"), readyAt: at("13:22"), updatedAt: at("13:30") },
      { orderId: "o2", status: "preparing", qty: 1, unitPrice: major(150), firedAt: at("19:30"), readyAt: null, updatedAt: at("19:30") }, // 30 min: late
      { orderId: "o2", status: "sent", qty: 1, unitPrice: major(90), firedAt: at("19:50"), readyAt: null, updatedAt: at("19:50") }, // 10 min: fine
      { orderId: "o2", status: "void", qty: 2, unitPrice: major(40), firedAt: null, readyAt: null, updatedAt: at("19:40") },
    ],
    tables: [
      { branchId: "A", status: "ordered" }, { branchId: "A", status: "free" }, { branchId: "A", status: "bill" }, { branchId: "A", status: "blocked" }, { branchId: "A", status: "dirty" },
    ],
    payments: [
      { branchId: "A", method: "cash", amount: major(800), status: "captured", createdAt: at("14:10") },
      { branchId: "A", method: "card", amount: major(100), status: "captured", createdAt: at("14:10") },
      { branchId: "A", method: "cash", amount: major(300), status: "captured", createdAt: at("23:50", "2026-12-11") }, // before the till opened
      { branchId: "A", method: "cash", amount: major(50), status: "refunded", createdAt: at("15:00") },
    ],
    shifts: [{ id: "s1", branchId: "A", status: "open", openingFloat: major(500), openedAt: at("11:00") }, { id: "s0", branchId: "A", status: "closed", openingFloat: major(500), openedAt: at("10:00", "2026-12-11") }],
    cashMoves: [{ shiftId: "s1", kind: "out", amount: major(200) }, { shiftId: "s1", kind: "in", amount: major(20) }, { shiftId: "s0", kind: "in", amount: major(999) }],
    rota: [
      { branchId: "A", membershipId: "m1", date: "2026-12-12", start: "12:00", end: "21:00" },
      { branchId: "A", membershipId: "m2", date: "2026-12-12", start: "17:00", end: "01:00" },
      { branchId: "A", membershipId: "m3", date: "2026-12-12", start: "08:00", end: "16:00" }, // finished
      { branchId: "A", membershipId: null, date: "2026-12-12", start: "12:00", end: "23:00" }, // open shift: nobody planned
    ],
    punches: [
      { branchId: "A", membershipId: "m1", at: at("11:55"), kind: "in", voided: false },
      { branchId: "A", membershipId: "m2", at: at("17:02"), kind: "in", voided: false },
      { branchId: "A", membershipId: "m2", at: at("19:00"), kind: "break_start", voided: false },
      { branchId: "A", membershipId: "m3", at: at("08:00"), kind: "in", voided: false },
      { branchId: "A", membershipId: "m3", at: at("16:01"), kind: "out", voided: false },
      { branchId: "A", membershipId: "m4", at: at("18:00"), kind: "in", voided: true },
    ],
    waiting: { A: 3 },
  };
}

describe("HQ live figures from the real rows", () => {
  const a = deriveLive("A", rows(), O);
  it("sales, discounts and covers of today only", () => {
    expect(a.sales).toBe(major(800));
    expect(a.discounts).toBe(major(50));
    expect(a.covers).toBe(4 + 3);
    expect(a.orders).toBe(2);
  });
  it("tables, kitchen and voids", () => {
    expect(a.tables).toBe(4);
    expect(a.openTables).toBe(2);
    expect(a.kitchenLate).toBe(1);
    expect(a.avgTicketMin).toBe(12);
    expect(a.voids).toBe(major(80));
  });
  it("cash in the open till: float + cash since it opened + paid-in − paid-out", () => {
    expect(a.cash).toBe(major(500 + 800 + 20 - 200));
  });
  it("roster now vs the time clock", () => {
    expect(a.staffPlanned).toBe(2);
    expect(a.staffOnShift).toBe(2);
    expect(a.waiting).toBe(3);
  });
  it("an overnight shift is still on after midnight", () => {
    expect(shiftCovers("17:00", "01:00", 23 * 60)).toBe(true);
    expect(shiftCovers("17:00", "01:00", 30)).toBe(true);
    expect(shiftCovers("17:00", "01:00", 16 * 60)).toBe(false);
    const r = { ...empty(), rota: [{ branchId: "A", membershipId: "m2", date: "2026-12-11", start: "17:00", end: "01:00" }] };
    expect(deriveLive("A", r, { ...O, now: Date.parse(at("00:30")) }).staffPlanned).toBe(1);
  });
  it("snapshot docs stay the fallback for a branch with no POS activity", () => {
    const snap: BranchLive = { branchId: "C", at: "2026-12-12T17:00:00Z", sales: major(1234), covers: 9, orders: 4, openTables: 2, tables: 10, kitchenLate: 0, avgTicketMin: 11, staffOnShift: 3, staffPlanned: 4, cash: 0, voids: 0, discounts: 0, waiting: 0 };
    const board = liveBoard(["A", "B", "C", "D"], rows(), [snap, { ...snap, at: "2026-12-12T10:00:00Z", sales: 1 }], O);
    expect(board.map((b) => b.source)).toEqual(["pos", "pos", "snapshot", "none"]);
    expect(board[2].sales).toBe(major(1234));
    expect(board[1].sales).toBe(major(200));
    expect(board[3].sales).toBe(0);
    expect(hasActivity("D", rows())).toBe(false);
  });
});
