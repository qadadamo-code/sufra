/** 4. توريد الفروع: where each branch gets its goods, transfers between branches with documents, budgets and approval chains. */
import { useMemo, useState } from "react";
import { ArrowLeftRight, Lightbulb, MapPin, Printer, Wallet } from "lucide-react";
import { Badge, Button, EmptyState, Input, Segmented, Select, Sheet, Table, useToast } from "@/ui";
import type { GeoPoint, TransferDoc, TransferStatus } from "@/data/branchTypes";
import { useArea } from "../useAccess";
import { Meter, Panel } from "./bits";
import { addDoc, patchDoc } from "./docs";
import { localParts } from "./geo";
import { approversFor, budgetCheck, canMoveTransfer, moveTransfer, nextTransferNumber, rankSources, transferIdeas, transferNext, transferValue, variances } from "./sourcing";
import { useBranches, pct } from "./useBranches";

const T_STATUS: Record<TransferStatus, { ar: string; tone: "neutral" | "ok" | "warn" | "danger" | "info" | "primary" }> = {
  draft: { ar: "مسودة", tone: "neutral" },
  requested: { ar: "مطلوب", tone: "warn" },
  approved: { ar: "موافق عليه", tone: "info" },
  dispatched: { ar: "خرج من الفرع", tone: "primary" },
  received: { ar: "اتستلم", tone: "ok" },
  partial: { ar: "استلام ناقص", tone: "warn" },
  rejected: { ar: "مرفوض", tone: "danger" },
  cancelled: { ar: "اتلغى", tone: "neutral" },
};
const KIND: Record<string, string> = { warehouse: "مخزن", central_kitchen: "مطبخ مركزي", supplier: "مورد", branch: "فرع" };
const ROLE: Record<string, string> = { manager: "مدير الفرع", owner: "صاحب المحل", admin: "الإدارة", accountant: "المحاسب", hq: "الإدارة" };

