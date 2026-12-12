/**
 * Disputes — النزاعات (24h reply / 48h escalation / 72h decision), the compensation & penalty ledger, and how a
 * decision moves the escrow. Pure.
 */
import type { Localized } from "@/data/types";
import type { DisputeDecision, DisputeEvidence, DisputeReason, LedgerEntry, PartnerRef, PlatformPolicy, TrustDispute, TrustTxn } from "@/data/partnerTypes";
import type { Units } from "@/lib/money";
import { pctOf } from "@/lib/money";
import { addDays, addHours } from "./tiers";
import { latePenalty } from "@/modules/logistics/lib/terms";
import type { TermsData } from "@/data/logisticsTypes";

export class DisputeError extends Error {}

export const REASON_LABEL: Record<DisputeReason, Localized> = {
  missing: { ar: "حاجة ناقصة", en: "Missing items" },
  short_qty: { ar: "كمية أقل", en: "Short quantity" },
  quality: { ar: "جودة", en: "Quality" },
  damaged: { ar: "تالف", en: "Damaged" },
  late: { ar: "تأخير", en: "Late" },
  wrong_item: { ar: "صنف غلط", en: "Wrong item" },
  price: { ar: "سعر مختلف", en: "Price" },
  no_show: { ar: "محدش جه", en: "No-show" },
  payment: { ar: "دفع", en: "Payment" },
  other: { ar: "تاني", en: "Other" },
};

export const sameRef = (a: PartnerRef, b: PartnerRef) => a.kind === b.kind && a.refId === b.refId;
export const isParty = (t: TrustTxn, r: PartnerRef) => sameRef(t.buyer, r) || sameRef(t.seller, r) || (!!t.carrier && sameRef(t.carrier, r));

const OPEN: TrustDispute["status"][] = ["open", "responded", "escalated", "appealed"];
export const isOpen = (d: TrustDispute) => OPEN.includes(d.status);

export interface OpenInput {
  id: string;
  code: string;
  txn: TrustTxn;
  openedBy: PartnerRef;
  against: PartnerRef;
  reason: DisputeReason;
  claimed: Units;
  description: string;
}

export function openDispute(x: OpenInput, existing: TrustDispute[], policy: PlatformPolicy, now: string): TrustDispute {
  const t = x.txn;
  if (!isParty(t, x.openedBy) || !isParty(t, x.against) || sameRef(x.openedBy, x.against)) throw new DisputeError("both sides must be parties of the transaction");
  if (!["delivered", "received", "disputed"].includes(t.status)) throw new DisputeError("a dispute opens only after delivery");
  const since = t.receipt?.at ?? t.deliveredAt;
  if (since && Date.parse(now) - Date.parse(since) > policy.trust.dispute.openWindowHours * 3_600_000) throw new DisputeError("the dispute window has closed");
  if (existing.some((d) => d.txnId === t.id && isOpen(d))) throw new DisputeError("this transaction already has an open dispute");
  if (!(x.claimed > 0) || x.claimed > t.amount) throw new DisputeError("the claim must be positive and not above the transaction value");
  if (x.description.trim().length < 5) throw new DisputeError("describe the problem");
  const c = policy.trust.dispute;
  return {
    id: x.id,
    code: x.code,
    txnId: t.id,
    openedBy: x.openedBy,
    against: x.against,
    reason: x.reason,
    claimed: x.claimed,
    description: x.description,
    status: "open",
    openedAt: now,
    respondBy: addHours(now, c.respondHours),
    escalateAt: addHours(now, c.escalateHours),
    decideBy: addHours(now, c.decideHours),
    timeline: [{ at: now, by: x.openedBy.refId, action: "opened", note: x.description, amount: x.claimed }],
    evidence: [],
    decision: null,
    settlement: null,
  };
}

export function respond(d: TrustDispute, by: PartnerRef, note: string, offer: Units | null, now: string): TrustDispute {
  if (!sameRef(by, d.against)) throw new DisputeError("only the other side responds");
  if (d.status !== "open" && d.status !== "responded") throw new DisputeError(`cannot respond while ${d.status}`);
  if (offer !== null && (offer < 0 || offer > d.claimed)) throw new DisputeError("the offer must be between 0 and the claim");
  return { ...d, status: "responded", timeline: [...d.timeline, { at: now, by: by.refId, action: offer !== null ? "offer" : "responded", note, ...(offer !== null ? { amount: offer } : {}) }] };
}

