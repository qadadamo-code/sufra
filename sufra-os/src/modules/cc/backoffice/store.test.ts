import { afterEach, describe, expect, it } from "vitest";
import { LocalAdapter } from "@/data/local/LocalAdapter";
import { makeDb } from "@/data/hooks";
import type { CollectionName } from "@/data/types";
import { MATRIX } from "@/auth/permissions";
import { countTotal, expectedCash } from "./cash";
import { togglePerm, validateImport, IMPORT_SCHEMAS } from "./control";
import { build } from "./data";
import { applyImport, importDocs, importMisses, itemIdOf, movePeriod, resetSetting, saveMatrix, saveSetting, saveTemplate, startDemo, submitCount } from "./ops";
import { DEMO_TODAY } from "./seed";
import { emptySet, fromRows, isEmpty, seedSet, toRows, type BoRowsIn } from "./store";

const R = "rest-1";
const rowsOf = (r: ReturnType<typeof toRows>, i = 0): BoRowsIn => {
  const id = (p: string) => `${p}-${i++}`;
  const t = "2026-12-12T00:00:00Z";
  const stamp = <T extends object>(xs: T[], p: string) => xs.map((x) => ({ id: id(p), createdAt: t, updatedAt: t, ...x })) as never;
  return {
    boDocs: stamp(r.boDocs, "d"), boSettings: stamp(r.boSettings, "s"), boDrawerSessions: stamp(r.boDrawerSessions, "dr"), boCashMoves: stamp(r.boCashMoves, "m"),
    boTempReadings: stamp(r.boTempReadings, "t"), boApprovalRules: stamp(r.boApprovalRules, "a"), boPeriods: stamp(r.boPeriods, "p"),
    auditLog: r.auditLog.map((a, j) => ({ ...a, id: `au-${j}`, updatedAt: a.createdAt })),
  };
};

describe("stored rows ⇄ the back-office set", () => {
  const set = seedSet({ zamalek: "b-z", maadi: "b-m" }, R);
  const rows = toRows(set, R, { id: (k, c) => `${k}:${c}` });
  const back = fromRows({ ...rowsOf(rows), branches: [{ id: "b-z", name: { ar: "فرع الزمالك" } }, { id: "b-m", name: { ar: "فرع المعادي" } }, { id: "b-x", name: { ar: "فرع لسه مالوش مكتب خلفي" } }] }, R);

  it("renames the demo branches and org everywhere", () => {
    expect(JSON.stringify(set)).not.toContain('"br-zamalek"');
    expect(JSON.stringify(set)).not.toContain('"br-maadi"');
    expect(set.warehouses.find((w) => w.id === "wh-maadi")?.branchId).toBe("b-m");
  });
  it("every record comes back the same", () => {
    expect(back.journals).toEqual([...set.journals].sort((a, b) => a.date.localeCompare(b.date)));
    expect(back.items).toEqual(set.items);
    expect(back.recipes).toEqual(set.recipes);
    expect(back.custody).toEqual(set.custody);
    expect(back.printers).toEqual(set.printers);
    expect(back.templates).toEqual(set.templates);
    expect(back.petty).toEqual(set.petty);
    expect(back.employees).toEqual(set.employees);
    expect(back.periods.map((p) => [p.month, p.state])).toEqual(set.periods.map((p) => [p.month, p.state]));
    expect(back.approvalRules.map((r) => r.action)).toEqual(set.approvalRules.map((r) => r.action));
    expect(back.tempReadings.length).toBe(set.tempReadings.length);
    expect(back.stockMoves.length).toBe(set.stockMoves.length);
  });
  it("drawers keep their moves and their counted cash (float moves live in the float column)", () => {
    expect(back.drawers).toHaveLength(set.drawers.length);
    for (const s of set.drawers) {
      const b = back.drawers.find((x) => x.id === `drawer:${s.id}`)!;
      expect(expectedCash(b)).toBe(expectedCash(s));
      expect(b.counted ? countTotal(b.counted) : null).toBe(s.counted ? countTotal(s.counted) : null);
      expect(b.voids).toBe(s.voids ?? 0);
    }
    const row = rows.boDrawerSessions.find((d) => d.counted)!;
    expect(row.diff).toBe((row.countedTotal ?? 0) - (row.expected ?? 0));
  });
  it("branches are the app's branches that have a back office, named as the app names them", () => {
    expect(back.branches.map((b) => [b.id, b.name])).toEqual([["b-z", "فرع الزمالك"], ["b-m", "فرع المعادي"]]);
    expect(back.branches[0].headcount).toBe(18);
  });
  it("the screens compute the same figures from the stored rows", () => {
    const a = build(set, DEMO_TODAY), b = build(back, DEMO_TODAY);
    expect(b.pnl).toEqual(a.pnl);
    expect(b.bs.balanced).toBe(true);
    expect(b.cashiers).toEqual(a.cashiers);
    expect(b.alerts.map((x) => x.kind).sort()).toEqual(a.alerts.map((x) => x.kind).sort());
  });
  it("a row's branch is null when that branch does not exist", () => {
    const r = toRows(set, R, { branchOk: (id) => id === "b-z" });
    expect(r.boDocs.filter((d) => d.branchId === "b-m")).toEqual([]);
    expect(r.boDocs.some((d) => d.branchId === "b-z")).toBe(true);
  });
  it("audit rows become audit entries with the person and the before/after", () => {
    const au = rowsOf(rows).auditLog!;
    const s = fromRows({ ...rowsOf(rows), auditLog: au }, R);
    const e = s.audit.find((a) => a.action === "settings.update")!;
    expect(e.actor).toBe("هالة منصور");
    expect(e.role).toBe("accountant");
    expect(e.before).toEqual({ value: 500 });
    expect(e.after).toEqual({ value: 1000 });
    expect(s.audit[0].at >= s.audit[s.audit.length - 1].at).toBe(true);
  });
  it("empty", () => {
    expect(isEmpty({ boDocs: [], boDrawerSessions: [] })).toBe(true);
    expect(fromRows({ boDocs: [], boSettings: [], boDrawerSessions: [], boCashMoves: [], boTempReadings: [], boApprovalRules: [], boPeriods: [] }, R)).toEqual(emptySet(R));
  });
});

