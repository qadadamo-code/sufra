/** إقفال اليوم (Saqr 2026-12-05): the light part (types, the closed days, auto-close timing) that the shell loads; the report and the close are in ./dayClose */
import { useEffect, useMemo } from "react";
import { useLive } from "@/data/hooks";
import type { StaffRequest } from "@/data/types";
import type { Units } from "@/lib/money";
import { addDay, fixedDayOf, fixedRange, setWorkDays, type WorkDay } from "@/lib/workDay";
import type { ZReportU } from "./sale";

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
  report: DayReport;
  /** الإيميلات اللي التقرير اتبعتلها (لما الإرسال يشتغل) */
  mailed?: string[];
}
export const dayCloseOf = (r: StaffRequest) => r.data as unknown as DayCloseData;

/** the day closes of a branch, newest first */
export function useDayCloses(branchId: string | null) {
  const rows = useLive("staffRequests", { where: { kind: "dayclose", ...(branchId ? { branchId } : {}) } }).data;
  return useMemo(() => [...rows].sort((a, b) => (dayCloseOf(b).toAt > dayCloseOf(a).toAt ? 1 : -1)), [rows]);
}

/** feeds the closed days of the branch in view to every screen that asks «يوم الشغل» */
export function useWorkDaysSync(branchId: string | null) {
  const rows = useLive("staffRequests", { where: { kind: "dayclose" } }).data;
  useEffect(() => {
    const mine = branchId ? rows.filter((r) => r.branchId === branchId) : rows;
    setWorkDays(mine.map((r) => dayCloseOf(r)).map((d): WorkDay => ({ day: d.day, fromAt: d.fromAt, toAt: d.toAt })));
  }, [rows, branchId]);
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
