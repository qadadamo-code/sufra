/**
 * Fraud signals (security spec H8, docs/spec/security.md). Pure, deterministic scoring over rows the app already has;
 * no network, no model. Each detector returns findings with a score 0–100 and the evidence behind it, so the owner
 * sees WHY something was flagged. Thresholds are settings (FRAUD_DEFAULTS) with sensible defaults.
 *
 *  - cashierAnomalies: voids / discounts / no-sale drawer opens / refunds per staff member vs the team (robust z-score)
 *  - fakeReviewSignals: bursts, duplicate text, reviews without a real order, same device/IP for many reviews
 *  - bidCollusion: suppliers whose bids move together, rotate the winner, or sit just above a cover price
 *  - gpsSpoofing: impossible speed between fixes, perfectly regular tracks, mock-location flags, zero accuracy
 */

export const FRAUD_DEFAULTS = {
  /** robust z-score (median/MAD) above which a staff member's rate is flagged */
  zFlag: 3,
  /** need at least this many checks handled before rating a person (no flags on day one) */
  minChecks: 20,
  /** reviews: this many in `burstMinutes` for one restaurant is a burst */
  burstCount: 5,
  burstMinutes: 30,
  /** reviews: Jaccard word similarity above which two texts count as duplicates */
  duplicateSimilarity: 0.85,
  /** bids: winner rotation needs at least this many tenders among the same group */
  minTenders: 4,
  /** bids: losing bids within this % above the winner, every time, look like cover bids */
  coverBidPct: 3,
  /** GPS: faster than this between two fixes is impossible for a motorbike in Cairo traffic (km/h) */
  maxKmh: 140,
  /** GPS: this many fixes with identical step lengths/bearing = a replayed or synthetic track */
  regularRun: 6,
};
export type FraudSettings = typeof FRAUD_DEFAULTS;

