/** 3. موظفين الفروع: who works where and as what, loans and transfers with both managers' approval, headcount, roster clashes. */
import { useMemo, useState } from "react";
import { ArrowLeftRight, CalendarClock, Plus, Users } from "lucide-react";
import { Badge, Button, EmptyState, Input, Segmented, Select, Sheet, Switch, Table, useToast } from "@/ui";
import { useLive } from "@/data/hooks";
import type { BranchRole, RosterShift, StaffAssignment, StaffLoan } from "@/data/branchTypes";
import { useArea } from "../useAccess";
import { Panel } from "./bits";
import { addDoc, patchDoc, putDoc } from "./docs";
import { addDays } from "./geo";
import { BRANCH_ROLES, applyLoan, assignmentErrors, headcount, loanErrors, loanStatus, pendingSides, roleAt, roleLabel, rosterIssues } from "./staff";
import { useBranches } from "./useBranches";

const LOAN_STATUS: Record<string, { ar: string; tone: "neutral" | "ok" | "warn" | "danger" | "info" }> = {
  requested: { ar: "مستني موافقة", tone: "warn" },
  approved: { ar: "موافق عليه", tone: "info" },
  active: { ar: "شغال", tone: "ok" },
  rejected: { ar: "مرفوض", tone: "danger" },
  "returned-due": { ar: "المفروض رجع", tone: "warn" },
  returned: { ar: "رجع", tone: "neutral" },
  cancelled: { ar: "اتلغى", tone: "neutral" },
};
const SIDE: Record<"from" | "to" | "hq", string> = { from: "مدير الفرع اللي طالع منه", to: "مدير الفرع اللي رايح له", hq: "الإدارة" };

