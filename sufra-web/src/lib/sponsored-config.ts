/**
 * Static demo feed of approved sponsored placements (until the marketplace reads `lg_public_sponsored` from
 * sufra-os). Slugs are real places from data/restaurants.json; any slug that disappears from the data is dropped
 * by the resolver, so the build never breaks. Budgets/bids in piastres.
 */
import type { SponsoredAd } from "./sponsored";


/**
 * Empty on purpose: a real place may only be shown as «مُموَّل» when it actually bought the slot. Live campaigns
 * arrive from sufra-os (`lg_public_sponsored`) once the marketplace is connected; until then no place is labelled
 * sponsored. Test fixtures build their own ads.
 */
export const SPONSORED_ADS: SponsoredAd[] = [];