export interface Finding {
  kind: "cashier" | "review" | "bid" | "gps";
  subject: string;
  score: number;
  reasons: string[];
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
/** robust z: (x - median) / (1.4826 · MAD); a team where everyone is identical gives 0 */
export function robustZ(x: number, xs: number[]): number {
  const med = median(xs);
  const mad = median(xs.map((v) => Math.abs(v - med))) * 1.4826;
  if (mad === 0) return x > med ? Number.POSITIVE_INFINITY : 0;
  return (x - med) / mad;
}
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/* ───────── cashier: voids, discounts, no-sale drawer opens, refunds ───────── */

export interface StaffActivity {
  memberId: string;
  checks: number;
  voidsAfterSend: number;
  discountValue: number;
  salesValue: number;
  noSaleOpens: number;
  refunds: number;
  /** discounts/voids this person approved for themselves (approver === actor) */
  selfApproved: number;
}

export function cashierAnomalies(rows: StaffActivity[], s: FraudSettings = FRAUD_DEFAULTS): Finding[] {
  const rated = rows.filter((r) => r.checks >= s.minChecks);
  if (rated.length < 3) return [];
  const rate = {
    void: (r: StaffActivity) => r.voidsAfterSend / r.checks,
    discount: (r: StaffActivity) => (r.salesValue > 0 ? r.discountValue / r.salesValue : 0),
    noSale: (r: StaffActivity) => r.noSaleOpens / r.checks,
    refund: (r: StaffActivity) => r.refunds / r.checks,
  };
  const out: Finding[] = [];
  for (const r of rated) {
    const reasons: string[] = [];
    let score = 0;
    for (const [k, f] of Object.entries(rate)) {
      const z = robustZ(f(r), rated.map(f));
      if (z >= s.zFlag) {
        reasons.push(`${k} rate ${(f(r) * 100).toFixed(1)}% (z ${Number.isFinite(z) ? z.toFixed(1) : "∞"})`);
        score += Number.isFinite(z) ? Math.min(40, z * 8) : 40;
      }
    }
    if (r.selfApproved > 0) {
      reasons.push(`approved own discount/void ${r.selfApproved}×`);
      score += 20 + r.selfApproved * 5;
    }
    if (reasons.length) out.push({ kind: "cashier", subject: r.memberId, score: clamp(score), reasons });
  }
  return out.sort((a, b) => b.score - a.score);
}

/* ───────── reviews ───────── */

export interface Review {
  id: string;
  restaurantId: string;
  at: string;
  text: string;
  stars: number;
  orderId: string | null;
  deviceHash: string | null;
}

const words = (t: string) => new Set(t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 1));
export function similarity(a: string, b: string): number {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

export function fakeReviewSignals(reviews: Review[], s: FraudSettings = FRAUD_DEFAULTS): Finding[] {
  const out: Finding[] = [];
  const byR = new Map<string, Review[]>();
  for (const r of reviews) byR.set(r.restaurantId, [...(byR.get(r.restaurantId) ?? []), r]);
  for (const [rid, list] of byR) {
    const sorted = [...list].sort((a, b) => a.at.localeCompare(b.at));
    for (const r of sorted) {
      const reasons: string[] = [];
      let score = 0;
      if (!r.orderId) {
        reasons.push("no real order behind the review");
        score += 35;
      }
      const t = Date.parse(r.at);
      const burst = sorted.filter((x) => Math.abs(Date.parse(x.at) - t) <= s.burstMinutes * 60_000).length;
      if (burst >= s.burstCount) {
        reasons.push(`${burst} reviews within ${s.burstMinutes} min`);
        score += 25;
      }
      const dup = sorted.find((x) => x.id !== r.id && similarity(x.text, r.text) >= s.duplicateSimilarity);
      if (dup) {
        reasons.push(`text matches review ${dup.id}`);
        score += 30;
      }
      const sameDevice = r.deviceHash ? sorted.filter((x) => x.deviceHash === r.deviceHash).length : 0;
      if (sameDevice >= 3) {
        reasons.push(`${sameDevice} reviews from one device`);
        score += 25;
      }
      if (reasons.length && score >= 30) out.push({ kind: "review", subject: `${rid}:${r.id}`, score: clamp(score), reasons });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

/* ───────── supplier bids (market tenders) ───────── */

export interface Tender {
  id: string;
  bids: { supplierId: string; amount: number }[];
}

export function bidCollusion(tenders: Tender[], s: FraudSettings = FRAUD_DEFAULTS): Finding[] {
  const out: Finding[] = [];
  // group tenders by the exact set of bidders: a closed circle bidding together is the classic pattern
  const groups = new Map<string, Tender[]>();
  for (const t of tenders) {
    if (t.bids.length < 2) continue;
    const key = [...new Set(t.bids.map((b) => b.supplierId))].sort().join("|");
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  for (const [key, ts] of groups) {
    if (ts.length < s.minTenders) continue;
    const members = key.split("|");
    const winners = ts.map((t) => [...t.bids].sort((a, b) => a.amount - b.amount)[0].supplierId);
    const reasons: string[] = [];
    let score = 0;
    // rotation: every member wins about equally, never twice in a row
    const wins = members.map((m) => winners.filter((w) => w === m).length);
    const rotates = winners.every((w, i) => i === 0 || w !== winners[i - 1]) && Math.max(...wins) - Math.min(...wins) <= 1 && members.length > 1;
    if (rotates) {
      reasons.push(`winner rotates among ${members.length} suppliers over ${ts.length} tenders`);
      score += 45;
    }
    // cover bidding: losers always just above the winner
    const covers = ts.every((t) => {
      const b = [...t.bids].sort((x, y) => x.amount - y.amount);
      return b.slice(1).every((x) => b[0].amount > 0 && ((x.amount - b[0].amount) / b[0].amount) * 100 <= s.coverBidPct);
    });
    if (covers) {
      reasons.push(`losing bids always within ${s.coverBidPct}% of the winner`);
      score += 40;
    }
    if (reasons.length) out.push({ kind: "bid", subject: key, score: clamp(score), reasons });
  }
  return out.sort((a, b) => b.score - a.score);
}

/* ───────── driver GPS ───────── */

export interface Fix {
  at: string;
  lat: number;
  lng: number;
  accuracy?: number | null;
  mocked?: boolean;
}

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toR = (d: number) => (d * Math.PI) / 180;
  const dLat = toR(b.lat - a.lat);
  const dLng = toR(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function gpsSpoofing(driverId: string, fixes: Fix[], s: FraudSettings = FRAUD_DEFAULTS): Finding | null {
  const f = [...fixes].sort((a, b) => a.at.localeCompare(b.at));
  const reasons: string[] = [];
  let score = 0;
  let jumps = 0;
  const steps: number[] = [];
  for (let i = 1; i < f.length; i++) {
    const km = haversineKm(f[i - 1], f[i]);
    const h = (Date.parse(f[i].at) - Date.parse(f[i - 1].at)) / 3_600_000;
    if (h > 0 && km / h > s.maxKmh) jumps++;
    steps.push(Math.round(km * 1000));
  }
  if (jumps) {
    reasons.push(`${jumps} impossible jump(s) above ${s.maxKmh} km/h`);
    score += Math.min(50, 25 * jumps);
  }
  let run = 1;
  let best = 1;
  for (let i = 1; i < steps.length; i++) {
    run = steps[i] > 0 && steps[i] === steps[i - 1] ? run + 1 : 1;
    best = Math.max(best, run);
  }
  if (best >= s.regularRun) {
    reasons.push(`${best} identical steps in a row (replayed / synthetic track)`);
    score += 35;
  }
  const mocked = f.filter((x) => x.mocked).length;
  if (mocked) {
    reasons.push(`${mocked} fix(es) flagged as mock location by the phone`);
    score += 50;
  }
  const perfect = f.filter((x) => x.accuracy === 0).length;
  if (perfect >= 3) {
    reasons.push(`${perfect} fixes with 0 m accuracy`);
    score += 20;
  }
  return reasons.length ? { kind: "gps", subject: driverId, score: clamp(score), reasons } : null;
}
