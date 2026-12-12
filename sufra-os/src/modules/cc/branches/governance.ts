/**
 * Rule governance and history (pure): «تعديل الفرع محتاج موافقة» turns a branch's rule change into a request HQ
 * approves; «تنبيه الإدارة لما فرع يعدل» lists what branches changed; «الاحتفاظ بالسجل» decides which operational rows
 * are old enough to delete. Documents (transfers, loans, policies) are never pruned: they are the paper trail.
 */
import type { BranchDoc, BranchDocKind, BranchesSettings, RuleKey, RuleLayer, RuleScope } from "@/data/branchTypes";
import { addDays } from "./geo";

/** statuses of a rules row that is a request, not the rule book */
export const REQUEST_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;
export const isLiveLayer = (status: string) => !(REQUEST_STATUSES as readonly string[]).includes(status);

export interface OverrideRequest extends RuleLayer {
  request?: { by: string; byName: string; at: string; keys: RuleKey[]; decidedBy?: string; decidedAt?: string; reason?: string };
}

/** does saving at this scope have to wait for HQ? (HQ itself — who may lock rules — saves directly) */
export const needsApproval = (s: BranchesSettings, scope: RuleScope, isHq: boolean) => s.rules.overrideNeedsApproval && scope === "branch" && !isHq;

/** the keys whose value or lock differs between two versions of a layer */
export function changedKeys(before: Pick<RuleLayer, "values" | "locked"> | null, after: Pick<RuleLayer, "values" | "locked">): RuleKey[] {
  const keys = new Set<RuleKey>([...Object.keys(before?.values ?? {}), ...Object.keys(after.values)] as RuleKey[]);
  for (const k of [...(before?.locked ?? []), ...after.locked]) keys.add(k);
  return [...keys].filter((k) => JSON.stringify(before?.values[k]) !== JSON.stringify(after.values[k]) || (before?.locked.includes(k) ?? false) !== after.locked.includes(k)).sort();
}

/** the layer HQ applies when it approves a request (the request note is dropped) */
export function applyRequest(req: OverrideRequest): RuleLayer {
  const { request: _r, ...layer } = req;
  void _r;
  return { ...layer, effectiveFrom: layer.effectiveFrom ?? null };
}

export interface OverrideNotice {
  id: string;
  branchId: string;
  at: string;
  keys: RuleKey[];
  pending: boolean;
  by: string;
}
/**
 * what HQ should hear about: branch rule changes since `since` (when «تنبيه الإدارة لما فرع يعدل» is on) and every
 * request still waiting (always — a request nobody sees is a request nobody approves)
 */
export function overrideNotices(rows: { id: string; status: string; branchId: string | null; updatedAt: string; createdBy?: string | null; data: OverrideRequest }[], s: BranchesSettings, since: string): OverrideNotice[] {
  const out: OverrideNotice[] = [];
  for (const r of rows) {
    if (r.data.scope !== "branch" || !r.branchId) continue;
    if (r.status === "pending") out.push({ id: r.id, branchId: r.branchId, at: r.data.request?.at ?? r.updatedAt, keys: r.data.request?.keys ?? (Object.keys(r.data.values) as RuleKey[]), pending: true, by: r.data.request?.byName ?? "" });
    else if (s.rules.notifyOnOverride && isLiveLayer(r.status) && r.updatedAt >= since && Object.keys(r.data.values).length) out.push({ id: r.id, branchId: r.branchId, at: r.updatedAt, keys: Object.keys(r.data.values) as RuleKey[], pending: false, by: "" });
  }
  return out.sort((a, b) => Number(b.pending) - Number(a.pending) || b.at.localeCompare(a.at));
}

/* ───────────── history ───────────── */

/** operational kinds that age out, and the statuses that make a row history (null = any) */
const AGES: Partial<Record<BranchDocKind, readonly string[] | null>> = {
  "day-stat": null,
  live: null,
  "table-state": null,
  waitlist: ["seated", "left", "no_show"],
  rules: ["approved", "rejected", "cancelled"],
};
/** ids of rows older than «الاحتفاظ بالسجل (يوم)»: dated rows by their date, the rest by their last change */
export function prunable(docs: Pick<BranchDoc, "id" | "kind" | "status" | "date" | "updatedAt" | "data">[], keepDays: number, today: string): string[] {
  if (!(keepDays > 0)) return [];
  const cutoff = addDays(today, -Math.floor(keepDays));
  return docs
    .filter((d) => {
      if (!(d.kind in AGES)) return false;
      const statuses = AGES[d.kind];
      const st = d.kind === "waitlist" ? String((d.data as { status?: string }).status ?? d.status) : d.status;
      if (statuses && !statuses.includes(st)) return false;
      const day = (d.kind === "day-stat" || d.kind === "live" ? (d.date ?? String((d.data as { date?: string }).date ?? "")) : "") || d.updatedAt.slice(0, 10);
      return !!day && day < cutoff;
    })
    .map((d) => d.id);
}
