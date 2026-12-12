/**
 * Demo rows for Sufra logistics (local demo only: lgx_docs is not written to supabase/seed.sql).
 *
 * 8 partner carriers (national express, two city last-mile companies, a cold-chain company, a trucking company, a
 * same-day courier, a customer-delivery company and an independent rider) plus two suppliers' own fleets, the zones,
 * Sufra's terms and one carrier's own terms with acceptances, shipments in every state (carrier, self delivery,
 * restaurant pickup, a customer order on the partner fleet), the money entries, a closed chilled shipment that arrived
 * late and warm with its penalties and a decided dispute, a statement, a planned route and a backhaul offer.
 *
 * Every company and person here is fictional. Prices follow the pricing models in docs/logistics-research.md and are
 * assumptions, not any real carrier's rates.
 */
import { seedId } from "@/lib/id";
import { major, type Units } from "@/lib/money";
import type {
  AcceptanceData, BackhaulData, CarrierData, DisputeData, EntryData, LgxDoc, LgxKind, PartyRef, RouteData, ShipItem, ShipmentData, ShipmentStatus, StatementData, Stop, TermsData,
} from "./logisticsTypes";
import type { SeedData } from "./seed";
import { DEMO_BRANCH_ID, DEMO_RESTAURANT_ID, staffId } from "./seedIds";
import { bookingEntries, buildStatement, codEntry, SUFRA } from "@/modules/logistics/lib/billing";
import { defaultTerms, shipmentCharges } from "@/modules/logistics/lib/terms";
import { compareQuotes, loadOf } from "@/modules/logistics/lib/pricing";
import { otpFor } from "@/modules/logistics/lib/track";
import { DEFAULT_ZONES } from "@/modules/logistics/lib/zones";
import { DEFAULT_SETTINGS } from "@/modules/logistics/lib/settings";
import { sha256 } from "@/lib/sha256";

const id = (k: string) => seedId(`sufra-zamalek:lgx:${k}`);
const R = DEMO_RESTAURANT_ID;

/* ───────── parties ───────── */

export const LGX_SUPPLIERS = {
  poultry: { id: id("sup:poultry"), name: "دواجن الوادي الأخضر", phone: "01005550401", depot: { lat: 30.2283, lng: 31.4790, address: "سوق العبور، المنطقة الصناعية، بلوك ١٢" } },
  dairy: { id: id("sup:dairy"), name: "ألبان المراعي الخضراء", phone: "01005550402", depot: { lat: 29.9727, lng: 30.9454, address: "٦ أكتوبر، المنطقة الصناعية الثالثة" } },
  produce: { id: id("sup:produce"), name: "خضار وفاكهة الحاج سيد", phone: "01005550403", depot: { lat: 30.2350, lng: 31.4700, address: "سوق العبور، عنبر الخضار ٧" } },
  dry: { id: id("sup:dry"), name: "البقالة الجملة – شبرا", phone: "01005550404", depot: { lat: 30.1100, lng: 31.2450, address: "شارع شبرا، أمام محطة الخلفاوي" } },
  seafood: { id: id("sup:seafood"), name: "أسماك الأنفوشي", phone: "01005550405", depot: { lat: 31.1975, lng: 29.8925, address: "الأنفوشي، الإسكندرية" } },
} as const;
type SupKey = keyof typeof LGX_SUPPLIERS;

/** restaurants that receive goods: the demo restaurant's branch, and two other Sufra restaurants (platform view) */
export const LGX_BUYERS = {
  zamalek: { id: R, branchId: DEMO_BRANCH_ID, name: "مطعم سُفرة – الزمالك", phone: "01005550101", lat: 30.0626, lng: 31.2179, address: "شارع البرازيل، الزمالك" },
  maadi: { id: id("buyer:nakhla"), branchId: id("buyer:nakhla:maadi"), name: "كافيه النخلة – المعادي", phone: "01005550501", lat: 29.9602, lng: 31.2569, address: "شارع ٩، المعادي" },
  newcairo: { id: id("buyer:nakhla"), branchId: id("buyer:nakhla:tagamoa"), name: "كافيه النخلة – التجمع", phone: "01005550502", lat: 30.0074, lng: 31.4913, address: "التسعين الشمالي، التجمع الخامس" },
  smouha: { id: id("buyer:bahary"), branchId: id("buyer:bahary:smouha"), name: "مطعم بحري – سموحة", phone: "01005550503", lat: 31.2156, lng: 29.9553, address: "شارع فوزي معاذ، سموحة" },
} as const;
type BuyerKey = keyof typeof LGX_BUYERS;

const E = (egp: number): Units => major(egp);
const lane = (from: string, to: string, base: number, etaHours: number, services: CarrierData["lanes"][number]["services"]) => ({ from, to, base: E(base), etaHours, services });
const veh = (type: CarrierData["vehicles"][number]["type"], count: number, base: number, perKm: number, perKg: number, includedKg: number, minCharge: number) => ({ type, count, base: E(base), perKm: E(perKm), perKg: E(perKg), includedKg, minCharge: E(minCharge) });
const docsOk = (keys: CarrierData["docs"][number]["key"][]): CarrierData["docs"] => keys.map((key) => ({ key, status: "verified" as const, expiresOn: "2027-12-31" }));
const COMPANY_DOCS = docsOk(["commercial_register", "tax_card", "insurance_policy"]);

function carrier(k: string, status: string, d: Omit<CarrierData, "termsId" | "memberIds" | "drivers" | "docs" | "commissionBp"> & Partial<Pick<CarrierData, "termsId" | "memberIds" | "drivers" | "docs" | "commissionBp">>): { key: string; status: string; data: CarrierData } {
  return { key: k, status, data: { termsId: null, memberIds: [], drivers: [], docs: COMPANY_DOCS, commissionBp: null, ...d } };
}
const night = { key: "night" as const, kind: "pct" as const, value: 2000, fromHour: 22, toHour: 6 };
const chilledS = (bp: number) => ({ key: "chilled" as const, kind: "pct" as const, value: bp });
const urgent = (bp: number) => ({ key: "urgent" as const, kind: "pct" as const, value: bp });
const waiting = (egpMin: number, freeMin: number) => ({ key: "waiting" as const, kind: "per_min" as const, value: E(egpMin), freeMin });
const friday = { key: "weekend" as const, kind: "pct" as const, value: 1000 };
const fuel = (bp: number) => ({ key: "fuel" as const, kind: "pct" as const, value: bp });

