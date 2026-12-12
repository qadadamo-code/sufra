/**
 * Static demo feed of approved sponsored placements (until the marketplace reads `lg_public_sponsored` from
 * sufra-os). Slugs are real places from data/restaurants.json; any slug that disappears from the data is dropped
 * by the resolver, so the build never breaks. Budgets/bids in piastres.
 */
import type { SponsoredAd } from "./sponsored";

const far = "2099-12-31";
const from = "2026-01-01";

export const SPONSORED_ADS: SponsoredAd[] = [
  { id: "sp-1", slug: "el-mohamady", placement: "search_top", status: "live", bidModel: "cpc", bid: 400, quality: 0.72, bookingRate: 0.12, dailyBudget: 15_000, spentToday: 0, startsOn: from, endsOn: far, targeting: { cities: ["giza"], areas: [], cuisines: [] }, headline: { ar: "مشويات على الفحم كل يوم", en: "Charcoal grills every day" } },
  { id: "sp-2", slug: "neema", placement: "search_top", status: "live", bidModel: "cpb", bid: 2_000, quality: 0.66, bookingRate: 0.15, dailyBudget: 20_000, spentToday: 0, startsOn: from, endsOn: far, targeting: { cities: ["cairo"], areas: [], cuisines: [] }, headline: { ar: "أكل بيتي مصري", en: "Home-style Egyptian food" } },
  { id: "sp-3", slug: "duck-house", placement: "search_top", status: "live", bidModel: "cpc", bid: 350, quality: 0.61, bookingRate: 0.1, dailyBudget: 12_000, spentToday: 0, startsOn: from, endsOn: far, targeting: { cities: ["cairo"], areas: ["maadi"], cuisines: [] } },
  { id: "sp-4", slug: "ratios-bakery", placement: "home_banner", status: "live", bidModel: "cpc", bid: 500, quality: 0.7, bookingRate: 0.08, dailyBudget: 25_000, spentToday: 0, startsOn: from, endsOn: far, targeting: { cities: ["cairo"], areas: [], cuisines: [] }, headline: { ar: "مخبوزات طازة كل صبح في المعادي", en: "Fresh bakes every morning in Maadi" } },
  { id: "sp-5", slug: "coop", placement: "suggested", status: "live", bidModel: "cpc", bid: 300, quality: 0.64, bookingRate: 0.1, dailyBudget: 10_000, spentToday: 0, startsOn: from, endsOn: far, targeting: { cities: ["cairo"], areas: [], cuisines: [] } },
  { id: "sp-6", slug: "cilantro-degla-maadi", placement: "suggested", status: "live", bidModel: "cpc", bid: 250, quality: 0.6, bookingRate: 0.06, dailyBudget: 8_000, spentToday: 0, startsOn: from, endsOn: far, targeting: { cities: ["cairo"], areas: [], cuisines: [] } },
  { id: "sp-7", slug: "bel-honey-cake", placement: "home_banner", status: "live", bidModel: "cpc", bid: 300, quality: 0.62, bookingRate: 0.05, dailyBudget: 10_000, spentToday: 0, startsOn: from, endsOn: far, targeting: { cities: ["giza"], areas: [], cuisines: [] }, headline: { ar: "هاني كيك على أصوله", en: "Honey cake done right" } },
  { id: "sp-8", slug: "khwa-aly-alhndy", placement: "suggested", status: "live", bidModel: "cpc", bid: 250, quality: 0.58, bookingRate: 0.05, dailyBudget: 6_000, spentToday: 0, startsOn: from, endsOn: far, targeting: { cities: ["alex"], areas: [], cuisines: [] } },
];
