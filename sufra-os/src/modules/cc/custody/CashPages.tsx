/** العهد النقدية (the register), عهدتي (the member's own page) and the summary with the alerts. */
import { useMemo, useState } from "react";
import { AlertTriangle, ArrowDownToLine, BadgeCheck, CheckCheck, FileImage, HandCoins, Plus, ReceiptText, UserX, Wallet, X } from "lucide-react";
import { useDb } from "@/data/hooks";
import type { CcDoc } from "@/data/ccDocTypes";
import { Badge, Button, Card, Dialog, EmptyState, Input, Segmented, StatTile, Table, useToast, type Column } from "@/ui";
import { useArea } from "../useAccess";
import {
  ASSET_CATEGORY_LABEL, custodyProgress, dataOf, daysLate, dueOf, fundStatus, leaverAlerts, memberStatements, overdueCustody, overdueReturns,
  type AssetHandData, type AssetItemData, type ClaimData, type CustodyData, type MemberCustody,
} from "./model";
import { approveClaim, postVoucher, rejectClaim, rejectCustody } from "./ops";
import { fmtDay, Section, StatusBadge, todayCairo, useCustody, type CustodyCtx, fmt } from "./bits";
import { ApproveIssueDialog, ClaimDialog, IssueDialog, ReturnDialog } from "./forms";

const err = (e: unknown) => (e instanceof Error ? e.message : String(e));

/* ───────── approvals queue (also used by the approvals inbox) ───────── */

export function PendingCustody({ ctx, compact }: { ctx: CustodyCtx; compact?: boolean }) {
  const db = useDb();
  const { toast } = useToast();
  const [issue, setIssue] = useState<CcDoc | null>(null);
  const [reject, setReject] = useState<CcDoc | null>(null);
  const [reason, setReason] = useState("");
  const [photos, setPhotos] = useState<string[] | null>(null);
  const rows = ctx.docs.filter((d) => d.status === "pending" || d.status === "requested").filter((d) => d.kind === "custody" || d.kind === "custody-claim" || d.kind === "petty-voucher")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const approve = async (d: CcDoc) => {
    try {
      if (d.kind === "custody") return setIssue(d);
      if (d.kind === "custody-claim") await approveClaim(db, d.id, ctx.actor);
      else await postVoucher(db, d.id, ctx.actor);
      toast({ tone: "success", title: "اتعتمد واتقيد في الحسابات" });
    } catch (e) { toast({ tone: "error", title: "تعذر الاعتماد", description: err(e), duration: 8000 }); }
  };
  const doReject = async () => {
    if (!reject) return;
    try {
      if (reject.kind === "custody") await rejectCustody(db, reject.id, reason, ctx.actor);
      else await rejectClaim(db, reject.id, reason, ctx.actor);
      setReject(null); setReason("");
      toast({ tone: "success", title: "اترفض" });
    } catch (e) { toast({ tone: "error", title: "تعذر الرفض", description: err(e) }); }
  };
  const label = (d: CcDoc) => (d.kind === "custody" ? `طلب عهدة: ${dataOf<CustodyData>(d).purpose}` : d.kind === "custody-claim" ? `فواتير تسوية (${dataOf<ClaimData>(d).lines.length} بند)` : `سند نثرية: ${dataOf<ClaimData>(d).payee || ""}`);
  const cols: Column<CcDoc>[] = [
    { key: "who", header: "الموظف", cell: (d) => <b>{d.kind === "petty-voucher" ? ctx.memberName(d.memberId) : d.name}</b> },
    { key: "what", header: "الطلب", cell: (d) => <span>{label(d)}{(dataOf<ClaimData>(d).photos?.length ?? 0) ? <button type="button" className="ms-1.5 inline-flex items-center gap-1 text-[12.5px] text-primary underline" onClick={() => setPhotos(dataOf<ClaimData>(d).photos)}><FileImage className="size-3.5" />{dataOf<ClaimData>(d).photos.length} صورة</button> : null}</span> },
    { key: "day", header: "التاريخ", hideOnMobile: true, cell: (d) => <span className="num">{fmtDay(d.date)}</span> },
    { key: "amt", header: "المبلغ", align: "end", cell: (d) => <b className="num">{fmt(d.amount)}</b> },
    {
      key: "act", header: "", cell: (d) => ctx.canApprove ? (
        <div className="flex justify-end gap-1">
          <Button size="sm" icon={<CheckCheck className="size-4" />} onClick={() => void approve(d)}>اعتماد</Button>
          <Button size="sm" variant="ghost" icon={<X className="size-4" />} onClick={() => setReject(d)}>رفض</Button>
        </div>
      ) : <StatusBadge s={d.status} />,
    },
  ];
  if (!rows.length) return compact ? null : <Card><EmptyState compact icon={<BadgeCheck />} title="مفيش حاجة مستنية اعتماد" /></Card>;
  return (
    <>
      <Card className="overflow-hidden"><Table columns={cols} rows={rows} rowKey={(d) => d.id} /></Card>
      <ApproveIssueDialog ctx={ctx} doc={issue} onClose={() => setIssue(null)} />
      <Dialog open={!!reject} onClose={() => setReject(null)} size="sm" title="سبب الرفض" footer={<Button size="lg" block variant="danger" disabled={!reason.trim()} onClick={() => void doReject()}>رفض</Button>}>
        <Input label="السبب" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
      </Dialog>
      <Dialog open={!!photos} onClose={() => setPhotos(null)} size="lg" title="صور الفواتير">
        <div className="grid gap-3 sm:grid-cols-2">{photos?.map((p, i) => <img key={i} src={p} alt={`فاتورة ${i + 1}`} className="w-full rounded-xl border border-line" />)}</div>
      </Dialog>
    </>
  );
}

