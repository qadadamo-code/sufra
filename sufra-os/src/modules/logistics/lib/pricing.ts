/**
 * Prices a shipment for one carrier and one vehicle, then compares every eligible carrier.
 *
 *   freight = lane base + vehicle base + km × perKm + chargeable kg above the included kg × perKg + extra drops × perDrop
 *   surcharges (chilled, night, urgent, weekend, fuel) are a % of the freight or a fixed amount; waiting is per minute
 *   after the free minutes; the minimum charge tops the freight up; COD and insurance are added last.
 *
 * Chargeable kg = max(actual kg, volumetric kg), where volumetric kg = m³ × 1 000 000 / divisor.
 * Pure. Tested in logistics.test.ts.
 */
import type { LatLng, Localized } from "@/data/types";
import type { CarrierData, PriceLine, Quote, ServiceLevel, Surcharge, VehicleOffer, VehicleType } from "@/data/logisticsTypes";
import { VEHICLES } from "@/data/logisticsTypes";
import { pctOf, type Units } from "@/lib/money";
import { haversineKm, ROAD_FACTOR } from "@/modules/delivery/geo";
import { laneFor, zoneOf, type Zone } from "./zones";

export interface Load {
  kg: number;
  m3: number;
  /** cubic metres that must stay cold */
  chilledM3: number;
}
export interface QuoteInput {
  pickup: LatLng;
  dropoff: LatLng;
  load: Load;
  /** when the pickup starts (local time decides night / weekend) */
  at: Date;
  service: ServiceLevel;
  drops?: number;
  codAmount?: Units;
  insureValue?: Units;
  waitingMin?: number;
  zones?: Zone[];
}
export interface PriceResult {
  ok: boolean;
  reason?: string;
  lines: PriceLine[];
  total: Units;
  km: number;
  etaHours: number;
}

export const roadKm = (a: LatLng, b: LatLng) => Math.round(haversineKm(a, b) * ROAD_FACTOR * 10) / 10;

/** The load of a list of items (kg, m³, chilled m³). Items without a weight count as 1 kg each, without a volume as 0.01 m³. */
export function loadOf(items: { qty: number; weightKg?: number; volumeM3?: number; chilled?: boolean; frozen?: boolean }[]): Load {
  let kg = 0, m3 = 0, chilledM3 = 0;
  for (const it of items) {
    const w = it.weightKg ?? it.qty;
    const v = it.volumeM3 ?? Math.max(0.01, w * 0.004);
    kg += w;
    m3 += v;
    if (it.chilled || it.frozen) chilledM3 += v;
  }
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return { kg: r(kg), m3: r(m3), chilledM3: r(chilledM3) };
}

/** Cairo local hour and weekday (Friday = 5) of an instant. */
export function cairoClock(d: Date): { hour: number; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", hour12: false, weekday: "short" }).formatToParts(d);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "Mon";
  return { hour, weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd) };
}
const inHours = (h: number, from = 22, to = 6) => (from <= to ? h >= from && h < to : h >= from || h < to);

const SUR_LABEL: Record<Surcharge["key"], Localized> = {
  night: { ar: "رسوم ليلي", en: "Night surcharge" },
  chilled: { ar: "رسوم تبريد", en: "Chilled surcharge" },
  urgent: { ar: "رسوم مستعجل", en: "Urgent surcharge" },
  waiting: { ar: "وقت انتظار", en: "Waiting time" },
  weekend: { ar: "رسوم الجمعة", en: "Friday surcharge" },
  fuel: { ar: "فرق وقود", en: "Fuel adjustment" },
};

/** Does this vehicle carry this load? */
export function fits(v: VehicleType, load: Load): string | null {
  const s = VEHICLES[v];
  if (load.kg > s.kg) return "overweight";
  if (load.m3 > s.m3) return "oversize";
  if (load.chilledM3 > 0 && load.chilledM3 > s.chilledM3) return "needs_chilled";
  return null;
}

