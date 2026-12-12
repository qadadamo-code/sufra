/**
 * Back-office writes. Each one stores through the data layer (`Db`, src/data/hooks.tsx — IndexedDB locally, Postgres
 * with RLS in the cloud) and writes an audit_log entry with before / after.
 */
import type { Db } from "@/data/hooks";
import type { Insertable } from "@/data/repo";
import type { RowOf } from "@/data/types";
import type { Batch, BoDocKind, BoDocRow, BoDrawerRow, BoSettingRow, DenomCount, Period, Printer, PrintTemplate, SettingValue, StockMove, StoreItem, BoAccount } from "@/data/backOfficeTypes";
import { countTotal, expectedCash } from "./cash";
import { diffMatrix, IMPORT_SCHEMAS, type Matrix } from "./control";
import { periodNext } from "./finance";
import { seedSet, toRows, type BoRowsIn, type BoSet, type ImportRun, type Supplier } from "./store";

const nowIso = () => new Date().toISOString();

/** insert or update one document, found by kind + code */
export async function saveDoc(db: Db, rows: Pick<BoRowsIn, "boDocs">, kind: BoDocKind, code: string, data: object, x: { branchId?: string | null; status?: string; date?: string | null; amount?: number; action: string; auditData?: Record<string, unknown> }) {
  const cur = rows.boDocs.find((d) => d.kind === kind && d.code === code);
  const fields = { kind, code, data: data as Record<string, unknown>, branchId: x.branchId ?? null, status: x.status ?? "active", date: x.date ?? null, amount: Math.round(x.amount ?? 0) };
  const saved = cur ? await db.update("boDocs", cur.id, fields) : await db.insert("boDocs", { ...fields, createdBy: db.actorId ?? null } as Omit<Insertable<BoDocRow>, "restaurantId">);
  await db.audit(x.action, "boDocs", saved.id, { code, ...(cur ? { before: cur.data } : {}), after: fields.data, ...x.auditData });
  return saved;
}

// ───────────────────────────── settings ─────────────────────────────
export async function saveSetting(db: Db, rows: Pick<BoRowsIn, "boSettings">, v: SettingValue) {
  if (v.scope === "platform") throw new Error("platform settings are set by the platform");
  const cur = rows.boSettings.find((s) => s.key === v.key && s.scope === v.scope && s.scopeId === v.scopeId);
  const saved = cur
    ? await db.update("boSettings", cur.id, { value: v.value, updatedBy: db.actorId ?? null })
    : await db.insert("boSettings", { key: v.key, scope: v.scope, scopeId: v.scopeId, value: v.value, updatedBy: db.actorId ?? null } as Omit<Insertable<BoSettingRow>, "restaurantId">);
  await db.audit("bo.settings.update", "boSettings", saved.id, { key: v.key, scope: v.scope, scopeId: v.scopeId, before: { value: cur?.value ?? null }, after: { value: v.value } });
  return saved;
}
export async function resetSetting(db: Db, rows: Pick<BoRowsIn, "boSettings">, key: string, scope: string, scopeId: string) {
  const cur = rows.boSettings.find((s) => s.key === key && s.scope === scope && s.scopeId === scopeId);
  if (!cur) return;
  await db.remove("boSettings", cur.id);
  await db.audit("bo.settings.reset", "boSettings", cur.id, { key, scope, scopeId, before: { value: cur.value }, after: { value: null } });
}

// ───────────────────────────── permission matrix ─────────────────────────────
export async function saveMatrix(db: Db, rows: Pick<BoRowsIn, "boDocs">, before: Matrix, after: Matrix) {
  const changes = diffMatrix(before, after);
  if (!changes.length) return null;
  const sorted = Object.fromEntries(Object.entries(after).map(([r, ps]) => [r, [...ps].sort()]));
  return saveDoc(db, rows, "matrix", "roles", { matrix: sorted }, { action: "bo.permissions.save", auditData: { changes } });
}

// ───────────────────────────── xlsx import ─────────────────────────────
export type ImportSchema = keyof typeof IMPORT_SCHEMAS;
/** kg / l for weights and volumes, pieces otherwise: what a person types in a sheet; stored in base units */
const perBase = (u: StoreItem["baseUnit"]) => (u === "pc" ? 1 : 1000);
export const itemIdOf = (code: string) => `it-${code.trim().toLowerCase().replace(/\s+/g, "-")}`;

