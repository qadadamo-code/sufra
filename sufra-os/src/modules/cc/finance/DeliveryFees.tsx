/**
 * رسوم التوصيل الشهرية (Saqr 2026-12-02 9:25): لمقدمي الخدمة اللي طريقة تحصيلهم «رسوم شهرية ثابتة»، المندوب بيحاسب على الفاتورة
 * كاملة، ورسوم الخدمة بتتجمع هنا لكل شهر علشان تتصرف لمقدم الخدمة.
 */
import { useMemo, useState } from "react";
import { Bike } from "lucide-react";
import { useLive } from "@/data/hooks";
import type { Units } from "@/lib/money";
import { Card, CardHeader, EmptyState, Segmented } from "@/ui";
import { ExportButton } from "../ui";
import { collectMode, feeSplit, methodsOf } from "./delivery";
import { fmt } from "./ui";
import { useFinance } from "./useFinance";

const monthName = (m: string) => new Intl.DateTimeFormat("ar-EG-u-nu-latn", { month: "long", year: "numeric" }).format(new Date(`${m}-15T12:00:00Z`));

export default function DeliveryFees() {
  const fin = useFinance();
  const [span, setSpan] = useState<"3" | "6" | "12">("3");
  const monthly = methodsOf(fin.settings).filter((m) => collectMode(m) === "monthly");
  const since = useMemo(() => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); d.setMonth(d.getMonth() - Number(span) + 1); return d.toISOString(); }, [span]);
  const orders = useLive("orders", { where: { mode: "delivery" }, gte: { openedAt: since } }, { enabled: monthly.length > 0 }).data;
  const rows = useMemo(() => {
    const m = new Map<string, { month: string; id: string; name: string; count: number; fee: number; party: number }>();
    for (const o of orders) {
      if (o.status === "void" || !o.deliveryFee) continue;
      const p = monthly.find((x) => x.id === o.delivery?.providerId);
      if (!p) continue;
      const month = o.openedAt.slice(0, 7);
      const k = `${month}|${p.id}`;
      const r = m.get(k) ?? { month, id: p.id, name: p.company.trim() || p.name, count: 0, fee: 0, party: 0 };
      r.count += 1;
      r.fee += o.deliveryFee;
      r.party += feeSplit(p, o.deliveryFee as Units).party;
      m.set(k, r);
    }
    return [...m.values()].sort((a, b) => b.month.localeCompare(a.month) || a.name.localeCompare(b.name, "ar"));
  }, [orders, monthly]);

  if (!monthly.length) return <Card><EmptyState icon={<Bike />} title="مفيش مقدم خدمة برسوم شهرية" body="التقرير ده لمقدمي خدمة التوصيل اللي طريقة تحصيلهم «رسوم شهرية ثابتة» في اعدادات التشغيل > التوصيل." /></Card>;
  return (
    <Card>
      <CardHeader icon={<Bike />} title="رسوم التوصيل الشهرية" subtitle="المندوب بيحاسب على الفاتورة كاملة، ونصيب مقدم الخدمة من الرسوم بيتجمع هنا لكل شهر علشان يتصرفله."
        action={<ExportButton file="رسوم-التوصيل-الشهرية" head={["الشهر", "مقدم الخدمة", "الطلبات", "الرسوم", "نصيب مقدم الخدمة"]} rows={() => rows.map((r) => [monthName(r.month), r.name, r.count, r.fee / 100_000, r.party / 100_000])} />} />
      <div className="px-5 pb-2"><Segmented label="الفترة" value={span} onChange={setSpan} options={[{ value: "3", label: "3 شهور" }, { value: "6", label: "6 شهور" }, { value: "12", label: "سنة" }]} /></div>
      <div className="overflow-x-auto px-5 pb-5">
        {rows.length ? (
          <table className="w-full text-[14px]">
            <thead className="text-muted"><tr><th className="py-2 text-start">الشهر</th><th className="text-start">مقدم الخدمة</th><th className="text-start">الطلبات</th><th className="text-start">الرسوم</th><th className="text-start">نصيب مقدم الخدمة (يتصرف)</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={`${r.month}-${r.id}`} className="border-t border-line"><td className="py-2">{monthName(r.month)}</td><td className="font-semibold">{r.name}</td><td className="num">{r.count}</td><td className="num">{fmt(r.fee as Units)}</td><td className="num font-bold">{fmt(r.party as Units)}</td></tr>)}</tbody>
          </table>
        ) : <EmptyState compact icon={<Bike />} title="مفيش طلبات في الفترة دي" />}
      </div>
    </Card>
  );
}