/** The price of one carrier + vehicle for a shipment. */
export function priceFor(c: CarrierData, offer: VehicleOffer, input: QuoteInput): PriceResult {
  const zones = input.zones;
  const from = zoneOf(input.pickup, zones);
  const to = zoneOf(input.dropoff, zones);
  const lane = laneFor(c.lanes, from, to);
  const km = roadKm(input.pickup, input.dropoff);
  const fail = (reason: string): PriceResult => ({ ok: false, reason, lines: [], total: 0, km, etaHours: 0 });
  if (!lane) return fail("no_lane");
  if (!lane.services.includes(input.service)) return fail("service");
  const fit = fits(offer.type, input.load);
  if (fit) return fail(fit);
  if ((input.codAmount ?? 0) > 0 && !c.cod.supported) return fail("no_cod");
  if (c.customerDelivery && km > c.customerDelivery.maxKm) return fail("too_far");

  const lines: PriceLine[] = [];
  const add = (key: PriceLine["key"], label: Localized, amount: Units) => { if (amount) lines.push({ key, label, amount: Math.round(amount) }); };
  add("lane", { ar: "سعر الخط", en: "Lane rate" }, lane.base);
  add("vehicle", { ar: `${VEHICLES[offer.type].label.ar}`, en: VEHICLES[offer.type].label.en }, offer.base);
  add("km", { ar: `${km} كم`, en: `${km} km` }, offer.perKm * km);
  const volKg = (input.load.m3 * 1_000_000) / Math.max(1, c.pricing.volumetricDivisor);
  const chargeKg = Math.max(input.load.kg, volKg);
  const extraKg = Math.max(0, Math.ceil(chargeKg - offer.includedKg));
  add("kg", { ar: `${extraKg} كجم زيادة`, en: `${extraKg} extra kg` }, offer.perKg * extraKg);
  const drops = Math.max(1, input.drops ?? 1);
  add("drops", { ar: `${drops - 1} نقطة تسليم إضافية`, en: `${drops - 1} extra drops` }, c.pricing.perDrop * (drops - 1));
  let freight = lines.reduce((s, l) => s + l.amount, 0);
  if (freight < offer.minCharge) {
    add("min", { ar: "تكملة الحد الأدنى", en: "Minimum charge top-up" }, offer.minCharge - freight);
    freight = offer.minCharge;
  }

  const { hour, weekday } = cairoClock(input.at);
  for (const s of c.pricing.surcharges) {
    const applies =
      s.key === "fuel" ||
      (s.key === "chilled" && input.load.chilledM3 > 0) ||
      (s.key === "night" && inHours(hour, s.fromHour, s.toHour)) ||
      (s.key === "urgent" && (input.service === "express_2h" || input.service === "same_day")) ||
      (s.key === "weekend" && weekday === 5) ||
      (s.key === "waiting" && (input.waitingMin ?? 0) > (s.freeMin ?? 0));
    if (!applies) continue;
    const amount = s.kind === "pct" ? pctOf(freight, s.value) : s.kind === "fixed" ? s.value : s.value * Math.max(0, (input.waitingMin ?? 0) - (s.freeMin ?? 0));
    add(s.key, SUR_LABEL[s.key], amount);
  }
  if ((input.codAmount ?? 0) > 0) add("cod", { ar: "رسوم تحصيل عند الاستلام", en: "COD fee" }, Math.max(c.cod.min, pctOf(input.codAmount!, c.cod.feeBp)));
  if ((input.insureValue ?? 0) > 0 && c.insurance.offered) add("insurance", { ar: "تأمين الشحنة", en: "Insurance" }, pctOf(Math.min(input.insureValue!, c.insurance.maxValue), c.insurance.feeBp));

  const total = lines.reduce((s, l) => s + l.amount, 0);
  const driveH = km / VEHICLES[offer.type].speedKmh + 0.25;
  const etaHours = input.service === "express_2h" || input.service === "same_day" ? Math.max(0.5, Math.round(driveH * 10) / 10) : lane.etaHours;
  return { ok: true, lines, total, km, etaHours };
}

