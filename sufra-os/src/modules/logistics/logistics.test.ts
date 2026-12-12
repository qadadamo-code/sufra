import { describe, expect, it } from "vitest";
import { major } from "@/lib/money";
import type { CarrierData, ShipmentData, TermsData } from "@/data/logisticsTypes";
import { DEFAULT_ZONES, covers, endMatch, laneFor, zoneOf, zonesServed } from "./lib/zones";
import { compareQuotes, fits, loadOf, priceFor, roadKm } from "./lib/pricing";
import { defaultTerms, lateRaw, latePenalty, damageLiability, shipmentCharges } from "./lib/terms";
import { applyMove, canMove, moveProblem, nextStates } from "./lib/lifecycle";
import { consolidate, matchBackhaul, planRoute, type PlanStop } from "./lib/routing";
import { bookingEntries, buildStatement, codReconciliation, walletOf, payable, SUFRA } from "./lib/billing";
import { scorecard, suspendReason } from "./lib/scorecard";
import { countByHeadline, DEFAULT_SETTINGS, HEADLINES, SETTINGS } from "./lib/settings";
import { geofence, otpFor, etaNow } from "./lib/track";
import { vehicleClass, modeOptions } from "./lib/modes";
import { partnerStanding, canQuote, registerPartnerHooks, driverAllowed, TIER_BONUS } from "./lib/partners";
import { partnerKindOf } from "./partnersBridge";
import { LGX_CARRIERS, LGX_BUYERS, LGX_SUPPLIERS, addLogisticsDemo } from "@/data/logisticsSeed";
import type { SeedData } from "@/data/seed";
import { suspendCarrier, reinstateCarrier, createShipmentFromSource } from "./ops";
import type { LgxDoc } from "@/data/logisticsTypes";

const E = major;
const z = (id: string) => DEFAULT_ZONES.find((x) => x.id === id)!;
const carrier = (k: string) => LGX_CARRIERS.find((c) => c.key === k)!.data;
const ZAMALEK = { lat: 30.0626, lng: 31.2179 };
const OBOUR = LGX_SUPPLIERS.poultry.depot;
// Tuesday 10:00 Cairo (08:00 UTC) — no night / weekend surcharge
const DAY = new Date("2026-12-08T08:00:00Z");

describe("zones & coverage", () => {
  it("finds the zone of a point and the most specific lane", () => {
    expect(zoneOf(ZAMALEK)?.id).toBe("cai-zamalek");
    expect(zoneOf({ lat: 31.2156, lng: 29.9553 })?.gov).toBe("alex");
    expect(zoneOf({ lat: 24.09, lng: 32.9 })).toBeNull(); // Aswan: outside every zone
    expect(endMatch("cai-zamalek", z("cai-zamalek"))).toBe(2);
    expect(endMatch("gov:cairo", z("cai-zamalek"))).toBe(1);
    expect(endMatch("gov:delta", z("dlt-tanta"))).toBe(0.5);
    expect(endMatch("*", z("dlt-tanta"))).toBe(0);
    expect(endMatch("gov:giza", z("cai-zamalek"))).toBe(-1);
    const lanes = [{ from: "*", to: "*", base: 1, etaHours: 1, services: [] }, { from: "gov:cairo", to: "cai-zamalek", base: 2, etaHours: 1, services: [] }] as CarrierData["lanes"];
    expect(laneFor(lanes, z("cai-maadi"), z("cai-zamalek"))?.base).toBe(2);
    expect(laneFor(lanes, z("alx-smouha"), z("cai-zamalek"))?.base).toBe(1);
  });
  it("carriers cover only their lanes", () => {
    expect(covers(carrier("sahm"), z("cai-maadi"), z("cai-zamalek"))).toBe(true);
    expect(covers(carrier("sahm"), z("cai-maadi"), z("alx-smouha"))).toBe(false);
    expect(covers(carrier("deltaline"), z("cai-nasr"), z("dlt-tanta"))).toBe(true);
    expect(covers(carrier("hamoula"), z("alx-smouha"), z("dlt-mansoura"))).toBe(true);
  });
});