describe("imports", () => {
  const set = seedSet();
  it("items: kg/l prices become piastres per gram/ml, existing items keep their units and par", () => {
    const v = validateImport([{ الكود: "chicken", الاسم: "فراخ بانيه", الوحدة: "g", التكلفة: "180" }, { الكود: "Sumac", الاسم: "سماق", الوحدة: "g" }], IMPORT_SCHEMAS.items);
    expect(v.errors).toEqual([]);
    const docs = importDocs("items", v.ok, set, "2026-12-12T10:00:00Z");
    const chicken = docs[0].data as { name: { ar: string }; lastCost: number; par: Record<string, number> };
    expect(docs[0].code).toBe("it-chicken");
    expect(chicken.name.ar).toBe("فراخ بانيه");
    expect(chicken.lastCost).toBe(18);
    expect(chicken.par).toEqual(set.items.find((i) => i.id === "it-chicken")!.par);
    expect(docs[1].code).toBe(itemIdOf("Sumac"));
  });
  it("opening stock writes a receipt and a batch per row, skipping unknown items or stores", () => {
    const v = validateImport([{ الكود: "rice", المخزن: "مخزن الزمالك", الكمية: "50", "تكلفة الوحدة": "42", الصلاحية: "2027-06-01" }, { الكود: "nothing", المخزن: "wh-zamalek", الكمية: "1", "تكلفة الوحدة": "1" }], IMPORT_SCHEMAS.opening_stock);
    const docs = importDocs("opening_stock", v.ok, set, "2026-12-12T10:00:00Z");
    expect(docs.map((d) => d.kind)).toEqual(["stock_move", "batch"]);
    expect((docs[0].data as { qty: number; unitCost: number }).qty).toBe(50_000);
    expect((docs[0].data as { unitCost: number }).unitCost).toBeCloseTo(4.2);
    expect(importMisses("opening_stock", v.ok, set)).toHaveLength(1);
  });
});

