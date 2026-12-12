/** المالية: P&L, balance sheet, cash flow, budget vs actual, VAT & ETA readiness, consolidation and the month close. */
import { useMemo, useState } from "react";
import { BookOpenCheck, Building, CalendarCheck, FileSpreadsheet, Landmark, Lock, Receipt, Scale } from "lucide-react";
import { useSession } from "@/auth/session";
import { Badge, Button, Segmented, useToast } from "@/ui";
import { Section } from "@/modules/marketing/ui";
import type { Period } from "@/data/backOfficeTypes";
import { ExportButton } from "../../ui";
import { useArea } from "../../useAccess";
import { useBo } from "../live";
import { PostingError, readyToLock } from "../finance";
import { movePeriod } from "../ops";
import { vatDueDate } from "../vat";
import { Grid, Kv, Money, OkBadge, pctTxt, Table } from "../ui";

export default function FinanceTab() {
  const { d, rows, db } = useBo();
  const { role } = useSession();
  const area = useArea();
  const { toast } = useToast();
  const [view, setView] = useState<"pnl" | "bs" | "cf" | "tb" | "coa">("pnl");
  const accName = (c: string) => d.chart.find((a) => a.code === c)?.name.ar ?? c;
  // the stored months, plus this month (open) until it has a row
  const thisMonth = d.today.slice(0, 7);
  const periods: Period[] = d.set.periods.some((x) => x.month === thisMonth && x.branchId === "all") ? d.set.periods : [...d.set.periods, { month: thisMonth, branchId: "all", state: "open" }];
  const p = d.pnl;
  const move = async (pr: Period, action: "soft_close" | "lock" | "unlock" | "reopen") => {
    try {
      if (action === "lock" && !readyToLock(d.close)) throw new PostingError("قائمة الإقفال فيها بنود لازم تتقفل الأول");
      const next = await movePeriod(db, rows, pr, action, role ?? "");
      toast({ tone: "success", title: `الشهر ${pr.month}: ${next.state}` });
    } catch (e) {
      toast({ tone: "error", title: (e as Error).message });
    }
  };
  const tbRows = useMemo(() => d.tb.map((r) => ({ ...r, name: accName(r.code) })), [d.tb]);

  return (
    <div className="grid gap-5">
      <Section icon={<FileSpreadsheet />} title="القوائم المالية" subtitle="مولّدة من القيود المرحّلة تلقائياً من المبيعات والمشتريات والرواتب والهالك"
        action={<Segmented size="sm" label="القائمة" value={view} onChange={setView} options={[{ value: "pnl", label: "الدخل" }, { value: "bs", label: "الميزانية" }, { value: "cf", label: "التدفقات" }, { value: "tb", label: "ميزان المراجعة" }, { value: "coa", label: "شجرة الحسابات" }]} />}>
        {view === "pnl" && (
          <div className="grid gap-x-8 md:grid-cols-2">
            <div>
              <Kv k="المبيعات" v={<Money pt={p.sales} />} />
              <Kv k="الخصومات" v={<Money pt={-p.discounts} />} />
              <Kv k="صافي المبيعات" v={<Money pt={p.netSales} />} />
              <Kv k="تكلفة الأكل والمشروبات" v={<Money pt={-(p.foodCost + p.beverageCost)} />} />
              <Kv k="الهالك وفروق الجرد" v={<Money pt={-p.waste} />} />
              <Kv k="مجمل الربح" v={<Money pt={p.grossProfit} />} tone="ok" />
            </div>
            <div>
              <Kv k="العمالة" v={<Money pt={-p.labour} />} />
              <Kv k="الإيجار والمرافق" v={<Money pt={-p.occupancy} />} />
              <Kv k="الإهلاك" v={<Money pt={-p.depreciation} />} />
              <Kv k="مصروفات أخرى" v={<Money pt={-(p.marketing + p.admin + p.finance)} />} />
              <Kv k="إيرادات أخرى" v={<Money pt={p.otherIncome} />} />
              <Kv k="صافي الربح" v={<Money pt={p.netProfit} />} tone={p.netProfit < 0 ? "danger" : "ok"} />
            </div>
            <div className="col-span-full mt-3 flex flex-wrap gap-2">
              <Badge tone={p.foodCostPct > 33 ? "warn" : "ok"}>تكلفة الأكل {pctTxt(p.foodCostPct)}</Badge>
              <Badge tone="info">العمالة {pctTxt(p.labourPct)}</Badge>
              <Badge tone={p.primeCostPct > 65 ? "warn" : "ok"}>Prime cost {pctTxt(p.primeCostPct)}</Badge>
              <Badge tone="neutral">هامش الربح {pctTxt(p.netMarginPct)}</Badge>
            </div>
          </div>
        )}
        {view === "bs" && (
          <div>
            <Kv k="إجمالي الأصول" v={<Money pt={d.bs.assets} />} />
            <Kv k="إجمالي الخصوم" v={<Money pt={d.bs.liabilities} />} />
            <Kv k="حقوق الملكية" v={<Money pt={d.bs.equity} />} />
            <Kv k="أرباح الفترة" v={<Money pt={d.bs.currentProfit} />} />
            <Kv k="التوازن" v={<OkBadge ok={d.bs.balanced} yes="متوازنة" no="غير متوازنة" />} />
          </div>
        )}
        {view === "cf" && (
          <div>
            <Kv k="صافي الربح" v={<Money pt={d.cf.netProfit} />} />
            <Kv k="+ الإهلاك (غير نقدي)" v={<Money pt={d.cf.nonCash} />} />
            <Kv k="± رأس المال العامل" v={<Money pt={d.cf.workingCapital} />} />
            <Kv k="التدفق من التشغيل" v={<Money pt={d.cf.operating} />} />
            <Kv k="التدفق من الاستثمار" v={<Money pt={d.cf.investing} />} />
            <Kv k="التدفق من التمويل" v={<Money pt={d.cf.financing} />} />
            <Kv k="صافي التغير في النقدية" v={<Money pt={d.cf.netChange} />} />
            <Kv k="يطابق حسابات النقدية" v={<OkBadge ok={d.cf.reconciles} yes="مطابق" no="غير مطابق" />} />
          </div>
        )}
        {view === "tb" && (
          <>
            <div className="mb-3 flex justify-end"><ExportButton size="sm" file="ميزان-المراجعة" head={["الحساب", "الاسم", "مدين", "دائن", "الرصيد"]} rows={() => tbRows.map((r) => [r.code, r.name, r.debit / 100, r.credit / 100, r.balance / 100])} /></div>
            <Table rows={tbRows} rowKey={(r) => r.code} cols={[
              { key: "c", head: "الحساب", cell: (r) => <span className="num">{r.code}</span> },
              { key: "n", head: "الاسم", cell: (r) => r.name },
              { key: "d", head: "مدين", num: true, cell: (r) => <Money pt={r.debit} /> },
              { key: "k", head: "دائن", num: true, cell: (r) => <Money pt={r.credit} /> },
              { key: "b", head: "الرصيد", num: true, cell: (r) => <Money pt={r.balance} /> },
            ]} />
          </>
        )}
        {view === "coa" && (
          <Table rows={d.chart} rowKey={(a) => a.code} cols={[
            { key: "c", head: "الكود", cell: (a) => <span className={a.postable ? "num" : "num font-bold"}>{a.code}</span> },
            { key: "n", head: "الحساب", cell: (a) => <span className={a.postable ? "" : "font-bold"} style={{ paddingInlineStart: (a.code.length - 1) * 8 }}>{a.name.ar}</span> },
            { key: "e", head: "English", cell: (a) => <span className="text-muted">{a.name.en}</span> },
            { key: "t", head: "النوع", cell: (a) => a.cls },
            { key: "g", head: "مجموعة", cell: (a) => a.group ?? a.cf ?? "" },
          ]} />
        )}
      </Section>

      <Grid>
        <Section icon={<Scale />} title="الموازنة مقابل الفعلي" subtitle="الشهر الحالي — الأحمر تجاوز أكثر من 10%">
          <Table rows={d.budget} rowKey={(r) => `${r.branchId}-${r.account}`} cols={[
            { key: "b", head: "الفرع", cell: (r) => d.bn(r.branchId) },
            { key: "a", head: "البند", cell: (r) => accName(r.account) },
            { key: "bu", head: "الموازنة", num: true, cell: (r) => <Money pt={r.budget} /> },
            { key: "ac", head: "الفعلي", num: true, cell: (r) => <Money pt={r.actual} /> },
            { key: "v", head: "الفرق", num: true, cell: (r) => <Badge tone={r.flagged ? "danger" : r.favourable ? "ok" : "warn"} size="sm">{pctTxt(r.variancePct, 0)}</Badge> },
          ]} />
        </Section>
        <Section icon={<Building />} title="التجميع متعدد الفروع" subtitle={`${d.consolidated.branches} فروع — حذف حساب جاري الفروع`}>
          <Kv k="المبالغ المستبعدة (جاري الفروع)" v={<Money pt={d.consolidated.eliminated} />} />
          <Kv k="فرق غير مطابق" v={<Money pt={d.consolidated.mismatch} />} tone={d.consolidated.mismatch ? "danger" : "ok"} />
          <Kv k="حسابات في الميزان المجمع" v={d.consolidated.tb.length} />
          <p className="mt-2 text-[12.5px] text-muted">مركز تكلفة لكل فرع على كل سطر قيد؛ المصروفات المشتركة بتتوزع بأساس (المبيعات / العمالة / المساحة / بالتساوي) من الإعدادات.</p>
        </Section>
      </Grid>

      <Grid>
        <Section icon={<Receipt />} title="ضريبة القيمة المضافة">
          <Table rows={d.vat} rowKey={(r) => r.month} cols={[
            { key: "m", head: "الشهر", cell: (r) => <span className="num">{r.month}</span> },
            { key: "o", head: "المخرجات", num: true, cell: (r) => <Money pt={r.output} /> },
            { key: "i", head: "المدخلات", num: true, cell: (r) => <Money pt={r.input} /> },
            { key: "c", head: "رصيد مرحل", num: true, cell: (r) => <Money pt={r.carryIn} /> },
            { key: "p", head: "المستحق", num: true, cell: (r) => <Money pt={r.payable} /> },
            { key: "d", head: "آخر موعد", cell: (r) => <span className="num">{vatDueDate(r.month)}</span> },
          ]} />
        </Section>
        <Section icon={<BookOpenCheck />} title="جاهزية الفاتورة الإلكترونية (ETA)" subtitle={`${d.eta.score}% — البيئة: preprod`}>
          <ul className="grid gap-1.5 text-[13px]">
            {d.eta.items.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-2">
                <span>{i.label.ar}{i.fix ? <span className="block text-[12px] text-muted">{i.fix}</span> : null}</span>
                <OkBadge ok={i.ok} />
              </li>
            ))}
          </ul>
        </Section>
      </Grid>

      <Section icon={<CalendarCheck />} title="إقفال الشهر وقفله" subtitle="مفتوح ← إقفال مبدئي (المحاسب بس يقيد) ← مقفول (محدش يقيد). فك القفل للمالك بس وبموافقة.">
        <div className="grid gap-4 md:grid-cols-2">
          <ul className="grid gap-1.5 text-[13px]">
            {d.close.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2">
                <span>{c.label.ar} {c.count ? <span className="num text-muted">({c.count})</span> : null}</span>
                <Badge tone={c.ok ? "ok" : c.blocking ? "danger" : "warn"} size="sm">{c.ok ? "تمام" : c.blocking ? "يمنع القفل" : "تنبيه"}</Badge>
              </li>
            ))}
          </ul>
          <div className="grid content-start gap-2">
            {periods.map((pr) => (
              <div key={`${pr.month}-${pr.branchId}`} className="flex flex-wrap items-center gap-2 rounded-2xl border border-line p-3">
                <span className="num font-bold">{pr.month}</span>{pr.branchId !== "all" && <span className="text-[12.5px] text-muted">{d.bn(pr.branchId)}</span>}
                <Badge tone={pr.state === "locked" ? "danger" : pr.state === "soft_closed" ? "warn" : "ok"} size="sm" icon={pr.state === "locked" ? <Lock className="size-3" /> : undefined}>{{ open: "مفتوح", soft_closed: "إقفال مبدئي", locked: "مقفول" }[pr.state]}</Badge>
                <span className="flex-1" />
                {area.edit && pr.state === "open" && <Button size="sm" variant="secondary" onClick={() => move(pr, "soft_close")}>إقفال مبدئي</Button>}
                {area.edit && pr.state === "soft_closed" && <Button size="sm" variant="secondary" onClick={() => move(pr, "reopen")}>إعادة فتح</Button>}
                {area.edit && pr.state === "soft_closed" && <Button size="sm" onClick={() => move(pr, "lock")}>قفل</Button>}
                {area.edit && pr.state === "locked" && role === "owner" && <Button size="sm" variant="danger-soft" onClick={() => move(pr, "unlock")}>فك القفل</Button>}
              </div>
            ))}
          </div>
        </div>
      </Section>
      <p className="flex items-center gap-2 text-[12.5px] text-muted"><Landmark className="size-4" /> القيود الكاملة وشجرة الحسابات القابلة للتعديل في شاشة الحسابات (/finance)؛ الشاشة دي بتعرض القوائم والقواعد فوقها.</p>
    </div>
  );
}
