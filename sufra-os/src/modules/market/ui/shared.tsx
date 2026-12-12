/**
 * Shared state and small pieces of the restaurant side of السوق: the market data the branch can see, the branch context
 * (point, area, purchasing rule), the finance actor, the cart (kept per restaurant in localStorage) and labels.
 */
import { readState } from "@/modules/cc/branches/api";
import { useMemo, useSyncExternalStore, type ReactNode } from "react";
import { Apple, Beef, Coffee, Croissant, Drumstick, Droplets, Milk, Package, Soup, SprayCan, Wheat } from "lucide-react";
import { useSession } from "@/auth/session";
import { useLive } from "@/data/hooks";
import type { BranchPurchaseRule, MarketCategory, MarketOrderStatus } from "@/data/marketTypes";
import type { Localized } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { formatMoney, type Units } from "@/lib/money";
import { Badge } from "@/ui";
import type { Actor } from "@/modules/cc/finance/journalOps";
import type { BranchCtx } from "../ops";
import { STATUS_LABEL } from "../lib/orders";
import type { CartLine } from "../lib/cart";
import { areaById } from "../lib/geo";
import { applyTrust, tierTone } from "../lib/trust";
import { marketPartner } from "../hooks";
import { subscribeTrust, trustTick } from "../partnersBridge";

export const CATEGORY: Record<MarketCategory, { label: Localized; icon: typeof Apple }> = {
  poultry: { label: { ar: "دواجن", en: "Poultry" }, icon: Drumstick },
  meat: { label: { ar: "لحوم", en: "Meat" }, icon: Beef },
  produce: { label: { ar: "خضار وفاكهة", en: "Produce" }, icon: Apple },
  dairy: { label: { ar: "ألبان", en: "Dairy" }, icon: Milk },
  spices: { label: { ar: "توابل وعطارة", en: "Spices" }, icon: Soup },
  dry: { label: { ar: "بقالة جافة", en: "Dry goods" }, icon: Wheat },
  bakery: { label: { ar: "مخبوزات", en: "Bakery" }, icon: Croissant },
  packaging: { label: { ar: "تغليف", en: "Packaging" }, icon: Package },
  cleaning: { label: { ar: "منظفات", en: "Cleaning" }, icon: SprayCan },
  beverages: { label: { ar: "مشروبات", en: "Beverages" }, icon: Coffee },
  oils: { label: { ar: "زيوت وسمن", en: "Oils & ghee" }, icon: Droplets },
};
export const CATEGORIES = Object.keys(CATEGORY) as MarketCategory[];

/** Cairo centre — used only when a branch has no purchasing rule (and so no map point) yet */
const FALLBACK = { point: { lat: 30.0444, lng: 31.2357 }, area: "downtown" };

export function useMoney() {
  const { lang } = useT();
  return (u: Units, whole = false) => formatMoney(u, { lang, whole, compact: !whole });
}

export function StatusBadge({ status }: { status: MarketOrderStatus }) {
  const { L } = useT();
  const s = STATUS_LABEL[status];
  return <Badge tone={s.tone} dot>{L(s.ar, s.en)}</Badge>;
}

export function CategoryIcon({ c, className = "size-5" }: { c: MarketCategory; className?: string }) {
  const I = CATEGORY[c]?.icon ?? Package;
  return <I className={className} aria-hidden />;
}

/** The finance actor (journal approval follows the purchasing permission). */
export function useActor(): Actor {
  const { staff, can } = useSession();
  return { id: staff?.id ?? null, name: staff?.name ?? "—", canApprove: can("purchasing.manage") };
}

/** Everything the restaurant side reads, for the current branch. */
export function useMarket() {
  const { restaurant, branches, branchId } = useSession();
  const products = useLive("marketProducts", undefined, { unscoped: true }).data;
  const lists = useLive("marketPriceLists", { where: { restaurantId: restaurant?.id ?? "-" } }, { unscoped: true }).data;
  const rules = useLive("branchPurchaseRules").data;
  // the Branches team's rows: approval chains, budgets, source nodes, branch locations (src/modules/cc/branches/api.ts)
  const branchDocs = useLive("branchDocs").data;
  const sourcing = useMemo(() => readState(branchDocs), [branchDocs]);
  const prefsRow = useLive("marketPrefs").data[0] ?? null;
  const settings = useLive("marketSettings", undefined, { unscoped: true }).data[0] ?? null;
  const raw = useLive("marketSuppliers", undefined, { unscoped: true }).data;
  const trustV = useSyncExternalStore(subscribeTrust, trustTick, trustTick);
  // Partners & Trust: suspended / banned suppliers drop out of the catalogue, RFQs and ranking
  const suppliers = useMemo(() => applyTrust(raw, (id) => marketPartner().standing(id)), [raw, trustV]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => {
    const rule: BranchPurchaseRule | null = rules.find((r) => r.branchId === branchId) ?? null;
    const branch = branches.find((b) => b.id === branchId) ?? branches[0] ?? null;
    const point = rule?.point ?? FALLBACK.point;
    const area = rule?.area ?? FALLBACK.area;
    const ctx: BranchCtx = { branchId: branch?.id ?? "", branchName: branch?.name.ar ?? "", restaurantName: restaurant?.name.ar ?? "", point, rule, sourcing };
    const supplierOf = (id: string) => suppliers.find((s) => s.id === id);
    const trustOf = (id: string) => marketPartner().standing(id);
    const branchName = (id: string) => branches.find((b) => b.id === id)?.name ?? { ar: "—", en: "—" };
    return { suppliers, products, lists, rules, rule, branch, branches, point, area, areaName: areaById(area)?.name ?? null, ctx, sourcing, prefs: prefsRow?.values ?? {}, prefsRow, settings, supplierOf, trustOf, branchName, trustV };
  }, [trustV, suppliers, products, lists, rules, sourcing, prefsRow, settings, branches, branchId, restaurant]);
}
export type MarketData = ReturnType<typeof useMarket>;

