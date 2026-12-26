import raw from "../../data/restaurants.json";

export type Lang = "ar" | "en";
export type Mood = "work" | "eat" | "drinks" | "friends" | "family" | "date" | "celebrate" | "quick" | "late" | "breakfast";
export type Amenity =
  | "wifi" | "outlets" | "quiet" | "parking" | "outdoor" | "kids" | "wheelchair" | "shisha" | "live-music"
  | "prayer" | "sports-screens" | "pet-friendly" | "valet" | "nile-view" | "rooftop" | "reservations";
export type CuisineGroup = "eastern" | "western" | "asian" | "sweets" | "drinks" | "stay";
/** "cairo" | "giza" | "alex" | … — one per Egyptian governorate that has places (see data/restaurants.json `cities`). */
export type CityId = string;
export type PlaceKind = "restaurant" | "cafe" | "cafeteria" | "ahwa" | "hotel";
export type ItemTag = "veg" | "spicy" | "new" | "best" | "share";
export type OfferKind = "percent" | "happy-hour" | "free-delivery" | "first-visit" | "plus" | "bogo" | "group";

export interface Area { id: string; ar: string; en: string; lat: number; lng: number; city?: CityId }
export interface City { id: CityId; ar: string; en: string; lat: number; lng: number; home: string }
/** A real photo from Wikimedia Commons (linked, never rehosted) with its author and licence. */
export interface RealPhoto { url: string; page: string; author: string | null; license: string; licenseUrl: string | null }
export interface Cuisine { ar: string; en: string; group: CuisineGroup }
export interface Offer {
  id: string; kind: OfferKind; value: number; ar: string; en: string; code: string; days: number[]; endsInDays: number;
  from?: number; to?: number;
}
export interface MenuItem { id: string; ar: string; en: string; descAr: string; descEn: string; price: number; img: string; tags: ItemTag[]; kcal: number }
export interface MenuSection { ar: string; en: string; items: MenuItem[] }
export interface Review { name: string; text: string; stars: number; daysAgo: number }
export interface Restaurant {
  id: string; slug: string; ar: string; en: string; cuisine: string; area: string; addressAr: string; addressEn: string;
  lat: number; lng: number; price: 1 | 2 | 3 | 4; avg: number; hours: [number, number][];
  rating: number; ratingCount: number;
  /** Google rating — null for real (OSM) places; never shown unless it is real. */
  google: number | null; googleCount: number | null; visits: number;
  moods: Mood[]; amenities: Amenity[]; delivery: { fee: number; eta: number; min: number } | null;
  cover: string; gallery: string[]; descAr: string; descEn: string; since: number; isNew: boolean; phone: string; instagram: string;
  offers: Offer[]; busy: number[]; reviews: Review[]; menu: MenuSection[];
  /** optional per-restaurant service charge (defaults below) */
  serviceRate?: number;
  /* ── real-data (OpenStreetMap) fields; all optional so the demo data still type-checks ── */
  source?: { kind: string; type?: string; id?: number | string; url?: string; dataset?: string | null; license?: string | null } | null;
  verified?: boolean;
  hoursSource?: "osm" | "estimated";
  openingHoursRaw?: string | null;
  /** which parts of the record are illustrative samples (menu, prices, ratings, offers…) */
  sample?: Partial<Record<SampleKey, boolean>> | null;
  brand?: string | null;
  website?: string | null;
  lastEdited?: string | null;
  /* ── Cairo / Giza / Alexandria + hotels + enrichment (all optional) ── */
  kind?: PlaceKind;
  city?: CityId;
  /** hotels: OSM `stars` / `rooms` (null when not mapped) */
  stars?: number | null;
  rooms?: number | null;
  stayType?: string;
  socials?: Partial<Record<"facebook" | "instagram" | "twitter" | "tiktok", string>>;
  email?: string | null;
  /** the place's logo: Wikidata P154 (Commons) or the icon its own website declares — shown small, monogram fallback */
  logo?: { url: string; source: "website" | "wikidata"; page?: string; license?: string; author?: string | null } | null;
  photos?: RealPhoto[];
  /** a menu link found on the place's own website (or its OSM website:menu tag) */
  menuUrl?: string | null;
  menuUrlSource?: "website" | "osm" | null;
  wikidata?: string | null;
  addressSource?: string;
}
export type SampleKey = "menu" | "ratings" | "offers" | "reviews" | "photos" | "price" | "busy" | "moods" | "description" | "since" | "amenities" | "delivery";
/** Is this part of the record illustrative? (demo data without flags counts as sample everywhere) */
export const isSample = (r: Restaurant, k: SampleKey) => (r.sample ? !!r.sample[k] : true);
export const hasGoogle = (r: Restaurant): r is Restaurant & { google: number; googleCount: number } => typeof r.google === "number" && r.google > 0;

