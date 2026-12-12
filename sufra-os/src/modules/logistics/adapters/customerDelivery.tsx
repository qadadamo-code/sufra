/**
 * Sufra's partner fleet for a restaurant's own customer orders — the only bridge between logistics and the restaurant
 * delivery module (src/modules/delivery). The delivery screens stay as they are; the assign dialog shows
 * <PartnerFleetOffers> under the restaurant's own riders (one additive line in src/modules/delivery/DispatchPage.tsx).
 *
 *   partnerQuotes(carriers, input, settings)  pure: offers from customer-delivery companies and independent riders,
 *                                             priced from the BRANCH the order leaves from (multi-branch)
 *   requestPartnerDelivery(db, input, quote)  creates the customer_order shipment (idempotent per order) and books it
 */
import "../partnersBridge"; // Partners: suspended partners get no offers
import { useMemo, useState } from "react";
import { Handshake, Star } from "lucide-react";
import { useDb, useLive } from "@/data/hooks";
import { useSession } from "@/auth/session";
import { useT } from "@/i18n/i18n";
import { major, type Units } from "@/lib/money";
import { Badge, Button, useToast } from "@/ui";
import type { LgxDoc, Quote, Stop } from "@/data/logisticsTypes";
import { roadKm } from "../lib/pricing";
import { canQuote, partnerStanding } from "../lib/partners";
import { flag, num, withDefaults, type LogisticsSettings } from "../lib/settings";
import { bookShipment, cdata, createShipmentFromSource, sdata, type Actor } from "../ops";
import { useFmt } from "../ui";

export interface CustomerOrderInput {
  orderId: string;
  orderNumber: string | number;
  restaurant: { id: string; name: string };
  /** the branch the order is cooked in and picked up from */
  branch: Stop & { id: string | null };
  door: Stop;
  /** goods value in EGP; cash the rider collects at the door in EGP (0 = paid online) */
  valueEgp: number;
  codEgp: number;
  readyAt: Date;
}

/** Offers from partner companies / riders, cheapest first. Nothing when the setting is off. */
export function partnerQuotes(carriers: LgxDoc[], x: CustomerOrderInput, settings: LogisticsSettings): Quote[] {
  if (!flag(settings, "cust.enabled")) return [];
  const km = roadKm(x.branch, x.door);
  const cap = num(settings, "cust.feeCap");
  const out: Quote[] = [];
  for (const c of carriers) {
    if (c.kind !== "carrier") continue;
    const d = cdata(c);
    const cd = d.customerDelivery;
    if (!cd || (d.kind !== "customer_delivery" && d.kind !== "independent")) continue;
    if (!canQuote(partnerStanding(c)) || d.rating < num(settings, "cust.minRating")) continue;
    if (km > cd.maxKm) continue;
    if (x.codEgp > 0 && !d.cod.supported) continue;
    const extraKm = Math.max(0, Math.ceil(km - cd.includedKm));
    const total: Units = Math.min(cap || Infinity, cd.perOrder + extraKm * cd.perKm);
    const minutes = cd.pickupSlaMin + cd.deliverySlaMin;
    out.push({
      carrierId: c.id, carrierName: d.name, vehicle: d.vehicles[0]?.type ?? "motorbike", service: "express_2h",
      lines: [{ key: "lane", label: { ar: "الطلب", en: "Order" }, amount: cd.perOrder }, ...(extraKm ? [{ key: "km" as const, label: { ar: `${extraKm} كم زيادة`, en: `${extraKm} extra km` }, amount: extraKm * cd.perKm }] : [])],
      total, etaAt: new Date(x.readyAt.getTime() + minutes * 60_000).toISOString(), etaHours: minutes / 60, km, onTimePct: 90, rating: d.rating, score: 0,
    });
  }
  return out.sort((a, b) => a.total - b.total || a.etaHours - b.etaHours);
}

/** Creates the shipment for the customer order (once per order) and books the chosen partner. */
export async function requestPartnerDelivery(db: Parameters<typeof createShipmentFromSource>[0], x: CustomerOrderInput, q: Quote, ctx: { carriers: LgxDoc[]; terms: LgxDoc[]; acceptances: LgxDoc[]; settings: LogisticsSettings; actor: Actor }): Promise<LgxDoc> {
  const row = await createShipmentFromSource(db, {
    sourceType: "customer_order", sourceId: x.orderId, supplier: { id: x.restaurant.id, name: x.branch.name }, restaurant: x.restaurant, branchId: x.branch.id,
    pickup: { ...x.branch, branchId: x.branch.id }, dropoff: { ...x.door, branchId: null },
    pickupWindow: { from: x.readyAt.toISOString(), to: new Date(x.readyAt.getTime() + num(ctx.settings, "cust.maxWaitMin") * 60_000).toISOString() },
    window: { from: x.readyAt.toISOString(), to: new Date(x.readyAt.getTime() + num(ctx.settings, "cust.slaMin") * 60_000).toISOString() },
    items: [{ name: `#${x.orderNumber}`, qty: 1, unit: "طلب", weightKg: 2, volumeM3: 0.01 }], valueEgp: x.valueEgp, cod: x.codEgp > 0 ? x.codEgp : undefined,
    mode: "carrier", payer: "restaurant", service: "express_2h",
  });
  if (row.status !== "draft") return row;
  const carrier = ctx.carriers.find((c) => c.id === q.carrierId);
  if (!carrier) throw new Error("carrier_unavailable");
  // customer orders work under the platform's terms the restaurant accepted on joining; no per-order acceptance
  return bookShipment(db, row.id, { mode: "carrier", quote: q, carrier }, { actor: ctx.actor, settings: { ...ctx.settings, "terms.requireAcceptance": false }, terms: ctx.terms, acceptances: ctx.acceptances });
}

