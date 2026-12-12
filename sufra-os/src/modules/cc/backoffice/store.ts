/**
 * The back office on the data layer. `BoSet` is everything the screens read; it is stored in seven collections
 * (migration 0133, src/data adapters):
 *   boDocs            one row per document (kind + code + typed `data`): books, safe, deposits, petty cash, custody,
 *                     stores, recipes, printers, routes, print jobs, templates, the saved permission matrix, imports
 *   boSettings        setting overrides (key × scope × scopeId)
 *   boDrawerSessions  drawers; the blind count goes through `submitCount` (cloud: the bo_submit_count function)
 *   boCashMoves       drawer moves
 *   boTempReadings    the temperature log
 *   boApprovalRules   the approvals engine
 *   boPeriods         month close
 * The audit trail is the app's own audit_log (`db.audit`).
 *
 * `toRows` / `fromRows` are pure and tested both ways; the write helpers take a `Db` (src/data/hooks.tsx).
 */
import type { AuditEntry as AppAuditRow, Membership } from "@/data/types";
import type { Db } from "@/data/hooks";
import type {
  ApprovalRule, AuditEntry, BackupRun, BankDeposit, Batch, BoAccount, BoApprovalRuleRow, BoCashMoveRow, BoDocKind, BoDocRow, BoDrawerRow, BoPeriodRow,
  BoSettingRow, BoTempRow, BudgetLine, CustodyItem, DenomCount, DrawerSession, Journal, Period, PrintJob, PrintTemplate, Printer, PurchaseOrder, Recipe,
  RouteRule, SafeMove, SettingValue, StockMove, StoreItem, TempReading, Transfer, Warehouse,
} from "@/data/backOfficeTypes";
import { countTotal, expectedCash, type PettyVoucher } from "./cash";
import type { Matrix } from "./control";
import * as seed from "./seed";

export interface BoBranch { id: string; name: string; sales: number; headcount: number; area: number }
export interface PettyBox { limit: number; cashOnHand: number; vouchers: PettyVoucher[] }
export interface Supplier { name: string; phone?: string; taxId?: string }
export interface ImportRun { id: string; schema: string; rows: number; at: string; by: string | null }

export interface BoSet {
  org: string;
  branches: BoBranch[];
  warehouses: Warehouse[];
  items: StoreItem[];
  recipes: Recipe[];
  batches: Batch[];
  stockMoves: StockMove[];
  tempReadings: TempReading[];
  purchaseOrders: PurchaseOrder[];
  transfers: Transfer[];
  journals: Journal[];
  budget: BudgetLine[];
  periods: Period[];
  accounts: BoAccount[];
  suppliers: Supplier[];
  drawers: DrawerSession[];
  cashierNames: Record<string, string>;
  safeMoves: SafeMove[];
  deposits: BankDeposit[];
  petty: PettyBox;
  employees: Record<string, string>;
  leaving: string[];
  custody: CustodyItem[];
  printers: Printer[];
  routes: RouteRule[];
  printJobs: PrintJob[];
  templates: PrintTemplate[];
  approvalRules: ApprovalRule[];
  audit: AuditEntry[];
  backups: BackupRun[];
  settings: SettingValue[];
  /** the owner's saved permission matrix (null: the built-in one) */
  matrix: Matrix | null;
  imports: ImportRun[];
}

