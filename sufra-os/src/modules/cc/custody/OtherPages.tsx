/** صندوق النثرية, عهد الأصول والمعدات and قواعد العهد. */
import { useState } from "react";
import { ArrowLeftRight, Ban, ImageIcon, PackageCheck, Pencil, Plus, RefreshCcw, Save, Shirt, Wallet } from "lucide-react";
import { useDb } from "@/data/hooks";
import type { CcDoc } from "@/data/ccDocTypes";
import { Badge, Button, Card, Dialog, EmptyState, Input, Segmented, Select, Table, Textarea, useToast, type Column } from "@/ui";
import { useArea } from "../useAccess";
import { fmt, fromText, toText } from "../finance/ui";
import {
  ASSET_CATEGORY_LABEL, CONDITION_LABEL, dataOf, fundStatus, piecesFree, piecesOut, replenishPlan,
  type AssetCategory, type AssetCondition, type AssetHandData, type AssetItemData, type ClaimData, type CustodyRules, type FundData,
} from "./model";
import { handOver, markLost, replenishFund, saveAssetItem, saveRules, takeBack } from "./ops";
import { fmtDay, MemberSelect, MoneySelect, PhotoField, PinConfirm, Section, SignaturePad, StatusBadge, todayCairo, useCustody, type CustodyCtx } from "./bits";
import { FundDialog, VoucherDialog } from "./forms";

const err = (e: unknown) => (e instanceof Error ? e.message : String(e));

/* ───────── petty cash ───────── */

