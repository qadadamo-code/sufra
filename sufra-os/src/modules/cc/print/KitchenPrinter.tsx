/**
 * طابعة المطبخ (Saqr 2026-11-25): on a device marked as one of the system's printers, and while the kitchen printer
 * is switched on, every line the cashier sends to the kitchen whose menu category goes to this printer prints here as
 * a kitchen ticket (one per order). Lines sent before the device opened are not printed again.
 * Chrome started with --kiosk-printing prints without the dialog.
 */
import { modPrint } from "@/lib/modCount";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { OrderItem } from "@/data/types";
import { printNode } from "@/lib/receipt";
import { useChannelName } from "@/modules/pos/channelName";
import { listsOf } from "../lib";
import { KitchenTicketView, type KitchenTicketData } from "./KitchenTicket";
import { devicePrinter, kitchenRoutes, printOf } from "./setup";
import { lineOf, needsVoidSlip, sendAlert, voidAlert } from "./alerts";

const DONE_KEY = "westeros.printer.done";
const loadDone = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(DONE_KEY) ?? "{}");
  } catch {
    return {};
  }
};

export function KitchenPrinter() {
  const settings = useLive("mfgSettings").data[0];
  const { branchId } = useSession();
  const setup = printOf(listsOf(settings), branchId);
  const [mine, setMine] = useState(devicePrinter());
  useEffect(() => {
    const f = () => setMine(devicePrinter());
    window.addEventListener("westeros-printer", f);
    window.addEventListener("storage", f);
    return () => (window.removeEventListener("westeros-printer", f), window.removeEventListener("storage", f));
  }, []);
  const printer = setup.printers.find((p) => p.id === mine);
  // with the print station on, the station prints the kitchen tickets (no double tickets)
  if (!setup.kitchenPrint || !printer || setup.stationOn) return null;
  return <Run printerId={printer.id} />;
}

