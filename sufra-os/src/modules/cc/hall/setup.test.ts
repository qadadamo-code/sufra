import { describe, expect, it } from "vitest";
import { DEFAULT_HALL, busyPagers, hallOf, pickupStage, printAllowed, taskActive, taskReport } from "./setup";
import { parsePagers } from "./HallSettings";

describe("hall setup", () => {
  it("parses pager ranges and lists", () => {
    expect(parsePagers("1-3, 7،9 9")).toEqual(["1", "2", "3", "7", "9"]);
  });
  it("finds the pickup stage", () => {
    expect(pickupStage([])).toBe("received");
    expect(pickupStage([{ status: "new" }])).toBe("received");
    expect(pickupStage([{ status: "sent" }, { status: "ready" }])).toBe("preparing");
    expect(pickupStage([{ status: "ready" }, { status: "void" }])).toBe("ready");
    expect(pickupStage([{ status: "served" }])).toBe("picked");
  });
  it("keeps a pager busy until its order is handed over", () => {
    const orders = [{ id: "a", pager: "1", status: "open" }, { id: "b", pager: "2", status: "open" }, { id: "c", pager: "3", status: "void" }] as never;
    const items = [{ orderId: "a", status: "ready" }, { orderId: "b", status: "served" }] as never;
    expect([...busyPagers(orders, items)]).toEqual(["1"]);
    expect([...busyPagers(orders, items, "a")]).toEqual([]);
    expect([...busyPagers(orders, items, null, true)]).toEqual([]);
    expect([...busyPagers([{ id: "d", pager: "4", status: "closed" }] as never, [])]).toEqual([]);
  });
  it("defaults to full service", () => {
    expect(hallOf(null).system).toBe("full");
    expect(hallOf({ printing: { hall: { system: "self", qr: { on: true } } } } as never).qr.survey.questions).toHaveLength(3);
  });
});

describe("مهام الموظفين والطباعة (Saqr 2026-11-29)", () => {
  it("taskActive wraps past midnight", () => {
    const at = (h: number) => new Date(2026, 10, 30, h, 0);
    expect(taskActive({ from: "10:00", to: "18:00" }, at(12))).toBe(true);
    expect(taskActive({ from: "10:00", to: "18:00" }, at(20))).toBe(false);
    expect(taskActive({ from: "20:00", to: "02:00" }, at(1))).toBe(true);
    expect(taskActive({}, at(3))).toBe(true);
  });
  it("taskReport counts done vs expected and on time", () => {
    const day = new Date(2026, 10, 30, 0, 0);
    const now = new Date(2026, 10, 30, 3, 0);
    const log = [
      { taskId: "a", doneAt: new Date(2026, 10, 30, 1, 0).toISOString(), dueAt: new Date(2026, 10, 30, 1, 0).toISOString(), doneBy: "m" },
      { taskId: "a", doneAt: new Date(2026, 10, 30, 2, 30).toISOString(), dueAt: new Date(2026, 10, 30, 2, 0).toISOString(), doneBy: "m" },
    ];
    const [r] = taskReport([{ id: "a", title: "الحمامات", everyMin: 60 }], log, day, now);
    expect(r).toMatchObject({ done: 2, expected: 3, onTime: 1, rate: 67 });
  });
  it("printAllowed limits only full service once a role has pos.print", () => {
    const full = { ...DEFAULT_HALL, system: "full" as const };
    const m = { id: "x", role: "cashier" };
    const none = { userTypes: [] } as never;
    const some = { userTypes: [{ perms: ["pos.print"] }] } as never;
    expect(printAllowed(m, none, full, () => false)).toBe(true);
    expect(printAllowed(m, some, full, () => false)).toBe(false);
    expect(printAllowed(m, some, full, () => true)).toBe(true);
    expect(printAllowed({ id: "o", role: "owner" }, some, full, () => false)).toBe(true);
    expect(printAllowed(m, some, { ...DEFAULT_HALL, system: "self" }, () => false)).toBe(true);
  });
});
