/**
 * Escrow — الضمان حتى الاستلام. Sufra holds the buyer's money until receipt is confirmed, then releases it to the seller
 * (after a tier-based delay), or freezes it for a dispute, refunds it, or splits it. Pure state machine.
 *
 *   pending_funding ──fund──▶ held ──schedule──▶ release_scheduled ──release──▶ released
 *        │                     │  ╲                    │
 *        └─cancel─▶ cancelled  │   ╲──freeze──▶ frozen ◀┘ ──settle──▶ released | refunded | split | held (rest)
 *                              └──refund──▶ refunded (or held with the rest)
 *
 * Invariant: released + refunded ≤ held; frozen ≤ held − released − refunded.
 */
import type { Escrow, EscrowState, PartnerKind, PartnerRef, PartnerTier, PlatformPolicy, TrustReceipt } from "@/data/partnerTypes";
import type { Units } from "@/lib/money";
import { addHours } from "./tiers";

export class EscrowError extends Error {}

const ALLOWED: Record<EscrowState, EscrowState[]> = {
  pending_funding: ["held", "cancelled"],
  held: ["release_scheduled", "released", "frozen", "refunded", "held", "split"],
  release_scheduled: ["released", "frozen", "held", "split", "refunded"],
  frozen: ["released", "refunded", "split", "held", "frozen"],
  released: [],
  refunded: [],
  split: [],
  cancelled: [],
};
export const canMove = (from: EscrowState, to: EscrowState) => ALLOWED[from].includes(to);

export const remaining = (e: Escrow): Units => e.held - e.released - e.refunded;
/** what can be released/refunded without touching the frozen part */
export const free = (e: Escrow): Units => remaining(e) - e.frozen;

function move(e: Escrow, to: EscrowState, amount: Units, by: string, now: string, note: string, patch: Partial<Escrow>): Escrow {
  if (!canMove(e.state, to)) throw new EscrowError(`escrow ${e.state} → ${to} is not allowed`);
  const next: Escrow = { ...e, ...patch, state: to, events: [...e.events, { at: now, from: e.state, to, amount, by, note }] };
  if (next.released + next.refunded > next.held || next.frozen < 0 || next.frozen > remaining(next) || next.released < 0 || next.refunded < 0) throw new EscrowError("escrow amounts do not add up");
  return next;
}

/** after money left the escrow: final state when nothing remains, else held (or frozen while a part is frozen) */
function settledState(e: Escrow): EscrowState {
  if (remaining(e) > 0) return e.frozen > 0 ? "frozen" : "held";
  if (e.released > 0 && e.refunded > 0) return "split";
  return e.refunded > 0 ? "refunded" : "released";
}

export function createEscrow(id: string, txnId: string, payer: PartnerRef, payee: PartnerRef, amount: Units, now: string): Escrow {
  if (!(amount > 0)) throw new EscrowError("escrow amount must be positive");
  return { id, txnId, payer, payee, amount, held: 0, released: 0, refunded: 0, frozen: 0, state: "pending_funding", releaseAt: null, events: [{ at: now, from: "pending_funding", to: "pending_funding", amount, by: "system", note: "created" }] };
}

export function fund(e: Escrow, by: string, now: string): Escrow {
  return move(e, "held", e.amount, by, now, "funded", { held: e.amount });
}

export function cancel(e: Escrow, by: string, now: string): Escrow {
  return move(e, "cancelled", 0, by, now, "cancelled before funding", {});
}

export function scheduleRelease(e: Escrow, releaseAt: string, by: string, now: string): Escrow {
  if (e.state !== "held") throw new EscrowError("only held money can be scheduled");
  return move(e, "release_scheduled", free(e), by, now, `release at ${releaseAt}`, { releaseAt });
}

export function release(e: Escrow, amount: Units | null, by: string, now: string, note = "released"): Escrow {
  if (e.state !== "held" && e.state !== "release_scheduled") throw new EscrowError(`cannot release from ${e.state}`);
  const x = amount ?? free(e);
  if (x <= 0 || x > free(e)) throw new EscrowError("release amount exceeds the free balance");
  const tmp: Escrow = { ...e, released: e.released + x };
  return move(e, settledState(tmp), x, by, now, note, { released: tmp.released, releaseAt: remaining(tmp) > 0 ? e.releaseAt : null });
}

