/** اللوحة: the numbers that matter today and the smart layer's alerts, most urgent first. */
import { useState } from "react";
import { AlertTriangle, Banknote, BrainCircuit, HandCoins, Percent, ShieldCheck, TrendingUp, Warehouse } from "lucide-react";
import { Badge, Segmented, StatTile } from "@/ui";
import { Section } from "@/modules/marketing/ui";
import type { Severity } from "@/data/backOfficeTypes";
import { backOffice } from "../data";
import { fmtEgp } from "../money";
import { Grid, pctTxt, SEV_LABEL, SEV_TONE } from "../ui";

export default function OverviewTab() {
  const d = backOffice();
  const [sev, setSev] = useState<Severity | "all">("all");
  const shown = d.alerts.filter((a) => sev === "all" || a.severity === sev);
  const short = d.cashiers.reduce((a, c) => a + Math.min(0, c.totalDiff), 0);
  const openCustody = Object.values(d.custodyAge).reduce((a, b) => a + b.amount, 0);
  const stockValue = d.stock.reduce((a, s) => a + s.wac.value, 0);
  return (
    <div className="grid gap-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile index={0} icon={<TrendingUp />} label="صافي المبيعات (30 يوم)" value={fmtEgp(d.pnl.netSales)} sub={`صافي الربح ${pctTxt(d.pnl.netMarginPct)}`} />
        <StatTile index={1} icon={<Percent />} tone={d.pnl.foodCostPct > 33 ? "warn" : "ok"} label="تكلفة الأكل" value={pctTxt(d.pnl.foodCostPct)} sub={`Prime cost ${pctTxt(d.pnl.primeCostPct)}`} />
        <StatTile index={2} icon={<Banknote />} tone={short < 0 ? "danger" : "ok"} label="عجز الكاشير (10 أيام)" value={fmtEgp(short)} sub={`الخزينة ${fmtEgp(d.safe)}`} />
        <StatTile index={3} icon={<HandCoins />} tone="brass" label="عهد مفتوحة" value={fmtEgp(openCustody)} sub={`${d.custodyAlertList.length} تنبيه`} />
        <StatTile index={4} icon={<Warehouse />} label="قيمة المخزون (متوسط مرجح)" value={fmtEgp(stockValue)} sub={`${d.stock.filter((s) => s.need.state === "out" || s.need.state === "below_rop").length} صنف تحت حد الطلب`} />
        <StatTile index={5} icon={<AlertTriangle />} tone={d.temps.some((t) => t.critical) ? "danger" : "ok"} label="الحرارة" value={d.temps.length ? `${d.temps.length} خروج` : "سليمة"} sub="آخر 24 ساعة" />
        <StatTile index={6} icon={<ShieldCheck />} tone={d.backup.state === "ok" ? "ok" : "warn"} label="النسخ الاحتياطي" value={d.backup.state === "ok" ? "سليم" : "متأخر"} sub={`فشل متتالي: ${d.backup.failuresInRow}`} />
        <StatTile index={7} icon={<BrainCircuit />} tone="info" label="جاهزية الفاتورة الإلكترونية" value={`${d.eta.score}%`} sub={d.eta.ready ? "جاهزة" : "needs owner setup"} />
      </div>

      <Section icon={<BrainCircuit />} title="التنبيهات الذكية" subtitle="فروق الكاشير غير المعتادة، الإلغاء ثم العجز، انحراف تكلفة الأطباق، أطباق تُقترح قبل انتهاء الخامات، وحدود الطلب المتعلمة من الاستهلاك"
        action={<Segmented size="sm" label="الأهمية" value={sev} onChange={setSev} options={[{ value: "all", label: "الكل" }, { value: "critical", label: "حرج" }, { value: "warn", label: "تنبيه" }, { value: "info", label: "اقتراح" }]} />}>
        {shown.length ? (
          <ul className="grid gap-2">
            {shown.map((a) => (
              <li key={a.id} className="flex items-start gap-3 rounded-2xl border border-line bg-surface-2/50 p-3">
                <Badge tone={SEV_TONE[a.severity]} size="sm" dot>{SEV_LABEL[a.severity]}</Badge>
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-bold">{a.title.ar}</p>
                  <p className="text-[13px] text-muted">{a.detail}</p>
                </div>
              </li>
            ))}
          </ul>
        ) : <p className="py-6 text-center text-[13px] text-muted">مفيش تنبيهات بالمستوى ده</p>}
      </Section>

      <Grid>
        <Section title="الفروع (آخر 30 يوم)">
          {Object.entries(d.pnlByBranch).map(([b, p]) => (
            <div key={b} className="flex items-center justify-between border-b border-line/60 py-2 text-[13.5px] last:border-0">
              <span className="font-semibold">{b === "br-zamalek" ? "الزمالك" : "المعادي"}</span>
              <span className="num">{fmtEgp(p.netSales)}</span>
              <Badge tone={p.foodCostPct > 33 ? "warn" : "ok"} size="sm">{pctTxt(p.foodCostPct)} أكل</Badge>
              <span className="num text-muted">{pctTxt(p.netMarginPct)} ربح</span>
            </div>
          ))}
        </Section>
        <Section title="محتاج إعداد من المالك">
          <ul className="grid gap-1.5 text-[13px]">
            {d.setup.map((s) => (
              <li key={s.env} className="flex items-center justify-between gap-2">
                <span>{s.ar}</span>
                <Badge tone={s.ok ? "ok" : "warn"} size="sm">{s.ok ? "متاح" : `needs owner setup: ${s.env}`}</Badge>
              </li>
            ))}
          </ul>
        </Section>
      </Grid>
    </div>
  );
}