describe("quote pricing", () => {
  const load = loadOf([{ qty: 1, weightKg: 300, volumeM3: 1 }]);
  it("base + km + kg + drops, with the minimum charge", () => {
    const c = carrier("deltaline");
    const van = c.vehicles.find((v) => v.type === "van")!;
    const r = priceFor(c, van, { pickup: OBOUR, dropoff: ZAMALEK, load, at: DAY, service: "next_day", drops: 2 });
    expect(r.ok).toBe(true);
    const km = roadKm(OBOUR, ZAMALEK);
    const fuel = r.lines.find((l) => l.key === "fuel")!.amount;
    // lane 55 (qalyubia→cairo beats the Delta-wide lane) + van 100 + km·3.5 + (300−60)·1 + 1 extra drop · 30, then 5 % fuel
    const before = E(55) + E(100) + Math.round(km * E(3.5)) + E(240) + E(30);
    expect(Math.abs(r.total - fuel - before)).toBeLessThan(E(1));
    expect(Math.abs(fuel - Math.round(before * 0.05))).toBeLessThan(E(1));
  });
  it("adds chilled, night, urgent, waiting and COD surcharges", () => {
    const c = carrier("nile");
    const v = c.vehicles.find((x) => x.type === "chilled_van")!;
    const cold = loadOf([{ qty: 1, weightKg: 200, volumeM3: 1, chilled: true }]);
    const plain = priceFor(c, v, { pickup: OBOUR, dropoff: ZAMALEK, load: cold, at: DAY, service: "scheduled" });
    const keys = (r: typeof plain) => r.lines.map((l) => l.key);
    expect(keys(plain)).toContain("chilled");
    expect(keys(plain)).not.toContain("night");
    const night = priceFor(c, v, { pickup: OBOUR, dropoff: ZAMALEK, load: cold, at: new Date("2026-12-08T21:30:00Z"), service: "scheduled" }); // 23:30 Cairo
    expect(keys(night)).toContain("night");
    expect(night.total).toBeGreaterThan(plain.total);
    const urgent = priceFor(c, v, { pickup: OBOUR, dropoff: ZAMALEK, load: cold, at: DAY, service: "same_day", waitingMin: 50, codAmount: E(10_000) });
    expect(keys(urgent)).toEqual(expect.arrayContaining(["urgent", "waiting", "cod"]));
    const waiting = urgent.lines.find((l) => l.key === "waiting")!.amount;
    expect(waiting).toBe(E(3) * 30); // 20 free minutes
    expect(urgent.lines.find((l) => l.key === "cod")!.amount).toBe(E(150)); // 1.5 %
  });
  it("blocks what the carrier cannot carry", () => {
    const c = carrier("sahm");
    const bike = c.vehicles.find((v) => v.type === "motorbike")!;
    expect(priceFor(c, bike, { pickup: OBOUR, dropoff: ZAMALEK, load, at: DAY, service: "same_day" }).reason).toBe("overweight");
    expect(fits("van", loadOf([{ qty: 1, weightKg: 100, volumeM3: 0.5, chilled: true }]))).toBe("needs_chilled");
    expect(priceFor(carrier("hamoula"), carrier("hamoula").vehicles[0], { pickup: OBOUR, dropoff: ZAMALEK, load, at: DAY, service: "same_day" }).reason).toBe("service");
    expect(priceFor(carrier("hamoula"), carrier("hamoula").vehicles[0], { pickup: OBOUR, dropoff: ZAMALEK, load, at: DAY, service: "next_day", codAmount: E(100) }).reason).toBe("no_cod");
  });
  it("ranks quotes and leaves suspended carriers out", () => {
    const list = LGX_CARRIERS.filter((c) => c.data.kind !== "supplier_fleet").map((c) => ({ id: c.key, status: c.key === "express" ? "suspended" : c.status, data: c.data }));
    const qs = compareQuotes(list, { pickup: OBOUR, dropoff: ZAMALEK, load, at: DAY, service: "next_day" }, () => ({ onTimePct: 90, rating: 4 }));
    expect(qs.length).toBeGreaterThan(1);
    expect(qs.some((q) => q.carrierId === "express")).toBe(false);
    for (let i = 1; i < qs.length; i++) expect(qs[i - 1].score).toBeGreaterThanOrEqual(qs[i].score);
    const withBlocked = compareQuotes(list, { pickup: OBOUR, dropoff: ZAMALEK, load, at: DAY, service: "next_day" }, () => ({ onTimePct: 90, rating: 4 }), { includeBlocked: true });
    expect(withBlocked.find((q) => q.carrierId === "express")?.blocked).toBe("suspended");
  });
});

