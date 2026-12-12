/**
 * إقفال اليوم بيوم الشغل.
 * اليوم بيبدأ من آخر إقفال للفرع وبيخلص لما حد بالصلاحية يدوس «إقفال اليوم» (أو تلقائي في الساعة اللي في اعدادات الكاشير).
 * الإقفال بيتأكد إن كل الورديات مقفولة، والفواتير المفتوحة بتمنع الإقفال أو بتترحل حسب الإعداد،
 * وبيتسجل كسجل في staff_requests (kind 'dayclose') فيه اليوم ومن / إلى والتقرير النهائي.
 */
import type { Db } from "@/data/hooks";
import type { Receipt, Shift, StaffRequest } from "@/data/types";
import type { Units } from "@/lib/money";
import { fixedRange } from "@/lib/workDay";
import { closesForDevice, dayCloseOf, isDeviceOf, openDayStart, type DayCloseData, type DayReport } from "./workDays";
import { buildZ, loadZDetail, shiftDriverFees, withDriverFees, withTill, zToUnits } from "./sale";

/** the final report of a day: all the branch receipts, drawer moves and shifts between from and to */
export async function buildDayReport(db: Db, branchId: string, fromAt: string, toAt: string, device?: string | null): Promise<DayReport> {
  const receipts = (await db.list("receipts", { where: { branchId }, gte: { issuedAt: fromAt } })).filter((r) => r.issuedAt < toAt && (!device || isDeviceOf(r.device, device)));
  const shifts = (await db.list("shifts", { where: { branchId }, gte: { openedAt: addDayIso(fromAt, -2) } })).filter(
    (s) => (s.closedAt ?? s.openedAt) >= fromAt && s.openedAt < toAt && (!device || isDeviceOf(s.device, device)),
  );
  const closed = shifts.filter((s) => s.status === "closed");
  const moves = shifts.length ? await db.list("cashMovements", { where: { shiftId: shifts.map((s) => s.id) } }) : [];
  const day: Shift = {
    id: "day", restaurantId: "", createdAt: fromAt, updatedAt: toAt, branchId, device: device ?? "", openedBy: null, closedBy: null, status: "closed",
    openingFloat: closed.reduce((a, s) => a + s.openingFloat, 0) as Units, openedAt: fromAt, closedAt: toAt,
    countedCash: null, expectedCash: null, difference: null, zNumber: null, zReport: null,
  };
  const counted = closed.length && closed.every((s) => s.countedCash != null) ? (closed.reduce((a, s) => a + (s.countedCash ?? 0), 0) as Units) : null;
  const mine: Receipt[] = receipts.map((r) => ({ ...r, shiftId: "day" }));
  const openChecks = await openChecksOf(db, branchId, device);
  const openOrders = openChecks.length ? await db.list("orders", { where: { checkId: openChecks.map((c) => c.id) } }) : [];
  const detail = await loadZDetail(db, receipts, openChecks.map((c) => ({ check: c, order: openOrders.find((o) => o.checkId === c.id) ?? null })));
  const z = withTill(withDriverFees({ ...zToUnits(buildZ(day, mine, moves, counted, toAt)), ...(detail ? { detail } : {}) }, await shiftDriverFees(db, receipts)), mine);
  const top = new Map<string, { name: string; qty: number; net: number }>();
  for (const r of receipts) {
    const sign = r.kind === "SC" ? 1 : -1;
    for (const l of r.bill.lines ?? []) {
      const k = l.itemId ?? l.name.ar;
      const row = top.get(k) ?? { name: l.name.ar || l.name.en, qty: 0, net: 0 };
      row.qty += sign * l.qty;
      row.net += sign * l.net;
      top.set(k, row);
    }
  }
  return {
    ...z,
    device: device ?? "",
    firstNumber: null,
    lastNumber: null,
    missing: [],
    shifts: closed
      .sort((a, b) => (a.openedAt < b.openedAt ? -1 : 1))
      .map((s) => ({ id: s.id, device: s.device, zNumber: s.zNumber, openedAt: s.openedAt, closedAt: s.closedAt, by: s.closedBy, difference: s.difference })),
    top: [...top.values()].filter((t) => t.qty > 0).sort((a, b) => b.net - a.net).slice(0, 10).map((t) => ({ ...t, net: t.net as Units })),
    ...(shifts.some((s) => s.status === "open") ? { openShifts: shifts.filter((s) => s.status === "open").length } : {}),
  };
}
const addDayIso = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86_400_000).toISOString();