/** the documents one validated import writes (pure: tested) */
export function importDocs(schema: ImportSchema, ok: readonly Record<string, unknown>[], set: Pick<BoSet, "items" | "warehouses">, at: string): { kind: BoDocKind; code: string; data: object; branchId?: string | null; date?: string | null; amount?: number }[] {
  const s = (v: unknown) => (v === undefined || v === null ? "" : String(v));
  switch (schema) {
    case "items":
      return ok.map((r) => {
        const baseUnit = s(r.baseUnit) as StoreItem["baseUnit"];
        const cur = set.items.find((i) => i.id === itemIdOf(s(r.code)));
        const item: StoreItem = {
          ...(cur ?? { units: [], category: "imported", shelfDays: 0, par: {}, yield: 1 }), id: itemIdOf(s(r.code)), name: { ar: s(r.nameAr), en: cur?.name.en ?? s(r.nameAr) },
          baseUnit, storage: (s(r.storage) || cur?.storage || "dry") as StoreItem["storage"], lastCost: r.cost === undefined ? cur?.lastCost ?? 0 : Number(r.cost) / perBase(baseUnit),
        } as StoreItem;
        return { kind: "item" as const, code: item.id, data: item };
      });
    case "accounts":
      return ok.map((r) => {
        const a: BoAccount = { code: s(r.code), name: { ar: s(r.nameAr), en: s(r.nameAr) }, cls: s(r.cls) as BoAccount["cls"], parent: s(r.parent) || null, postable: true };
        return { kind: "account" as const, code: a.code, data: a };
      });
    case "suppliers":
      return ok.map((r) => {
        const x: Supplier = { name: s(r.name), ...(r.phone ? { phone: s(r.phone) } : {}), ...(r.taxId ? { taxId: s(r.taxId) } : {}) };
        return { kind: "supplier" as const, code: x.name, data: x };
      });
    case "opening_stock":
      return ok.flatMap((r, i) => {
        const item = set.items.find((x) => x.id === itemIdOf(s(r.code)) || x.id === s(r.code));
        const wh = set.warehouses.find((w) => w.id === s(r.warehouse) || w.name === s(r.warehouse));
        if (!item || !wh) return [];
        const k = perBase(item.baseUnit);
        const qty = Number(r.qty) * k, unitCost = Number(r.unitCost) / k;
        const id = `open-${at.slice(0, 10)}-${wh.id}-${item.id}-${i}`;
        const move: StockMove = { id, itemId: item.id, warehouseId: wh.id, kind: "receive", qty, unitCost, at, reason: "opening", ref: "import" };
        const batch: Batch = { id: `b-${id}`, itemId: item.id, warehouseId: wh.id, qty, unitCost, receivedAt: at.slice(0, 10), expiresAt: r.expiresAt ? s(r.expiresAt) : null, lot: "opening" };
        return [
          { kind: "stock_move" as const, code: move.id, data: move, branchId: wh.branchId, date: at.slice(0, 10) },
          { kind: "batch" as const, code: batch.id, data: batch, branchId: wh.branchId, date: batch.expiresAt },
        ];
      });
  }
}
/** the opening-stock rows that name an unknown item or warehouse (they are skipped) */
export const importMisses = (schema: ImportSchema, ok: readonly Record<string, unknown>[], set: Pick<BoSet, "items" | "warehouses">) =>
  schema !== "opening_stock" ? [] : ok.filter((r) => !set.items.some((x) => x.id === itemIdOf(String(r.code)) || x.id === String(r.code)) || !set.warehouses.some((w) => w.id === String(r.warehouse) || w.name === String(r.warehouse)));

export async function applyImport(db: Db, rows: Pick<BoRowsIn, "boDocs">, set: Pick<BoSet, "items" | "warehouses">, schema: ImportSchema, ok: readonly Record<string, unknown>[], fileName: string) {
  const at = nowIso();
  const docs = importDocs(schema, ok, set, at);
  for (const d of docs) {
    const cur = rows.boDocs.find((x) => x.kind === d.kind && x.code === d.code);
    const fields = { kind: d.kind, code: d.code, data: d.data as Record<string, unknown>, branchId: d.branchId ?? null, status: "active", date: d.date ?? null, amount: 0 };
    if (cur) await db.update("boDocs", cur.id, fields);
    else await db.insert("boDocs", { ...fields, createdBy: db.actorId ?? null } as Omit<Insertable<BoDocRow>, "restaurantId">);
  }
  const run: ImportRun = { id: `imp-${at}`, schema, rows: ok.length, at, by: db.actorId ?? null };
  const saved = await db.insert("boDocs", { kind: "import", code: run.id, data: run as unknown as Record<string, unknown>, branchId: null, status: "active", date: at.slice(0, 10), amount: ok.length, createdBy: db.actorId ?? null } as Omit<Insertable<BoDocRow>, "restaurantId">);
  await db.audit("bo.import", "boDocs", saved.id, { schema, file: fileName, rows: ok.length, written: docs.length });
  return { written: docs.length, run };
}