/** the claimant accepts the last offer → resolved without the platform */
export function acceptOffer(d: TrustDispute, by: PartnerRef, now: string): TrustDispute {
  if (!sameRef(by, d.openedBy)) throw new DisputeError("only the claimant accepts an offer");
  const offer = [...d.timeline].reverse().find((e) => e.action === "offer");
  if (d.status !== "responded" || !offer || offer.amount === undefined) throw new DisputeError("there is no offer to accept");
  return { ...d, status: "resolved", settlement: offer.amount, timeline: [...d.timeline, { at: now, by: by.refId, action: "accepted", note: "", amount: offer.amount }] };
}

export function escalate(d: TrustDispute, by: string, note: string, now: string): TrustDispute {
  if (d.status !== "open" && d.status !== "responded") throw new DisputeError(`cannot escalate while ${d.status}`);
  return { ...d, status: "escalated", timeline: [...d.timeline, { at: now, by, action: "escalated", note }] };
}

/** the clocks: no reply by respondBy (24h) or still unresolved at escalateAt (48h) → escalated to the platform */
export function tick(d: TrustDispute, now: string): TrustDispute {
  if (d.status === "open" && now >= d.respondBy) return escalate(d, "system", "no reply within the response time", now);
  if (d.status === "responded" && now >= d.escalateAt) return escalate(d, "system", "not resolved before escalation time", now);
  return d;
}

export const decisionOverdue = (d: TrustDispute, now: string) => (d.status === "escalated" || d.status === "open" || d.status === "responded") && !!d.decideBy && now > d.decideBy;
export const hoursLeft = (deadline: string, now: string) => Math.round((Date.parse(deadline) - Date.parse(now)) / 3_600_000);

export function addEvidence(d: TrustDispute, ev: DisputeEvidence): TrustDispute {
  if (!isOpen(d)) throw new DisputeError("the dispute is closed");
  return { ...d, evidence: [...d.evidence, ev], timeline: [...d.timeline, { at: ev.at, by: ev.by, action: "evidence", note: ev.note }] };
}

export interface DecideInput {
  outcome: DisputeDecision["outcome"];
  splitPct: number;
  penalty: Units;
  note: string;
}

export function award(claimed: Units, txnAmount: Units, x: Pick<DecideInput, "outcome" | "splitPct">, policy: PlatformPolicy): Units {
  const raw = x.outcome === "claimant" ? claimed : x.outcome === "respondent" ? 0 : pctOf(claimed, Math.round(Math.max(0, Math.min(100, x.splitPct)) * 100));
  return Math.min(raw, pctOf(txnAmount, policy.trust.compensationCapBp), claimed);
}

export function decide(d: TrustDispute, x: DecideInput, txn: TrustTxn, by: string, policy: PlatformPolicy, now: string): TrustDispute {
  if (d.status !== "escalated" && d.status !== "appealed") throw new DisputeError("the platform decides escalated disputes only");
  if (x.note.trim().length < 5) throw new DisputeError("write the reason for the decision");
  if (x.penalty < 0) throw new DisputeError("a penalty cannot be negative");
  const decision: DisputeDecision = { outcome: x.outcome, award: award(d.claimed, txn.amount, x, policy), penalty: x.penalty, splitPct: x.outcome === "split" ? x.splitPct : x.outcome === "claimant" ? 100 : 0, note: x.note, by, at: now };
  return { ...d, status: "decided", decision, timeline: [...d.timeline, { at: now, by, action: "decided", note: x.note, amount: decision.award }] };
}

export function appealDispute(d: TrustDispute, by: PartnerRef, note: string, policy: PlatformPolicy, now: string): TrustDispute {
  if (d.status !== "decided" || !d.decision) throw new DisputeError("only a decided dispute can be appealed");
  if (!sameRef(by, d.openedBy) && !sameRef(by, d.against)) throw new DisputeError("only a party can appeal");
  if (now > addDays(d.decision.at, policy.tiers.appealWindowDays)) throw new DisputeError("the appeal window has passed");
  if (d.timeline.some((e) => e.action === "appealed")) throw new DisputeError("already appealed once");
  return { ...d, status: "appealed", timeline: [...d.timeline, { at: now, by: by.refId, action: "appealed", note }] };
}

export function closeDispute(d: TrustDispute, by: string, now: string): TrustDispute {
  if (d.status !== "decided" && d.status !== "resolved") throw new DisputeError("close a decided or resolved dispute only");
  return { ...d, status: "closed", timeline: [...d.timeline, { at: now, by, action: "closed", note: "" }] };
}

