/** المخازن: valuation FIFO vs WAC, par & reorder, FEFO batches, receiving against PO, temperature log and par learning. */
import { useState } from "react";
import { PackageCheck, Snowflake, Thermometer, TimerReset, TrendingUp, Warehouse } from "lucide-react";
import { Badge, Segmented } from "@/ui";
import { Section } from "@/modules/marketing/ui";
import { ExportButton } from "../../ui";
import { useBo } from "../live";
import { bestUnit, expiryState, fefoSort, receiveAgainstPo, TEMP_RANGE } from "../stores";
import { Grid, Money, Table } from "../ui";

const NEED = { out: ["نفد", "danger"], below_rop: ["تحت حد الطلب", "warn"], below_par: ["أقل من الحد", "info"], ok: ["كويس", "ok"], over: ["زيادة", "neutral"] } as const;

export default function StoresTab() {
  const { d } = useBo();
  const [method, setMethod] = useState<"wac" | "fifo">("wac");
  const itemName = (id: string) => d.set.items.find((i) => i.id === id)?.name.ar ?? id;
  const whName = d.wn;
  const [pick, setWh] = useState<string | null>(null);
  const wh = pick ?? d.home;
  const rows = d.stock.filter((s) => s.warehouseId === wh);
  // the receiving check on the first open purchase order, with the store man's counted lines (first line a little short,
  // the second short and dearer) so the screen shows what the check catches
  const po = d.set.purchaseOrders.find((x) => x.state === "sent" || x.state === "partial") ?? null;
  const grn = po ? receiveAgainstPo(po, po.lines.map((l, i) => (i === 0 ? { ...l, qty: Math.round(l.qty * 0.975) } : i === 1 ? { ...l, qty: Math.round(l.qty * 0.75), unitPrice: l.unitPrice * 1.05 } : l)), { qtyTolerancePct: d.S<number>("stk.poQtyTolerancePct"), priceTolerancePct: d.S<number>("stk.poPriceTolerancePct") }) : null;
  const total = rows.reduce((a, r) => a + r[method].value, 0);
  return (
    <div className="grid gap-5">
      <Section icon={<Warehouse />} title="رصيد وقيمة المخزون" subtitle={`طريقة التقييم إعداد على مستوى الشركة — الإجمالي ${(total / 100).toLocaleString("en-US")} ج`}
        action={<div className="flex flex-wrap gap-2">
          <Segmented size="sm" label="المخزن" value={wh} onChange={setWh} options={d.stores.map((id) => ({ value: id, label: d.wn(id) }))} />
          <Segmented size="sm" label="التقييم" value={method} onChange={setMethod} options={[{ value: "wac", label: "متوسط مرجح" }, { value: "fifo", label: "الوارد أولاً" }]} />
          <ExportButton size="sm" file={`مخزون-${wh}`} head={["الصنف", "الرصيد", "الوحدة", "القيمة", "الحالة"]} rows={() => rows.map((r) => { const u = bestUnit(r.item, r.qty); return [r.item.name.ar, u.qty, u.unit, r[method].value / 100, NEED[r.need.state][0]]; })} />
        </div>}>
        <Table rows={rows} rowKey={(r) => r.item.id} cols={[
          { key: "n", head: "الصنف", cell: (r) => <span>{r.item.name.ar} <span className="text-[11.5px] text-muted">{{ dry: "جاف", chilled: "مبرد", frozen: "مجمد", ambient: "عادي" }[r.item.storage]}</span></span> },
          { key: "q", head: "الرصيد", num: true, cell: (r) => { const u = bestUnit(r.item, r.qty); return <span className="num">{u.qty.toLocaleString("en-US")} {u.unit}</span>; } },
          { key: "c", head: "تكلفة الوحدة", num: true, cell: (r) => <span className="num">{(r[method].unitCost * (r.item.baseUnit === "pc" ? 1 : 1000) / 100).toFixed(2)}</span> },
          { key: "v", head: "القيمة", num: true, cell: (r) => <Money pt={r[method].value} /> },
          { key: "s", head: "حد الطلب", cell: (r) => <Badge tone={NEED[r.need.state][1]} size="sm">{NEED[r.need.state][0]}</Badge> },
        ]} />
      </Section>

      <Grid>
        <Section icon={<TimerReset />} title="الدفعات والصلاحية (FEFO)" subtitle="الأقرب انتهاءً يتسحب الأول؛ المنتهي يروح للهالك">
          <Table rows={fefoSort(d.set.batches.filter((b) => b.qty > 0))} rowKey={(b) => b.id} cols={[
            { key: "i", head: "الصنف", cell: (b) => itemName(b.itemId) },
            { key: "w", head: "المخزن", cell: (b) => <span className="text-muted">{whName(b.warehouseId)}</span> },
            { key: "l", head: "الدفعة", cell: (b) => <span className="num">{b.lot}</span> },
            { key: "e", head: "الصلاحية", cell: (b) => { const s = expiryState(b, d.today, d.S<number>("stk.nearExpiryDays")); return <span className="flex items-center gap-1.5"><span className="num">{b.expiresAt ?? "—"}</span><Badge size="sm" tone={s === "expired" ? "danger" : s === "near" ? "warn" : "ok"}>{{ expired: "منتهي", near: "قريب", ok: "سليم", none: "—" }[s]}</Badge></span>; } },
          ]} />
        </Section>
        {po && grn ? <Section icon={<PackageCheck />} title={`استلام على أمر الشراء ${po.id}`} subtitle={`سماحية الكمية ${d.S<number>("stk.poQtyTolerancePct")}% والسعر ${d.S<number>("stk.poPriceTolerancePct")}% — الزيادة في السعر توقف الاستلام لحد موافقة المدير. نفس الفحص لاستلام سوق سُفرة (GRN).`}>
          <Table rows={grn.lines} rowKey={(l) => l.itemId} cols={[
            { key: "i", head: "الصنف", cell: (l) => itemName(l.itemId) },
            { key: "o", head: "المطلوب", num: true, cell: (l) => <span className="num">{l.ordered / 1000} كجم</span> },
            { key: "r", head: "المستلم", num: true, cell: (l) => <span className="num">{l.received / 1000} كجم</span> },
            { key: "s", head: "الكمية", cell: (l) => <Badge size="sm" tone={l.status === "ok" ? "ok" : "warn"}>{{ ok: "مطابق", short: "ناقص", over: "زيادة", not_ordered: "مش مطلوب" }[l.status]}</Badge> },
            { key: "p", head: "السعر", cell: (l) => <Badge size="sm" tone={l.priceStatus === "up" ? "danger" : "ok"}>{l.priceStatus === "ok" ? "مطابق" : `${l.priceDiffPct > 0 ? "+" : ""}${l.priceDiffPct.toFixed(1)}%`}</Badge> },
          ]} />
          <p className="mt-2 text-[13px]">حالة الأمر: <Badge size="sm" tone={grn.blocked ? "danger" : "ok"}>{grn.blocked ? "موقوف — محتاج موافقة" : grn.poState}</Badge></p>
        </Section> : <Section icon={<PackageCheck />} title="استلام على أمر شراء"><p className="text-[13px] text-muted">مفيش أوامر شراء مفتوحة</p></Section>}
      </Grid>

      <Grid>
        <Section icon={<Thermometer />} title="سجل الحرارة" subtitle={`المبرد ${TEMP_RANGE.chilled.min}–${TEMP_RANGE.chilled.max}° · المجمد ≤ ${TEMP_RANGE.frozen.max}° · الجاف ${TEMP_RANGE.dry.min}–${TEMP_RANGE.dry.max}°`}>
          {d.temps.length ? d.temps.map((t) => (
            <div key={t.from} className="flex flex-wrap items-center gap-2 rounded-2xl border border-danger/40 bg-danger-soft/40 p-3 text-[13px]">
              <Snowflake className="size-4 text-danger" />
              <span className="font-bold">{whName(t.warehouseId)} — {t.zone}</span>
              <span className="num">{t.from.slice(11, 16)} → {t.to.slice(11, 16)}</span>
              <span>أسوأ قراءة <span className="num">{t.worst}°</span> لمدة <span className="num">{t.minutes}</span> دقيقة</span>
              {t.critical && <Badge tone="danger" size="sm">افحص الدفعات</Badge>}
            </div>
          )) : <p className="text-[13px] text-muted">كل القراءات في الحدود</p>}
        </Section>
        <Section icon={<TrendingUp />} title="حدود طلب متعلمة من الاستهلاك" subtitle="متوسط الاستهلاك × (مدة التوريد + أيام التغطية) + مخزون أمان عند مستوى خدمة 95%">
          <Table rows={d.parSuggestions} rowKey={(p) => p.item.id} cols={[
            { key: "n", head: "الصنف", cell: (p) => p.item.name.ar },
            { key: "c", head: "الحالي", num: true, cell: (p) => { const u = bestUnit(p.item, p.current); return <span className="num">{u.qty} {u.unit}</span>; } },
            { key: "s", head: "المقترح", num: true, cell: (p) => { const u = bestUnit(p.item, p.suggested); return <span className="num font-bold">{u.qty} {u.unit}</span>; } },
            { key: "d", head: "التغيير", num: true, cell: (p) => { const x = ((p.suggested - p.current) / p.current) * 100; return <Badge size="sm" tone={Math.abs(x) > 20 ? "warn" : "neutral"}>{x > 0 ? "+" : ""}{x.toFixed(0)}%</Badge>; } },
          ]} />
        </Section>
      </Grid>
    </div>
  );
}
