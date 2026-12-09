/** مهام الموظفين (Saqr 2026-12-02): مهام لكل موظف، كل كام دقيقة أو في مواعيد أو مرة خلال الدوام، ونسبة الإنجاز. */
import type { StaffTask } from "@/data/types";

const hm = (s: string | undefined, fallback: number) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
};
const at = (day: Date, min: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, min);
export const dayStartOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const modeOf = (t: StaffTask) => t.mode ?? "every";
export const needsPhoto = (t: StaffTask) => t.photo !== false;

/** is the task this member's: assigned to them, or a general task (no one assigned) */
export const isMine = (t: StaffTask, memberId: string | null | undefined) => !t.memberIds?.length || (!!memberId && t.memberIds.includes(memberId));

/** the times the task is due on a day (shift: one slot, due by the end of the window) */
export function slotsOn(t: StaffTask, day: Date): Date[] {
  const d0 = dayStartOf(day);
  const mode = modeOf(t);
  if (mode === "at") return [...new Set(t.at ?? [])].filter((x) => /^\d{1,2}:\d{2}$/.test(x)).map((x) => at(d0, hm(x, 0))).sort((a, b) => a.getTime() - b.getTime());
  const a = hm(t.from, 0);
  let b = hm(t.to, 24 * 60);
  if (b <= a) b += 24 * 60; // past midnight: counted on the day it starts
  if (mode === "shift") return [at(d0, a)];
  const every = Math.max(5, t.everyMin || 60);
  const out: Date[] = [];
  for (let m = a; m < b && out.length < 300; m += every) out.push(at(d0, m));
  return out;
}

type Log = { taskId: string; doneAt: string; doneBy: string | null };

/** the logs that count for a task and (for an assigned task) a member */
const logsOf = (t: StaffTask, log: Log[], memberId: string | null) => log.filter((l) => l.taskId === t.id && (!t.memberIds?.length || !memberId || l.doneBy === memberId));

/** where the task stands today for a member: how many were due so far, how many done, the next due time */
export function taskNow(t: StaffTask, log: Log[], memberId: string | null, now = new Date()) {
  const d0 = dayStartOf(now);
  const slots = slotsOn(t, now);
  const done = logsOf(t, log, memberId).filter((l) => Date.parse(l.doneAt) >= d0.getTime()).length;
  const due = modeOf(t) === "shift" ? (slots.length ? 1 : 0) : slots.filter((s) => s.getTime() <= now.getTime()).length;
  const next = slots[done] ?? null;
  const finished = done >= slots.length;
  const late = !finished && !!next && next.getTime() <= now.getTime() && done < due;
  return { slots: slots.length, due, done, next, late, finished };
}

/** expected and done between from and to (to is capped at now), day by day */
export function taskPeriod(t: StaffTask, log: Log[], memberId: string | null, from: Date, to: Date, now = new Date()) {
  const end = Math.min(to.getTime(), now.getTime());
  const mine = logsOf(t, log, memberId);
  let expected = 0;
  let done = 0;
  for (let d = dayStartOf(from); d.getTime() <= end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
    const slots = slotsOn(t, d);
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
    const isToday = next > end;
    const exp = isToday ? (modeOf(t) === "shift" ? 0 : slots.filter((s) => s.getTime() <= end).length) : slots.length;
    const did = mine.filter((l) => { const x = Date.parse(l.doneAt); return x >= d.getTime() && x < next; }).length;
    // today's shift task counts once it's done; extra «تم» beyond the slots don't raise the rate
    expected += isToday && modeOf(t) === "shift" ? Math.min(did, slots.length) : exp;
    done += Math.min(did, Math.max(exp, isToday ? slots.length : exp));
  }
  return { expected, done: Math.min(done, Math.max(done, expected)) };
}

export type PeriodKey = "day" | "week" | "month";
export function periodRange(p: PeriodKey, now = new Date()): { from: Date; to: Date } {
  const d0 = dayStartOf(now);
  if (p === "day") return { from: d0, to: now };
  if (p === "week") return { from: new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() - ((d0.getDay() + 1) % 7)), to: now }; // من السبت
  return { from: new Date(d0.getFullYear(), d0.getMonth(), 1), to: now };
}

/** تقرير الموظف: his assigned tasks plus what he did of the general ones */
export function memberReport(tasks: StaffTask[], log: Log[], memberId: string, from: Date, to: Date, now = new Date()) {
  let expected = 0;
  let done = 0;
  for (const t of tasks.filter((x) => x.memberIds?.includes(memberId))) {
    const r = taskPeriod(t, log, memberId, from, to, now);
    expected += r.expected;
    done += r.done;
  }
  const general = log.filter((l) => l.doneBy === memberId && Date.parse(l.doneAt) >= from.getTime() && Date.parse(l.doneAt) <= to.getTime() && tasks.some((t) => t.id === l.taskId && !t.memberIds?.length)).length;
  const rate = expected ? Math.min(100, Math.round((done / expected) * 100)) : null;
  return { expected, done, general, rate };
}