function Run({ printerId }: { printerId: string }) {
  const settings = useLive("mfgSettings").data[0];
  const { branchId } = useSession();
  const setup = printOf(listsOf(settings), branchId);
  const printer = setup.printers.find((p) => p.id === printerId)!;
  const since = useMemo(() => new Date(Date.now() - 60_000).toISOString(), []);
  const startedAt = useRef(Date.now());
  const items = useLive("orderItems", { gte: { firedAt: since } }).data;
  const orders = useLive("orders", { gte: { createdAt: new Date(Date.now() - 24 * 3600_000).toISOString() } }).data;
  const menu = useLive("menuItems").data;
  const tables = useLive("tables").data;
  const customers = useLive("customers").data;
  const members = useLive("memberships").data;
  const chName = useChannelName();
  const queue = useRef(Promise.resolve());
  const db = useDb();
  const voided = useLive("orderItems", { where: { status: "void" }, gte: { updatedAt: since } }).data;

  useEffect(() => {
    const done = loadDone();
    const catOf = new Map(menu.map((m) => [m.id, m.categoryId]));
    const fresh = items
      .filter((i) => i.firedAt && i.status !== "void" && Date.parse(i.firedAt) >= startedAt.current - 5_000 && orders.find((o) => o.id === i.orderId)?.branchId === branchId)
      .flatMap((i) => kitchenRoutes(setup, catOf, i).filter((r) => r.pid === printerId).map((r) => r.line))
      .filter((i) => !done[`${i.id}@${i.firedAt}`]);
    if (!fresh.length) return;
    const now = Date.now();
    for (const i of fresh) done[`${i.id}@${i.firedAt}`] = now;
    // keep a day of printed lines
    for (const [k, t] of Object.entries(done)) if (now - t > 24 * 3600_000) delete done[k];
    try {
      localStorage.setItem(DONE_KEY, JSON.stringify(done));
    } catch {
      /* private mode */
    }
    const byOrder = new Map<string, OrderItem[]>();
    for (const i of fresh) byOrder.set(i.orderId, [...(byOrder.get(i.orderId) ?? []), i]);
    for (const [orderId, lines] of byOrder) {
      const o = orders.find((x) => x.id === orderId);
      const base: KitchenTicketData = {
        number: o?.number ?? "—",
        channel: chName(o),
        pager: o?.pager ?? null,
        table: o?.tableIds.length ? o.tableIds.map((t) => tables.find((x) => x.id === t)?.label ?? "?").join("+") : null,
        customer: o?.customerId ? customers.find((c) => c.id === o.customerId)?.name ?? null : null,
        cashier: o?.waiterId ? members.find((m) => m.id === o.waiterId)?.name ?? null : null,
        at: lines[0].firedAt ?? new Date().toISOString(),
        printer: printer.name,
        note: o?.note || null,
          appCode: o?.externalRef ?? null,
        lines: lines.map((l) => ({ qty: l.qty, name: l.name.ar || l.name.en, modifiers: modPrint(l.modifiers, l.qty, (m) => m.name.ar || m.name.en), notes: l.notes, toGo: l.toGo })),
      };
      queue.current = queue.current
        .then(async () => {
          // «إضافة» / «تعديل» when the order was already in the kitchen (Saqr 2026-12-04)
          const all = await db.list("orderItems", { where: { orderId } }).catch(() => []);
          const alert = sendAlert(all, lines, lines[0].firedAt ?? new Date().toISOString(), (i) => kitchenRoutes(setup, catOf, i).some((r) => r.pid === printerId));
          await printNode(<KitchenTicketView data={{ ...base, alert }} design={setup.kitchen} paper={printer.paper} />, printer.paper);
        })
        .catch(() => undefined);
    }
  }, [items]); // eslint-disable-line react-hooks/exhaustive-deps

  // إلغاء after the kitchen got it (Saqr 2026-12-04): one slip per order on this printer
  useEffect(() => {
    const done = loadDone();
    const catOf = new Map(menu.map((m) => [m.id, m.categoryId]));
    const fresh = voided
      .filter((i) => needsVoidSlip(i) && Date.parse(i.updatedAt) >= startedAt.current - 5_000 && orders.find((o) => o.id === i.orderId)?.branchId === branchId)
      .flatMap((i) => kitchenRoutes(setup, catOf, i).filter((r) => r.pid === printerId).map((r) => r.line))
      .filter((i) => !done[`v:${i.id}`]);
    if (!fresh.length) return;
    const now = Date.now();
    for (const i of fresh) done[`v:${i.id}`] = now;
    try {
      localStorage.setItem(DONE_KEY, JSON.stringify(done));
    } catch {
      /* private mode */
    }
    const byOrder = new Map<string, OrderItem[]>();
    for (const i of fresh) byOrder.set(i.orderId, [...(byOrder.get(i.orderId) ?? []), i]);
    for (const [orderId, lines] of byOrder) {
      const o = orders.find((x) => x.id === orderId);
      queue.current = queue.current
        .then(async () => {
          await new Promise((r) => setTimeout(r, 2000)); // the rest of a cancelled order arrives line by line
          const all = await db.list("orderItems", { where: { orderId } }).catch(() => []);
          const by = lines.find((l) => l.voidedBy)?.voidedBy;
          const data: KitchenTicketData = {
            number: o?.number ?? "—",
            channel: chName(o),
            pager: o?.pager ?? null,
            table: o?.tableIds.length ? o.tableIds.map((t) => tables.find((x) => x.id === t)?.label ?? "?").join("+") : null,
            customer: o?.customerId ? customers.find((c) => c.id === o.customerId)?.name ?? null : null,
            cashier: null,
            at: new Date().toISOString(),
            printer: printer.name,
            note: null,
            appCode: o?.externalRef ?? null,
            lines: lines.map(lineOf),
            alert: voidAlert(all, lines, o?.status === "void", by ? members.find((m) => m.id === by)?.name ?? null : null),
          };
          await printNode(<KitchenTicketView data={data} design={setup.kitchen} paper={printer.paper} />, printer.paper);
        })
        .catch(() => undefined);
    }
  }, [voided]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
