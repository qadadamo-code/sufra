/**
 * The areas logistics works with: districts of Cairo, Giza, Alexandria and the Delta (radius rings or drawn polygons).
 * Carriers cover lanes between them. A lane end can be a zone id, a whole governorate (`gov:cairo`) or `*`.
 * Pure. Tested in logistics.test.ts.
 */
import type { LatLng, Localized, ZoneGeometry } from "@/data/types";
import type { CarrierData, Governorate, Lane, ZoneData } from "@/data/logisticsTypes";
import { geometryCenter, haversineKm, inGeometry } from "@/modules/delivery/geo";

export interface Zone extends ZoneData {
  id: string;
}

export const GOVERNORATES: Record<Governorate, Localized> = {
  cairo: { ar: "القاهرة", en: "Cairo" },
  giza: { ar: "الجيزة", en: "Giza" },
  alex: { ar: "الإسكندرية", en: "Alexandria" },
  qalyubia: { ar: "القليوبية", en: "Qalyubia" },
  gharbia: { ar: "الغربية", en: "Gharbia" },
  dakahlia: { ar: "الدقهلية", en: "Dakahlia" },
  sharqia: { ar: "الشرقية", en: "Sharqia" },
  menoufia: { ar: "المنوفية", en: "Menoufia" },
  beheira: { ar: "البحيرة", en: "Beheira" },
};
export const DELTA: Governorate[] = ["qalyubia", "gharbia", "dakahlia", "sharqia", "menoufia", "beheira"];

const ring = (lat: number, lng: number, radiusKm: number): ZoneGeometry => ({ kind: "ring", center: { lat, lng }, radiusKm });
const z = (id: string, gov: Governorate, ar: string, en: string, g: ZoneGeometry): Zone => ({ id, gov, name: { ar, en }, geometry: g });

/** The demo's areas. The platform admin can add more or draw polygons; these are the defaults. */
export const DEFAULT_ZONES: Zone[] = [
  // Cairo
  z("cai-zamalek", "cairo", "الزمالك", "Zamalek", { kind: "polygon", points: [{ lat: 30.0755, lng: 31.2165 }, { lat: 30.0735, lng: 31.2245 }, { lat: 30.0560, lng: 31.2255 }, { lat: 30.0520, lng: 31.2195 }, { lat: 30.0640, lng: 31.2140 }] }),
  z("cai-downtown", "cairo", "وسط البلد وجاردن سيتي", "Downtown & Garden City", ring(30.0444, 31.2400, 2.2)),
  z("cai-maadi", "cairo", "المعادي", "Maadi", ring(29.9602, 31.2569, 3.2)),
  z("cai-nasr", "cairo", "مدينة نصر", "Nasr City", ring(30.0566, 31.3301, 4)),
  z("cai-heliopolis", "cairo", "مصر الجديدة", "Heliopolis", ring(30.0911, 31.3225, 3.2)),
  z("cai-newcairo", "cairo", "القاهرة الجديدة والتجمع", "New Cairo", ring(30.0074, 31.4913, 7)),
  z("cai-shubra", "cairo", "شبرا", "Shubra", ring(30.1100, 31.2450, 2.8)),
  z("cai-obour", "qalyubia", "العبور (سوق الجملة)", "Obour (wholesale market)", ring(30.2283, 31.4790, 5)),
  // Giza
  z("giz-dokki", "giza", "الدقي والمهندسين", "Dokki & Mohandessin", ring(30.0470, 31.2050, 2.6)),
  z("giz-haram", "giza", "الهرم وفيصل", "Haram & Faisal", ring(29.9930, 31.1500, 4)),
  z("giz-october", "giza", "٦ أكتوبر", "6th of October", ring(29.9727, 30.9454, 8)),
  z("giz-zayed", "giza", "الشيخ زايد", "Sheikh Zayed", ring(30.0444, 30.9800, 4.5)),
  // Alexandria
  z("alx-center", "alex", "محطة الرمل والمنشية", "Raml & Mansheya", ring(31.1975, 29.8925, 3)),
  z("alx-smouha", "alex", "سموحة وسيدي جابر", "Smouha & Sidi Gaber", ring(31.2156, 29.9553, 3)),
  z("alx-miami", "alex", "ميامي والمندرة", "Miami & Mandara", ring(31.2680, 29.9990, 3.5)),
  z("alx-agami", "alex", "العجمي والبيطاش", "Agami", ring(31.0950, 29.7600, 5)),
  // Delta
  z("dlt-tanta", "gharbia", "طنطا", "Tanta", ring(30.7865, 31.0004, 6)),
  z("dlt-mansoura", "dakahlia", "المنصورة", "Mansoura", ring(31.0409, 31.3785, 6)),
  z("dlt-zagazig", "sharqia", "الزقازيق", "Zagazig", ring(30.5877, 31.5020, 6)),
  z("dlt-banha", "qalyubia", "بنها", "Banha", ring(30.4660, 31.1858, 5)),
  z("dlt-shebin", "menoufia", "شبين الكوم", "Shebin El Kom", ring(30.5594, 31.0109, 5)),
  z("dlt-damanhour", "beheira", "دمنهور", "Damanhour", ring(31.0341, 30.4682, 5)),
];