/** The generic Egyptian demo set (./seed.ts), with its two demo branches renamed to real branch ids. */
export function seedSet(branchIds: { zamalek: string; maadi: string } = { zamalek: "br-zamalek", maadi: "br-maadi" }, org = seed.ORG): BoSet {
  const raw: BoSet = {
    org: seed.ORG,
    branches: seed.BRANCHES,
    warehouses: seed.WAREHOUSES, items: seed.ITEMS, recipes: seed.RECIPES, batches: seed.BATCHES, stockMoves: seed.STOCK_MOVES,
    tempReadings: seed.TEMP_READINGS, purchaseOrders: seed.PURCHASE_ORDERS, transfers: [],
    journals: seed.demoJournals(), budget: seed.BUDGET, periods: seed.PERIODS, accounts: [], suppliers: [],
    drawers: seed.DRAWERS, cashierNames: seed.CASHIER_NAMES, safeMoves: seed.SAFE_MOVES, deposits: seed.DEPOSITS, petty: seed.PETTY,
    employees: seed.EMPLOYEES, leaving: seed.LEAVING, custody: seed.CUSTODY,
    printers: seed.PRINTERS, routes: seed.ROUTES, printJobs: seed.PRINT_JOBS, templates: seed.TEMPLATES,
    approvalRules: seed.APPROVAL_RULES, audit: seed.AUDIT, backups: seed.BACKUPS, settings: [], matrix: null, imports: [],
  };
  // one pass over the whole set: every reference to a demo branch / the demo org now points at the real one
  const json = JSON.stringify(raw).replaceAll('"br-zamalek"', JSON.stringify(branchIds.zamalek)).replaceAll('"br-maadi"', JSON.stringify(branchIds.maadi)).replaceAll(`"${seed.ORG}"`, JSON.stringify(org));
  return JSON.parse(json) as BoSet;
}

export const emptySet = (org: string): BoSet => ({
  org, branches: [], warehouses: [], items: [], recipes: [], batches: [], stockMoves: [], tempReadings: [], purchaseOrders: [], transfers: [],
  journals: [], budget: [], periods: [], accounts: [], suppliers: [], drawers: [], cashierNames: {}, safeMoves: [], deposits: [],
  petty: { limit: 0, cashOnHand: 0, vouchers: [] }, employees: {}, leaving: [], custody: [], printers: [], routes: [], printJobs: [], templates: [],
  approvalRules: [], audit: [], backups: [], settings: [], matrix: null, imports: [],
});

// ───────────────────────────── set → rows ─────────────────────────────
type Ins<T> = Omit<T, "id" | "createdAt" | "updatedAt" | "restaurantId"> & { id?: string; restaurantId: string; createdAt?: string; updatedAt?: string };
export interface BoRows {
  boDocs: Ins<BoDocRow>[];
  boSettings: Ins<BoSettingRow>[];
  boDrawerSessions: Ins<BoDrawerRow>[];
  boCashMoves: Ins<BoCashMoveRow>[];
  boTempReadings: Ins<BoTempRow>[];
  boApprovalRules: Ins<BoApprovalRuleRow>[];
  boPeriods: Ins<BoPeriodRow>[];
  auditLog: Omit<AppAuditRow, "id" | "updatedAt">[];
}

const day = (iso: string | undefined | null) => (iso ? iso.slice(0, 10) : null);
const sumDebit = (j: Journal) => j.lines.reduce((a, l) => a + l.debit, 0);