describe("penalty tiers & caps", () => {
  const t = defaultTerms();
  it("charges per minute within each band and once for fixed / pct tiers", () => {
    expect(lateRaw(0, E(500), t.late.tiers)).toBe(0);
    expect(lateRaw(20, E(500), t.late.tiers)).toBe(E(20)); // 20 min × 1 EGP
    expect(lateRaw(60, E(500), t.late.tiers)).toBe(E(30) + E(60)); // 30×1 + 30×2
    // past 120 min the 2 EGP/min band continues and 25 % of freight is added once: 30×1 + 120×2 + 125
    expect(lateRaw(150, E(500), t.late.tiers)).toBe(E(30) + E(240) + E(125));
  });
  it("caps at the lower of % of freight and the absolute cap", () => {
    const small = latePenalty(150, E(200), { ...t.late, capBpOfFreight: 5000 });
    expect(small.capped).toBe(true);
    expect(small.amount).toBe(E(100));
    const abs = latePenalty(600, E(20_000), { ...t.late, capAbs: E(300) });
    expect(abs.amount).toBe(E(300));
  });
  it("damage is capped per kg and per shipment", () => {
    expect(damageLiability(E(10_000), 20, t.damage)).toBe(E(3000)); // 150 EGP/kg × 20
    expect(damageLiability(E(100_000), 1000, t.damage)).toBe(E(50_000));
  });
  it("turns a late, warm chilled delivery into charges against the carrier", () => {
    const s = demoShipment("warm");
    const charges = shipmentCharges(s, t, { kind: "carrier", id: "c1" }, E(400));
    const types = charges.map((c) => c.type);
    expect(types).toContain("penalty_late");
    expect(types).toContain("temperature");
    expect(charges.every((c) => c.from.kind === "carrier")).toBe(true);
    // a waiver from the restaurant removes the late charge, force majeure removes all late charges
    const waived = shipmentCharges({ ...s, waivers: [{ event: "late_delivery", party: "restaurant", by: "x", at: s.deliveredAt!, reason: "ok" }] } as ShipmentData, t, { kind: "carrier", id: "c1" }, E(400));
    expect(waived.some((c) => c.type === "penalty_late")).toBe(false);
    const fm = shipmentCharges({ ...s, forceMajeure: { reason: "storm", by: "x", at: s.deliveredAt!, status: "approved" } } as ShipmentData, t, { kind: "carrier", id: "c1" }, E(400));
    expect(fm.some((c) => c.type === "penalty_late")).toBe(false);
  });
  it("supplier self-delivery carries no carrier penalties", () => {
    expect(shipmentCharges({ ...demoShipment("warm"), mode: "self" }, t, { kind: "carrier", id: "c1" }, E(400))).toEqual([]);
  });
});

describe("state machine", () => {
  it("allows only the defined moves", () => {
    expect(canMove("draft", "booked")).toBe(true);
    expect(canMove("draft", "delivered")).toBe(false);
    expect(canMove("in_transit", "failed")).toBe(true);
    expect(canMove("failed", "returning")).toBe(true);
    expect(canMove("closed", "in_transit")).toBe(false);
    expect(nextStates("booked", "restaurant_pickup")).toContain("at_pickup");
  });
  it("names what is missing before a move", () => {
    const s = demoShipment("assigned");
    expect(moveProblem("booked", "assigned", { ...s, driver: null })).toBe("needs_driver");
    expect(moveProblem("at_dropoff", "delivered", { ...s, pod: null })).toBe("needs_pod");
    expect(moveProblem("delivered", "picked_up", s)).toMatch(/^illegal:/);
    const moved = applyMove(s, "assigned", "at_pickup", "driver", "2026-12-08T08:00:00Z");
    expect(moved.events.at(-1)?.status).toBe("at_pickup");
  });
});