export const LGX_CARRIERS = [
  carrier("express", "active", {
    kind: "national", name: { ar: "إكسبريس مصر الوطنية", en: "Egypt National Express" }, legalName: "شركة إكسبريس مصر للشحن ش.م.م", phone: "01005550601", email: "ops@express-eg.example", color: "#b4531f",
    lanes: [lane("gov:cairo", "gov:cairo", 55, 24, ["next_day", "same_day", "scheduled"]), lane("gov:cairo", "gov:giza", 60, 24, ["next_day", "same_day", "scheduled"]), lane("gov:giza", "gov:cairo", 60, 24, ["next_day", "scheduled"]), lane("gov:cairo", "gov:alex", 85, 36, ["next_day", "scheduled"]), lane("gov:alex", "gov:cairo", 85, 36, ["next_day", "scheduled"]), lane("*", "gov:delta", 80, 36, ["next_day", "scheduled"]), lane("gov:qalyubia", "*", 70, 30, ["next_day", "scheduled"])],
    vehicles: [veh("motorbike", 120, 0, 1.5, 4, 5, 55), veh("van", 40, 120, 4, 1.2, 50, 180)],
    pricing: { perDrop: E(25), volumetricDivisor: 5000, surcharges: [urgent(3000), friday, fuel(300)] },
    cod: { supported: true, feeBp: 100, min: E(10), remitDays: 2 }, insurance: { offered: true, feeBp: 75, maxValue: E(100_000) }, rating: 4.3, ratingCount: 1840,
  }),
  carrier("sahm", "active", {
    kind: "last_mile", name: { ar: "سهم للتوصيل السريع", en: "Sahm Fast Delivery" }, legalName: "سهم للخدمات اللوجستية", phone: "01005550602", email: "hello@sahm.example", color: "#2f6f9f",
    lanes: [lane("gov:cairo", "gov:cairo", 45, 6, ["express_2h", "same_day", "next_day", "scheduled"]), lane("gov:cairo", "gov:giza", 50, 6, ["same_day", "next_day", "scheduled"]), lane("gov:giza", "gov:giza", 45, 6, ["express_2h", "same_day", "next_day", "scheduled"]), lane("gov:qalyubia", "gov:cairo", 65, 8, ["same_day", "next_day", "scheduled"]), lane("gov:alex", "gov:alex", 40, 6, ["same_day", "next_day", "scheduled"])],
    vehicles: [veh("motorbike", 300, 0, 2, 5, 5, 45), veh("car", 40, 40, 3, 2, 30, 90)],
    pricing: { perDrop: E(20), volumetricDivisor: 5000, surcharges: [night, urgent(4000), waiting(2, 15)] },
    cod: { supported: true, feeBp: 100, min: E(10), remitDays: 1 }, insurance: { offered: false, feeBp: 0, maxValue: 0 }, rating: 4.1, ratingCount: 920,
  }),
  carrier("deltaline", "active", {
    kind: "last_mile", name: { ar: "دلتا لاين للشحن", en: "Delta Line Shipping" }, legalName: "دلتا لاين للنقل والتوزيع", phone: "01005550603", email: "b2b@deltaline.example", color: "#4b6b3a",
    lanes: [lane("gov:cairo", "gov:delta", 70, 24, ["next_day", "scheduled"]), lane("gov:delta", "gov:delta", 50, 12, ["same_day", "next_day", "scheduled"]), lane("gov:delta", "gov:cairo", 70, 24, ["next_day", "scheduled"]), lane("gov:cairo", "gov:cairo", 55, 24, ["next_day", "scheduled"]), lane("gov:qalyubia", "gov:cairo", 55, 12, ["next_day", "same_day", "scheduled"])],
    vehicles: [veh("van", 25, 100, 3.5, 1, 60, 160), veh("truck_1_5t", 8, 250, 6, 0.6, 400, 450)],
    pricing: { perDrop: E(30), volumetricDivisor: 6000, surcharges: [fuel(500), waiting(2.5, 20)] },
    cod: { supported: true, feeBp: 120, min: E(15), remitDays: 3 }, insurance: { offered: true, feeBp: 60, maxValue: E(150_000) }, rating: 3.9, ratingCount: 410,
  }),
  carrier("nile", "active", {
    kind: "chilled", name: { ar: "النيل للنقل المبرد", en: "Nile Cold Transport" }, legalName: "النيل لسلاسل التبريد ش.م.م", phone: "01005550301", email: "dispatch@nilecold.example", color: "#1f5f8b",
    lanes: [lane("gov:qalyubia", "gov:cairo", 140, 4, ["same_day", "scheduled", "next_day"]), lane("gov:qalyubia", "gov:giza", 160, 5, ["same_day", "scheduled", "next_day"]), lane("gov:giza", "gov:cairo", 130, 4, ["same_day", "scheduled", "next_day"]), lane("gov:cairo", "gov:cairo", 120, 4, ["express_2h", "same_day", "scheduled", "next_day"]), lane("gov:alex", "gov:alex", 110, 4, ["same_day", "scheduled"]), lane("gov:alex", "gov:cairo", 260, 8, ["scheduled", "next_day"]), lane("gov:cairo", "gov:alex", 260, 8, ["scheduled", "next_day"]), lane("gov:qalyubia", "gov:delta", 180, 6, ["scheduled", "next_day"])],
    vehicles: [veh("chilled_van", 14, 220, 6, 0.8, 100, 350), veh("motorbike", 10, 30, 2.5, 6, 5, 90)],
    pricing: { perDrop: E(40), volumetricDivisor: 5000, surcharges: [chilledS(1500), night, urgent(3500), waiting(3, 20), fuel(400)] },
    cod: { supported: true, feeBp: 150, min: E(20), remitDays: 2 }, insurance: { offered: true, feeBp: 100, maxValue: E(250_000) }, rating: 4.6, ratingCount: 380,
    memberIds: [staffId("carrier"), staffId("carrierDriver")],
    drivers: [
      { id: id("drv:nile:1"), name: "حسن عبد الله", phone: "01005550302", vehicle: "chilled_van", plate: "ن ل ط ٤٥٢٣", memberId: staffId("carrierDriver") },
      { id: id("drv:nile:2"), name: "رضا فتحي", phone: "01005550303", vehicle: "chilled_van", plate: "ن ل ط ٧٧١٠" },
      { id: id("drv:nile:3"), name: "كريم السيد", phone: "01005550304", vehicle: "motorbike", plate: "٣٤٥ م ب" },
    ],
  }),
  carrier("hamoula", "active", {
    kind: "trucking", name: { ar: "حمولة للنقل الثقيل", en: "Hamoula Trucking" }, legalName: "حمولة لتشغيل أساطيل النقل", phone: "01005550605", email: "loads@hamoula.example", color: "#7a5a12",
    lanes: [lane("*", "*", 200, 12, ["scheduled", "next_day"])],
    vehicles: [veh("truck_1_5t", 60, 450, 7, 0.4, 800, 650), veh("truck_7t", 25, 1400, 14, 0.15, 4000, 1800)],
    pricing: { perDrop: E(80), volumetricDivisor: 4000, surcharges: [night, fuel(600), waiting(4, 45)] },
    cod: { supported: false, feeBp: 0, min: 0, remitDays: 0 }, insurance: { offered: true, feeBp: 50, maxValue: E(500_000) }, rating: 4.2, ratingCount: 260,
  }),
  carrier("cairospeed", "probation", {
    kind: "national", name: { ar: "كايرو سبيد", en: "Cairo Speed" }, legalName: "كايرو سبيد للتوصيل", phone: "01005550606", email: "ops@cairospeed.example", color: "#9a3b6b",
    lanes: [lane("gov:cairo", "gov:cairo", 40, 5, ["express_2h", "same_day", "scheduled"]), lane("gov:cairo", "gov:giza", 45, 6, ["same_day", "scheduled"]), lane("gov:giza", "gov:cairo", 45, 6, ["same_day", "scheduled"])],
    vehicles: [veh("motorbike", 80, 0, 1.8, 5, 8, 40), veh("van", 6, 90, 4, 1.4, 40, 150)],
    pricing: { perDrop: E(18), volumetricDivisor: 5000, surcharges: [urgent(2500), night] },
    cod: { supported: true, feeBp: 90, min: E(8), remitDays: 1 }, insurance: { offered: false, feeBp: 0, maxValue: 0 }, rating: 4.0, ratingCount: 75, probationUntil: "2027-01-15",
  }),
  carrier("tawsila", "active", {
    kind: "customer_delivery", name: { ar: "توصيلة لطلبات المطاعم", en: "Tawsila Restaurant Delivery" }, legalName: "توصيلة لخدمات التوصيل", phone: "01005550607", email: "partners@tawsila.example", color: "#0d7a6f",
    lanes: [lane("gov:cairo", "gov:cairo", 0, 1, ["express_2h"]), lane("gov:giza", "gov:giza", 0, 1, ["express_2h"]), lane("gov:cairo", "gov:giza", 0, 1, ["express_2h"]), lane("gov:giza", "gov:cairo", 0, 1, ["express_2h"])],
    vehicles: [veh("motorbike", 450, 25, 3, 0, 15, 25)],
    pricing: { perDrop: E(10), volumetricDivisor: 5000, surcharges: [night] },
    cod: { supported: true, feeBp: 0, min: 0, remitDays: 1 }, insurance: { offered: false, feeBp: 0, maxValue: 0 },
    customerDelivery: { perOrder: E(25), perKm: E(3), includedKm: 3, maxKm: 12, pickupSlaMin: 12, deliverySlaMin: 35 }, rating: 4.5, ratingCount: 5200, commissionBp: 500,
  }),
  carrier("captain", "active", {
    kind: "independent", name: { ar: "كابتن محمود (طيار مستقل)", en: "Captain Mahmoud (independent rider)" }, legalName: "محمود عادل حسن", phone: "01005550608", email: "", color: "#5f7a3a",
    lanes: [lane("cai-zamalek", "*", 30, 1, ["express_2h", "same_day"]), lane("giz-dokki", "*", 30, 1, ["express_2h", "same_day"]), lane("cai-downtown", "*", 30, 1, ["express_2h", "same_day"]), lane("*", "cai-zamalek", 35, 1, ["express_2h", "same_day"])],
    vehicles: [veh("motorbike", 1, 0, 3, 0, 20, 35)],
    pricing: { perDrop: E(10), volumetricDivisor: 5000, surcharges: [night] },
    cod: { supported: true, feeBp: 0, min: E(5), remitDays: 1 }, insurance: { offered: false, feeBp: 0, maxValue: 0 },
    customerDelivery: { perOrder: E(22), perKm: E(3), includedKm: 3, maxKm: 8, pickupSlaMin: 10, deliverySlaMin: 30 }, rating: 4.8, ratingCount: 640,
    docs: docsOk(["national_id", "driving_licence", "vehicle_licence", "criminal_record", "photo"]),
    drivers: [{ id: id("drv:captain"), name: "محمود عادل", phone: "01005550608", vehicle: "motorbike", plate: "٧٢١ ق ط" }],
  }),
  // suppliers' own fleets ("I deliver myself")
  carrier("fleet:dairy", "active", {
    kind: "supplier_fleet", ownerSupplierId: LGX_SUPPLIERS.dairy.id, name: { ar: "عربيات ألبان المراعي الخضراء", en: "Green Pastures dairy fleet" }, legalName: LGX_SUPPLIERS.dairy.name, phone: LGX_SUPPLIERS.dairy.phone, email: "", color: "#2b7a78",
    lanes: [lane("*", "*", 0, 6, ["same_day", "next_day", "scheduled"])], vehicles: [veh("chilled_van", 3, 0, 0, 0, 0, 0)],
    pricing: { perDrop: 0, volumetricDivisor: 5000, surcharges: [] }, cod: { supported: true, feeBp: 0, min: 0, remitDays: 1 }, insurance: { offered: false, feeBp: 0, maxValue: 0 }, rating: 4.4, ratingCount: 120,
    drivers: [{ id: id("drv:dairy:1"), name: "سامح نبيل", phone: "01005550411", vehicle: "chilled_van", plate: "أ ل ب ١٢٠٤" }, { id: id("drv:dairy:2"), name: "وائل شوقي", phone: "01005550412", vehicle: "chilled_van", plate: "أ ل ب ١٢٠٥" }],
  }),
  carrier("fleet:dry", "active", {
    kind: "supplier_fleet", ownerSupplierId: LGX_SUPPLIERS.dry.id, name: { ar: "عربيات البقالة الجملة", en: "Shubra wholesale fleet" }, legalName: LGX_SUPPLIERS.dry.name, phone: LGX_SUPPLIERS.dry.phone, email: "", color: "#6b4fa0",
    lanes: [lane("gov:cairo", "*", 0, 6, ["same_day", "next_day", "scheduled"])], vehicles: [veh("truck_1_5t", 2, 0, 0, 0, 0, 0), veh("van", 1, 0, 0, 0, 0, 0)],
    pricing: { perDrop: 0, volumetricDivisor: 5000, surcharges: [] }, cod: { supported: true, feeBp: 0, min: 0, remitDays: 1 }, insurance: { offered: false, feeBp: 0, maxValue: 0 }, rating: 4.0, ratingCount: 60,
    drivers: [{ id: id("drv:dry:1"), name: "عبده رمضان", phone: "01005550421", vehicle: "truck_1_5t", plate: "ب ق ج ٨٨٠١" }],
  }),
];

