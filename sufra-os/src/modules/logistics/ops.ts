/**
 * What the logistics screens (and other modules) write. Every function takes the scoped `Db`, so it works on the
 * local demo and on Supabase alike. Rules live in ./lib (pure, tested); this file only reads, applies them and writes.
 *
 * For other teams:
 *   createShipmentFromSource(db, input)   the marketplace (src/modules/market, src/modules/supplier) calls this for each
 *                                         order (or each branch's part of an order) — see README in this folder.
 *   requestPartnerDelivery(db, …)         the customer-delivery adapter (./adapters/customerDelivery.ts)
 */
import type { Db } from "@/data/hooks";
import type {
  AcceptanceData, BackhaulData, CarrierData, DeliveryMode, DisputeData, DisputeReason, EntryData, Evidence, LgxDoc, LgxKind, LiabilityEvent, PartyKind, PartyRef,
  Pod, Quote, RouteData, ServiceLevel, ShipIssue, ShipItem, ShipmentData, ShipmentStatus, SourceType, StatementData, Stop, TermsData, TimeWindow, VehicleType,
} from "@/data/logisticsTypes";
import { major, type Units } from "@/lib/money";
import { nowIso } from "@/lib/time";
import { sha256 } from "@/lib/sha256";
import { applyMove, isChilled, LgxError } from "./lib/lifecycle";
import { compareQuotes, loadOf, type CarrierStats } from "./lib/pricing";
import { bookingEntries, buildStatement, codEntry, SUFRA, type EntryDraft } from "./lib/billing";
import { defaultTerms, shipmentCharges, damageLiability, minutesAfter } from "./lib/terms";
import { journalForEntry } from "./lib/posting";
import { saveDoc } from "@/modules/cc/backoffice/ops";
import { etaNow, ETA_NOTIFY_MIN, otpFor } from "./lib/track";
import { num, type LogisticsSettings } from "./lib/settings";
import { canQuote, driverAllowed, partnerHooks, partnerStanding, TIER_BONUS } from "./lib/partners";
import { planRoute, type PlanStop } from "./lib/routing";
import { suspendReason, type Scorecard } from "./lib/scorecard";
import { notifyShipment } from "./notify";

export { LgxError };
export type Actor = { id: string | null; name: string };

const dataOf = <T>(d: LgxDoc) => d.data as unknown as T;
export const sdata = (d: LgxDoc) => dataOf<ShipmentData>(d);
export const cdata = (d: LgxDoc) => dataOf<CarrierData>(d);
export const tdata = (d: LgxDoc) => dataOf<TermsData>(d);
export const ddata = (d: LgxDoc) => dataOf<DisputeData>(d);
export const edata = (d: LgxDoc) => dataOf<EntryData>(d);

const docs = (db: Db, kind: LgxKind) => db.list("lgxDocs", { where: { kind } });
async function mustGet(db: Db, id: string): Promise<LgxDoc> {
  const d = await db.get("lgxDocs", id);
  if (!d) throw new LgxError("not_found");
  return d;
}
const PREFIX: Partial<Record<LgxKind, string>> = { shipment: "SH", dispute: "DSP", statement: "ST", route: "RT", entry: "EN", terms: "T", backhaul: "BH" };
async function nextCode(db: Db, kind: LgxKind): Promise<string> {
  const all = await docs(db, kind);
  const max = all.reduce((m, d) => Math.max(m, Number(d.code.replace(/\D/g, "")) || 0), 0);
  return `${PREFIX[kind] ?? kind.toUpperCase()}-${String(max + 1).padStart(kind === "shipment" ? 5 : 3, "0")}`;
}
function insertDoc(db: Db, kind: LgxKind, f: Partial<Omit<LgxDoc, "id" | "createdAt" | "updatedAt" | "restaurantId" | "kind">> & { code: string }): Promise<LgxDoc> {
  return db.insert("lgxDocs", {
    kind, code: f.code, name: f.name ?? "", carrierId: f.carrierId ?? null, supplierId: f.supplierId ?? null, buyerId: f.buyerId ?? null,
    branchId: f.branchId ?? null, status: f.status ?? "open", date: f.date ?? null, amount: f.amount ?? 0, data: f.data ?? {}, createdBy: f.createdBy ?? db.actorId ?? null,
  } as Omit<LgxDoc, "id" | "createdAt" | "updatedAt" | "restaurantId">);
}

/* ───────── settings ───────── */

export async function saveSettings(db: Db, values: LogisticsSettings) {
  const [row] = await docs(db, "settings");
  if (row) return db.update("lgxDocs", row.id, { data: values });
  return insertDoc(db, "settings", { code: "settings", name: "logistics settings", data: values });
}

/* ───────── shipments from other modules ───────── */

export interface ShipmentSourceInput {
  sourceType: SourceType;
  sourceId?: string | null;
  supplier?: { id: string; name: string };
  restaurant?: { id: string; name: string };
  /** the receiving branch (drop-off) — or, for a customer order, the branch it is picked up from */
  branchId?: string | null;
  pickup: Stop;
  dropoff: Stop;
  window: TimeWindow;
  pickupWindow?: TimeWindow;
  items: ShipItem[];
  /** goods value in EGP (major units) */
  valueEgp: number;
  /** cash to collect from the restaurant in EGP; true = the whole value */
  cod?: number | boolean;
  mode?: DeliveryMode;
  payer?: ShipmentData["payer"];
  service?: ServiceLevel;
  notes?: string;
}

