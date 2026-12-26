/**
 * Customer search intent: turns words in the search box into filters ("كافيه فيه واي فاي مفتوح دلوقتي قريب" →
 * type=cafe · wifi · open now · within 2 km) and leaves the rest as the text query. Pure; Arabic-first, typo-tolerant
 * through arabic.ts (norm + synonyms). Also: "relax" suggestions for empty results, saved searches, veg-friendly guess.
 */
import { canon, norm, tokens } from "./arabic";
import type { Amenity, PlaceKind, Restaurant } from "./data";
import { SEARCH_SETTINGS } from "./searchConfig";

export interface Intent {
  /** the words that were not understood as a filter */
  rest: string;
  type?: PlaceKind;
  open?: boolean;
  near?: boolean;
  cheap?: boolean;
  veg?: boolean;
  delivery?: boolean;
  reservations?: boolean;
  amenities: Amenity[];
  /** what we understood, for the "فهمت:" line */
  chips: string[];
}

const C = (w: string) => canon(norm(w));
const WORDS: [string, (i: Intent) => void, string][] = [
  [C("كافيه"), (i) => (i.type = "cafe"), "cafe"],
  [C("مطعم"), (i) => (i.type = "restaurant"), "restaurant"],
  [C("كافتيريا"), (i) => (i.type = "cafeteria"), "cafeteria"],
  [C("كافيتريا"), (i) => (i.type = "cafeteria"), "cafeteria"],
  [C("كافتيريات"), (i) => (i.type = "cafeteria"), "cafeteria"],
  [C("cafeteria"), (i) => (i.type = "cafeteria"), "cafeteria"],
  [C("مقهى"), (i) => (i.type = "ahwa"), "ahwa"],
  [C("قهاوي"), (i) => (i.type = "ahwa"), "ahwa"],
  [C("مقاهي"), (i) => (i.type = "ahwa"), "ahwa"],
  [C("ahwa"), (i) => (i.type = "ahwa"), "ahwa"],
  [C("مطاعم"), (i) => (i.type = "restaurant"), "restaurant"],
  [C("فندق"), (i) => (i.type = "hotel"), "hotel"],
  [C("hotel"), (i) => (i.type = "hotel"), "hotel"],
  [C("restaurant"), (i) => (i.type = "restaurant"), "restaurant"],
  [C("مفتوح"), (i) => (i.open = true), "open"],
  [C("دلوقتي"), (i) => (i.open = true), "open"],
  [C("قريب"), (i) => (i.near = true), "near"],
  [C("رخيص"), (i) => (i.cheap = true), "cheap"],
  [C("نباتي"), (i) => (i.veg = true), "veg"],
  [C("دليفري"), (i) => (i.delivery = true), "delivery"],
  [C("delivery"), (i) => (i.delivery = true), "delivery"],
  [C("توصيل"), (i) => (i.delivery = true), "delivery"],
  [C("حجز"), (i) => (i.reservations = true), "reservations"],
  [C("وايفاي"), (i) => add(i, "wifi"), "wifi"],
  [C("برا"), (i) => add(i, "outdoor"), "outdoor"],
  [C("عائلي"), (i) => add(i, "kids"), "kids"],
  [C("شيشه"), (i) => add(i, "shisha"), "shisha"],
  [C("ركنه"), (i) => add(i, "parking"), "parking"],
  [C("روف"), (i) => add(i, "rooftop"), "rooftop"],
  [C("النيل"), (i) => add(i, "nile-view"), "nile-view"],
  [C("هادي"), (i) => add(i, "quiet"), "quiet"],
];
const MAP = new Map(WORDS.map(([w, f, chip]) => [w, { f, chip }]));
/** filler words dropped from the text query once an intent was found */
const FILLER = new Set(["فيه", "في", "فى", "بيه", "مع", "with", "a", "an", "the", "and", "و", "عايز", "want", "مكان", "place", "حاجه", "something", "ليا", "for", "me", "مني", "انا", "يكون"].map(C));

