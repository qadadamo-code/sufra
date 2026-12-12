/**
 * Route planning for one vehicle's day, load consolidation and backhaul matching.
 *
 *  planRoute     nearest neighbour in time: from where the vehicle is, go next to the stop that can be *served* soonest
 *                (arrival, or the window opening if earlier), among the stops whose window is still open and whose
 *                pickup (for a drop) is done and whose load fits. Stops that can no longer make their window go last,
 *                marked late. Several suppliers' pickups and their drops can share one trip.
 *  consolidate   first-fit decreasing: the heaviest shipments first into the smallest vehicle type that still fits;
 *                chilled loads only into vehicles with chilled space.
 *  matchBackhaul a vehicle going back empty from A to B takes shipments whose pickup is near A and drop near B.
 * Pure. Tested in logistics.test.ts.
 */
import type { LatLng } from "@/data/types";
import type { BackhaulData, TimeWindow, VehicleType } from "@/data/logisticsTypes";
import { VEHICLES, VEHICLE_TYPES } from "@/data/logisticsTypes";
import { haversineKm, ROAD_FACTOR } from "@/modules/delivery/geo";

export interface PlanStop {
  id: string;
  /** the shipment this stop belongs to */
  shipmentId: string;
  kind: "pickup" | "drop";
  name: string;
  lat: number;
  lng: number;
  window: TimeWindow;
  serviceMin: number;
  kg: number;
  m3: number;
  chilled: boolean;
}
export interface PlannedStop extends PlanStop {
  arriveAt: string;
  startAt: string;
  leaveAt: string;
  waitMin: number;
  late: boolean;
  lateMin: number;
}
export interface Plan {
  stops: PlannedStop[];
  km: number;
  minutes: number;
  lateCount: number;
  /** shipments left out because they do not fit the vehicle */
  unplanned: string[];
  maxKg: number;
  maxM3: number;
}

const travelMin = (a: LatLng, b: LatLng, kmh: number) => Math.ceil(((haversineKm(a, b) * ROAD_FACTOR) / Math.max(5, kmh)) * 60);
const t = (iso: string) => Date.parse(iso);
const iso = (ms: number) => new Date(ms).toISOString();

export function planRoute(start: LatLng, startAt: string, stops: PlanStop[], vehicle: VehicleType, opts: { speedKmh?: number } = {}): Plan {
  const spec = VEHICLES[vehicle];
  const kmh = opts.speedKmh ?? spec.speedKmh;
  // a shipment that cannot fit on its own never boards
  const byShip = new Map<string, PlanStop[]>();
  for (const s of stops) byShip.set(s.shipmentId, [...(byShip.get(s.shipmentId) ?? []), s]);
  const unplanned: string[] = [];
  for (const [sid, ss] of byShip) {
    const load = ss.find((x) => x.kind === "drop") ?? ss[0];
    if (load.kg > spec.kg || load.m3 > spec.m3 || (load.chilled && spec.chilledM3 <= 0)) unplanned.push(sid);
  }
  let left = stops.filter((s) => !unplanned.includes(s.shipmentId));
  // a drop whose shipment has no pickup stop in the plan is already on board
  const pickupsIn = new Set(left.filter((s) => s.kind === "pickup").map((s) => s.shipmentId));
  let kg = left.filter((s) => s.kind === "drop" && !pickupsIn.has(s.shipmentId)).reduce((a, s) => a + s.kg, 0);
  let m3 = left.filter((s) => s.kind === "drop" && !pickupsIn.has(s.shipmentId)).reduce((a, s) => a + s.m3, 0);
  const picked = new Set<string>();
  let pos = start;
  let now = t(startAt);
  let km = 0;
  let maxKg = kg, maxM3 = m3;
  const out: PlannedStop[] = [];
  while (left.length) {
    const ready = left.filter((s) => s.kind === "pickup" || !pickupsIn.has(s.shipmentId) || picked.has(s.shipmentId));
    const cands = ready.map((s) => {
      const arrive = now + travelMin(pos, s, kmh) * 60_000;
      const startMs = Math.max(arrive, t(s.window.from));
      const fitsLoad = s.kind === "drop" || (kg + s.kg <= spec.kg && m3 + s.m3 <= spec.m3);
      return { s, arrive, startMs, onTime: startMs <= t(s.window.to), fitsLoad };
    }).filter((c) => c.fitsLoad);
    if (!cands.length) {
      // nothing fits until something is dropped: should not happen; leave the rest unplanned
      unplanned.push(...new Set(left.map((s) => s.shipmentId)));
      break;
    }
    const onTime = cands.filter((c) => c.onTime);
    const pool = onTime.length ? onTime : cands;
    pool.sort((a, b) => a.startMs - b.startMs || t(a.s.window.to) - t(b.s.window.to) || a.arrive - b.arrive);
    const c = pool[0];
    const leave = c.startMs + c.s.serviceMin * 60_000;
    const lateMin = Math.max(0, Math.round((c.startMs - t(c.s.window.to)) / 60_000));
    out.push({ ...c.s, arriveAt: iso(c.arrive), startAt: iso(c.startMs), leaveAt: iso(leave), waitMin: Math.round((c.startMs - c.arrive) / 60_000), late: lateMin > 0, lateMin });
    km += haversineKm(pos, c.s) * ROAD_FACTOR;
    pos = c.s;
    now = leave;
    if (c.s.kind === "pickup") { kg += c.s.kg; m3 += c.s.m3; picked.add(c.s.shipmentId); }
    else { kg -= c.s.kg; m3 -= c.s.m3; }
    maxKg = Math.max(maxKg, kg);
    maxM3 = Math.max(maxM3, m3);
    left = left.filter((s) => s.id !== c.s.id);
  }
  return {
    stops: out,
    km: Math.round(km * 10) / 10,
    minutes: Math.round((now - t(startAt)) / 60_000),
    lateCount: out.filter((s) => s.late).length,
    unplanned: [...new Set(unplanned)],
    maxKg: Math.round(maxKg * 10) / 10,
    maxM3: Math.round(maxM3 * 1000) / 1000,
  };
}