/** Latin digits everywhere, like Egyptian apps (the generator writes some Arabic-Indic digits). */
const latin = (s: string) => s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
const data = JSON.parse(latin(JSON.stringify(raw))) as {
  areas: Area[]; cuisines: Record<string, Cuisine>; restaurants: Restaurant[];
  attribution?: { text?: string; url?: string; license?: string; fetchedAt?: string; egypt?: { overture?: string; overtureLicense?: string } };
  defaults?: Record<string, unknown>; moodsByCuisine?: Record<string, Mood[]>;
};

/** Licence of each Overture Maps upstream source (shown with the place's data credit). */
const OVERTURE_LICENSE: Record<string, string> = { meta: "CDLA-Permissive-2.0", Microsoft: "CDLA-Permissive-2.0", Foursquare: "Apache-2.0", AllThePlaces: "CC0-1.0", PinMeTo: "CDLA-Permissive-2.0", Uberall: "CDLA-Permissive-2.0" };
/**
 * The dataset is stored compactly (scripts/build-egypt.mjs): fields equal to `defaults` are left out, `city`
 * comes from the area, suggested `moods` from the cuisine, and `source` is a short code ("n123" = OSM node 123,
 * "ov:meta" = Overture Maps, upstream Meta). Restore the full record shape here.
 */
function hydrate(r: Restaurant, defaults: Record<string, unknown>, moodsBy: Record<string, Mood[]>, areaCity: Record<string, string | undefined>): Restaurant {
  const x = { ...r } as Record<string, unknown>;
  for (const [k, v] of Object.entries(defaults)) if (!(k in x)) x[k] = Array.isArray(v) ? [] : v && typeof v === "object" ? { ...v } : v;
  const out = x as unknown as Restaurant;
  out.city ??= areaCity[out.area] ?? "cairo";
  if (!("moods" in r)) {
    const key = out.kind === "ahwa" ? "shisha" : out.kind === "cafeteria" ? "cafe" : moodsBy[out.cuisine] ? out.cuisine : out.kind === "cafe" ? "cafe" : "egyptian";
    out.moods = [...(moodsBy[key] ?? [])];
  }
  const src = (r as { source?: unknown }).source;
  if (typeof src === "string") {
    const m = /^([nwr])(\d+)$/.exec(src);
    if (m) {
      const type = m[1] === "n" ? "node" : m[1] === "w" ? "way" : "relation";
      out.source = { kind: "osm", type, id: Number(m[2]), url: `https://www.openstreetmap.org/${type}/${m[2]}` };
    } else if (src.startsWith("ov:")) {
      const dataset = src.slice(3) || null;
      out.source = { kind: "overture", dataset, license: (dataset && OVERTURE_LICENSE[dataset]) || "CDLA-Permissive-2.0" };
    }
  }
  return out;
}
if (data.defaults) {
  const areaCity = Object.fromEntries(data.areas.map((a) => [a.id, a.city]));
  data.restaurants = data.restaurants.map((r) => hydrate(r, data.defaults!, data.moodsByCuisine ?? {}, areaCity));
}

/**
 * Only real facts reach the screen. For a real (OpenStreetMap) place every part the generator only illustrated —
 * stock cover photo, sample menu, ratings, reviews, offers, busy hours, description, amenities, delivery terms —
 * is dropped here, and estimated opening hours are dropped too. Unverified places go last.
 * (Demo records without a `sample` map are left as they are.)
 */