/** the document rows of a set, in a stable order; `branchOk` says which branch ids exist (others store null) */
export function docsOf(set: BoSet, rid: string, branchOk: (id: string | null | undefined) => boolean, by: string | null = null): Ins<BoDocRow>[] {
  const out: Ins<BoDocRow>[] = [];
  const b = (id: string | null | undefined) => (id && branchOk(id) ? id : null);
  const whBranch = new Map(set.warehouses.map((w) => [w.id, w.branchId]));
  const add = (kind: BoDocKind, code: string, data: object, x: { branchId?: string | null; status?: string; date?: string | null; amount?: number } = {}) =>
    out.push({ restaurantId: rid, kind, code, data: data as Record<string, unknown>, branchId: b(x.branchId), status: x.status ?? "active", date: x.date ?? null, amount: Math.round(x.amount ?? 0), createdBy: by });
  for (const x of set.branches) add("branch", x.id, x, { branchId: x.id });
  for (const x of set.warehouses) add("warehouse", x.id, x, { branchId: x.branchId });
  for (const x of set.items) add("item", x.id, x);
  for (const x of set.recipes) add("recipe", x.id, x, { amount: x.price ?? 0 });
  for (const x of set.batches) add("batch", x.id, x, { branchId: whBranch.get(x.warehouseId), date: x.expiresAt });
  for (const x of set.stockMoves) add("stock_move", x.id, x, { branchId: whBranch.get(x.warehouseId), date: day(x.at) });
  for (const x of set.purchaseOrders) add("po", x.id, x, { branchId: whBranch.get(x.warehouseId), status: x.state });
  for (const x of set.transfers) add("transfer", x.id, x, { branchId: whBranch.get(x.to), status: x.state });
  for (const x of set.journals) add("journal", x.id, x, { branchId: x.branchId, status: x.status, date: x.date, amount: sumDebit(x) });
  for (const x of set.budget) add("budget", `${x.month}:${x.branchId}:${x.account}`, x, { branchId: x.branchId, date: `${x.month}-01`, amount: x.amount });
  for (const x of set.accounts) add("account", x.code, x);
  for (const x of set.suppliers) add("supplier", x.name, x);
  for (const x of set.safeMoves) add("safe_move", x.id, x, { branchId: x.branchId, date: day(x.at), amount: x.amount });
  for (const x of set.deposits) add("deposit", x.id, x, { branchId: x.branchId, status: x.state, date: day(x.preparedAt), amount: x.amount });
  if (set.petty.limit) add("petty", "petty", set.petty, { amount: set.petty.limit });
  add("people", "people", { cashierNames: set.cashierNames, employees: set.employees, leaving: set.leaving });
  for (const x of set.custody) add("custody", x.id, x, { branchId: x.branchId, status: x.state, date: x.issuedAt, amount: x.amount });
  for (const x of set.printers) add("printer", x.id, x, { branchId: x.branchId, status: x.online ? "online" : "offline" });
  for (const x of set.routes) add("route", x.id, x, { branchId: x.branchId });
  for (const x of set.printJobs) add("print_job", x.id, x, { status: x.state, date: day(x.createdAt) });
  for (const x of set.templates) add("template", x.id, x);
  for (const x of set.backups) add("backup", x.id, x, { status: x.ok ? "ok" : "failed", date: day(x.at) });
  if (set.matrix) add("matrix", "roles", { matrix: set.matrix });
  for (const x of set.imports) add("import", x.id, x, { date: day(x.at), amount: x.rows });
  return out;
}

/**
 * Every row of a set. `id(kind, code)` names a row (the local seed uses deterministic ids; omit it in the cloud, where
 * the database makes them). Drawers and their moves need people ids that exist, so the cloud demo leaves them out.
 */
export function toRows(set: BoSet, rid: string, o: { id?: (kind: string, code: string) => string; branchOk?: (id: string | null | undefined) => boolean; drawers?: boolean; now?: string } = {}): BoRows {
  const ok = o.branchOk ?? (() => true);
  const withId = <T extends object>(kind: string, code: string, row: T) => (o.id ? { ...row, id: o.id(kind, code) } : row);
  const at = o.now ?? new Date().toISOString();
  const drawerId = (s: DrawerSession) => (o.id ? o.id("drawer", s.id) : s.id);
  const drawers = o.drawers === false ? [] : set.drawers;
  const whBranch = new Map(set.warehouses.map((w) => [w.id, w.branchId]));
  return {
    boDocs: docsOf(set, rid, ok).map((r) => withId(`doc:${r.kind}`, r.code, r)),
    boSettings: set.settings.filter((s) => s.scope !== "platform").map((s) => withId("setting", `${s.key}:${s.scope}:${s.scopeId}`, { restaurantId: rid, key: s.key, scope: s.scope as BoSettingRow["scope"], scopeId: s.scopeId, value: s.value, updatedBy: null })),
    boDrawerSessions: drawers.map((s) => ({
      id: drawerId(s), restaurantId: rid, branchId: s.branchId, deviceId: s.deviceId, memberId: s.cashierId,
      state: s.state === "closed" ? "reconciled" : s.state, floatAmount: s.float,
      counted: s.counted ?? null, countedTotal: s.counted ? countTotal(s.counted) : null,
      expected: s.counted ? expectedCash(s) : null, diff: s.counted ? countTotal(s.counted) - expectedCash(s) : null,
      voids: s.voids ?? 0, openedAt: s.openedAt, closedAt: s.closedAt ?? null,
    })),
    boCashMoves: drawers.flatMap((s) => s.moves.filter((m) => m.kind !== "float").map((m) => withId("move", m.id, {
      restaurantId: rid, sessionId: drawerId(s), kind: m.kind as BoCashMoveRow["kind"], amount: m.amount, reason: m.reason ?? null, memberId: m.by, approvedBy: m.approvedBy ?? null, at: m.at,
    }))),
    boTempReadings: set.tempReadings.map((t) => withId("temp", t.id, { restaurantId: rid, branchId: (() => { const x = whBranch.get(t.warehouseId); return x && ok(x) ? x : null; })(), warehouseId: t.warehouseId, zone: t.zone, celsius: t.celsius, memberId: null, at: t.at })),
    boApprovalRules: set.approvalRules.map((r) => withId("rule", r.id, { restaurantId: rid, branchId: r.branchId && ok(r.branchId) ? r.branchId : null, action: r.action, minAmount: r.minAmount, chain: r.chain, expiresMin: r.expiresMin })),
    boPeriods: set.periods.map((p) => withId("period", `${p.month}:${p.branchId}`, { restaurantId: rid, branchId: p.branchId === "all" || !ok(p.branchId) ? null : p.branchId, month: p.month, state: p.state, lockedBy: null, lockedAt: p.lockedAt ?? null })),
    auditLog: set.audit.map((a) => ({
      restaurantId: rid, createdAt: a.at, branchId: a.branchId && ok(a.branchId) ? a.branchId : null, actorId: null, action: a.action, entity: a.entity, entityId: a.entityId,
      data: { actorName: a.actor, role: a.role, device: a.device ?? null, ...(a.before ? { before: a.before } : {}), ...(a.after ? { after: a.after } : {}) }, approvedBy: null,
    })).map((r) => ({ ...r, createdAt: r.createdAt ?? at })),
  };
}

