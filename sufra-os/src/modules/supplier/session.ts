/**
 * The supplier workspace's own sign-in (email + PIN), separate from restaurant staff sessions. The signed-in supplier user
 * id is kept in localStorage; every write goes through ../market/ops with a SupplierActor whose role gates it
 * (owner / sales / warehouse / driver). With Supabase the PIN is checked by `market_supplier_pin_ok()` (0111_market.sql)
 * and the session is a Supabase Auth user linked by market_supplier_users.user_id.
 */
import { applyTrust } from "@/modules/market/lib/trust";
import { marketPartner } from "@/modules/market/hooks";
import { subscribeTrust, trustTick } from "@/modules/market/partnersBridge";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useLive, useRepo } from "@/data/hooks";
import type { Repo } from "@/data/repo";
import type { CollectionName } from "@/data/types";
import type { MarketSupplier, MarketSupplierUser } from "@/data/marketTypes";
import type { SupplierActor } from "@/modules/market/ops";
import { checkSupplierPin } from "./pin";

const KEY = "sufra-os.supplierSession";
const listeners = new Set<() => void>();
const readId = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
let current = readId();
function setId(id: string | null) {
  current = id;
  try { if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY); } catch { /* private mode */ }
  listeners.forEach((l) => l());
}

/** failed attempts per email (5 → 5 minutes lock), in memory for the tab */
const fails = new Map<string, { n: number; until: number }>();

type Rpc = { rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }> };
/** the Supabase client behind the repo (cloud mode only) */
export const supplierRpc = (repo: Repo): Rpc | null => (repo.kind === "supabase" ? (repo as unknown as { client?: Rpc }).client ?? null : null);

type RowWatcher = { watchRows?: (cols: CollectionName[], column: string, value: string) => () => void };

/**
 * Supplier-side realtime (cloud only): the supplier's own rows by `supplier_id=eq.<id>` plus open RFQs (RLS narrows those to
 * the ones that match the supplier). The workspace never joins a restaurant channel. Local demo needs nothing.
 */
export function useSupplierRealtime(supplierId: string | null | undefined) {
  const repo = useRepo();
  useEffect(() => {
    const w = repo as unknown as RowWatcher;
    if (repo.kind !== "supabase" || !supplierId || typeof w.watchRows !== "function") return;
    const offs = [
      w.watchRows(["marketOrders", "marketBids", "marketDisputes", "marketProducts", "marketPriceLists", "marketSupplierUsers"], "supplier_id", supplierId),
      w.watchRows(["marketSuppliers"], "id", supplierId),
      w.watchRows(["marketRfqs"], "status", "open"),
    ];
    return () => offs.forEach((off) => off());
  }, [repo, supplierId]);
}

/**
 * Cloud (Supabase): the supplier user signs in to Supabase Auth with email + password (once per device), then the PIN is
 * checked on the server by `market_supplier_pin_ok` (bcrypt, 5 misses → 5 min lock). Local demo: checked here.
 */
async function cloudSignIn(repo: Repo, rpc: Rpc, e: string, pin: string, password?: string): Promise<MarketSupplierUser> {
  const me = await repo.auth.current();
  if (!me || me.email.toLowerCase() !== e) {
    if (!password) throw new Error("needs_password");
    await repo.auth.signInWithPassword(e, password);
  }
  // RLS returns only the signed-in user's own supplier rows
  const u = (await repo.list("marketSupplierUsers")).find((x) => x.email.toLowerCase() === e && x.active);
  if (!u) throw new Error("الحساب ده مش مربوط بمورد");
  const { data, error } = await rpc.rpc("market_supplier_pin_ok", { p_supplier_user: u.id, p_pin: pin });
  if (error) throw new Error(/pin_locked/.test(error.message) ? "محاولات كتير — استنى 5 دقايق" : error.message);
  if (data !== true) throw new Error("الإيميل أو الرقم السري غلط");
  setId(u.id);
  return u;
}

export async function supplierSignIn(repo: Repo, email: string, pin: string, password?: string): Promise<MarketSupplierUser> {
  const e = email.trim().toLowerCase();
  const rpc = supplierRpc(repo);
  if (rpc) return cloudSignIn(repo, rpc, e, pin, password);
  const f = fails.get(e);
  if (f && f.until > Date.now()) throw new Error("محاولات كتير — استنى 5 دقايق");
  const users = await repo.list("marketSupplierUsers");
  const u = users.find((x) => x.email.toLowerCase() === e && x.active);
  if (!u || !checkSupplierPin(u.id, pin, u.pinHash)) {
    const n = (f?.n ?? 0) + 1;
    fails.set(e, { n, until: n >= 5 ? Date.now() + 5 * 60_000 : 0 });
    throw new Error("الإيميل أو الرقم السري غلط");
  }
  fails.delete(e);
  setId(u.id);
  return u;
}
export const supplierSignOut = () => setId(null);
export const supplierSignInAs = (id: string) => setId(id);

export function useSupplierSession(): { status: "out" | "loading" | "in"; user: MarketSupplierUser | null; supplier: MarketSupplier | null; actor: SupplierActor | null } {
  const id = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => current);
  const users = useLive("marketSupplierUsers", { where: { id: id ?? "-" } }, { unscoped: true, enabled: !!id });
  const user = users.data[0] ?? null;
  const sups = useLive("marketSuppliers", { where: { id: user?.supplierId ?? "-" } }, { unscoped: true, enabled: !!user });
  const trustV = useSyncExternalStore(subscribeTrust, trustTick, trustTick);
  // Partners & Trust: a supplier Partners suspended reads as "suspended" here too (no RFQs, no bids)
  const supplier = useMemo(() => (sups.data[0] ? applyTrust([sups.data[0]], (sid) => marketPartner().standing(sid))[0] : null), [sups.data, trustV]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => {
    if (!id) return { status: "out" as const, user: null, supplier: null, actor: null };
    if (!user || !supplier) return { status: (users.loading || sups.loading ? "loading" : "out") as "loading" | "out", user, supplier, actor: null };
    return { status: "in" as const, user, supplier, actor: { supplierId: supplier.id, userId: user.id, name: user.name, role: user.role } };
  }, [id, user, supplier, users.loading, sups.loading]);
}