describe("writes through the data layer (in-memory adapter)", () => {
  const open: LocalAdapter[] = [];
  afterEach(() => { while (open.length) open.pop()!.close(); });
  let n = 0;
  const setup = async () => {
    const repo = new LocalAdapter({ name: `bo${++n}`, memory: true, seed: false, sessionKey: `bo${n}` });
    open.push(repo);
    await repo.ready();
    const db = makeDb(repo, R, "b-z", "member-1");
    const all = async (): Promise<BoRowsIn> => {
      const get = (c: CollectionName) => repo.list(c, { where: { restaurantId: R } } as never) as never;
      return { boDocs: await get("boDocs"), boSettings: await get("boSettings"), boDrawerSessions: await get("boDrawerSessions"), boCashMoves: await get("boCashMoves"), boTempReadings: await get("boTempReadings"), boApprovalRules: await get("boApprovalRules"), boPeriods: await get("boPeriods"), auditLog: await get("auditLog") };
    };
    return { repo, db, all };
  };

  it("first run fills an empty restaurant and the screens read it", async () => {
    const { db, all } = await setup();
    expect(isEmpty(await all())).toBe(true);
    await startDemo(db, ["b-z", "b-m"], { drawers: true });
    const rows = await all();
    expect(isEmpty(rows)).toBe(false);
    const set = fromRows(rows, R);
    expect(set.journals.length).toBeGreaterThan(10);
    expect(build(set, DEMO_TODAY).bs.balanced).toBe(true);
    expect(rows.auditLog!.some((a) => a.action === "bo.demo.start")).toBe(true);
  });

  it("settings persist per scope, update in place, reset, and are audited", async () => {
    const { db, all } = await setup();
    await saveSetting(db, await all(), { key: "cash.tolerance", scope: "branch", scopeId: "b-z", value: 2500 });
    await saveSetting(db, await all(), { key: "cash.tolerance", scope: "branch", scopeId: "b-z", value: 3000 });
    let rows = await all();
    expect(rows.boSettings).toHaveLength(1);
    expect(fromRows(rows, R).settings).toEqual([{ key: "cash.tolerance", scope: "branch", scopeId: "b-z", value: 3000 }]);
    const last = rows.auditLog!.filter((a) => a.action === "bo.settings.update").at(-1)!;
    expect(last.data).toMatchObject({ before: { value: 2500 }, after: { value: 3000 } });
    expect(last.actorId).toBe("member-1");
    await resetSetting(db, rows, "cash.tolerance", "branch", "b-z");
    rows = await all();
    expect(rows.boSettings).toEqual([]);
    expect(rows.auditLog!.some((a) => a.action === "bo.settings.reset")).toBe(true);
  });

  it("the permission matrix is stored with its diff in the audit log", async () => {
    const { db, all } = await setup();
    const before = Object.fromEntries(Object.entries(MATRIX).map(([r, ps]) => [r, [...ps]]));
    const perm = [...new Set(Object.values(before).flat())].find((p) => !before.accountant.includes(p))!;
    const after = togglePerm(before, "accountant", perm);
    await saveMatrix(db, await all(), before, after);
    const rows = await all();
    expect(fromRows(rows, R).matrix?.accountant).toContain(perm);
    const a = rows.auditLog!.find((x) => x.action === "bo.permissions.save")!;
    expect(a.data.changes).toEqual([{ role: "accountant", permission: perm, change: "grant" }]);
    expect(await saveMatrix(db, rows, after, after)).toBeNull();
  });

  it("an import stores its rows and a record of the run", async () => {
    const { db, all } = await setup();
    const v = validateImport([{ المورد: "مزارع الخير", الموبايل: "0100" }, { المورد: "ألبان النيل" }], IMPORT_SCHEMAS.suppliers);
    const r = await applyImport(db, await all(), seedSet(), "suppliers", v.ok, "موردين.xlsx");
    expect(r.written).toBe(2);
    const rows = await all();
    const set = fromRows(rows, R);
    expect(set.suppliers.map((s) => s.name)).toEqual(["مزارع الخير", "ألبان النيل"]);
    expect(set.imports).toHaveLength(1);
    expect(rows.auditLog!.find((x) => x.action === "bo.import")!.data).toMatchObject({ schema: "suppliers", rows: 2, file: "موردين.xlsx" });
  });

  it("templates save and update by id", async () => {
    const { db, all } = await setup();
    const t = { ...seedSet().templates[0], blocks: [{ t: "header" as const }, { t: "items" as const }, { t: "totals" as const }, { t: "footer" as const, text: "شكراً" }] };
    await saveTemplate(db, await all(), t);
    await saveTemplate(db, await all(), { ...t, width: 58 });
    const set = fromRows(await all(), R);
    expect(set.templates).toHaveLength(1);
    expect(set.templates[0].width).toBe(58);
    expect(set.templates[0].blocks[0]).toEqual({ t: "header" });
  });

  it("the blind count stores the count, the expected cash and the difference, once", async () => {
    const { db, all } = await setup();
    await startDemo(db, ["b-z", "b-m"], { drawers: true });
    let rows = await all();
    const open = rows.boDrawerSessions.find((d) => d.state === "open")!;
    const moves = rows.boCashMoves.filter((m) => m.sessionId === open.id);
    const exp = expectedCash({ float: open.floatAmount, moves: moves as never });
    const r = await submitCount(db, open, moves, { 20000: Math.floor(exp / 20000), 100: (exp % 20000) / 100 + 5 });
    expect(r.diff).toBe(500);
    rows = await all();
    const after = rows.boDrawerSessions.find((d) => d.id === open.id)!;
    expect(after).toMatchObject({ state: "counted", expected: exp, diff: 500 });
    await expect(submitCount(db, after, moves, {})).rejects.toThrow("already_counted");
  });

  it("period close moves are stored and only the owner unlocks", async () => {
    const { db, all } = await setup();
    const p = { month: "2026-12", branchId: "all" as const, state: "soft_closed" as const };
    const locked = await movePeriod(db, await all(), p, "lock", "accountant");
    expect(locked.state).toBe("locked");
    await expect(movePeriod(db, await all(), locked, "unlock", "accountant")).rejects.toThrow();
    await movePeriod(db, await all(), locked, "unlock", "owner");
    const rows = await all();
    expect(rows.boPeriods).toHaveLength(1);
    expect(rows.boPeriods[0].state).toBe("soft_closed");
    expect(rows.auditLog!.map((a) => a.action)).toEqual(expect.arrayContaining(["bo.period.lock", "bo.period.unlock"]));
  });
});
