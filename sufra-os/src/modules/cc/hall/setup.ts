/** نظام الصالة (Saqr 2026-11-29): one setup per branch, inside the branch's printing setup (اعدادات التشغيل > الصالة). Pure. */
import type { HallSetup, HallSystem, MfgLists, Order, OrderItem } from "@/data/types";
import { printOf } from "../print/setup";

export const HALL_LABEL: Record<HallSystem, string> = { self: "خدمة ذاتية", semi: "خدمة شبه ذاتية", full: "خدمة كاملة" };

export const DEFAULT_HALL: HallSetup = {
  // خدمة كاملة = what the cashier did before (it picks the table)
  system: "full",
  pagers: { on: false, numbers: [] },
  queue: { on: false, title: "الطلبات الجاهزة", sound: "bell", theme: "dark", info: "", images: [], mediaAt: "end", mediaSize: "m" },
  qr: {
    on: false,
    title: "طلبك",
    welcome: "هنبلغك أول ما طلبك يجهز",
    survey: { on: true, questions: ["الأكل عجبك؟", "السرعة كانت كويسة؟", "تنصح بينا صحابك؟"] },
    googleUrl: "",
    reward: { on: false, kind: "pct", value: 10, days: 30, note: "خصم على طلبك الجاي" },
  },
  facilities: ["الحمامات", "منطقة الأطفال", "المدخل"],
  tasks: [],
};

export function hallOf(lists: Pick<MfgLists, "printing" | "printingByBranch"> | null | undefined, branchId?: string | null): HallSetup {
  const h = printOf(lists, branchId).hall ?? {};
  // الخدمة الذاتية بطريقة استدعاء واحدة بس (Saqr 2026-12-02): older setups with several keep the first
  const pagerOn = !!h.pagers?.on;
  const queueOn = !!h.queue?.on && !pagerOn;
  const qrOn = !!h.qr?.on && !pagerOn && !queueOn;
  return {
    system: h.system ?? DEFAULT_HALL.system,
    pagers: { ...DEFAULT_HALL.pagers, ...(h.pagers ?? {}), on: pagerOn },
    queue: { ...DEFAULT_HALL.queue, ...(h.queue ?? {}), on: queueOn },
    qr: {
      ...DEFAULT_HALL.qr,
      ...(h.qr ?? {}),
      on: qrOn,
      survey: { ...DEFAULT_HALL.qr.survey, ...(h.qr?.survey ?? {}) },
      reward: { ...DEFAULT_HALL.qr.reward, ...(h.qr?.reward ?? {}) },
    },
    facilities: h.facilities ?? DEFAULT_HALL.facilities,
    tasks: h.tasks ?? [],
  };
}

/** the cashier picks the table only in خدمة كاملة; in the other two the order has no table (semi: the waiter places it) */
export const cashierPicksTable = (h: HallSetup) => h.system === "full";
/** a self-service dine-in order needs a pager number when pagers are on */
export const needsPager = (h: HallSetup) => h.system === "self" && h.pagers.on && h.pagers.numbers.length > 0;

/**
 * pagers still with a customer: on an order not void / closed whose lines are not all handed over.
 * printers mode (no one marks «اتسلم»): a line that is ready counts as handed over (Saqr 2026-12-06: the pager is free again after the order goes out).
 */
export function busyPagers(orders: Pick<Order, "id" | "pager" | "status">[], items: Pick<OrderItem, "orderId" | "status">[], except?: string | null, printMode?: boolean): Set<string> {
  const out = new Set<string>();
  const done = (s: OrderItem["status"]) => s === "served" || (!!printMode && s === "ready");
  for (const o of orders) {
    if (!o.pager || o.status === "void" || o.status === "closed" || o.status === "served" || o.id === except) continue;
    const live = items.filter((i) => i.orderId === o.id && i.status !== "void");
    if (!live.length || live.some((i) => !done(i.status))) out.add(o.pager);
  }
  return out;
}

/** where a self-service order is for the queue screen and the customer page */
export type PickupStage = "received" | "preparing" | "ready" | "picked";
export function pickupStage(items: Pick<OrderItem, "status">[]): PickupStage {
  const live = items.filter((i) => i.status !== "void");
  if (!live.length) return "received";
  if (live.every((i) => i.status === "served")) return "picked";
  if (live.every((i) => i.status === "ready" || i.status === "served")) return "ready";
  return live.some((i) => i.status !== "new") ? "preparing" : "received";
}

/** the customer's page for an order (QR on the receipt) */
export const pickupUrl = (orderId: string, origin = typeof location !== "undefined" ? location.origin : "") => `${origin}${import.meta.env.BASE_URL ?? "/"}p/${orderId}`.replace(/([^:])\/\/+/g, "$1/");

/* ───── مهام الموظفين ───── */
const hm = (s: string | undefined, fallback: number) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
};
/** is the task active at this minute of the day (from/to may wrap past midnight) */
export function taskActive(t: { from?: string; to?: string }, at = new Date()): boolean {
  const now = at.getHours() * 60 + at.getMinutes();
  const a = hm(t.from, 0);
  const b = hm(t.to, 24 * 60);
  return a <= b ? now >= a && now < b : now >= a || now < b;
}
/** when the task is due next: its last «تم» + every, or now when never done today */
export function taskDue(t: { everyMin: number }, lastDone: string | null, dayStart: Date): Date {
  const every = Math.max(5, t.everyMin || 60) * 60_000;
  if (!lastDone || Date.parse(lastDone) < dayStart.getTime()) return new Date(Math.max(dayStart.getTime(), Date.now() - 1));
  return new Date(Date.parse(lastDone) + every);
}
/** التقرير اليومي: per task, times done, times expected so far today (active minutes / every), and done on time */
export function taskReport(tasks: { id: string; title: string; everyMin: number; from?: string; to?: string }[], log: { taskId: string; doneAt: string; dueAt: string | null; doneBy: string | null }[], dayStart: Date, now = new Date()) {
  return tasks.map((t) => {
    const mine = log.filter((l) => l.taskId === t.id && Date.parse(l.doneAt) >= dayStart.getTime());
    let active = 0;
    for (let m = dayStart.getTime(); m < now.getTime(); m += 60_000) if (taskActive(t, new Date(m))) active++;
    const expected = Math.max(mine.length ? 1 : 0, Math.floor(active / Math.max(5, t.everyMin || 60)));
    const onTime = mine.filter((l) => !l.dueAt || Date.parse(l.doneAt) <= Date.parse(l.dueAt) + 5 * 60_000).length;
    return { id: t.id, title: t.title, done: mine.length, expected, onTime, rate: expected ? Math.min(100, Math.round((mine.length / expected) * 100)) : 100 };
  });
}

/**
 * طباعة الشيك والفاتورة (Saqr 2026-11-29): in خدمة كاملة only members with the permission print. It takes effect once
 * management ticks it on at least one role, so the cashiers of roles saved before it keep printing.
 */
export function printAllowed(member: { id: string; role: string } | null | undefined, lists: MfgLists | null | undefined, hall: HallSetup, can: (perm: "pos.print") => boolean): boolean {
  if (hall.system !== "full" || !member || member.role === "owner") return true;
  const configured = (lists?.userTypes ?? []).some((t) => t.perms?.includes("pos.print"));
  return !configured || can("pos.print");
}