/** what a final dispute means for money: who gets the frozen escrow, and the ledger lines */
export interface DisputeMoney {
  /** of the frozen escrow: back to the buyer / on to the seller */
  toPayer: Units;
  toPayee: Units;
  ledger: Omit<LedgerEntry, "id" | "at">[];
}

export function disputeMoney(d: TrustDispute, txn: TrustTxn, frozen: Units): DisputeMoney {
  const amount = d.decision?.award ?? d.settlement ?? 0;
  const penalty = d.decision?.penalty ?? 0;
  const buyerClaims = sameRef(d.openedBy, txn.buyer);
  // the buyer's compensation comes out of the frozen escrow first; anything above it is a ledger compensation
  const fromEscrow = buyerClaims ? Math.min(amount, frozen) : 0;
  const toPayer = fromEscrow;
  const toPayee = frozen - fromEscrow;
  const loser = d.decision ? (d.decision.outcome === "respondent" ? d.openedBy : d.against) : d.against;
  const ledger: DisputeMoney["ledger"] = [];
  if (amount > 0) ledger.push({ party: d.openedBy, type: "compensation", amount, ref: `dispute:${d.id}:comp`, source: "dispute", note: `${d.code} ${REASON_LABEL[d.reason].ar}`, reversedBy: null });
  if (amount > 0 && amount > fromEscrow) ledger.push({ party: d.against, type: "penalty", amount: -(amount - fromEscrow), ref: `dispute:${d.id}:pay`, source: "dispute", note: `${d.code} compensation due`, reversedBy: null });
  if (penalty > 0) ledger.push({ party: loser, type: "penalty", amount: -penalty, ref: `dispute:${d.id}:penalty`, source: "dispute", note: `${d.code} penalty`, reversedBy: null });
  return { toPayer, toPayee, ledger };
}

/** S.10: the median split of decided disputes with the same reason */
export function suggestSplit(reason: DisputeReason, all: TrustDispute[]): number | null {
  const xs = all.filter((d) => d.reason === reason && d.decision).map((d) => d.decision!.splitPct).sort((a, b) => a - b);
  if (xs.length < 3) return null;
  const m = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[m] : Math.round((xs[m - 1] + xs[m]) / 2);
}

/* ───────── ledger ───────── */

export function post(ledger: LedgerEntry[], e: LedgerEntry): LedgerEntry[] {
  if (ledger.some((x) => x.ref === e.ref)) return ledger; // idempotent
  return [e, ...ledger];
}

export function reverse(ledger: LedgerEntry[], entryId: string, newId: string, by: string, now: string): LedgerEntry[] {
  const e = ledger.find((x) => x.id === entryId);
  if (!e || e.reversedBy) throw new Error("entry missing or already reversed");
  const rev: LedgerEntry = { id: newId, party: e.party, type: e.type === "penalty" ? "waiver" : "adjustment", amount: -e.amount, ref: `reverse:${e.id}`, source: "manual", at: now, note: `reverses ${e.ref} (${by})`, reversedBy: null };
  return [rev, ...ledger.map((x) => (x.id === entryId ? { ...x, reversedBy: newId } : x))];
}

export const balanceOf = (ledger: LedgerEntry[], party: PartnerRef) => ledger.filter((e) => sameRef(e.party, party)).reduce((s, e) => s + e.amount, 0);

export function totalsByType(ledger: LedgerEntry[]): Record<LedgerEntry["type"], Units> {
  const out = { compensation: 0, penalty: 0, waiver: 0, bonus: 0, escrow_hold: 0, escrow_release: 0, escrow_refund: 0, adjustment: 0 } as Record<LedgerEntry["type"], Units>;
  for (const e of ledger) out[e.type] += e.amount;
  return out;
}

/**
 * H4.7: a Logistics late-delivery penalty becomes a ledger line — computed with Logistics' own ladder
 * (src/modules/logistics/lib/terms.ts → latePenalty), capped there; idempotent per shipment.
 */
export function logisticsLatePenalty(x: { id: string; shipmentId: string; carrier: PartnerRef; minutesLate: number; freight: Units; terms: TermsData; now: string }): LedgerEntry | null {
  const grace = x.terms.sla.deliveryGraceMin;
  if (x.minutesLate <= grace) return null;
  const p = latePenalty(x.minutesLate - grace, x.freight, x.terms.late);
  if (p.amount <= 0) return null;
  return { id: x.id, party: x.carrier, type: "penalty", amount: -p.amount, ref: `lgx:${x.shipmentId}:late`, source: "logistics", at: x.now, note: p.capped ? "late delivery (capped)" : "late delivery", reversedBy: null };
}