export function refund(e: Escrow, amount: Units | null, by: string, now: string, note = "refunded"): Escrow {
  if (e.state !== "held" && e.state !== "release_scheduled") throw new EscrowError(`cannot refund from ${e.state}`);
  const x = amount ?? free(e);
  if (x <= 0 || x > free(e)) throw new EscrowError("refund amount exceeds the free balance");
  const tmp: Escrow = { ...e, refunded: e.refunded + x };
  return move(e, settledState(tmp), x, by, now, note, { refunded: tmp.refunded });
}

/** a dispute freezes the claimed part; the rest keeps its schedule */
export function freeze(e: Escrow, amount: Units, by: string, now: string): Escrow {
  if (e.state !== "held" && e.state !== "release_scheduled" && e.state !== "frozen") throw new EscrowError(`cannot freeze from ${e.state}`);
  const x = Math.min(amount, remaining(e));
  if (x <= 0) throw new EscrowError("nothing to freeze");
  return move(e, "frozen", x, by, now, "frozen for a dispute", { frozen: Math.max(e.frozen, x) });
}

/** dispute outcome: the frozen part goes `toPayee` to the seller and `toPayer` back to the buyer */
export function settleFrozen(e: Escrow, toPayee: Units, toPayer: Units, by: string, now: string): Escrow {
  if (e.state !== "frozen") throw new EscrowError("nothing is frozen");
  if (toPayee < 0 || toPayer < 0 || toPayee + toPayer !== e.frozen) throw new EscrowError("the split must equal the frozen amount");
  const tmp: Escrow = { ...e, released: e.released + toPayee, refunded: e.refunded + toPayer, frozen: 0 };
  return move(e, settledState(tmp), e.frozen, by, now, `settled: ${toPayee} to payee, ${toPayer} to payer`, { released: tmp.released, refunded: tmp.refunded, frozen: 0 });
}

export function releaseDelayHours(kind: PartnerKind, tier: PartnerTier | null, policy: PlatformPolicy): number {
  const d = policy.kinds[kind].trust.releaseDelayHours;
  return (tier && d[tier]) ?? 0;
}

/**
 * H4.2 → H4.3: receipt confirmed. A short receipt releases the delivered part (on schedule) and freezes the short part
 * for the dispute that opens automatically; a clean receipt schedules the full release (or releases now when the delay
 * is zero).
 */
export function onReceipt(e: Escrow, receipt: TrustReceipt, sellerKind: PartnerKind, sellerTier: PartnerTier | null, policy: PlatformPolicy, now: string): Escrow {
  let next = e;
  if (receipt.shortAmount > 0) next = freeze(next, Math.min(receipt.shortAmount, remaining(next)), "system", now);
  if (free(next) <= 0) return next;
  const delay = releaseDelayHours(sellerKind, sellerTier, policy);
  if (delay <= 0) {
    if (next.state === "frozen") return { ...next, releaseAt: now };
    return release(next, null, "system", now, "released on receipt");
  }
  if (next.state === "frozen") return { ...next, releaseAt: addHours(now, delay) };
  return scheduleRelease(next, addHours(now, delay), "system", now);
}

/** the free part is due (scheduled time passed) */
export const dueForRelease = (e: Escrow, now: string) => (e.state === "release_scheduled" || e.state === "frozen" || e.state === "held") && !!e.releaseAt && e.releaseAt <= now && free(e) > 0;

/** release what is due; a frozen escrow releases only its free part */
export function releaseDue(e: Escrow, now: string): Escrow {
  if (!dueForRelease(e, now)) return e;
  if (e.state === "frozen") {
    const x = free(e);
    return { ...e, released: e.released + x, releaseAt: null, events: [...e.events, { at: now, from: "frozen", to: "frozen", amount: x, by: "system", note: "released the undisputed part" }] };
  }
  return release(e, null, "system", now, "scheduled release");
}

export const ESCROW_LABEL: Record<EscrowState, { ar: string; en: string }> = {
  pending_funding: { ar: "مستني الدفع", en: "Awaiting payment" },
  held: { ar: "محجوز عند سُفرة", en: "Held by Sufra" },
  release_scheduled: { ar: "هيتحوّل قريب", en: "Release scheduled" },
  released: { ar: "اتحوّل للمورّد", en: "Released" },
  frozen: { ar: "متجمّد (نزاع)", en: "Frozen (dispute)" },
  refunded: { ar: "رجع للمشتري", en: "Refunded" },
  split: { ar: "اتقسم", en: "Split" },
  cancelled: { ar: "اتلغى", en: "Cancelled" },
};
