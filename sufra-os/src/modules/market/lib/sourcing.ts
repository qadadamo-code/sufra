/**
 * Multi-branch sourcing for the market goes through the Branches team's API (src/modules/cc/branches/api.ts):
 *   - approval chains  → approversFor(chains, "purchase", branchId, total)
 *   - branch budgets   → budgetCheck(budgets, branchId, month, category | "*", total, settings)
 *   - nearest source   → rankSources / sourceFor over the Branches source nodes (warehouse / central kitchen)
 *   - transfer ideas   → transferIdeas(stock, geo, settings)
 * The market keeps no copy of those rules; this file only adapts shapes. Pure.
 */
import { approversFor, budgetCheck, rankSources, transferIdeas, type readState } from "@/modules/cc/branches/api";
import type { GeoPoint, StockPos } from "@/data/branchTypes";
import type { MarketOrder } from "@/data/marketTypes";
import type { Units } from "@/lib/money";
import { cairoParts } from "./eta";

export type BranchState = ReturnType<typeof readState>;
type RankedSource = ReturnType<typeof rankSources>[number];
export type BudgetVerdict = ReturnType<typeof budgetCheck>;

const monthOf = (at: Date | number) => cairoParts(new Date(at)).day.slice(0, 7);

/**
 * The approval steps of a purchase at this branch (the branch's purchase chain, else the org's). `force`: the buyer may
 * not purchase on their own (no purchasing permission), so the first tier's role approves even below its threshold.
 */
export function purchaseApproval(state: BranchState | null | undefined, branchId: string, total: Units, force = false): MarketOrder["approval"] {
  const chains = state?.chains.map((c) => c.data) ?? [];
  let roles = approversFor(chains, "purchase", branchId, total);
  if (!roles.length && force) {
    const chain = chains.find((c) => c.kind === "purchase" && c.branchId === branchId) ?? chains.find((c) => c.kind === "purchase" && c.branchId === null);
    roles = [[...(chain?.tiers ?? [])].sort((a, b) => a.above - b.above)[0]?.role ?? "manager"];
  }
  return roles.length ? { needed: true, steps: roles.map((role) => ({ role, by: null, at: null, decision: "pending" as const })) } : null;
}

/** this month's branch budget after spending `amount` (category budget first, then "*"); null without Branches data */
export function purchaseBudget(state: BranchState | null | undefined, branchId: string, amount: Units, category = "*", at: Date | number = Date.now()): BudgetVerdict | null {
  if (!state) return null;
  return budgetCheck(state.budgets.map((b) => b.data), branchId, monthOf(at), category, amount, state.settings, state.spends?.map((x) => x.data) ?? []);
}

/** branch id → its location (Branches profiles) */
export function branchGeo(state: BranchState | null | undefined): Record<string, GeoPoint | null> {
  const out: Record<string, GeoPoint | null> = {};
  for (const p of state?.profiles ?? []) out[p.data.branchId] = p.data.geo ?? null;
  return out;
}

/** internal sources (warehouse / central kitchen / branch) that serve this branch for a category, best first */
export function internalSources(state: BranchState | null | undefined, branchId: string, category = "*", at: Date | number = Date.now()): RankedSource[] {
  const geo = branchGeo(state)[branchId];
  if (!state || !geo) return [];
  return rankSources({ id: branchId, geo }, category, state.sources.map((s) => s.data), state.sourcing.map((r) => r.data), state.settings, at).filter((r) => r.internal);
}

/** the branch that receives consolidated deliveries for this branch: its nearest warehouse / central kitchen with a branch */
export function centralBranchFor(state: BranchState | null | undefined, branchId: string, at: Date | number = Date.now()): string | null {
  const hub = internalSources(state, branchId, "*", at).find((r) => r.source.kind !== "branch" && r.source.branchId);
  if (hub) return hub.source.branchId;
  const any = state?.sources.map((s) => s.data).find((n) => n.active && (n.kind === "warehouse" || n.kind === "central_kitchen") && n.branchId && n.branchId !== branchId);
  return any?.branchId ?? null;
}

/** move surplus between branches before buying (Branches' rule), the ideas that end at this branch */
export function transferIdeasFor(state: BranchState | null | undefined, stock: StockPos[], branchId: string) {
  if (!state) return [];
  return transferIdeas(stock, branchGeo(state), state.settings).filter((t) => t.toBranchId === branchId);
}

/** the purchase chain that applies to a branch (its own, else the org's), tiers lowest first — for display */
export function purchaseChainOf(state: BranchState | null | undefined, branchId: string): { role: string; above: Units }[] {
  const chains = state?.chains.map((c) => c.data) ?? [];
  const chain = chains.find((c) => c.kind === "purchase" && c.branchId === branchId) ?? chains.find((c) => c.kind === "purchase" && c.branchId === null);
  return [...(chain?.tiers ?? [])].sort((a, b) => a.above - b.above);
}

/** branches that hold a warehouse / central kitchen node (Branches sources) */
export function hubBranches(state: BranchState | null | undefined): Set<string> {
  return new Set((state?.sources ?? []).map((s) => s.data).filter((n) => n.active && (n.kind === "warehouse" || n.kind === "central_kitchen") && n.branchId).map((n) => n.branchId!));
}
