/**
 * Guest club badge data (pure + device storage). Uses only the Loyalty module's public, pure exports
 * (tiers.progress + settings.DEFAULT_SETTINGS) — no loyalty internals, no member-only RPCs.
 * The points shown are what guest_join_loyalty returned on this device ("as of" that moment): a live anon balance
 * needs the Loyalty team to expose a guest-safe balance read (see docs/spec/guest.md).
 */
import type { TierSettings } from "@/data/loyaltyTypes";
import { progress } from "@/modules/loyalty/tiers";
import { DEFAULT_SETTINGS } from "@/modules/loyalty/settings";

export interface GuestClub {
  points: number;
  at: string;
}
export const CLUB_EVENT = "sufra-guest-club";
export const clubKey = (slug: string) => `sufra-guest.loyalty.${slug}`;

export function readClub(slug: string): GuestClub | null {
  try {
    const v = JSON.parse(localStorage.getItem(clubKey(slug)) ?? "null") as GuestClub | null;
    return v && Number.isFinite(v.points) && typeof v.at === "string" ? { points: Math.max(0, Math.floor(v.points)), at: v.at } : null;
  } catch {
    return null;
  }
}

export function saveClub(slug: string, points: number, at = new Date().toISOString()) {
  try {
    localStorage.setItem(clubKey(slug), JSON.stringify({ points: Math.max(0, Math.floor(points)), at }));
    window.dispatchEvent(new CustomEvent(CLUB_EVENT, { detail: slug }));
  } catch {
    /* private mode: the badge just shows the join CTA */
  }
}

/** Tier + progress for a points balance. Tiers by points only (the default metric); other metrics show no tier. */
export function clubView(points: number, tiers: TierSettings = DEFAULT_SETTINGS.tiers) {
  if (tiers.metric !== "points") return { points, tier: null, next: null, pct: 0, missing: 0 };
  const p = progress(points, tiers);
  return { points, tier: p.current, next: p.next, pct: p.pct, missing: p.missing };
}
