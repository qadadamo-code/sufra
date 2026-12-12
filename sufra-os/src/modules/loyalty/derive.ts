/** Derived per-member facts for the Loyalty & Growth screens (balances, tier, churn, streak). Pure. */
import type { GrowthState, Member, TierDef, TierId } from "@/data/loyaltyTypes";
import { walletBalance, type WalletBalance } from "./points";
import { churnRisk, type Churn } from "./smart";
import { progress, qualifyingValue, sortedTiers, streak, type Progress, type Streak } from "./tiers";

export interface MemberRow {
  member: Member;
  tierId: TierId;
  tier: TierDef;
  graceUntil: string | null;
  restaurant: WalletBalance;
  network: WalletBalance;
  value: number;
  progress: Progress;
  churn: Churn;
  streak: Streak;
  lastVisit: string | null;
  spend: number;
}

export function memberRows(state: GrowthState, now: Date): MemberRow[] {
  const s = state.settings;
  const tiers = sortedTiers(s.tiers);
  const byCustomer = new Map<string, typeof state.txns>();
  for (const t of state.txns) {
    const a = byCustomer.get(t.customerId);
    if (a) a.push(t);
    else byCustomer.set(t.customerId, [t]);
  }
  return state.members.map((m) => {
    const txns = byCustomer.get(m.id) ?? [];
    const mt = state.tiers.find((t) => t.customerId === m.id);
    const tierId = mt?.tierId ?? "bronze";
    const value = qualifyingValue(
      txns.filter((t) => t.wallet === "restaurant" && (t.kind === "earn" || t.kind === "bonus")).map((t) => ({ at: t.at, points: t.points, spend: t.spend, visit: t.kind === "earn" })),
      s.tiers,
      now,
    );
    const inGrace = !!mt?.graceUntil && Date.parse(mt.graceUntil) > now.getTime();
    const visits = m.visits.map((v) => v.at).sort();
    return {
      member: m,
      tierId,
      tier: tiers.find((t) => t.id === tierId) ?? tiers[0],
      graceUntil: inGrace ? mt!.graceUntil : null,
      restaurant: walletBalance(txns, m.id, "restaurant", now, s.points.expiryWarnDays),
      network: walletBalance(txns, m.id, "network", now, s.points.expiryWarnDays),
      value,
      progress: progress(value, s.tiers, tierId),
      churn: churnRisk(m, now.toISOString(), s.smart, { inGrace }),
      streak: streak(visits, now, s.tiers.streakFreezePerMonth),
      lastVisit: visits[visits.length - 1] ?? null,
      spend: m.visits.reduce((a, v) => a + v.spend, 0),
    };
  });
}

export const pointsLiability = (rows: MemberRow[], pointValue: number) => rows.reduce((a, r) => a + Math.max(0, r.restaurant.balance), 0) * pointValue;
