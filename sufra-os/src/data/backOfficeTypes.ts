/**
 * Back-office (المكتب الخلفي) types — finance, cash box, custody, stores, recipe formulas, printing and the control panel.
 * Spec: docs/spec/back-office.md. Pure logic lives in src/modules/cc/backoffice/*.ts.
 *
 * Money is always an integer number of piastres (قرش, 1 EGP = 100 pt) so sums never drift. Quantities are numbers in
 * the item's base unit (g, ml, pc). Every record carries orgId and (when it belongs to one) branchId.
 */

import type { TenantRow } from "./types";

export type Pt = number; // piastres
export type Scope = "platform" | "org" | "branch" | "role" | "user" | "device";
export type Lang = { ar: string; en: string };

// ───────────────────────────── finance ─────────────────────────────
export type AccountClass = "asset" | "liability" | "equity" | "revenue" | "expense";
export interface BoAccount {
  code: string;
  name: Lang;
  cls: AccountClass;
  parent: string | null;
  /** posting accounts take journal lines; headers only sum */
  postable: boolean;
  /** cash-flow bucket for the indirect statement */
  cf?: "cash" | "operating" | "investing" | "financing" | "noncash";
  /** a P&L line group (food cost, labour, occupancy …) */
  group?: "sales" | "other_income" | "food_cost" | "beverage_cost" | "packaging" | "labour" | "occupancy" | "marketing" | "admin" | "depreciation" | "finance" | "tax" | "waste";
}

export interface JournalLine { account: string; debit: Pt; credit: Pt; costCentre?: string; memo?: string }
export type JournalSource = "sale" | "refund" | "purchase" | "payroll" | "waste" | "cash" | "custody" | "transfer" | "manual" | "closing" | "depreciation" | "logistics"; // logistics: freight, penalties, COD, payouts (src/modules/logistics/lib/posting.ts)
export type JournalStatus = "draft" | "pending_approval" | "posted" | "reversed";
export interface Journal {
  id: string;
  orgId: string;
  branchId: string;
  date: string; // YYYY-MM-DD Africa/Cairo
  source: JournalSource;
  ref: string;
  memo: string;
  status: JournalStatus;
  lines: JournalLine[];
}

export interface SaleDoc {
  id: string; orgId: string; branchId: string; date: string;
  net: Pt; discount: Pt; service: Pt; vat: Pt; tableTax?: Pt; deliveryFee?: Pt;
  payments: SaleTender[];
  /** theoretical cost of what was sold (recipe roll-up) */
  cogs: Pt;
  channel: "dine_in" | "takeaway" | "delivery" | "aggregator";
}
/**
 * One tender on a sale. `amount` is what it settles of the bill. Cash may carry `rounding` (POS payments.rounding:
 * + the guest paid more than due, − less; the drawer holds amount + rounding) and a foreign currency (payments.currency,
 * fx_amount, fx_rate): `tendered` is the EGP value recorded at the till (fx_amount × fx_rate cut to piastres); the change
 * above `amount` was given back in EGP from the drawer.
 */
export interface SaleTender {
  /** the POS payment id: a tender is posted once however often it is fed in */
  id?: string;
  method: "cash" | "card" | "wallet" | "instapay" | "aggregator" | "house";
  amount: Pt;
  rounding?: Pt;
  currency?: string | null;
  fxAmount?: number | null;
  fxRate?: number | null;
  tendered?: Pt | null;
}
export interface PurchaseDoc { id: string; orgId: string; branchId: string; date: string; supplierId: string; net: Pt; vat: Pt; paid: Pt; paidFrom?: "cash" | "bank"; category: "food" | "beverage" | "packaging" | "cleaning" }
export interface PayrollDoc { id: string; orgId: string; branchId: string; month: string; gross: Pt; employeeInsurance: Pt; employerInsurance: Pt; incomeTax: Pt; advancesRecovered: Pt }
export interface WasteDoc { id: string; orgId: string; branchId: string; date: string; value: Pt; reason: WasteReason }
export type WasteReason = "expired" | "spoiled" | "overproduction" | "dropped" | "returned" | "staff_meal" | "trim" | "other";

export interface BudgetLine { account: string; month: string; branchId: string; amount: Pt }
export interface Period { month: string; branchId: string | "all"; state: "open" | "soft_closed" | "locked"; lockedBy?: string; lockedAt?: string }

// ───────────────────────────── cash box ─────────────────────────────
export type Denomination = 20000 | 10000 | 5000 | 2000 | 1000 | 500 | 100 | 50 | 25; // piastres: 200,100,50,20,10,5,1 EGP, 50pt, 25pt
export type DenomCount = Partial<Record<Denomination, number>>;
export type CashMoveKind = "float" | "sale" | "refund" | "drop" | "pay_in" | "pay_out" | "tip_out";
export interface CashMove { id: string; kind: CashMoveKind; amount: Pt; at: string; by: string; reason?: string; approvedBy?: string }
export type DrawerState = "closed" | "open" | "counting" | "counted" | "reconciled";
export interface DrawerSession {
  id: string; orgId: string; branchId: string; deviceId: string; cashierId: string;
  openedAt: string; closedAt?: string; state: DrawerState;
  float: Pt; moves: CashMove[];
  /** the cashier's own count; with blind count the expected figure is hidden until it is in */
  counted?: DenomCount;
  voids?: number;
}
export interface SafeMove { id: string; branchId: string; at: string; kind: "drop_in" | "float_out" | "float_back" | "deposit_out" | "petty_out" | "adjust"; amount: Pt; by: string; witness?: string; ref?: string }
export interface BankDeposit { id: string; branchId: string; slip: string; amount: Pt; preparedAt: string; state: "prepared" | "in_transit" | "banked" | "mismatch"; bankedAmount?: Pt; bankedAt?: string }

