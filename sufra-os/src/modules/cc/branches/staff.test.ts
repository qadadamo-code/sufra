import { describe, expect, it } from "vitest";
import type { RosterShift, StaffAssignment, StaffLoan } from "@/data/branchTypes";
import { applyLoan, assignmentErrors, branchesOf, coverCandidates, headcount, labourBp, loanErrors, loanStatus, onShiftAt, pendingSides, permsAt, roleAt, rosterIssues, shiftHours } from "./staff";
import { DEFAULT_SETTINGS, mergeSettings } from "./settings";

const S = DEFAULT_SETTINGS;
const a = (memberId: string, branchId: string, role: StaffAssignment["role"], home = false, extra: Partial<StaffAssignment> = {}): StaffAssignment => ({ memberId, branchId, role, home, grant: [], deny: [], from: "2026-01-01", to: null, ...extra });
const sh = (id: string, memberId: string, branchId: string, date: string, start: string, end: string, role: RosterShift["role"] = "waiter"): RosterShift => ({ id, memberId, branchId, date, start, end, role });
const ASG = [a("m1", "zam", "waiter", true), a("m1", "nasr", "host", false, { grant: ["hall.manage"], deny: ["pos.void"] }), a("m2", "zam", "waiter", true), a("m3", "nasr", "waiter", true), a("m4", "zam", "cashier", true, { to: "2026-06-30" })];

describe("assignments", () => {
  it("branches of a member, home first, ended ones gone", () => {
    expect(branchesOf("m1", ASG, "2026-12-12").map((x) => x.branchId)).toEqual(["zam", "nasr"]);
    expect(branchesOf("m4", ASG, "2026-12-12")).toEqual([]);
    expect(roleAt("m1", "nasr", ASG, "2026-12-12")).toBe("host");
    expect(roleAt("m2", "nasr", ASG, "2026-12-12")).toBeNull();
  });
  it("per-branch permission grants and denies", () => {
    const p = permsAt(["pos.void", "pos.print"], "m1", "nasr", ASG, "2026-12-12");
    expect([...p].sort()).toEqual(["hall.manage", "pos.print"]);
    expect(permsAt(["pos.void"], "m1", "zam", ASG, "2026-12-12").has("pos.void")).toBe(true);
    expect(permsAt(["x"], "m2", "nasr", ASG, "2026-12-12").size).toBe(0);
  });
  it("one home branch, no duplicates, multi-branch switch", () => {
    expect(assignmentErrors(a("m1", "alex", "waiter", true), ASG, S)).toHaveLength(1);
    expect(assignmentErrors(a("m1", "zam", "waiter", false, { from: "2026-02-01" }), ASG, S)).toHaveLength(1);
    expect(assignmentErrors(a("m2", "nasr", "waiter"), ASG, mergeSettings({ staff: { multiBranch: false } }))).toHaveLength(1);
    expect(assignmentErrors(a("m2", "nasr", "waiter"), ASG, S)).toEqual([]);
  });
});

describe("roster", () => {
  it("hours of overnight shifts", () => expect(shiftHours({ date: "2026-12-12", start: "18:00", end: "02:00" })).toBe(8));
  it("flags overlaps across branches, short rest, unassigned branch and weekly hours", () => {
    const shifts = [sh("s1", "m1", "zam", "2026-12-12", "12:00", "20:00"), sh("s2", "m1", "nasr", "2026-12-12", "19:00", "23:00"), sh("s3", "m2", "zam", "2026-12-12", "16:00", "01:00"), sh("s4", "m2", "zam", "2026-12-13", "08:00", "16:00"), sh("s5", "m3", "zam", "2026-12-12", "12:00", "16:00")];
    const kinds = rosterIssues(shifts, ASG, S).map((i) => `${i.shiftId}:${i.kind}`);
    expect(kinds).toContain("s2:overlap");
    expect(kinds).toContain("s4:rest");
    expect(kinds).toContain("s5:unassigned");
    expect(rosterIssues(shifts, ASG, mergeSettings({ staff: { crossBranchOverlapBlock: false } })).map((i) => `${i.shiftId}:${i.kind}`)).not.toContain("s2:overlap");
    const week = ["2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"].map((d, i) => sh(`w${i}`, "m2", "zam", d, "10:00", "19:00"));
    expect(rosterIssues(week, ASG, S).some((i) => i.kind === "weekly")).toBe(true);
  });
  it("who is on shift now, including last night's overnight shift", () => {
    const shifts = [sh("s1", "m1", "zam", "2026-12-11", "18:00", "02:00"), sh("s2", "m2", "zam", "2026-12-12", "12:00", "20:00")];
    expect(onShiftAt(shifts, "zam", "2026-12-12", 60).map((x) => x.id)).toEqual(["s1"]);
    expect(onShiftAt(shifts, "zam", "2026-12-12", 13 * 60).map((x) => x.id)).toEqual(["s2"]);
  });
  it("cover candidates: free people, assigned here first, fewer hours first", () => {
    const shifts = [sh("s1", "m2", "zam", "2026-12-12", "12:00", "20:00")];
    const c = coverCandidates({ branchId: "zam", date: "2026-12-12", start: "18:00", end: "23:00", role: "waiter" }, shifts, ASG, S);
    expect(c.map((x) => x.memberId)).toEqual(["m1", "m3"]);
    expect(c[0].here).toBe(true);
  });
});

