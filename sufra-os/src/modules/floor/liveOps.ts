/**
 * Live floor actions that can be undone. Every action returns its inverse, so the floor can show
 * «تراجع» on the toast and undo with ⌘Z / Ctrl+Z.
 */
import { useCallback, useRef, useState } from "react";
import type { Db } from "@/data/hooks";
import type { BusserTask, FloorSection, SectionShift } from "@/data/floorTypes";
import type { Check, DiningTable, OrderItem, TableStatus } from "@/data/types";
import { nowIso } from "@/lib/time";
import { useToast } from "@/ui";
import { CLEAN_STEPS } from "./core/cleaning";
import { markClean, reopenBill, requestBill, seatTables, setBlocked, setWaiter, transferTable, unlinkTables } from "./ops";

export type Undo = () => Promise<unknown>;

async function tableStatus(db: Db, ids: string[], status: TableStatus) {
  const at = nowIso();
  await Promise.all(ids.map((id) => db.update("tables", id, { status, statusSince: at })));
}

/** seat guests; undo voids the empty check (only while nothing was ordered) */
export async function seatU(db: Db, input: Parameters<typeof seatTables>[1]): Promise<Undo> {
  const check = await seatTables(db, input);
  return async () => {
    const orders = await db.list("orders", { where: { checkId: check.id } });
    const items = orders.length ? await db.list("orderItems", { where: { orderId: orders.map((o) => o.id) } }) : [];
    if (items.some((i) => i.status !== "void")) throw new Error("has_items");
    for (const o of orders) await db.update("orders", o.id, { status: "void", closedAt: nowIso() });
    await db.update("checks", check.id, { status: "void", closedAt: nowIso() });
    await tableStatus(db, input.tableIds, "free");
    await unlinkTables(db, input.tableIds);
    if (input.reservationId) await db.update("reservations", input.reservationId, { status: "confirmed", seatedAt: null });
  };
}

export async function billU(db: Db, check: Check): Promise<Undo> {
  await requestBill(db, check);
  return () => reopenBill(db, check);
}

export async function reopenU(db: Db, check: Check): Promise<Undo> {
  await reopenBill(db, check);
  return () => requestBill(db, check);
}

export async function cleanU(db: Db, tableIds: string[]): Promise<Undo> {
  await markClean(db, tableIds);
  return () => tableStatus(db, tableIds, "dirty");
}

export async function dirtyU(db: Db, tableIds: string[]): Promise<Undo> {
  await tableStatus(db, tableIds, "dirty");
  return () => markClean(db, tableIds);
}

export async function blockU(db: Db, table: DiningTable, blocked: boolean): Promise<Undo> {
  await setBlocked(db, table, blocked);
  return () => setBlocked(db, table, !blocked);
}

export async function waiterU(db: Db, check: Check, waiterId: string | null, before: string | null): Promise<Undo> {
  await setWaiter(db, check, waiterId);
  return () => setWaiter(db, check, before);
}

export async function transferU(db: Db, check: Check, from: string, to: string): Promise<Undo> {
  const busy = (await db.list("checks", { where: { status: ["open", "bill_requested"] } })).some((c) => c.id !== check.id && c.tableIds.includes(to));
  await transferTable(db, check, from, to);
  if (busy) return async () => Promise.reject(new Error("merged"));
  return async () => {
    const [fresh] = await db.list("checks", { where: { id: check.id } });
    if (fresh) await transferTable(db, fresh, to, from);
    await markClean(db, [to]).catch(() => undefined);
  };
}

/** fire the held lines of one course; undo holds them again while the kitchen has not started */
export async function fireCourseU(db: Db, items: OrderItem[], course: number): Promise<Undo> {
  const { fireItems } = await import("@/modules/waiter/orderOps");
  const lines = items.filter((i) => i.status === "new" && i.course === course);
  await fireItems(db, lines);
  return async () => {
    const fresh = await db.list("orderItems", { where: { id: lines.map((l) => l.id) } });
    await Promise.all(fresh.filter((i) => i.status === "sent").map((i) => db.update("orderItems", i.id, { status: "new", firedAt: null })));
  };
}

/* ───────────── sections & shifts ───────────── */

export async function saveSectionsU(db: Db, before: FloorSection[], after: FloorSection[]): Promise<Undo> {
  const apply = async (from: FloorSection[], to: FloorSection[]) => {
    for (const s of from) if (!to.some((x) => x.id === s.id)) await db.remove("floorSections", s.id);
    for (const s of to) {
      const was = from.find((x) => x.id === s.id);
      if (!was) await db.insert("floorSections", strip(s) as never);
      else if (JSON.stringify(was.tableIds) !== JSON.stringify(s.tableIds) || was.color !== s.color || was.name.ar !== s.name.ar || was.name.en !== s.name.en || was.sort !== s.sort)
        await db.update("floorSections", s.id, { tableIds: s.tableIds, color: s.color, name: s.name, sort: s.sort });
    }
  };
  await apply(before, after);
  return () => apply(after, before);
}

