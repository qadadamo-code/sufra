/**
 * 3. موظفين الفروع: assignment to one or many branches with a role per branch and permission overrides, rosters with
 * cross-branch conflict checks, loans and permanent transfers with manager approvals, headcount targets. Pure.
 */
import type { Localized } from "@/data/types";
import type { BranchRole, BranchesSettings, HeadcountTarget, LoanStatus, RosterShift, StaffAssignment, StaffLoan } from "@/data/branchTypes";
import { addDays, daysBetween, hm } from "./geo";

export const BRANCH_ROLES: { id: BranchRole; label: Localized }[] = [
  { id: "manager", label: { ar: "مدير فرع", en: "Branch manager" } },
  { id: "supervisor", label: { ar: "مشرف صالة", en: "Supervisor" } },
  { id: "host", label: { ar: "هوست", en: "Host" } },
  { id: "waiter", label: { ar: "ويتر", en: "Waiter" } },
  { id: "cashier", label: { ar: "كاشير", en: "Cashier" } },
  { id: "busser", label: { ar: "مساعد ويتر", en: "Busser" } },
  { id: "chef", label: { ar: "شيف", en: "Chef" } },
  { id: "kitchen", label: { ar: "مطبخ", en: "Kitchen" } },
  { id: "delivery", label: { ar: "طيار", en: "Rider" } },
  { id: "storekeeper", label: { ar: "أمين مخزن", en: "Storekeeper" } },
  { id: "accountant", label: { ar: "محاسب فرع", en: "Branch accountant" } },
];
export const roleLabel = (r: BranchRole) => BRANCH_ROLES.find((x) => x.id === r)?.label ?? { ar: r, en: r };

const live = (a: StaffAssignment, day: string) => a.from <= day && (!a.to || a.to >= day);

/** the branches a member works in today, home first */
export function branchesOf(memberId: string, assignments: StaffAssignment[], day: string): StaffAssignment[] {
  return assignments.filter((a) => a.memberId === memberId && live(a, day)).sort((a, b) => Number(b.home) - Number(a.home));
}
/** the member's role at a branch today (null = not assigned there) */
export const roleAt = (memberId: string, branchId: string, assignments: StaffAssignment[], day: string) => assignments.find((a) => a.memberId === memberId && a.branchId === branchId && live(a, day))?.role ?? null;

/** the permissions a member has at a branch: the role's base list, plus the branch grants, minus the branch denies */
export function permsAt(base: string[], memberId: string, branchId: string, assignments: StaffAssignment[], day: string): Set<string> {
  const a = assignments.find((x) => x.memberId === memberId && x.branchId === branchId && live(x, day));
  if (!a) return new Set();
  const out = new Set([...base, ...a.grant]);
  for (const p of a.deny) out.delete(p);
  return out;
}

/** checks before saving an assignment: one home branch, no duplicate open assignment at the same branch */
export function assignmentErrors(next: StaffAssignment, all: StaffAssignment[], s: BranchesSettings): Localized[] {
  const e: Localized[] = [];
  const others = all.filter((a) => a.memberId === next.memberId && !(a.branchId === next.branchId && a.from === next.from));
  if (next.to && next.to < next.from) e.push({ ar: "تاريخ النهاية قبل البداية", en: "End before start" });
  if (!s.staff.multiBranch && others.some((a) => live(a, next.from) && a.branchId !== next.branchId)) e.push({ ar: "الموظف مسجل في فرع تاني (تعدد الفروع مقفول)", en: "Already in another branch (multi-branch is off)" });
  if (next.home && others.some((a) => a.home && live(a, next.from))) e.push({ ar: "للموظف فرع أساسي تاني", en: "Member already has a home branch" });
  if (others.some((a) => a.branchId === next.branchId && live(a, next.from))) e.push({ ar: "الموظف متعين في الفرع ده بالفعل", en: "Already assigned to this branch" });
  return e;
}

/* ───────────── roster ───────────── */

/** a shift as [start, end) minutes from the epoch day of `base` (handles overnight) */
function span(s: Pick<RosterShift, "date" | "start" | "end">, base: string) {
  const off = daysBetween(base, s.date) * 1440;
  const a = off + hm(s.start);
  let b = off + hm(s.end);
  if (b <= a) b += 1440;
  return [a, b] as const;
}
export const shiftHours = (s: Pick<RosterShift, "date" | "start" | "end">) => {
  const [a, b] = span(s, s.date);
  return (b - a) / 60;
};