type Rpc = { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }> };
/** the Supabase client when the repo is the cloud one (null in local / demo mode) */
function marketShipmentRpc(db: Db): Rpc | null {
  const r = db.repo as unknown as { kind?: string; client?: Rpc };
  return r.kind === "supabase" && r.client ? r.client : null;
}
/** an lgx_docs row as Postgres returns it (snake_case) → LgxDoc */
function docFromDb(r: Record<string, unknown>): LgxDoc {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) o[k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())] = v;
  return o as unknown as LgxDoc;
}

/**
 * Creates (or returns, for the same source) a draft shipment. The supplier then picks the delivery mode and books.
 * Idempotent per (sourceType, sourceId).
 */
export async function createShipmentFromSource(db: Db, input: ShipmentSourceInput): Promise<LgxDoc> {
  if (!input.items.length) throw new LgxError("no_items");
  if (Date.parse(input.window.to) <= Date.parse(input.window.from)) throw new LgxError("bad_window");
  // Supabase: a supplier cannot insert into the restaurant's tenant, so a market order goes through the server
  // (lgx_create_market_shipment checks the supplier and the order's state; idempotent per order)
  const rpc = input.sourceType === "market_order" && input.sourceId ? marketShipmentRpc(db) : null;
  if (!rpc && input.sourceId) {
    const had = (await docs(db, "shipment")).find((d) => sdata(d).sourceType === input.sourceType && sdata(d).sourceId === input.sourceId && d.branchId === (input.branchId ?? null) && d.status !== "cancelled");
    if (had) return had;
  }
  const code = rpc ? "" : await nextCode(db, "shipment");
  const value = major(input.valueEgp);
  const supplier: PartyRef = { kind: "supplier", id: input.supplier?.id ?? `supplier:${input.pickup.name}`, name: input.supplier?.name ?? input.pickup.name };
  const restaurant: PartyRef = { kind: "restaurant", id: input.restaurant?.id ?? db.restaurantId, name: input.restaurant?.name ?? input.dropoff.name };
  const pickupWindow = input.pickupWindow ?? { from: new Date(Date.parse(input.window.from) - 2 * 3_600_000).toISOString(), to: new Date(Date.parse(input.window.from) - 30 * 60_000).toISOString() };
  const data: ShipmentData = {
    sourceType: input.sourceType, sourceId: input.sourceId ?? null, mode: input.mode ?? "carrier", supplier, restaurant,
    pickup: input.pickup, dropoff: { ...input.dropoff, branchId: input.dropoff.branchId ?? input.branchId ?? null }, pickupWindow, window: input.window,
    items: input.items, value, cod: input.cod ? { amount: input.cod === true ? value : major(input.cod), collected: false } : null,
    payer: input.payer ?? "supplier", service: input.service ?? "scheduled", quotes: [], quote: null, vehicle: null, driver: null, termsId: null,
    otp: otpFor(`${code}:${input.sourceId ?? ""}:${Date.now()}`), eta: null, events: [{ at: nowIso(), status: "draft", by: "system", note: input.sourceType }],
    trail: [], temps: [], pickupCheck: null, pod: null, issues: [], pickedUpAt: null, deliveredAt: null, waits: { pickupMin: 0, dropoffMin: 0 }, notes: input.notes,
  };
  if (rpc) {
    const { data: row, error } = await rpc.rpc("lgx_create_market_shipment", { p_order: input.sourceId, p_data: data, p_name: `${supplier.name} → ${restaurant.name}` });
    if (error || !row) throw new LgxError(/not this supplier|insufficient/i.test(error?.message ?? "") ? "not_your_order" : /dispatchable/i.test(error?.message ?? "") ? "order_not_ready" : "create_failed");
    return docFromDb(row as Record<string, unknown>);
  }
  return insertDoc(db, "shipment", { code, name: `${supplier.name} → ${restaurant.name}`, supplierId: supplier.id, buyerId: restaurant.id, branchId: data.dropoff.branchId ?? null, status: "draft", date: input.window.from.slice(0, 10), amount: value, data: data as unknown as Record<string, unknown> });
}

/* ───────── quotes & booking ───────── */

export function statsFrom(cards: Map<string, Scorecard>, carriers: LgxDoc[]): (id: string) => CarrierStats {
  return (id) => {
    const c = carriers.find((x) => x.id === id);
    const sc = cards.get(id);
    const tier = c ? partnerStanding(c).tier : null;
    return { onTimePct: sc?.onTimePct ?? 90, rating: Math.min(5, (c ? cdata(c).rating : 4) + (tier ? (TIER_BONUS[tier] ?? 0) / 20 : 0)) };
  };
}

export function quotesFor(s: ShipmentData, carriers: LgxDoc[], stats: (id: string) => CarrierStats, at: Date, opts: { includeBlocked?: boolean; kinds?: CarrierData["kind"][]; settings?: LogisticsSettings } = {}): Quote[] {
  const eligible = carriers.filter((c) => c.kind === "carrier" && cdata(c).kind !== "supplier_fleet");
  const standingOk = eligible.map((c) => ({ id: c.id, status: canQuote(partnerStanding(c)) ? c.status === "probation" ? "probation" : "active" : partnerStanding(c).status, data: cdata(c) }));
  const qs = compareQuotes(standingOk, {
    pickup: s.pickup, dropoff: s.dropoff, load: loadOf(s.items), at, service: s.service,
    codAmount: s.cod?.amount ?? 0, insureValue: opts.settings && s.value >= num(opts.settings, "carriers.insureAbove") ? s.value : 0,
  }, stats, opts);
  return opts.settings ? qs.slice(0, Math.max(1, num(opts.settings, "carriers.maxQuotes")) + (opts.includeBlocked ? 99 : 0)) : qs;
}

export async function saveQuotes(db: Db, id: string, quotes: Quote[]) {
  const d = await mustGet(db, id);
  return db.update("lgxDocs", id, { data: { ...d.data, quotes } });
}