export default function StaffTab() {
  const { state, outlets, branches, name, db, perm, today, staff } = useBranches();
  const area = useArea();
  const { toast } = useToast();
  const members = useLive("memberships", { where: { active: true } }).data;
  const rota = useLive("rotaShifts").data;
  const [branchId, setBranchId] = useState("");
  const [view, setView] = useState<"people" | "loans" | "headcount" | "roster">("people");
  const [newAsg, setNewAsg] = useState<StaffAssignment | null>(null);
  const [newLoan, setNewLoan] = useState<StaffLoan | null>(null);
  const s = state.settings;
  const memberName = (id: string) => members.find((m) => m.id === id)?.name ?? "—";
  const asg = state.assignments.map((a) => a.data);
  const live = (a: StaffAssignment) => a.from <= today && (!a.to || a.to >= today);
  const rows = state.assignments.filter((a) => (!branchId || a.data.branchId === branchId) && live(a.data));
  const hc = headcount(state.headcount.map((h) => h.data), asg, today).filter((h) => !branchId || h.branchId === branchId);
  const shifts: RosterShift[] = useMemo(
    () => rota.filter((r) => r.membershipId && r.date >= addDays(today, -1) && r.date <= addDays(today, 7)).map((r) => ({ id: r.id, memberId: r.membershipId!, branchId: r.branchId, date: r.date, start: r.start, end: r.end, role: roleAt(r.membershipId!, r.branchId, asg, r.date) ?? "waiter" })),
    [rota, today, asg],
  );
  const issues = rosterIssues(shifts, asg, s).filter((i) => !branchId || shifts.find((x) => x.id === i.shiftId)?.branchId === branchId);
  const canStaff = area.edit && perm("branches.staff");
  const canLoan = perm("branches.loan");

  const saveAssignment = async (a: StaffAssignment) => {
    const errs = assignmentErrors(a, asg, s);
    if (errs.length) return toast({ title: errs[0].ar, tone: "warn" });
    await addDoc(db, { kind: "assignment", code: `asg:${a.memberId}:${a.branchId}:${a.from}`, name: memberName(a.memberId), branchId: a.branchId, data: a }, "branches.staff.assign");
    setNewAsg(null);
    toast({ title: "اتسجل الموظف في الفرع", tone: "success" });
  };
  const endAssignment = async (id: string, a: StaffAssignment) => {
    await patchDoc(db, id, { data: { ...a, to: today }, status: "ended" }, "branches.staff.end", { to: a.to });
  };
  const requestLoan = async (l: StaffLoan) => {
    const errs = loanErrors(l, s, today);
    if (errs.length) return toast({ title: errs[0].ar, tone: "warn" });
    const n = state.loans.length + 1;
    await addDoc(db, { kind: "loan", code: `LN-${String(n).padStart(4, "0")}`, name: memberName(l.memberId), branchId: l.toBranchId, status: "requested", data: l }, "branches.loan.request");
    setNewLoan(null);
    toast({ title: l.kind === "loan" ? "اتبعت طلب الإعارة للمديرين" : "اتبعت طلب النقل", tone: "success" });
  };
  const decide = async (id: string, l: StaffLoan, side: "from" | "to" | "hq", decision: "approve" | "reject") => {
    const next: StaffLoan = { ...l, approvals: [...l.approvals, { by: staff?.id ?? "", side, decision, at: new Date().toISOString(), note: "" }] };
    const st = loanStatus(next, s, today);
    await patchDoc(db, id, { data: next, status: st === "returned-due" ? "active" : st }, `branches.loan.${decision}`);
    // fully approved: the assignment changes happen now (a loan adds a dated assignment, a transfer moves the home)
    if (st === "approved" || st === "active") {
      const before = new Set(asg.map((a) => JSON.stringify(a)));
      for (const a of applyLoan(next, asg).filter((x) => !before.has(JSON.stringify(x)))) await putDoc(db, { kind: "assignment", code: `asg:${a.memberId}:${a.branchId}:${a.from}`, name: memberName(a.memberId), branchId: a.branchId, data: a }, null, "branches.loan.apply");
      if (next.kind === "transfer") {
        const old = state.assignments.find((r) => r.data.memberId === l.memberId && r.data.branchId === l.fromBranchId && !r.data.to);
        if (old) await patchDoc(db, old.id, { data: { ...old.data, to: addDays(l.from, -1), home: false } }, "branches.transfer.close");
      }
    }
  };

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="العرض" value={view} onChange={setView} options={[{ value: "people", label: "الموظفين" }, { value: "loans", label: "الإعارة والنقل", badge: state.loans.filter((l) => l.status === "requested").length || undefined }, { value: "headcount", label: "العدد المطلوب", badge: (s.staff.headcountAlerts && hc.filter((h) => h.status === "critical" || h.status === "under").length) || undefined }, { value: "roster", label: "تعارض الجداول", badge: issues.length || undefined }]} />
        <Select size="sm" aria-label="الفرع" value={branchId} onChange={(e) => setBranchId(e.target.value)} options={[{ value: "", label: "كل الفروع" }, ...branches.map((b) => ({ value: b.id, label: name(b.id) }))]} />
      </div>

      {view === "people" ? (
        <Panel title="مين شغال فين" subtitle="الموظف ممكن يبقى في أكتر من فرع وبدور مختلف في كل فرع" icon={<Users />} action={canStaff ? <Button size="sm" icon={<Plus />} onClick={() => setNewAsg({ memberId: members[0]?.id ?? "", branchId: branchId || outlets[0]?.id || "", role: "waiter", home: false, grant: [], deny: [], from: today, to: null })}>إضافة لفرع</Button> : null}>
          <Table
            rows={rows}
            rowKey={(r) => r.id}
            empty={<EmptyState compact icon={<Users />} title="مفيش موظفين متسجلين في الفرع ده" />}
            columns={[
              { key: "m", header: "الموظف", cell: (r) => memberName(r.data.memberId) },
              { key: "b", header: "الفرع", cell: (r) => name(r.data.branchId) },
              { key: "r", header: "الدور هنا", cell: (r) => roleLabel(r.data.role).ar },
              { key: "h", header: "", cell: (r) => (r.data.home ? <Badge tone="primary" size="sm">الفرع الأساسي</Badge> : r.data.to ? <Badge tone="info" size="sm">لحد {r.data.to}</Badge> : null) },
              { key: "o", header: "فروع تانية", hideOnMobile: true, cell: (r) => asg.filter((a) => a.memberId === r.data.memberId && a.branchId !== r.data.branchId && live(a)).map((a) => name(a.branchId)).join("، ") || "—" },
              { key: "x", header: "", align: "end", cell: (r) => (canStaff && !r.data.home ? <Button size="sm" variant="ghost" onClick={() => endAssignment(r.id, r.data)}>إنهاء</Button> : null) },
            ]}
          />
        </Panel>
      ) : null}

      {view === "loans" ? (
        <Panel title="الإعارة والنقل بين الفروع" subtitle={`الإعارة لحد ${s.staff.maxLoanDays} يوم · النقل بإخطار ${s.staff.transferNoticeDays} أيام`} icon={<ArrowLeftRight />} action={canLoan ? <Button size="sm" icon={<Plus />} onClick={() => setNewLoan({ memberId: members[0]?.id ?? "", kind: "loan", fromBranchId: outlets[0]?.id ?? "", toBranchId: outlets[1]?.id ?? "", from: today, to: addDays(today, 6), reason: "", role: "waiter", requestedBy: staff?.id ?? "", approvals: [] })}>طلب جديد</Button> : null}>
          <ul className="grid gap-3">
            {state.loans.filter((l) => !branchId || l.data.fromBranchId === branchId || l.data.toBranchId === branchId).map((l) => {
              const st = loanStatus(l.data, s, today);
              const pend = st === "requested" ? pendingSides(l.data, s) : [];
              return (
                <li key={l.id} className="rounded-xl border border-line p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <b>{memberName(l.data.memberId)}</b>
                    <Badge size="sm">{l.data.kind === "loan" ? "إعارة" : "نقل"}</Badge>
                    <Badge size="sm" tone={LOAN_STATUS[st].tone}>{LOAN_STATUS[st].ar}</Badge>
                  </div>
                  <p className="mt-1 text-[13px] text-muted">{name(l.data.fromBranchId)} ← {name(l.data.toBranchId)} · {roleLabel(l.data.role).ar} · من {l.data.from}{l.data.to ? ` لحد ${l.data.to}` : ""}{l.data.reason ? ` · ${l.data.reason}` : ""}</p>
                  {pend.length && canLoan ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {pend.map((side) => (
                        <span key={side} className="flex items-center gap-1 text-[12.5px]">
                          {SIDE[side]}:
                          <Button size="sm" variant="soft" onClick={() => decide(l.id, l.data, side, "approve")}>موافقة</Button>
                          <Button size="sm" variant="ghost" onClick={() => decide(l.id, l.data, side, "reject")}>رفض</Button>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Panel>
      ) : null}

      {view === "headcount" ? (
        <Panel title="العدد المطلوب لكل دور" subtitle="الفعلي من تسجيل الموظفين في الفروع النهارده">
          <Table
            rows={hc}
            rowKey={(r) => `${r.branchId}${r.role}`}
            empty="مفيش أعداد مستهدفة متسجلة"
            columns={[
              { key: "b", header: "الفرع", cell: (r) => name(r.branchId) },
              { key: "r", header: "الدور", cell: (r) => roleLabel(r.role).ar },
              { key: "t", header: "المطلوب", align: "end", cell: (r) => <span className="num">{r.target}</span> },
              { key: "a", header: "الفعلي", align: "end", cell: (r) => <span className="num">{r.actual}</span> },
              { key: "s", header: "", cell: (r) => <Badge size="sm" tone={r.status === "critical" ? "danger" : r.status === "under" ? "warn" : r.status === "over" ? "info" : "ok"}>{r.status === "critical" ? `أقل من الحد الأدنى (${r.min})` : r.status === "under" ? `ناقص ${-r.gap}` : r.status === "over" ? `زيادة ${r.gap}` : "مظبوط"}</Badge> },
            ]}
          />
        </Panel>
      ) : null}

      {view === "roster" ? (
        <Panel title="تعارض الجداول بين الفروع" subtitle={`من جدول الورديات (الموارد البشرية): راحة ${s.staff.minRestHours} ساعات، حد ${s.staff.maxWeeklyHours} ساعة في الأسبوع`} icon={<CalendarClock />}>
          {issues.length ? (
            <ul className="grid gap-2 text-[13.5px]">
              {issues.map((i, k) => {
                const sh = shifts.find((x) => x.id === i.shiftId);
                return <li key={k} className="rounded-xl bg-warn-soft p-2.5">{sh ? `${memberName(sh.memberId)} · ${name(sh.branchId)} · ${sh.date} ${sh.start}–${sh.end}: ` : ""}{i.message.ar}</li>;
              })}
            </ul>
          ) : (
            <EmptyState compact icon={<CalendarClock />} title="مفيش تعارض في الجداول الأسبوع ده" />
          )}
        </Panel>
      ) : null}

      {newAsg ? (
        <Sheet open onClose={() => setNewAsg(null)} title="تسجيل موظف في فرع" footer={<Button onClick={() => saveAssignment(newAsg)}>حفظ</Button>}>
          <div className="grid gap-3">
            <Select label="الموظف" value={newAsg.memberId} onChange={(e) => setNewAsg({ ...newAsg, memberId: e.target.value })} options={members.map((m) => ({ value: m.id, label: m.name }))} />
            <Select label="الفرع" value={newAsg.branchId} onChange={(e) => setNewAsg({ ...newAsg, branchId: e.target.value })} options={branches.map((b) => ({ value: b.id, label: name(b.id) }))} />
            <Select label="الدور في الفرع ده" value={newAsg.role} onChange={(e) => setNewAsg({ ...newAsg, role: e.target.value as BranchRole })} options={BRANCH_ROLES.map((r) => ({ value: r.id, label: r.label.ar }))} />
            <Switch label="ده الفرع الأساسي بتاعه" checked={newAsg.home} onChange={(v) => setNewAsg({ ...newAsg, home: v })} />
            <Input label="من" type="date" value={newAsg.from} onChange={(e) => setNewAsg({ ...newAsg, from: e.target.value })} />
            <Input label="لحد (فاضي = مفتوح)" type="date" value={newAsg.to ?? ""} onChange={(e) => setNewAsg({ ...newAsg, to: e.target.value || null })} />
            {assignmentErrors(newAsg, asg, s).map((e, i) => <p key={i} className="text-[12.5px] text-danger">{e.ar}</p>)}
          </div>
        </Sheet>
      ) : null}
      {newLoan ? (
        <Sheet open onClose={() => setNewLoan(null)} title="إعارة أو نقل موظف" footer={<Button onClick={() => requestLoan(newLoan)}>ابعت الطلب</Button>}>
          <div className="grid gap-3">
            <Segmented label="النوع" value={newLoan.kind} onChange={(k) => setNewLoan({ ...newLoan, kind: k, to: k === "transfer" ? null : addDays(newLoan.from, 6) })} options={[{ value: "loan", label: "إعارة لفترة" }, { value: "transfer", label: "نقل نهائي" }]} />
            <Select label="الموظف" value={newLoan.memberId} onChange={(e) => setNewLoan({ ...newLoan, memberId: e.target.value })} options={members.map((m) => ({ value: m.id, label: m.name }))} />
            <Select label="من فرع" value={newLoan.fromBranchId} onChange={(e) => setNewLoan({ ...newLoan, fromBranchId: e.target.value })} options={outlets.map((b) => ({ value: b.id, label: name(b.id) }))} />
            <Select label="لفرع" value={newLoan.toBranchId} onChange={(e) => setNewLoan({ ...newLoan, toBranchId: e.target.value })} options={outlets.map((b) => ({ value: b.id, label: name(b.id) }))} />
            <Select label="الدور هناك" value={newLoan.role} onChange={(e) => setNewLoan({ ...newLoan, role: e.target.value as BranchRole })} options={BRANCH_ROLES.map((r) => ({ value: r.id, label: r.label.ar }))} />
            <Input label="من يوم" type="date" value={newLoan.from} onChange={(e) => setNewLoan({ ...newLoan, from: e.target.value })} />
            {newLoan.kind === "loan" ? <Input label="لحد يوم" type="date" value={newLoan.to ?? ""} onChange={(e) => setNewLoan({ ...newLoan, to: e.target.value || null })} /> : null}
            <Input label="السبب" value={newLoan.reason} onChange={(e) => setNewLoan({ ...newLoan, reason: e.target.value })} />
            {loanErrors(newLoan, s, today).map((e, i) => <p key={i} className="text-[12.5px] text-danger">{e.ar}</p>)}
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}