describe("route planning & consolidation", () => {
  const stop = (id: string, kind: PlanStop["kind"], p: { lat: number; lng: number }, from: string, to: string, kg = 50): PlanStop => ({ id, shipmentId: id.slice(0, 2), kind, name: id, lat: p.lat, lng: p.lng, window: { from, to }, serviceMin: 10, kg, m3: 0.2, chilled: false });
  const start = { lat: 29.9727, lng: 30.9454 }; // 6th of October
  it("respects time windows over raw distance", () => {
    const near = { lat: 30.0, lng: 31.0 };
    const far = { lat: 30.06, lng: 31.22 };
    const plan = planRoute(start, "2026-12-08T05:00:00Z", [
      stop("a-drop", "drop", near, "2026-12-08T09:00:00Z", "2026-12-08T10:00:00Z"),
      stop("b-drop", "drop", far, "2026-12-08T05:30:00Z", "2026-12-08T07:00:00Z"),
    ], "van");
    expect(plan.stops.map((s) => s.id)).toEqual(["b-drop", "a-drop"]);
    expect(plan.lateCount).toBe(0);
    expect(plan.stops[1].waitMin).toBeGreaterThan(0);
  });
  it("visits a pickup before its drop and leaves oversize shipments out", () => {
    const plan = planRoute(start, "2026-12-08T05:00:00Z", [
      stop("x1-drop", "drop", { lat: 30.06, lng: 31.22 }, "2026-12-08T05:00:00Z", "2026-12-08T12:00:00Z"),
      stop("x1-pick", "pickup", { lat: 30.23, lng: 31.47 }, "2026-12-08T05:00:00Z", "2026-12-08T12:00:00Z"),
      stop("y1-drop", "drop", { lat: 30.0, lng: 31.0 }, "2026-12-08T05:00:00Z", "2026-12-08T12:00:00Z", 5000),
    ].map((s) => ({ ...s, shipmentId: s.id.slice(0, 2) })), "van");
    const ids = plan.stops.map((s) => s.id);
    expect(ids.indexOf("x1-pick")).toBeLessThan(ids.indexOf("x1-drop"));
    expect(plan.unplanned).toContain("y1");
  });
  it("packs loads into few, small vehicles and keeps chilled goods in chilled vans", () => {
    const r = consolidate([
      { id: "a", kg: 400, m3: 2, chilled: false },
      { id: "b", kg: 300, m3: 1.5, chilled: false },
      { id: "c", kg: 200, m3: 1, chilled: true },
      { id: "d", kg: 9000, m3: 50, chilled: false },
    ]);
    // a small dry load rides in the chilled van's spare room
    expect(consolidate([{ id: "c", kg: 200, m3: 1, chilled: true }, { id: "e", kg: 100, m3: 0.5, chilled: false }]).loads).toHaveLength(1);
    expect(r.tooBig).toEqual(["d"]);
    const cold = r.loads.find((l) => l.ids.includes("c"))!;
    expect(cold.vehicle).toBe("chilled_van");
    const dry = r.loads.find((l) => l.ids.includes("a"))!;
    expect(dry.ids).toContain("b");
    expect(dry.vehicle).toBe("van");
  });
  it("matches backhaul candidates near the empty leg", () => {
    const b = { carrierId: "h", vehicle: "truck_1_5t" as const, from: { lat: 31.2, lng: 29.9, label: "" }, to: { lat: 30.23, lng: 31.48, label: "" }, freeFrom: "", freeTo: "", freeKg: 1000, freeM3: 8, chilled: false, discountBp: 2000, matchedShipmentIds: [] };
    const window = { from: "2026-12-08T10:00:00Z", to: "2026-12-08T16:00:00Z" };
    const m = matchBackhaul({ ...b, freeFrom: "2026-12-08T09:00:00Z", freeTo: "2026-12-08T18:00:00Z" }, [
      { id: "ok", pickup: { lat: 31.21, lng: 29.92 }, dropoff: { lat: 30.2, lng: 31.45 }, kg: 500, m3: 3, chilled: false, window },
      { id: "far", pickup: { lat: 30.0, lng: 31.2 }, dropoff: { lat: 30.2, lng: 31.45 }, kg: 500, m3: 3, chilled: false, window },
      { id: "cold", pickup: { lat: 31.21, lng: 29.92 }, dropoff: { lat: 30.2, lng: 31.45 }, kg: 100, m3: 1, chilled: true, window },
      { id: "late", pickup: { lat: 31.21, lng: 29.92 }, dropoff: { lat: 30.2, lng: 31.45 }, kg: 100, m3: 1, chilled: false, window: { from: "2026-12-10T10:00:00Z", to: "2026-12-10T12:00:00Z" } },
    ]);
    expect(m.map((x) => x.id)).toEqual(["ok"]);
  });
});