// ───────────────────────────── rows → set ─────────────────────────────
export interface BoRowsIn {
  boDocs: readonly BoDocRow[];
  boSettings: readonly BoSettingRow[];
  boDrawerSessions: readonly BoDrawerRow[];
  boCashMoves: readonly BoCashMoveRow[];
  boTempReadings: readonly BoTempRow[];
  boApprovalRules: readonly BoApprovalRuleRow[];
  boPeriods: readonly BoPeriodRow[];
  auditLog?: readonly AppAuditRow[];
  branches?: readonly { id: string; name: { ar: string } | string }[];
  memberships?: readonly Pick<Membership, "id" | "name" | "role">[];
}

const byAt = <T,>(f: (x: T) => string) => (a: T, b: T) => f(a).localeCompare(f(b));

export function fromRows(r: BoRowsIn, org: string): BoSet {
  const set = emptySet(org);
  const docs = new Map<BoDocKind, BoDocRow[]>();
  for (const d of r.boDocs) (docs.get(d.kind) ?? docs.set(d.kind, []).get(d.kind)!).push(d);
  const of = <T,>(k: BoDocKind) => (docs.get(k) ?? []).map((d) => d.data as unknown as T);
  const names = new Map((r.memberships ?? []).map((m) => [m.id, m]));

  // branches: the app's branches, with the back office's own figures (headcount, area) where it has them
  const meta = new Map(of<BoBranch>("branch").map((b) => [b.id, b]));
  const appBranches = (r.branches ?? []).map((b) => ({ id: b.id, name: typeof b.name === "string" ? b.name : b.name.ar }));
  set.branches = appBranches.length
    ? appBranches.filter((b) => meta.has(b.id) || !meta.size).map((b) => ({ sales: 0, headcount: 0, area: 0, ...meta.get(b.id), id: b.id, name: b.name }))
    : [...meta.values()];
  set.warehouses = of<Warehouse>("warehouse");
  set.items = of<StoreItem>("item");
  set.recipes = of<Recipe>("recipe");
  set.batches = of<Batch>("batch");
  set.stockMoves = of<StockMove>("stock_move").sort(byAt((m) => m.at));
  set.purchaseOrders = of<PurchaseOrder>("po");
  set.transfers = of<Transfer>("transfer");
  set.journals = of<Journal>("journal").sort(byAt((j) => j.date));
  set.budget = of<BudgetLine>("budget");
  set.accounts = of<BoAccount>("account");
  set.suppliers = of<Supplier>("supplier");
  set.safeMoves = of<SafeMove>("safe_move").sort(byAt((m) => m.at));
  set.deposits = of<BankDeposit>("deposit").sort(byAt((d) => d.preparedAt));
  set.petty = of<PettyBox>("petty")[0] ?? set.petty;
  const people = of<{ cashierNames: Record<string, string>; employees: Record<string, string>; leaving: string[] }>("people")[0];
  set.cashierNames = { ...(people?.cashierNames ?? {}) };
  for (const m of r.memberships ?? []) set.cashierNames[m.id] ??= m.name;
  set.employees = people?.employees ?? {};
  set.leaving = people?.leaving ?? [];
  set.custody = of<CustodyItem>("custody");
  set.printers = of<Printer>("printer");
  set.routes = of<RouteRule>("route");
  set.printJobs = of<PrintJob>("print_job").sort(byAt((j) => j.createdAt));
  set.templates = of<PrintTemplate>("template");
  set.backups = of<BackupRun>("backup").sort(byAt((b) => b.at));
  set.matrix = of<{ matrix: Matrix }>("matrix")[0]?.matrix ?? null;
  set.imports = of<ImportRun>("import").sort(byAt((i) => i.at));

  const moves = new Map<string, BoCashMoveRow[]>();
  for (const m of r.boCashMoves) (moves.get(m.sessionId) ?? moves.set(m.sessionId, []).get(m.sessionId)!).push(m);
  set.drawers = r.boDrawerSessions.map((s) => ({
    id: s.id, orgId: org, branchId: s.branchId, deviceId: s.deviceId, cashierId: s.memberId, openedAt: s.openedAt, closedAt: s.closedAt ?? undefined,
    state: s.state, float: s.floatAmount, voids: s.voids, counted: (s.counted ?? undefined) as DenomCount | undefined,
    moves: (moves.get(s.id) ?? []).sort(byAt((m) => m.at)).map((m) => ({ id: m.id, kind: m.kind, amount: m.amount, at: m.at, by: m.memberId, reason: m.reason ?? undefined, approvedBy: m.approvedBy ?? undefined })),
  })).sort(byAt((s) => s.openedAt));
  set.tempReadings = r.boTempReadings.map((t) => ({ id: t.id, warehouseId: t.warehouseId, zone: t.zone, at: t.at, celsius: Number(t.celsius), by: t.memberId ?? "" })).sort(byAt((t) => t.at));
  set.approvalRules = r.boApprovalRules.map((x) => ({ id: x.id, action: x.action, minAmount: Number(x.minAmount), chain: x.chain, expiresMin: x.expiresMin, ...(x.branchId ? { branchId: x.branchId } : {}) }));
  set.periods = r.boPeriods.map((p) => ({ month: p.month, branchId: p.branchId ?? "all", state: p.state, ...(p.lockedBy ? { lockedBy: p.lockedBy } : {}), ...(p.lockedAt ? { lockedAt: p.lockedAt } : {}) })).sort(byAt((p) => p.month));
  set.settings = r.boSettings.map((s) => ({ key: s.key, scope: s.scope, scopeId: s.scopeId, value: s.value }));
  set.audit = (r.auditLog ?? []).map((a) => {
    const d = (a.data ?? {}) as Record<string, unknown>;
    const who = a.actorId ? names.get(a.actorId) : undefined;
    return {
      id: a.id, at: a.createdAt, actor: who?.name ?? (d.actorName as string) ?? "—", role: who?.role ?? (d.role as string) ?? "", action: a.action, entity: a.entity, entityId: a.entityId ?? "",
      ...(a.branchId ? { branchId: a.branchId } : {}), ...(d.device ? { device: String(d.device) } : {}),
      ...(d.before ? { before: d.before as Record<string, unknown> } : {}),
      after: (d.after as Record<string, unknown>) ?? Object.fromEntries(Object.entries(d).filter(([k]) => !["actorName", "role", "device", "before"].includes(k))),
    };
  }).sort((a, b) => b.at.localeCompare(a.at));
  return set;
}

/** true when the restaurant has not started its back office yet */
export const isEmpty = (r: Pick<BoRowsIn, "boDocs" | "boDrawerSessions">) => r.boDocs.length === 0 && r.boDrawerSessions.length === 0;
