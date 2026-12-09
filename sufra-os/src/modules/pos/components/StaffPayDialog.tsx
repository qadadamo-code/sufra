/**
 * على حساب موظف (Saqr 2026-12-04): الكاشير بيبعت الفاتورة للموظف، والموظف بيوافق بالرقم السري من جهازه.
 * الخصم ووجبة الوردية بيتحسبوا من ملف الموظف ويتحطوا خصم على الفاتورة؛ أول ما يوافق الدفعة بتتسجل والشيك بيتقفل.
 */
import { useEffect, useMemo, useState } from "react";
import { Hourglass, UserRound, X } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive, useRepo } from "@/data/hooks";
import { lineUnitPrice } from "@/data/pricing";
import type { Check, MenuItem, OrderItem, StaffRequest } from "@/data/types";
import { formatMoney, type Units } from "@/lib/money";

const egp = (u: Units) => formatMoney(u, { lang: "ar" });
import { Button, Dialog, PinPad, useToast } from "@/ui";
import { notifyMembers } from "@/modules/cc/hall/staffPush";
import { limitLeft, mealLeft, staffPrice, STATUS_LABEL, type BuyProfile } from "@/modules/cc/staffbuy/model";
import { answerRequest, askEmployee, cancelRequest, markUsed, usedOf } from "@/modules/cc/staffbuy/ops";
import { setBillDiscount } from "../ops";
import { takePayment } from "../sale";

export const STAFF_REASON = "موظف";
export const isStaffDiscount = (c: Pick<Check, "discountReason"> | null) => !!c?.discountReason?.startsWith(STAFF_REASON);

