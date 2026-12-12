/**
 * branchDocs ↔ typed state. `readState` turns the rows into the typed lists every screen uses; the write helpers keep
 * one row per key (profile per branch, rules per scope …), number the documents and write the audit log.
 */
import { makeDb, type Db } from "@/data/hooks";
import type { Repo } from "@/data/repo";
import type {
  ApprovalChain, Brand, BranchBudget, BudgetSpend, BranchDayStat, BranchDoc, BranchDocKind, BranchLive, BranchProfile, BranchesSettings, HeadcountTarget, PolicyPush,
  RuleLayer, SourceNode, SourcingRule, StaffAssignment, StockPos, StaffLoan, TableStateMark, TransferDoc, WaitlistEntry,
} from "@/data/branchTypes";
import { nowIso } from "@/lib/time";
import { mergeSettings } from "./settings";
import { isLiveLayer, type OverrideRequest } from "./governance";
import { spendAdjustStep, spendCode, spendStep } from "./sourcing";

export interface Rowed<T> {
  id: string;
  status: string;
  branchId: string | null;
  createdAt: string;
  updatedAt: string;
  data: T;
}
export interface BranchState {
  settingsId: string | null;
  settings: BranchesSettings;
  brands: Rowed<Brand>[];
  profiles: Rowed<BranchProfile>[];
  layers: Rowed<RuleLayer>[];
  /** branch rule changes waiting for HQ («تعديل الفرع محتاج موافقة») */
  requests: Rowed<OverrideRequest>[];
  assignments: Rowed<StaffAssignment>[];
  loans: Rowed<StaffLoan>[];
  headcount: Rowed<HeadcountTarget>[];
  sources: Rowed<SourceNode>[];
  sourcing: Rowed<SourcingRule>[];
  transfers: Rowed<TransferDoc>[];
  budgets: Rowed<BranchBudget>[];
  /** purchases recorded against the budgets (recordSpend), reversed ones included */
  spends: Rowed<BudgetSpend>[];
  chains: Rowed<ApprovalChain>[];
  policies: Rowed<PolicyPush>[];
  dayStats: BranchDayStat[];
  live: BranchLive[];
  waitlist: Rowed<WaitlistEntry>[];
  marks: TableStateMark[];
  stock: StockPos[];
  /** every row as read (for «الاحتفاظ بالسجل» pruning) */
  rows: BranchDoc[];
}

const of = <T,>(d: BranchDoc): Rowed<T> => ({ id: d.id, status: d.status, branchId: d.branchId, createdAt: d.createdAt, updatedAt: d.updatedAt, data: d.data as unknown as T });

export function readState(docs: BranchDoc[]): BranchState {
  const k = (kind: BranchDocKind) => docs.filter((d) => d.kind === kind);
  const settingsDoc = k("settings")[0] ?? null;
  return {
    settingsId: settingsDoc?.id ?? null,
    settings: mergeSettings(settingsDoc?.data),
    brands: k("brand").map(of<Brand>),
    profiles: k("profile").map(of<BranchProfile>),
    layers: k("rules").filter((d) => isLiveLayer(d.status)).map(of<RuleLayer>),
    requests: k("rules").filter((d) => d.status === "pending").map(of<OverrideRequest>).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    assignments: k("assignment").map(of<StaffAssignment>),
    loans: k("loan").map(of<StaffLoan>),
    headcount: k("headcount").map(of<HeadcountTarget>),
    sources: k("source").map(of<SourceNode>),
    sourcing: k("sourcing").map(of<SourcingRule>),
    transfers: k("transfer").map(of<TransferDoc>).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    budgets: k("budget").filter((d) => !(d.code ?? "").startsWith("spend:")).map(of<BranchBudget>),
    spends: k("budget").filter((d) => (d.code ?? "").startsWith("spend:")).map(of<BudgetSpend>),
    chains: k("chain").map(of<ApprovalChain>),
    policies: k("policy").map(of<PolicyPush>).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    dayStats: k("day-stat").map((d) => d.data as unknown as BranchDayStat),
    live: k("live").map((d) => d.data as unknown as BranchLive),
    waitlist: k("waitlist").map(of<WaitlistEntry>).sort((a, b) => a.data.joinedAt.localeCompare(b.data.joinedAt)),
    marks: k("table-state").map((d) => d.data as unknown as TableStateMark),
    stock: k("stock-pos").map((d) => d.data as unknown as StockPos),
    rows: docs,
  };
}