export async function setShiftU(db: Db, existing: SectionShift | null, input: Omit<SectionShift, "id" | "restaurantId" | "createdAt" | "updatedAt"> | null): Promise<Undo> {
  if (existing && !input) {
    await db.remove("sectionShifts", existing.id);
    return () => db.insert("sectionShifts", strip(existing) as never);
  }
  if (existing && input) {
    const before = existing.waiterId;
    await db.update("sectionShifts", existing.id, { waiterId: input.waiterId });
    return () => db.update("sectionShifts", existing.id, { waiterId: before });
  }
  if (input) {
    const row = await db.insert("sectionShifts", input as never);
    return () => db.remove("sectionShifts", row.id);
  }
  return async () => undefined;
}

/* ───────────── busser ───────────── */

export async function startCleaning(db: Db, table: DiningTable, task: BusserTask | null, by: string | null) {
  if (task) return db.update("busserTasks", task.id, { status: "doing", startedAt: task.startedAt ?? nowIso(), assigneeId: task.assigneeId ?? by });
  return db.insert("busserTasks", { branchId: table.branchId, tableId: table.id, status: "doing", checklist: {}, assigneeId: by, startedAt: nowIso(), doneAt: null } as never);
}

export async function tickStep(db: Db, task: BusserTask, step: string, on: boolean) {
  return db.update("busserTasks", task.id, { checklist: { ...task.checklist, [step]: on } });
}

/** checklist done → the table is free again and the host sees «جاهزة» */
export async function finishCleaning(db: Db, table: DiningTable, task: BusserTask | null, by: string | null): Promise<Undo> {
  const at = nowIso();
  const all = Object.fromEntries(CLEAN_STEPS.map((s) => [s, true]));
  let id = task?.id ?? null;
  if (task) await db.update("busserTasks", task.id, { status: "done", doneAt: at, checklist: { ...all, ...task.checklist } });
  else id = (await db.insert("busserTasks", { branchId: table.branchId, tableId: table.id, status: "done", checklist: all, assigneeId: by, startedAt: at, doneAt: at } as never)).id;
  await markClean(db, [table.id]);
  await db.audit("floor.table_ready", "tables", table.id, { task: id });
  return async () => {
    await tableStatus(db, [table.id], "dirty");
    if (id) await db.update("busserTasks", id, { status: task ? task.status : "open", doneAt: null });
  };
}

function strip<T extends { restaurantId?: string }>(row: T) {
  const { restaurantId: _r, ...rest } = row;
  void _r;
  return rest;
}

/* ───────────── the undo stack ───────────── */

/**
 * Runs an undoable action, shows a toast with «تراجع», and keeps a short stack for ⌘Z.
 * `run(label, fn)` resolves to true when the action went through.
 */
export function useLiveUndo(labels: { undo: string; undone: string; failed: string; cantUndo: string }) {
  const { toast } = useToast();
  const stack = useRef<{ label: string; undo: Undo }[]>([]);
  const [size, setSize] = useState(0);
  const doUndo = useCallback(
    async (entry?: { label: string; undo: Undo }) => {
      const e = entry ?? stack.current[stack.current.length - 1];
      if (!e) return;
      stack.current = stack.current.filter((x) => x !== e);
      setSize(stack.current.length);
      try {
        await e.undo();
        toast({ title: labels.undone, description: e.label, tone: "default", duration: 2500 });
      } catch {
        toast({ title: labels.cantUndo, tone: "warn" });
      }
    },
    [toast, labels],
  );
  const run = useCallback(
    async (label: string, fn: () => Promise<Undo | void>, opts: { quiet?: boolean } = {}) => {
      try {
        const undo = await fn();
        if (undo) {
          const entry = { label, undo };
          stack.current = [...stack.current.slice(-30), entry];
          setSize(stack.current.length);
          toast({ title: label, tone: "success", duration: 6000, action: { label: labels.undo, onClick: () => void doUndo(entry) } });
        } else if (!opts.quiet) toast({ title: label, tone: "success" });
        return true;
      } catch (e) {
        const m = (e as Error).message;
        toast({ title: m === "table_busy" ? labels.failed : labels.failed, tone: "error" });
        return false;
      }
    },
    [toast, labels, doUndo],
  );
  return { run, undo: () => doUndo(), canUndo: size > 0 };
}