export async function setMode(db: Db, id: string, mode: DeliveryMode, payer?: ShipmentData["payer"]) {
  const d = await mustGet(db, id);
  if (d.status !== "draft") throw new LgxError("locked");
  return db.update("lgxDocs", id, { data: { ...d.data, mode, ...(payer ? { payer } : {}) } });
}

/** Has every party that must accept the terms done so (for the current version)? */
export function missingAcceptances(s: ShipmentData, carrierId: string | null, terms: LgxDoc | null, acceptances: LgxDoc[]): PartyKind[] {
  if (!terms) return [];
  const t = tdata(terms);
  const need = t.requiredFrom.filter((k) => (k === "carrier" ? !!carrierId : true));
  const has = (k: PartyKind, id: string | null) => acceptances.some((a) => { const x = a.data as unknown as AcceptanceData; return x.termsId === terms.id && x.version === t.version && x.party.kind === k && (id === null || x.party.id === id); });
  return need.filter((k) => !has(k, k === "carrier" ? carrierId : k === "supplier" ? s.supplier.id : s.restaurant.id));
}

/** The terms a booking with this carrier works under: its own published version, else the platform's. */
export function termsFor(carrierId: string | null, terms: LgxDoc[]): LgxDoc | null {
  const pub = terms.filter((t) => t.status === "published");
  const own = carrierId ? pub.filter((t) => tdata(t).carrierId === carrierId).sort((a, b) => tdata(b).version - tdata(a).version)[0] : null;
  return own ?? pub.filter((t) => !tdata(t).carrierId && !tdata(t).owner).sort((a, b) => tdata(b).version - tdata(a).version)[0] ?? null;
}

export async function bookShipment(
  db: Db,
  id: string,
  choice: { mode: "carrier"; quote: Quote; carrier: LgxDoc } | { mode: "self"; fleet: LgxDoc; driverId: string; vehicle: VehicleType } | { mode: "restaurant_pickup" },
  ctx: { actor: Actor; settings: LogisticsSettings; terms: LgxDoc[]; acceptances: LgxDoc[] },
): Promise<LgxDoc> {
  const d = await mustGet(db, id);
  if (d.status !== "draft" && d.status !== "failed") throw new LgxError("locked");
  let s: ShipmentData = { ...sdata(d), mode: choice.mode };
  let carrierId: string | null = null;
  if (choice.mode === "carrier") {
    if (!canQuote(partnerStanding(choice.carrier))) throw new LgxError("carrier_unavailable");
    carrierId = choice.carrier.id;
    s = { ...s, quote: choice.quote, vehicle: choice.quote.vehicle, eta: choice.quote.etaAt };
  } else if (choice.mode === "self") {
    const fd = cdata(choice.fleet);
    const dr = fd.drivers.find((x) => x.id === choice.driverId);
    if (!dr) throw new LgxError("needs_driver");
    if (!driverAllowed(dr.id)) throw new LgxError("driver_suspended");
    carrierId = choice.fleet.id;
    s = { ...s, vehicle: choice.vehicle, driver: { id: dr.id, name: dr.name, phone: dr.phone, plate: dr.plate, memberId: dr.memberId ?? null }, quote: null };
  } else {
    s = { ...s, quote: null, vehicle: null };
  }
  const terms = termsFor(choice.mode === "carrier" ? carrierId : null, ctx.terms);
  if (terms && ctx.settings["terms.requireAcceptance"] && choice.mode === "carrier") {
    const missing = missingAcceptances(s, carrierId, terms, ctx.acceptances);
    if (missing.length) throw new LgxError(`needs_acceptance:${missing.join(",")}`);
  }
  s.termsId = terms?.id ?? null;
  const prev = d.status as ShipmentStatus;
  s = applyMove(s, prev, "booked", ctx.actor.name, nowIso(), { note: choice.mode });
  if (choice.mode === "self") s = applyMove(s, "booked", "assigned", ctx.actor.name, nowIso());
  const status: ShipmentStatus = choice.mode === "self" ? "assigned" : "booked";
  const amount = s.quote?.total ?? 0;
  const row = await db.update("lgxDocs", id, { status, carrierId, amount: s.value, data: s as unknown as Record<string, unknown> });
  if (choice.mode === "carrier") {
    const cd = cdata(choice.carrier);
    const commissionBp = cd.commissionBp ?? num(ctx.settings, cd.kind === "customer_delivery" || s.sourceType === "customer_order" ? "cust.commissionBp" : "wallet.commissionBp");
    for (const e of bookingEntries(s, { kind: "carrier", id: choice.carrier.id, name: cd.name.ar }, amount, commissionBp, id)) await addEntry(db, e, row);
  }
  await db.audit("logistics.book", "lgxDocs", id, { mode: choice.mode, carrierId, amount });
  void notifyShipment(db, row, "booked");
  return row;
}

export async function assignDriver(db: Db, id: string, driver: ShipmentData["driver"] & object, actor: Actor) {
  const d = await mustGet(db, id);
  if (driver.id && !driverAllowed(driver.id)) throw new LgxError("driver_suspended");
  let s: ShipmentData = { ...sdata(d), driver };
  s = applyMove(s, d.status as ShipmentStatus, "assigned", actor.name, nowIso(), { note: driver.name });
  const row = await db.update("lgxDocs", id, { status: "assigned", data: s as unknown as Record<string, unknown> });
  void notifyShipment(db, row, "assigned");
  return row;
}

/* ───────── on the road ───────── */