export function PettyCash() {
  const ctx = useCustody();
  const db = useDb();
  const area = useArea();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [voucher, setVoucher] = useState<CcDoc | null>(null);
  const [rep, setRep] = useState<CcDoc | null>(null);
  const [moneyId, setMoneyId] = useState("");
  const funds = ctx.of("petty-fund");
  const vouchers = ctx.of("petty-voucher");
  const doRep = async () => {
    if (!rep) return;
    try { const r = await replenishFund(db, rep.id, { moneyId, date: todayCairo() }, ctx.actor); toast({ tone: "success", title: `اتعوّض الصندوق بـ ${fmt(r.amount)}` }); setRep(null); }
    catch (e) { toast({ tone: "error", title: "تعذر التعويض", description: err(e), duration: 8000 }); }
  };
  const vcols: Column<CcDoc>[] = [
    { key: "no", header: "سند", cell: (d) => <b className="num">{d.code}</b> },
    { key: "f", header: "الصندوق", hideOnMobile: true, cell: (d) => ctx.byId.get(dataOf<ClaimData>(d).fundId ?? "")?.name ?? "—" },
    { key: "p", header: "اتصرف لـ", cell: (d) => dataOf<ClaimData>(d).payee || "—" },
    { key: "l", header: "البيان", hideOnMobile: true, cell: (d) => dataOf<ClaimData>(d).lines.map((l) => l.memo || ctx.fin.label(l.accountId)).join("، ") },
    { key: "ph", header: "", align: "center", hideOnMobile: true, cell: (d) => (dataOf<ClaimData>(d).photos.length ? <ImageIcon className="mx-auto size-4 text-muted" aria-label="فيه صورة" /> : null) },
    { key: "d", header: "التاريخ", cell: (d) => <span className="num">{fmtDay(d.date)}</span> },
    { key: "a", header: "المبلغ", align: "end", cell: (d) => <b className="num">{fmt(d.amount)}</b> },
    { key: "s", header: "الحالة", cell: (d) => <span className="flex items-center gap-1"><StatusBadge s={d.status} />{dataOf<ClaimData>(d).replenishId ? <Badge size="sm" tone="neutral">اتعوّض</Badge> : null}</span> },
  ];
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl text-[13.5px] text-muted">صندوق مستديم لكل فرع: المصروفات الصغيرة بتتصرف منه بسند وصورة الفاتورة، وبتتعوّض من الخزينة لحد ما الصندوق يرجع لسقفه.</p>
        {area.add && ctx.canApprove ? <Button icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>صندوق جديد</Button> : null}
      </div>
      {funds.length ? (
        <div className="grid gap-3 md:grid-cols-2">
          {funds.map((f) => {
            const s = fundStatus(f, ctx.docs, ctx.fin.entries);
            const fd = dataOf<FundData>(f);
            const plan = replenishPlan(f.id, ctx.docs);
            return (
              <Card key={f.id} className="grid gap-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div><h3 className="text-[16px] font-bold">{f.name}</h3><p className="text-[12.5px] text-muted">{ctx.fin.branchName(f.branchId)}{fd.custodianName ? ` · أمين الصندوق: ${fd.custodianName}` : ""}</p></div>
                  {s.low ? <Badge tone="danger">تحت حد التنبيه</Badge> : <Badge tone="ok">كويس</Badge>}
                </div>
                <div className="flex items-baseline justify-between"><span className="text-muted">الرصيد</span><b className="num text-[22px]">{fmt(s.balance)}</b></div>
                <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="meter" aria-label="المصروف من السقف" aria-valuenow={s.usedPct} aria-valuemin={0} aria-valuemax={100}>
                  <div className={s.low ? "h-full bg-danger" : "h-full bg-primary"} style={{ width: `${Math.min(100, Math.max(0, 100 - s.usedPct))}%` }} />
                </div>
                <div className="grid grid-cols-3 gap-2 text-[12.5px]">
                  <span>السقف<br /><b className="num">{fmt(fd.ceiling)}</b></span>
                  <span>محتاج تعويض<br /><b className="num">{fmt(s.unreplenished)}</b></span>
                  <span>مستني اعتماد<br /><b className="num">{fmt(s.pending)}</b></span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {ctx.canPetty && area.add ? <Button size="sm" icon={<Wallet className="size-4" />} onClick={() => setVoucher(f)}>سند صرف</Button> : null}
                  {ctx.canApprove && plan.amount ? <Button size="sm" variant="outline" icon={<RefreshCcw className="size-4" />} onClick={() => { setMoneyId(""); setRep(f); }}>تعويض {fmt(plan.amount)}</Button> : null}
                </div>
              </Card>
            );
          })}
        </div>
      ) : <Card><EmptyState compact icon={<Wallet />} title="مفيش صندوق نثرية" body="افتح صندوق للفرع بسقف (مثلاً 2,000) وحدد أمينه." /></Card>}
      <Section title="سندات النثرية">
        {vouchers.length ? <Card className="overflow-hidden"><Table columns={vcols} rows={vouchers} rowKey={(d) => d.id} /></Card> : <Card><EmptyState compact icon={<Wallet />} title="مفيش سندات" /></Card>}
      </Section>
      {open ? <FundDialog ctx={ctx} open onClose={() => setOpen(false)} /> : null}
      <VoucherDialog ctx={ctx} fund={voucher} onClose={() => setVoucher(null)} />
      <Dialog open={!!rep} onClose={() => setRep(null)} size="sm" title={rep ? `تعويض ${rep.name}` : ""} description={rep ? `${replenishPlan(rep.id, ctx.docs).voucherIds.length} سند معتمد بـ ${fmt(replenishPlan(rep.id, ctx.docs).amount)} هيتعوّضوا من الخزينة.` : undefined}
        footer={<Button size="lg" block disabled={!moneyId} onClick={() => void doRep()}>تعويض</Button>}>
        <MoneySelect ctx={ctx} value={moneyId} onChange={setMoneyId} label="من الخزينة" />
      </Dialog>
    </div>
  );
}

/* ───────── asset custody ───────── */