/** Offers box for the restaurant's assign dialog. */
export function PartnerFleetOffers({ input, actor, onBooked }: { input: CustomerOrderInput | null; actor: Actor; onBooked?: () => void }) {
  const { L } = useT();
  const { money, loc, hm } = useFmt();
  const db = useDb();
  const { toast } = useToast();
  const live = useLive("lgxDocs");
  const [busy, setBusy] = useState<string | null>(null);
  const settings = useMemo(() => withDefaults(live.data.find((d) => d.kind === "settings")?.data), [live.data]);
  const carriers = useMemo(() => live.data.filter((d) => d.kind === "carrier"), [live.data]);
  const existing = input ? live.data.find((d) => d.kind === "shipment" && sdata(d).sourceType === "customer_order" && sdata(d).sourceId === input.orderId && d.status !== "cancelled") : null;
  const quotes = useMemo(() => (input ? partnerQuotes(carriers, input, settings) : []), [carriers, input, settings]);
  if (!input || (!quotes.length && !existing)) return null;
  return (
    <section aria-label={L("أسطول شركاء سُفرة", "Sufra partner fleet")} className="rounded-2xl border border-line p-3">
      <p className="mb-2 flex items-center gap-2 text-[14px] font-semibold"><Handshake className="size-4" />{L("أو ابعته مع شريك من سُفرة", "Or send it with a Sufra partner")}</p>
      {existing ? (
        <p className="text-[13.5px]">{L(`اتحجز (${existing.code}) — الوصول`, `Booked (${existing.code}) — arrives`)} <span className="num">{hm(sdata(existing).eta)}</span></p>
      ) : (
        <ul className="grid gap-1.5">
          {quotes.map((q) => (
            <li key={q.carrierId}>
              <Button variant="ghost" block className="justify-between" loading={busy === q.carrierId} disabled={!!busy}
                onClick={async () => {
                  setBusy(q.carrierId);
                  try {
                    const row = await requestPartnerDelivery(db, input, q, { carriers, terms: live.data.filter((d) => d.kind === "terms"), acceptances: live.data.filter((d) => d.kind === "acceptance"), settings, actor });
                    toast({ title: L(`اتبعت مع ${loc(q.carrierName)} (${row.code})`, `Sent with ${loc(q.carrierName)} (${row.code})`), tone: "success" });
                    onBooked?.();
                  } catch (e) { toast({ title: String((e as Error).message), tone: "error" }); } finally { setBusy(null); }
                }}>
                <span className="flex items-center gap-2"><span className="font-semibold">{loc(q.carrierName)}</span><Badge size="sm" tone="neutral"><Star className="me-0.5 inline size-3 text-brass" />{q.rating.toFixed(1)}</Badge></span>
                <span className="num text-[13px] text-muted">{Math.round(q.etaHours * 60)}′ · {money(q.total)}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The one-liner the restaurant's assign dialog renders: builds the input from the delivery module's order view and the
 * branch the order belongs to (its location comes from the delivery settings' origin for that branch).
 */
export function DeliveryPartnerBox({ v, origin, onBooked }: { v: OrderViewLike | null | undefined; origin: { lat: number; lng: number }; onBooked?: () => void }) {
  const { restaurant, branches, staff, user } = useSession();
  if (!v || !v.to || v.order.mode !== "delivery") return null;
  const branch = branches.find((b) => b.id === v.order.branchId) ?? null;
  const UNITS = major(1);
  const input: CustomerOrderInput = {
    orderId: v.order.id, orderNumber: v.order.number, restaurant: { id: restaurant?.id ?? v.order.restaurantId, name: restaurant?.name?.ar ?? "" },
    branch: { id: v.order.branchId, lat: origin.lat, lng: origin.lng, name: branch?.name.ar ?? restaurant?.name?.ar ?? "", address: branch?.address.ar ?? "", phone: branch?.phone ?? "" },
    door: { lat: v.to.lat, lng: v.to.lng, address: v.order.delivery?.address ?? "", name: v.customer?.name ?? `#${v.order.number}`, phone: v.customer?.phone ?? "" },
    valueEgp: (v.check?.total ?? 0) / UNITS, codEgp: v.due / UNITS, readyAt: new Date(Date.now() + 10 * 60_000),
  };
  return <PartnerFleetOffers input={input} actor={{ id: staff?.id ?? user?.id ?? null, name: staff?.name ?? "" }} onBooked={onBooked} />;
}
/** the fields of src/modules/delivery/useDelivery.ts OrderView this adapter reads */
export interface OrderViewLike {
  order: { id: string; number: number; branchId: string; restaurantId: string; mode: string; delivery: { address: string } | null };
  customer: { name: string; phone: string } | null;
  check: { total: Units } | null;
  to: { lat: number; lng: number } | null;
  due: Units;
}