export async function moveShipment(db: Db, id: string, to: ShipmentStatus, actor: Actor, extra: { note?: string; lat?: number; lng?: number } = {}): Promise<LgxDoc> {
  const d = await mustGet(db, id);
  let s = applyMove(sdata(d), d.status as ShipmentStatus, to, actor.name, nowIso(), extra);
  s = { ...s, eta: etaNow(s, to, s.vehicle, Date.now()) ?? s.eta };
  const row = await db.update("lgxDocs", id, { status: to, data: s as unknown as Record<string, unknown> });
  await db.audit(`logistics.${to}`, "lgxDocs", id, { from: d.status, note: extra.note ?? null });
  if (to === "picked_up" || to === "at_dropoff" || to === "delivered" || to === "failed") void notifyShipment(db, row, to);
  return row;
}

export async function pickupCheck(db: Db, id: string, f: { picked: Record<number, number>; tempC: number | null; note?: string; waitedMin?: number }, actor: Actor) {
  const d = await mustGet(db, id);
  const s = sdata(d);
  if (isChilled(s) && (f.tempC === null || Number.isNaN(f.tempC))) throw new LgxError("needs_pickup_temp");
  const items = s.items.map((it, i) => ({ ...it, pickedQty: f.picked[i] ?? it.qty }));
  const temps = f.tempC !== null ? [...s.temps, { at: nowIso(), c: f.tempC, by: actor.name }] : s.temps;
  return db.update("lgxDocs", id, { data: { ...s, items, temps, pickupCheck: { at: nowIso(), by: actor.name, tempC: f.tempC, note: f.note }, waits: { ...s.waits, pickupMin: f.waitedMin ?? s.waits.pickupMin } } as unknown as Record<string, unknown> });
}

/** A GPS fix from the driver app: appended to the trail, the ETA recomputed, the restaurant told when it moves a lot. */
export async function pushGps(db: Db, id: string, p: { lat: number; lng: number }) {
  const d = await mustGet(db, id);
  const s = sdata(d);
  const trail = [...s.trail, { at: nowIso(), lat: p.lat, lng: p.lng }].slice(-500);
  const next = { ...s, trail };
  const eta = etaNow(next, d.status as ShipmentStatus, s.vehicle, Date.now());
  const moved = eta && s.eta ? Math.abs(Date.parse(eta) - Date.parse(s.eta)) / 60_000 : 0;
  const row = await db.update("lgxDocs", id, { data: { ...next, eta: eta ?? s.eta, ...(moved >= ETA_NOTIFY_MIN ? { events: [...s.events, { at: nowIso(), status: "eta", by: "gps", note: eta! }] } : {}) } as unknown as Record<string, unknown> });
  if (moved >= ETA_NOTIFY_MIN) void notifyShipment(db, row, "eta_changed");
  return row;
}

export async function addTemperature(db: Db, id: string, c: number, actor: Actor) {
  const d = await mustGet(db, id);
  const s = sdata(d);
  return db.update("lgxDocs", id, { data: { ...s, temps: [...s.temps, { at: nowIso(), c, by: actor.name }], events: [...s.events, { at: nowIso(), status: "temperature", by: actor.name, note: `${c}°` }] } as unknown as Record<string, unknown> });
}

export async function reportIssue(db: Db, id: string, issue: Omit<ShipIssue, "at" | "by">, actor: Actor) {
  const d = await mustGet(db, id);
  const s = sdata(d);
  const row = await db.update("lgxDocs", id, { data: { ...s, issues: [...s.issues, { ...issue, at: nowIso(), by: actor.name }], events: [...s.events, { at: nowIso(), status: "issue", by: actor.name, note: issue.note }] } as unknown as Record<string, unknown> });
  await db.audit("logistics.issue", "lgxDocs", id, { kind: issue.kind });
  return row;
}

export async function capturePod(db: Db, id: string, pod: Omit<Pod, "at" | "by">, f: { received: Record<number, number>; waitedMin?: number; codCollected?: boolean }, actor: Actor) {
  const d = await mustGet(db, id);
  const s = sdata(d);
  const items = s.items.map((it, i) => ({ ...it, receivedQty: f.received[i] ?? it.pickedQty ?? it.qty }));
  const temps = pod.tempC !== null && pod.tempC !== undefined ? [...s.temps, { at: nowIso(), c: pod.tempC, by: actor.name }] : s.temps;
  const next: ShipmentData = { ...s, items, temps, pod: { ...pod, at: nowIso(), by: actor.name }, waits: { ...s.waits, dropoffMin: f.waitedMin ?? s.waits.dropoffMin }, cod: s.cod ? { ...s.cod, collected: f.codCollected ?? s.cod.collected } : null };
  await db.update("lgxDocs", id, { data: next as unknown as Record<string, unknown> });
  const row = await moveShipment(db, id, "delivered", actor, { lat: pod.lat ?? undefined, lng: pod.lng ?? undefined });
  // Partners: POD completes the receipt → escrow release by the seller's tier (value refused at the door = short)
  const totalQty = items.reduce((a, it) => a + it.qty, 0);
  const shortQty = items.reduce((a, it) => a + Math.max(0, it.qty - (it.receivedQty ?? it.qty)), 0);
  const short = totalQty > 0 ? Math.round((s.value * shortQty) / totalQty) : 0;
  try {
    partnerHooks()?.podConfirmed?.({ sourceType: s.sourceType, sourceId: s.sourceId, shipmentId: id, method: pod.signature ? "signature" : pod.photo ? "photo" : "otp", by: actor.name, shortAmount: short, geo: pod.lat != null && pod.lng != null ? { lat: pod.lat, lng: pod.lng } : null, photo: pod.photo ?? null });
  } catch { /* the delivery stands even if the escrow hook fails; Partners can re-confirm from its desk */ }
  return row;
}

