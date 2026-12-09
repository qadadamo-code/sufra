import { describe, expect, it } from "vitest";
import type { CcDoc } from "@/data/ccDocTypes";
import type { PrintJob, PrintSetup, PrinterDef } from "@/data/types";
import { EMPTY_PRINT } from "./setup";
import { backupLoops, liveTarget, noBackup, printerHealth, reprintsBy, routingTable } from "./log";

const NOW = Date.parse("2026-12-09T12:00:00Z");
const ago = (s: number) => new Date(NOW - s * 1000).toISOString();
const job = (printerId: string, status: PrintJob["status"], createdS: number, doneS = createdS - 3, extra: Partial<PrintJob> = {}) => ({ printerId, status, error: status === "failed" ? "Errno 111 refused" : null, createdAt: ago(createdS), updatedAt: ago(doneS), payload: {}, ...extra });
const P = (id: string, extra: Partial<PrinterDef> = {}): PrinterDef => ({ id, name: id, paper: "80", kind: "kitchen", ...extra });

describe("printer health", () => {
  it("ok, warn, down, idle; success rate, median time, reroutes", () => {
    const printers = [P("grill", { backupId: "bar" }), P("bar"), P("cold"), P("idle")];
    const jobs = [
      job("grill", "done", 3600, 3597), job("grill", "done", 1800, 1795), job("grill", "failed", 600, 590), // last finished failed → down
      job("bar", "done", 3000, 2998), job("bar", "done", 590, 585, { payload: { fallbackFrom: "grill" } }), job("bar", "failed", 7200, 7190),
      job("cold", "queued", 30, 30),
      job("cold", "done", 100 * 3600, 100 * 3600), // older than 24h: ignored
    ];
    const h = Object.fromEntries(printerHealth(printers, jobs, NOW).map((x) => [x.printer.id, x]));
    expect(h.grill).toMatchObject({ total: 3, done: 2, failed: 1, successPct: 67, state: "down", reroutedAway: 1, lastError: "Errno 111 refused" });
    expect(h.grill.backup?.id).toBe("bar");
    expect(h.bar).toMatchObject({ done: 2, failed: 1, state: "warn", medianSec: 4 });
    expect(h.cold).toMatchObject({ waiting: 1, oldestWaitSec: 30, state: "ok" });
    expect(h.idle.state).toBe("idle");
    expect(printerHealth([P("cold")], [job("cold", "queued", 120, 120)], NOW)[0].state).toBe("down");
  });
});

describe("routing", () => {
  const setup: PrintSetup = {
    ...EMPTY_PRINT, kitchenPrint: true, kitchenDefaultPrinterId: "main",
    printers: [P("grill", { backupId: "main" }), P("main", { backupId: "bar" }), P("bar"), P("label", { kind: "label" })],
    categoryPrinters: { burgers: ["grill"], drinks: ["bar", "gone"], salads: [] },
  };
  it("each category's printers, the default for the rest, and where they fall back to", () => {
    const rows = Object.fromEntries(routingTable(setup, ["burgers", "drinks", "salads"]).map((r) => [r.categoryId, r]));
    expect(rows.burgers.printers.map((p) => p.id)).toEqual(["grill"]);
    expect(rows.drinks.printers.map((p) => p.id)).toEqual(["bar"]);
    expect(rows.salads).toMatchObject({ viaDefault: true, problem: null });
    expect(rows.salads.printers.map((p) => p.id)).toEqual(["main"]);
    const down = Object.fromEntries(routingTable(setup, ["burgers", "drinks"], new Set(["grill", "main"])).map((r) => [r.categoryId, r]));
    expect(down.burgers.fallback.grill?.id).toBe("bar"); // grill → main (down) → bar
    const dead = routingTable(setup, ["drinks"], new Set(["bar"]))[0];
    expect(dead.fallback.bar).toBeNull();
    expect(dead.problem).toMatch(/مالهاش بديل/);
    expect(routingTable({ ...setup, kitchenDefaultPrinterId: null }, ["salads"])[0].problem).toMatch(/مالهاش طابعة/);
  });
  it("live target, printers without backup, loops", () => {
    expect(liveTarget(setup, "grill", new Set())?.id).toBe("grill");
    expect(liveTarget(setup, "grill", new Set(["grill", "main", "bar"]))).toBeNull();
    expect(noBackup(setup).map((p) => p.id)).toEqual(["bar"]);
    expect(backupLoops({ printers: [P("a", { backupId: "b" }), P("b", { backupId: "a" }), P("c", { backupId: "a" })] })).toEqual(["a", "b"]);
  });
  it("reprints per person", () => {
    const d = (by: string, at: string) => ({ kind: "reprint", createdAt: at, data: { byName: by } }) as unknown as CcDoc;
    expect(reprintsBy([d("سارة", "2026-12-09T10:00:00Z"), d("سارة", "2026-12-09T11:00:00Z"), d("مصطفى", "2026-12-09T11:00:00Z"), d("سارة", "2026-12-01T11:00:00Z")], "2026-12-09T00:00:00Z")).toEqual([{ name: "سارة", n: 2 }, { name: "مصطفى", n: 1 }]);
  });
});
