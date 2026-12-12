/** العهدة: ageing, alerts, exit clearance and each employee's custody statement (the documents live in /custody). */
import { useState } from "react";
import { AlarmClock, HandCoins, UserCheck } from "lucide-react";
import { Badge, Select } from "@/ui";
import { Section } from "@/modules/marketing/ui";
import { AGE_BUCKETS, exitClearance, outstanding, statement } from "../custody";
import { useBo } from "../live";
import { Grid, Kv, Money, Table } from "../ui";

const ALERT_LABEL = { overdue: "متأخرة عن ميعاد التسوية", over_limit: "فوق الحد المسموح", exit_open: "موظف مغادر وعهدته مفتوحة", unsigned: "مفيش توقيع استلام", unsupported: "من غير فواتير" } as const;
const STATE = { requested: "مطلوبة", approved: "معتمدة", handed: "مسلّمة", partially_settled: "تسوية جزئية", settled: "متسوية", returned: "مرتجعة", written_off: "مشطوبة", rejected: "مرفوضة" } as const;

export default function CustodyTab() {
  const { d } = useBo();
  const { custody: CUSTODY, employees: EMPLOYEES } = d.set;
  const [pick, setEmp] = useState<string | null>(null);
  const emp = pick ?? Object.keys(EMPLOYEES)[0] ?? "";
  const st = statement(CUSTODY, emp);
  const ex = exitClearance(CUSTODY, emp);
  return (
    <div className="grid gap-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {AGE_BUCKETS.map((b) => (
          <div key={b.id} className="sf-card rounded-[22px] border border-line p-4">
            <p className="text-[13px] font-semibold text-muted">{b.id} يوم</p>
            <p className="mt-1 text-[20px] font-bold"><Money pt={d.custodyAge[b.id].amount} /></p>
            <p className="text-[12.5px] text-muted">{d.custodyAge[b.id].count} عهدة</p>
          </div>
        ))}
      </div>
      <Grid>
        <Section icon={<AlarmClock />} title="تنبيهات العهد">
          <ul className="grid gap-2 text-[13px]">
            {d.custodyAlertList.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2">
                <span>{EMPLOYEES[a.employeeId] ?? a.employeeId} — {ALERT_LABEL[a.kind]}{a.days ? ` (${a.days} يوم)` : ""}</span>
                <Money pt={a.amount} />
              </li>
            ))}
          </ul>
        </Section>
        <Section icon={<UserCheck />} title="كشف حساب وإخلاء طرف" action={<Select aria-label="الموظف" size="sm" value={emp} onChange={(e) => setEmp(e.target.value)} options={Object.entries(EMPLOYEES).map(([value, label]) => ({ value, label }))} />}>
          <Kv k="إخلاء الطرف" v={<Badge tone={ex.cleared ? "ok" : "danger"} size="sm">{ex.cleared ? "ممكن" : `ممنوع — ${ex.open.length} عهدة مفتوحة`}</Badge>} />
          <Kv k="المستحق عليه" v={<Money pt={ex.owed} />} />
          <Kv k="خصومات أصول مرتجعة" v={<Money pt={ex.deductions} />} />
          <Table rows={st} rowKey={(r, i) => `${r.ref}-${i}`} empty="مفيش حركات عهدة نقدية" cols={[
            { key: "a", head: "التاريخ", cell: (r) => <span className="num">{r.at.slice(0, 10)}</span> },
            { key: "t", head: "البيان", cell: (r) => r.text },
            { key: "d", head: "صرف", num: true, cell: (r) => (r.debit ? <Money pt={r.debit} /> : "") },
            { key: "c", head: "تسوية", num: true, cell: (r) => (r.credit ? <Money pt={r.credit} /> : "") },
            { key: "b", head: "الرصيد", num: true, cell: (r) => <Money pt={r.balance} /> },
          ]} />
        </Section>
      </Grid>
      <Section icon={<HandCoins />} title="سجل العهد" subtitle="طلب ← اعتماد ← تسليم بتوقيع ← تسوية بفواتير أو رد ← مقفولة. المستندات والصور في شاشة العهد (/custody).">
        <Table rows={CUSTODY} rowKey={(c) => c.id} cols={[
          { key: "e", head: "الموظف", cell: (c) => EMPLOYEES[c.employeeId] ?? c.employeeId },
          { key: "t", head: "العهدة", cell: (c) => <span>{c.title} <Badge size="sm" tone={c.kind === "cash" ? "brass" : "info"}>{c.kind === "cash" ? "نقدية" : "أصل"}</Badge></span> },
          { key: "s", head: "الحالة", cell: (c) => STATE[c.state] },
          { key: "a", head: "القيمة", num: true, cell: (c) => <Money pt={c.amount} /> },
          { key: "o", head: "المتبقي", num: true, cell: (c) => <Money pt={outstanding(c)} /> },
          { key: "d", head: "الاستحقاق", cell: (c) => <span className="num">{c.dueAt}</span> },
        ]} />
      </Section>
    </div>
  );
}