interface Put {
  kind: BranchDocKind;
  code: string;
  name: string;
  branchId: string | null;
  status?: string;
  date?: string | null;
  amount?: number;
  data: object;
}
/** insert or update the row of a kind with this code (one row per key) and audit it */
export async function putDoc(db: Db, p: Put, existingId?: string | null, auditAction?: string): Promise<BranchDoc> {
  const fields = { kind: p.kind, code: p.code, name: p.name, branchId: p.branchId, status: p.status ?? "active", date: p.date ?? null, amount: p.amount ?? 0, data: p.data as Record<string, unknown> };
  let id = existingId ?? null;
  if (!id) {
    const [row] = await db.list("branchDocs", { where: { kind: p.kind, code: p.code } });
    id = row?.id ?? null;
  }
  const saved = id ? await db.update("branchDocs", id, fields) : await db.insert("branchDocs", { ...fields, createdBy: db.actorId ?? null });
  await db.audit(auditAction ?? `branches.${p.kind}`, "branchDocs", saved.id, { code: p.code, status: fields.status });
  return saved;
}
/** a new numbered document (transfer, loan, policy, waitlist entry) */
export async function addDoc(db: Db, p: Put, auditAction?: string): Promise<BranchDoc> {
  const saved = await db.insert("branchDocs", { kind: p.kind, code: p.code, name: p.name, branchId: p.branchId, status: p.status ?? "active", date: p.date ?? nowIso().slice(0, 10), amount: p.amount ?? 0, data: p.data as Record<string, unknown>, createdBy: db.actorId ?? null });
  await db.audit(auditAction ?? `branches.${p.kind}.add`, "branchDocs", saved.id, { code: p.code });
  return saved;
}
export async function patchDoc(db: Db, id: string, patch: { status?: string; data?: object; amount?: number; name?: string }, auditAction: string, before?: Record<string, unknown>) {
  const saved = await db.update("branchDocs", id, patch as never);
  await db.audit(auditAction, "branchDocs", id, { before: before ?? null, after: { status: patch.status ?? null } });
  return saved;
}
export const removeDoc = async (db: Db, id: string, auditAction: string) => {
  await db.remove("branchDocs", id);
  await db.audit(auditAction, "branchDocs", id, {});
};

type RpcClient = { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }> };
/**
 * A branch acknowledges an HQ policy. On Supabase the policy row is HQ-only, so a branch manager goes through the
 * `branch_policy_ack` function (0114), which checks the branch is theirs and writes the ack and the audit; locally the
 * row is patched.
 */
export async function ackPolicy(db: Db, docId: string, policy: PolicyPush, branchId: string, by: string): Promise<void> {
  if (db.repo.kind === "supabase") {
    const client = (db.repo as unknown as { client: RpcClient }).client;
    const { error } = await client.rpc("branch_policy_ack", { p_doc: docId, p_branch: branchId });
    if (error) throw new Error(error.message);
    return;
  }
  await patchDoc(db, docId, { data: { ...policy, acks: { ...policy.acks, [branchId]: { at: nowIso(), by } } } }, "hq.policy.ack");
}

/* ───────────── budget spend from purchases (Market) ───────────── */