function ItemDialog({ ctx, row, onClose }: { ctx: CustodyCtx; row: CcDoc | null | "new"; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const cur = row && row !== "new" ? row : null;
  const d = cur ? dataOf<AssetItemData>(cur) : null;
  const [v, setV] = useState({ name: cur?.name ?? "", category: (d?.category ?? "uniform") as AssetCategory, serial: d?.serial ?? "", value: toText(d?.value ?? 0), qty: String(d?.qty ?? 1), note: d?.note ?? "", branchId: cur?.branchId ?? ctx.branchId ?? "" });
  const [photo, setPhoto] = useState<string[]>(d?.photo ? [d.photo] : []);
  const save = async () => {
    try { await saveAssetItem(db, cur, { name: v.name, branchId: v.branchId || null, data: { category: v.category, serial: v.serial.trim(), value: fromText(v.value), qty: Number(v.qty), photo: photo[0] ?? null, note: v.note.trim() } }); toast({ tone: "success", title: "اتحفظ الصنف" }); onClose(); }
    catch (e) { toast({ tone: "error", title: "تعذر الحفظ", description: err(e) }); }
  };
  if (!row) return null;
  return (
    <Dialog open onClose={onClose} size="md" title={cur ? `تعديل ${cur.name}` : "صنف عهدة جديد"} footer={<Button size="lg" block onClick={() => void save()}>حفظ</Button>}>
      <div className="grid gap-3">
        <Input label="الاسم" placeholder="مثلاً: يونيفورم ويتر مقاس L" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
        <div className="grid grid-cols-2 gap-3">
          <Select label="النوع" value={v.category} onChange={(e) => setV({ ...v, category: e.target.value as AssetCategory })} options={Object.entries(ASSET_CATEGORY_LABEL).map(([value, label]) => ({ value, label }))} />
          <Input label="السيريال / الكود" dir="ltr" value={v.serial} onChange={(e) => setV({ ...v, serial: e.target.value })} />
          <Input label="العدد اللي عندنا" inputMode="numeric" dir="ltr" className="num" value={v.qty} onChange={(e) => setV({ ...v, qty: e.target.value })} />
          <Input label="قيمة القطعة" inputMode="decimal" dir="ltr" className="num" value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} />
        </div>
        <Select label="الفرع" value={v.branchId} onChange={(e) => setV({ ...v, branchId: e.target.value })} options={ctx.fin.branches.map((b) => ({ value: b.id, label: b.name.ar }))} />
        <PhotoField photos={photo} onChange={(p) => setPhoto(p.slice(-1))} label="صورة الصنف" max={1} />
        <Textarea label="ملاحظات" rows={2} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
      </div>
    </Dialog>
  );
}