// ───────────────────────────── custody ─────────────────────────────
export type CustodyKind = "cash" | "asset";
export type CustodyState = "requested" | "approved" | "handed" | "partially_settled" | "settled" | "returned" | "written_off" | "rejected";
export interface Receipt { id: string; amount: Pt; date: string; vendor: string; category: string; photo?: boolean; approved?: boolean }
export interface CustodyItem {
  id: string; orgId: string; branchId: string; employeeId: string; kind: CustodyKind;
  title: string; amount: Pt; // cash amount or the asset's book value
  issuedAt: string; dueAt: string; state: CustodyState;
  receipts: Receipt[]; returned: Pt;
  handover?: { signedBy: string; witness?: string; at: string; condition?: AssetCondition };
  returnDoc?: { at: string; condition: AssetCondition; deduction: Pt; receivedBy: string };
}
export type AssetCondition = "new" | "good" | "fair" | "damaged" | "lost";

// ───────────────────────────── stores ─────────────────────────────
export type StorageCondition = "dry" | "chilled" | "frozen" | "ambient";
export interface Warehouse { id: string; orgId: string; branchId: string | null; name: string; central: boolean; zones: StorageCondition[] }
export interface UnitConv { unit: string; toBase: number } // 1 unit = toBase base units
export interface StoreItem {
  id: string; name: Lang; baseUnit: "g" | "ml" | "pc"; units: UnitConv[];
  storage: StorageCondition; category: string; shelfDays: number;
  par: Record<string, number>; // warehouseId → par qty (base)
  reorderPoint?: Record<string, number>;
  /** expected yield of usable product, 0..1 (AP → EP) */
  yield: number;
  /** piastres per base unit (fractional: rice at 42 EGP/kg = 4.2 pt/g) */
  lastCost: number;
}
export interface Batch { id: string; itemId: string; warehouseId: string; qty: number; unitCost: number; receivedAt: string; expiresAt: string | null; lot?: string }
export type MoveKind = "receive" | "issue" | "transfer_out" | "transfer_in" | "adjust" | "waste" | "count";
export interface StockMove { id: string; itemId: string; warehouseId: string; kind: MoveKind; qty: number; unitCost: number; at: string; reason?: string; ref?: string }
export type CountMode = "full" | "cycle" | "blind";
export interface CountLine { itemId: string; expected: number; counted: number | null; unitCost: number }
export interface StockCount { id: string; warehouseId: string; mode: CountMode; state: "draft" | "counting" | "submitted" | "approved" | "posted"; lines: CountLine[]; at: string }
export interface PoLine { itemId: string; qty: number; unitPrice: number }
export interface PurchaseOrder { id: string; supplierId: string; warehouseId: string; lines: PoLine[]; state: "draft" | "sent" | "partial" | "received" | "closed" | "cancelled"; marketGrnId?: string }
export interface TempReading { id: string; warehouseId: string; zone: StorageCondition; at: string; celsius: number; by: string }
export interface Transfer { id: string; from: string; to: string; lines: { itemId: string; sent: number; received: number | null }[]; state: "requested" | "dispatched" | "received" | "disputed" }

// ───────────────────────────── recipes (formulas only) ─────────────────────────────
export interface RecipeLine { ref: { kind: "item"; id: string } | { kind: "recipe"; id: string }; qty: number /* base units, as-served (EP) */ }
export interface Recipe { id: string; name: Lang; yieldQty: number; /** portions / base units this recipe makes */ lines: RecipeLine[]; sub: boolean; price?: Pt; packaging?: Partial<Record<"dine_in" | "takeaway" | "delivery" | "aggregator", Pt>> }

// ───────────────────────────── printing ─────────────────────────────
export type PrinterKind = "receipt" | "kitchen" | "label" | "report";
export interface Printer { id: string; branchId: string; name: string; kind: PrinterKind; station?: string; connection: "lan" | "usb" | "bluetooth" | "cloud"; address: string; width: 58 | 80; online: boolean; failoverId?: string; copies: number; codepage: "raster" | "cp864" | "cp1256" }
export interface RouteRule { id: string; branchId: string; category?: string; channel?: SaleDoc["channel"]; station: string; printerId: string; priority: number }
export type PrintJobState = "queued" | "sending" | "printed" | "failed" | "rerouted" | "cancelled";
export interface PrintJob { id: string; printerId: string; kind: PrinterKind; ref: string; createdAt: string; state: PrintJobState; attempts: number; reprintOf?: string; reason?: string; by?: string }
export type TemplateBlock =
  | { t: "logo" } | { t: "text"; text: string; align?: "start" | "center" | "end"; bold?: boolean; size?: 1 | 2 }
  | { t: "line" } | { t: "items" } | { t: "totals" } | { t: "qr"; field: "eta" | "feedback" | "menu" } | { t: "field"; label: string; field: string } | { t: "barcode"; field: string }
  /** the restaurant / branch name, address and tax number, centred */
  | { t: "header" }
  /** closing lines (thank-you, returns policy, social handle), centred */
  | { t: "footer"; text: string };