export interface CarrierStats {
  onTimePct: number;
  rating: number;
}

/**
 * Quotes from every carrier that can take the shipment, cheapest vehicle per carrier, ranked by score:
 * 40 % price, 25 % speed, 20 % on-time record, 15 % rating. Suspended / rejected carriers never quote.
 */
export function compareQuotes(
  carriers: { id: string; status: string; data: CarrierData }[],
  input: QuoteInput,
  stats: (carrierId: string) => CarrierStats,
  opts: { includeBlocked?: boolean; kinds?: CarrierData["kind"][] } = {},
): Quote[] {
  const out: Quote[] = [];
  for (const c of carriers) {
    if (opts.kinds && !opts.kinds.includes(c.data.kind)) continue;
    const st = stats(c.id);
    const base = { carrierId: c.id, carrierName: c.data.name, service: input.service, onTimePct: st.onTimePct, rating: st.rating, score: 0 };
    if (c.status !== "active" && c.status !== "probation") {
      if (opts.includeBlocked) out.push({ ...base, vehicle: c.data.vehicles[0]?.type ?? "van", lines: [], total: 0, etaAt: input.at.toISOString(), etaHours: 0, km: 0, blocked: c.status });
      continue;
    }
    let best: { offer: VehicleOffer; r: PriceResult } | null = null;
    let lastReason = "no_vehicle";
    for (const offer of c.data.vehicles) {
      if (offer.count <= 0) continue;
      const r = priceFor(c.data, offer, input);
      if (!r.ok) { lastReason = r.reason ?? lastReason; continue; }
      if (!best || r.total < best.r.total) best = { offer, r };
    }
    if (!best) {
      if (opts.includeBlocked) out.push({ ...base, vehicle: c.data.vehicles[0]?.type ?? "van", lines: [], total: 0, etaAt: input.at.toISOString(), etaHours: 0, km: roadKm(input.pickup, input.dropoff), blocked: lastReason });
      continue;
    }
    out.push({
      ...base, vehicle: best.offer.type, lines: best.r.lines, total: best.r.total, km: best.r.km, etaHours: best.r.etaHours,
      etaAt: new Date(input.at.getTime() + best.r.etaHours * 3_600_000).toISOString(), blocked: null,
    });
  }
  const ok = out.filter((q) => !q.blocked);
  const minPrice = Math.min(...ok.map((q) => q.total));
  const minEta = Math.min(...ok.map((q) => q.etaHours));
  for (const q of ok) {
    const price = q.total > 0 ? minPrice / q.total : 1;
    const speed = q.etaHours > 0 ? minEta / q.etaHours : 1;
    q.score = Math.round(40 * price + 25 * speed + 20 * (q.onTimePct / 100) + 15 * (q.rating / 5));
  }
  return out.sort((a, b) => (a.blocked ? 1 : 0) - (b.blocked ? 1 : 0) || b.score - a.score || a.total - b.total);
}

export const BLOCK_REASON: Record<string, Localized> = {
  no_lane: { ar: "مش بيغطي المنطقة دي", en: "Does not cover this lane" },
  service: { ar: "مستوى الخدمة مش متاح", en: "Service level not offered" },
  overweight: { ar: "الوزن أكبر من عرباته", en: "Too heavy for its vehicles" },
  oversize: { ar: "الحجم أكبر من عرباته", en: "Too bulky for its vehicles" },
  needs_chilled: { ar: "مفيش عربية مبردة", en: "No chilled vehicle" },
  no_cod: { ar: "مش بيحصّل عند الاستلام", en: "No cash on delivery" },
  too_far: { ar: "المسافة أبعد من حدّه", en: "Beyond its range" },
  no_vehicle: { ar: "مفيش عربية متاحة", en: "No vehicle available" },
  suspended: { ar: "موقوف", en: "Suspended" },
  rejected: { ar: "مرفوض", en: "Rejected" },
  applied: { ar: "طلب انضمام", en: "Applied" },
  under_review: { ar: "تحت المراجعة", en: "Under review" },
};
