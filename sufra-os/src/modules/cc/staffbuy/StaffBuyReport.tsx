/** تقرير مشتريات الموظفين على حسابهم في الشهر (Saqr 2026-12-04): العدد، قبل الخصم، وجبة الوردية، الخصم، واللي اتخصم من مرتبه. */
import { useMemo, useState } from "react";
import { ShoppingBag } from "lucide-react";
import { useLive } from "@/data/hooks";
import { formatMoney, type Units } from "@/lib/money";
import { Card, CardHeader, Input, Table } from "@/ui";
import { ExportButton } from "../ui";
import { monthOf, requestOf } from "./model";

const egp = (u: Units) => formatMoney(u, { lang: "ar" });
interface Row { id: string; name: string; n: number; gross: Units; meal: Units; discount: Units; amount: Units }

export function StaffBuyReport() {
  const [month, setMonth] = useState(monthOf(new Date().toISOString()));
  const used = useLive("staffRequests", { where: { kind: "request", status: "used" } }).data;
  const rows = useMemo(() => {
    const m = new Map<string, Row>();
    for (const r of used) {
      if (r.status !== "used" || monthOf(r.createdAt) !== month) continue;
      const d = requestOf(r);
      const k = r.memberId ?? d.name;
      const x = m.get(k) ?? { id: k, name: d.name, n: 0, gross: 0, meal: 0, discount: 0, amount: 0 };
      x.n++;
      x.gross += d.gross || 0;
      x.meal += d.meal || 0;
      x.discount += d.discount || 0;
      x.amount += r.amount;
      m.set(k, x);
    }
    return [...m.values()].sort((a, b) => b.amount - a.amount);
  }, [used, month]);
  const total = rows.reduce((s, r) => s + r.amount, 0);
  return (
    <Card>
      <CardHeader icon={<ShoppingBag />} title="مشتريات الموظفين على حسابهم" subtitle={`الإجمالي ${egp(total)} · بيتخصم من المرتبات`}
        action={<div className="flex items-end gap-2"><Input label="الشهر" type="month" dir="ltr" value={month} onChange={(e) => setMonth(e.target.value)} /><ExportButton size="sm" file={`مشتريات الموظفين ${month}`} head={["الموظف", "عدد الفواتير", "قبل الخصم", "وجبة الوردية", "الخصم", "على حسابه"]} rows={() => rows.map((r) => [r.name, r.n, r.gross / 100000, r.meal / 100000, r.discount / 100000, r.amount / 100000])} /></div>} />
      <Table rows={rows} rowKey={(r) => r.id} empty="مفيش مشتريات للموظفين في الشهر ده."
        columns={[
          { key: "n", header: "الموظف", cell: (r) => r.name },
          { key: "c", header: "الفواتير", align: "end", cell: (r) => r.n },
          { key: "g", header: "قبل الخصم", align: "end", cell: (r) => egp(r.gross) },
          { key: "m", header: "وجبة الوردية", align: "end", cell: (r) => egp(r.meal) },
          { key: "d", header: "الخصم", align: "end", cell: (r) => egp(r.discount) },
          { key: "a", header: "على حسابه", align: "end", cell: (r) => <b>{egp(r.amount)}</b> },
        ]} />
    </Card>
  );
}
