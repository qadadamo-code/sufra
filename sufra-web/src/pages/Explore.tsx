import { useEffect, useMemo, useState } from "react";
import { BedDouble, Bookmark, BookmarkCheck, Car, Coffee, CupSoda, Footprints, LayoutGrid, List, Map as MapIcon, Navigation, Sandwich, SlidersHorizontal, Sparkles, UtensilsCrossed, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { SufraMap, type MapPoint } from "@/components/sufra/map/SufraMap";
import { LocateButton } from "@/components/sufra/LocateButton";
import { SmartSearch } from "@/components/sufra/SmartSearch";
import { RestaurantCard } from "@/components/sufra/bits";
import { AMENITIES, anyGoogle, known, areaName, areas, KINDS, kindById, cityById, cityOf, cuisineName, cuisines, GROUPS, kindOf, MOODS, places, restaurants, type Amenity, type CityId, type CuisineGroup, type Mood, type PlaceKind, type Restaurant } from "@/lib/data";
import { setCity, useCity } from "@/lib/city";
import { CitySwitcher } from "@/components/sufra/CitySwitcher";
import { directionsUrl, fmtKm, haversineKm, travel } from "@/lib/geo";
import { DAY_PARTS, isOpenNow, openDuring, type DayPart } from "@/lib/hours";
import { useNow, useTaste } from "@/lib/hooks";
import { useLang } from "@/lib/i18n";
import { personalScore } from "@/lib/recommend";
import { matchScore } from "@/lib/search";
import { loadSaved, parseIntent, realAmenities, relaxOptions, saveSearch, storeSaved, vegFriendly, type SavedSearch } from "@/lib/intent";
import { bookUrl, DEMO_PARTNER, orderUrl } from "@/lib/partners";
import { SEARCH_SETTINGS as SS } from "@/lib/searchConfig";
import type { Route } from "@/lib/router";
import { useAccount, useHome } from "@/lib/store";
import { cn } from "@/lib/utils";
import { SponsoredRow } from "@/components/sufra/Sponsored";

type Sort = "distance" | "visits" | "foryou" | "google" | "rating" | "price-asc" | "price-desc";
type ViewMode = "grid" | "list" | "map";
interface F {
  q: string;
  type: PlaceKind | "";
  group: CuisineGroup | "";
  cuisine: string;
  areas: string[];
  prices: number[];
  open: boolean;
  part: DayPart | "";
  mood: Mood | "";
  amenities: Amenity[];
  minRating: number;
  offer: boolean;
  delivery: boolean;
  reservations: boolean;
  isNew: boolean;
  maxKm: number;
  /** likely vegetarian options (estimate from the cuisine) */
  veg: boolean;
  /** only features confirmed by OpenStreetMap */
  verified: boolean;
}
const EMPTY: F = { q: "", type: "", group: "", cuisine: "", areas: [], prices: [], open: false, part: "", mood: "", amenities: [], minRating: 0, offer: false, delivery: false, reservations: false, isNew: false, maxKm: 0, veg: false, verified: false };

function fromQuery(q: URLSearchParams): { f: F; sort: Sort; view: ViewMode } {
  const list = (k: string) => (q.get(k) ? q.get(k)!.split(",").filter(Boolean) : []);
  return {
    f: {
      ...EMPTY,
      q: q.get("q") ?? "",
      type: (KINDS.some((k) => k.id === q.get("type")) ? q.get("type") : "") as PlaceKind | "",
      group: (q.get("group") as CuisineGroup) ?? "",
      cuisine: q.get("cuisine") ?? "",
      areas: list("area"),
      prices: list("price").map(Number),
      open: q.get("open") === "1",
      part: (q.get("part") as DayPart) ?? "",
      mood: (q.get("mood") as Mood) ?? "",
      amenities: list("am") as Amenity[],
      minRating: Number(q.get("rating") ?? 0),
      offer: q.get("offer") === "1",
      delivery: q.get("delivery") === "1",
      reservations: q.get("res") === "1",
      isNew: q.get("new") === "1",
      maxKm: Number(q.get("km") ?? 0),
      veg: q.get("veg") === "1",
      verified: q.get("real") === "1",
    },
    sort: (() => {
      const v = q.get("sort") as Sort | null;
      const ok = !v ? false : v === "google" ? anyGoogle : v === "rating" ? known.ratings : v === "visits" ? known.visits : v.startsWith("price") ? known.price : true;
      return ok ? v! : "distance";
    })(),
    view: (q.get("view") as ViewMode) || "grid",
  };
}
const AREA_CHIPS = 14;
const placesPerArea = places.reduce<Record<string, number>>((m, r) => ((m[r.area] = (m[r.area] ?? 0) + 1), m), {});

function toQuery(f: F, sort: Sort, view: ViewMode, city: CityId) {
  const q = new URLSearchParams();
  q.set("city", city);
  if (f.q) q.set("q", f.q);
  if (f.type) q.set("type", f.type);
  if (f.group) q.set("group", f.group);
  if (f.cuisine) q.set("cuisine", f.cuisine);
  if (f.areas.length) q.set("area", f.areas.join(","));
  if (f.prices.length) q.set("price", f.prices.join(","));
  if (f.open) q.set("open", "1");
  if (f.part) q.set("part", f.part);
  if (f.mood) q.set("mood", f.mood);
  if (f.amenities.length) q.set("am", f.amenities.join(","));
  if (f.minRating) q.set("rating", String(f.minRating));
  if (f.offer) q.set("offer", "1");
  if (f.delivery) q.set("delivery", "1");
  if (f.reservations) q.set("res", "1");
  if (f.isNew) q.set("new", "1");
  if (f.maxKm) q.set("km", String(f.maxKm));
  if (f.veg) q.set("veg", "1");
  if (f.verified) q.set("real", "1");
  if (sort !== "distance") q.set("sort", sort);
  if (view !== "grid") q.set("view", view);
  return q.toString();
}

type FilterKey = "q" | "type" | "group" | "cuisine" | "areas" | "prices" | "open" | "part" | "mood" | "amenities" | "minRating" | "offer" | "delivery" | "reservations" | "isNew" | "maxKm" | "veg" | "verified";
function activeKeys(f: F): FilterKey[] {
  return (Object.keys(EMPTY) as FilterKey[]).filter((k) => {
    const v = f[k];
    return Array.isArray(v) ? v.length > 0 : !!v;
  });
}
function dropFilter(f: F, k: FilterKey): F {
  return { ...f, [k]: EMPTY[k] };
}

export default function Explore({ route }: { route: Route }) {
  const { L, lang } = useLang();
  const now = useNow();
  const acc = useAccount();
  const { home, source, areaId } = useHome();
  // ?city= in a shared link wins once; afterwards the switcher (remembered per browser) drives it
  useEffect(() => {
    const c = route.query.get("city");
    if (c && c in cityById) setCity(c as CityId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const qCity = route.query.get("city");
  const city = useCity(qCity && qCity in cityById ? cityById[qCity as CityId].home : areaId, source === "gps" || !!(qCity && qCity in cityById));
  const { affinity } = useTaste(lang);
  const reduced = useReducedMotion();
  const init = useMemo(() => fromQuery(route.query), [route.query]);
  const [f, setF] = useState<F>(init.f);
  const [allAreas, setAllAreas] = useState(false);
  const [sort, setSort] = useState<Sort>(init.sort);
  const [view, setView] = useState<ViewMode>(init.view);
  const [sheet, setSheet] = useState(false);
  const [sel, setSel] = useState<string | null>(null);

  useEffect(() => {
    const qs = toQuery(f, sort, view, city);
    try {
      window.history.replaceState(null, "", `#/explore${qs ? "?" + qs : ""}`);
    } catch {
      /* ignore */
    }
  }, [f, sort, view, city]);

  const set = <K extends keyof F>(k: K, v: F[K]) => setF((x) => ({ ...x, [k]: v }));
  const toggle = <K extends "areas" | "prices" | "amenities">(k: K, v: F[K][number]) =>
    setF((x) => {
      const arr = x[k] as unknown[];
      return { ...x, [k]: arr.includes(v) ? arr.filter((y) => y !== v) : [...arr, v] };
    });

  /** one place against a filter set (also used to count "what if I drop this filter") */
  const passes = (r: Restaurant, km: number, ff: F, day: number): boolean => {
    if (cityOf(r) !== city) return false;
    if (ff.type && kindOf(r) !== ff.type) return false;
    if (ff.q.trim() && !matchScore(r, ff.q)) return false;
    if (ff.group && cuisines[r.cuisine]?.group !== ff.group) return false;
    if (ff.cuisine && r.cuisine !== ff.cuisine) return false;
    if (ff.areas.length && ff.areas.some((a) => areas.find((x) => x.id === a)?.city === city) && !ff.areas.includes(r.area)) return false;
    if (ff.prices.length && !ff.prices.includes(r.price)) return false;
    if (ff.open && !isOpenNow(r, now)) return false;
    if (ff.part && !openDuring(r.hours, ff.part, day)) return false;
    if (ff.mood && !r.moods.includes(ff.mood)) return false;
    if (ff.amenities.length) {
      const have: string[] = ff.verified ? realAmenities(r) : r.amenities;
      if (!ff.amenities.every((a) => have.includes(a))) return false;
    } else if (ff.verified && !realAmenities(r).length) return false;
    if (ff.minRating && r.rating < ff.minRating) return false;
    if (ff.offer && !r.offers.length) return false;
    if (ff.delivery && !r.delivery) return false;
    if (ff.reservations && !r.amenities.includes("reservations")) return false;
    if (ff.isNew && !r.isNew) return false;
    if (ff.veg && !vegFriendly(r)) return false;
    if (ff.maxKm && km > ff.maxKm) return false;
    return true;
  };

  const intent = useMemo(() => parseIntent(f.q), [f.q]);
  /** the filter set the guest's words mean ("كافيه فيه واي فاي" → cafés + wifi, leftover text stays as text) */
  const intentF = (x: F): F => ({
    ...x,
    q: intent.rest,
    type: intent.type ?? x.type,
    open: intent.open || x.open,
    maxKm: intent.near ? x.maxKm || SS.nearKm : x.maxKm,
    prices: intent.cheap ? [...SS.cheapLevels] : x.prices,
    veg: intent.veg || x.veg,
    delivery: intent.delivery || x.delivery,
    reservations: intent.reservations || x.reservations,
    amenities: [...new Set([...x.amenities, ...intent.amenities])],
  });

  const results = useMemo(() => {
    const qs = new Map<string, number>();
    const day = now.getDay();
    const favCuisines = acc ? ([...acc.favourites, ...acc.orders.map((o) => o.rid)].map((id) => restaurants.find((r) => r.id === id)?.cuisine).filter(Boolean) as string[]) : [];
    const ctx = { home, likedMoods: acc?.profile.moods ?? [], favCuisines, favourites: acc?.favourites ?? [], affinity };
    const run = (ff: F) =>
      places
        .map((r) => ({ r, km: haversineKm(home, r) }))
        .filter(({ r, km }) => {
          if (!passes(r, km, ff, day)) return false;
          if (ff.q.trim()) qs.set(r.id, matchScore(r, ff.q));
          return true;
        });
    let list = run(f);
    // the literal words matched nothing but we understood them: show what they mean instead of a dead end
    const fallback = !list.length && intent.chips.length > 0;
    if (fallback) list = run(intentF(f));
    const cmp: Record<Sort, (a: { r: Restaurant; km: number }, b: { r: Restaurant; km: number }) => number> = {
      // with a text query, relevance first, then distance
      distance: (a, b) => (qs.size ? (qs.get(b.r.id) ?? 0) - (qs.get(a.r.id) ?? 0) || a.km - b.km : a.km - b.km),
      visits: (a, b) => b.r.visits - a.r.visits,
      foryou: (a, b) => personalScore(b.r, ctx) - personalScore(a.r, ctx),
      google: (a, b) => (b.r.google ?? 0) - (a.r.google ?? 0) || (b.r.googleCount ?? 0) - (a.r.googleCount ?? 0),
      rating: (a, b) => b.r.rating - a.r.rating || b.r.ratingCount - a.r.ratingCount,
      "price-asc": (a, b) => a.r.avg - b.r.avg,
      "price-desc": (a, b) => b.r.avg - a.r.avg,
    };
    return Object.assign(list.sort(cmp[sort]).map((x) => x.r), { viaIntent: fallback });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f, sort, now, home, acc, affinity, city, intent]);

  const applyIntent = () => setF(intentF);
  const intentLabel: Record<string, string> = {
    cafe: L("كافيهات", "Cafés"), restaurant: L("مطاعم", "Restaurants"), hotel: L("فنادق", "Hotels"), open: L("مفتوح دلوقتي", "Open now"), near: L("قريب", "Nearby"),
    cheap: L("رخيص", "Budget"), veg: L("نباتي", "Veggie"), delivery: L("بيوصّل", "Delivers"), reservations: L("بيقبل حجز", "Reservations"),
  };
  const [saved, setSaved] = useState<SavedSearch[]>(() => loadSaved());
  const currentQs = toQuery(f, sort, view, city);
  const isSaved = saved.some((x) => x.qs === currentQs);
  const saveCurrent = () => {
    const label = [f.q, f.type && intentLabel[f.type], f.open && intentLabel.open, ...f.amenities.map((a) => AMENITIES.find((x) => x.id === a)?.[lang]), f.veg && intentLabel.veg].filter(Boolean).join(" · ") || cityById[city][lang];
    const next = saveSearch(saved, label, currentQs);
    setSaved(next);
    storeSaved(next);
  };
  const quick: { id: string; label: string; on: boolean; toggle: () => void }[] = [
    { id: "open", label: L("مفتوح دلوقتي", "Open now"), on: f.open, toggle: () => set("open", !f.open) },
    { id: "near", label: L("قريب مني", "Near me"), on: f.maxKm > 0 && f.maxKm <= SS.nearKm, toggle: () => { setF((x) => ({ ...x, maxKm: x.maxKm && x.maxKm <= SS.nearKm ? 0 : SS.nearKm })); setSort("distance"); } },
    ...(["outdoor", "wifi", "kids", "shisha", "parking"] as Amenity[]).map((a) => ({ id: a, label: AMENITIES.find((x) => x.id === a)![lang], on: f.amenities.includes(a), toggle: () => toggle("amenities", a) })),
    { id: "veg", label: L("نباتي", "Veggie"), on: f.veg, toggle: () => set("veg", !f.veg) },
    { id: "res", label: L("بيقبل حجز", "Takes bookings"), on: f.reservations, toggle: () => set("reservations", !f.reservations) },
    { id: "real", label: L("مميزات مؤكدة بس", "Verified features only"), on: f.verified, toggle: () => set("verified", !f.verified) },
  ];

  const relax = useMemo(() => {
    if (results.length) return [];
    const day = now.getDay();
    const keys = activeKeys(f);
    return relaxOptions(keys, (k) => places.reduce((n, r) => n + (passes(r, haversineKm(home, r), dropFilter(f, k), day) ? 1 : 0), 0), SS.relaxSuggestions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results.length, f, now, home, city]);
  const relaxLabel = (k: FilterKey) =>
    k === "q" ? `«${f.q}»` : k === "open" ? L("مفتوح دلوقتي", "open now") : k === "maxKm" ? L("المسافة", "distance") : k === "amenities" ? L("المميزات", "features") : k === "prices" ? L("السعر", "price") : k === "veg" ? L("نباتي", "veggie") : k === "verified" ? L("المؤكد بس", "verified only") : k === "areas" ? L("المنطقة", "area") : k === "minRating" ? L("التقييم", "rating") : k === "cuisine" || k === "group" ? L("المطبخ", "cuisine") : k === "type" ? L("النوع", "type") : L("الفلتر ده", "this filter");

  const activeCount =
    +f.veg + +f.verified + (f.type ? 1 : 0) + (f.group ? 1 : 0) + (f.cuisine ? 1 : 0) + f.areas.length + f.prices.length + +f.open + (f.part ? 1 : 0) + (f.mood ? 1 : 0) + f.amenities.length + (f.minRating ? 1 : 0) + +f.offer + +f.delivery + +f.reservations + +f.isNew + (f.maxKm ? 1 : 0);

  const points: MapPoint[] = useMemo(
    () => results.map((r) => ({ id: r.id, lat: r.lat, lng: r.lng, label: r[lang], kind: kindOf(r), tone: r.offers.length ? "offer" : kindOf(r) === "hotel" || isOpenNow(r, now) ? "open" : "closed" })),
    [results, lang, now],
  );
  const selected = sel ? results.find((r) => r.id === sel) : null;

  const sorts: { id: Sort; label: string }[] = [
    { id: "distance", label: L("الأقرب", "Closest") },
    ...(known.visits ? [{ id: "visits" as Sort, label: L("الأكثر زيارة", "Most visited") }] : []),
    { id: "foryou", label: L("الأنسب ليك", "Best for you") },
    // Google sort only when the data really carries Google ratings (the OSM data doesn't — never fake it)
    ...(anyGoogle ? [{ id: "google" as Sort, label: L("تقييم جوجل", "Google rating") }] : []),
    ...(known.ratings ? [{ id: "rating" as Sort, label: L("تقييم سُفرة", "Sufra rating") }] : []),
    ...(known.price ? [{ id: "price-asc" as Sort, label: L("الأرخص", "Price: low → high") }, { id: "price-desc" as Sort, label: L("الأغلى", "Price: high → low") }] : []),
  ];

  const hotelsOnly = f.type === "hotel";
  // busiest areas first; the long tail behind "كل المناطق" (a governorate can have 50+ areas)
  const cityAreas = areas
    .filter((a) => (a.city ?? "cairo") === city && (placesPerArea[a.id] ?? 0) > 0)
    .sort((a, b) => (placesPerArea[b.id] ?? 0) - (placesPerArea[a.id] ?? 0));
  const shownAreas = allAreas || cityAreas.length <= AREA_CHIPS ? cityAreas : cityAreas.filter((a, i) => i < AREA_CHIPS || f.areas.includes(a.id));
  const filters = (
    <div>
      {hotelsOnly ? null : <Group title={L("المطبخ", "Cuisine")}>
        <Chip on={!f.group && !f.cuisine} onClick={() => setF((x) => ({ ...x, group: "", cuisine: "" }))}>
          {L("الكل", "All")}
        </Chip>
        {GROUPS.map((g) => (
          <Chip key={g.id} on={f.group === g.id} onClick={() => setF((x) => ({ ...x, group: x.group === g.id ? "" : g.id, cuisine: "" }))}>
            {g[lang]}
          </Chip>
        ))}
        <label className="w-full">
          <span className="sr-only">{L("نوع الأكل", "Cuisine type")}</span>
          <select className="sf-input mt-1 h-10 text-sm" value={f.cuisine} onChange={(e) => set("cuisine", e.target.value)}>
            <option value="">{L("كل أنواع الأكل", "Any cuisine")}</option>
            {Object.entries(cuisines)
              .filter(([, c]) => c.group !== "stay" && (!f.group || c.group === f.group))
              .map(([id, c]) => (
                <option key={id} value={id}>
                  {c[lang]}
                </option>
              ))}
          </select>
        </label>
      </Group>}
      <Group title={L("المنطقة", "Area")}>
        {shownAreas.map((a) => (
          <Chip key={a.id} on={f.areas.includes(a.id)} onClick={() => toggle("areas", a.id)}>
            {a[lang]}
          </Chip>
        ))}
        {cityAreas.length > AREA_CHIPS ? (
          <button type="button" className="text-[13px] font-semibold text-primary hover:underline" aria-expanded={allAreas} onClick={() => setAllAreas((v) => !v)}>
            {allAreas ? L("أقل", "Fewer") : L(`كل المناطق (${cityAreas.length})`, `All areas (${cityAreas.length})`)}
          </button>
        ) : null}
      </Group>
      {hotelsOnly ? null : <>{known.price ? <Group title={L("السعر", "Price")}>
        {[1, 2, 3, 4].map((p) => (
          <Chip key={p} on={f.prices.includes(p)} onClick={() => toggle("prices", p)}>
            <span className="num" dir="ltr">{"$".repeat(p)}</span>
          </Chip>
        ))}
      </Group> : null}
      <Group title={L("المواعيد", "Hours")}>
        <Chip on={f.open} onClick={() => set("open", !f.open)}>
          <span className="size-2 rounded-full bg-ok" aria-hidden />
          {L("مفتوح دلوقتي", "Open now")}
        </Chip>
        {DAY_PARTS.map((p) => (
          <Chip key={p.id} on={f.part === p.id} onClick={() => set("part", f.part === p.id ? "" : p.id)}>
            {p[lang]}
          </Chip>
        ))}
      </Group>
      <Group title={L("المزاج / الغرض", "Mood / purpose")}>
        {MOODS.map((m) => (
          <Chip key={m.id} on={f.mood === m.id} onClick={() => set("mood", f.mood === m.id ? "" : m.id)}>
            {m[lang]}
          </Chip>
        ))}
      </Group>
      <Group title={L("المميزات", "Amenities")}>
        {AMENITIES.map((a) => (
          <Chip key={a.id} on={f.amenities.includes(a.id)} onClick={() => toggle("amenities", a.id)}>
            {a[lang]}
          </Chip>
        ))}
      </Group>
      </>}
      {known.ratings ? <Group title={L("أقل تقييم", "Minimum rating")}>
        {SS.ratingSteps.map((v) => (
          <Chip key={v} on={f.minRating === v} onClick={() => set("minRating", v)}>
            {v ? <span className="num">★ {v}+</span> : L("أي تقييم", "Any")}
          </Chip>
        ))}
      </Group> : null}
      <Group title={source === "gps" ? L("المسافة من مكانك", "Distance from you") : L("المسافة من بيتك", "Distance from home")}>
        {SS.distanceSteps.map((v) => (
          <Chip key={v} on={f.maxKm === v} onClick={() => set("maxKm", v)}>
            {v ? <span className="num">{L(`أقل من ${v} كم`, `< ${v} km`)}</span> : L("أي مسافة", "Any")}
          </Chip>
        ))}
      </Group>
      {hotelsOnly ? null : <Group title={L("كمان", "More")}>
        {known.offers ? <Chip on={f.offer} onClick={() => set("offer", !f.offer)}>{L("عليه عرض", "Has an offer")}</Chip> : null}
        {known.delivery ? <Chip on={f.delivery} onClick={() => set("delivery", !f.delivery)}>{L("بيوصّل", "Delivers")}</Chip> : null}
        <Chip on={f.reservations} onClick={() => set("reservations", !f.reservations)}>{L("بيقبل حجز", "Reservations")}</Chip>
        {known.isNew ? <Chip on={f.isNew} onClick={() => set("isNew", !f.isNew)}>{L("جديد", "New")}</Chip> : null}
      </Group>}
      {hotelsOnly || !known.menus ? null : <Group title={L("الأكل", "Dietary")}>
        <Chip on={f.veg} onClick={() => set("veg", !f.veg)}>{L("فيه أكل نباتي (تقديري)", "Veggie options (estimate)")}</Chip>
      </Group>}
      <Group title={L("دقة البيانات", "Data accuracy")}>
        <Chip on={f.verified} onClick={() => set("verified", !f.verified)}>{L("مميزات مؤكدة من OpenStreetMap بس", "Only features confirmed on OpenStreetMap")}</Chip>
      </Group>
    </div>
  );

  const views: { id: ViewMode; label: string; Icon: typeof List }[] = [
    { id: "grid", label: L("شبكة", "Grid"), Icon: LayoutGrid },
    { id: "list", label: L("قائمة", "List"), Icon: List },
    { id: "map", label: L("خريطة", "Map"), Icon: MapIcon },
  ];

  return (
    <div className="wrap gutter pb-10 pt-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="sf-kicker">{L(`استكشف ${cityById[city].ar}`, `Explore ${cityById[city].en}`)}</p>
          <h1 className="text-[32px] font-bold leading-tight sm:text-[44px]">{f.type ? L(kindById[f.type].ar, kindById[f.type].en) : L("كل الأماكن", "Every place")}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <LocateButton />
          <p className="text-sm text-muted-foreground" aria-live="polite">
            <span className="num font-semibold text-foreground">{results.length}</span> {L("مكان", "places")}
          </p>
        </div>
      </div>

      {/* city + type */}
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
        <CitySwitcher city={city} />
        <div className="flex flex-wrap gap-2" role="group" aria-label={L("نوع المكان", "Type of place")}>
          {(
            [
              ["", L("الكل", "All"), null],
              ["restaurant", L("مطاعم", "Restaurants"), UtensilsCrossed],
              ["cafe", L("كافيهات", "Cafés"), Coffee],
              ["cafeteria", L("كافتيريات", "Cafeterias"), Sandwich],
              ["ahwa", L("قهاوي", "Ahwas"), CupSoda],
              ["hotel", L("فنادق", "Hotels"), BedDouble],
            ] as [PlaceKind | "", string, typeof Coffee | null][]
          ).map(([id, label, Icon]) => (
            <button key={id || "all"} type="button" aria-pressed={f.type === id} onClick={() => setF((x) => ({ ...x, type: id, ...(id === "hotel" ? { group: "", cuisine: "", mood: "", prices: [], offer: false, delivery: false, reservations: false } : {}) }))} className="sf-chip h-9 px-3 text-[13px]">
              {Icon ? <Icon className="size-4" aria-hidden /> : null}
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* toolbar */}
      <div className="sticky top-16 z-30 -mx-4 mt-4 flex flex-wrap items-center gap-2 border-b border-border/60 bg-background/85 px-4 py-3 backdrop-blur-xl md:-mx-8 md:px-8">
        <SmartSearch
          id="ex-q"
          value={f.q}
          onChange={(v) => set("q", v)}
          onSubmit={(v) => set("q", v)}
          onArea={(id) => setF((x) => ({ ...x, q: "", areas: x.areas.includes(id) ? x.areas : [...x.areas, id] }))}
          onCuisine={(id) => setF((x) => ({ ...x, q: "", cuisine: id, group: "" }))}
          placeholder={L("مطعم، فندق، أكلة، منطقة…", "Restaurant, hotel, dish, area…")}
          className="min-w-0 flex-[1_1_220px] rounded-full border bg-card"
          inputClassName="h-11"
        />
        <button type="button" onClick={() => setSheet(true)} className="sf-btn sf-btn-ghost h-11 bg-card lg:hidden" aria-haspopup="dialog">
          <SlidersHorizontal className="size-4" aria-hidden />
          {L("فلاتر", "Filters")}
          {activeCount ? <span className="num grid min-w-5 place-items-center rounded-full bg-primary px-1 text-[11px] text-primary-foreground">{activeCount}</span> : null}
        </button>
        <label className="flex items-center gap-2">
          <span className="sr-only">{L("ترتيب حسب", "Sort by")}</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="sf-input h-11 w-auto rounded-full pe-9 text-sm font-medium">
            {sorts.map((s) => (
              <option key={s.id} value={s.id}>
                {L("ترتيب: ", "Sort: ") + s.label}
              </option>
            ))}
          </select>
        </label>
        <div className="flex rounded-full border bg-card p-1" role="group" aria-label={L("طريقة العرض", "View")}>
          {views.map((v) => (
            <button key={v.id} type="button" aria-pressed={view === v.id} onClick={() => setView(v.id)} className={cn("inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium", view === v.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>
              <v.Icon className="size-4" aria-hidden />
              <span className="hidden sm:inline">{v.label}</span>
              <span className="sr-only sm:hidden">{v.label}</span>
            </button>
          ))}
        </div>
      </div>

      {intent.chips.length ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-primary/25 bg-primary/5 px-3 py-2 text-sm">
          <Sparkles className="size-4 text-primary" aria-hidden />
          <span className="font-semibold">{L("فهمت:", "Got it:")}</span>
          {intent.chips.map((c) => (
            <span key={c} className="rounded-full bg-card px-2.5 py-0.5 text-[12.5px] font-medium">
              {intentLabel[c] ?? AMENITIES.find((a) => a.id === c)?.[lang] ?? c}
            </span>
          ))}
          {intent.rest ? <span className="text-muted-foreground">+ «{intent.rest}»</span> : null}
          {results.viaIntent ? (
            <span className="basis-full text-[12.5px] text-muted-foreground sm:basis-auto">
              {L("الكلام نفسه مش لاقي حاجة، فعرضنا اللي فهمناه.", "No exact text match, so we're showing what we understood.")}
            </span>
          ) : null}
          <button type="button" onClick={applyIntent} className="sf-btn sf-btn-primary ms-auto h-8 px-3 text-[13px]">
            {L("طبّق كفلاتر", "Apply as filters")}
          </button>
        </div>
      ) : null}

      <div className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0" role="group" aria-label={L("فلاتر سريعة", "Quick filters")}>
        {quick.map((q) => (
          <button key={q.id} type="button" aria-pressed={q.on} onClick={q.toggle} className="sf-chip h-9 shrink-0 px-3 text-[13px]">
            {q.label}
          </button>
        ))}
        <button type="button" onClick={saveCurrent} disabled={isSaved} className="sf-chip h-9 shrink-0 px-3 text-[13px]" aria-label={L("احفظ البحث ده", "Save this search")}>
          {isSaved ? <BookmarkCheck className="size-4" aria-hidden /> : <Bookmark className="size-4" aria-hidden />}
          {isSaved ? L("محفوظ", "Saved") : L("احفظ البحث", "Save search")}
        </button>
      </div>

      {saved.length ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px]">
          <span className="text-muted-foreground">{L("بحوثك المحفوظة:", "Your saved searches:")}</span>
          {saved.slice(0, 6).map((sv) => (
            <span key={sv.id} className="inline-flex items-center gap-1 rounded-full border bg-card ps-3 pe-1">
              <button
                type="button"
                className="py-1 font-medium hover:text-primary"
                onClick={() => {
                  const x = fromQuery(new URLSearchParams(sv.qs));
                  setF(x.f);
                  setSort(x.sort);
                  setView(x.view);
                }}
              >
                {sv.label}
              </button>
              <button type="button" aria-label={L("امسح", "Remove")} className="grid size-6 place-items-center rounded-full hover:bg-muted" onClick={() => { const n = saved.filter((x) => x.id !== sv.id); setSaved(n); storeSaved(n); }}>
                <X className="size-3" aria-hidden />
              </button>
            </span>
          ))}
        </div>
      ) : null}

      {activeCount ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {f.type ? <ActiveChip label={L(kindById[f.type].ar, kindById[f.type].en)} onClear={() => set("type", "")} /> : null}
          {f.open ? <ActiveChip label={L("مفتوح دلوقتي", "Open now")} onClear={() => set("open", false)} /> : null}
          {f.group ? <ActiveChip label={GROUPS.find((g) => g.id === f.group)![lang]} onClear={() => set("group", "")} /> : null}
          {f.cuisine ? <ActiveChip label={cuisineName(f.cuisine, lang)} onClear={() => set("cuisine", "")} /> : null}
          {f.areas.map((a) => <ActiveChip key={a} label={areaName(a, lang)} onClear={() => toggle("areas", a)} />)}
          {f.prices.map((p) => <ActiveChip key={p} label={"$".repeat(p)} onClear={() => toggle("prices", p)} />)}
          {f.part ? <ActiveChip label={DAY_PARTS.find((p) => p.id === f.part)![lang]} onClear={() => set("part", "")} /> : null}
          {f.mood ? <ActiveChip label={MOODS.find((m) => m.id === f.mood)![lang]} onClear={() => set("mood", "")} /> : null}
          {f.amenities.map((a) => <ActiveChip key={a} label={AMENITIES.find((x) => x.id === a)![lang]} onClear={() => toggle("amenities", a)} />)}
          {f.minRating ? <ActiveChip label={`★ ${f.minRating}+`} onClear={() => set("minRating", 0)} /> : null}
          {f.maxKm ? <ActiveChip label={L(`< ${f.maxKm} كم`, `< ${f.maxKm} km`)} onClear={() => set("maxKm", 0)} /> : null}
          {f.offer ? <ActiveChip label={L("عليه عرض", "Offer")} onClear={() => set("offer", false)} /> : null}
          {f.delivery ? <ActiveChip label={L("بيوصّل", "Delivers")} onClear={() => set("delivery", false)} /> : null}
          {f.reservations ? <ActiveChip label={L("بيقبل حجز", "Reservations")} onClear={() => set("reservations", false)} /> : null}
          {f.isNew ? <ActiveChip label={L("جديد", "New")} onClear={() => set("isNew", false)} /> : null}
          {f.veg ? <ActiveChip label={L("نباتي", "Veggie")} onClear={() => set("veg", false)} /> : null}
          {f.verified ? <ActiveChip label={L("مميزات مؤكدة", "Verified features")} onClear={() => set("verified", false)} /> : null}
          <button type="button" className="text-sm font-semibold text-primary hover:underline" onClick={() => setF({ ...EMPTY, q: f.q })}>
            {L("امسح الكل", "Clear all")}
          </button>
        </div>
      ) : null}

      <div className="mt-5 grid gap-8 lg:grid-cols-[280px_1fr]">
        <aside className="hidden lg:block" aria-label={L("الفلاتر", "Filters")}>
          <div className="sticky top-[140px] max-h-[calc(100svh-160px)] overflow-y-auto rounded-2xl border bg-card px-4 no-scrollbar">{filters}</div>
        </aside>

        <section aria-label={L("النتائج", "Results")} className="min-w-0">
          {SS.showDemoPartner && !hotelsOnly && city === "cairo" ? (
            <div className="mb-5 flex flex-wrap items-center gap-3 rounded-3xl border border-primary/25 bg-[linear-gradient(120deg,color-mix(in_oklab,var(--primary)_10%,transparent),transparent)] p-4">
              <span className="grid size-11 place-items-center rounded-2xl bg-primary text-primary-foreground">
                <Sparkles className="size-5" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {L(DEMO_PARTNER.ar, DEMO_PARTNER.en)} <span className="ms-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">{L("على سُفرة · تجريبي", "On Sufra · demo")}</span>
                </p>
                <p className="text-[13px] text-muted-foreground">{L("احجز ترابيزة أو اطلب أونلاين — الأماكن اللي على سُفرة بتقبل الحجز والطلب من هنا على طول.", "Book a table or order online — places on Sufra take bookings and orders right here.")}</p>
              </div>
              <div className="flex gap-2">
                <a href={bookUrl(DEMO_PARTNER.osSlug)} className="sf-btn sf-btn-primary h-10 px-4 text-sm">{L("احجز", "Book")}</a>
                <a href={orderUrl(DEMO_PARTNER.osSlug)} className="sf-btn sf-btn-ghost h-10 bg-card px-4 text-sm">{L("اطلب", "Order")}</a>
              </div>
            </div>
          ) : null}
          {results.length && view !== "map" ? <SponsoredRow city={city} now={now} area={f.areas[0] ?? null} cuisine={f.cuisine || null} exclude={results.slice(0, 3).map((r) => r.slug)} layout={view === "list" ? "list" : "grid"} /> : null}
          {!results.length ? (
            <div className="grid place-items-center rounded-3xl border border-dashed p-12 text-center">
              <p className="font-display text-2xl font-semibold">{L("مفيش أماكن بالفلاتر دي", "No places match these filters")}</p>
              <p className="mt-1 text-muted-foreground">{L("جرّب تشيل فلتر أو اتنين.", "Try removing a filter or two.")}</p>
              {relax.length ? (
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {relax.map((x) => (
                    <button key={x.key} type="button" className="sf-chip h-9 px-3 text-[13px]" onClick={() => setF((ff) => dropFilter(ff, x.key))}>
                      {L("من غير", "Without")} {relaxLabel(x.key)} · <span className="num">{x.count}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              <button type="button" className="sf-btn sf-btn-primary mt-5" onClick={() => setF(EMPTY)}>
                {L("امسح الفلاتر", "Clear filters")}
              </button>
            </div>
          ) : view === "map" ? (
            <div className="relative">
              <SufraMap points={points} selectedId={sel} onSelect={setSel} fit={!sel} className="h-[calc(100svh-390px)] min-h-[380px] sm:h-[calc(100svh-260px)] lg:h-[min(76svh,760px)]" />
              <AnimatePresence>
                {selected ? (
                  <motion.div
                    key={selected.id}
                    initial={reduced ? { opacity: 0 } : { opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 10 }}
                    className="absolute inset-x-3 bottom-8 z-[700] mx-auto max-w-lg"
                  >
                    <div className="relative">
                      <RestaurantCard r={selected} now={now} layout="list" className="shadow-xl" />
                      <div className="absolute bottom-2.5 end-2.5 flex gap-1.5">
                        <MapDirections r={selected} />
                      </div>
                      <button type="button" onClick={() => setSel(null)} className="absolute -top-3 end-3 grid size-8 place-items-center rounded-full border bg-card shadow" aria-label={L("اقفل", "Close")}>
                        <X className="size-4" aria-hidden />
                      </button>
                    </div>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          ) : view === "list" ? (
            <div className="grid gap-3 xl:grid-cols-2">
              {results.map((r, i) => (
                <RestaurantCard key={r.id} r={r} now={now} layout="list" eager={i < 4} />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-x-5 gap-y-8 sm:grid-cols-2 xl:grid-cols-3">
              {results.map((r, i) => (
                <RestaurantCard key={r.id} r={r} now={now} eager={i < 6} />
              ))}
            </div>
          )}
        </section>
      </div>

      {/* mobile filter sheet */}
      <AnimatePresence>
        {sheet ? (
          <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label={L("الفلاتر", "Filters")}>
            <motion.div className="absolute inset-0 bg-black/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setSheet(false)} />
            <motion.div
              className="absolute inset-x-0 bottom-0 flex max-h-[88svh] flex-col rounded-t-[28px] bg-background shadow-2xl"
              initial={reduced ? { opacity: 0 } : { y: "100%" }}
              animate={reduced ? { opacity: 1 } : { y: 0 }}
              exit={reduced ? { opacity: 0 } : { y: "100%" }}
              transition={{ type: "spring", stiffness: 320, damping: 34 }}
            >
              <div className="mx-auto mt-2 h-1.5 w-12 rounded-full bg-border" aria-hidden />
              <div className="flex items-center justify-between px-4 pb-2 pt-3">
                <h2 className="text-xl font-bold">{L("الفلاتر", "Filters")}</h2>
                <button type="button" onClick={() => setSheet(false)} className="grid size-10 place-items-center rounded-full hover:bg-card" aria-label={L("اقفل", "Close")}>
                  <X className="size-5" aria-hidden />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto px-4">{filters}</div>
              <div className="flex gap-2 border-t p-4">
                <button type="button" className="sf-btn sf-btn-ghost" onClick={() => setF({ ...EMPTY, q: f.q })}>
                  {L("امسح", "Clear")}
                </button>
                <button type="button" className="sf-btn sf-btn-primary flex-1" onClick={() => setSheet(false)}>
                  {L(`وريني ${results.length} مكان`, `Show ${results.length} places`)}
                </button>
              </div>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

const Group = ({ title, children }: { title: string; children: React.ReactNode }) => (
    <fieldset className="border-b py-4 last:border-0">
      <legend className="mb-2.5 text-sm font-semibold">{title}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
const Chip = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) => (
    <button type="button" aria-pressed={on} onClick={onClick} className="sf-chip h-9 px-3 text-[13px]">
      {children}
    </button>
  );


function ActiveChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <button type="button" onClick={onClear} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary-soft px-3 text-[13px] font-medium text-primary">
      {label}
      <X className="size-3.5" aria-hidden />
      <span className="sr-only">✕</span>
    </button>
  );
}

/** "اتجاهات" from the user's real origin, with the estimated time. */
function MapDirections({ r }: { r: Restaurant }) {
  const { L, lang } = useLang();
  const { home } = useHome();
  const km = haversineKm(home, r);
  const t = travel(km);
  const walk = t.walk != null;
  return (
    <a
      href={directionsUrl(home, r, walk ? "walking" : "driving")}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3 text-[12px] font-semibold text-primary-foreground shadow"
      aria-label={L(`اتجاهات لـ ${r.ar} — ${fmtKm(km, "ar")}`, `Directions to ${r.en} — ${fmtKm(km, "en")}`)}
    >
      <Navigation className="size-3.5" aria-hidden />
      {L("اتجاهات", "Directions")}
      <span className="num inline-flex items-center gap-0.5 opacity-90">
        {walk ? <Footprints className="size-3" aria-hidden /> : <Car className="size-3" aria-hidden />}
        {walk ? t.walk : t.car}
        {lang === "ar" ? "د" : "m"}
      </span>
    </a>
  );
}