export interface RosterIssue {
  shiftId: string;
  kind: "overlap" | "rest" | "weekly" | "unassigned";
  message: Localized;
  otherId?: string;
}
/** overlaps (also across branches), too little rest between shifts, too many hours in a week, shifts at a branch the member is not assigned to */
export function rosterIssues(shifts: RosterShift[], assignments: StaffAssignment[], s: BranchesSettings): RosterIssue[] {
  const out: RosterIssue[] = [];
  const byMember = new Map<string, RosterShift[]>();
  for (const sh of shifts) byMember.set(sh.memberId, [...(byMember.get(sh.memberId) ?? []), sh]);
  for (const [, list] of byMember) {
    const base = list.map((x) => x.date).sort()[0];
    const sorted = [...list].sort((a, b) => span(a, base)[0] - span(b, base)[0]);
    for (let i = 0; i < sorted.length; i++) {
      const cur = sorted[i];
      if (!roleAt(cur.memberId, cur.branchId, assignments, cur.date)) out.push({ shiftId: cur.id, kind: "unassigned", message: { ar: "الموظف مش متعين في الفرع ده", en: "Member not assigned to this branch" } });
      const next = sorted[i + 1];
      if (!next) continue;
      const [, endA] = span(cur, base);
      const [startB] = span(next, base);
      if (startB < endA) {
        if (s.staff.crossBranchOverlapBlock || cur.branchId === next.branchId)
          out.push({ shiftId: next.id, otherId: cur.id, kind: "overlap", message: cur.branchId === next.branchId ? { ar: "وردية متداخلة", en: "Overlapping shift" } : { ar: "متداخلة مع وردية في فرع تاني", en: "Overlaps a shift at another branch" } });
      } else if ((startB - endA) / 60 < s.staff.minRestHours)
        out.push({ shiftId: next.id, otherId: cur.id, kind: "rest", message: { ar: `أقل من ${s.staff.minRestHours} ساعة راحة`, en: `Less than ${s.staff.minRestHours}h rest` } });
    }
    // weekly hours, by week starting Saturday (Egyptian week)
    const weeks = new Map<string, { hours: number; last: string }>();
    for (const sh of sorted) {
      const wd = new Date(`${sh.date}T12:00:00Z`).getUTCDay();
      const wk = addDays(sh.date, -((wd + 1) % 7));
      const w = weeks.get(wk) ?? { hours: 0, last: sh.id };
      weeks.set(wk, { hours: w.hours + shiftHours(sh), last: sh.id });
    }
    for (const [, w] of weeks) if (w.hours > s.staff.maxWeeklyHours) out.push({ shiftId: w.last, kind: "weekly", message: { ar: `${w.hours} ساعة في الأسبوع (الحد ${s.staff.maxWeeklyHours})`, en: `${w.hours}h this week (max ${s.staff.maxWeeklyHours})` } });
  }
  return out;
}

/** who is on shift at a branch at this local day + minute (overnight shifts from yesterday count) */
export function onShiftAt(shifts: RosterShift[], branchId: string, day: string, minutes: number): RosterShift[] {
  return shifts.filter((sh) => {
    if (sh.branchId !== branchId) return false;
    const [a, b] = span(sh, day);
    const t = minutes;
    return t >= a && t < b;
  });
}

/** members free to cover a slot at a branch: assigned there (or loanable from another branch), not on a clashing shift */
export function coverCandidates(slot: Pick<RosterShift, "branchId" | "date" | "start" | "end" | "role">, shifts: RosterShift[], assignments: StaffAssignment[], s: BranchesSettings) {
  const members = [...new Set(assignments.filter((a) => live(a, slot.date) && a.role === slot.role).map((a) => a.memberId))];
  const probe = { id: "probe", memberId: "", ...slot };
  return members
    .map((memberId) => {
      const mine = shifts.filter((x) => x.memberId === memberId);
      const clash = rosterIssues([...mine, { ...probe, memberId }], [...assignments, { memberId, branchId: slot.branchId, role: slot.role, home: false, grant: [], deny: [], from: slot.date, to: slot.date }], s).some((i) => (i.shiftId === "probe" || i.otherId === "probe") && (i.kind === "overlap" || i.kind === "rest"));
      const here = !!roleAt(memberId, slot.branchId, assignments, slot.date);
      const hours = mine.filter((x) => daysBetween(x.date, slot.date) >= 0 && daysBetween(x.date, slot.date) < 7).reduce((t, x) => t + shiftHours(x), 0);
      return { memberId, here, clash, hours };
    })
    .filter((c) => !c.clash)
    .sort((a, b) => Number(b.here) - Number(a.here) || a.hours - b.hours);
}