export async function failShipment(db: Db, id: string, reason: NonNullable<ShipmentData["failReason"]>, note: string, actor: Actor) {
  const d = await mustGet(db, id);
  await db.update("lgxDocs", id, { data: { ...d.data, failReason: reason } });
  return moveShipment(db, id, "failed", actor, { note });
}

/* ───────── closing: penalties & settlement ───────── */

export async function addEntry(db: Db, e: EntryDraft, ship?: LgxDoc | null) {
  const code = await nextCode(db, "entry");
  const carrierId = e.from.kind === "carrier" ? e.from.id : e.to.kind === "carrier" ? e.to.id : ship?.carrierId ?? null;
  const supplierId = e.from.kind === "supplier" ? e.from.id : e.to.kind === "supplier" ? e.to.id : ship?.supplierId ?? null;
  const buyerId = e.from.kind === "restaurant" ? e.from.id : e.to.kind === "restaurant" ? e.to.id : ship?.buyerId ?? null;
  const { amount, ...data } = e;
  return insertDoc(db, "entry", { code, name: e.memo.ar, carrierId, supplierId, buyerId, branchId: ship?.branchId ?? null, status: "open", date: nowIso().slice(0, 10), amount, data: data as unknown as Record<string, unknown> });
}

/**
 * Closes a delivered / failed / returned shipment: applies the terms (late tiers + caps, waiting, cold-chain, visible
 * damage, no-shows), writes one entry per charge, the COD entry, and moves it to closed. Runs once (settled flag).
 */
export async function closeShipment(db: Db, id: string, ctx: { actor: Actor; terms: LgxDoc[] }): Promise<{ row: LgxDoc; charges: EntryDraft[] }> {
  const d = await mustGet(db, id);
  const s = sdata(d);
  let charges: EntryDraft[] = [];
  if (!s.settled) {
    const termsDoc = (s.termsId && ctx.terms.find((t) => t.id === s.termsId)) || termsFor(d.carrierId, ctx.terms);
    const t = termsDoc ? tdata(termsDoc) : defaultTerms();
    const carrier: PartyRef = { kind: "carrier", id: d.carrierId ?? "none", name: s.quote?.carrierName.ar ?? "" };
    charges = shipmentCharges(s, t, carrier, s.quote?.total ?? 0).map((c) => ({ type: c.type, shipmentId: id, from: c.from, to: c.to, amount: c.amount, memo: c.memo }));
    const cod = d.carrierId ? codEntry(s, carrier, id) : null;
    for (const e of [...charges, ...(cod ? [cod] : [])]) await addEntry(db, e, d);
    // Partners: the late penalty also lands in its penalty ledger (trust score, tiers, suspensions)
    const lateMin = s.deliveredAt ? minutesAfter(s.window.to, s.deliveredAt) - t.sla.deliveryGraceMin : 0;
    const carrierDoc = d.carrierId ? await db.get("lgxDocs", d.carrierId) : null;
    if (d.carrierId && lateMin > 0 && charges.some((c) => c.type === "penalty_late")) {
      try {
        partnerHooks()?.latePenalty?.({ shipmentId: id, carrierId: d.carrierId, carrierKind: carrierDoc ? cdata(carrierDoc).kind : "last_mile", minutesLate: lateMin, freight: s.quote?.total ?? 0, terms: t });
      } catch { /* the local entries are the source of truth for the statement */ }
    }
  }
  const next = applyMove({ ...s, settled: true }, d.status as ShipmentStatus, "closed", ctx.actor.name, nowIso());
  const row = await db.update("lgxDocs", id, { status: "closed", data: next as unknown as Record<string, unknown> });
  await db.audit("logistics.close", "lgxDocs", id, { charges: charges.length, total: charges.reduce((a, c) => a + c.amount, 0) });
  if (charges.length) void notifyShipment(db, row, "penalty");
  return { row, charges };
}

export async function waiveCharge(db: Db, id: string, event: LiabilityEvent, party: PartyKind, reason: string, actor: Actor) {
  const d = await mustGet(db, id);
  const s = sdata(d);
  if (s.settled) throw new LgxError("already_settled");
  await db.audit("logistics.waive", "lgxDocs", id, { event, party, reason });
  return db.update("lgxDocs", id, { data: { ...s, waivers: [...(s.waivers ?? []), { event, by: actor.name, party, reason, at: nowIso() }] } as unknown as Record<string, unknown> });
}

export async function claimForceMajeure(db: Db, id: string, reason: string, actor: Actor) {
  const d = await mustGet(db, id);
  return db.update("lgxDocs", id, { data: { ...d.data, forceMajeure: { reason, by: actor.name, at: nowIso(), status: "claimed" } } });
}
export async function decideForceMajeure(db: Db, id: string, approve: boolean, actor: Actor) {
  const d = await mustGet(db, id);
  const fm = sdata(d).forceMajeure;
  if (!fm) throw new LgxError("no_claim");
  await db.audit("logistics.force_majeure", "lgxDocs", id, { approve });
  return db.update("lgxDocs", id, { data: { ...d.data, forceMajeure: { ...fm, status: approve ? "approved" : "rejected" }, events: [...sdata(d).events, { at: nowIso(), status: "note", by: actor.name, note: approve ? "force majeure approved" : "force majeure rejected" }] } });
}

/* ───────── disputes (the decision desk belongs to Partners; logistics records the claim and settles it) ───────── */