/* ───────── summary ───────── */

export function CustodySummary() {
  const ctx = useCustody();
  const today = todayCairo();
  const statements = useMemo(() => memberStatements(ctx.docs, ctx.ledger, today, ctx.rules), [ctx, today]);
  const items = new Map(ctx.of("asset-item").map((d) => [d.id, d]));
  const leavers = leaverAlerts(ctx.docs, ctx.ledger, ctx.allMembers, ctx.exitIds, items);
  const late = overdueCustody(ctx.docs, today, ctx.rules);
  const lateAssets = overdueReturns(ctx.docs, today);
  const funds = ctx.of("petty-fund").filter((f) => f.status === "active");
  const lowFunds = funds.filter((f) => fundStatus(f, ctx.docs, ctx.fin.entries).low);
  const out = ctx.of("asset-hand").filter((d) => d.status === "out");
  const totalCash = statements.reduce((s, x) => s + Math.max(0, x.balance), 0);
  const pendingN = ctx.docs.filter((d) => (d.status === "pending" || d.status === "requested") && ["custody", "custody-claim", "petty-voucher"].includes(d.kind)).length;
  const alerts = [
    ...leavers.map((l) => ({ key: `l${l.memberId}`, tone: "danger" as const, icon: <UserX />, text: `${l.name} ${l.reason === "inactive" ? "اتوقف في المستخدمين" : "عنده ملف نهاية خدمة"} ولسه معاه ${l.cash > 0 ? `عهدة ${fmt(l.cash)}` : ""}${l.cash > 0 && l.assets ? " و" : ""}${l.assets ? `${l.assets} قطعة (${fmt(l.assetValue)})` : ""}` })),
    ...late.map((d) => ({ key: `c${d.id}`, tone: "warn" as const, icon: <AlertTriangle />, text: `عهدة ${d.code} مع ${d.name} متأخرة ${daysLate(dueOf(d, ctx.rules), today)} يوم عن التسوية (${fmt(custodyProgress(d, ctx.docs).left)} باقي)` })),
    ...lateAssets.map((d) => ({ key: `a${d.id}`, tone: "warn" as const, icon: <AlertTriangle />, text: `${d.name}: معاد الرجوع ${fmtDay(dataOf<AssetHandData>(d).dueBack)} عدى` })),
    ...lowFunds.map((f) => ({ key: `f${f.id}`, tone: "warn" as const, icon: <Wallet />, text: `${f.name} رصيده ${fmt(fundStatus(f, ctx.docs, ctx.fin.entries).balance)} تحت حد التنبيه. اطلب تعويض.` })),
  ];
  const cols: Column<MemberCustody>[] = [
    { key: "m", header: "الموظف", cell: (x) => <b>{ctx.memberName(x.memberId)}</b> },
    { key: "bal", header: "معاه دلوقتي", align: "end", cell: (x) => <b className="num">{fmt(x.balance)}</b> },
    { key: "p", header: "فواتير مستنية", align: "end", hideOnMobile: true, cell: (x) => (x.pending ? <span className="num text-warn">{fmt(x.pending)}</span> : "—") },
    { key: "i", header: "اتصرف له", align: "end", hideOnMobile: true, cell: (x) => <span className="num">{fmt(x.issued)}</span> },
    { key: "s", header: "اتسوّى بفواتير", align: "end", hideOnMobile: true, cell: (x) => <span className="num">{fmt(x.spent)}</span> },
    { key: "r", header: "رد نقدية", align: "end", hideOnMobile: true, cell: (x) => <span className="num">{fmt(x.returned)}</span> },
    { key: "o", header: "مفتوحة", align: "center", cell: (x) => <span className="num">{x.open}{x.overdue ? <Badge size="sm" tone="danger" className="ms-1">{x.overdue} متأخرة</Badge> : null}</span> },
  ];
  return (
    <div className="grid gap-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile index={0} label="نقدية مع الموظفين" value={<span className="num">{fmt(totalCash)}</span>} sub={`${statements.filter((s) => s.balance > 0).length} موظف`} icon={<HandCoins />} />
        <StatTile index={1} label="مستني اعتماد" value={<span className="num">{pendingN}</span>} sub="طلبات وفواتير وسندات" icon={<ReceiptText />} tone={pendingN ? "warn" : "ok"} />
        <StatTile index={2} label="أصول مع الموظفين" value={<span className="num">{out.reduce((s, d) => s + dataOf<AssetHandData>(d).qty, 0)}</span>} sub={`قيمتها ${fmt(out.reduce((s, d) => s + d.amount, 0))}`} icon={<BadgeCheck />} tone="info" />
        <StatTile index={3} label="صناديق النثرية" value={<span className="num">{fmt(funds.reduce((s, f) => s + fundStatus(f, ctx.docs, ctx.fin.entries).balance, 0))}</span>} sub={`${funds.length} صندوق`} icon={<Wallet />} tone="brass" />
      </div>
      <Section title={`التنبيهات (${alerts.length})`}>
        {alerts.length ? (
          <Card className="divide-y divide-line">
            {alerts.map((a) => <div key={a.key} className="flex items-start gap-2.5 p-3 text-[14px]"><span className={a.tone === "danger" ? "text-danger [&_svg]:size-5" : "text-warn [&_svg]:size-5"}>{a.icon}</span><span>{a.text}</span></div>)}
          </Card>
        ) : <Card><EmptyState compact icon={<BadgeCheck />} title="كله تمام" body="مفيش عهدة متأخرة ولا موظف ساب ومعاه عهدة." /></Card>}
      </Section>
      <Section title="مستني اعتماد"><PendingCustody ctx={ctx} /></Section>
      <Section title="كشف عهدة الموظفين">
        {statements.length ? <Card className="overflow-hidden"><Table columns={cols} rows={statements} rowKey={(x) => x.memberId} /></Card> : <Card><EmptyState compact icon={<HandCoins />} title="مفيش عهد نقدية" /></Card>}
      </Section>
      <Section title="أصول مع الموظفين حسب النوع">
        <div className="flex flex-wrap gap-2">
          {Object.entries(ASSET_CATEGORY_LABEL).map(([k, l]) => { const n = out.filter((d) => dataOf<AssetItemData>(items.get(dataOf<AssetHandData>(d).itemId) ?? { data: {} } as CcDoc).category === k).reduce((s, d) => s + dataOf<AssetHandData>(d).qty, 0); return n ? <Badge key={k} tone="info">{l}: <span className="num ms-1">{n}</span></Badge> : null; })}
        </div>
      </Section>
    </div>
  );
}