export function onlyReal(r: Restaurant): Restaurant {
  const s = r.sample;
  if (!s) return r;
  return {
    ...r,
    cover: s.photos ? "" : r.cover,
    gallery: s.photos ? [] : r.gallery,
    menu: s.menu ? [] : r.menu,
    offers: s.offers ? [] : r.offers,
    reviews: s.reviews ? [] : r.reviews,
    rating: s.ratings ? 0 : r.rating,
    ratingCount: s.ratings ? 0 : r.ratingCount,
    busy: s.busy ? [] : r.busy,
    descAr: s.description ? "" : r.descAr,
    descEn: s.description ? "" : r.descEn,
    amenities: s.amenities ? [] : r.amenities,
    delivery: s.delivery ? null : r.delivery,
    hours: r.hoursSource === "estimated" ? [] : r.hours,
    visits: 0,
    isNew: false,
  };
}
data.restaurants = data.restaurants.map(onlyReal).sort((a, b) => Number(b.verified !== false) - Number(a.verified !== false));
/** Are these opening hours known (from the place's own OpenStreetMap record)? */
export const hoursKnown = (r: Restaurant) => r.hours.length > 0;
/** Is the price level real (not illustrative)? */
export const priceKnown = (r: Restaurant) => !isSample(r, "price");
/** Is the street address an estimate from the nearest street / area rather than the place's own record? */
export const addressApprox = (r: Restaurant) => r.addressSource === "nearest-street" || r.addressSource === "area";
/** Has anyone actually rated it (real ratings only — samples are zeroed above)? */
export const hasRatings = (r: Restaurant) => r.ratingCount > 0;
/** Which facts exist anywhere in the data — filters and sorts for facts nobody has are hidden, never faked. */
export const known = {
  ratings: data.restaurants.some(hasRatings),
  offers: data.restaurants.some((r) => r.offers.length > 0),
  delivery: data.restaurants.some((r) => !!r.delivery),
  visits: data.restaurants.some((r) => r.visits > 0),
  isNew: data.restaurants.some((r) => r.isNew),
  price: data.restaurants.some(priceKnown),
  menus: data.restaurants.some((r) => r.menu.length > 0),
};

/** "© OpenStreetMap contributors" line for the footer/About (from the dataset when it carries one). */
export const dataAttribution = {
  text: data.attribution?.text ?? "Restaurant data © OpenStreetMap contributors (ODbL)",
  url: data.attribution?.url ?? "https://www.openstreetmap.org/copyright",
  fetchedAt: data.attribution?.fetchedAt ?? null,
  real: data.restaurants.some((r) => r.source?.kind === "osm"),
};
/** True when no place in the dataset carries a real Google rating (then every Google-rating UI is hidden). */
export const anyGoogle = data.restaurants.some((r) => typeof r.google === "number" && r.google > 0);

export const areas: Area[] = data.areas;
export const cuisines: Record<string, Cuisine> = data.cuisines;
export const isHotel = (r: Restaurant) => r.kind === "hotel" || r.cuisine === "hotel";
export const kindOf = (r: Restaurant): PlaceKind => r.kind ?? (isHotel(r) ? "hotel" : cuisines[r.cuisine]?.group === "drinks" ? "cafe" : "restaurant");
/** Every place: restaurants, cafés and hotels. */
export const places: Restaurant[] = data.restaurants;
/** Food & drink only (restaurants + cafés) — what the ordering, booking and concierge features work with. */
export const restaurants: Restaurant[] = places.filter((r) => !isHotel(r));
export const hotels: Restaurant[] = places.filter(isHotel);

export const areaById: Record<string, Area> = Object.fromEntries(areas.map((a) => [a.id, a]));
export const bySlug: Record<string, Restaurant> = Object.fromEntries(places.map((r) => [r.slug, r]));
export const byId: Record<string, Restaurant> = Object.fromEntries(places.map((r) => [r.id, r]));
export const itemIndex: Record<string, { item: MenuItem; r: Restaurant; section: MenuSection }> = {};
for (const r of restaurants) for (const s of r.menu) for (const it of s.items) itemIndex[it.id] = { item: it, r, section: s };

