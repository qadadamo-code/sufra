/**
 * Live logistics data for the screens, cut to what the viewer may see:
 *   platform   everything (platform admin)
 *   carrier    the carrier(s) whose team the signed-in person is on, and only their shipments / money
 *   restaurant shipments to this restaurant (any branch), its disputes and freight
 *   supplier   a supplier's shipments (the supplier portal and the demo "view as")
 * The database enforces the same cut (supabase/migrations/0115_logistics.sql); this only shapes the screens.
 */
import { useMemo, useState } from "react";
import { useLive } from "@/data/hooks";
import { useSession } from "@/auth/session";
import type { LgxDoc } from "@/data/logisticsTypes";
import { loadJSON, saveJSON } from "@/lib/storage";
import { DEFAULT_ZONES, type Zone } from "./lib/zones";
import { withDefaults, num, type LogisticsSettings } from "./lib/settings";
import { scorecard, type Scorecard } from "./lib/scorecard";
import { cdata, ddata, edata, sdata, statsFrom, tdata } from "./ops";

export type Perspective = "platform" | "carrier" | "restaurant" | "supplier";
const VIEW_KEY = "sufra.lgx.viewAs";

export interface LgxView {
  loading: boolean;
  perspective: Perspective;
  /** the party the screens are cut to (carrier / supplier / restaurant id), null for the platform */
  partyId: string | null;
  canSwitch: boolean;
  setView: (p: Perspective, partyId?: string | null) => void;
  all: LgxDoc[];
  settings: LogisticsSettings;
  settingsRow: LgxDoc | null;
  zones: Zone[];
  carriers: LgxDoc[];
  terms: LgxDoc[];
  acceptances: LgxDoc[];
  shipments: LgxDoc[];
  disputes: LgxDoc[];
  entries: LgxDoc[];
  statements: LgxDoc[];
  routes: LgxDoc[];
  backhauls: LgxDoc[];
  cards: Map<string, Scorecard>;
  stats: ReturnType<typeof statsFrom>;
  /** suppliers seen on shipments (for pickers and the demo view-as) */
  suppliers: { id: string; name: string }[];
  carrierById: Map<string, LgxDoc>;
  myCarrierIds: string[];
}

export function useLgx(): LgxView {
  const { role, staff, restaurant, can } = useSession();
  const live = useLive("lgxDocs");
  const all = live.data;
  const isPlatform = role === "platform_admin";
  const isCarrier = role === "carrier";
  // owners / managers may look at the screens as a supplier or the platform in the demo
  const canSwitch = isPlatform || (can("settings.edit") && !isCarrier);
  const [view, setViewState] = useState<{ p: Perspective; id: string | null }>(() => loadJSON(VIEW_KEY, { p: isPlatform ? "platform" : "restaurant", id: null } as { p: Perspective; id: string | null }));
  const setView = (p: Perspective, id: string | null = null) => {
    const v = { p, id };
    setViewState(v);
    saveJSON(VIEW_KEY, v);
  };

  return useMemo(() => {
    const by = (k: string) => all.filter((d) => d.kind === k);
    const settingsRow = by("settings")[0] ?? null;
    const settings = withDefaults(settingsRow?.data);
    const zoneRows = by("zone");
    const zones: Zone[] = zoneRows.length ? zoneRows.map((z) => ({ id: z.code, ...(z.data as unknown as Omit<Zone, "id">) })) : DEFAULT_ZONES;
    const carriersAll = by("carrier");
    const myCarrierIds = staff ? carriersAll.filter((c) => cdata(c).memberIds.includes(staff.id)).map((c) => c.id) : [];
    const suppliersMap = new Map<string, string>();
    for (const s of by("shipment")) {
      const d = sdata(s);
      if (d.supplier.kind === "supplier") suppliersMap.set(d.supplier.id, d.supplier.name ?? "");
    }
    const suppliers = [...suppliersMap].map(([id, name]) => ({ id, name }));

    let perspective: Perspective = isPlatform ? "platform" : isCarrier ? "carrier" : "restaurant";
    let partyId: string | null = isCarrier ? myCarrierIds[0] ?? "—" : isPlatform ? null : restaurant?.id ?? null;
    if (canSwitch && !isCarrier) {
      perspective = view.p === "carrier" ? "platform" : view.p;
      partyId = perspective === "platform" ? null : perspective === "supplier" ? view.id ?? suppliers[0]?.id ?? null : restaurant?.id ?? null;
    }

    const mineCarrier = (d: LgxDoc) => !!d.carrierId && myCarrierIds.includes(d.carrierId);
    const visible = (d: LgxDoc): boolean => {
      if (perspective === "platform") return true;
      if (perspective === "carrier") return mineCarrier(d);
      if (perspective === "supplier") return d.supplierId === partyId;
      return d.buyerId === partyId;
    };
    const shipments = by("shipment").filter(visible).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const shipIds = new Set(shipments.map((s) => s.id));
    const disputes = by("dispute").filter((d) => visible(d) || shipIds.has(ddata(d).shipmentId));
    const entries = by("entry").filter((e) => {
      if (perspective === "platform") return true;
      const x = edata(e);
      const ids = perspective === "carrier" ? myCarrierIds : [partyId];
      return ids.includes(x.from.id) || ids.includes(x.to.id);
    });
    const statements = by("statement").filter((s) => perspective === "platform" || (perspective === "carrier" && mineCarrier(s)));
    const carrierFix = perspective === "carrier" ? carriersAll.filter((c) => myCarrierIds.includes(c.id)) : carriersAll;
    const terms = by("terms");
    const acceptances = by("acceptance");
    const routes = by("route").filter((r) => perspective === "platform" || (perspective === "supplier" && r.supplierId === partyId) || (perspective === "carrier" && mineCarrier(r)));
    const backhauls = by("backhaul");

    const now = Date.now();
    const allShip = by("shipment");
    const allDisp = by("dispute");
    const grace = 15;
    const cards = new Map<string, Scorecard>();
    const shipRows = allShip.map((x) => ({ carrierId: x.carrierId, createdAt: x.createdAt, status: x.status, data: sdata(x) }));
    const dispRows = allDisp.map((x) => ({ status: x.status, data: ddata(x) }));
    const platformTerms = terms.find((t) => t.status === "published" && !tdata(t).carrierId);
    const chilledMaxC = platformTerms ? tdata(platformTerms).temperature.chilledMaxC : 5;
    for (const c of carriersAll) cards.set(c.id, scorecard(c.id, shipRows, dispRows, cdata(c).rating, { days: num(settings, "carriers.scoreDays"), now, graceMin: grace, chilledMaxC }));
    return {
      loading: live.loading, perspective, partyId, canSwitch, setView, all, settings, settingsRow, zones,
      carriers: carrierFix, terms, acceptances, shipments, disputes, entries, statements, routes, backhauls, cards,
      stats: statsFrom(cards, carriersAll), suppliers, carrierById: new Map(carriersAll.map((c) => [c.id, c])), myCarrierIds,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, live.loading, isPlatform, isCarrier, staff?.id, restaurant?.id, canSwitch, view.p, view.id]);
}