/* ── the cart (per restaurant, survives reloads; one cart, split per supplier at checkout) ── */

const listeners = new Set<() => void>();
const cache = new Map<string, CartLine[]>();
const keyOf = (rid: string) => `sufra-os.marketCart:${rid}`;
function read(rid: string): CartLine[] {
  if (cache.has(rid)) return cache.get(rid)!;
  let v: CartLine[] = [];
  try { v = JSON.parse(localStorage.getItem(keyOf(rid)) ?? "[]") as CartLine[]; } catch { v = []; }
  cache.set(rid, v);
  return v;
}
function write(rid: string, v: CartLine[]) {
  cache.set(rid, v);
  try { localStorage.setItem(keyOf(rid), JSON.stringify(v)); } catch { /* private mode */ }
  listeners.forEach((l) => l());
}
export function useCart() {
  const { restaurant } = useSession();
  const rid = restaurant?.id ?? "-";
  const lines = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => read(rid));
  return useMemo(() => ({
    lines,
    count: lines.reduce((a, l) => a + l.qty, 0),
    qtyOf: (productId: string, packId: string) => lines.find((l) => l.productId === productId && l.packId === packId)?.qty ?? 0,
    set(productId: string, packId: string, qty: number) {
      const rest = lines.filter((l) => !(l.productId === productId && l.packId === packId));
      write(rid, qty > 0 ? [...rest, { productId, packId, qty }] : rest);
    },
    add(productId: string, packId: string, qty: number) {
      const cur = lines.find((l) => l.productId === productId && l.packId === packId)?.qty ?? 0;
      this.set(productId, packId, cur + qty);
    },
    addMany(xs: CartLine[]) {
      let next = [...lines];
      for (const x of xs) {
        const i = next.findIndex((l) => l.productId === x.productId && l.packId === x.packId);
        if (i >= 0) next[i] = { ...next[i], qty: next[i].qty + x.qty };
        else next = [...next, x];
      }
      write(rid, next);
    },
    removeSupplier(productIds: string[]) { write(rid, lines.filter((l) => !productIds.includes(l.productId))); },
    clear() { write(rid, []); },
  }), [lines, rid]);
}

export function Pill({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "ok" | "warn" | "danger" | "info" }) {
  return <Badge tone={tone} size="sm">{children}</Badge>;
}

export const dt = (iso: string | null | undefined, lang: "ar" | "en") =>
  iso ? new Date(iso).toLocaleString(lang === "ar" ? "ar-EG" : "en-GB", { timeZone: "Africa/Cairo", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
export const dayStr = (iso: string | null | undefined, lang: "ar" | "en") =>
  iso ? new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString(lang === "ar" ? "ar-EG" : "en-GB", { timeZone: "Africa/Cairo", weekday: "short", day: "numeric", month: "short" }) : "—";

/** − qty + stepper (packs) */
export function Stepper({ value, onChange, min = 0, label }: { value: number; onChange: (n: number) => void; min?: number; label: string }) {
  return (
    <div className="inline-flex h-9 items-center rounded-xl border border-line bg-surface" role="group" aria-label={label}>
      <button type="button" className="grid h-9 w-9 place-items-center text-lg font-bold text-muted hover:text-ink disabled:opacity-40" onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} aria-label="−">−</button>
      <input className="num h-9 w-12 bg-transparent text-center text-[14px] font-semibold outline-none" inputMode="numeric" value={value} aria-label={label} onChange={(e) => onChange(Math.max(min, Math.floor(Number(e.target.value.replace(/[^\d]/g, "")) || 0)))} />
      <button type="button" className="grid h-9 w-9 place-items-center text-lg font-bold text-muted hover:text-ink" onClick={() => onChange(value + 1)} aria-label="+">+</button>
    </div>
  );
}

/** human error text from the market's / finance's thrown errors */
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Partners tier badge (gold / approved / probation); nothing for suppliers Partners doesn't know yet */
export function TierBadge({ supplierId }: { supplierId: string }) {
  const { loc } = useT();
  useSyncExternalStore(subscribeTrust, trustTick, trustTick);
  const t = marketPartner().standing(supplierId);
  if (!t.tier || !t.tierLabel) return null;
  return <Badge size="sm" tone={tierTone(t.tier)}>{loc(t.tierLabel)}</Badge>;
}
