/**
 * Sufra network points (pure): who may earn/burn, and the inter-restaurant settlement.
 *
 * A network point is funded by the place where it was earned (it owes the pool `networkPointValue` per point) and
 * paid out to the place where it is spent (the pool owes it `networkPointValue` per point, less the Sufra fee).
 *   net(r) = burnedValue(r) − fee(r) − earnedFunding(r)
 * Σ net + Σ fee + (points issued − points burned) × value = 0 — the pool always balances (tested).
 */
import type { Units } from "@/lib/money";
import type { NetworkMember, NetworkSettings, PointsTxn, SettlementLine } from "@/data/loyaltyTypes";
import { cairoParts } from "./time";

export const canEarnNetwork = (members: NetworkMember[], restaurantId: string) => members.some((m) => m.restaurantId === restaurantId && m.status === "active" && m.earn);
export const canBurnNetwork = (members: NetworkMember[], restaurantId: string) => members.some((m) => m.restaurantId === restaurantId && m.status === "active" && m.burn);

/** Membership state machine: invited → active ⇄ suspended. */
export function nextMemberStatus(from: NetworkMember["status"], action: "accept" | "suspend" | "resume"): NetworkMember["status"] {
  if (action === "accept" && from === "invited") return "active";
  if (action === "suspend" && from === "active") return "suspended";
  if (action === "resume" && from === "suspended") return "active";
  throw new Error(`bad_transition:${from}:${action}`);
}

export const periodOf = (at: string, cadence: NetworkSettings["settlementCadence"]) => {
  const p = cairoParts(at);
  if (cadence === "monthly") return p.date.slice(0, 7);
  // ISO-ish week: the Saturday that starts the Cairo week
  const d = new Date(Date.UTC(p.y, p.m - 1, p.d));
  const back = (p.weekday + 1) % 7; // Sat = 0
  d.setUTCDate(d.getUTCDate() - back);
  return `W${d.toISOString().slice(0, 10)}`;
};

/** Settlement for one period from network-wallet txns (earn/bonus = funding, redeem = payout, reverse = undo). */
export function settle(txns: PointsTxn[], period: string, s: NetworkSettings): SettlementLine[] {
  const rows = new Map<string, SettlementLine>();
  const row = (rid: string) => {
    let r = rows.get(rid);
    if (!r) rows.set(rid, (r = { restaurantId: rid, period, earnedPoints: 0, burnedPoints: 0, earnedFunding: 0, burnedValue: 0, fee: 0, net: 0, status: "computed" }));
    return r;
  };
  const byId = new Map(txns.map((t) => [t.id, t]));
  for (const t of txns) {
    if (t.wallet !== "network" || periodOf(t.at, s.settlementCadence) !== period) continue;
    const kind = t.kind === "reverse" && t.ofTxnId ? byId.get(t.ofTxnId)?.kind ?? "earn" : t.kind;
    if (kind === "earn" || kind === "bonus") row(t.restaurantId).earnedPoints += t.points; // reverse of an earn is negative
    else if (kind === "redeem") row(t.restaurantId).burnedPoints += -t.points; // reverse of a burn is positive → reduces
  }
  for (const r of rows.values()) {
    r.earnedFunding = r.earnedPoints * s.networkPointValue;
    r.burnedValue = r.burnedPoints * s.networkPointValue;
    r.fee = Math.floor((r.burnedValue * s.networkFeeBp) / 10_000);
    r.net = r.burnedValue - r.fee - r.earnedFunding;
  }
  return [...rows.values()].sort((a, b) => a.restaurantId.localeCompare(b.restaurantId));
}

export interface PoolSummary {
  issuedValue: Units;
  paidOutValue: Units;
  fees: Units;
  /** points still outstanding × value: what the pool holds for future burns */
  liabilityChange: Units;
  balanced: boolean;
}

export function poolSummary(lines: SettlementLine[]): PoolSummary {
  const issuedValue = lines.reduce((a, l) => a + l.earnedFunding, 0);
  const paidOutValue = lines.reduce((a, l) => a + l.burnedValue, 0);
  const fees = lines.reduce((a, l) => a + l.fee, 0);
  const liabilityChange = issuedValue - paidOutValue;
  const nets = lines.reduce((a, l) => a + l.net, 0);
  return { issuedValue, paidOutValue, fees, liabilityChange, balanced: nets + fees + liabilityChange === 0 };
}

/** Restaurants where a guest's network points can be spent (active, burning). */
export const burnablePlaces = (members: NetworkMember[]) => members.filter((m) => m.status === "active" && m.burn);
