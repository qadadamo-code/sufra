/**
 * رسّام الطباعة (Saqr 2026-11-25: the station runs in the background with no screen). An open cashier screen draws the
 * branch's kitchen tickets (by menu category printers) and the jobs a phone could not draw (iPhone), and saves the bytes
 * in the job; the station program prints them. Several screens may be open: the database gives each ticket to one.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { OrderItem, PrintJob } from "@/data/types";
import { useChannelName } from "@/modules/pos/channelName";
import { listsOf } from "../lib";
import { categoryRank, kitchenRoutes, printOf } from "./setup";
import type { KitchenTicketData } from "./KitchenTicket";
import { clientOf, drawJob, drawsHere, probeDraw } from "./station";
import { lineOf, needsVoidSlip, sendAlert, voidAlert } from "./alerts";

/** lines fired together settle this long before their ticket is drawn (their saves arrive one by one) */
const SETTLE_MS = 2000;
/** tickets claimed once per send from here on (older sends were claimed under the old keys) */
const CLAIM_V2 = "2026-12-03T15:55:00.000Z";

export function usePrintRenderer() {
  const db = useDb();
  const { branchId } = useSession();
  const settings = useLive("mfgSettings").data[0];
  const setup = printOf(listsOf(settings), branchId);
  const on = !!setup.stationOn && !!clientOf(db);
  // a short moving window (the shell stays open all day; the query must not grow)
  const [since, setSince] = useState(() => new Date(Date.now() - 3 * 60_000).toISOString());
  useEffect(() => {
    const t = setInterval(() => setSince(new Date(Date.now() - 3 * 60_000).toISOString()), 5 * 60_000);
    return () => clearInterval(t);
  }, []);
  const [canDraw, setCanDraw] = useState(drawsHere());
  useEffect(() => {
    if (on) void probeDraw().then(setCanDraw);
  }, [on]);
  const kitchenOn = on && !!setup.kitchenPrint && canDraw;
  const dayAgo = useMemo(() => new Date(Date.now() - 24 * 3600_000).toISOString(), [since]); // eslint-disable-line react-hooks/exhaustive-deps
  const items = useLive("orderItems", { gte: { firedAt: since } }, { enabled: kitchenOn }).data;
  const orders = useLive("orders", { gte: { createdAt: dayAgo } }, { enabled: kitchenOn }).data;
  const menu = useLive("menuItems", undefined, { enabled: kitchenOn }).data;
  const cats = useLive("menuCategories", undefined, { enabled: kitchenOn && (setup.kitchenSort === "category" || setup.kitchenSort === "custom") }).data;
  const chName = useChannelName();
  const seen = useRef(new Set<string>());
  /** ticket (order|fired at|printer) → the lines this screen printed on it; null = another screen has that ticket */
  const owned = useRef(new Map<string, Set<string> | null>());
  /** tickets whose claim is still on its way (طلبية مكررة ومقسومة, Saqr 2026-12-04): nothing more prints for them until it answers */
  const claiming = useRef(new Set<string>());
  /** when this screen first saw each fired line (a line can reach a screen long after it was fired) */
  const firstSeen = useRef(new Map<string, number>());
  const [tick, bump] = useState(0);

  /* ── kitchen tickets ── */
  useEffect(() => {
    if (!kitchenOn) return;
    const client = clientOf(db)!;
    const catOf = new Map(menu.map((m) => [m.id, m.categoryId]));
    const now = Date.now();
    let wait = 0;
    // order → fired at → printer → lines
    const plan = new Map<string, OrderItem[]>();
    for (const [sk, t] of firstSeen.current) if (now - t > 15 * 60_000) firstSeen.current.delete(sk);
    for (const i of items) {
      if (!i.firedAt || i.status === "void" || i.status === "new") continue;
      if (i.firedAt < CLAIM_V2) continue; // printed under the old ticket keys already
      const o = orders.find((x) => x.id === i.orderId);
      if (!o || o.branchId !== branchId) continue;
      const sk = `${i.id}@${i.firedAt}`;
      if (!firstSeen.current.has(sk)) firstSeen.current.set(sk, now);
      const age = now - Math.max(Date.parse(i.firedAt), firstSeen.current.get(sk)!);
      if (age < SETTLE_MS) {
        wait = Math.max(wait, SETTLE_MS - age);
        continue;
      }
      for (const { pid, line } of kitchenRoutes(setup, catOf, i)) {
        const k = `${i.orderId}|${i.firedAt}|${pid}`;
        plan.set(k, [...(plan.get(k) ?? []), line]);
      }
    }
    const rank = setup.kitchenSort === "category" || setup.kitchenSort === "custom" ? categoryRank(menu, cats, setup.kitchenSort === "custom" ? setup.kitchenCatOrder : null) : null;
    for (const [k, unsorted] of plan) {
      const lines = rank ? [...unsorted].sort((a, b) => (rank.get(a.itemId) ?? 9999) - (rank.get(b.itemId) ?? 9999)) : unsorted;
      const [orderId, firedAt, pid] = k.split("|");
      // نسختين من نفس الطلبية (Saqr 2026-12-03): the ticket is claimed once per order/send/printer, not per set of
      // lines (two screens seeing the lines at different moments each printed a ticket). A line that shows up late
      // prints alone, on the screen that printed the ticket.
      const prev = owned.current.get(k);
      if (prev === null || claiming.current.has(k)) continue;
      const fresh = prev ? lines.filter((l) => !prev.has(l.id)) : lines;
      if (!fresh.length) continue;
      const dedupe = prev ? `k:${orderId}:${pid}:${firedAt}:+${fresh.map((l) => l.id.slice(0, 8)).sort().join(".")}` : `k:${orderId}:${pid}:${firedAt}`;
      if (seen.current.has(dedupe)) continue;
      seen.current.add(dedupe);
      const mineSet = prev ?? new Set<string>();
      for (const l of fresh) mineSet.add(l.id);
      owned.current.set(k, mineSet);
      claiming.current.add(k);
      const p = setup.printers.find((x) => x.id === pid);
      const o = orders.find((x) => x.id === orderId);
      if (!p?.ip || !o) continue;
      const base = {
        number: o.number ?? "—",
        channel: chName(o),
        at: firedAt,
        printer: p.name,
        note: o.note || null,
        appCode: o.externalRef ?? null,
        lines: fresh.map((l) => ({ qty: l.qty, name: l.name.ar || l.name.en, modifiers: l.modifiers.map((m) => m.name.ar || m.name.en), notes: l.notes, toGo: l.toGo })),
      };
      void (async () => {
        const { data: id } = await client.rpc("print_kitchen_claim", { p_restaurant: db.restaurantId, p_branch: branchId, p_printer: pid, p_dedupe: dedupe }).then((x) => x, () => ({ data: null }));
        if (!id) {
          claiming.current.delete(k);
          if (!prev) owned.current.set(k, null); // another screen has it
          return;
        }
        // looked up only for the ticket this screen got (so phones don't load every customer)
        const [tbls, customer, waiter, all] = await Promise.all([
          Promise.all(o.tableIds.map((t) => db.get("tables", t))),
          o.customerId ? db.get("customers", o.customerId) : null,
          o.waiterId ? db.get("memberships", o.waiterId) : null,
          db.list("orderItems", { where: { orderId } }),
        ]);
        // the whole send goes on the first ticket, from the saved lines, even those this screen hasn't received yet
        let lines = fresh;
        if (!prev) {
          const at = Date.parse(firedAt);
          const sent = all.filter((i) => i.firedAt && Date.parse(i.firedAt) === at && i.status !== "void" && i.status !== "new");
          const full = sent.flatMap((i) => kitchenRoutes(setup, catOf, i).filter((x) => x.pid === pid).map((x) => x.line));
          if (full.length >= fresh.length) lines = rank ? [...full].sort((a, b) => (rank.get(a.itemId) ?? 9999) - (rank.get(b.itemId) ?? 9999)) : full;
        }
        for (const l of lines) mineSet.add(l.id);
        claiming.current.delete(k);
        // «إضافة» / «تعديل» when the order was already in the kitchen (Saqr 2026-12-04)
        const alert = sendAlert(all, lines, firedAt, (i) => kitchenRoutes(setup, catOf, i).some((r) => r.pid === pid));
        const data: KitchenTicketData = {
          ...base,
          lines: lines.map((l) => ({ qty: l.qty, name: l.name.ar || l.name.en, modifiers: l.modifiers.map((m) => m.name.ar || m.name.en), notes: l.notes, toGo: l.toGo })),
          alert,
          pager: o.pager ?? null,
          table: o.tableIds.length ? tbls.map((t) => t?.label ?? "?").join("+") : null,
          customer: customer?.name ?? null,
          cashier: waiter?.name ?? null,
        };
        const chunks = await drawJob("kitchen", data as unknown as Record<string, unknown>, p, setup);
        // the ticket stays in the job so the cashier can print it again if the printer fails (Saqr 2026-11-26)
        const payload = { ...data, orderId, itemIds: [...new Set(lines.map((l) => l.id.split("~")[0]))] } as unknown as Record<string, unknown>;
        await db.update("printJobs", id as string, chunks ? { data: chunks, payload, status: "queued" } : { payload, status: "queued" });
      })().catch(() => void claiming.current.delete(k)).finally(() => bump((x) => x + 1));
    }
    if (wait) {
      const t = setTimeout(() => bump((x) => x + 1), wait + 50);
      return () => clearTimeout(t);
    }
  }, [items, orders, kitchenOn, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── إلغاء after the kitchen got it (Saqr 2026-12-04): one slip per order and printer ── */
  const voided = useLive("orderItems", { where: { status: "void" }, gte: { updatedAt: since } }, { enabled: kitchenOn }).data;
  const [vtick, vbump] = useState(0);
  useEffect(() => {
    if (!kitchenOn) return;
    const client = clientOf(db)!;
    const catOf = new Map(menu.map((m) => [m.id, m.categoryId]));
    const now = Date.now();
    let wait = 0;
    const plan = new Map<string, OrderItem[]>();
    for (const i of voided) {
      if (!needsVoidSlip(i) || i.firedAt! < CLAIM_V2) continue;
      const o = orders.find((x) => x.id === i.orderId);
      if (!o || o.branchId !== branchId) continue;
      const age = now - Date.parse(i.updatedAt);
      if (age < SETTLE_MS) {
        wait = Math.max(wait, SETTLE_MS - age);
        continue;
      }
      for (const { pid, line } of kitchenRoutes(setup, catOf, i)) {
        const k = `${i.orderId}|${pid}`;
        plan.set(k, [...(plan.get(k) ?? []), line]);
      }
    }
    for (const [k, lines] of plan) {
      const [orderId, pid] = k.split("|");
      const dedupe = `v:${orderId}:${pid}:${lines.map((l) => l.id.slice(0, 8)).sort().join(".")}`;
      if (seen.current.has(dedupe)) continue;
      seen.current.add(dedupe);
      const p = setup.printers.find((x) => x.id === pid);
      const o = orders.find((x) => x.id === orderId);
      if (!p?.ip || !o) continue;
      void (async () => {
        const { data: id } = await client.rpc("print_kitchen_claim", { p_restaurant: db.restaurantId, p_branch: branchId, p_printer: pid, p_dedupe: dedupe });
        if (!id) return;
        const [tbls, customer, all, fresh] = await Promise.all([
          Promise.all(o.tableIds.map((t) => db.get("tables", t))),
          o.customerId ? db.get("customers", o.customerId) : null,
          db.list("orderItems", { where: { orderId } }),
          db.get("orders", orderId),
        ]);
        const by = lines.find((l) => l.voidedBy)?.voidedBy;
        const approver = by ? await db.get("memberships", by) : null;
        const data: KitchenTicketData = {
          number: o.number ?? "—",
          channel: chName(o),
          at: new Date().toISOString(),
          printer: p.name,
          note: null,
          appCode: o.externalRef ?? null,
          pager: o.pager ?? null,
          table: o.tableIds.length ? tbls.map((t) => t?.label ?? "?").join("+") : null,
          customer: customer?.name ?? null,
          cashier: null,
          lines: lines.map(lineOf),
          alert: voidAlert(all, lines, (fresh ?? o).status === "void", approver?.name ?? null),
        };
        const chunks = await drawJob("kitchen", data as unknown as Record<string, unknown>, p, setup);
        await db.update("printJobs", id as string, chunks ? { data: chunks, payload: { ...data, orderId }, status: "queued" } : { payload: { ...data, orderId }, status: "queued" });
      })().catch(() => undefined);
    }
    if (wait) {
      const t = setTimeout(() => vbump((x) => x + 1), wait + 50);
      return () => clearTimeout(t);
    }
  }, [voided, orders, kitchenOn, vtick]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ── jobs a phone could not draw ── */
  useEffect(() => {
    if (!on || !canDraw) return;
    const client = clientOf(db)!;
    const busy = new Set<string>();
    const look = async () => {
      const raw = (await db.list("printJobs", { where: { status: "queued", branchId } })).filter((j: PrintJob) => !j.data && !busy.has(j.id));
      for (const j of raw) {
        busy.add(j.id);
        const p = setup.printers.find((x) => x.id === j.printerId);
        if (!p?.ip) continue;
        const { data: mine } = await client.rpc("print_render_claim", { p_id: j.id });
        if (!mine) continue;
        const chunks = await drawJob(j.kind, j.payload, p, setup);
        await db.update("printJobs", j.id, chunks ? { data: chunks, payload: {}, status: "queued" } : { status: "queued" });
      }
    };
    const t = setInterval(() => void look().catch(() => undefined), 4_000);
    return () => clearInterval(t);
  }, [on, canDraw, branchId, settings]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** mounted once in the app shell: every open screen of the branch can draw the kitchen tickets (Saqr 2026-11-26) */
export function PrintRenderer() {
  usePrintRenderer();
  return null;
}
