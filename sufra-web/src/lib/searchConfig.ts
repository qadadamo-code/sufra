/**
 * Customer search & filter settings for the public marketplace (docs/spec/guest.md §5). The marketplace has no
 * per-restaurant owner; these are platform settings with defaults, overridable at build time where noted.
 */
export const SEARCH_SETTINGS = {
  /** "قريب مني" radius, km */
  nearKm: 3,
  /** distance chips in the filter panel, km (0 = any) */
  distanceSteps: [0, 2, 5, 10, 20],
  /** minimum-rating chips */
  ratingSteps: [0, 3.5, 4, 4.5],
  /** price levels counted as "رخيص" by the intent parser */
  cheapLevels: [1, 2],
  /** quick chips shown under the search box, in order */
  quickChips: ["open", "near", "outdoor", "wifi", "kids", "shisha", "parking", "veg", "res", "real"] as const,
  /** saved searches kept per browser */
  savedMax: 12,
  /** recent searches kept per browser (search.ts) */
  recentMax: 8,
  /** turn understood words into filters automatically (false = show "فهمت" + an apply button) */
  autoApplyIntent: false,
  /** filter features by OpenStreetMap-confirmed tags only by default */
  verifiedOnlyDefault: false,
  /** empty results: how many "drop this filter" suggestions */
  relaxSuggestions: 3,
  /** default sort when nothing is typed */
  defaultSort: "distance" as const,
  /** show the on-Sufra demo partner card on Explore (Cairo) */
  showDemoPartner: true,
};