describe("money", () => {
  const nile = { kind: "carrier" as const, id: "nile", name: "Nile" };
  it("books freight from the payer, commission to Sufra, and builds wallets / statements", () => {
    const s = demoShipment("assigned");
    const e = bookingEntries({ ...s, payer: "split" }, nile, E(1000), 800, "s1");
    const freight = e.filter((x) => x.type === "freight");
    expect(freight).toHaveLength(2);
    expect(freight.reduce((a, x) => a + x.amount, 0)).toBe(E(1000));
    expect(e.find((x) => x.type === "commission")!.amount).toBe(E(80));
    const rows = e.map((x, i) => ({ id: `e${i}`, amount: x.amount, createdAt: "2026-12-08T08:00:00Z", data: x }));
    const w = walletOf("nile", rows);
    expect(w.balance).toBe(E(920));
    expect(payable(w, E(100), 500)).toBe(E(820)); // hold = max(open claims, 5 % of balance)
    expect(payable(w, 0, 500)).toBe(E(874));
    const st = buildStatement(nile, rows, "2026-12-01", "2026-12-31", "2026-12-31T00:00:00Z");
    expect(st.net).toBe(E(920));
    expect(walletOf(SUFRA.id, rows).balance).toBe(E(80));
  });
  it("flags COD that the carrier kept past the remit window", () => {
    const s = { ...demoShipment("assigned"), cod: { amount: E(500), collected: true }, deliveredAt: "2026-12-01T10:00:00Z" };
    const rows = codReconciliation([{ id: "s", code: "SH", carrierId: "nile", data: s }], [], 2, Date.parse("2026-12-08T10:00:00Z"));
    expect(rows[0].overdue).toBe(true);
    const ok = codReconciliation([{ id: "s", code: "SH", carrierId: "nile", data: s }], [{ data: { type: "cod_remit", shipmentId: "s" } as never }], 2, Date.parse("2026-12-08T10:00:00Z"));
    expect(ok[0].remitted).toBe(true);
  });
});