export interface LoadItem {
  id: string;
  kg: number;
  m3: number;
  chilled: boolean;
}
export interface Truckload {
  vehicle: VehicleType;
  ids: string[];
  kg: number;
  m3: number;
  chilled: boolean;
  chilledM3: number;
}

/** Packs shipments into as few, as small vehicles as it can (from the types the fleet has). */
export function consolidate(items: LoadItem[], available: VehicleType[] = VEHICLE_TYPES): { loads: Truckload[]; tooBig: string[] } {
  const types = [...new Set(available)].sort((a, b) => VEHICLES[a].kg - VEHICLES[b].kg);
  const biggest = (chilled: boolean) => [...types].reverse().find((v) => !chilled || VEHICLES[v].chilledM3 > 0);
  const loads: Truckload[] = [];
  const tooBig: string[] = [];
  const sorted = [...items].sort((a, b) => Number(b.chilled) - Number(a.chilled) || b.kg - a.kg);
  for (const it of sorted) {
    // dry goods go with dry goods first; a chilled van is only used for them when no dry vehicle exists
    const fitsIn = (l: Truckload) => {
      const v = VEHICLES[l.vehicle];
      return l.kg + it.kg <= v.kg && l.m3 + it.m3 <= v.m3 && (!it.chilled || l.chilledM3 + it.m3 <= v.chilledM3);
    };
    const room = loads.find((l) => l.chilled === it.chilled && fitsIn(l)) ?? (it.chilled || !types.some((v) => VEHICLES[v].chilledM3 === 0) ? loads.find(fitsIn) : undefined);
    if (room) { room.ids.push(it.id); room.kg += it.kg; room.m3 += it.m3; if (it.chilled) { room.chilled = true; room.chilledM3 += it.m3; } continue; }
    const big = biggest(it.chilled);
    if (!big || VEHICLES[big].kg < it.kg || VEHICLES[big].m3 < it.m3) { tooBig.push(it.id); continue; }
    loads.push({ vehicle: big, ids: [it.id], kg: it.kg, m3: it.m3, chilled: it.chilled, chilledM3: it.chilled ? it.m3 : 0 });
  }
  // a dry load that fits whole into the spare room of a chilled load rides along (one vehicle less)
  for (const dry of loads.filter((l) => !l.chilled)) {
    const host = loads.find((l) => l.chilled && l.ids.length && l.kg + dry.kg <= VEHICLES[l.vehicle].kg && l.m3 + dry.m3 <= VEHICLES[l.vehicle].m3);
    if (!host) continue;
    host.ids.push(...dry.ids); host.kg += dry.kg; host.m3 += dry.m3;
    dry.ids = [];
  }
  for (let i = loads.length - 1; i >= 0; i--) if (!loads[i].ids.length) loads.splice(i, 1);
  // shrink each load to the smallest vehicle that still carries it
  for (const l of loads) {
    const ok = (v: VehicleType) => VEHICLES[v].kg >= l.kg && VEHICLES[v].m3 >= l.m3 && VEHICLES[v].chilledM3 >= l.chilledM3;
    // a dry load takes a plain vehicle when one fits (chilled vans are scarcer and dearer)
    const small = (l.chilled ? undefined : types.find((v) => VEHICLES[v].chilledM3 === 0 && ok(v))) ?? types.find(ok);
    if (small) l.vehicle = small;
    l.kg = Math.round(l.kg * 10) / 10;
    l.m3 = Math.round(l.m3 * 1000) / 1000;
  }
  return { loads, tooBig };
}

export interface BackhaulCandidate {
  id: string;
  pickup: LatLng;
  dropoff: LatLng;
  kg: number;
  m3: number;
  chilled: boolean;
  window: TimeWindow;
}
/** Shipments a returning vehicle can take: pickup within `radiusKm` of where it is empty, drop within `radiusKm` of where it goes. */
export function matchBackhaul(b: BackhaulData, cands: BackhaulCandidate[], radiusKm = 12): { id: string; detourKm: number }[] {
  let kg = 0, m3 = 0;
  const out: { id: string; detourKm: number }[] = [];
  const scored = cands
    .map((c) => ({ c, a: haversineKm(b.from, c.pickup), z: haversineKm(b.to, c.dropoff) }))
    .filter(({ c, a, z }) => a <= radiusKm && z <= radiusKm && (!c.chilled || b.chilled) && t(c.window.to) >= t(b.freeFrom) && t(c.window.from) <= t(b.freeTo) + 6 * 3_600_000)
    .sort((x, y) => x.a + x.z - (y.a + y.z));
  for (const { c, a, z } of scored) {
    if (kg + c.kg > b.freeKg || m3 + c.m3 > b.freeM3) continue;
    kg += c.kg; m3 += c.m3;
    out.push({ id: c.id, detourKm: Math.round((a + z) * ROAD_FACTOR * 10) / 10 });
  }
  return out;
}
