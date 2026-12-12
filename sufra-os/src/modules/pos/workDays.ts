/** إقفال اليوم: the light part (types, the closed days, auto-close timing) that the shell loads; the report and the close are in ./dayClose */
import { useEffect, useMemo } from "react";
import { useLive } from "@/data/hooks";
import type { StaffRequest } from "@/data/types";
import type { Units } from "@/lib/money";
import { addDay, fixedDayOf, fixedRange, setWorkDays, type WorkDay } from "@/lib/workDay";
import type { ZReportU } from "./sale";
import { loadRaw } from "@/lib/storage";

/** the cashier code saved on this browser, or null when it was never set up as a cashier (same key as sale.ts deviceCode) */
export const savedDeviceCode = () => loadRaw("sufra-os.pos.device") || null;

export interface DayReport extends ZReportU {
  /** الورديات اللي اتقفلت في اليوم، بزيادة / عجز كل وردية */
  shifts: { id: string; device: string; zNumber: number | null; openedAt: string; closedAt: string | null; by: string | null; difference: Units | null }[];
  /** الأصناف الأكتر بيعاً */
  top: { name: string; qty: number; net: Units }[];
  /** ورديات كانت لسه مفتوحة (في الإقفال التلقائي بس) */
  openShifts?: number;
}
export interface DayCloseData {
  day: string;
  fromAt: string;
  toAt: string;
  auto: boolean;
  /** جهاز الكاشير اللي اتقفل يومه (Saqr 2026-12-11: كل جهاز له وردياته وإقفاله). Missing on the older branch-wide closes. */
  device?: string;
  report: DayReport;
  /** الإيميلات اللي التقرير اتبعتلها (لما الإرسال يشتغل) */
  mailed?: string[];
}
export const dayCloseOf = (r: StaffRequest) => r.data as unknown as DayCloseData;

const sameDevice = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim().toUpperCase() === (b ?? "").trim().toUpperCase();
/** the closes that count for one cashier device: its own, plus the older branch-wide ones (no device) */
export const closesForDevice = (closes: StaffRequest[], device: string | null | undefined) =>
  device ? closes.filter((r) => !dayCloseOf(r).device || sameDevice(dayCloseOf(r).device, device)) : closes;
export const isDeviceOf = sameDevice;

/** the day closes of a branch (of one device when given), newest first */
export function useDayCloses(branchId: string | null, device?: string | null) {
  const rows = useLive("staffRequests", { where: { kind: "dayclose", ...(branchId ? { branchId } : {}) } }).data;
  return useMemo(() => closesForDevice([...rows], device).sort((a, b) => (dayCloseOf(b).toAt > dayCloseOf(a).toAt ? 1 : -1)), [rows, device]);
}

/**
 * feeds the closed days of the branch in view to every screen that asks «يوم الشغل»: a cashier device that closes
 * its own days follows them; any other screen sees each day from its first start to its last close over all devices.
 */
export function useWorkDaysSync(branchId: string | null, device?: string | null) {
  const rows = useLive("staffRequests", { where: { kind: "dayclose" } }).data;
  useEffect(() => {
    const branch = branchId ? rows.filter((r) => r.branchId === branchId) : rows;
    const own = device && branch.some((r) => sameDevice(dayCloseOf(r).device, device));
    const mine = own ? closesForDevice(branch, device) : branch;
    const byDay = new Map<string, WorkDay>();
    for (const d of mine.map(dayCloseOf)) {
      const cur = byDay.get(d.day);
      byDay.set(d.day, cur ? { day: d.day, fromAt: cur.fromAt < d.fromAt ? cur.fromAt : d.fromAt, toAt: cur.toAt > d.toAt ? cur.toAt : d.toAt } : { day: d.day, fromAt: d.fromAt, toAt: d.toAt });
    }
    setWorkDays([...byDay.values()]);
  }, [rows, branchId, device]);
}

/** where the open day of the branch starts: the last close, else 5 AM Cairo of the current day */
export function openDayStart(closes: StaffRequest[], now = Date.now()): { day: string; fromAt: string } {
  const last = closes.map(dayCloseOf).sort((a, b) => (a.toAt < b.toAt ? 1 : -1))[0];
  if (!last) {
    const day = fixedDayOf(now);
    return { day, fromAt: fixedRange(day).from };
  }
  // the day after the last close; if a whole day passed without a close, the current day by the clock
  const next = addDay(last.day);
  const clock = fixedDayOf(now);
  if (clock > next) return { day: clock, fromAt: fixedRange(clock).from < last.toAt ? last.toAt : fixedRange(clock).from };
  return { day: next, fromAt: last.toAt };
}

/** the moment today's auto close is due (Cairo hour), or null; the hour belongs to the day that is open */
export function autoCloseDue(hour: number | null | undefined, openDay: { day: string; fromAt: string }, now = Date.now()): boolean {
  if (hour == null || !Number.isFinite(hour)) return false;
  // the due moment: the first time the Cairo clock shows that hour at least 12 hours after the day opened (a close at 1:30 AM opens a day that ends the next night)
  const start = Date.parse(openDay.fromAt) + 12 * 3_600_000;
  for (let d = -1; d <= 3; d++) {
    const at = cairoHourAt(addDay(openDay.day, d), hour);
    if (at >= start) return now >= at;
  }
  return false;
}
function cairoHourAt(day: string, hour: number): number {
  // fixedRange gives 05:00 Cairo of that date; move from 5 to the hour
  return Date.parse(fixedRange(day).from) + (hour - 5) * 3_600_000;
}
