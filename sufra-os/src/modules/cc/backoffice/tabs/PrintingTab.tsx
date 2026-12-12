/** الطباعة: registry with failover, routing simulator, queue monitor, reprint audit, template preview and Arabic shaping. */
import { useMemo, useState } from "react";
import { ListOrdered, Printer, Route as RouteIcon, ScrollText, Type } from "lucide-react";
import { Badge, Input, Segmented } from "@/ui";
import { Section } from "@/modules/marketing/ui";
import type { SaleDoc } from "@/data/backOfficeTypes";
import { forPrinter, queueHealth, registryIssues, renderTemplate, routeOrder, shapeArabic, templateIssues, visualOrder } from "../printing";
import { DEMO_TODAY, PRINT_JOBS, PRINTERS, ROUTES, TEMPLATES } from "../seed";
import { Grid, Table } from "../ui";

const pName = (id: string | null) => PRINTERS.find((p) => p.id === id)?.name ?? "—";
const ORDER = [
  { id: "1", category: "grill", name: "كفتة مشوية", qty: 2 },
  { id: "2", category: "salads", name: "سلطة طحينة", qty: 1 },
  { id: "3", category: "drinks", name: "ليمون نعناع", qty: 3 },
  { id: "4", category: "koshary", name: "كشري كبير", qty: 1, note: "بدون بصل" },
];