export function StaffPayDialog({ open, onClose, check, items, menu, buyer, part = null, onPaid }: {
  open: boolean;
  onClose: () => void;
  check: Check | null;
  items: OrderItem[];
  menu: MenuItem[];
  buyer: { memberId: string; profile: BuyProfile } | null;
  /** جزء من الفاتورة على حسابه والباقي بطريقة تانية (Saqr 2026-12-09); null = all that is left */
  part?: Units | null;
  onPaid: () => Promise<void> | void;
}) {
  const db = useDb();
  const repo = useRepo();
  const { staff, restaurant } = useSession();
  const { toast } = useToast();
  const [used, setUsed] = useState<{ today: StaffRequest[]; month: StaffRequest[] } | null>(null);
  const [reqId, setReqId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const liveReq = useLive("staffRequests", { where: { id: reqId ?? "-" } }, { enabled: !!reqId }).data.find((r) => r.id === reqId) ?? null;
  // the answer from the phone: polled every 3 s in case the live update is late
  const [polled, setPolled] = useState<StaffRequest | null>(null);
  useEffect(() => {
    if (!reqId) return setPolled(null);
    const t = setInterval(() => void db.get("staffRequests", reqId).then((r) => r && setPolled(r)).catch(() => undefined), 1000);
    return () => clearInterval(t);
  }, [reqId]); // eslint-disable-line react-hooks/exhaustive-deps
  const req = polled && polled.status !== "pending" && polled.id === reqId ? polled : liveReq;

  useEffect(() => {
    if (!open || !buyer) return;
    setReqId(null);
    setUsed(null);
    void usedOf(db, buyer.memberId).then(setUsed);
  }, [open, buyer?.memberId]); // eslint-disable-line react-hooks/exhaustive-deps

  const live = items.filter((i) => i.status !== "void");
  const cats = useMemo(() => new Map(menu.map((m) => [m.id, m.categoryId])), [menu]);
  const price = buyer && used ? staffPrice(live.map((i) => ({ catId: cats.get(i.itemId) ?? null, gross: lineUnitPrice(i) * i.qty - (i.discount || 0) })), buyer.profile, mealLeft(buyer.profile, used.today)) : null;
  const left = buyer && used ? limitLeft(buyer.profile, used.month) : null;
  // what goes on his account now: the part the cashier typed, at most what is left of the bill
  const due = check ? Math.max(0, check.total - check.paid) : 0;
  const charge = part && part > 0 ? Math.min(part, due) : due;
  const overLimit = price && left != null && charge > left;

  /** the staff price becomes the bill's discount (the reason starts with «موظف») */
  const setDiscount = async (on: boolean) => {
    if (!check || !price || !buyer) return;
    const off = price.meal + price.discount;
    if (on && off > 0) await setBillDiscount(db, check.id, { kind: "amount", value: off }, `${STAFF_REASON}: ${buyer.profile.name}`, null);
    else if (isStaffDiscount(check)) await setBillDiscount(db, check.id, null, null, null);
  };

  const send = async (): Promise<StaffRequest | null> => {
    if (!check || !price || !buyer || overLimit) return null;
    setBusy(true);
    try {
      const before = await db.get("checks", check.id);
      // the staff price is on the bill already (Register); set it here only before any payment, so a part paid never changes the total
      if (!before?.paid) await setDiscount(true);
      const fresh = await db.get("checks", check.id);
      const left = Math.max(0, (fresh?.total ?? price.total) - (fresh?.paid ?? 0));
      const amount = part && part > 0 ? Math.min(part, left) : left;
      const r = await askEmployee(db, {
        memberId: buyer.memberId, checkId: check.id, branchId: check.branchId, amount,
        data: { name: buyer.profile.name, cashier: staff?.name ?? "", cashierId: staff?.id ?? null, gross: price.gross, meal: price.meal, discount: price.discount, pct: buyer.profile.pct, lines: live.map((i) => ({ qty: i.qty, name: i.name.ar || i.name.en })), finEmployeeId: buyer.profile.finEmployeeId },
      });
      setReqId(r.id);
      setRingFrom(Date.now());
      push(r.id, amount);
      return r;
    } catch (e) {
      toast({ tone: "error", title: "تعذر إرسال الطلب", description: e instanceof Error ? e.message : String(e) });
      return null;
    } finally {
      setBusy(false);
    }
  };
  /** زي إشعار موافقة المدير (Saqr 2026-12-09): زرار موافقة / رفض في الإشعار نفسه، وبيرن كل 3 ثواني لحد ما يرد */
  const push = (id: string, amount: Units) => {
    if (!restaurant || !buyer) return;
    void notifyMembers(repo, restaurant.id, [buyer.memberId], { title: "🛍 طلب شراء على حسابك", body: `${egp(amount)} · ${staff?.name ?? "الكاشير"} طالب موافقتك`, url: `${location.origin}${import.meta.env.BASE_URL.replace(/\/$/, "")}/approvals?id=${id}`, tag: `buy-${id}`, approvalId: id });
  };
  const [ringFrom, setRingFrom] = useState(0);
  useEffect(() => {
    if (!req || req.status !== "pending") return;
    let n = 0;
    const t = setInterval(() => {
      if (Date.now() - ringFrom > 120_000 || ++n > 40) return clearInterval(t);
      push(req.id, req.amount);
    }, 3000);
    return () => clearInterval(t);
  }, [req?.id, req?.status, ringFrom]); // eslint-disable-line react-hooks/exhaustive-deps
  // الموظف يكتب الرقم السري بتاعه على الكاشير نفسه، قبل الإرسال أو وهو مستني (Saqr 2026-12-09)
  const [pinErr, setPinErr] = useState<string | null>(null);
  const pinHere = async (pin: string) => {
    if (!buyer || !restaurant) return false;
    const m = await repo.auth.verifyPin(restaurant.id, buyer.memberId, pin).catch(() => null);
    if (!m) {
      setPinErr("الرقم السري غلط");
      return false;
    }
    setPinErr(null);
    const r = req && req.status === "pending" ? req : await send();
    if (!r) return false;
    await answerRequest(db, r, true);
    return true;
  };

  // the employee approved: the payment goes on his account and the bill closes
  useEffect(() => {
    if (!req || req.status !== "approved" || !check || !buyer) return;
    let gone = false;
    void (async () => {
      try {
        const p = req.amount > 0 ? await takePayment(db, check, { method: "employee", amount: req.amount, tip: 0, tendered: null, reference: buyer.profile.name }) : null;
        if (gone) return;
        await markUsed(db, req, (p as { id?: string } | null)?.id ?? null);
        toast({ tone: "success", title: `${buyer.profile.name} وافق`, description: `${egp(req.amount)} على حسابه` });
        await onPaid();
      } catch (e) {
        toast({ tone: "error", title: "تعذر تسجيل الدفعة", description: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => void (gone = true);
  }, [req?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = async () => {
    if (req && req.status === "pending") await cancelRequest(db, req);
    onClose();
  };

  const waiting = req?.status === "pending";
  const declined = req?.status === "declined";
  return (
    <Dialog open={open} onClose={() => void close()} size="md" title="على حساب موظف" description={buyer ? buyer.profile.name : undefined}>
      {!buyer ? (
        <p className="text-[14px] text-muted">الزبون ده مش موظف مسموح له يشتري على حسابه.</p>
      ) : !price ? (
        <p className="text-[14px] text-muted">جاري الحساب…</p>
      ) : (
        <div className="grid gap-4">
          <dl className="grid gap-1 text-[14.5px]">
            <div className="flex justify-between"><dt className="text-muted">الفاتورة</dt><dd className="num">{egp(price.gross)}</dd></div>
            {price.meal ? <div className="flex justify-between"><dt className="text-muted">وجبة الوردية (مجاناً)</dt><dd className="num">− {egp(price.meal)}</dd></div> : null}
            {price.discount ? <div className="flex justify-between"><dt className="text-muted">خصم الموظف {buyer.profile.pct}%</dt><dd className="num">− {egp(price.discount)}</dd></div> : null}
            {charge !== price.total ? <div className="flex justify-between"><dt className="text-muted">بعد الخصم</dt><dd className="num">{egp(price.total)}</dd></div> : null}
            <div className="flex justify-between border-t border-line pt-1 text-[18px] font-bold"><dt>على حسابه</dt><dd className="num">{egp(req?.amount ?? charge)}</dd></div>
            {left != null ? <div className="flex justify-between text-[13px]"><dt className="text-muted">فاضل من حده الشهري</dt><dd className="num">{egp(left)}</dd></div> : null}
          </dl>
          {overLimit ? <p className="rounded-xl bg-danger-soft px-3 py-2 text-[13.5px] font-semibold text-danger">الفاتورة أكبر من الفاضل من حده الشهري. يدفع الفرق كاش الأول أو يشيل أصناف.</p> : null}
          {waiting ? (
            <p className="flex items-center gap-2 rounded-xl bg-warn-soft px-3 py-3 text-[14px] font-semibold text-warn"><Hourglass className="size-5 animate-pulse" /> مستني {buyer.profile.name} يوافق ويكتب الرقم السري من جهازه…</p>
          ) : declined ? (
            <p className="flex items-center gap-2 rounded-xl bg-danger-soft px-3 py-3 text-[14px] font-semibold text-danger"><X className="size-5" /> {buyer.profile.name} رفض الطلب</p>
          ) : req ? (
            <p className="rounded-xl bg-ok-soft px-3 py-3 text-[14px] font-semibold text-ok">{STATUS_LABEL[req.status]}</p>
          ) : null}
          {!req || declined ? (
            <Button size="lg" block icon={<UserRound />} loading={busy} disabled={!!overLimit || !live.length || charge <= 0} onClick={() => void send()}>ابعت للموظف يوافق على موبايله</Button>
          ) : null}
          {(!req || waiting || declined) && !overLimit && charge > 0 ? (
            <div className="grid gap-2 border-t border-line pt-3">
              <p className="text-center text-[13.5px] font-semibold">أو {buyer.profile.name} يكتب الرقم السري بتاعه هنا</p>
              <PinPad key={reqId ?? "-"} onComplete={pinHere} error={pinErr} size="md" />
            </div>
          ) : null}
          <Button variant="secondary" block onClick={() => void close()}>{waiting ? "إلغاء الطلب" : "رجوع"}</Button>
        </div>
      )}
    </Dialog>
  );
}