/** The zone a point is in. When it is in none, the nearest zone within `maxKm`, or null. */
export function zoneOf(p: LatLng, zones: Zone[] = DEFAULT_ZONES, maxKm = 15): Zone | null {
  const hit = zones.find((zz) => inGeometry(p, zz.geometry));
  if (hit) return hit;
  let best: Zone | null = null;
  let bestKm = maxKm;
  for (const zz of zones) {
    const c = geometryCenter(zz.geometry);
    if (!c) continue;
    const km = haversineKm(p, c);
    if (km <= bestKm) { best = zz; bestKm = km; }
  }
  return best;
}

/** How well a lane end matches a zone: 2 = the zone itself, 1 = its governorate, 0.5 = its region (the Delta), 0 = anywhere, −1 = no. */
export function endMatch(end: string, zone: Zone | null): number {
  if (end === "*") return 0;
  if (!zone) return -1;
  if (end === zone.id) return 2;
  if (end === `gov:${zone.gov}`) return 1;
  if (end === "gov:delta" && DELTA.includes(zone.gov)) return 0.5;
  return -1;
}

/** The most specific lane of a carrier from one zone to another (null = the carrier does not serve it). */
export function laneFor(lanes: Lane[], from: Zone | null, to: Zone | null): Lane | null {
  let best: Lane | null = null;
  let bestScore = -1;
  for (const l of lanes) {
    const a = endMatch(l.from, from);
    const b = endMatch(l.to, to);
    if (a < 0 || b < 0) continue;
    const s = a + b;
    if (s > bestScore) { best = l; bestScore = s; }
  }
  return best;
}

export const covers = (c: Pick<CarrierData, "lanes">, from: Zone | null, to: Zone | null) => laneFor(c.lanes, from, to) !== null;

/** Coverage as a governorate × governorate matrix (for the directory screen): the cheapest lane base, or null. */
export function coverageMatrix(c: Pick<CarrierData, "lanes">, zones: Zone[] = DEFAULT_ZONES): { govs: Governorate[]; cell: (from: Governorate, to: Governorate) => Lane | null } {
  const govs = [...new Set(zones.map((zz) => zz.gov))];
  const sample = (g: Governorate) => zones.find((zz) => zz.gov === g) ?? null;
  return { govs, cell: (from, to) => laneFor(c.lanes, sample(from), sample(to)) };
}

/** A label for a lane end. */
export function endLabel(end: string, zones: Zone[] = DEFAULT_ZONES): Localized {
  if (end === "*") return { ar: "أي مكان", en: "Anywhere" };
  if (end === "gov:delta") return { ar: "الدلتا", en: "Delta" };
  if (end.startsWith("gov:")) return GOVERNORATES[end.slice(4) as Governorate] ?? { ar: end, en: end };
  return zones.find((zz) => zz.id === end)?.name ?? { ar: end, en: end };
}

/** The zones a carrier's lanes touch (either end), for drawing its coverage; "*" lanes cover every zone. */
export function zonesServed(c: Pick<CarrierData, "lanes">, zones: Zone[] = DEFAULT_ZONES): Zone[] {
  return zones.filter((z) => c.lanes.some((l) => endMatch(l.from, z) >= 0 && l.from !== "*" || endMatch(l.to, z) >= 0 && l.to !== "*") || c.lanes.some((l) => l.from === "*" && l.to === "*"));
}