/* ───────── build ───────── */

export function addLogisticsDemo(data: SeedData, now: Date) {
  const out: LgxDoc[] = [];
  const T = (minFromNow: number) => new Date(now.getTime() + minFromNow * 60_000).toISOString();
  const created = T(-60 * 24 * 40);
  const doc = (k: string, kind: LgxKind, f: Omit<Partial<LgxDoc>, "data"> & { data: unknown }): LgxDoc => {
    const d: LgxDoc = {
      id: id(k), createdAt: f.createdAt ?? created, updatedAt: f.updatedAt ?? f.createdAt ?? created, restaurantId: R, kind, code: f.code ?? k, name: f.name ?? "",
      carrierId: f.carrierId ?? null, supplierId: f.supplierId ?? null, buyerId: f.buyerId ?? null, branchId: f.branchId ?? null, status: f.status ?? "open",
      date: f.date ?? null, amount: f.amount ?? 0, data: f.data as Record<string, unknown>, createdBy: f.createdBy ?? null,
    };
    out.push(d);
    return d;
  };

  // settings + zones
  doc("settings", "settings", { code: "settings", name: "logistics settings", data: {
    ...DEFAULT_SETTINGS,
    branchPoints: { [DEMO_BRANCH_ID]: { lat: LGX_BUYERS.zamalek.lat, lng: LGX_BUYERS.zamalek.lng, address: LGX_BUYERS.zamalek.address, receiveFrom: "07:00", receiveTo: "13:00", dock: "الاستلام من باب المطبخ الخلفي في شارع البرازيل، اسأل عن الشيف صابر" } },
  } });
  for (const z of DEFAULT_ZONES) doc(`zone:${z.id}`, "zone", { code: z.id, name: z.name.ar, status: "active", data: { gov: z.gov, name: z.name, geometry: z.geometry } });

  // terms: Sufra v1 (retired), Sufra v2 (published), Nile's own v1 (published)
  const platformV1: TermsData = { ...defaultTerms("2026-09-01"), version: 1, late: { ...defaultTerms().late, capAbs: E(1000) } };
  const platformV2: TermsData = { ...defaultTerms("2026-12-01"), version: 2 };
  const carriers = LGX_CARRIERS.map((c) => {
    const cd = { ...c.data };
    return { key: c.key, status: c.status, data: cd, id: id(`carrier:${c.key}`) };
  });
  const cid = (k: string) => id(`carrier:${k}`);
  const nileTerms: TermsData = {
    ...defaultTerms("2026-11-15"), carrierId: cid("nile"), owner: { kind: "carrier", id: cid("nile"), name: "النيل للنقل المبرد" }, version: 1,
    title: { ar: "شروط النيل للنقل المبرد (سلسلة التبريد)", en: "Nile Cold Transport terms (cold chain)" },
    temperature: { chilledMaxC: 4, frozenMaxC: -18, liabilityBp: 10_000 },
    sla: { ...defaultTerms().sla, deliveryGraceMin: 10, claimWindowHours: 36 },
    clauses: [...defaultTerms().clauses, { ar: "العربيات فيها مسجل حرارة بيرفع قراءة كل ١٠ دقايق، والسجل متاح للمطعم في أي شكوى.", en: "Vans carry a logger reading every 10 minutes; the log is available to the restaurant in any claim." }],
  };
  doc("terms:platform:1", "terms", { code: "T-1", name: platformV1.title.ar, status: "retired", date: platformV1.effectiveFrom, data: platformV1 });
  const tPlat = doc("terms:platform:2", "terms", { code: "T-2", name: platformV2.title.ar, status: "published", date: platformV2.effectiveFrom, data: platformV2 });
  const tNile = doc("terms:nile:1", "terms", { code: "T-1", name: nileTerms.title.ar, carrierId: cid("nile"), status: "published", date: nileTerms.effectiveFrom, data: nileTerms });
  for (const c of carriers) if (c.key === "nile") c.data.termsId = tNile.id; else c.data.termsId = tPlat.id;
  for (const c of carriers) doc(`carrier:${c.key}`, "carrier", { code: c.data.legalName.slice(0, 24), name: c.data.name.ar, supplierId: c.data.ownerSupplierId ?? null, status: c.status, data: c.data });

  // acceptances: the demo restaurant, the suppliers and the carriers accepted the terms they work under
  const accept = (k: string, terms: LgxDoc, party: PartyRef, by: string, method: AcceptanceData["method"] = "checkbox", daysAgo = 10) => {
    const t = terms.data as unknown as TermsData;
    const a: AcceptanceData = { termsId: terms.id, version: t.version, party, by: { id: null, name: by }, at: T(-daysAgo * 1440), method, signature: null, textHash: sha256(JSON.stringify({ v: t.version, c: t.clauses, l: t.late, d: t.damage, s: t.sla, r: t.responsibility })) };
    doc(`acc:${k}`, "acceptance", { code: `${terms.code}:${party.kind}`, name: party.name ?? "", carrierId: party.kind === "carrier" ? party.id : t.carrierId, supplierId: party.kind === "supplier" ? party.id : null, buyerId: party.kind === "restaurant" ? party.id : null, status: "accepted", date: a.at.slice(0, 10), createdAt: a.at, data: a });
  };
  const rest = (b: BuyerKey): PartyRef => ({ kind: "restaurant", id: LGX_BUYERS[b].id, name: LGX_BUYERS[b].name });
  const sup = (k: SupKey): PartyRef => ({ kind: "supplier", id: LGX_SUPPLIERS[k].id, name: LGX_SUPPLIERS[k].name });
  for (const t of [tPlat, tNile]) {
    accept(`${t.id}:rest`, t, rest("zamalek"), "كريم الشريف", "signature");
    accept(`${t.id}:nakhla`, t, rest("maadi"), "إدارة كافيه النخلة");
    accept(`${t.id}:bahary`, t, rest("smouha"), "إدارة مطعم بحري");
    for (const k of Object.keys(LGX_SUPPLIERS) as SupKey[]) accept(`${t.id}:${k}`, t, sup(k), LGX_SUPPLIERS[k].name);
  }
  for (const c of carriers.filter((x) => x.data.kind !== "supplier_fleet")) accept(`carrier:${c.key}`, c.key === "nile" ? tNile : tPlat, { kind: "carrier", id: c.id, name: c.data.name.ar }, c.data.legalName, "signature", 30);

  // shipments
  let serial = 0;
  const entries: { id: string; amount: Units; createdAt: string; data: EntryData }[] = [];
  const addEntry = (e: EntryData & { amount: Units }, at: string, ship: LgxDoc | null) => {
    serial++;
    const k = `entry:${serial}`;
    const { amount, ...rest2 } = e;
    const d = doc(k, "entry", { code: `EN-${String(serial).padStart(3, "0")}`, name: e.memo.ar, carrierId: e.from.kind === "carrier" ? e.from.id : e.to.kind === "carrier" ? e.to.id : ship?.carrierId ?? null, supplierId: e.from.kind === "supplier" ? e.from.id : e.to.kind === "supplier" ? e.to.id : ship?.supplierId ?? null, buyerId: e.from.kind === "restaurant" ? e.from.id : e.to.kind === "restaurant" ? e.to.id : ship?.buyerId ?? null, branchId: ship?.branchId ?? null, status: "open", date: at.slice(0, 10), createdAt: at, amount, data: rest2 });
    entries.push({ id: d.id, amount, createdAt: at, data: rest2 });
  };
  const carrierDocs = carriers.map((c) => ({ id: c.id, status: c.status, data: c.data }));
  let shipNo = 1200;

  interface ShipSpec {
    k: string; status: ShipmentStatus; supplier: SupKey; buyer: BuyerKey; items: ShipItem[]; valueEgp: number;
    /** minutes from now: start of the delivery window */
    windowAt: number; windowLen?: number;
    carrier?: string | null; mode?: ShipmentData["mode"]; service?: ShipmentData["service"]; payer?: ShipmentData["payer"]; cod?: boolean;
    driverIdx?: number; progress?: number; pickupLateMin?: number; deliverLateMin?: number; podTemp?: number | null; damaged?: boolean;
    failReason?: ShipmentData["failReason"]; waits?: { pickupMin: number; dropoffMin: number }; sourceType?: ShipmentData["sourceType"]; close?: boolean; daysAgo?: number;
  }
  const ships: Record<string, LgxDoc> = {};
  const make = (x: ShipSpec) => {
    const S = LGX_SUPPLIERS[x.supplier];
    const B = LGX_BUYERS[x.buyer];
    const pickup: Stop = { lat: S.depot.lat, lng: S.depot.lng, address: S.depot.address, name: S.name, phone: S.phone };
    const dropoff: Stop = { lat: B.lat, lng: B.lng, address: B.address, name: B.name, phone: B.phone, branchId: B.branchId };
    const wFrom = T(x.windowAt - (x.daysAgo ?? 0) * 1440);
    const wTo = new Date(Date.parse(wFrom) + (x.windowLen ?? 120) * 60_000).toISOString();
    const pFrom = new Date(Date.parse(wFrom) - 150 * 60_000).toISOString();
    const pTo = new Date(Date.parse(wFrom) - 60 * 60_000).toISOString();
    const mode = x.mode ?? "carrier";
    const value = E(x.valueEgp);
    const code = `SH-0${++shipNo}`;
    const createdAt = new Date(Date.parse(pFrom) - 20 * 60 * 60_000).toISOString();
    const s: ShipmentData = {
      sourceType: x.sourceType ?? "market_order", sourceId: id(`order:${x.k}`), mode, supplier: sup(x.supplier), restaurant: rest(x.buyer), pickup, dropoff,
      pickupWindow: { from: pFrom, to: pTo }, window: { from: wFrom, to: wTo }, items: x.items, value, cod: x.cod ? { amount: value, collected: false } : null,
      payer: x.payer ?? "supplier", service: x.service ?? "scheduled", quotes: [], quote: null, vehicle: null, driver: null, termsId: null, otp: otpFor(code), eta: null,
      events: [{ at: createdAt, status: "draft", by: "السوق", note: "market_order" }], trail: [], temps: [], pickupCheck: null, pod: null, issues: [],
      pickedUpAt: null, deliveredAt: null, waits: x.waits ?? { pickupMin: 0, dropoffMin: 0 }, failReason: x.failReason ?? null,
    };
    const order: ShipmentStatus[] = ["draft", "booked", "assigned", "at_pickup", "picked_up", "in_transit", "at_dropoff", "delivered", "closed"];
    const reach = x.status === "failed" || x.status === "returning" || x.status === "returned" ? "in_transit" : x.status === "cancelled" ? "booked" : x.status;
    const idx = order.indexOf(reach);
    let carrierId: string | null = null;
    if (mode === "carrier" && x.carrier) {
      const quotes = compareQuotes(carrierDocs.filter((c) => c.data.kind !== "supplier_fleet"), { pickup, dropoff, load: loadOf(x.items), at: new Date(pFrom), service: s.service, codAmount: s.cod?.amount ?? 0 }, (cid2) => ({ onTimePct: cid2 === id("carrier:nile") ? 94 : 88, rating: carriers.find((c) => c.id === cid2)?.data.rating ?? 4 }));
      s.quotes = quotes.slice(0, 5);
      const chosen = quotes.find((q) => q.carrierId === cid(x.carrier!)) ?? quotes[0] ?? null;
      if (idx >= 1 && chosen) { s.quote = chosen; s.vehicle = chosen.vehicle; carrierId = chosen.carrierId; s.termsId = x.carrier === "nile" ? tNile.id : tPlat.id; s.eta = chosen.etaAt < wTo ? wFrom : chosen.etaAt; }
    }
    if (mode === "self") {
      const fleet = carriers.find((c) => c.data.ownerSupplierId === S.id);
      carrierId = fleet?.id ?? null;
      const dr = fleet?.data.drivers[x.driverIdx ?? 0];
      if (dr && idx >= 1) { s.driver = { id: dr.id, name: dr.name, phone: dr.phone, plate: dr.plate }; s.vehicle = dr.vehicle; }
    }
    const step = (st: ShipmentStatus, at: string, note?: string, by = "النظام") => s.events.push({ at, status: st, by, note });
    if (idx >= 1) step("booked", new Date(Date.parse(createdAt) + 30 * 60_000).toISOString(), mode, S.name);
    if (idx >= 2 && carrierId) {
      const c = carriers.find((cc) => cc.id === carrierId)!;
      const dr = s.driver ?? (c.data.drivers[x.driverIdx ?? 0] ? { id: c.data.drivers[x.driverIdx ?? 0].id, name: c.data.drivers[x.driverIdx ?? 0].name, phone: c.data.drivers[x.driverIdx ?? 0].phone, plate: c.data.drivers[x.driverIdx ?? 0].plate, memberId: c.data.drivers[x.driverIdx ?? 0].memberId ?? null } : { id: id(`drv:${x.k}`), name: "مصطفى إبراهيم", phone: "01005550699", plate: "ص ع د ٣٣١٢" });
      s.driver = dr;
      step("assigned", new Date(Date.parse(pFrom) - 40 * 60_000).toISOString(), dr.name);
    }
    if (idx >= 3) step("at_pickup", new Date(Date.parse(pFrom) + 10 * 60_000).toISOString(), undefined, s.driver?.name);
    const chilled = x.items.some((i) => i.chilled || i.frozen);
    if (idx >= 4) {
      const at = new Date(Date.parse(pTo) + (x.pickupLateMin ?? -20) * 60_000).toISOString();
      s.pickedUpAt = at;
      s.pickupCheck = { at, by: s.driver?.name ?? "", tempC: chilled ? 2.5 : null };
      s.items = s.items.map((i) => ({ ...i, pickedQty: i.qty }));
      if (chilled) s.temps.push({ at, c: 2.5, by: s.driver?.name ?? "" });
      step("picked_up", at, undefined, s.driver?.name);
    }
    if (idx >= 5) {
      const at = new Date(Date.parse(s.pickedUpAt!) + 8 * 60_000).toISOString();
      step("in_transit", at, undefined, s.driver?.name);
      // a GPS trail from the pickup toward the drop-off (progress 0–1), with temperature readings on the way
      const prog = Math.min(1, x.progress ?? (idx >= 6 ? 1 : 0.55));
      const n = 14;
      for (let i = 0; i <= n; i++) {
        const f = (i / n) * prog;
        const wob = Math.sin(i * 1.7) * 0.004 * (1 - f);
        s.trail.push({ at: new Date(Date.parse(at) + i * 5 * 60_000).toISOString(), lat: pickup.lat + (dropoff.lat - pickup.lat) * f + wob, lng: pickup.lng + (dropoff.lng - pickup.lng) * f - wob });
        if (chilled && i % 4 === 3) s.temps.push({ at: new Date(Date.parse(at) + i * 5 * 60_000).toISOString(), c: Math.round((2.8 + (x.podTemp && x.podTemp > 5 ? i * 0.45 : i * 0.05)) * 10) / 10, by: "logger" });
      }
      s.eta = new Date(Date.parse(at) + 70 * 60_000).toISOString();
    }
    if (idx >= 6) step("at_dropoff", new Date(Date.parse(wTo) + (x.deliverLateMin ?? -30) * 60_000 - 8 * 60_000).toISOString(), undefined, s.driver?.name);
    if (idx >= 7) {
      const at = new Date(Date.parse(wTo) + (x.deliverLateMin ?? -30) * 60_000).toISOString();
      s.deliveredAt = at;
      s.items = s.items.map((i) => ({ ...i, receivedQty: i.qty }));
      s.pod = { at, by: s.driver?.name ?? B.name, receivedBy: "الشيف صابر", photo: null, signature: null, otpOk: true, tempC: chilled ? x.podTemp ?? 3.1 : null, lat: dropoff.lat + 0.0004, lng: dropoff.lng - 0.0003, distanceM: 48, damaged: x.damaged ?? false };
      if (s.cod) s.cod.collected = true;
      step("delivered", at, undefined, s.driver?.name);
      s.eta = null;
    }
    if (x.status === "failed" || x.status === "returning" || x.status === "returned") step("failed", new Date(Date.parse(wTo) + 20 * 60_000).toISOString(), x.failReason ?? "other", s.driver?.name);
    if (x.status === "returning" || x.status === "returned") step("returning", new Date(Date.parse(wTo) + 30 * 60_000).toISOString(), undefined, s.driver?.name);
    if (x.status === "returned") step("returned", new Date(Date.parse(wTo) + 120 * 60_000).toISOString(), undefined, s.driver?.name);
    if (x.status === "cancelled") step("cancelled", new Date(Date.parse(createdAt) + 90 * 60_000).toISOString(), "المطعم لغى الطلب", B.name);
    if (mode === "restaurant_pickup" && idx >= 1) s.otp = otpFor(`pickup:${code}`);
    const last = s.events.at(-1)!.at;
    const row = doc(`ship:${x.k}`, "shipment", { code, name: `${S.name} → ${B.name}`, carrierId, supplierId: S.id, buyerId: B.id, branchId: B.branchId, status: x.status, date: wFrom.slice(0, 10), amount: value, createdAt, updatedAt: last, data: s });
    ships[x.k] = row;
    if (s.quote && carrierId) {
      const c = carriers.find((cc) => cc.id === carrierId)!;
      for (const e of bookingEntries(s, { kind: "carrier", id: carrierId, name: c.data.name.ar }, s.quote.total, c.data.commissionBp ?? 800, row.id)) addEntry(e, s.events[1]?.at ?? createdAt, row);
    }
    if (x.status === "closed" && carrierId) {
      const terms = (x.carrier === "nile" ? nileTerms : platformV2);
      const carrierRef: PartyRef = { kind: "carrier", id: carrierId, name: carriers.find((cc) => cc.id === carrierId)?.data.name.ar };
      for (const c of shipmentCharges(s, terms, carrierRef, s.quote?.total ?? 0)) addEntry({ type: c.type, shipmentId: row.id, from: c.from, to: c.to, amount: c.amount, memo: c.memo }, new Date(Date.parse(s.deliveredAt!) + 60 * 60_000).toISOString(), row);
      const cod = codEntry(s, carrierRef, row.id);
      if (cod) addEntry(cod, s.deliveredAt!, row);
      s.settled = true;
      s.events.push({ at: new Date(Date.parse(s.deliveredAt!) + 90 * 60_000).toISOString(), status: "closed", by: "النظام" });
    }
    return row;
  };

  const chicken = (kg: number): ShipItem => ({ name: "فراخ مجمدة (كرتونة ١٠ كجم)", qty: kg / 10, unit: "كرتونة", weightKg: kg, volumeM3: kg * 0.003, frozen: true });
  const fillets = (kg: number): ShipItem => ({ name: "صدور فراخ فيليه مبردة", qty: kg, unit: "كجم", weightKg: kg, volumeM3: kg * 0.003, chilled: true });
  const milk = (l: number): ShipItem => ({ name: "لبن كامل الدسم (جركن ٥ لتر)", qty: l / 5, unit: "جركن", weightKg: l * 1.03, volumeM3: l * 0.0012, chilled: true });
  const cheese = (kg: number): ShipItem => ({ name: "جبنة موتزاريلا", qty: kg, unit: "كجم", weightKg: kg, volumeM3: kg * 0.002, chilled: true });
  const veg = (name: string, kg: number): ShipItem => ({ name, qty: kg, unit: "كجم", weightKg: kg, volumeM3: kg * 0.004 });
  const dry = (name: string, kg: number, unit = "شيكارة"): ShipItem => ({ name, qty: Math.ceil(kg / 25), unit, weightKg: kg, volumeM3: kg * 0.0016 });
  const fish = (kg: number): ShipItem => ({ name: "بوري وجمبري طازة على تلج", qty: kg, unit: "كجم", weightKg: kg, volumeM3: kg * 0.004, chilled: true });

  // today, one in every state
  make({ k: "draft", status: "draft", supplier: "produce", buyer: "zamalek", items: [veg("طماطم", 60), veg("بصل أحمر", 40), veg("خيار", 25)], valueEgp: 2150, windowAt: 26 * 60, carrier: "sahm" });
  make({ k: "booked", status: "booked", supplier: "dry", buyer: "maadi", items: [dry("دقيق فاخر", 250), dry("سكر", 100), dry("أرز مصري", 150)], valueEgp: 9800, windowAt: 20 * 60, carrier: "deltaline", payer: "restaurant" });
  make({ k: "assigned", status: "assigned", supplier: "poultry", buyer: "newcairo", items: [chicken(120), fillets(40)], valueEgp: 18400, windowAt: 6 * 60, carrier: "nile", driverIdx: 1 });
  make({ k: "atpickup", status: "at_pickup", supplier: "produce", buyer: "maadi", items: [veg("بطاطس", 150), veg("جزر", 40)], valueEgp: 2900, windowAt: 150, carrier: "express" });
  make({ k: "pickedup", status: "picked_up", supplier: "dairy", buyer: "newcairo", items: [milk(100), cheese(30)], valueEgp: 9450, windowAt: 100, carrier: "nile", driverIdx: 2, progress: 0.05 });
  make({ k: "transit", status: "in_transit", supplier: "poultry", buyer: "zamalek", items: [chicken(80), fillets(25)], valueEgp: 12600, windowAt: 30, carrier: "nile", driverIdx: 0, progress: 0.62 });
  make({ k: "transit2", status: "in_transit", supplier: "dry", buyer: "zamalek", items: [dry("زيت عباد الشمس", 90, "كرتونة"), dry("مكرونة", 60, "كرتونة")], valueEgp: 6300, windowAt: 45, carrier: "sahm", progress: 0.4, cod: true });
  make({ k: "atdrop", status: "at_dropoff", supplier: "produce", buyer: "zamalek", items: [veg("خس وجرجير", 15), veg("ليمون", 20), veg("فلفل ألوان", 18)], valueEgp: 1450, windowAt: -40, carrier: "captain", service: "same_day" });
  make({ k: "delivered", status: "delivered", supplier: "dairy", buyer: "zamalek", items: [milk(60), cheese(20)], valueEgp: 6100, windowAt: -240, carrier: "nile", driverIdx: 1 });
  make({ k: "failed", status: "failed", supplier: "dry", buyer: "maadi", items: [dry("فول مدشوش", 50), dry("عدس", 50)], valueEgp: 2300, windowAt: -300, carrier: "cairospeed", failReason: "restaurant_closed" });
  make({ k: "returning", status: "returning", supplier: "produce", buyer: "newcairo", items: [veg("مانجو", 40), veg("فراولة", 15)], valueEgp: 3100, windowAt: -200, carrier: "express", failReason: "refused" });
  make({ k: "cancelled", status: "cancelled", supplier: "poultry", buyer: "maadi", items: [chicken(50)], valueEgp: 4200, windowAt: 22 * 60, carrier: "nile" });
  // the supplier's own vans and a restaurant pickup
  make({ k: "self", status: "in_transit", supplier: "dairy", buyer: "maadi", items: [milk(80), cheese(25)], valueEgp: 7700, windowAt: 60, mode: "self", driverIdx: 0, progress: 0.7 });
  make({ k: "pickup", status: "booked", supplier: "dry", buyer: "zamalek", items: [dry("ملح", 25), dry("دقيق", 50)], valueEgp: 1350, windowAt: 4 * 60, mode: "restaurant_pickup", payer: "restaurant" });
  // Alexandria
  make({ k: "alex", status: "in_transit", supplier: "seafood", buyer: "smouha", items: [fish(45)], valueEgp: 11200, windowAt: 20, carrier: "nile", driverIdx: 2, progress: 0.5 });
  // a customer order on the partner fleet (restaurant → its customer)
  const custOrder = make({ k: "cust", status: "in_transit", supplier: "dry", buyer: "zamalek", items: [{ name: "طلب عميل: ٢ كشري + ١ حواوشي", qty: 1, unit: "طلب", weightKg: 2.5, volumeM3: 0.01 }], valueEgp: 310, windowAt: 15, windowLen: 35, carrier: "tawsila", service: "express_2h", sourceType: "customer_order", cod: true, progress: 0.45 });
  {
    const s = custOrder.data as unknown as ShipmentData;
    const z = LGX_BUYERS.zamalek;
    s.supplier = { kind: "restaurant", id: z.id, name: z.name };
    s.pickup = { lat: z.lat, lng: z.lng, address: z.address, name: z.name, phone: z.phone, branchId: z.branchId };
    s.dropoff = { lat: 30.0566, lng: 31.2001, address: "٢٢ شارع شهاب، المهندسين", name: "عميل: أسامة جلال", phone: "01005551208", branchId: null };
    s.restaurant = { kind: "restaurant", id: z.id, name: z.name };
    s.trail = s.trail.map((p, i, a) => ({ ...p, lat: z.lat + (30.0566 - z.lat) * (i / (a.length - 1)) * 0.45, lng: z.lng + (31.2001 - z.lng) * (i / (a.length - 1)) * 0.45 }));
    custOrder.name = `${z.name} → عميل (المهندسين)`;
    custOrder.supplierId = null;
  }

  // history: closed shipments over the last weeks (the scorecards read these), one late & warm with a dispute
  const hist: [string, SupKey, BuyerKey, string, number, number, boolean][] = [
    ["h1", "poultry", "zamalek", "nile", 3, -15, false], ["h2", "dairy", "maadi", "nile", 5, -25, false], ["h3", "produce", "zamalek", "sahm", 6, -5, false],
    ["h4", "dry", "newcairo", "deltaline", 7, 35, false], ["h5", "poultry", "maadi", "nile", 9, -40, false], ["h6", "produce", "maadi", "express", 10, 20, false],
    ["h7", "dry", "zamalek", "sahm", 12, -10, false], ["h8", "dairy", "zamalek", "nile", 13, -30, false], ["h9", "produce", "newcairo", "cairospeed", 14, 55, true],
    ["h10", "dry", "maadi", "hamoula", 16, -60, false], ["h11", "poultry", "newcairo", "nile", 18, 5, false], ["h12", "produce", "zamalek", "express", 20, -20, false],
  ];
  for (const [k, s, b, c, days, late, damaged] of hist) {
    const items = s === "poultry" ? [chicken(60), fillets(20)] : s === "dairy" ? [milk(60), cheese(15)] : s === "dry" ? [dry("دقيق", c === "hamoula" ? 900 : 150), dry("سكر", c === "hamoula" ? 400 : 50)] : [veg("طماطم", 50), veg("بطاطس", 80)];
    make({ k, status: "closed", supplier: s, buyer: b, items, valueEgp: 3000 + days * 410, windowAt: 9 * 60, daysAgo: days, carrier: c, deliverLateMin: late, damaged });
  }
  // the dispute: chilled fillets that arrived 50 minutes late at 9.4°
  const bad = make({ k: "warm", status: "closed", supplier: "poultry", buyer: "zamalek", items: [fillets(45), chicken(30)], valueEgp: 9200, windowAt: 8 * 60, daysAgo: 2, carrier: "nile", driverIdx: 1, deliverLateMin: 50, podTemp: 9.4 });
  const bs = bad.data as unknown as ShipmentData;
  bs.issues.push({ at: bs.deliveredAt!, by: "الشيف صابر", kind: "temperature", note: "الصدور وصلت سخنة ٩٫٤ درجة، اترفض ٢٠ كجم", photo: null });
  const disputeAt = new Date(Date.parse(bs.deliveredAt!) + 45 * 60_000).toISOString();
  const claim = E(4100);
  const dsp: DisputeData = {
    shipmentId: bad.id, shipmentCode: bad.code, reason: "temperature", openedBy: rest("zamalek"), against: { kind: "carrier", id: cid("nile"), name: "النيل للنقل المبرد" }, claim, proposed: claim,
    evidence: [
      { at: disputeAt, by: "الشيف صابر", kind: "note", note: "٢٠ كجم صدور فيليه اترفضت. باقي الشحنة اتقبل." },
      { at: disputeAt, by: "system", kind: "temperature_log", values: bs.temps.map((t) => ({ at: t.at, v: t.c })) },
      { at: disputeAt, by: "system", kind: "gps_trail", values: bs.trail.slice(-8).map((p) => ({ at: p.at, v: `${p.lat.toFixed(4)},${p.lng.toFixed(4)}` })) },
    ],
    messages: [
      { at: disputeAt, by: "كريم الشريف", party: "restaurant", text: "الصدور وصلت ٩٫٤ درجة والعربية اتأخرت ساعة تقريباً. رفضنا ٢٠ كجم." },
      { at: new Date(Date.parse(disputeAt) + 5 * 3_600_000).toISOString(), by: "مكتب النيل للنقل المبرد", party: "carrier", text: "التلاجة فصلت ٣٥ دقيقة في زحمة الدائري. بنقبل التعويض عن الكمية المرفوضة." },
    ],
    responseDueAt: new Date(Date.parse(disputeAt) + 48 * 3_600_000).toISOString(),
    decision: { at: new Date(Date.parse(disputeAt) + 9 * 3_600_000).toISOString(), by: "فريق منصة سُفرة", liable: "carrier", amount: E(4100), note: "سجل الحرارة بيأكد الكسر. التعويض = ٢٠ كجم × ٢٠٥ ج." },
  };
  const dDoc = doc("dispute:warm", "dispute", { code: "DSP-001", name: bad.code, carrierId: cid("nile"), supplierId: bad.supplierId, buyerId: bad.buyerId, branchId: bad.branchId, status: "settled", date: disputeAt.slice(0, 10), createdAt: disputeAt, amount: claim, data: dsp });
  addEntry({ type: "temperature", shipmentId: bad.id, disputeId: dDoc.id, from: dsp.against, to: dsp.openedBy, amount: claim, memo: { ar: `قرار الشكوى ${dDoc.code}`, en: `Dispute ${dDoc.code} decision` } }, dsp.decision!.at, bad);
  // an open dispute waiting for the carrier
  const late = ships["h9"];
  const dOpen: DisputeData = {
    shipmentId: late.id, shipmentCode: late.code, reason: "damage", openedBy: rest("newcairo"), against: { kind: "carrier", id: cid("cairospeed"), name: "كايرو سبيد" }, claim: E(650), proposed: E(650),
    evidence: [{ at: T(-60 * 20), by: "مدير كافيه النخلة", kind: "note", note: "٣ صناديق مانجو مضروبة من الجنب" }], messages: [{ at: T(-60 * 20), by: "مدير كافيه النخلة", party: "restaurant", text: "الصناديق وصلت مضروبة والتغليف سليم من المورد." }],
    responseDueAt: T(60 * 28), decision: null,
  };
  doc("dispute:open", "dispute", { code: "DSP-002", name: late.code, carrierId: cid("cairospeed"), supplierId: late.supplierId, buyerId: late.buyerId, branchId: late.branchId, status: "awaiting_response", date: T(-60 * 20).slice(0, 10), createdAt: T(-60 * 20), amount: E(650), data: dOpen });

  // a payout and a statement for Nile (last week)
  const nileRef: PartyRef = { kind: "carrier", id: cid("nile"), name: "النيل للنقل المبرد" };
  const weekAgo = T(-7 * 1440).slice(0, 10);
  const st: StatementData = buildStatement(nileRef, entries, T(-21 * 1440).slice(0, 10), weekAgo, T(-6 * 1440));
  if (st.entryIds.length) {
    const sDoc = doc("statement:nile:1", "statement", { code: "ST-001", name: nileRef.name, carrierId: nileRef.id, status: "paid", date: weekAgo, createdAt: T(-6 * 1440), amount: st.net, data: { ...st, paidAt: T(-5 * 1440) } });
    for (const e of out.filter((d) => st.entryIds.includes(d.id))) (e.data as unknown as EntryData).statementId = sDoc.id;
    if (st.net > 0) addEntry({ type: "payout", shipmentId: null, from: nileRef, to: SUFRA, amount: st.net, memo: { ar: "تحويل بنكي لكشف ST-001", en: "Bank transfer for ST-001" }, statementId: sDoc.id }, T(-5 * 1440), null);
  }
  // a planned route for the dairy supplier's van tomorrow morning, and a backhaul offer
  const route: RouteData = {
    supplierId: LGX_SUPPLIERS.dairy.id, day: T(1440).slice(0, 10), vehicle: "chilled_van", carrierId: cid("fleet:dairy"), driverName: "سامح نبيل", start: { lat: LGX_SUPPLIERS.dairy.depot.lat, lng: LGX_SUPPLIERS.dairy.depot.lng },
    stops: (["zamalek", "maadi", "newcairo"] as BuyerKey[]).map((b, i) => ({ shipmentId: "", name: `⬇ ${LGX_BUYERS[b].name}`, lat: LGX_BUYERS[b].lat, lng: LGX_BUYERS[b].lng, window: { from: T(1440 - 300 + i * 60), to: T(1440 - 180 + i * 60) }, arriveAt: T(1440 - 280 + i * 70), leaveAt: T(1440 - 265 + i * 70), late: false, kg: 70, m3: 0.15, chilled: true })),
    km: 74.5, loadKg: 210, loadM3: 0.45, unplanned: [],
  };
  doc("route:dairy", "route", { code: "RT-001", name: "سامح نبيل", carrierId: cid("fleet:dairy"), supplierId: LGX_SUPPLIERS.dairy.id, status: "planned", date: route.day, data: route });
  const bh: BackhaulData = {
    carrierId: cid("hamoula"), vehicle: "truck_1_5t", from: { lat: 31.1975, lng: 29.8925, label: "الإسكندرية (بعد تفريغ)" }, to: { lat: 30.2283, lng: 31.4790, label: "العبور" },
    freeFrom: T(18 * 60), freeTo: T(30 * 60), freeKg: 1300, freeM3: 10, chilled: false, discountBp: 2500, matchedShipmentIds: [],
  };
  doc("backhaul:hamoula", "backhaul", { code: "BH-001", name: `${bh.from.label} → ${bh.to.label}`, carrierId: cid("hamoula"), status: "open", date: bh.freeFrom.slice(0, 10), data: bh });

  data.lgxDocs = [...(data.lgxDocs ?? []), ...out];
}