export default function SourcingTab() {
  const { state, outlets, branches, name, db, perm, money, staff, profileOf, today } = useBranches();
  const area = useArea();
  const { toast } = useToast();
  const [view, setView] = useState<"sources" | "transfers" | "budgets" | "ideas">("transfers");
  const [branchId, setBranchId] = useState(outlets[0]?.id ?? "");
  const [open, setOpen] = useState<string | null>(null);
  const s = state.settings;
  const geo = (id: string): GeoPoint | null => profileOf(id)?.data.geo ?? null;
  const month = today.slice(0, 7);
  const nodes = state.sources.map((x) => x.data);
  const ranked = useMemo(() => {
    const g = geo(branchId);
    if (!g) return [];
    const cats = [...new Set(["*", ...state.sourcing.filter((r) => r.data.branchId === branchId).map((r) => r.data.category), ...nodes.flatMap((n) => n.categories)])];
    return cats.map((c) => ({ category: c, options: rankSources({ id: branchId, geo: g }, c === "*" ? "" : c, nodes, state.sourcing.map((r) => r.data), s, Date.now()) }));
  }, [branchId, nodes, state.sourcing, s]); // eslint-disable-line react-hooks/exhaustive-deps
  const ideas = useMemo(() => transferIdeas(state.stock, Object.fromEntries(branches.map((b) => [b.id, geo(b.id)])), s), [state.stock, branches, s]); // eslint-disable-line react-hooks/exhaustive-deps
  const canMove = area.edit && perm("branches.transfer");
  const isHq = perm("branches.budget") || staff?.role === "owner" || staff?.role === "admin";

  const createFromIdea = async (i: (typeof ideas)[number]) => {
    const number = nextTransferNumber(state.transfers.map((t) => t.data.number));
    const doc: TransferDoc = { number, fromBranchId: i.fromBranchId, toBranchId: i.toBranchId, fromLocationId: null, toLocationId: null, status: "requested", reason: "اقتراح تحويل من الزيادة للنقص", needBy: null, lines: [{ itemId: i.itemId, name: i.name, unit: i.unit, qty: i.qty, sentQty: null, receivedQty: null, unitCost: Math.round(i.value / Math.max(1, i.qty)) }], history: [{ at: new Date().toISOString(), by: staff?.id ?? "", action: "requested", note: "من الاقتراحات" }] };
    await addDoc(db, { kind: "transfer", code: number, name: doc.reason, branchId: doc.toBranchId, status: "requested", amount: transferValue(doc.lines), data: doc }, "branches.transfer.request");
    toast({ title: `اتعمل طلب تحويل ${number}`, tone: "success" });
  };

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="العرض" value={view} onChange={setView} options={[{ value: "transfers", label: "التحويلات", badge: state.transfers.filter((t) => ["requested", "approved", "dispatched"].includes(t.data.status)).length || undefined }, { value: "sources", label: "مصادر التوريد" }, { value: "budgets", label: "الميزانيات والموافقات" }, { value: "ideas", label: "اقتراحات التحويل", badge: ideas.length || undefined }]} />
        {view === "sources" ? <Select size="sm" aria-label="الفرع" value={branchId} onChange={(e) => setBranchId(e.target.value)} options={outlets.map((b) => ({ value: b.id, label: name(b.id) }))} /> : null}
      </div>

      {view === "transfers" ? (
        <Panel title="التحويلات بين الفروع" subtitle={`فوق ${money(s.sourcing.transferApprovalAbove)} تحتاج موافقة الإدارة · ${s.sourcing.transferPricing === "cost" ? "بالتكلفة" : `بالتكلفة + ${pct(s.sourcing.transferMarkupBp)}`}`} icon={<ArrowLeftRight />}>
          <Table
            rows={state.transfers}
            rowKey={(r) => r.id}
            onRowClick={(r) => setOpen(r.id)}
            empty={<EmptyState compact icon={<ArrowLeftRight />} title="مفيش تحويلات لسه" />}
            columns={[
              { key: "n", header: "رقم", cell: (r) => <span className="num">{r.data.number}</span> },
              { key: "f", header: "من", cell: (r) => name(r.data.fromBranchId) },
              { key: "t", header: "إلى", cell: (r) => name(r.data.toBranchId) },
              { key: "v", header: "القيمة", align: "end", cell: (r) => <span className="num">{money(transferValue(r.data.lines))}</span> },
              { key: "s", header: "الحالة", cell: (r) => <Badge size="sm" tone={T_STATUS[r.data.status].tone}>{T_STATUS[r.data.status].ar}</Badge> },
            ]}
          />
        </Panel>
      ) : null}

      {view === "sources" ? (
        <Panel title={`مصادر ${name(branchId)}`} subtitle={`الطريقة: ${s.sourcing.routing === "nearest" ? "الأقرب" : s.sourcing.routing === "fixed" ? "مصدر ثابت" : "الأرخص"}${s.sourcing.preferInternal ? " · المصادر الداخلية الأول" : ""}`} icon={<MapPin />}>
          {!geo(branchId) ? (
            <EmptyState compact icon={<MapPin />} title="الفرع مالوش موقع" body="حط خط العرض والطول في بيانات الفرع عشان نحسب الأقرب." />
          ) : (
            <ul className="grid gap-3">
              {ranked.map((r) => (
                <li key={r.category} className="rounded-xl border border-line p-3">
                  <p className="mb-2 font-semibold">{r.category === "*" ? "كل الأصناف" : r.category}</p>
                  {r.options.length ? (
                    <ol className="grid gap-1 text-[13px]">
                      {r.options.slice(0, 3).map((o, i) => (
                        <li key={o.source.id} className="flex flex-wrap items-center gap-2">
                          <span className="num w-4 text-muted">{i + 1}</span>
                          <b>{o.source.name}</b>
                          <Badge size="sm">{KIND[o.source.kind]}</Badge>
                          <span className="num text-muted">{o.km} كم · يوصل {o.eta}</span>
                          <Badge size="sm" tone={o.reason === "fixed" ? "primary" : "neutral"}>{o.reason === "fixed" ? "ثابت" : o.reason === "fallback" ? "بديل" : o.reason === "cheapest" ? "الأرخص" : "الأقرب"}</Badge>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="text-[13px] text-danger">مفيش مصدر بيغطي الفرع ده للفئة دي</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      ) : null}

      {view === "budgets" ? (
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel title={`ميزانيات الشراء ${month}`} subtitle={s.sourcing.budgetHardStop ? "تخطي الميزانية بيوقف الطلب" : "تخطي الميزانية تحذير بس"} icon={<Wallet />}>
            <ul className="grid gap-3">
              {state.budgets.filter((b) => b.data.month === month).map((b) => {
                const c = budgetCheck(state.budgets.map((x) => x.data), b.data.branchId, month, b.data.category, 0, s);
                return (
                  <li key={b.id} className="grid gap-1">
                    <div className="flex justify-between text-[13.5px]"><span>{name(b.data.branchId)} · {b.data.category === "*" ? "كل الفئات" : b.data.category}</span><span className="num">{money(c.spent)} / {money(c.budget)}</span></div>
                    <Meter value={c.usedBp / 100} tone={c.state === "over" ? "danger" : c.state === "warn" ? "warn" : "ok"} />
                  </li>
                );
              })}
            </ul>
          </Panel>
          <Panel title="سلاسل الموافقة" subtitle="مين يوافق على إيه حسب القيمة">
            <ul className="grid gap-2 text-[13.5px]">
              {state.chains.map((c) => (
                <li key={c.id} className="rounded-xl border border-line p-2.5">
                  <b>{c.data.kind === "purchase" ? "الشراء" : c.data.kind === "transfer" ? "التحويلات" : c.data.kind === "expense" ? "المصروفات" : "الإعارة"}</b> · {c.data.branchId ? name(c.data.branchId) : "كل الفروع"}
                  <p className="text-muted">{c.data.tiers.map((t) => `فوق ${money(t.above)}: ${ROLE[t.role] ?? t.role}`).join(" ← ")}</p>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      ) : null}

      {view === "ideas" ? (
        <Panel title="اقتراحات التحويل" subtitle={`فرع عنده أكتر من ${s.sourcing.overstockDays} يوم وفرع تاني أقل من ${s.sourcing.shortDays} يوم من نفس الصنف`} icon={<Lightbulb />}>
          {ideas.length ? (
            <Table
              rows={ideas}
              rowKey={(r) => `${r.itemId}${r.fromBranchId}${r.toBranchId}`}
              columns={[
                { key: "i", header: "الصنف", cell: (r) => r.name },
                { key: "r", header: "من ← إلى", cell: (r) => `${name(r.fromBranchId)} ← ${name(r.toBranchId)}` },
                { key: "q", header: "الكمية", align: "end", cell: (r) => <span className="num">{r.qty} {r.unit}</span> },
                { key: "c", header: "تغطية الفرع الناقص", hideOnMobile: true, cell: (r) => <span className="num">{r.coverBefore} ← {r.coverAfter} يوم</span> },
                { key: "k", header: "المسافة", hideOnMobile: true, cell: (r) => <span className="num">{r.km} كم</span> },
                { key: "a", header: "", align: "end", cell: (r) => (canMove ? <Button size="sm" variant="soft" onClick={() => createFromIdea(r)}>اعمل طلب</Button> : null) },
              ]}
            />
          ) : (
            <EmptyState compact icon={<Lightbulb />} title="المخزون متوازن بين الفروع" />
          )}
        </Panel>
      ) : null}

      {open ? <TransferSheet id={open} onClose={() => setOpen(null)} canMove={canMove} isHq={isHq} /> : null}
    </div>
  );
}

function TransferSheet({ id, onClose, canMove, isHq }: { id: string; onClose: () => void; canMove: boolean; isHq: boolean }) {
    const { state, name, db, money, staff } = useBranches();
    const { toast } = useToast();
    const s = state.settings;
    const row = state.transfers.find((t) => t.id === id)!;
    const [doc, setDoc] = useState<TransferDoc>(row.data);
    const myBranches = new Set(staff?.branchIds ?? []);
    const actorFor = (): "requester" | "from" | "to" | "hq" => (isHq ? "hq" : myBranches.has(doc.fromBranchId) ? "from" : myBranches.has(doc.toBranchId) ? "to" : "requester");
    const vs = variances(doc, s);
    const approvers = approversFor(state.chains.map((c) => c.data), "transfer", doc.toBranchId, transferValue(doc.lines));
    const move = async (to: TransferStatus) => {
      const ok = canMoveTransfer(doc, to, actorFor(), s);
      if (!ok.ok) return toast({ title: ok.reason.ar, tone: "warn" });
      const next = moveTransfer(doc, to, actorFor(), staff?.id ?? "", s, new Date().toISOString());
      await patchDoc(db, id, { data: next, status: to, amount: transferValue(next.lines) }, `branches.transfer.${to}`, { status: doc.status });
      setDoc(next);
      toast({ title: `التحويل ${T_STATUS[to].ar}`, tone: "success" });
    };
    const setLine = (i: number, k: "sentQty" | "receivedQty", v: string) => setDoc({ ...doc, lines: doc.lines.map((l, j) => (j === i ? { ...l, [k]: v === "" ? null : Number(v) } : l)) });
    const stage = doc.status === "approved" ? "sentQty" : doc.status === "dispatched" || doc.status === "partial" ? "receivedQty" : null;
    return (
      <Sheet
        open
        onClose={onClose}
        size="lg"
        title={`إذن تحويل ${doc.number}`}
        description={`${name(doc.fromBranchId)} ← ${name(doc.toBranchId)} · ${T_STATUS[doc.status].ar}`}
        footer={
          <div className="flex flex-wrap gap-2">
            {canMove ? transferNext(doc.status).map((to) => <Button key={to} variant={to === "rejected" || to === "cancelled" ? "ghost" : "primary"} onClick={() => move(to)}>{T_STATUS[to].ar}</Button>) : null}
            <Button variant="secondary" icon={<Printer />} onClick={() => window.print()}>طباعة الإذن</Button>
          </div>
        }
      >
        <div className="grid gap-4">
          {approvers.length ? <p className="text-[13px] text-muted">الموافقة المطلوبة: {approvers.map((r) => ROLE[r] ?? r).join(" ثم ")}</p> : null}
          <Table
            rows={doc.lines.map((l, i) => ({ ...l, i }))}
            rowKey={(l) => l.itemId}
            columns={[
              { key: "n", header: "الصنف", cell: (l) => l.name },
              { key: "q", header: "المطلوب", align: "end", cell: (l) => <span className="num">{l.qty} {l.unit}</span> },
              { key: "s", header: "المبعوت", align: "end", cell: (l) => (stage === "sentQty" ? <Input aria-label="المبعوت" type="number" className="num" value={l.sentQty ?? ""} onChange={(e) => setLine(l.i, "sentQty", e.target.value)} /> : <span className="num">{l.sentQty ?? "—"}</span>) },
              { key: "r", header: "المستلم", align: "end", cell: (l) => (stage === "receivedQty" ? <Input aria-label="المستلم" type="number" className="num" value={l.receivedQty ?? ""} onChange={(e) => setLine(l.i, "receivedQty", e.target.value)} /> : <span className="num">{l.receivedQty ?? "—"}</span>) },
              { key: "c", header: "التكلفة", align: "end", cell: (l) => <span className="num">{money(Math.round(l.qty * l.unitCost))}</span> },
            ]}
          />
          {vs.some((v) => v.alert) ? (
            <div className="rounded-xl bg-danger-soft p-3 text-[13px]">
              <b>فروقات الاستلام:</b>
              <ul>{vs.filter((v) => v.alert).map((v) => <li key={v.itemId}>{v.name}: مبعوت {v.sent}، مستلم {v.received} ({money(Math.abs(v.value))})</li>)}</ul>
            </div>
          ) : null}
          <div>
            <p className="mb-1 font-semibold">السجل</p>
            <ul className="grid gap-1 text-[12.5px] text-muted">{doc.history.map((h, i) => <li key={i}>{localParts(Date.parse(h.at)).day} {new Date(h.at).toLocaleTimeString("ar-EG-u-nu-latn", { hour: "numeric", minute: "2-digit" })}: {T_STATUS[h.action as TransferStatus]?.ar ?? "تعديل"}{h.note ? ` · ${h.note}` : ""}</li>)}</ul>
          </div>
        </div>
      </Sheet>
    );
}
