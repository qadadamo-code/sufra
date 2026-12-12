/** 4. توريد الفروع: where each branch gets its goods, transfers between branches with documents, budgets and approval chains. */
import { useMemo, useState } from "react";
import { ArrowLeftRight, Lightbulb, MapPin, Plus, Printer, Trash2, Wallet } from "lucide-react";
import { useLive } from "@/data/hooks";
import { Badge, Button, EmptyState, Input, Segmented, Select, Sheet, Table, useToast } from "@/ui";
import type { GeoPoint, TransferDoc, TransferStatus } from "@/data/branchTypes";
import { useArea } from "../useAccess";
import { Meter, Panel } from "./bits";
import { addDoc, patchDoc } from "./docs";
import { localParts } from "./geo";
import { approversFor, budgetCheck, canMoveTransfer, moveTransfer, nextTransferNumber, planTransfer, rankSources, transferIdeas, transferNext, transferValue, variances, type TransferDraft } from "./sourcing";
import { printTransfer, type PrintCtx } from "./transferPrint";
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
  const [creating, setCreating] = useState(false);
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
        <Panel title="التحويلات بين الفروع" subtitle={`فوق ${money(s.sourcing.transferApprovalAbove)} تحتاج موافقة الإدارة · ${s.sourcing.transferPricing === "cost" ? "بالتكلفة" : `بالتكلفة + ${pct(s.sourcing.transferMarkupBp)}`}`} icon={<ArrowLeftRight />} action={canMove ? <Button size="sm" icon={<Plus />} onClick={() => setCreating(true)}>تحويل جديد</Button> : null}>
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
                const c = budgetCheck(state.budgets.map((x) => x.data), b.data.branchId, month, b.data.category, 0, s, state.spends.map((x) => x.data));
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
      {creating ? <NewTransferSheet onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); setOpen(id); }} /> : null}
    </div>
  );
}

/** a just-created transfer may not have streamed in yet: the sheet opens once its row is there */
function TransferSheet({ id, onClose, canMove, isHq }: { id: string; onClose: () => void; canMove: boolean; isHq: boolean }) {
  const { state } = useBranches();
  const row = state.transfers.find((t) => t.id === id);
  return row ? <TransferSheetBody key={id} id={id} row={row} onClose={onClose} canMove={canMove} isHq={isHq} /> : null;
}