export async function openDispute(db: Db, ship: LgxDoc, f: { reason: DisputeReason; claim: Units; openedBy: PartyRef; against: PartyRef; note: string; evidence: Evidence[] }, ctx: { terms: LgxDoc[]; settings: LogisticsSettings }) {
  const s = sdata(ship);
  const termsDoc = (s.termsId && ctx.terms.find((t) => t.id === s.termsId)) || termsFor(ship.carrierId, ctx.terms);
  const t = termsDoc ? tdata(termsDoc) : defaultTerms();
  const kg = s.items.reduce((a, i) => a + (i.weightKg ?? i.qty), 0);
  const proposed = f.reason === "damage" || f.reason === "temperature" || f.reason === "loss" ? Math.min(f.claim, damageLiability(f.claim, kg, t.damage)) : f.claim;
  const due = new Date(Date.now() + num(ctx.settings, "terms.responseHours") * 3_600_000).toISOString();
  // automatic evidence: the shipment's own temperature log and GPS trail
  const auto: Evidence[] = [];
  if (s.temps.length) auto.push({ at: nowIso(), by: "system", kind: "temperature_log", values: s.temps.map((x) => ({ at: x.at, v: x.c })) });
  if (s.trail.length) auto.push({ at: nowIso(), by: "system", kind: "gps_trail", values: s.trail.slice(-40).map((x) => ({ at: x.at, v: `${x.lat.toFixed(4)},${x.lng.toFixed(4)}` })) });
  const data: DisputeData = {
    shipmentId: ship.id, shipmentCode: ship.code, reason: f.reason, openedBy: f.openedBy, against: f.against, claim: f.claim, proposed,
    evidence: [...f.evidence, ...auto], messages: [{ at: nowIso(), by: f.openedBy.name ?? "", party: f.openedBy.kind, text: f.note }], responseDueAt: due, decision: null,
  };
  const row = await insertDoc(db, "dispute", { code: await nextCode(db, "dispute"), name: ship.code, carrierId: ship.carrierId, supplierId: ship.supplierId, buyerId: ship.buyerId, branchId: ship.branchId, status: "awaiting_response", date: nowIso().slice(0, 10), amount: f.claim, data: data as unknown as Record<string, unknown> });
  await db.audit("logistics.dispute.open", "lgxDocs", row.id, { shipment: ship.code, reason: f.reason, claim: f.claim });
  return row;
}

export async function disputeMessage(db: Db, id: string, party: PartyKind, by: string, text: string, evidence?: Evidence) {
  const d = await mustGet(db, id);
  const x = ddata(d);
  const status = d.status === "awaiting_response" && party === x.against.kind ? "under_review" : d.status;
  return db.update("lgxDocs", id, { status, data: { ...x, messages: [...x.messages, { at: nowIso(), by, party, text }], evidence: evidence ? [...x.evidence, evidence] : x.evidence } as unknown as Record<string, unknown> });
}

/** Silence past the response deadline counts as accepting the claim (when the setting says so). */
export function silenceAccepts(d: LgxDoc, now: number, settings: LogisticsSettings) {
  return d.status === "awaiting_response" && Boolean(settings["terms.silenceAccepts"]) && Date.parse(ddata(d).responseDueAt) < now;
}

export async function decideDispute(db: Db, id: string, f: { liable: PartyKind; amount: Units; note: string }, actor: Actor) {
  const d = await mustGet(db, id);
  const x = ddata(d);
  if (x.decision) throw new LgxError("decided");
  const decision = { at: nowIso(), by: actor.name, liable: f.liable, amount: f.amount, note: f.note };
  const row = await db.update("lgxDocs", id, { status: f.amount > 0 ? "decided" : "settled", amount: f.amount, data: { ...x, decision } as unknown as Record<string, unknown> });
  if (f.amount > 0) {
    const ship = await db.get("lgxDocs", x.shipmentId);
    const from: PartyRef = f.liable === x.against.kind ? x.against : f.liable === x.openedBy.kind ? x.openedBy : { kind: f.liable, id: f.liable === "carrier" ? ship?.carrierId ?? "" : f.liable === "supplier" ? ship?.supplierId ?? "" : ship?.buyerId ?? "", name: "" };
    const to = from.id === x.openedBy.id ? x.against : x.openedBy;
    const type = x.reason === "temperature" ? "temperature" : x.reason === "loss" ? "loss" : x.reason === "late" ? "penalty_late" : x.reason === "waiting" ? "waiting" : x.reason === "no_show" ? "no_show" : "damage";
    await addEntry(db, { type, shipmentId: x.shipmentId, disputeId: id, from, to, amount: f.amount, memo: { ar: `قرار الشكوى ${d.code}`, en: `Dispute ${d.code} decision` } }, ship);
    await db.update("lgxDocs", id, { status: "settled" });
  }
  await db.audit("logistics.dispute.decide", "lgxDocs", id, decision);
  return row;
}

/* ───────── terms ───────── */

export const termsText = (t: TermsData) => JSON.stringify({ v: t.version, c: t.clauses, l: t.late, d: t.damage, s: t.sla, r: t.responsibility });

export async function publishTerms(db: Db, t: TermsData, actor: Actor): Promise<LgxDoc> {
  const all = (await docs(db, "terms")).filter((x) => (tdata(x).carrierId ?? null) === (t.carrierId ?? null) && (tdata(x).owner?.id ?? null) === (t.owner?.id ?? null));
  const version = Math.max(0, ...all.map((x) => tdata(x).version)) + 1;
  for (const old of all.filter((x) => x.status === "published")) await db.update("lgxDocs", old.id, { status: "retired" });
  const data: TermsData = { ...t, version };
  const row = await insertDoc(db, "terms", { code: `T-${version}`, name: t.title.ar, carrierId: t.carrierId, status: "published", date: t.effectiveFrom, data: data as unknown as Record<string, unknown> });
  await db.audit("logistics.terms.publish", "lgxDocs", row.id, { version, carrierId: t.carrierId });
  return row;
}