/** the open checks of the branch (opened on one cashier device when given) that still have something on them */
export async function openChecksOf(db: Db, branchId: string, device?: string | null) {
  const checks = (await db.list("checks", { where: { branchId, status: ["open", "bill_requested"] } })).filter((c) => (c.total ?? 0) > 0 || (c.paid ?? 0) > 0);
  if (!device || !checks.length) return checks;
  const orders = await db.list("orders", { where: { checkId: checks.map((c) => c.id) } });
  return checks.filter((c) => orders.some((o) => o.checkId === c.id && isDeviceOf(o.device, device)));
}

export class DayCloseError extends Error {}

/**
 * إقفال اليوم. manual: all shifts must be closed; open checks block when blockOpen, else they carry over (counted in the report).
 * auto: closes whatever is there (open shifts are noted in the report). A second close of the same day (another device) fails on the unique index.
 */
export async function closeDay(db: Db, opts: { branchId: string; closes: StaffRequest[]; auto?: boolean; blockOpen?: boolean; now?: number; day?: string; device?: string | null }) {
  const { branchId } = opts;
  // كل جهاز كاشير له وردياته وإقفاله (Saqr 2026-12-11)
  const device = opts.device ? opts.device.trim().toUpperCase() : null;
  const now = opts.now ?? Date.now();
  const toAt = new Date(now).toISOString();
  const mine = closesForDevice(opts.closes.filter((r) => r.branchId === branchId), device);
  let { day, fromAt } = openDayStart(mine, now);
  // اليوم يتقفل باسم يوم قبله لو ما اتقفلش
  if (opts.day && opts.day !== day) {
    if (opts.day > day || mine.some((r) => dayCloseOf(r).day >= opts.day!)) throw new DayCloseError("اليوم ده مينفعش يتقفل (اتقفل قبل كده أو لسه ما جاش)");
    const last = mine.map(dayCloseOf).sort((a, b) => (a.toAt < b.toAt ? 1 : -1))[0];
    day = opts.day;
    fromAt = last ? last.toAt : fixedRange(day).from;
  }
  if (!opts.auto) {
    const openShifts = (await db.list("shifts", { where: { branchId, status: "open" } })).filter((s) => !device || isDeviceOf(s.device, device));
    if (openShifts.length) throw new DayCloseError(`لازم تتقفل كل الورديات الأول (${openShifts.length} وردية مفتوحة: ${openShifts.map((s) => s.device).join("، ")})`);
  }
  const open = await openChecksOf(db, branchId, device);
  if (!opts.auto && opts.blockOpen && open.length) throw new DayCloseError(`فيه ${open.length} فاتورة مفتوحة: لازم تتقفل الأول (اعدادات التشغيل > الكاشير)`);
  const report = await buildDayReport(db, branchId, fromAt, toAt, device);
  if (open.length) report.carried = { count: open.length, total: open.reduce((a, c) => a + Math.max(0, c.total - c.paid), 0) as Units, numbers: [] };
  const data: DayCloseData = { day, fromAt, toAt, auto: !!opts.auto, ...(device ? { device } : {}), report };
  const row = await db.insert("staffRequests", {
    branchId, kind: "dayclose", memberId: null, checkId: null, status: "active", amount: report.sales.total, data: data as unknown as Record<string, unknown>, createdBy: db.actorId ?? null,
  });
  void db.audit("day.close", "staffRequests", row.id, { day, fromAt, toAt, device, auto: !!opts.auto, total: report.sales.total, carried: open.length });
  return row;
}