const DEFAULT_CITIES: City[] = [
  { id: "cairo", ar: "القاهرة", en: "Cairo", lat: 30.0444, lng: 31.2357, home: "downtown" },
  { id: "giza", ar: "الجيزة", en: "Giza", lat: 30.0131, lng: 31.2089, home: "dokki" },
  { id: "alex", ar: "الإسكندرية", en: "Alexandria", lat: 31.2001, lng: 29.9187, home: "mansheya" },
];
/** Cities that actually have places in the dataset (Cairo always). */
export const cities: City[] = ((data as { cities?: City[] }).cities ?? DEFAULT_CITIES).filter((c) => c.id === "cairo" || places.some((r) => (r.city ?? "cairo") === c.id));
export const cityById = Object.fromEntries(cities.map((c) => [c.id, c])) as Record<CityId, City>;
export const cityOf = (r: { city?: CityId; area?: string }): CityId => r.city ?? areaById[r.area ?? ""]?.city ?? "cairo";
export const areaCity = (areaId: string): CityId => areaById[areaId]?.city ?? "cairo";
export const cityName = (id: CityId, lang: Lang) => cityById[id]?.[lang] ?? id;

/** Service charge is configurable per restaurant; counter-service places (cafés, bakeries, ahwas) charge 10 %. */
export function serviceRateOf(r: Restaurant): number {
  if (typeof r.serviceRate === "number") return r.serviceRate;
  return ["cafe", "bakery", "shisha", "dessert", "ahwa", "cafeteria"].includes(r.cuisine) ? 0.1 : 0.12;
}

export const GROUPS: { id: CuisineGroup; ar: string; en: string }[] = [
  { id: "eastern", ar: "شرقي", en: "Eastern" },
  { id: "western", ar: "غربي", en: "Western" },
  { id: "asian", ar: "آسيوي", en: "Asian" },
  { id: "sweets", ar: "حلويات ومخبوزات", en: "Sweets & bakery" },
  { id: "drinks", ar: "مشروبات وقهاوي", en: "Drinks & cafés" },
];

export const MOODS: { id: Mood; ar: string; en: string; hintAr: string; hintEn: string }[] = [
  { id: "work", ar: "شغل ومذاكرة", en: "Work & study", hintAr: "واي فاي وفيش وهدوء", hintEn: "Wi-Fi, outlets, calm" },
  { id: "eat", ar: "أكلة حلوة", en: "A proper meal", hintAr: "مطبخ يستاهل المشوار", hintEn: "Kitchens worth the trip" },
  { id: "drinks", ar: "قهوة ومشروبات", en: "Coffee & drinks", hintAr: "قهوة مختصة وعصاير", hintEn: "Specialty coffee, juices" },
  { id: "friends", ar: "خروجة أصحاب", en: "With friends", hintAr: "قعدة طويلة وضحك", hintEn: "Long tables, loud laughs" },
  { id: "family", ar: "عيلة وأطفال", en: "Family & kids", hintAr: "مساحة ومنيو للكل", hintEn: "Room and a menu for all" },
  { id: "date", ar: "ديت رومانسي", en: "Date night", hintAr: "إضاءة هادية وفيو", hintEn: "Low light, a view" },
  { id: "celebrate", ar: "احتفال", en: "Celebrate", hintAr: "أعياد ميلاد ومناسبات", hintEn: "Birthdays & occasions" },
  { id: "quick", ar: "حاجة سريعة", en: "Quick bite", hintAr: "في أقل من نص ساعة", hintEn: "In and out in 30" },
  { id: "late", ar: "سهر", en: "Late night", hintAr: "مفتوح بعد نص الليل", hintEn: "Open past midnight" },
  { id: "breakfast", ar: "فطار", en: "Breakfast", hintAr: "فول وفلافل أو بانكيك", hintEn: "Ful, falafel or pancakes" },
];
export const moodById = Object.fromEntries(MOODS.map((m) => [m.id, m])) as Record<Mood, (typeof MOODS)[number]>;