export interface SpendInput {
  branchId: string;
  amount: number;
  source: BudgetSpend["source"];
  /** budget category it counts against (default "*": the branch's overall budget) */
  category?: string;
  /** YYYY-MM (Cairo); default this month */
  month?: string;
}
async function spendOp(db: Db, x: SpendInput, op: "record" | "reverse"): Promise<{ status: "spent" | "reversed"; changed: boolean }> {
  if (db.repo.kind === "supabase") {
    // the server reads amount, branch and month from the order row itself and checks the caller works in that branch (0119)
    const client = (db.repo as unknown as { client: RpcClient }).client;
    const { data, error } = await client.rpc("branch_budget_spend", { p_type: x.source.type, p_source: x.source.id, p_reverse: op === "reverse", p_category: x.category ?? "*" });
    if (error) throw new Error(error.message);
    const st = (data as { status?: string } | null)?.status === "reversed" ? "reversed" : "spent";
    return { status: st, changed: true };
  }
  const at = nowIso();
  const code = spendCode(x.source);
  const [row] = await db.list("branchDocs", { where: { kind: "budget", code } });
  const spend: BudgetSpend = { branchId: x.branchId, month: x.month ?? localMonth(), category: x.category || "*", amount: Math.round(x.amount), source: x.source, at, reversedAt: null };
  const step = spendStep(row ? { status: row.status, data: row.data as unknown as BudgetSpend } : null, op, spend, at);
  if (step.write === "insert") {
    const saved = await db.insert("branchDocs", { kind: "budget", code, name: x.source.type, branchId: x.branchId, status: step.status, date: `${step.data.month}-01`, amount: step.data.amount, data: step.data as unknown as Record<string, unknown>, createdBy: db.actorId ?? null });
    await db.audit(op === "record" ? "branches.budget.spend" : "branches.budget.spend.reverse", "branchDocs", saved.id, { source: x.source, amount: step.data.amount });
  } else if (step.write === "update" && row) {
    await patchDoc(db, row.id, { status: step.status, data: step.data }, "branches.budget.spend.reverse");
  }
  return { status: step.status, changed: step.write !== null };
}
const localMonth = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
/** count a purchase against its branch's budget this month. Idempotent per source id (a second call is a no-op). */
export const recordSpend = (db: Db, x: SpendInput) => spendOp(db, x, "record");
/** take a purchase back out of the budget (cancelled / declined / refunded). Final: a later recordSpend will not re-count it. */
export const recordSpendReversal = (db: Db, x: SpendInput) => spendOp(db, x, "reverse");
/**
 * the order's supplier takes its own rejected / cancelled order back out of the restaurant's budget. Suppliers hold a
 * Repo, not a restaurant Db: on Supabase `branch_budget_spend` (0122) lets the supplier member reverse only, only
 * its own order, only once the order is rejected or cancelled; locally the same reversal is written directly.
 */
export const recordSpendReversalAsSupplier = (repo: Repo, x: SpendInput & { restaurantId: string }) =>
  spendOp(makeDb(repo, x.restaurantId, x.branchId, null), x, "reverse");

export interface SpendAdjustInput extends SpendInput {
  /** one id per refund / credit note: a second call with the same id is a no-op */
  adjustId: string;
  /** negative: how much comes off the recorded spend (clamped at zero) */
  delta: number;
}
/**
 * a partial refund or dispute settlement lowers a recorded purchase. Idempotent per adjustment id, never below zero,
 * a reversed spend is left alone. When the original record never landed it is counted first (unless reversed).
 */
export async function recordSpendAdjust(db: Db, x: SpendAdjustInput): Promise<{ amount: number | null; changed: boolean }> {
  if (!(x.delta < 0) || !x.adjustId) return { amount: null, changed: false };
  if (db.repo.kind === "supabase") {
    const client = (db.repo as unknown as { client: RpcClient }).client;
    const { data, error } = await client.rpc("branch_budget_spend_adjust", { p_type: x.source.type, p_source: x.source.id, p_adjust_id: x.adjustId, p_delta: Math.round(x.delta) });
    if (error) throw new Error(error.message);
    const amt = (data as { amount?: number } | null)?.amount;
    return { amount: typeof amt === "number" ? amt : null, changed: true };
  }
  const code = spendCode(x.source);
  let [row] = await db.list("branchDocs", { where: { kind: "budget", code } });
  if (!row) {
    await spendOp(db, x, "record");
    [row] = await db.list("branchDocs", { where: { kind: "budget", code } });
    if (!row) return { amount: null, changed: false };
  }
  const cur = row.data as unknown as BudgetSpend;
  const next = spendAdjustStep({ status: row.status, data: cur }, x.adjustId, x.delta);
  if (!next) return { amount: row.status === "spent" ? cur.amount : null, changed: false };
  await db.update("branchDocs", row.id, { amount: next.amount, data: next as unknown as Record<string, unknown> });
  await db.audit("branches.budget.spend.adjust", "branchDocs", row.id, { source: x.source, adjustment: x.adjustId, delta: Math.round(x.delta), amount: next.amount });
  return { amount: next.amount, changed: true };
}