export async function acceptTerms(db: Db, terms: LgxDoc, party: PartyRef, actor: Actor, method: AcceptanceData["method"], signature?: string | null) {
  const t = tdata(terms);
  const data: AcceptanceData = { termsId: terms.id, version: t.version, party, by: actor, at: nowIso(), method, signature: signature ?? null, textHash: sha256(termsText(t)), userAgent: typeof navigator === "undefined" ? undefined : navigator.userAgent.slice(0, 160) };
  const row = await insertDoc(db, "acceptance", { code: `${terms.code}:${party.kind}`, name: party.name ?? party.id, carrierId: party.kind === "carrier" ? party.id : t.carrierId, supplierId: party.kind === "supplier" ? party.id : null, buyerId: party.kind === "restaurant" ? party.id : null, status: "accepted", date: data.at.slice(0, 10), data: data as unknown as Record<string, unknown> });
  await db.audit("logistics.terms.accept", "lgxDocs", row.id, { terms: terms.id, version: t.version, party: party.kind });
  return row;
}

/* ───────── carriers ───────── */

export async function saveCarrier(db: Db, row: LgxDoc | null, data: CarrierData, status?: string) {
  if (row) return db.update("lgxDocs", row.id, { name: data.name.ar, data: data as unknown as Record<string, unknown>, ...(status ? { status } : {}) });
  return insertDoc(db, "carrier", { code: data.legalName.slice(0, 24), name: data.name.ar, carrierId: null, supplierId: data.ownerSupplierId ?? null, status: status ?? "applied", data: data as unknown as Record<string, unknown> });
}

/** Suspends through the Partners hook when there is one, else on the row. */
export async function suspendCarrier(db: Db, c: LgxDoc, reason: { ar: string; en: string }, auto: boolean, actor: Actor): Promise<"suspended" | "warned"> {
  const h = partnerHooks();
  const cd = cdata(c);
  const outcome = h?.suspend ? await h.suspend(c.id, reason, auto, { kind: cd.kind, by: actor.name, evidence: auto ? "scorecard" : "manual" }) : "unknown";
  if (outcome === "warned") {
    // Partners' warning policy: a warning first, the suspension when the warnings run out
    await db.update("lgxDocs", c.id, { data: { ...c.data, warnings: [...((c.data as { warnings?: unknown[] }).warnings ?? []), { at: nowIso(), reason: reason.ar, by: actor.name, auto }] } });
    await db.audit("logistics.carrier.warn", "lgxDocs", c.id, { reason: reason.ar, auto });
    return "warned";
  }
  await db.update("lgxDocs", c.id, { status: "suspended", data: { ...c.data, suspension: { at: nowIso(), reason: reason.ar, by: actor.name, auto } } });
  await db.audit("logistics.carrier.suspend", "lgxDocs", c.id, { reason: reason.ar, auto, partners: outcome });
  return "suspended";
}
export async function reinstateCarrier(db: Db, c: LgxDoc, note: string, actor: Actor) {
  const h = partnerHooks();
  const outcome = h?.reinstate ? await h.reinstate(c.id, note, { kind: cdata(c).kind, by: actor.name }) : "unknown";
  if (outcome === "banned") throw new LgxError("banned");
  await db.update("lgxDocs", c.id, { status: "active", data: { ...c.data, suspension: null, notes: note } });
  await db.audit("logistics.carrier.reinstate", "lgxDocs", c.id, { note, by: actor.name, partners: outcome });
}

/** Suspends every active carrier whose scorecard breaks the thresholds. Returns who was suspended. */
export async function runAutoSuspend(db: Db, carriers: LgxDoc[], cards: Map<string, Scorecard>, settings: LogisticsSettings, actor: Actor): Promise<string[]> {
  const rule = { minOnTimePct: num(settings, "carriers.suspendOnTimePct"), maxDamageBp: num(settings, "carriers.suspendDamageBp"), minRating: num(settings, "carriers.suspendMinRating"), minShipments: num(settings, "carriers.suspendMinShipments") };
  const out: string[] = [];
  for (const c of carriers.filter((x) => x.status === "active" || x.status === "probation")) {
    const sc = cards.get(c.id);
    if (!sc) continue;
    const r = suspendReason(sc, rule);
    if (r && (await suspendCarrier(db, c, r, true, actor)) === "suspended") out.push(c.id);
  }
  return out;
}

/* ───────── wallets & statements ───────── */

export async function issueStatement(db: Db, party: PartyRef, from: string, to: string, entries: LgxDoc[]): Promise<LgxDoc | null> {
  const st: StatementData = buildStatement(party, entries.map((e) => ({ id: e.id, amount: e.amount, createdAt: e.createdAt, data: edata(e) })), from, to, nowIso());
  if (!st.entryIds.length) return null;
  const row = await insertDoc(db, "statement", { code: await nextCode(db, "statement"), name: party.name ?? party.id, carrierId: party.kind === "carrier" ? party.id : null, supplierId: party.kind === "supplier" ? party.id : null, buyerId: party.kind === "restaurant" ? party.id : null, status: "issued", date: to, amount: st.net, data: st as unknown as Record<string, unknown> });
  for (const id of st.entryIds) {
    const e = entries.find((x) => x.id === id)!;
    await db.update("lgxDocs", id, { data: { ...e.data, statementId: row.id } });
  }
  return row;
}

export async function recordPayout(db: Db, carrier: LgxDoc, amount: Units, actor: Actor) {
  if (amount <= 0) throw new LgxError("nothing_to_pay");
  const e = await addEntry(db, { type: "payout", shipmentId: null, from: { kind: "carrier", id: carrier.id, name: carrier.name }, to: SUFRA, amount, memo: { ar: "تحويل لشركة الشحن", en: "Payout to carrier" } });
  await db.audit("logistics.payout", "lgxDocs", e.id, { carrier: carrier.id, amount, by: actor.name });
  return e;
}