function add(i: Intent, a: Amenity) {
  if (!i.amenities.includes(a)) i.amenities.push(a);
}

export function parseIntent(q: string): Intent {
  const i: Intent = { rest: "", amenities: [], chips: [] };
  const rest: string[] = [];
  // two-word phrases first ("واي فاي", "قريب مني", "اوت دور")
  const raw = tokens(q);
  for (let k = 0; k < raw.length; k++) {
    const pair = k + 1 < raw.length ? C(`${raw[k]}${raw[k + 1]}`) : null;
    const hitPair = pair ? MAP.get(pair) : undefined;
    if (hitPair) {
      hitPair.f(i);
      if (!i.chips.includes(hitPair.chip)) i.chips.push(hitPair.chip);
      k++;
      continue;
    }
    const w = C(raw[k]!);
    const hit = MAP.get(w);
    if (hit) {
      hit.f(i);
      if (!i.chips.includes(hit.chip)) i.chips.push(hit.chip);
    } else rest.push(raw[k]!);
  }
  i.rest = i.chips.length ? rest.filter((w) => !FILLER.has(C(w))).join(" ") : rest.join(" ");
  return i;
}

/** places with a very likely vegetarian menu (estimate from the cuisine; OSM rarely tags diet:vegetarian) */
const VEG_CUISINES = new Set(["egyptian", "healthy", "levant", "italian", "indian", "bakery"]);
const VEG_OSM = /vegetarian|vegan|falafel|koshari|ful|salad|juice/;
export function vegFriendly(r: Restaurant): boolean {
  const osm = (r as { osmCuisine?: string | null }).osmCuisine ?? "";
  return VEG_OSM.test(osm) || VEG_CUISINES.has(r.cuisine) || r.menu.some((s) => s.items.some((it) => it.tags?.includes("veg")));
}

/** features confirmed by OpenStreetMap (not estimated) */
export const realAmenities = (r: Restaurant): string[] => (r as { amenitiesReal?: string[] | null }).amenitiesReal ?? [];

export interface Relax<K extends string> {
  key: K;
  count: number;
}
/** for an empty result: which single filter, if dropped, brings back the most places */
export function relaxOptions<K extends string>(active: K[], countWithout: (k: K) => number, max = 3): Relax<K>[] {
  return active
    .map((key) => ({ key, count: countWithout(key) }))
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, max);
}

/* ───────── saved & recent searches (per browser) ───────── */
export interface SavedSearch {
  id: string;
  label: string;
  /** the explore query string (without #/explore?) */
  qs: string;
  at: number;
}
const SAVED_KEY = "sufra.web.savedSearches";
export function loadSaved(store: Pick<Storage, "getItem"> | null = safeStorage()): SavedSearch[] {
  try {
    const v = JSON.parse(store?.getItem(SAVED_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => x && typeof x.qs === "string" && typeof x.label === "string").slice(0, 12) : [];
  } catch {
    return [];
  }
}
export function saveSearch(list: SavedSearch[], label: string, qs: string, now = Date.now()): SavedSearch[] {
  const clean = qs.replace(/(^|&)(view|sort)=[^&]*/g, "").replace(/^&/, "");
  const next = [{ id: `${now.toString(36)}`, label: label.trim().slice(0, 60) || "بحث", qs, at: now }, ...list.filter((s) => s.qs.replace(/(^|&)(view|sort)=[^&]*/g, "").replace(/^&/, "") !== clean)];
  return next.slice(0, SEARCH_SETTINGS.savedMax);
}
export function storeSaved(list: SavedSearch[], store: Pick<Storage, "setItem"> | null = safeStorage()) {
  try {
    store?.setItem(SAVED_KEY, JSON.stringify(list));
  } catch {
    /* private mode */
  }
}
function safeStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}
