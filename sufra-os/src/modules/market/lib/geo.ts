/** Cairo & Giza areas, distances and the supplier-zone ∩ branch-location rule. Pure. */
import type { GeoPoint, MarketSupplier, ServiceZone } from "@/data/marketTypes";
import type { Localized } from "@/data/types";

export interface Area {
  id: string;
  name: Localized;
  governorate: "cairo" | "giza" | "qalyubia";
  point: GeoPoint;
}

export const GOVERNORATES: { id: Area["governorate"]; name: Localized }[] = [
  { id: "cairo", name: { ar: "القاهرة", en: "Cairo" } },
  { id: "giza", name: { ar: "الجيزة", en: "Giza" } },
  { id: "qalyubia", name: { ar: "القليوبية", en: "Qalyubia" } },
];

export const AREAS: Area[] = [
  { id: "zamalek", name: { ar: "الزمالك", en: "Zamalek" }, governorate: "cairo", point: { lat: 30.0609, lng: 31.2197 } },
  { id: "downtown", name: { ar: "وسط البلد", en: "Downtown" }, governorate: "cairo", point: { lat: 30.0459, lng: 31.2421 } },
  { id: "garden-city", name: { ar: "جاردن سيتي", en: "Garden City" }, governorate: "cairo", point: { lat: 30.0366, lng: 31.2318 } },
  { id: "maadi", name: { ar: "المعادي", en: "Maadi" }, governorate: "cairo", point: { lat: 29.9602, lng: 31.2569 } },
  { id: "nasr-city", name: { ar: "مدينة نصر", en: "Nasr City" }, governorate: "cairo", point: { lat: 30.0561, lng: 31.3301 } },
  { id: "heliopolis", name: { ar: "مصر الجديدة", en: "Heliopolis" }, governorate: "cairo", point: { lat: 30.0911, lng: 31.3225 } },
  { id: "new-cairo", name: { ar: "التجمع الخامس", en: "New Cairo" }, governorate: "cairo", point: { lat: 30.0074, lng: 31.4913 } },
  { id: "katameya", name: { ar: "القطامية", en: "Katameya" }, governorate: "cairo", point: { lat: 29.9958, lng: 31.4097 } },
  { id: "shubra", name: { ar: "شبرا", en: "Shubra" }, governorate: "cairo", point: { lat: 30.1095, lng: 31.2448 } },
  { id: "obour", name: { ar: "العبور", en: "Obour" }, governorate: "qalyubia", point: { lat: 30.2281, lng: 31.4790 } },
  { id: "shorouk", name: { ar: "الشروق", en: "Shorouk" }, governorate: "cairo", point: { lat: 30.1300, lng: 31.6100 } },
  { id: "mohandessin", name: { ar: "المهندسين", en: "Mohandessin" }, governorate: "giza", point: { lat: 30.0553, lng: 31.2001 } },
  { id: "dokki", name: { ar: "الدقي", en: "Dokki" }, governorate: "giza", point: { lat: 30.0384, lng: 31.2120 } },
  { id: "haram", name: { ar: "الهرم", en: "Haram" }, governorate: "giza", point: { lat: 29.9905, lng: 31.1500 } },
  { id: "october", name: { ar: "6 أكتوبر", en: "6th of October" }, governorate: "giza", point: { lat: 29.9385, lng: 30.9131 } },
  { id: "zayed", name: { ar: "الشيخ زايد", en: "Sheikh Zayed" }, governorate: "giza", point: { lat: 30.0440, lng: 30.9760 } },
];
export const areaById = (id: string | null | undefined) => AREAS.find((a) => a.id === id) ?? null;

/** great-circle distance in km */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** road km ≈ straight line × 1.35 in Greater Cairo */
export const roadKm = (a: GeoPoint, b: GeoPoint) => Math.round(haversineKm(a, b) * 1.35 * 10) / 10;

/** does this zone cover a point in `area`? area list, governorate, or radius around the depot */
export function zoneCovers(zone: ServiceZone, depot: GeoPoint, point: GeoPoint, area: string | null): boolean {
  if (area && zone.areas.includes(area)) return true;
  const gov = areaById(area)?.governorate;
  if (gov && zone.governorates.includes(gov)) return true;
  return zone.radiusKm > 0 && haversineKm(depot, point) <= zone.radiusKm;
}

/** supplier zones ∩ branch location */
export const supplierCovers = (s: Pick<MarketSupplier, "zone" | "depot">, point: GeoPoint, area: string | null) => zoneCovers(s.zone, s.depot, point, area);