export interface PrintTemplate { id: string; kind: PrinterKind; name: string; blocks: TemplateBlock[]; width: 58 | 80 }

// ───────────────────────────── control panel ─────────────────────────────
export type SettingType = "boolean" | "number" | "money" | "percent" | "enum" | "text" | "time" | "days";
export interface SettingDef {
  key: string; headline: Headline; label: Lang; help?: Lang; type: SettingType;
  default: unknown; scope: Scope; options?: string[]; min?: number; max?: number;
}
export type Headline = "finance" | "cash" | "custody" | "stores" | "recipes" | "printing" | "control" | "smart";
export interface SettingValue { key: string; scope: Scope; scopeId: string; value: unknown }
export interface ApprovalRule { id: string; action: ApprovalAction; minAmount: Pt; chain: ("manager" | "accountant" | "owner" | "admin")[]; expiresMin: number; branchId?: string }
export type ApprovalAction = "pay_out" | "pay_in" | "adjustment" | "waste" | "manual_journal" | "custody_issue" | "custody_writeoff" | "reprint" | "period_unlock" | "price_change" | "transfer" | "refund";
export interface ApprovalRequest { id: string; action: ApprovalAction; amount: Pt; branchId: string; requestedBy: string; at: string; steps: { role: string; by?: string; at?: string; decision?: "approved" | "rejected" }[]; state: "pending" | "approved" | "rejected" | "expired" }
export interface AuditEntry { id: string; at: string; actor: string; role: string; action: string; entity: string; entityId: string; branchId?: string; device?: string; before?: Record<string, unknown>; after?: Record<string, unknown> }
export interface BackupRun { id: string; at: string; kind: "auto" | "manual"; ok: boolean; sizeMb: number; tables: number }

// ───────────────────────────── smart layer ─────────────────────────────
export type Severity = "info" | "warn" | "critical";
export interface SmartAlert { id: string; kind: "cash_variance" | "par_suggestion" | "expiry_push" | "food_cost_drift" | "fraud_pattern" | "temperature" | "custody_overdue" | "budget_overrun" | "backup_stale" | "eta_not_ready"; severity: Severity; title: Lang; detail: string; branchId?: string; ref?: string }

// ───────────────────────────── stored rows (migration 0133, src/data adapters) ─────────────────────────────
/** what a `boDocs` row holds in `data`, by kind */
export type BoDocKind =
  | "journal" | "budget" | "safe_move" | "deposit" | "petty" | "people" | "custody" | "account" | "supplier" | "import" | "backup"
  | "branch" | "warehouse" | "item" | "recipe" | "batch" | "stock_move" | "po" | "transfer"
  | "printer" | "route" | "print_job" | "template"
  | "matrix";
/** bo_docs: one back-office document; `code` is the document's own id, `data` the typed record */
export interface BoDocRow extends TenantRow {
  branchId: string | null;
  kind: BoDocKind;
  code: string;
  status: string;
  date: string | null;
  amount: Pt;
  data: Record<string, unknown>;
  createdBy: string | null;
}
/** bo_settings: one override of one setting at one scope */
export interface BoSettingRow extends TenantRow { key: string; scope: Exclude<Scope, "platform">; scopeId: string; value: unknown; updatedBy: string | null }
/** bo_drawer_sessions: `expected` / `diff` are written by bo_submit_count only */
export interface BoDrawerRow extends TenantRow {
  branchId: string; deviceId: string; memberId: string;
  state: "open" | "counting" | "counted" | "reconciled";
  floatAmount: Pt; counted: DenomCount | null; countedTotal: Pt | null; expected: Pt | null; diff: Pt | null;
  voids: number; openedAt: string; closedAt: string | null;
}
export interface BoCashMoveRow extends TenantRow { sessionId: string; kind: Exclude<CashMoveKind, "float">; amount: Pt; reason: string | null; memberId: string; approvedBy: string | null; at: string }
export interface BoTempRow extends TenantRow { branchId: string | null; warehouseId: string; zone: StorageCondition; celsius: number; memberId: string | null; at: string }
export interface BoApprovalRuleRow extends TenantRow { branchId: string | null; action: ApprovalAction; minAmount: Pt; chain: ApprovalRule["chain"]; expiresMin: number }
export interface BoPeriodRow extends TenantRow { branchId: string | null; month: string; state: Period["state"]; lockedBy: string | null; lockedAt: string | null }
