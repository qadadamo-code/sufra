/**
 * The functions other teams call (Market, Back-office, POS, Delivery, Reservations, HR). Pure, no React, no Db.
 * Types: `@/data/branchTypes`. Read the rows with `readState(useLive("branchDocs").data)` from ./docs.ts.
 *
 *   Market / purchasing    sourceFor, rankSources, budgetCheck, approversFor, nextApprover, transferIdeas, nearestBranch
 *                          recordSpend / recordSpendReversal / recordSpendAdjust (take the Db: they write the budget spend row),
 *                          recordSpendReversalAsSupplier (takes the supplier's Repo: reverse only, own rejected/cancelled order)
 *   Back-office / stores   nextTransferNumber, canMoveTransfer, moveTransfer, variances, toStockLines, transferUnitPrice
 *   POS                    rulesFor → branchPrice, isSoldHere, discountVerdict, voidVerdict, cashState, tipSplit
 *   Delivery / call centre nearestBranch, rulesFor → deliveryVerdict, isOpenAt
 *   Reservations           rulesFor → reservationVerdict, isOpenAt
 *   Receipts               receiptLines, priceBreakdown
 *   HR                     branchesOf, roleAt, permsAt, rosterIssues, onShiftAt, coverCandidates
 */
import type { BranchProfile, RuleKey, ResolvedRule } from "@/data/branchTypes";
import type { BranchState } from "./docs";
import { localParts } from "./geo";
import { resolveRules } from "./rules";

export { sourceFor, rankSources, budgetCheck, spentFrom, spendAdjustStep, approversFor, nextApprover, transferIdeas, nearestBranch, nextTransferNumber, canMoveTransfer, moveTransfer, variances, toStockLines, transferUnitPrice, etaDay } from "./sourcing";
export { branchPrice, isSoldHere, discountVerdict, voidVerdict, cashState, deliveryVerdict, reservationVerdict, tipSplit, resolveRules, ruleValue } from "./rules";
export { isOpenAt, hoursFor, receiptLines, priceBreakdown } from "./org";
export { branchesOf, roleAt, permsAt, rosterIssues, onShiftAt, coverCandidates } from "./staff";
export { readState, recordSpend, recordSpendAdjust, recordSpendReversal, recordSpendReversalAsSupplier, type SpendAdjustInput, type SpendInput } from "./docs";

/** the resolved rules of a branch today, from the stored state */
export function rulesFor(state: BranchState, orgId: string, branchId: string, at: Date | number = Date.now()): Map<RuleKey, ResolvedRule> {
  const profile = state.profiles.find((p) => p.data.branchId === branchId)?.data ?? null;
  return resolveRules(state.layers.map((l) => l.data), { orgId, brandId: profile?.brandId ?? null, branchId }, localParts(at, state.settings.org.timezone).day);
}
export const profileOf = (state: BranchState, branchId: string): BranchProfile | null => state.profiles.find((p) => p.data.branchId === branchId)?.data ?? null;