/* ───────── the register ───────── */

export function CashCustody() {
  const ctx = useCustody();
  const area = useArea();
  const today = todayCairo();
  const [tab, setTab] = useState<"open" | "all" | "claims" | "returns">("open");
  const [issue, setIssue] = useState(false);
  const [claim, setClaim] = useState<{ custody: CcDoc | null } | null>(null);
  const [ret, setRet] = useState(false);
  const [settle, setSettle] = useState<CcDoc | null>(null);
  const custodies = ctx.of("custody").filter((d) => (tab === "open" ? d.status === "issued" || d.status === "requested" : true));
  const cols: Column<CcDoc>[] = [
    { key: "no", header: "رقم", cell: (d) => <b className="num">{d.code}</b> },
    { key: "m", header: "الموظف", cell: (d) => d.name },
    { key: "p", header: "الغرض", hideOnMobile: true, cell: (d) => dataOf<CustodyData>(d).purpose },
    { key: "d", header: "الصرف · التسوية", hideOnMobile: true, cell: (d) => { const due = dueOf(d, ctx.rules); const late = d.status === "issued" ? daysLate(due, today) : 0; return <span className="num">{fmtDay(d.date)} · {fmtDay(due)}{late ? <Badge size="sm" tone="danger" className="ms-1">متأخرة {late} يوم</Badge> : null}</span>; } },
    { key: "a", header: "المبلغ", align: "end", cell: (d) => <b className="num">{fmt(d.amount)}</b> },
    { key: "l", header: "الباقي", align: "end", cell: (d) => (d.status === "issued" ? <span className="num">{fmt(custodyProgress(d, ctx.docs).left)}</span> : "—") },
    { key: "s", header: "الحالة", cell: (d) => <StatusBadge s={d.status} /> },
    {
      key: "x", header: "", cell: (d) => d.status === "issued" && (ctx.canIssue || ctx.canApprove) ? (
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="outline" icon={<ReceiptText className="size-4" />} onClick={() => setClaim({ custody: d })}>فواتير</Button>
          <Button size="sm" variant="ghost" icon={<CheckCheck className="size-4" />} onClick={() => setSettle(d)}>تسوية</Button>
        </div>
      ) : null,
    },
  ];
  const claims = ctx.of("custody-claim");
  const ccols: Column<CcDoc>[] = [
    { key: "no", header: "رقم", cell: (d) => <b className="num">{d.code}</b> },
    { key: "m", header: "الموظف", cell: (d) => d.name },
    { key: "l", header: "البنود", cell: (d) => dataOf<ClaimData>(d).lines.map((l) => l.memo || ctx.fin.label(l.accountId)).join("، ") },
    { key: "ph", header: "صور", align: "center", hideOnMobile: true, cell: (d) => <span className="num">{dataOf<ClaimData>(d).photos.length}</span> },
    { key: "d", header: "التاريخ", hideOnMobile: true, cell: (d) => <span className="num">{fmtDay(d.date)}</span> },
    { key: "a", header: "المبلغ", align: "end", cell: (d) => <b className="num">{fmt(d.amount)}</b> },
    { key: "s", header: "الحالة", cell: (d) => <span><StatusBadge s={d.status} />{dataOf<ClaimData>(d).reason && d.status === "rejected" ? <span className="ms-1 text-[12px] text-muted">{dataOf<ClaimData>(d).reason}</span> : null}</span> },
  ];
  const returns = ctx.of("custody-return");
  const rcols: Column<CcDoc>[] = [
    { key: "no", header: "رقم", cell: (d) => <b className="num">{d.code}</b> },
    { key: "m", header: "الموظف", cell: (d) => d.name },
    { key: "t", header: "اتسلم في", cell: (d) => ctx.fin.label((d.data as { moneyId?: string }).moneyId) },
    { key: "d", header: "التاريخ", cell: (d) => <span className="num">{fmtDay(d.date)}</span> },
    { key: "a", header: "المبلغ", align: "end", cell: (d) => <b className="num">{fmt(d.amount)}</b> },
  ];
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented size="sm" label="العرض" value={tab} onChange={setTab} options={[{ value: "open", label: "المفتوحة" }, { value: "all", label: "كل العهد" }, { value: "claims", label: "فواتير التسوية" }, { value: "returns", label: "رد النقدية" }]} />
        {area.add && (ctx.canIssue || ctx.canApprove) ? (
          <div className="flex flex-wrap gap-2">
            <Button icon={<Plus className="size-4" />} onClick={() => setIssue(true)}>عهدة جديدة</Button>
            <Button variant="outline" icon={<ReceiptText className="size-4" />} onClick={() => setClaim({ custody: null })}>تسوية بفواتير</Button>
            <Button variant="outline" icon={<ArrowDownToLine className="size-4" />} onClick={() => setRet(true)}>رد نقدية</Button>
          </div>
        ) : null}
      </div>
      {tab === "claims" ? (claims.length ? <Card className="overflow-hidden"><Table columns={ccols} rows={claims} rowKey={(d) => d.id} /></Card> : <Card><EmptyState compact icon={<ReceiptText />} title="مفيش فواتير تسوية" /></Card>)
        : tab === "returns" ? (returns.length ? <Card className="overflow-hidden"><Table columns={rcols} rows={returns} rowKey={(d) => d.id} /></Card> : <Card><EmptyState compact icon={<ArrowDownToLine />} title="مفيش رد نقدية" /></Card>)
        : custodies.length ? <Card className="overflow-hidden"><Table columns={cols} rows={custodies} rowKey={(d) => d.id} /></Card> : <Card><EmptyState compact icon={<HandCoins />} title="مفيش عهد مفتوحة" body="العهدة النقدية بتتصرف من الخزينة على حساب الموظف، وبتتسوّى بفواتير ورد الباقي." /></Card>}
      {issue ? <IssueDialog ctx={ctx} open onClose={() => setIssue(false)} /> : null}
      {claim ? <ClaimDialog ctx={ctx} open onClose={() => setClaim(null)} custody={claim.custody} /> : null}
      {ret ? <ReturnDialog ctx={ctx} open onClose={() => setRet(false)} /> : null}
      {settle ? <ReturnDialog ctx={ctx} open onClose={() => setSettle(null)} settle={settle} /> : null}
    </div>
  );
}