// ───────────────────────────── printing ─────────────────────────────
export const saveTemplate = (db: Db, rows: Pick<BoRowsIn, "boDocs">, t: PrintTemplate) => saveDoc(db, rows, "template", t.id, t, { action: "bo.template.save" });
export const savePrinter = (db: Db, rows: Pick<BoRowsIn, "boDocs">, p: Printer) => saveDoc(db, rows, "printer", p.id, p, { branchId: p.branchId, status: p.online ? "online" : "offline", action: "bo.printer.save" });

// ───────────────────────────── cash ─────────────────────────────
type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> };
/**
 * The blind count. In the cloud the database works out the expected cash (bo_submit_count), so the cashier never reads
 * it first; on this device the same sum runs here and the row is written the same way.
 */
export async function submitCount(db: Db, drawer: BoDrawerRow, moves: readonly { kind: string; amount: number }[], counted: DenomCount) {
  if (drawer.state !== "open" && drawer.state !== "counting") throw new Error("already_counted");
  const client = (db.repo as unknown as { client?: Rpc }).client;
  let r: { expected: number; counted: number; diff: number };
  if (client?.rpc) {
    const { data, error } = await client.rpc("bo_submit_count", { p_session: drawer.id, p_counted: counted });
    if (error) throw new Error(error.message);
    r = data as typeof r;
  } else {
    const expected = expectedCash({ float: drawer.floatAmount, moves: moves as never });
    const total = countTotal(counted);
    r = { expected, counted: total, diff: total - expected };
    await db.update("boDrawerSessions", drawer.id, { counted, countedTotal: total, expected, diff: r.diff, state: "counted", closedAt: nowIso() });
  }
  await db.audit("bo.drawer.count", "boDrawerSessions", drawer.id, { device: drawer.deviceId, after: { counted: r.counted, expected: r.expected, diff: r.diff } });
  return r;
}

// ───────────────────────────── period close ─────────────────────────────
export async function movePeriod(db: Db, rows: Pick<BoRowsIn, "boPeriods">, p: Period, event: Parameters<typeof periodNext>[1], role: string) {
  const next = periodNext(p, event, role, nowIso());
  const branchId = p.branchId === "all" ? null : p.branchId;
  const cur = rows.boPeriods.find((x) => x.month === p.month && (x.branchId ?? null) === branchId);
  const fields = { state: next.state, lockedBy: next.state === "locked" ? db.actorId ?? null : null, lockedAt: next.state === "locked" ? nowIso() : null };
  const saved = cur ? await db.update("boPeriods", cur.id, fields) : await db.insert("boPeriods", { branchId, month: p.month, ...fields } as Omit<Insertable<RowOf<"boPeriods">>, "restaurantId">);
  await db.audit(`bo.period.${event}`, "boPeriods", saved.id, { month: p.month, before: { state: p.state }, after: { state: next.state } });
  return next;
}

// ───────────────────────────── first run ─────────────────────────────
/**
 * Fills an empty restaurant with the generic demo set on its first two branches (the owner asks for it). The drawers
 * are left out in the cloud: they belong to real cashiers.
 */
export async function startDemo(db: Db, branchIds: string[], o: { drawers: boolean }) {
  const [z, m] = [branchIds[0], branchIds[1] ?? branchIds[0]];
  const set = seedSet({ zamalek: z, maadi: m }, db.restaurantId);
  const known = new Set(branchIds);
  const rows = toRows(set, db.restaurantId, { branchOk: (id) => !!id && known.has(id), drawers: o.drawers, ...(o.drawers ? { id: (k, c) => `${k}:${c}:${db.restaurantId.slice(0, 8)}` } : {}) });
  const strip = <T extends object>(xs: T[]) => xs.map(({ restaurantId: _r, ...rest }: T & { restaurantId?: string }) => ({ ...rest, restaurantId: db.restaurantId }));
  await db.repo.insertMany("boDocs", strip(rows.boDocs) as never);
  await db.repo.insertMany("boApprovalRules", strip(rows.boApprovalRules) as never);
  await db.repo.insertMany("boPeriods", strip(rows.boPeriods) as never);
  await db.repo.insertMany("boTempReadings", strip(rows.boTempReadings) as never);
  if (o.drawers) {
    await db.repo.insertMany("boDrawerSessions", strip(rows.boDrawerSessions) as never);
    await db.repo.insertMany("boCashMoves", strip(rows.boCashMoves) as never);
  }
  await db.audit("bo.demo.start", "boDocs", null, { docs: rows.boDocs.length });
}