/* ───────────── loans & transfers ───────────── */

export function loanStatus(l: StaffLoan, s: BranchesSettings, today: string): LoanStatus | "returned-due" {
  if (l.approvals.some((a) => a.decision === "reject")) return "rejected";
  const ok = (side: "from" | "to" | "hq") => l.approvals.some((a) => a.side === side && a.decision === "approve");
  const needs = [...(s.staff.loanNeedsBothManagers ? (["from", "to"] as const) : (["to"] as const)), ...(s.staff.loanNeedsHq ? (["hq"] as const) : [])];
  if (!needs.every(ok)) return "requested";
  if (today < l.from) return "approved";
  if (l.kind === "loan" && l.to && today > l.to) return "returned-due";
  return "active";
}
/** the approvals a loan still waits for */
export function pendingSides(l: StaffLoan, s: BranchesSettings): ("from" | "to" | "hq")[] {
  const needs: ("from" | "to" | "hq")[] = [...(s.staff.loanNeedsBothManagers ? (["from", "to"] as const) : (["to"] as const)), ...(s.staff.loanNeedsHq ? (["hq"] as const) : [])];
  return needs.filter((side) => !l.approvals.some((a) => a.side === side));
}
export function loanErrors(l: StaffLoan, s: BranchesSettings, today: string): Localized[] {
  const e: Localized[] = [];
  if (l.fromBranchId === l.toBranchId) e.push({ ar: "نفس الفرع", en: "Same branch" });
  if (l.from < today) e.push({ ar: "البداية في الماضي", en: "Starts in the past" });
  if (l.kind === "loan") {
    if (!l.to) e.push({ ar: "حدد نهاية الإعارة", en: "Set the loan end" });
    else if (daysBetween(l.from, l.to) + 1 > s.staff.maxLoanDays) e.push({ ar: `الإعارة أطول من ${s.staff.maxLoanDays} يوم`, en: `Loan longer than ${s.staff.maxLoanDays} days` });
  } else if (daysBetween(today, l.from) < s.staff.transferNoticeDays) e.push({ ar: `النقل محتاج إخطار ${s.staff.transferNoticeDays} أيام`, en: `Transfer needs ${s.staff.transferNoticeDays} days notice` });
  return e;
}
/** an approved loan / transfer as assignment changes: a loan adds a dated assignment; a transfer ends the old home and opens the new */
export function applyLoan(l: StaffLoan, assignments: StaffAssignment[]): StaffAssignment[] {
  if (l.kind === "loan") return [...assignments, { memberId: l.memberId, branchId: l.toBranchId, role: l.role, home: false, grant: [], deny: [], from: l.from, to: l.to }];
  const dayBefore = addDays(l.from, -1);
  return [
    ...assignments.map((a) => (a.memberId === l.memberId && a.branchId === l.fromBranchId && !a.to ? { ...a, to: dayBefore, home: false } : a)),
    { memberId: l.memberId, branchId: l.toBranchId, role: l.role, home: true, grant: [], deny: [], from: l.from, to: null },
  ];
}

/* ───────────── headcount ───────────── */

export interface HeadcountRow {
  branchId: string;
  role: BranchRole;
  target: number;
  min: number;
  actual: number;
  gap: number;
  status: "ok" | "under" | "critical" | "over";
}
export function headcount(targets: HeadcountTarget[], assignments: StaffAssignment[], day: string): HeadcountRow[] {
  return targets.map((t) => {
    const actual = new Set(assignments.filter((a) => a.branchId === t.branchId && a.role === t.role && live(a, day)).map((a) => a.memberId)).size;
    const gap = actual - t.target;
    return { ...t, actual, gap, status: actual < t.min ? "critical" : gap < 0 ? "under" : gap > 0 ? "over" : "ok" };
  });
}

/** labour cost as bp of sales (null with no sales) */
export const labourBp = (labour: number, sales: number) => (sales > 0 ? Math.round((labour * 10_000) / sales) : null);