export const AMENITIES: { id: Amenity; ar: string; en: string }[] = [
  { id: "wifi", ar: "واي فاي", en: "Wi-Fi" },
  { id: "outlets", ar: "فيش كهربا", en: "Power outlets" },
  { id: "quiet", ar: "هادي", en: "Quiet" },
  { id: "parking", ar: "ركنة", en: "Parking" },
  { id: "outdoor", ar: "قعدة برا", en: "Outdoor seating" },
  { id: "kids", ar: "مناسب للأطفال", en: "Kid-friendly" },
  { id: "wheelchair", ar: "مناسب للكراسي المتحركة", en: "Wheelchair access" },
  { id: "shisha", ar: "شيشة", en: "Shisha" },
  { id: "live-music", ar: "مزيكا لايف", en: "Live music" },
  { id: "prayer", ar: "مصلّى", en: "Prayer room" },
  { id: "sports-screens", ar: "شاشات ماتشات", en: "Sports screens" },
  { id: "pet-friendly", ar: "مسموح بالحيوانات", en: "Pet-friendly" },
  { id: "valet", ar: "فاليه", en: "Valet" },
  { id: "nile-view", ar: "فيو على النيل", en: "Nile view" },
  { id: "rooftop", ar: "روف", en: "Rooftop" },
  { id: "reservations", ar: "بيقبل حجز", en: "Takes reservations" },
];
export const amenityById = Object.fromEntries(AMENITIES.map((a) => [a.id, a])) as Record<Amenity, (typeof AMENITIES)[number]>;

export const TAGS: Record<ItemTag, { ar: string; en: string }> = {
  veg: { ar: "نباتي", en: "Vegetarian" },
  spicy: { ar: "حار", en: "Spicy" },
  new: { ar: "جديد", en: "New" },
  best: { ar: "الأكثر طلبًا", en: "Most ordered" },
  share: { ar: "للمشاركة", en: "To share" },
};

export const DAYS_AR = ["الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];
export const DAYS_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const cuisineName = (id: string, lang: Lang) => cuisines[id]?.[lang] ?? id;
/** "Restaurant" / "Café" / "Hotel ★★★★" style label. */
export function kindLabel(r: Restaurant, lang: Lang): string {
  const k = kindOf(r);
  if (k === "hotel") {
    const t = r.stayType === "hostel" ? (lang === "ar" ? "هوستل" : "Hostel") : r.stayType === "guest_house" ? (lang === "ar" ? "بيت ضيافة" : "Guest house") : lang === "ar" ? "فندق" : "Hotel";
    return r.stars ? `${t} ${"★".repeat(Math.round(r.stars))}` : t;
  }
  if (k === "ahwa" && !cuisines[r.cuisine]) return lang === "ar" ? "قهوة بلدي" : "Ahwa";
  if (k === "cafeteria" && !cuisines[r.cuisine]) return lang === "ar" ? "كافتيريا" : "Cafeteria";
  return cuisineName(r.cuisine, lang);
}
/** Plural label for a kind of place ("مطاعم", "كافتيريات"…). */
export const KINDS: { id: PlaceKind; ar: string; en: string }[] = [
  { id: "restaurant", ar: "مطاعم", en: "Restaurants" },
  { id: "cafe", ar: "كافيهات", en: "Cafés" },
  { id: "cafeteria", ar: "كافتيريات", en: "Cafeterias" },
  { id: "ahwa", ar: "قهاوي", en: "Ahwas" },
  { id: "hotel", ar: "فنادق", en: "Hotels" },
];
export const kindById = Object.fromEntries(KINDS.map((k) => [k.id, k])) as Record<PlaceKind, (typeof KINDS)[number]>;
export const areaName = (id: string, lang: Lang) => areaById[id]?.[lang] ?? id;
export const name = (x: { ar: string; en: string }, lang: Lang) => x[lang];
