/** الطباعة: registry with failover, routing simulator, queue monitor, reprint audit, template preview and Arabic shaping. */
import { useMemo, useState } from "react";
import { ListOrdered, Printer, Route as RouteIcon, Type } from "lucide-react";
import { Badge, Input, Segmented } from "@/ui";
import { Section } from "@/modules/marketing/ui";
import type { SaleDoc } from "@/data/backOfficeTypes";
import { useBo } from "../live";
import { forPrinter, queueHealth, registryIssues, routeOrder, shapeArabic, visualOrder } from "../printing";
import { Grid, Table } from "../ui";
import { TemplateDesigner } from "./TemplateDesigner";

const ORDER = [
  { id: "1", category: "grill", name: "كفتة مشوية", qty: 2 },
  { id: "2", category: "salads", name: "سلطة طحينة", qty: 1 },
  { id: "3", category: "drinks", name: "ليمون نعناع", qty: 3 },
  { id: "4", category: "koshary", name: "كشري كبير", qty: 1, note: "بدون بصل" },
];

export default function PrintingTab() {
  const { d } = useBo();
  const { printers: PRINTERS, routes: ROUTES, printJobs: PRINT_JOBS } = d.set;
  const pName = (id: string | null) => PRINTERS.find((p) => p.id === id)?.name ?? "—";
  const [channel, setChannel] = useState<SaleDoc["channel"]>("dine_in");
  const [txt, setTxt] = useState("كشري كبير لا بصل 2");
  const [pickBranch, setBranch] = useState<string | null>(null);
  const branchId = pickBranch ?? PRINTERS[0]?.branchId ?? d.set.branches[0]?.id ?? "";
  const fallback = PRINTERS.find((p) => p.branchId === branchId && p.kind === "receipt")?.id;
  const tickets = routeOrder(ORDER, channel, branchId, ROUTES, PRINTERS, fallback);
  // the queue is judged against the newest job (stored jobs are history); live printing reports its own clock
  const lastJob = PRINT_JOBS.reduce((a, j) => (j.createdAt > a ? j.createdAt : a), "");
  const q = queueHealth(PRINT_JOBS, lastJob ? new Date(Date.parse(lastJob) + 60_000).toISOString() : new Date().toISOString(), { stuckSec: d.S<number>("prt.stuckSeconds"), maxAttempts: d.S<number>("prt.maxAttempts") });
  const issues = registryIssues(PRINTERS, ROUTES);
  const branches = useMemo(() => [...new Set(PRINTERS.map((p) => p.branchId))], [PRINTERS]);

  return (
    <div className="grid gap-5">
      <Section icon={<Printer />} title="الطابعات" subtitle={issues.length ? `مشاكل في الإعداد: ${issues.join("، ")}` : "الإعداد سليم: مفيش لفّ في الطابعات البديلة"}>
        <Table rows={PRINTERS} rowKey={(p) => p.id} cols={[
          { key: "n", head: "الطابعة", cell: (p) => <span className="font-semibold">{p.name}</span> },
          { key: "b", head: "الفرع", cell: (p) => d.bn(p.branchId) },
          { key: "k", head: "النوع", cell: (p) => ({ receipt: "فاتورة", kitchen: "مطبخ", label: "ملصقات", report: "تقارير" })[p.kind] },
          { key: "c", head: "الاتصال", cell: (p) => <span className="num text-muted">{p.connection} {p.address}</span> },
          { key: "w", head: "الورق", cell: (p) => <span className="num">{p.width}mm · {p.codepage}</span> },
          { key: "s", head: "الحالة", cell: (p) => <Badge size="sm" tone={p.online ? "ok" : "danger"} dot>{p.online ? "متصلة" : "مفصولة"}</Badge> },
          { key: "f", head: "البديلة", cell: (p) => pName(p.failoverId ?? null) },
        ]} />
      </Section>

      <Grid>
        <Section icon={<RouteIcon />} title="محاكي التوجيه" subtitle="الفئة والقناة ← المحطة ← الطابعة، والبديلة لو الأصلية مفصولة"
          action={<div className="flex flex-wrap gap-2">
            {branches.length > 1 && <Segmented size="sm" label="الفرع" value={branchId} onChange={setBranch} options={branches.map((b) => ({ value: b, label: d.bn(b) }))} />}
            <Segmented size="sm" label="القناة" value={channel} onChange={setChannel} options={[{ value: "dine_in", label: "صالة" }, { value: "takeaway", label: "تيك أواي" }, { value: "delivery", label: "توصيل" }]} />
          </div>}>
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

      <TemplateDesigner />

      <Grid>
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
