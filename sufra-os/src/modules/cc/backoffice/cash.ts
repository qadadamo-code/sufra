/**
 * الصندوق والنقدية — drawer sessions per device, the opening float, cash drops, pay-ins / pay-outs with reasons and
 * approvals, blind count by denominations, over/short per session and per cashier, the safe, bank deposits and the
 * petty-cash imprest. Pure: the POS and the cash screens feed moves in.
 */
import type { BankDeposit, CashMove, CashMoveKind, DenomCount, Denomination, DrawerSession, DrawerState, Pt, SafeMove } from "@/data/backOfficeTypes";
import { stats, sumPt } from "./money";

/** Egyptian notes and coins, in piastres, largest first */
export const DENOMINATIONS: Denomination[] = [20000, 10000, 5000, 2000, 1000, 500, 100, 50, 25];
export const DENOM_LABEL: Record<Denomination, string> = { 20000: "200", 10000: "100", 5000: "50", 2000: "20", 1000: "10", 500: "5", 100: "1", 50: "0.50", 25: "0.25" };

export const countTotal = (c: DenomCount): Pt => DENOMINATIONS.reduce((a, d) => a + d * Math.max(0, Math.floor(c[d] ?? 0)), 0);

/** Build an amount from notes (largest first), respecting what is available; for building a float or a drop */
export function breakdown(amount: Pt, available?: DenomCount): { count: DenomCount; left: Pt } {
  let left = amount;
  const count: DenomCount = {};
  for (const d of DENOMINATIONS) {
    const can = Math.floor(left / d);
    const n = available ? Math.min(can, available[d] ?? 0) : can;
    if (n > 0) { count[d] = n; left -= n * d; }
  }
  return { count, left };
}

/** how each move kind changes the cash that should be in the drawer */
const SIGN: Record<CashMoveKind, 1 | -1> = { float: 1, sale: 1, pay_in: 1, refund: -1, drop: -1, pay_out: -1, tip_out: -1 };

export function expectedCash(s: Pick<DrawerSession, "float" | "moves">): Pt {
  return s.float + sumPt(s.moves.filter((m) => m.kind !== "float").map((m) => SIGN[m.kind] * m.amount));
}

export const byKind = (s: Pick<DrawerSession, "moves">, k: CashMoveKind) => sumPt(s.moves.filter((m) => m.kind === k).map((m) => m.amount));

export class CashError extends Error {}

/** Drawer state machine. Who may move it is checked by the caller's permission; this guards the order of steps. */
const NEXT: Record<DrawerState, DrawerState[]> = { closed: ["open"], open: ["counting"], counting: ["counted", "open"], counted: ["reconciled", "counting"], reconciled: [] };
export function drawerTo(s: DrawerSession, to: DrawerState): DrawerSession {
  if (!NEXT[s.state].includes(to)) throw new CashError(`drawer ${s.state} → ${to} not allowed`);
  return { ...s, state: to };
}

export interface MoveRules {
  /** pay-outs above this need a manager's PIN (setting cash.payoutApprovalAbove) */
  payoutApprovalAbove: Pt;
  payInApprovalAbove: Pt;
  /** a pay-out needs one of these reason codes */
  reasons: string[];
  /** no pay-out may take the drawer below this */
  minDrawer: Pt;
}

/** Add a pay-in / pay-out / drop / refund to an open drawer, enforcing reasons, approval and the floor of the drawer. */
export function addMove(s: DrawerSession, m: CashMove, r: MoveRules): DrawerSession {
  if (s.state !== "open") throw new CashError("drawer is not open");
  if (m.amount <= 0 || !Number.isInteger(m.amount)) throw new CashError("amount must be a positive whole number of piastres");
  if ((m.kind === "pay_out" || m.kind === "pay_in") && (!m.reason || !r.reasons.includes(m.reason))) throw new CashError("a reason code is required");
  if (m.kind === "pay_out" && m.amount > r.payoutApprovalAbove && !m.approvedBy) throw new CashError("needs approval");
  if (m.kind === "pay_in" && m.amount > r.payInApprovalAbove && !m.approvedBy) throw new CashError("needs approval");
  if (m.approvedBy && m.approvedBy === m.by) throw new CashError("cannot approve your own move");
  if (SIGN[m.kind] < 0 && expectedCash(s) - m.amount < r.minDrawer) throw new CashError("not enough cash in the drawer");
  return { ...s, moves: [...s.moves, m] };
}

/** When the drawer passes `dropAbove`, how much to drop to the safe to bring it back to `keep` (rounded down to 100 EGP). */
export function dropDue(s: Pick<DrawerSession, "float" | "moves">, o: { dropAbove: Pt; keep: Pt }): Pt {
  const cash = expectedCash(s);
  if (cash <= o.dropAbove) return 0;
  return Math.floor((cash - o.keep) / 10000) * 10000;
}

export type Verdict = "balanced" | "over" | "short";
export interface CountResult { expected: Pt; counted: Pt; diff: Pt; verdict: Verdict; withinTolerance: boolean; needsRecount: boolean }

/**
 * Close-out. With `blind` the cashier never sees `expected` before submitting the count; the screen shows it only
 * after. A difference beyond `tolerance` asks for one recount before it is accepted (`recountAbove`).
 */