function TransferSheetBody({ id, row, onClose, canMove, isHq }: { id: string; row: { data: TransferDoc }; onClose: () => void; canMove: boolean; isHq: boolean }) {
    const { state, name, db, money, staff } = useBranches();
    const { toast } = useToast();
    const s = state.settings;
    const [doc, setDoc] = useState<TransferDoc>(row.data);
    const myBranches = new Set(staff?.branchIds ?? []);
    const actorFor = (): "requester" | "from" | "to" | "hq" => (isHq ? "hq" : myBranches.has(doc.fromBranchId) ? "from" : myBranches.has(doc.toBranchId) ? "to" : "requester");
    const vs = variances(doc, s);
    const approvers = approversFor(state.chains.map((c) => c.data), "transfer", doc.toBranchId, transferValue(doc.lines));
    const printCtx = usePrintCtx(approvers, transferValue(doc.lines) > s.sourcing.transferApprovalAbove);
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
            <Button variant="secondary" icon={<Printer />} onClick={() => { if (!printTransfer(doc, printCtx)) toast({ title: "المتصفح منع نافذة الطباعة: اسمح بالنوافذ المنبثقة", tone: "warn" }); }}>طباعة الإذن</Button>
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

/** what the printed transfer needs: company, names, money, the approval chain labelled */
function usePrintCtx(approvers: string[], needsHq: boolean): PrintCtx {
  const { session, loc, name, money } = useBranches();
  const members = useLive("memberships").data;
  return {
    company: session.restaurant ? loc(session.restaurant.name) : "",
    branchName: name,
    money,
    approvers: approvers.map((r) => ROLE[r] ?? r),
    needsHq,
    statusLabel: (st) => T_STATUS[st]?.ar ?? st,
    who: (id) => members.find((m) => m.id === id)?.name ?? "",
    printedAt: new Date().toLocaleString("ar-EG", { timeZone: "Africa/Cairo", dateStyle: "medium", timeStyle: "short" }),
  };
}

type DraftLine = TransferDraft["lines"][number];
/** تحويل جديد: from / to branch, item lines with what the sending branch holds, the approval chain and budget, then save or print */
function NewTransferSheet({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { state, branches, name, db, money, staff, loc, today } = useBranches();
  const { toast } = useToast();
  const s = state.settings;
  const items = useLive("stockItems", { where: { active: true } }).data;
  const levels = useLive("stockLevels").data;
  const mine = staff?.branchIds?.length ? staff.branchIds[0] : "";
  const central = branches.find((b) => b.isCentral)?.id ?? "";
  const [from, setFrom] = useState(central && central !== mine ? central : (branches.find((b) => b.id !== mine)?.id ?? ""));
  const [to, setTo] = useState(mine || (branches.find((b) => b.id !== from)?.id ?? ""));
  const [reason, setReason] = useState("");
  const [needBy, setNeedBy] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  // what the sending branch holds: stock levels from the stores team, else the last count snapshot
  const onHand = (itemId: string): number | null => {
    const l = levels.filter((x) => x.branchId === from && x.itemId === itemId);
    if (l.length) return l.reduce((a, x) => a + x.qty, 0);
    const p = state.stock.find((x) => x.branchId === from && x.itemId === itemId);
    return p ? p.qty : null;
  };
  const catalogue = useMemo(() => {
    const fromItems = items.map((i) => ({ id: i.id, name: loc(i.name), unit: i.baseUnit as string, cost: i.lastCost, category: i.category as string }));
    const known = new Set(fromItems.map((i) => i.id));
    const fromStock = state.stock.filter((x) => !known.has(x.itemId)).map((x) => ({ id: x.itemId, name: x.name, unit: x.unit, cost: x.unitCost, category: "" }));
    return [...new Map([...fromItems, ...fromStock].map((i) => [i.id, i])).values()].sort((a, b) => a.name.localeCompare(b.name, "ar"));
  }, [items, state.stock, loc]);
  const add = (id: string) => {
    const it = catalogue.find((c) => c.id === id);
    if (!it) return;
    setLines((ls) => (ls.some((l) => l.itemId === id) ? ls : [...ls, { itemId: it.id, name: it.name, unit: it.unit, qty: 1, cost: it.cost, category: it.category || undefined }]));
    setPick("");
  };
  const plan = planTransfer(
    { fromBranchId: from, toBranchId: to, reason, needBy: needBy || null, lines: lines.map((l) => ({ ...l, onHand: onHand(l.itemId) })) },
    { existingNumbers: state.transfers.map((t) => t.data.number), chains: state.chains.map((c) => c.data), budgets: state.budgets.map((b) => b.data), spends: state.spends.map((x) => x.data), month: today.slice(0, 7), by: staff?.id ?? "", at: new Date().toISOString() },
    s,
  );
  const printCtx = usePrintCtx(plan.approvers, plan.needsHq);
  const save = async (status: "draft" | "requested") => {
    if (plan.problems.length) return toast({ title: plan.problems[0].ar, tone: "warn" });
    setBusy(true);
    try {
      const p = status === "requested" ? plan : planTransfer({ fromBranchId: from, toBranchId: to, reason, needBy: needBy || null, lines }, { existingNumbers: state.transfers.map((t) => t.data.number), chains: state.chains.map((c) => c.data), budgets: state.budgets.map((b) => b.data), spends: state.spends.map((x) => x.data), month: today.slice(0, 7), by: staff?.id ?? "", at: new Date().toISOString(), status }, s);
      const saved = await addDoc(db, { kind: "transfer", code: p.doc.number, name: p.doc.reason || `${name(from)} ← ${name(to)}`, branchId: to, status, amount: p.value, data: p.doc }, status === "requested" ? "branches.transfer.request" : "branches.transfer.draft");
      toast({ title: status === "requested" ? `اتبعت طلب التحويل ${p.doc.number}` : `اتحفظت مسودة ${p.doc.number}`, tone: "success" });
      onCreated(saved.id);
    } catch (e) {
      toast({ title: "تعذر الحفظ", description: String((e as Error).message ?? e), tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const opts = branches.map((b) => ({ value: b.id, label: `${name(b.id)}${b.isCentral ? " (مطبخ مركزي)" : ""}` }));
  return (
    <Sheet
      open
      onClose={onClose}
      size="lg"
      title="تحويل جديد بين الفروع"
      description={`رقم الإذن ${plan.doc.number} · ${money(plan.value)}`}
      footer={
        <div className="flex flex-wrap gap-2">
          <Button loading={busy} disabled={!!plan.problems.length} onClick={() => save("requested")}>ابعت الطلب</Button>
          <Button variant="secondary" loading={busy} disabled={!!plan.problems.length} onClick={() => save("draft")}>احفظ مسودة</Button>
          <Button variant="ghost" icon={<Printer />} disabled={!lines.length} onClick={() => { if (!printTransfer(plan.doc, printCtx)) toast({ title: "المتصفح منع نافذة الطباعة: اسمح بالنوافذ المنبثقة", tone: "warn" }); }}>معاينة الطباعة</Button>
        </div>
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="من فرع (اللي هيبعت)" value={from} onChange={(e) => setFrom(e.target.value)} options={opts} />
          <Select label="إلى فرع (اللي هيستلم)" value={to} onChange={(e) => setTo(e.target.value)} options={opts} />
          <Input label="السبب" value={reason} placeholder="نقص قبل الويك إند…" onChange={(e) => setReason(e.target.value)} />
          <Input label="مطلوب قبل" type="date" value={needBy} min={today} onChange={(e) => setNeedBy(e.target.value)} />
        </div>
        <div className="grid gap-2">
          <Select label="ضيف صنف" value={pick} onChange={(e) => add(e.target.value)} options={[{ value: "", label: catalogue.length ? "اختار صنف…" : "مفيش أصناف مخزن متعرفة" }, ...catalogue.filter((c) => !lines.some((l) => l.itemId === c.id)).map((c) => ({ value: c.id, label: `${c.name}${onHand(c.id) != null ? ` · عند الفرع ${onHand(c.id)} ${c.unit}` : ""}` }))]} />
          {lines.length ? (
            <ul className="grid gap-2">
              {lines.map((l, i) => {
                const have = onHand(l.itemId);
                const pl = plan.doc.lines.find((x) => x.itemId === l.itemId);
                return (
                  <li key={l.itemId} className="grid grid-cols-[1fr_7rem_auto] items-center gap-2 rounded-xl border border-line p-2.5 sm:grid-cols-[1fr_8rem_7rem_auto]">
                    <div className="min-w-0">
                      <b className="block truncate">{l.name}</b>
                      <span className={`num text-[12px] ${have != null && l.qty > have ? "text-danger" : "text-muted"}`}>{have != null ? `عند ${name(from)}: ${have} ${l.unit}` : "الرصيد مش معروف"}</span>
                    </div>
                    <Input aria-label={`كمية ${l.name}`} type="number" min={0} step="any" inputMode="decimal" className="num" value={String(l.qty)} end={<span className="px-2 text-muted">{l.unit}</span>} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, qty: Number(e.target.value || 0) } : x)))} />
                    <span className="num hidden text-end text-[13px] sm:block">{pl ? money(Math.round(pl.qty * pl.unitCost)) : ""}</span>
                    <Button size="sm" variant="ghost" aria-label={`شيل ${l.name}`} icon={<Trash2 />} onClick={() => setLines(lines.filter((_, j) => j !== i))} />
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState compact icon={<ArrowLeftRight />} title="لسه مفيش أصناف" body="اختار الأصناف اللي محتاج تحوّلها." />
          )}
        </div>
        <div className="grid gap-2 rounded-xl bg-surface-2 p-3 text-[13px]">
          <p><b>سلسلة الموافقة:</b> {plan.approvers.length ? plan.approvers.map((r) => ROLE[r] ?? r).join(" ثم ") : "من غير موافقة"}{plan.needsHq ? ` · فوق ${money(s.sourcing.transferApprovalAbove)}: الإدارة لازم توافق` : ""}</p>
          {plan.budget.state !== "none" ? (
            <div className="grid gap-1">
              <span>ميزانية {name(to)} الشهر ده: <span className="num">{money(plan.budget.after)} / {money(plan.budget.budget)}</span></span>
              <Meter value={plan.budget.usedBp / 100} tone={plan.budget.state === "over" ? "danger" : plan.budget.state === "warn" ? "warn" : "ok"} />
            </div>
          ) : null}
          {plan.problems.map((p) => <p key={p.en} className="text-danger">{p.ar}</p>)}
          {plan.warnings.map((p) => <p key={p.en} className="text-warn">{p.ar}</p>)}
        </div>
      </div>
    </Sheet>
  );
}
