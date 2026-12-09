/**
 * الموافقات المعلقة: كل طلبات الموافقة المستنية من الأجهزة، مين طلب والسبب والوقت، وأي مدير عنده
 * الصلاحية يوافق برقمه السري أو يرفض. إشعار طلب الموافقة بيفتح الصفحة دي على الطلب نفسه.
 */
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { approversFor, type Action } from "@/auth/permissions";
import { permFor } from "@/auth/approval";
import { memberCan } from "../perms";
import { useSession } from "@/auth/session";
import { useDb, useLive, useRepo } from "@/data/hooks";
import type { StaffRequest } from "@/data/types";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, Button, Card, Dialog, EmptyState, PinPad, useToast } from "@/ui";
import { listsOf } from "../lib";
import { verifyApprover } from "./ApprovalInbox";
import { approvalOf, fresh } from "./remote";
import { requestOf } from "../staffbuy/model";
import { answerRequest } from "../staffbuy/ops";
import { formatMoney } from "@/lib/money";
import { CustodyApprovals } from "../custody/CustodyApprovals";

const hm = (iso: string) => new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", day: "2-digit", month: "2-digit", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
const since = () => new Date(Date.now() - 24 * 3600_000).toISOString();

export default function ApprovalsPage() {
  const db = useDb();
  const repo = useRepo();
  const { toast } = useToast();
  const { staff, restaurant } = useSession();
  const lists = listsOf(useLive("mfgSettings").data[0] ?? null);
  const [from] = useState(since);
  const rows = useLive("staffRequests", { where: { kind: "approval" }, gte: { createdAt: from }, orderBy: [{ field: "createdAt", dir: "desc" }], limit: 100 }).data.filter((r) => r.kind === "approval");
  // طلبات الشراء على حساب الموظفين: الموظف يوافق على طلبه هنا بالرقم السري، والمدير يشوف المستني
  const buys = useLive("staffRequests", { where: { kind: "request" }, gte: { createdAt: from }, orderBy: [{ field: "createdAt", dir: "desc" }], limit: 100 }).data.filter((r) => r.kind === "request");
  const isManager = !!staff && ["owner", "admin", "manager"].includes(staff.role);
  const buyPending = buys.filter((r) => r.status === "pending" && (r.memberId === staff?.id || isManager));
  const [buyOpen, setBuyOpen] = useState<StaffRequest | null>(null);
  const [buyErr, setBuyErr] = useState<string | null>(null);
  const approveBuy = async (pin: string) => {
    const r = buyOpen;
    if (!r || !restaurant || !r.memberId) return false;
    const m = await repo.auth.verifyPin(restaurant.id, r.memberId, pin).catch(() => null);
    if (!m) {
      setBuyErr("الرقم السري غلط (لازم الموظف صاحب الحساب)");
      return false;
    }
    const cur = await db.get("staffRequests", r.id);
    if (!cur || cur.status !== "pending") {
      toast({ title: "الطلب اتلغى أو اترد عليه", tone: "warn" });
      setBuyOpen(null);
      return true;
    }
    await answerRequest(db, cur, true);
    toast({ tone: "success", title: "تمت الموافقة", description: `${formatMoney(cur.amount, { lang: "ar" })} على حساب ${requestOf(cur).name}` });
    setBuyOpen(null);
    return true;
  };
  useEffect(() => {
    if (buyOpen && buys.some((r) => r.id === buyOpen.id && r.status !== "pending")) setBuyOpen(null);
  }, [buys, buyOpen]);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(t);
  }, []);
  const pending = useMemo(() => rows.filter((r) => r.status === "pending" && fresh(r, now)), [rows, now]);
  const done = rows.filter((r) => r.status !== "pending").slice(0, 30);
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState<StaffRequest | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // من الإشعار: افتح الطلب نفسه
  const wanted = params.get("id");
  useEffect(() => {
    if (!wanted) return;
    const b = buys.find((x) => x.id === wanted);
    if (b) {
      const act = params.get("act");
      if (b.status !== "pending") toast({ tone: "warn", title: b.status === "approved" || b.status === "used" ? "الطلب ده اتوافق عليه" : b.status === "declined" ? "الطلب ده اترفض" : "الطلب ده اتلغى" });
      else if (b.memberId === staff?.id && act === "approve") void answerRequest(db, b, true).then(() => toast({ tone: "success", title: "تمت الموافقة" }));
      else if (b.memberId === staff?.id && act === "decline") void answerRequest(db, b, false);
      else { setBuyErr(null); setBuyOpen(b); }
      params.delete("id");
      params.delete("act");
      setParams(params, { replace: true });
      return;
    }
    const r = rows.find((x) => x.id === wanted);
    if (!r) return;
    const act = params.get("act");
    // زرار الإشعار ومفيش تسجيل في الخلفية: الموافقة / الرفض باسم اللي فاتح الموبايل لو عنده الصلاحية
    if (r.status === "pending" && act && staff && staff.id !== approvalOf(r).byId && approversFor(approvalOf(r).action as unknown as Action).includes(staff.role as never) && (() => { const p = permFor(approvalOf(r).action as unknown as Action); return !p || memberCan(staff, lists, p); })()) {
      if (act === "approve") void decideAs(r, staff);
      else void decline(r);
    } else if (r.status === "pending") setOpen(r);
    else toast({ tone: "warn", title: r.status === "approved" ? "الطلب ده اتوافق عليه" : r.status === "declined" ? "الطلب ده اترفض" : "الطلب ده اتلغى" });
    params.delete("id");
    params.delete("act");
    setParams(params, { replace: true });
  }, [wanted, rows.length, buys.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // answered or cancelled elsewhere: close it
  useEffect(() => {
    if (open && rows.some((r) => r.id === open.id && r.status !== "pending")) setOpen(null);
  }, [rows, open]);
  const approve = async (pin: string) => {
    const req = open;
    if (!req || !restaurant) return false;
    const d = approvalOf(req);
    const m = await verifyApprover(repo, restaurant.id, lists, d.action as unknown as Action, d.byId, staff?.id ?? null, pin);
    if (!m) {
      setErr("الرقم السري غلط أو صاحبه مش عنده الصلاحية");
      return false;
    }
    const cur = await db.get("staffRequests", req.id);
    if (!cur || cur.status !== "pending") {
      toast({ title: "الطلب اتلغى أو حد تاني رد عليه", tone: "warn" });
      setOpen(null);
      return true;
    }
    await db.update("staffRequests", req.id, { status: "approved", data: { ...req.data, approvedBy: { id: m.id, name: m.name, role: m.role }, decidedBy: m.name, decidedAt: new Date().toISOString() } });
    void db.audit(`approval.${String(d.action.kind ?? "action")}`, "approval", null, { action: d.action, label: d.label, remote: true, requestedBy: d.by, reason: d.reason }, m.id).catch(() => undefined);
    toast({ tone: "success", title: `تمت الموافقة (${m.name})` });
    setOpen(null);
    return true;
  };
  const decideAs = async (req: StaffRequest, m: { id: string; name: string; role: string }) => {
    const d = approvalOf(req);
    const cur = await db.get("staffRequests", req.id);
    if (!cur || cur.status !== "pending") return void toast({ title: "الطلب اتلغى أو حد تاني رد عليه", tone: "warn" });
    await db.update("staffRequests", req.id, { status: "approved", data: { ...req.data, approvedBy: { id: m.id, name: m.name, role: m.role }, decidedBy: m.name, decidedAt: new Date().toISOString() } });
    void db.audit(`approval.${String(d.action.kind ?? "action")}`, "approval", null, { action: d.action, label: d.label, remote: true, notification: true, requestedBy: d.by, reason: d.reason }, m.id).catch(() => undefined);
    toast({ tone: "success", title: `تمت الموافقة (${m.name})` });
  };
  const decline = async (req: StaffRequest) => {
    const d = approvalOf(req);
    await db.update("staffRequests", req.id, { status: "declined", data: { ...req.data, decidedBy: staff?.name ?? "", decidedAt: new Date().toISOString() } });
    void db.audit("approval.declined", "approval", null, { action: d.action, label: d.label, remote: true, requestedBy: d.by, reason: d.reason }, staff?.id ?? null).catch(() => undefined);
    setOpen(null);
  };

  const Item = ({ r }: { r: StaffRequest }) => {
    const d = approvalOf(r);
    return (
      <div className="grid gap-1 rounded-2xl border border-line bg-surface p-3 text-[14px]">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck className="size-4 text-primary" />
          <b className="flex-1">{d.label}</b>
          {r.status === "pending" ? <Badge tone="warn">مستني</Badge> : r.status === "approved" ? <Badge tone="ok">وافق {d.decidedBy ?? d.approvedBy?.name ?? ""}</Badge> : r.status === "declined" ? <Badge tone="danger">رفض {d.decidedBy ?? ""}</Badge> : <Badge>اتلغى</Badge>}
        </div>
        <div className="text-muted">طلب من <b className="text-ink">{d.by}</b> · <span className="num">{hm(r.createdAt)}</span>{d.escalated ? " · اتبعت للمالك" : ""}</div>
        <div><span className="text-muted">السبب: </span>{d.reason || <span className="text-muted">ما اتكتبش سبب</span>}</div>
        {r.status === "pending" ? (
          <div className="mt-1 flex gap-2">
            <Button size="sm" onClick={() => (setErr(null), setOpen(r))}>وافق بالرقم السري</Button>
            <Button size="sm" variant="ghost" onClick={() => void decline(r)}>رفض</Button>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="grid gap-5">
      <PageHeader icon={<ShieldCheck />} kicker="التشغيل" title="الموافقات المعلقة" />
      <Card className="grid gap-3 p-4">
        <h3 className="text-[15px] font-bold">مستنية الموافقة ({pending.length})</h3>
        {pending.length ? pending.map((r) => <Item key={r.id} r={r} />) : <EmptyState compact icon={<ShieldCheck />} title="مفيش طلبات مستنية" body="لما كاشير يطلب موافقة على موبايل المدير، الطلب بيظهر هنا وبيرن." />}
      </Card>
      {/* العهد والنثرية: طلبات العهد وفواتير التسوية وسندات النثرية اللي مستنية الاعتماد */}
      <CustodyApprovals />
      {buyPending.length || buys.some((r) => r.memberId === staff?.id) ? (
        <Card className="grid gap-3 p-4">
          <h3 className="text-[15px] font-bold">شراء على حساب موظف ({buyPending.length})</h3>
          {buyPending.length ? buyPending.map((r) => {
            const d = requestOf(r);
            const mine = r.memberId === staff?.id;
            return (
              <div key={r.id} className="grid gap-1 rounded-2xl border border-line bg-surface p-3 text-[14px]">
                <div className="flex flex-wrap items-center gap-2"><b className="flex-1">{mine ? "على حسابك" : `على حساب ${d.name}`}: <span className="num">{formatMoney(r.amount, { lang: "ar" })}</span></b><Badge tone="warn">مستني</Badge></div>
                <div className="text-muted">الكاشير <b className="text-ink">{d.cashier || "—"}</b> · <span className="num">{hm(r.createdAt)}</span></div>
                <div className="text-[13px] text-muted">{d.lines.map((l) => `${l.qty} × ${l.name}`).join("، ")}</div>
                <div className="mt-1 flex gap-2">
                  <Button size="sm" onClick={() => (setBuyErr(null), setBuyOpen(r))}>{mine ? "وافق بالرقم السري" : "الموظف يكتب رقمه"}</Button>
                  {mine ? <Button size="sm" variant="ghost" onClick={() => void answerRequest(db, r, false)}>رفض</Button> : null}
                </div>
              </div>
            );
          }) : <EmptyState compact icon={<ShieldCheck />} title="مفيش طلبات شراء مستنية" body="لما الكاشير يبعت فاتورة على حساب موظف، بتظهر هنا لحد ما يوافق." />}
        </Card>
      ) : null}
      {done.length ? (
        <Card className="grid gap-3 p-4">
          <h3 className="text-[15px] font-bold">آخر 24 ساعة</h3>
          {done.map((r) => <Item key={r.id} r={r} />)}
        </Card>
      ) : null}
      <Dialog open={!!open} onClose={() => setOpen(null)} size="sm" title="موافقة بالرقم السري" description={open ? `${approvalOf(open).label} · طلب من ${approvalOf(open).by}` : undefined}>
        <div className="grid gap-4">
          {open?.status === "pending" && approvalOf(open).reason ? <p className="rounded-xl bg-surface-2 p-3 text-[14px]"><span className="text-muted">السبب: </span>{approvalOf(open).reason}</p> : null}
          <p className="text-center text-[13.5px] font-semibold">أي مدير عنده الصلاحية يكتب الرقم السري بتاعه</p>
          <PinPad key={open?.id ?? "-"} onComplete={approve} error={err} size="md" />
          {open ? <Button variant="secondary" block onClick={() => void decline(open)}>رفض</Button> : null}
        </div>
      </Dialog>
      <Dialog open={!!buyOpen} onClose={() => setBuyOpen(null)} size="sm" title="موافقة على الشراء على الحساب" description={buyOpen ? `${requestOf(buyOpen).name} · ${formatMoney(buyOpen.amount, { lang: "ar" })}` : undefined}>
        <div className="grid gap-4">
          <p className="text-center text-[13.5px] font-semibold">الموظف صاحب الحساب يكتب الرقم السري بتاعه (المبلغ بيتخصم من مرتبه)</p>
          <PinPad key={buyOpen?.id ?? "-"} onComplete={approveBuy} error={buyErr} size="md" />
          {buyOpen && buyOpen.memberId === staff?.id ? <Button variant="secondary" block onClick={() => { void answerRequest(db, buyOpen, false); setBuyOpen(null); }}>رفض</Button> : null}
        </div>
      </Dialog>
    </div>
  );
}
