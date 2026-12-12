/**
 * branchDocs ↔ typed state. `readState` turns the rows into the typed lists every screen uses; the write helpers keep
 * one row per key (profile per branch, rules per scope …), number the documents and write the audit log.
 */
import type { Db } from "@/data/hooks";
import type {
  ApprovalChain, Brand, BranchBudget, BranchDayStat, BranchDoc, BranchDocKind, BranchLive, BranchProfile, BranchesSettings, HeadcountTarget, PolicyPush,
  RuleLayer, SourceNode, SourcingRule, StaffAssignment, StockPos, StaffLoan, TableStateMark, TransferDoc, WaitlistEntry,
} from "@/data/branchTypes";
import { nowIso } from "@/lib/time";
import { mergeSettings } from "./settings";
import { isLiveLayer, type OverrideRequest } from "./governance";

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
    budgets: k("budget").map(of<BranchBudget>),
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
