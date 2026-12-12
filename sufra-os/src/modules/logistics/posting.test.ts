import { describe, expect, it } from "vitest";
import type { EntryData, LgxDoc } from "@/data/logisticsTypes";
import type { BoDocRow } from "@/data/backOfficeTypes";
import type { Db } from "@/data/hooks";
import { isBalanced } from "@/modules/cc/backoffice/finance";
import { ACC } from "@/modules/cc/backoffice/chart";
import { journalForEntry, toPt } from "./lib/posting";
import { postEntriesToBooks } from "./ops";

const R = "rest-1";
const rest = { kind: "restaurant" as const, id: R, name: "مطعم" };
const carrier = { kind: "carrier" as const, id: "c1", name: "النيل" };
const supplier = { kind: "supplier" as const, id: "s1", name: "مورد" };
const entry = (type: EntryData["type"], from: EntryData["from"], to: EntryData["to"], amount = 25_000_000, id = `e-${type}`) =>
  ({ id, amount, date: "2026-12-10", branchId: "br-1", data: { type, shipmentId: "sh1", from, to, memo: { ar: type, en: type } } });
const side = (j: ReturnType<typeof journalForEntry>) => j && { dr: j.lines.find((l) => l.debit)!.account, cr: j.lines.find((l) => l.credit)!.account };

describe("logistics → restaurant books", () => {
  it("converts Units to piastres", () => {
    expect(toPt(25_000_000)).toBe(25_000); // 250 EGP
    expect(toPt(1_500)).toBe(2);
    expect(toPt(0)).toBe(0);
  });
  it("posts freight as landed cost against the carrier, balanced, one id per entry", () => {
    const j = journalForEntry(entry("freight", rest, carrier), R, { today: "2026-12-12" })!;
    expect(j.id).toBe("je-lgx-e-freight");
    expect(j.source).toBe("logistics");
    expect(isBalanced(j.lines)).toBe(true);
    expect(side(j)).toEqual({ dr: ACC.invFood, cr: ACC.ap });
    expect(j.lines[0].debit).toBe(25_000);
  });
  it("customer-order freight is a delivery-partner cost", () => {
    expect(side(journalForEntry({ ...entry("freight", rest, carrier), sourceType: "customer_order" }, R, { today: "2026-12-12" }))).toEqual({ dr: ACC.aggregatorCommission, cr: ACC.ap });
  });
  it("penalties are income from the carrier", () => {
    expect(side(journalForEntry(entry("penalty_late", carrier, rest), R, { today: "2026-12-12" }))).toEqual({ dr: ACC.ap, cr: ACC.otherIncome });
    expect(side(journalForEntry(entry("temperature", carrier, rest), R, { today: "2026-12-12" }))).toEqual({ dr: ACC.ap, cr: ACC.otherIncome });
  });
  it("COD collected and remitted, payouts both ways", () => {
    expect(side(journalForEntry(entry("cod_collected", rest, supplier), R, { today: "2026-12-12" }))).toEqual({ dr: ACC.ap, cr: ACC.safe });
    expect(side(journalForEntry(entry("cod_collected", carrier, rest), R, { today: "2026-12-12" }))).toEqual({ dr: ACC.aggregatorReceivable, cr: ACC.cashDrawers });
    expect(side(journalForEntry(entry("cod_remit", carrier, rest), R, { today: "2026-12-12" }))).toEqual({ dr: ACC.bank, cr: ACC.aggregatorReceivable });
    expect(side(journalForEntry(entry("payout", carrier, rest), R, { today: "2026-12-12" }))).toEqual({ dr: ACC.bank, cr: ACC.ap });
    expect(side(journalForEntry(entry("payout", rest, carrier), R, { today: "2026-12-12" }))).toEqual({ dr: ACC.ap, cr: ACC.bank });
  });
  it("skips entries that are not this restaurant's money", () => {
    expect(journalForEntry(entry("commission", carrier, { kind: "platform", id: "sufra" }), R, { today: "2026-12-12" })).toBeNull();
    expect(journalForEntry(entry("freight", rest, carrier), "other-rest", { today: "2026-12-12" })).toBeNull();
    expect(journalForEntry(entry("freight", rest, carrier, 0), R, { today: "2026-12-12" })).toBeNull();
  });
  it("never posts into a locked month: moves to today", () => {
    const j = journalForEntry({ ...entry("freight", rest, carrier), date: "2026-11-28" }, R, { today: "2026-12-12", periods: [{ month: "2026-11", branchId: "all", state: "locked" }] })!;
    expect(j.date).toBe("2026-12-12");
    const k = journalForEntry({ ...entry("freight", rest, carrier), date: "2026-11-28" }, R, { today: "2026-12-12", periods: [] })!;
    expect(k.date).toBe("2026-11-28");
  });
  it("postEntriesToBooks is idempotent per entry", async () => {
    const boDocs: BoDocRow[] = [];
    const lgx = new Map<string, LgxDoc>();
    const e = { id: "e1", kind: "entry", amount: 10_000_000, date: "2026-12-10", createdAt: "2026-12-10T10:00:00Z", branchId: null, data: entry("freight", rest, carrier).data } as unknown as LgxDoc;
    lgx.set(e.id, e);
    const db = {
      actorId: null,
      insert: async (_c: string, row: Record<string, unknown>) => { const r = { ...row, id: `bo${boDocs.length}` } as unknown as BoDocRow; boDocs.push(r); return r; },
      update: async (c: string, id: string, patch: Record<string, unknown>) => {
        if (c === "boDocs") { const r = boDocs.find((x) => x.id === id)!; Object.assign(r, patch); return r; }
        const r = { ...lgx.get(id)!, ...patch } as LgxDoc; lgx.set(id, r); return r;
      },
      audit: async () => undefined,
    } as unknown as Db;
    const f = { restaurantId: R, shipments: [], boDocs, periods: [], role: "accountant", today: "2026-12-12" };
    expect(await postEntriesToBooks(db, { ...f, entries: [e] })).toBe(1);
    expect(await postEntriesToBooks(db, { ...f, entries: [lgx.get("e1")!] })).toBe(0); // stamped
    expect(await postEntriesToBooks(db, { ...f, entries: [e], force: true })).toBe(1); // re-post updates the same journal
    expect(boDocs.length).toBe(1);
    expect(boDocs[0].code).toBe("je-lgx-e1");
  });
});