function HandDialog({ ctx, item, onClose }: { ctx: CustodyCtx; item: CcDoc | null; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const [v, setV] = useState({ itemId: item?.id ?? "", memberId: "", qty: "1", condition: "new" as AssetCondition, dueBack: "", note: "" });
  const [photos, setPhotos] = useState<string[]>([]);
  const [sig, setSig] = useState<string | null>(null);
  const [pin, setPin] = useState(false);
  const it = ctx.byId.get(v.itemId);
  const save = async () => {
    try { await handOver(db, { itemId: v.itemId, memberId: v.memberId, qty: Number(v.qty), condition: v.condition, photos, signature: sig, pinConfirmed: pin, dueBack: v.dueBack || null, date: todayCairo(), note: v.note }, ctx.actor); toast({ tone: "success", title: "اتسلمت العهدة للموظف" }); onClose(); }
    catch (e) { toast({ tone: "error", title: "تعذر التسليم", description: err(e), duration: 8000 }); }
  };
  return (
    <Dialog open onClose={onClose} size="lg" title="تسليم عهدة لموظف" description={ctx.rules.assetConfirm === "pin" ? "الموظف يأكد برقمه السري." : ctx.rules.assetConfirm === "signature" ? "الموظف يوقّع على الاستلام." : "الموظف يوقّع أو يأكد برقمه السري."}
      footer={<Button size="lg" block onClick={() => void save()}>تسليم</Button>}>
      <div className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="الصنف" value={v.itemId} onChange={(e) => setV({ ...v, itemId: e.target.value })} options={[{ value: "", label: "اختر الصنف" }, ...ctx.of("asset-item").map((d) => ({ value: d.id, label: `${d.name} (متاح ${piecesFree(d, ctx.docs)})` }))]} />
          <MemberSelect ctx={ctx} value={v.memberId} onChange={(memberId) => { setV({ ...v, memberId }); setPin(false); }} label="الموظف المستلم" />
          <Input label="العدد" inputMode="numeric" dir="ltr" className="num" value={v.qty} onChange={(e) => setV({ ...v, qty: e.target.value })} hint={it ? `متاح ${piecesFree(it, ctx.docs)}` : undefined} />
          <Select label="الحالة وقت التسليم" value={v.condition} onChange={(e) => setV({ ...v, condition: e.target.value as AssetCondition })} options={Object.entries(CONDITION_LABEL).map(([value, label]) => ({ value, label }))} />
          <Input label="يرجع يوم (اختياري)" type="date" dir="ltr" value={v.dueBack} onChange={(e) => setV({ ...v, dueBack: e.target.value })} />
          <Input label="ملاحظة" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
        </div>
        <PhotoField photos={photos} onChange={setPhotos} label="صور الحالة" max={4} />
        {ctx.rules.assetConfirm !== "pin" ? <SignaturePad value={sig} onChange={setSig} /> : null}
        {ctx.rules.assetConfirm !== "signature" ? <PinConfirm memberId={v.memberId} confirmed={pin} onConfirmed={setPin} /> : null}
      </div>
    </Dialog>
  );
}

function BackDialog({ ctx, hand, onClose }: { ctx: CustodyCtx; hand: CcDoc | null; onClose: () => void }) {
  const db = useDb();
  const { toast } = useToast();
  const [mode, setMode] = useState<"back" | "lost">("back");
  const [cond, setCond] = useState<AssetCondition>("good");
  const [photos, setPhotos] = useState<string[]>([]);
  const [sig, setSig] = useState<string | null>(null);
  const [charge, setCharge] = useState(hand ? toText(hand.amount) : "");
  const [acc, setAcc] = useState(() => ctx.fin.accounts.find((a) => a.code === ctx.fin.settings.links["exp.other"])?.id ?? "");
  const [note, setNote] = useState("");
  if (!hand) return null;
  const save = async () => {
    try {
      if (mode === "back") await takeBack(db, hand.id, { condition: cond, photos, signature: sig, date: todayCairo(), note }, ctx.actor);
      else await markLost(db, hand.id, { charge: fromText(charge), creditAccountId: acc || null, date: todayCairo(), note }, ctx.actor);
      toast({ tone: "success", title: mode === "back" ? "اتسلمت العهدة" : "اتسجلت مفقودة" });
      onClose();
    } catch (e) { toast({ tone: "error", title: "تعذر الحفظ", description: err(e), duration: 8000 }); }
  };
  return (
    <Dialog open onClose={onClose} size="lg" title={`استلام: ${hand.name}`} footer={<Button size="lg" block variant={mode === "lost" ? "danger" : "primary"} onClick={() => void save()}>{mode === "back" ? "استلام" : "تسجيل كمفقودة"}</Button>}>
      <div className="grid gap-3">
        <Segmented label="النوع" value={mode} onChange={setMode} options={[{ value: "back", label: "رجعت" }, ...(ctx.canApprove ? [{ value: "lost" as const, label: "مفقودة" }] : [])]} />
        {mode === "back" ? (
          <>
            <Select label="الحالة وقت الاستلام" value={cond} onChange={(e) => setCond(e.target.value as AssetCondition)} options={Object.entries(CONDITION_LABEL).map(([value, label]) => ({ value, label }))} />
            <PhotoField photos={photos} onChange={setPhotos} label="صور الحالة" max={4} />
            <SignaturePad value={sig} onChange={setSig} label="توقيع الموظف على التسليم" />
          </>
        ) : (
          <>
            <Input label="يتحمّل الموظف" inputMode="decimal" dir="ltr" className="num" value={charge} onChange={(e) => setCharge(e.target.value)} hint="بيتسجل على عهدة الموظف ويتخصم أو يترد نقدي. صفر = من غير تحميل." />
            <Select label="الحساب الدائن" value={acc} onChange={(e) => setAcc(e.target.value)} options={[{ value: "", label: "اختر الحساب" }, ...ctx.fin.ix.ordered().filter((a) => a.postable && a.active).map((a) => ({ value: a.id, label: `${a.code} · ${a.name.ar}` }))]} />
          </>
        )}
        <Input label="ملاحظة" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </Dialog>
  );
}

export function AssetCustody() {
  const ctx = useCustody();
  const area = useArea();
  const [tab, setTab] = useState<"out" | "items" | "history">("out");
  const [item, setItem] = useState<CcDoc | null | "new">(null);
  const [hand, setHand] = useState<CcDoc | null | "new">(null);
  const [back, setBack] = useState<CcDoc | null>(null);
  const [view, setView] = useState<CcDoc | null>(null);
  const today = todayCairo();
  const items = ctx.of("asset-item");
  const itemById = new Map(items.map((d) => [d.id, d]));
  const hands = ctx.of("asset-hand").filter((d) => (tab === "out" ? d.status === "out" : true));
  const hcols: Column<CcDoc>[] = [
    { key: "i", header: "الصنف", cell: (d) => { const it = itemById.get(dataOf<AssetHandData>(d).itemId); return <span><b>{it?.name ?? "—"}</b>{it && dataOf<AssetItemData>(it).serial ? <span className="text-muted"> · {dataOf<AssetItemData>(it).serial}</span> : null}</span>; } },
    { key: "m", header: "مع", cell: (d) => <span>{ctx.memberName(d.memberId)}{ctx.memberById.get(d.memberId ?? "")?.active === false ? <Badge size="sm" tone="danger" className="ms-1">ساب</Badge> : null}</span> },
    { key: "q", header: "العدد", align: "center", cell: (d) => <span className="num">{dataOf<AssetHandData>(d).qty}</span> },
    { key: "c", header: "الحالة", hideOnMobile: true, cell: (d) => CONDITION_LABEL[dataOf<AssetHandData>(d).condition] },
    { key: "d", header: "من", hideOnMobile: true, cell: (d) => { const due = dataOf<AssetHandData>(d).dueBack; return <span className="num">{fmtDay(d.date)}{due ? <span className={d.status === "out" && due < today ? "text-danger" : "text-muted"}> ← {fmtDay(due)}</span> : null}</span>; } },
    { key: "sg", header: "التأكيد", hideOnMobile: true, cell: (d) => { const h = dataOf<AssetHandData>(d); return <span className="flex gap-1">{h.signature ? <Badge size="sm" tone="ok">توقيع</Badge> : null}{h.pinConfirmed ? <Badge size="sm" tone="ok">رقم سري</Badge> : null}</span>; } },
    { key: "s", header: "", cell: (d) => <StatusBadge s={d.status} /> },
    {
      key: "x", header: "", cell: (d) => (
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="ghost" onClick={() => setView(d)}>التفاصيل</Button>
          {d.status === "out" && ctx.canAssets && area.edit ? <Button size="sm" variant="outline" icon={<PackageCheck className="size-4" />} onClick={() => setBack(d)}>استلام</Button> : null}
        </div>
      ),
    },
  ];
  const icols: Column<CcDoc>[] = [
    { key: "n", header: "الصنف", cell: (d) => <span className="flex items-center gap-2">{dataOf<AssetItemData>(d).photo ? <img src={dataOf<AssetItemData>(d).photo!} alt="" className="size-8 rounded-md object-cover" /> : null}<b>{d.name}</b></span> },
    { key: "c", header: "النوع", hideOnMobile: true, cell: (d) => ASSET_CATEGORY_LABEL[dataOf<AssetItemData>(d).category] },
    { key: "s", header: "السيريال", hideOnMobile: true, cell: (d) => <span dir="ltr">{dataOf<AssetItemData>(d).serial || "—"}</span> },
    { key: "q", header: "عندنا · معاهم · متاح", align: "center", cell: (d) => <span className="num">{dataOf<AssetItemData>(d).qty} · {piecesOut(d.id, ctx.docs)} · <b>{piecesFree(d, ctx.docs)}</b></span> },
    { key: "v", header: "قيمة القطعة", align: "end", cell: (d) => <span className="num">{fmt(dataOf<AssetItemData>(d).value)}</span> },
    { key: "x", header: "", cell: (d) => (area.edit && ctx.canAssets ? <Button size="sm" variant="ghost" icon={<Pencil className="size-4" />} aria-label={`تعديل ${d.name}`} onClick={() => setItem(d)} /> : null) },
  ];
  const v = view ? dataOf<AssetHandData>(view) : null;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented size="sm" label="العرض" value={tab} onChange={setTab} options={[{ value: "out", label: "مع الموظفين" }, { value: "items", label: "الأصناف" }, { value: "history", label: "السجل" }]} />
        {ctx.canAssets && area.add ? (
          <div className="flex gap-2">
            <Button icon={<ArrowLeftRight className="size-4" />} onClick={() => setHand("new")}>تسليم عهدة</Button>
            <Button variant="outline" icon={<Plus className="size-4" />} onClick={() => setItem("new")}>صنف جديد</Button>
          </div>
        ) : null}
      </div>
      {tab === "items" ? (items.length ? <Card className="overflow-hidden"><Table columns={icols} rows={items} rowKey={(d) => d.id} /></Card> : <Card><EmptyState compact icon={<Shirt />} title="مفيش أصناف عهدة" body="ضيف اليونيفورم والتابلت والمفاتيح والأدوات اللي بتتسلم للموظفين." /></Card>)
        : hands.length ? <Card className="overflow-hidden"><Table columns={hcols} rows={hands} rowKey={(d) => d.id} /></Card> : <Card><EmptyState compact icon={<Shirt />} title="مفيش عهد مع الموظفين" /></Card>}
      {item ? <ItemDialog ctx={ctx} row={item} onClose={() => setItem(null)} /> : null}
      {hand ? <HandDialog ctx={ctx} item={null} onClose={() => setHand(null)} /> : null}
      {back ? <BackDialog ctx={ctx} hand={back} onClose={() => setBack(null)} /> : null}
      <Dialog open={!!view} onClose={() => setView(null)} size="md" title={view?.name ?? ""}>
        {view && v ? (
          <div className="grid gap-3 text-[14px]">
            <p>اتسلمت <span className="num">{fmtDay(view.date)}</span> بواسطة {v.handedByName} · الحالة: {CONDITION_LABEL[v.condition]}{v.note ? ` · ${v.note}` : ""}</p>
            {v.photos.length ? <div className="flex flex-wrap gap-2">{v.photos.map((p, i) => <img key={i} src={p} alt={`صورة ${i + 1}`} className="h-24 rounded-lg border border-line" />)}</div> : null}
            {v.signature ? <div><span className="text-muted">توقيع الاستلام</span><img src={v.signature} alt="توقيع الاستلام" className="mt-1 h-24 rounded-lg border border-line bg-white" /></div> : null}
            {v.returnedAt ? <p>{view.status === "lost" ? "اتسجلت مفقودة" : "رجعت"} <span className="num">{fmtDay(v.returnedAt)}</span>{v.receivedByName ? ` · استلم ${v.receivedByName}` : ""}{v.returnCondition ? ` · ${CONDITION_LABEL[v.returnCondition]}` : ""}{v.charge ? ` · اتحمّل الموظف ${fmt(v.charge)}` : ""}</p> : null}
            {v.returnSignature ? <img src={v.returnSignature} alt="توقيع التسليم" className="h-24 rounded-lg border border-line bg-white" /> : null}
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

/* ───────── rules ───────── */

export function CustodyRulesPage() {
  const ctx = useCustody();
  const db = useDb();
  const area = useArea();
  const { toast } = useToast();
  const r = ctx.rules;
  const t = (u: number | null) => (u == null ? "" : toText(u) || "0");
  const [v, setV] = useState({ maxPerMember: t(r.maxPerMember), approveAbove: t(r.approveAbove), photoAbove: t(r.photoAbove), pettyApproveAbove: t(r.pettyApproveAbove), settleDays: String(r.settleDays), blockOverdue: r.blockOverdue, assetConfirm: r.assetConfirm });
  const n = (s: string) => (s.trim() === "" ? null : fromText(s));
  const editable = area.edit && ctx.canApprove;
  const save = async () => {
    try {
      const patch: Partial<CustodyRules> = { maxPerMember: n(v.maxPerMember), approveAbove: n(v.approveAbove), photoAbove: n(v.photoAbove), pettyApproveAbove: n(v.pettyApproveAbove), settleDays: Math.max(1, Math.round(Number(v.settleDays) || 7)), blockOverdue: v.blockOverdue, assetConfirm: v.assetConfirm };
      await saveRules(db, patch);
      await db.audit("custody.rules", "ccDocs", ctx.rulesDoc?.id ?? null, patch as Record<string, unknown>);
      toast({ tone: "success", title: "اتحفظت القواعد" });
    } catch (e) { toast({ tone: "error", title: "تعذر الحفظ", description: err(e) }); }
  };
  return (
    <Card className="grid max-w-3xl gap-4 p-4">
      <p className="text-[13.5px] text-muted">الخانة الفاضية = من غير حد. حد الاعتماد: اللي فوقه بيستنى حد عنده «اعتماد العهد والمصروفات».</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="أقصى عهدة نقدية مع الموظف" inputMode="decimal" dir="ltr" className="num" disabled={!editable} value={v.maxPerMember} onChange={(e) => setV({ ...v, maxPerMember: e.target.value })} />
        <Input label="العهدة فوق المبلغ ده تستنى اعتماد" inputMode="decimal" dir="ltr" className="num" disabled={!editable} value={v.approveAbove} onChange={(e) => setV({ ...v, approveAbove: e.target.value })} />
        <Input label="صورة الفاتورة لازمة لأي بند فوق" inputMode="decimal" dir="ltr" className="num" disabled={!editable} value={v.photoAbove} onChange={(e) => setV({ ...v, photoAbove: e.target.value })} hint="صفر = لكل بند" />
        <Input label="سند النثرية فوق المبلغ ده يستنى اعتماد" inputMode="decimal" dir="ltr" className="num" disabled={!editable} value={v.pettyApproveAbove} onChange={(e) => setV({ ...v, pettyApproveAbove: e.target.value })} />
        <Input label="العهدة تتسوّى خلال (أيام)" inputMode="numeric" dir="ltr" className="num" disabled={!editable} value={v.settleDays} onChange={(e) => setV({ ...v, settleDays: e.target.value })} />
        <Select label="تأكيد استلام الأصول" disabled={!editable} value={v.assetConfirm} onChange={(e) => setV({ ...v, assetConfirm: e.target.value as CustodyRules["assetConfirm"] })} options={[{ value: "either", label: "توقيع أو رقم سري" }, { value: "signature", label: "توقيع على الشاشة" }, { value: "pin", label: "الرقم السري للموظف" }]} />
      </div>
      <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" className="size-4 accent-[var(--sf-primary)]" disabled={!editable} checked={v.blockOverdue} onChange={(e) => setV({ ...v, blockOverdue: e.target.checked })} />ممنوع عهدة جديدة لموظف عنده عهدة متأخرة التسوية</label>
      {editable ? <Button icon={<Save className="size-4" />} className="justify-self-start" onClick={() => void save()}>حفظ القواعد</Button> : <p className="flex items-center gap-1.5 text-[13px] text-muted"><Ban className="size-4" />التعديل لحد عنده «اعتماد العهد والمصروفات».</p>}
    </Card>
  );
}