describe("loans & transfers", () => {
  const loan: StaffLoan = { memberId: "m2", kind: "loan", fromBranchId: "zam", toBranchId: "nasr", from: "2026-12-13", to: "2026-12-16", reason: "", role: "waiter", requestedBy: "mgr", approvals: [] };
  it("needs both managers by default, then is approved → active → returned-due", () => {
    expect(loanStatus(loan, S, "2026-12-12")).toBe("requested");
    expect(pendingSides(loan, S)).toEqual(["from", "to"]);
    const ok = { ...loan, approvals: [{ by: "x", side: "from" as const, decision: "approve" as const, at: "", note: "" }, { by: "y", side: "to" as const, decision: "approve" as const, at: "", note: "" }] };
    expect(loanStatus(ok, S, "2026-12-12")).toBe("approved");
    expect(loanStatus(ok, S, "2026-12-14")).toBe("active");
    expect(loanStatus(ok, S, "2026-12-17")).toBe("returned-due");
    expect(loanStatus(ok, mergeSettings({ staff: { loanNeedsHq: true } }), "2026-12-14")).toBe("requested");
    expect(loanStatus({ ...loan, approvals: [{ by: "x", side: "to", decision: "reject", at: "", note: "" }] }, S, "2026-12-12")).toBe("rejected");
  });
  it("validates dates, length and notice", () => {
    expect(loanErrors(loan, S, "2026-12-12")).toEqual([]);
    expect(loanErrors({ ...loan, to: "2027-01-30" }, S, "2026-12-12")).toHaveLength(1);
    expect(loanErrors({ ...loan, toBranchId: "zam" }, S, "2026-12-12")).toHaveLength(1);
    expect(loanErrors({ ...loan, kind: "transfer", to: null }, S, "2026-12-12")).toHaveLength(1);
  });
  it("applies a loan as a dated assignment and a transfer as a new home", () => {
    expect(applyLoan(loan, ASG).filter((x) => x.memberId === "m2")).toHaveLength(2);
    const t = applyLoan({ ...loan, kind: "transfer", to: null }, ASG).filter((x) => x.memberId === "m2");
    expect(t.find((x) => x.branchId === "zam")).toMatchObject({ to: "2026-12-12", home: false });
    expect(t.find((x) => x.branchId === "nasr")).toMatchObject({ home: true, to: null });
  });
});

describe("headcount", () => {
  it("compares targets with live assignments", () => {
    const rows = headcount([{ branchId: "zam", role: "waiter", target: 3, min: 2 }, { branchId: "nasr", role: "waiter", target: 3, min: 2 }, { branchId: "zam", role: "cashier", target: 0, min: 0 }], ASG, "2026-12-12");
    expect(rows.map((r) => r.status)).toEqual(["under", "critical", "ok"]);
    expect(rows[0]).toMatchObject({ actual: 2, gap: -1 });
    expect(labourBp(25, 100)).toBe(2500);
    expect(labourBp(1, 0)).toBeNull();
  });
});
