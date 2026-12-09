/**
 * Host stand logic. Pure.
 *
 *   zoneAccepts(rules, …) ......... capacity rules per zone (max covers, party size limits, closed for the season)
 *   suggestCombos(party, combos) .. saved table combos (T5+T6 = 10) that fit a big party and are free
 *   rankForWalkIn(cands, ctx) ..... best table for a walk-in: fit, free now or soon, the lightest section,
 *                                   no booking coming, zone rules
 *   quoteWait(party, …) ........... honest wait quote: the queue ahead takes the first suitable tables
 */
import type { ZoneRules } from "@/data/floorTypes";

export type { ZoneRules };

export type RuleBreak = "closed" | "too_small" | "too_big" | "full";

export function zoneAccepts(z: { rules?: ZoneRules | null; closed?: boolean } | null | undefined, party: number, coversNow: number): { ok: true } | { ok: false; reason: RuleBreak } {
  if (!z) return { ok: true };
  if (z.closed) return { ok: false, reason: "closed" };
  const r = z.rules ?? {};
  if (r.minParty && party < r.minParty) return { ok: false, reason: "too_small" };
  if (r.maxParty && party > r.maxParty) return { ok: false, reason: "too_big" };
  if (r.maxCovers && coversNow + party > r.maxCovers) return { ok: false, reason: "full" };
  return { ok: true };
}

/* ───────────── combos ───────────── */

export interface ComboLike {
  id: string;
  name: string;
  tableIds: string[];
  seats: number;
}

export interface ComboFit<C extends ComboLike = ComboLike> {
  combo: C;
  waste: number;
}

/** the biggest party worth suggesting a combo for (more empty seats than this is a poor use) */
export const comboWasteLimit = (party: number) => Math.max(3, Math.ceil(party * 0.5));

/** Saved combos that seat the party, all tables free, fewest empty seats first (then fewer tables). */
export function suggestCombos<C extends ComboLike>(party: number, combos: C[], isFree: (tableId: string) => boolean): ComboFit<C>[] {
  return combos
    .filter((c) => c.seats >= party && c.seats - party <= comboWasteLimit(party) && c.tableIds.every(isFree))
    .map((combo) => ({ combo, waste: combo.seats - party }))
    .sort((a, b) => a.waste - b.waste || a.combo.tableIds.length - b.combo.tableIds.length || a.combo.name.localeCompare(b.combo.name));
}

/** suggested seat count for a new combo: the tables' seats minus the chairs lost where they touch */
export const comboSeatsFrom = (capacities: number[]) => Math.max(1, capacities.reduce((s, c) => s + c, 0) - Math.max(0, capacities.length - 1) * 2);

/* ───────────── walk-ins ───────────── */

export interface Candidate {
  tableIds: string[];
  capacity: number;
  zoneId: string;
  /** waiter of the section (null = unassigned) */
  waiterId: string | null;
  /** minutes until free (0 = free now) */
  freeIn: number;
  /** minutes until the next booking on any of these tables (null = none tonight) */
  bookingIn: number | null;
  /** a saved combo */
  combo?: boolean;
}

export type RankReason = "exact" | "now" | "soon" | "light" | "combo" | "zone" | "roomy";

export interface Ranked extends Candidate {
  score: number;
  reasons: RankReason[];
}

export interface HostContext {
  party: number;
  /** minutes the party will probably stay */
  stay: number;
  /** waiter → covers right now */
  loads: Map<string, number>;
  zones: Map<string, { rules?: ZoneRules | null; closed?: boolean }>;
  /** covers seated per zone right now */
  zoneCovers: Map<string, number>;
  preferZone?: string | null;
  /** do not offer tables freeing later than this */
  maxWait?: number;
}

/** minutes the table needs between parties */
export const RESET_MIN = 10;

export function rankForWalkIn(cands: Candidate[], ctx: HostContext): Ranked[] {
  const loads = [...ctx.loads.values()];
  const avg = loads.length ? loads.reduce((s, x) => s + x, 0) / loads.length : 0;
  const maxWait = ctx.maxWait ?? 90;
  const out: Ranked[] = [];
  for (const c of cands) {
    if (c.capacity < ctx.party) continue;
    if (c.capacity - ctx.party > Math.max(4, ctx.party)) continue;
    if (c.freeIn > maxWait) continue;
    const sitAt = c.freeIn + (c.freeIn > 0 ? RESET_MIN : 0);
    if (c.bookingIn != null && c.bookingIn < sitAt + ctx.stay + RESET_MIN) continue;
    if (!zoneAccepts(ctx.zones.get(c.zoneId), ctx.party, ctx.zoneCovers.get(c.zoneId) ?? 0).ok) continue;
    const waste = c.capacity - ctx.party;
    const load = c.waiterId ? ctx.loads.get(c.waiterId) ?? 0 : avg;
    const reasons: RankReason[] = [];
    if (waste === 0) reasons.push("exact");
    if (waste >= 3) reasons.push("roomy");
    reasons.push(c.freeIn === 0 ? "now" : "soon");
    if (c.waiterId && load < avg) reasons.push("light");
    if (c.combo) reasons.push("combo");
    const inZone = !ctx.preferZone || c.zoneId === ctx.preferZone;
    if (ctx.preferZone && inZone) reasons.push("zone");
    const score = waste * 10 + sitAt * 2 + (c.tableIds.length - 1) * (c.combo ? 6 : 12) + Math.max(-12, Math.min(18, (load - avg) * 3)) + (inZone ? 0 : 25);
    out.push({ ...c, score: Math.round(score * 10) / 10, reasons });
  }
  return out.sort((a, b) => a.score - b.score || a.tableIds.join().localeCompare(b.tableIds.join()));
}

/**
 * Minutes until a party could sit, given every table's capacity and when it frees,
 * after the guests already waiting (in order) took the first suitable table each. Rounded up to 5.
 * null = no table is big enough.
 */
export function quoteWait(party: number, tables: { capacity: number; freeIn: number }[], ahead: number[] = []): number | null {
  const pool = tables.map((t) => ({ ...t }));
  const take = (p: number) => {
    const fits = pool.filter((t) => t.capacity >= p).sort((a, b) => a.freeIn - b.freeIn || a.capacity - b.capacity);
    const t = fits[0];
    if (!t) return null;
    const at = t.freeIn;
    // the table is busy again for a normal stay of that party
    t.freeIn = at + (t.freeIn > 0 ? RESET_MIN : 0) + (p <= 2 ? 75 : p <= 4 ? 90 : p <= 6 ? 105 : 120);
    return at;
  };
  for (const p of ahead) take(p);
  const at = take(party);
  if (at == null) return null;
  const withReset = at > 0 ? at + RESET_MIN : 0;
  return Math.ceil(withReset / 5) * 5;
}
