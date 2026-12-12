/** Data every POS screen needs, live. */
import { DRIVER } from "@/modules/cc/finance/delivery";
import { listsOf } from "@/modules/cc/lib";
import { channelFor, taxFor } from "@/data/channels";
import { useMemo, useRef } from "react";
import { useDb, useLive } from "@/data/hooks";
import { useBranch, useSession } from "@/auth/session";
import type { Check, Customer, Membership, Order, Payment, Receipt, Settings } from "@/data/types";
import { buildReceiptModel, freezeBill, type ReceiptModel, type ReceiptSource } from "@/lib/receipt";
import { priceItems } from "@/data/pricing";
import type { OrderItem } from "@/data/types";
import { deviceCode } from "./sale";
import { mainBranchOf, onMenuOf } from "@/modules/cc/menu/menuBranch";
import { receiptZatca } from "@/lib/zatca/receipt";
import type { ZatcaInvoiceRow } from "@/lib/zatca/model";

export function useMenu() {
  // منيو منفصل لكل فرع: the cashier sells its own branch's menu
  const { branchId } = useSession();
  const branchRows = useLive("branches").data;
  const main = mainBranchOf(branchRows);
  const on = onMenuOf(branchId, main);
  const catsAll = useLive("menuCategories", { where: { active: true }, orderBy: [{ field: "sort" }] }).data;
  const allRows = useLive("menuItems", { where: { active: true }, orderBy: [{ field: "sort" }] }).data;
  const cats = useMemo(() => catsAll.filter(on), [catsAll, branchId, main]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = useMemo(() => allRows.filter(on), [allRows, branchId, main]); // eslint-disable-line react-hooks/exhaustive-deps
  // a hidden category hides all its items from the cashier, in "الكل" and in search too
  const items = useMemo(() => {
    const shown = new Set(cats.map((c) => c.id));
    return all.filter((i) => shown.has(i.categoryId));
  }, [all, cats]);
  const groupsAll = useLive("modifierGroups", { orderBy: [{ field: "sort" }] }).data;
  const modsAll = useLive("modifiers", { orderBy: [{ field: "sort" }] }).data;
  // مجموعة خيارات مخفية: بتختفي من كل الأصناف المربوطة بيها في الكاشير
  const offGroups = listsOf(useLive("mfgSettings").data[0]).offGroups;
  const groups = useMemo(() => { const off = new Set(offGroups ?? []); return groupsAll.filter((g) => on(g) && !off.has(g.id)); }, [groupsAll, branchId, main, offGroups]); // eslint-disable-line react-hooks/exhaustive-deps
  const mods = useMemo(() => { const ids = new Set(groups.map((g) => g.id)); return modsAll.filter((m) => ids.has(m.groupId)); }, [modsAll, groups]);
  return { cats, items, groups, mods };
}

export function useSettings(): Settings | null {
  return useLive("settings").data[0] ?? null;
}

export function useShift() {
  const device = deviceCode();
  const { branchId } = useSession();
  const live = useLive("shifts", { where: { device, status: "open", ...(branchId ? { branchId } : {}) } });
  return { device, shift: live.data[0] ?? null, loading: live.loading };
}

export function useStaffNames() {
  const staff = useLive("memberships").data;
  return useMemo(() => new Map<string, Membership>(staff.map((m) => [m.id, m])), [staff]);
}

/** Everything a receipt shows, from a receipt row (reprint) or a live check (pre-bill). */
/**
 * known = the customers the screen already has (the cashier loads only the ones on its open orders);
 * without it every customer is loaded. A closed order's customer is read on demand with need().
 */
export function useReceiptSourceBuilder(known?: Customer[]) {
  const db = useDb();
  const extra = useRef(new Map<string, Customer>());
  const settings = useSettings();
  const { restaurant } = useSession();
  const branch = useBranch();
  const staff = useStaffNames();
  const tables = useLive("tables").data;
  const allCustomers = useLive("customers", undefined, { enabled: !known }).data;
  const customers = known ?? allCustomers;
  const zatcaDocs = useLive("zatcaInvoices").data; // KSA only (empty elsewhere)
  const drivers = useLive("finDocs", { where: { kind: DRIVER } }).data; // الطيارين (المندوبين) live in finDocs
  return useMemo(() => {
    if (!settings || !restaurant) return null;
    const base = (check: Check, orders: Order[]) => {
      const order = orders[0];
      const cid = check.customerId ?? order?.customerId;
      const cust = customers.find((c) => c.id === cid) ?? (cid ? extra.current.get(cid) : undefined);
      return {
        tax: settings.tax,
        invoice: settings.invoice,
        restaurant: { name: restaurant.name, phone: restaurant.phone, slug: restaurant.slug },
        branch: branch ? { name: branch.name, address: branch.address, phone: branch.phone } : null,
        orderNumber: order?.number ?? null,
        externalRef: order?.externalRef ?? null,
        waiter: order?.waiterId ? (staff.get(order.waiterId)?.name ?? null) : null,
        tableLabels: check.tableIds.map((id) => tables.find((t) => t.id === id)?.label ?? "?"),
        guests: check.guests,
        mode: order?.mode ?? "dine_in",
        pickup: !!order?.pickupAt,
        channelName: channelFor(settings, order)?.name ?? null,
        driver: order?.driverId ? (drivers.find((d) => d.id === order.driverId)?.name ?? null) : null,
        currency: restaurant.currency,
        customer: cust ? { name: cust.name, phone: cust.phone, address: order?.delivery?.address ?? null } : order?.delivery ? { name: "", phone: "", address: order.delivery.address } : null,
      };
    };
    return {
      /** read one customer that isn't on screen (a closed order) before building its receipt */
      async need(id: string | null | undefined) {
        if (!id || customers.some((c) => c.id === id) || extra.current.has(id)) return;
        const c = await db.get("customers", id).catch(() => null);
        if (c) extra.current.set(id, c);
      },
      fromReceipt(r: Receipt, check: Check, orders: Order[], payments: Payment[], original?: Receipt | null, zatca?: ZatcaInvoiceRow | null): ReceiptModel {
        const cash = payments.filter((p) => p.method === "cash" && p.status === "captured");
        const src: ReceiptSource = {
          ...base(check, orders),
          kind: r.kind,
          bill: r.bill,
          receiptNo: r.receiptNo,
          issuedAt: r.issuedAt,
          cashier: r.issuedBy ? (staff.get(r.issuedBy)?.name ?? null) : null,
          payments: r.payments,
          tendered: r.kind === "SC" && cash.length ? cash.reduce((a, p) => a + (p.tendered ?? p.amount), 0) : null,
          change: r.kind === "SC" && cash.length ? cash.reduce((a, p) => a + (p.change ?? 0), 0) : null,
          eta: r.etaUuid && r.etaQr ? { uuid: r.etaUuid, qr: r.etaQr } : null,
          refundOf: original?.receiptNo ?? null,
          zatca: receiptZatca(zatca ?? zatcaDocs.find((z) => z.receiptId === r.id) ?? null, settings),
        };
        return buildReceiptModel(src);
      },
      /** Pre-bill (or a paid check from before receipts existed, e.g. seed data). */
      fromCheck(check: Check, orders: Order[], items: OrderItem[], payments: Payment[], cashierId: string | null): ReceiptModel | null {
        const order = orders[0];
        const { bill } = priceItems(items, { mode: order?.mode ?? "dine_in", tax: taxFor(settings, order), discount: check.discount, deliveryFee: order?.deliveryFee });
        if (!bill) return null;
        const paid = check.status === "paid";
        const caps = payments.filter((p) => p.status === "captured");
        const cash = caps.filter((p) => p.method === "cash");
        return buildReceiptModel({
          ...base(check, orders),
          kind: paid ? "SC" : "prebill",
          bill: freezeBill(bill, items.filter((i) => i.status !== "void")),
          receiptNo: check.receiptNo,
          issuedAt: check.closedAt ?? new Date().toISOString(),
          cashier: cashierId ? (staff.get(cashierId)?.name ?? null) : null,
          payments: paid ? caps.map((p) => ({ method: p.method, amount: p.amount, tip: p.tip })) : [],
          tendered: paid && cash.length ? cash.reduce((a, p) => a + (p.tendered ?? p.amount), 0) : null,
          change: paid && cash.length ? cash.reduce((a, p) => a + (p.change ?? 0), 0) : null,
          eta: null,
        });
      },
    };
  }, [settings, restaurant, branch, staff, tables, customers, zatcaDocs, drivers, db]);
}