/* ───────── عهدتي ───────── */

/** the employee's own figures are always shown, even to a role that does not see prices */
const own = (u: number) => new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(u / 100_000);

export function MyCustody() {
  const ctx = useCustody();
  const me = ctx.staff?.id ?? "";
  const [claim, setClaim] = useState(false);
  const balance = ctx.ledger.get(me) ?? 0;
  const mine = ctx.docs.filter((d) => d.memberId === me && ["custody", "custody-claim", "custody-return"].includes(d.kind)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const assets = ctx.of("asset-hand").filter((d) => d.memberId === me && d.status === "out");
  const items = new Map(ctx.of("asset-item").map((d) => [d.id, d]));
  const pending = mine.filter((d) => d.kind === "custody-claim" && d.status === "pending").reduce((s, d) => s + d.amount, 0);
  const label: Record<string, string> = { custody: "عهدة", "custody-claim": "فواتير", "custody-return": "رد نقدية" };
  return (
    <div className="grid gap-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile index={0} label="معايا دلوقتي" value={<span className="num">{own(balance)}</span>} icon={<HandCoins />} />
        <StatTile index={1} label="فواتير مستنية اعتماد" value={<span className="num">{own(pending)}</span>} icon={<ReceiptText />} tone={pending ? "warn" : "ok"} />
        <StatTile index={2} label="أصول معايا" value={<span className="num">{assets.reduce((s, d) => s + dataOf<AssetHandData>(d).qty, 0)}</span>} icon={<BadgeCheck />} tone="info" />
      </div>
      {balance > 0 ? <Button size="lg" icon={<ReceiptText className="size-5" />} onClick={() => setClaim(true)} className="justify-self-start">ارفع فواتير اللي صرفته</Button> : null}
      <Section title="حركة عهدتي">
        {mine.length ? (
          <Card className="divide-y divide-line">
            {mine.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-[14px]">
                <span><b>{label[d.kind]}</b> {d.kind === "custody" ? `· ${dataOf<CustodyData>(d).purpose}` : ""} <span className="num text-muted">· {fmtDay(d.date)}</span></span>
                <span className="flex items-center gap-2"><b className="num">{own(d.amount)}</b><StatusBadge s={d.status} /></span>
              </div>
            ))}
          </Card>
        ) : <Card><EmptyState compact icon={<HandCoins />} title="مفيش عهدة باسمك" /></Card>}
      </Section>
      <Section title="الأصول اللي معايا">
        {assets.length ? (
          <Card className="divide-y divide-line">
            {assets.map((d) => { const h = dataOf<AssetHandData>(d); const it = items.get(h.itemId); return <div key={d.id} className="flex items-center justify-between gap-2 p-3 text-[14px]"><span><b>{it?.name ?? d.name}</b> × <span className="num">{h.qty}</span>{it ? <span className="text-muted"> · {dataOf<AssetItemData>(it).serial}</span> : null}</span><span className="num text-muted">من {fmtDay(d.date)}</span></div>; })}
          </Card>
        ) : <Card><EmptyState compact icon={<BadgeCheck />} title="مفيش أصول باسمك" /></Card>}
      </Section>
      {claim ? <ClaimDialog ctx={ctx} open onClose={() => setClaim(false)} memberId={me} /> : null}
    </div>
  );
}