describe("scorecards, settings, tracking, partners", () => {
  it("suspends only on enough shipments below the thresholds", () => {
    const now = Date.parse("2026-12-10T00:00:00Z");
    const mk = (late: number) => ({ carrierId: "c", createdAt: "2026-12-05T00:00:00Z", status: "closed", data: { ...demoShipment("warm"), deliveredAt: new Date(Date.parse(demoShipment("warm").window.to) + late * 60_000).toISOString(), pod: { ...demoShipment("warm").pod!, tempC: 3 } } });
    const rule = { minOnTimePct: 80, maxDamageBp: 300, minRating: 3.5, minShipments: 10 };
    const few = scorecard("c", [mk(60), mk(60)], [], 4.5, { days: 30, now, graceMin: 15 });
    expect(suspendReason(few, rule)).toBeNull();
    const many = scorecard("c", [...Array(8)].map(() => mk(60)).concat([mk(-10), mk(-10), mk(-10)]), [], 4.5, { days: 30, now, graceMin: 15 });
    expect(many.onTimePct).toBeLessThan(80);
    expect(suspendReason(many, rule)).not.toBeNull();
  });
  it("has at least 10 settings per headline with valid defaults", () => {
    const counts = countByHeadline();
    expect(HEADLINES).toHaveLength(10);
    for (const h of HEADLINES) expect(counts[h.id]).toBeGreaterThanOrEqual(10);
    expect(new Set(SETTINGS.map((s) => s.key)).size).toBe(SETTINGS.length);
    expect(DEFAULT_SETTINGS["wallet.commissionBp"]).toBe(800);
  });
  it("geofences proof of delivery, makes stable OTPs and an ETA", () => {
    expect(geofence(ZAMALEK, { lat: 30.0628, lng: 31.218 }, 150).inside).toBe(true);
    expect(geofence(ZAMALEK, { lat: 30.08, lng: 31.218 }, 150).inside).toBe(false);
    expect(otpFor("SH-1")).toMatch(/^\d{4}$/);
    expect(otpFor("SH-1")).toBe(otpFor("SH-1"));
    const s = demoShipment("transit");
    expect(etaNow(s, "in_transit", "van", Date.parse(s.trail.at(-1)!.at))).not.toBeNull();
  });
  it("chooses the vehicle class and the delivery modes", () => {
    expect(vehicleClass({ kg: 10, m3: 0.05, chilledM3: 0 }, 5, E(500), DEFAULT_SETTINGS)).toBe("rider");
    expect(vehicleClass({ kg: 2000, m3: 10, chilledM3: 0 }, 30, E(5000), DEFAULT_SETTINGS)).toBe("truck");
    expect(vehicleClass({ kg: 100, m3: 1, chilledM3: 1 }, 30, E(5000), DEFAULT_SETTINGS)).toBe("chilled");
    const opts = modeOptions(DEFAULT_SETTINGS, { supplierHasFleet: false, fleetFits: false, restaurantAllowsPickup: true });
    expect(opts.find((o) => o.mode === "self")?.allowed).toBe(false);
    expect(opts.find((o) => o.mode === "carrier")?.allowed).toBe(true);
  });
  it("reads partner standing from the Partners hooks when registered", () => {
    const c = { id: "c", status: "active", data: {} as Pick<CarrierData, "suspension"> };
    expect(canQuote(partnerStanding(c))).toBe(true);
    registerPartnerHooks({ standing: () => ({ status: "active", tier: "gold", suspended: true, reason: "x" }) });
    expect(canQuote(partnerStanding(c))).toBe(false);
    registerPartnerHooks(null);
  });
  it("blocks suspended riders, ranks by Partners tier, maps carrier kinds", () => {
    expect(driverAllowed("d1")).toBe(true);
    registerPartnerHooks({ standing: () => null, driverStanding: (id) => (id === "d1" ? { status: "suspended", tier: null, suspended: true, reason: "x" } : null) });
    expect(driverAllowed("d1")).toBe(false);
    expect(driverAllowed("d2")).toBe(true);
    registerPartnerHooks(null);
    expect(TIER_BONUS.gold).toBeGreaterThan(TIER_BONUS.approved);
    expect(TIER_BONUS.approved).toBeGreaterThan(TIER_BONUS.probation);
    expect(partnerKindOf("customer_delivery")).toBe("delivery_company");
    expect(partnerKindOf("independent")).toBe("driver");
    expect(partnerKindOf("chilled")).toBe("shipping_company");
    expect(partnerKindOf("supplier_fleet")).toBeNull();
  });
  it("draws a carrier's coverage from its lanes", () => {
    const one = zonesServed({ lanes: [{ from: "gov:cairo", to: "gov:alex", base: 1, etaHours: 4 }] as never });
    expect(one.length).toBeGreaterThan(0);
    expect(one.every((z) => z.gov === "cairo" || z.gov === "alex")).toBe(true);
    expect(zonesServed({ lanes: [{ from: "*", to: "*", base: 1, etaHours: 4 }] as never }).length).toBe(DEFAULT_ZONES.length);
    expect(zonesServed({ lanes: [] as never }).length).toBe(0);
  });
});

describe("demo seed", () => {
  const data = { lgxDocs: [] } as unknown as SeedData;
  addLogisticsDemo(data, new Date("2026-12-08T09:00:00Z"));
  const rows = data.lgxDocs;
  it("has 8 partner carriers, zones, terms and shipments in every state", () => {
    const carriers = rows.filter((r) => r.kind === "carrier");
    expect(carriers.filter((c) => (c.data as unknown as CarrierData).kind !== "supplier_fleet")).toHaveLength(8);
    expect(rows.filter((r) => r.kind === "zone").length).toBeGreaterThanOrEqual(20);
    const states = new Set(rows.filter((r) => r.kind === "shipment").map((r) => r.status));
    for (const st of ["draft", "booked", "assigned", "at_pickup", "picked_up", "in_transit", "at_dropoff", "delivered", "closed", "failed", "returning", "cancelled"]) expect(states).toContain(st);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  });
  it("has a decided dispute with its penalty entry and penalties on closed shipments", () => {
    const d = rows.find((r) => r.kind === "dispute" && r.status === "settled")!;
    expect(d).toBeTruthy();
    expect(rows.some((r) => r.kind === "entry" && (r.data as { disputeId?: string }).disputeId === d.id)).toBe(true);
    expect(rows.some((r) => r.kind === "entry" && (r.data as { type: string }).type === "penalty_late")).toBe(true);
    const warm = rows.find((r) => r.kind === "shipment" && (r.data as unknown as ShipmentData).pod?.tempC === 9.4);
    expect(warm?.status).toBe("closed");
  });
  it("delivers to the right branch and uses only fictional parties", () => {
    const zam = rows.filter((r) => r.kind === "shipment" && r.buyerId === LGX_BUYERS.zamalek.id);
    expect(zam.length).toBeGreaterThan(3);
    expect(zam.every((r) => r.branchId === LGX_BUYERS.zamalek.branchId)).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/Aramex|Bosta|Mylerz|Westeros/i);
  });
});