export function closeCount(s: DrawerSession, o: { tolerance: Pt; recountAbove: Pt; recounted?: boolean }): CountResult {
  if (!s.counted) throw new CashError("no count submitted");
  const expected = expectedCash(s);
  const counted = countTotal(s.counted);
  const diff = counted - expected;
  const verdict: Verdict = diff === 0 ? "balanced" : diff > 0 ? "over" : "short";
  return { expected, counted, diff, verdict, withinTolerance: Math.abs(diff) <= o.tolerance, needsRecount: Math.abs(diff) > o.recountAbove && !o.recounted };
}

/** what the blind-count screen may show the cashier before the count is in */
export const blindView = (s: DrawerSession, blind: boolean) => ({ float: s.float, moves: s.moves.length, expected: blind && !s.counted ? null : expectedCash(s) });

export interface CashierStats { cashierId: string; sessions: number; totalDiff: Pt; shortSessions: number; overSessions: number; worstShort: Pt; avgAbsDiff: number; voids: number }

/** العجز والزيادة لكل كاشير: across counted sessions */
export function overShortByCashier(sessions: readonly DrawerSession[]): CashierStats[] {
  const m = new Map<string, CashierStats>();
  for (const s of sessions) {
    if (!s.counted) continue;
    const diff = countTotal(s.counted) - expectedCash(s);
    const r = m.get(s.cashierId) ?? { cashierId: s.cashierId, sessions: 0, totalDiff: 0, shortSessions: 0, overSessions: 0, worstShort: 0, avgAbsDiff: 0, voids: 0 };
    r.sessions++;
    r.totalDiff += diff;
    if (diff < 0) r.shortSessions++;
    if (diff > 0) r.overSessions++;
    r.worstShort = Math.min(r.worstShort, diff);
    r.avgAbsDiff += Math.abs(diff);
    r.voids += s.voids ?? 0;
    m.set(s.cashierId, r);
  }
  return [...m.values()].map((r) => ({ ...r, avgAbsDiff: r.sessions ? r.avgAbsDiff / r.sessions : 0 })).sort((a, b) => a.totalDiff - b.totalDiff);
}

/** X (mid-shift, read-only) / Z (close) summary of a drawer */
export function xz(s: DrawerSession) {
  return {
    float: s.float, sales: byKind(s, "sale"), refunds: byKind(s, "refund"), drops: byKind(s, "drop"),
    payIns: byKind(s, "pay_in"), payOuts: byKind(s, "pay_out"), tipOuts: byKind(s, "tip_out"), expected: expectedCash(s),
    counted: s.counted ? countTotal(s.counted) : null,
  };
}

// ───────────────────────────── safe & bank ─────────────────────────────
const SAFE_SIGN: Record<SafeMove["kind"], 1 | -1> = { drop_in: 1, float_back: 1, float_out: -1, deposit_out: -1, petty_out: -1, adjust: 1 };
export const safeBalance = (moves: readonly SafeMove[], opening: Pt = 0) => opening + sumPt(moves.map((m) => SAFE_SIGN[m.kind] * m.amount));

/** dual control: a safe move above `witnessAbove` needs a second person who is not the mover */
export function safeMoveOk(m: SafeMove, witnessAbove: Pt): boolean {
  if (m.amount > witnessAbove) return !!m.witness && m.witness !== m.by;
  return true;
}

/** the safe should not hold more than its insured limit: suggest a deposit of the excess (rounded to 100 EGP) */
export const depositSuggestion = (balance: Pt, o: { safeLimit: Pt; keepFloats: Pt }) => (balance > o.safeLimit ? Math.floor((balance - o.keepFloats) / 10000) * 10000 : 0);

export function reconcileDeposit(d: BankDeposit, bankedAmount: Pt, at: string): BankDeposit {
  if (d.state === "banked" || d.state === "mismatch") throw new CashError("deposit already reconciled");
  return { ...d, bankedAmount, bankedAt: at, state: bankedAmount === d.amount ? "banked" : "mismatch" };
}

/** deposits prepared but not confirmed by the bank for more than `days` */
export const depositsInTransitTooLong = (ds: readonly BankDeposit[], today: string, days: number) =>
  ds.filter((d) => (d.state === "prepared" || d.state === "in_transit") && (Date.parse(today) - Date.parse(d.preparedAt.slice(0, 10))) / 86_400_000 > days);

// ───────────────────────────── petty cash (imprest) ─────────────────────────────
export interface PettyVoucher { id: string; amount: Pt; category: string; at: string; receipt: boolean }

/** an imprest fund is topped back to its limit by exactly what was spent and supported by vouchers */
export function pettyStatus(limit: Pt, vouchers: readonly PettyVoucher[], cashOnHand: Pt) {
  const spent = sumPt(vouchers.map((v) => v.amount));
  const unsupported = sumPt(vouchers.filter((v) => !v.receipt).map((v) => v.amount));
  const expectedOnHand = limit - spent;
  return { spent, unsupported, expectedOnHand, diff: cashOnHand - expectedOnHand, replenish: spent, lowPct: limit ? (cashOnHand / limit) * 100 : 0 };
}

/** z-score of a session's difference against the cashier's own history (used by the smart layer) */
export function diffZ(history: readonly Pt[], diff: Pt): number {
  const { mean, sd } = stats(history);
  return sd === 0 ? 0 : (diff - mean) / sd;
}
