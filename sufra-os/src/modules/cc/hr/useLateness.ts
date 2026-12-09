/** التأخير والخصومات: the month of each person (shifts + punches + approved leave and permissions + excused days) through lateness.ts. */
import { useMemo } from "react";
import { useLive } from "@/data/hooks";
import type { LeaveType } from "@/data/hrTypes";
import { useHr } from "@/modules/hr/useHr";
import { evaluateRange } from "@/modules/hr/ops";
import { periodBounds } from "@/modules/hr/lib/tz";
import { K, dataOf, excusesLateness, type RequestData } from "./model";
import { monthLines, monthSum, requestDates, type DayLine, type MonthSum } from "./lateness";
import type { Hrx } from "./useHrx";

const OLD_LEAVE: LeaveType[] = ["annual", "casual", "sick", "unpaid", "hajj", "maternity", "other"];

export interface PersonMonth { memberId: string; lines: DayLine[]; sum: MonthSum }

/** `only`: one person (صفحتي), else everyone `hrx.visible` */
export function useLateness(hrx: Hrx, month: string, only?: string): { rows: PersonMonth[]; from: string; to: string } {
  const hr = useHr();
  const { from, to } = periodBounds(month);
  const who = only ? { membershipId: only } : undefined;
  const shifts = useLive("rotaShifts", { ...(who ? { where: who } : {}), gte: { date: from }, lte: { date: to } }).data;
  const punches = useLive("attendancePunches", { ...(who ? { where: who } : {}), gte: { at: new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString() }, lte: { at: new Date(Date.parse(`${to}T00:00:00Z`) + 2 * 86_400_000).toISOString() } }).data;
  const leaves = useLive("leaveRequests", { where: { ...(who ?? {}), status: "approved" } }).data;
  const rows = useMemo(() => {
    const types = hrx.settings.requestTypes;
    // طلبات الموارد البشرية المعتمدة: الإجازة = يوم إجازة، الإذن = يوم معذور
    const hrLeaves: { membershipId: string; type: LeaveType; from: string; to: string; status: "approved" }[] = [];
    const permits = new Map<string, Set<string>>();
    for (const r of hrx.by(K.request)) {
      if (r.status !== "approved" || !r.memberId) continue;
      const d = dataOf<RequestData>(r);
      const t = types.find((x) => x.id === d.typeId);
      if (!t || !d.from) continue;
      if (t.leaveTypeId) hrLeaves.push({ membershipId: r.memberId, type: (OLD_LEAVE as string[]).includes(t.leaveTypeId) ? (t.leaveTypeId as LeaveType) : "other", from: d.from, to: d.to || d.from, status: "approved" });
      else if (excusesLateness(t)) { const s = permits.get(r.memberId) ?? new Set<string>(); requestDates(d.from, d.to).forEach((x) => s.add(x)); permits.set(r.memberId, s); }
    }
    const excused = new Map<string, Map<string, string>>();
    for (const x of hrx.by(K.excuse)) {
      if (x.status === "cancelled" || !x.memberId || !x.date) continue;
      const m = excused.get(x.memberId) ?? new Map<string, string>();
      m.set(x.date, String((x.data as { reason?: string }).reason ?? ""));
      excused.set(x.memberId, m);
    }
    const data = { shifts, punches, leaves: [...leaves, ...hrLeaves] };
    const people = only ? [only] : hrx.visible.filter((m) => m.active).map((m) => m.id);
    return people.map((id) => {
      const lines = monthLines(evaluateRange(id, from, to, data, hr.rules, hr.tz, hr.now), hr.rules, hrx.settings.lateness, excused.get(id) ?? new Map(), permits.get(id) ?? new Set());
      return { memberId: id, lines, sum: monthSum(lines) };
    }).filter((r) => only || r.sum.scheduled > 0 || r.sum.leave > 0);
  }, [hrx, shifts, punches, leaves, from, to, only, hr.rules, hr.tz, hr.now]);
  return { rows, from, to };
}
