/**
 * The city the visitor is browsing (القاهرة / الجيزة / الإسكندرية). Remembered in this browser only (a per-viewer
 * convenience); without a choice it is the city of the visitor's live GPS fix, else Cairo.
 * Picking a city as a guest also moves the "distances from" area into that city, so distances stay meaningful;
 * a real GPS fix is never overridden.
 */
import { useSyncExternalStore } from "react";
import { areaById, cities, cityById, type CityId } from "./data";
import { haversineKm, type LatLng } from "./geo";
import { load, save } from "./storage";
import { getState, setGuestArea } from "./store";
import { getLocation } from "./location";

const KEY = "sufra.city.v1";
let chosen: CityId | null = (() => {
  const v = load<string | null>(KEY, null);
  return v && v in cityById ? (v as CityId) : null;
})();
const ls = new Set<() => void>();

/** Nearest covered city to a point (Giza's centre is close to Cairo's: areas decide when we know them). */
export function cityNear(p: LatLng): CityId {
  let best: CityId = "cairo";
  let bd = Infinity;
  for (const c of cities) {
    const d = haversineKm(p, c);
    if (d < bd) {
      bd = d;
      best = c.id;
    }
  }
  return best;
}

export function setCity(id: CityId) {
  chosen = id;
  save(KEY, id);
  // guests measure from an area: move it into the chosen city (keeps "distances from" honest)
  const loc = getLocation();
  const s = getState();
  if (!(loc.active && loc.fix) && !s.current && areaById[s.guestArea]?.city !== id) setGuestArea(cityById[id].home);
  ls.forEach((l) => l());
}

/** The chosen city; without a choice: the city of a live GPS fix, else Cairo. */
export function useCity(fallbackAreaId: string, fromGps = getLocation().active): CityId {
  const c = useSyncExternalStore(
    (l) => {
      ls.add(l);
      return () => ls.delete(l);
    },
    () => chosen,
    () => chosen,
  );
  return c ?? (fromGps ? (areaById[fallbackAreaId]?.city ?? "cairo") : "cairo");
}