export async function remitCod(db: Db, ship: LgxDoc, actor: Actor) {
  const s = sdata(ship);
  if (!s.cod?.collected || !ship.carrierId) throw new LgxError("no_cod");
  const e = await addEntry(db, { type: "cod_remit", shipmentId: ship.id, from: s.supplier, to: { kind: "carrier", id: ship.carrierId }, amount: s.cod.amount, memo: { ar: "التحصيل اتورد للمورد", en: "COD handed to the supplier" } }, ship);
  await db.audit("logistics.cod.remit", "lgxDocs", ship.id, { amount: s.cod.amount, by: actor.name });
  return e;
}

/* ───────── planning ───────── */

/** Plans a supplier's day (pickups of several suppliers can share the trip) and stores it as a route. */
export async function planDay(db: Db, f: { supplierId: string; day: string; vehicle: VehicleType; carrierId: string | null; driverName: string; start: { lat: number; lng: number }; startAt: string; shipments: LgxDoc[]; serviceMin: number; includePickups: boolean }) {
  const stops: PlanStop[] = [];
  for (const d of f.shipments) {
    const s = sdata(d);
    const l = loadOf(s.items);
    if (f.includePickups) stops.push({ id: `${d.id}:p`, shipmentId: d.id, kind: "pickup", name: s.supplier.name ?? s.pickup.name, lat: s.pickup.lat, lng: s.pickup.lng, window: s.pickupWindow, serviceMin: f.serviceMin, kg: l.kg, m3: l.m3, chilled: l.chilledM3 > 0 });
    stops.push({ id: `${d.id}:d`, shipmentId: d.id, kind: "drop", name: s.dropoff.name, lat: s.dropoff.lat, lng: s.dropoff.lng, window: s.window, serviceMin: f.serviceMin, kg: l.kg, m3: l.m3, chilled: l.chilledM3 > 0 });
  }
  const plan = planRoute(f.start, f.startAt, stops, f.vehicle);
  const data: RouteData = {
    supplierId: f.supplierId, day: f.day, vehicle: f.vehicle, carrierId: f.carrierId, driverName: f.driverName, start: f.start,
    stops: plan.stops.map((p) => ({ shipmentId: p.shipmentId, name: `${p.kind === "pickup" ? "⬆" : "⬇"} ${p.name}`, lat: p.lat, lng: p.lng, window: p.window, arriveAt: p.arriveAt, leaveAt: p.leaveAt, late: p.late, kg: p.kg, m3: p.m3, chilled: p.chilled })),
    km: plan.km, loadKg: plan.maxKg, loadM3: plan.maxM3, unplanned: plan.unplanned,
  };
  const row = await insertDoc(db, "route", { code: await nextCode(db, "route"), name: f.driverName, carrierId: f.carrierId, supplierId: f.supplierId, status: "planned", date: f.day, data: data as unknown as Record<string, unknown> });
  for (const d of f.shipments.filter((x) => !plan.unplanned.includes(x.id))) await db.update("lgxDocs", d.id, { data: { ...d.data, routeId: row.id } });
  return { row, plan };
}

export async function offerBackhaul(db: Db, carrier: LgxDoc, b: Omit<BackhaulData, "carrierId" | "matchedShipmentIds">) {
  return insertDoc(db, "backhaul", { code: await nextCode(db, "backhaul"), name: `${b.from.label} → ${b.to.label}`, carrierId: carrier.id, status: "open", date: b.freeFrom.slice(0, 10), data: { ...b, carrierId: carrier.id, matchedShipmentIds: [] } as unknown as Record<string, unknown> });
}
export async function takeBackhaul(db: Db, bh: LgxDoc, ids: string[]) {
  const x = bh.data as unknown as BackhaulData;
  return db.update("lgxDocs", bh.id, { status: ids.length ? "matched" : "open", data: { ...x, matchedShipmentIds: [...new Set([...x.matchedShipmentIds, ...ids])] } as unknown as Record<string, unknown> });
}

/* ───────── the restaurant's books (Back-office finance) ───────── */

/**
 * Posts every logistics entry of this restaurant that is not on its books yet as a Back-office journal
 * (kind "journal", code = je-lgx-<entry id>, so re-running updates instead of duplicating) and stamps the entry's
 * journalId. Entries that are not this restaurant's money are skipped. Returns how many journals were written.
 */
export async function postEntriesToBooks(
  db: Db,
  f: { restaurantId: string; entries: LgxDoc[]; shipments: LgxDoc[]; boDocs: import("@/data/backOfficeTypes").BoDocRow[]; periods: import("@/data/backOfficeTypes").Period[]; role: string; today: string; force?: boolean },
): Promise<number> {
  let n = 0;
  for (const e of f.entries) {
    const d = edata(e);
    if (d.journalId && !f.force) continue;
    const ship = d.shipmentId ? f.shipments.find((s) => s.id === d.shipmentId) : null;
    const j = journalForEntry({ id: e.id, amount: e.amount, date: (e.date ?? e.createdAt).slice(0, 10), branchId: e.branchId, data: d, sourceType: ship ? sdata(ship).sourceType : null }, f.restaurantId, { periods: f.periods, today: f.today, role: f.role });
    if (!j) continue;
    const debit = j.lines.reduce((a, l) => a + l.debit, 0);
    await saveDoc(db, { boDocs: f.boDocs }, "journal", j.id, j, { branchId: j.branchId === "all" ? null : j.branchId, status: j.status, date: j.date, amount: debit, action: "logistics.post", auditData: { entry: e.id, type: d.type } });
    await db.update("lgxDocs", e.id, { data: { ...e.data, journalId: j.id } });
    n++;
  }
  return n;
}