export default function PrintingTab() {
  const [channel, setChannel] = useState<SaleDoc["channel"]>("dine_in");
  const [tpl, setTpl] = useState("tp-receipt");
  const [txt, setTxt] = useState("كشري كبير لا بصل 2");
  const tickets = routeOrder(ORDER, channel, "br-zamalek", ROUTES, PRINTERS, "pr-z-cash");
  const q = queueHealth(PRINT_JOBS, `${DEMO_TODAY}T12:05:00Z`, { stuckSec: 30, maxAttempts: 5 });
  const issues = registryIssues(PRINTERS, ROUTES);
  const t = TEMPLATES.find((x) => x.id === tpl)!;
  const preview = useMemo(() => renderTemplate(t, {
    fields: { branch: "فرع الزمالك", number: "1201", date: DEMO_TODAY, station: "مطبخ ساخن", order: "881", table: "12", item: "صلصة طماطم", lot: "L2611", made: DEMO_TODAY, expiresAt: "2026-12-15" },
    items: ORDER.map((o) => ({ name: o.name, qty: o.qty, amount: tpl === "tp-receipt" ? (o.qty * 75).toFixed(2) : undefined, note: o.note })),
    totals: [{ label: "الإجمالي قبل الضريبة", value: "525.00" }, { label: "خدمة 12%", value: "63.00" }, { label: "ضريبة 14%", value: "82.32" }, { label: "الإجمالي", value: "670.32", bold: true }],
    qr: { eta: "https://invoicing.eta.gov.eg/receipts/search/…" },
  }), [t, tpl]);

  return (
    <div className="grid gap-5">
      <Section icon={<Printer />} title="الطابعات" subtitle={issues.length ? `مشاكل في الإعداد: ${issues.join("، ")}` : "الإعداد سليم: مفيش لفّ في الطابعات البديلة"}>
        <Table rows={PRINTERS} rowKey={(p) => p.id} cols={[
          { key: "n", head: "الطابعة", cell: (p) => <span className="font-semibold">{p.name}</span> },
          { key: "b", head: "الفرع", cell: (p) => (p.branchId === "br-zamalek" ? "الزمالك" : "المعادي") },
          { key: "k", head: "النوع", cell: (p) => ({ receipt: "فاتورة", kitchen: "مطبخ", label: "ملصقات", report: "تقارير" })[p.kind] },
          { key: "c", head: "الاتصال", cell: (p) => <span className="num text-muted">{p.connection} {p.address}</span> },
          { key: "w", head: "الورق", cell: (p) => <span className="num">{p.width}mm · {p.codepage}</span> },
          { key: "s", head: "الحالة", cell: (p) => <Badge size="sm" tone={p.online ? "ok" : "danger"} dot>{p.online ? "متصلة" : "مفصولة"}</Badge> },
          { key: "f", head: "البديلة", cell: (p) => pName(p.failoverId ?? null) },
        ]} />
      </Section>

      <Grid>
        <Section icon={<RouteIcon />} title="محاكي التوجيه" subtitle="الفئة والقناة ← المحطة ← الطابعة، والبديلة لو الأصلية مفصولة"
          action={<Segmented size="sm" label="القناة" value={channel} onChange={setChannel} options={[{ value: "dine_in", label: "صالة" }, { value: "takeaway", label: "تيك أواي" }, { value: "delivery", label: "توصيل" }]} />}>
          <ul className="grid gap-2 text-[13px]">
            {tickets.map((k) => (
              <li key={k.station} className="rounded-2xl border border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold">{k.station}</span>
                  <span>← {pName(k.printerId)}</span>
                  {k.rerouted && <Badge size="sm" tone="warn">اتحولت من {pName(k.intendedPrinterId)}</Badge>}
                  {!k.printerId && <Badge size="sm" tone="danger">مفيش طابعة متاحة — في الطابور</Badge>}
                </div>
                <p className="mt-1 text-muted">{k.lines.map((l) => `${l.qty}× ${l.name}`).join("، ")}</p>
              </li>
            ))}
          </ul>
        </Section>
        <Section icon={<ListOrdered />} title="طابور الطباعة" subtitle={q.healthy ? "سليم" : "فيه مهام محتاجة تدخل"}>
          <Table rows={PRINT_JOBS} rowKey={(j) => j.id} cols={[
            { key: "r", head: "المستند", cell: (j) => <span className="num">{j.ref}</span> },
            { key: "p", head: "الطابعة", cell: (j) => pName(j.printerId) },
            { key: "s", head: "الحالة", cell: (j) => {
              const stuck = q.stuck.some((x) => x.id === j.id), dead = q.deadLetter.some((x) => x.id === j.id), retry = q.retryNow.some((x) => x.id === j.id);
              return <Badge size="sm" tone={dead || stuck ? "danger" : retry ? "warn" : j.state === "printed" ? "ok" : "neutral"}>{dead ? "فشلت نهائياً" : stuck ? "عالقة" : retry ? "إعادة محاولة" : { queued: "في الانتظار", sending: "بتتبعت", printed: "اتطبعت", failed: "فشلت", rerouted: "اتحولت", cancelled: "اتلغت" }[j.state]}</Badge>;
            } },
            { key: "a", head: "محاولات", num: true, cell: (j) => j.attempts },
            { key: "x", head: "إعادة طباعة", cell: (j) => (j.reprintOf ? <span className="text-[12px] text-muted">نسخة من {j.reprintOf} — {j.reason} ({j.by})</span> : "") },
          ]} />
        </Section>
      </Grid>

      <Grid>
        <Section icon={<ScrollText />} title="معاينة القالب" subtitle={templateIssues(t, { etaOn: true }).length ? `ناقص: ${templateIssues(t, { etaOn: true }).join("، ")}` : "القالب كامل"}
          action={<Segmented size="sm" label="القالب" value={tpl} onChange={setTpl} options={TEMPLATES.map((x) => ({ value: x.id, label: x.name }))} />}>
          <pre dir="rtl" className="overflow-x-auto rounded-2xl bg-surface-2 p-3 font-mono text-[12px] leading-5">
            {preview.map((l, i) => (l.kind === "text" ? <div key={i} className={l.bold ? "font-bold" : ""}>{l.text}</div> : <div key={i} className="text-center text-muted">[{({ logo: "الشعار", qr: "QR", barcode: "باركود", cut: "قص" } as const)[l.kind]}]</div>))}
          </pre>
        </Section>
        <Section icon={<Type />} title="تشكيل العربي للطابعات" subtitle="للطابعات اللي مبتعرفش تشبك الحروف: أشكال الحروف المتصلة + لام ألف + ترتيب من اليمين">
          <Input label="نص" value={txt} onChange={(e) => setTxt(e.target.value)} />
          <div className="mt-3 grid gap-1.5 text-[13px]">
            <div><span className="text-muted">مُشكَّل: </span><span className="font-mono">{shapeArabic(txt)}</span></div>
            <div><span className="text-muted">ترتيب الطباعة: </span><span className="font-mono" dir="ltr">{visualOrder(shapeArabic(txt))}</span></div>
            <div><span className="text-muted">لطابعة cp864: </span><span className="font-mono" dir="ltr">{forPrinter(txt, { codepage: "cp864" })}</span></div>
          </div>
        </Section>
      </Grid>
    </div>
  );
}