/* a shipment built the same way as the demo, for the pure tests */
function demoShipment(k: "warm" | "assigned" | "transit"): ShipmentData {
  const data = { lgxDocs: [] } as unknown as SeedData;
  addLogisticsDemo(data, new Date("2026-12-08T09:00:00Z"));
  const code = k === "warm" ? null : k;
  const row = data.lgxDocs.find((r) => r.kind === "shipment" && (code ? r.id.length > 0 && (r.data as unknown as ShipmentData).sourceId?.endsWith(code) || r.status === (k === "assigned" ? "assigned" : "in_transit") : (r.data as unknown as ShipmentData).pod?.tempC === 9.4))!;
  return row.data as unknown as ShipmentData;
}

void (null as unknown as TermsData);

describe("suspension through Partners", () => {
  const fake = () => {
    const rows = new Map<string, LgxDoc>();
    const db = { update: async (_c: string, id: string, p: Record<string, unknown>) => { const r = { ...rows.get(id)!, ...p } as LgxDoc; rows.set(id, r); return r; }, audit: async () => undefined } as unknown as import("@/data/hooks").Db;
    return { rows, db };
  };
  const actor = { id: "u", name: "Sufra", role: "platform" } as never;
  const carrier = { id: "c9", kind: "carrier", status: "active", data: { kind: "last_mile" } } as unknown as LgxDoc;
  it("a Partners warning does not suspend the row; a suspension does; unknown falls back to the row", async () => {
    for (const [outcome, status] of [["warned", "active"], ["suspended", "suspended"], ["unknown", "suspended"]] as const) {
      const { rows, db } = fake();
      rows.set(carrier.id, carrier);
      registerPartnerHooks({ standing: () => null, suspend: async () => outcome });
      const r = await suspendCarrier(db, carrier, { ar: "x", en: "x" }, true, actor);
      expect(r).toBe(outcome === "warned" ? "warned" : "suspended");
      expect(rows.get(carrier.id)!.status).toBe(status);
    }
    registerPartnerHooks({ standing: () => null, reinstate: async () => "banned" });
    await expect(reinstateCarrier(fake().db, carrier, "ok", actor)).rejects.toThrow();
    registerPartnerHooks(null);
  });
});

describe("market order shipment in Supabase mode", () => {
  it("goes through lgx_create_market_shipment (no direct insert) and maps the row back", async () => {
    const calls: { fn: string; args: Record<string, unknown> }[] = [];
    let inserted = 0;
    const client = { rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return { data: { id: "s1", restaurant_id: "r1", kind: "shipment", supplier_id: "sup1", buyer_id: "r1", branch_id: null, status: "draft", amount: 100000, data: args.p_data, created_at: "x" }, error: null }; } };
    const db = { restaurantId: "r1", actorId: null, repo: { kind: "supabase", client }, list: async () => [], insert: async () => { inserted++; return {}; } } as unknown as import("@/data/hooks").Db;
    const input = { sourceType: "market_order" as const, sourceId: "o1", supplier: { id: "sup1", name: "Veg" }, restaurant: { id: "r1", name: "A" },
      pickup: { lat: 30, lng: 31, address: "x", name: "Veg", phone: "" }, dropoff: { lat: 30.1, lng: 31.1, address: "y", name: "A", phone: "" },
      window: { from: "2026-12-13T08:00:00Z", to: "2026-12-13T10:00:00Z" }, items: [{ name: "طماطم", qty: 1, unit: "kg" }], valueEgp: 1 };
    const row = await createShipmentFromSource(db, input);
    expect(calls).toHaveLength(1);
    expect(calls[0].fn).toBe("lgx_create_market_shipment");
    expect(calls[0].args.p_order).toBe("o1");
    expect(inserted).toBe(0);
    expect(row.restaurantId).toBe("r1");
    expect(row.supplierId).toBe("sup1");
    const refused = { ...client, rpc: async () => ({ data: null, error: { message: "lgx: not this supplier's order" } }) };
    await expect(createShipmentFromSource({ ...db, repo: { kind: "supabase", client: refused } } as unknown as import("@/data/hooks").Db, input)).rejects.toThrow("not_your_order");
  });
});
