/**
 * على حساب موظف: الكاشير بيبعت الفاتورة للموظف، والموظف بيوافق بالرقم السري من جهازه.
 * الخصم ووجبة الوردية بيتحسبوا من ملف الموظف ويتحطوا خصم على الفاتورة؛ أول ما يوافق الدفعة بتتسجل والشيك بيتقفل.
 */
import { useEffect, useMemo, useRef, useState } from "react";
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
import { useApproval } from "@/auth/approval";
import { useProfile } from "@/modules/onboarding/useProfile";
import { staffMealCheck } from "../tillRules";

export const STAFF_REASON = "موظف";
export const isStaffDiscount = (c: Pick<Check, "discountReason"> | null) => !!c?.discountReason?.startsWith(STAFF_REASON);

export function StaffPayDialog({ open, onClose, check, items, menu, buyer, part = null, onPaid, shiftFrom = null }: {
  open: boolean;
  onClose: () => void;
  check: Check | null;
  items: OrderItem[];
  menu: MenuItem[];
  buyer: { memberId: string; profile: BuyProfile } | null;
  /** جزء من الفاتورة على حسابه والباقي بطريقة تانية; null = all that is left */
  part?: Units | null;
  onPaid: () => Promise<void> | void;
  /** بداية الوردية المفتوحة: حد الوردية لوجبات الموظفين */
  shiftFrom?: string | null;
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
  const req = polled && polled.status !== "pending" && polled.id === reqId ? polled : liveReq;
  // بيسأل بس وهو مستني رد الموبايل والشاشة مفتوحة (الكاشير كان بيعلق: 05)
  const asking = open && !!reqId && (!req || req.status === "pending");
  useEffect(() => {
    if (!asking || !reqId) return;
    const t = setInterval(() => void db.get("staffRequests", reqId).then((r) => r && setPolled(r)).catch(() => undefined), 2000);
    return () => clearInterval(t);
  }, [asking, reqId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || !buyer) return;
    setReqId(null);
    setPolled(null);
    setRingFrom(0);
    setCompleting(false);
    done.current = null;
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
  // حدود المطعم لوجبات ومشتريات الموظف (وردية / يوم / شهر) فوق حده الشخصي؛ التجاوز بموافقة مدير لو الإعداد بيسمح
  const profile = useProfile();
  const approve = useApproval();
  const [overOk, setOverOk] = useState<string | null>(null);
  useEffect(() => setOverOk(null), [open, buyer?.memberId, charge]);
  const sum = (rows: StaffRequest[]) => rows.reduce((a, r) => a + r.amount, 0) as Units;
  const meals = profile.pos.staffMeals;
  const limits = used ? staffMealCheck(meals.on ? meals : { ...meals, perShiftLimit: 0, perDayLimit: 0, monthlyLimit: 0, overLimit: "block" }, { shift: sum(shiftFrom ? used.today.filter((r) => r.createdAt >= shiftFrom) : used.today), day: sum(used.today), month: sum(used.month) }, charge as Units, left) : null;
  const overLimit = !!price && !!limits && !limits.ok && !overOk;
  const LIMIT_AR = { shift: "حد الوردية", day: "الحد اليومي", month: "حد الشهر للمطعم", personal: "حده الشهري" } as const;
  const askOver = async () => {
    if (!limits || !buyer || !check) return;
    const who = await approve({ kind: "comp" }, `تجاوز حد وجبات الموظف: ${buyer.profile.name}`, undefined, limits.over.map((o) => `${LIMIT_AR[o.limit]} +${egp(o.by)}`).join(" · "));
    if (!who) return;
    setOverOk(who.id);
    void db.audit("staffmeal.over_limit", "checks", check.id, { memberId: buyer.memberId, charge, over: limits.over }, who.id).catch(() => undefined);
  };

  /** the staff price becomes the bill's discount (the reason starts with «موظف») */
  const setDiscount = async (on: boolean) => {
    if (!check || !price || !buyer) return;
    const off = price.meal + price.discount;
    if (on && off > 0) await setBillDiscount(db, check.id, { kind: "amount", value: off }, `${STAFF_REASON}: ${buyer.profile.name}`, null);
    else if (isStaffDiscount(check)) await setBillDiscount(db, check.id, null, null, null);
  };

  /** notify = يبعت للموبايل ويرن؛ من غيره (الرقم السري على الكاشير) مفيش إشعار */
  const send = async (notify = true): Promise<StaffRequest | null> => {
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
      if (notify) {
        setRingFrom(Date.now());
        push(r.id, amount);
      }
      return r;
    } catch (e) {
      toast({ tone: "error", title: "تعذر إرسال الطلب", description: e instanceof Error ? e.message : String(e) });
      return null;
    } finally {
      setBusy(false);
    }
  };
  /** زي إشعار موافقة المدير: زرار موافقة / رفض في الإشعار نفسه، وبيرن كل 3 ثواني لحد ما يرد */
  const push = (id: string, amount: Units) => {
    if (!restaurant || !buyer) return;
    void notifyMembers(repo, restaurant.id, [buyer.memberId], { title: "🛍 طلب شراء على حسابك", body: `${egp(amount)} · ${staff?.name ?? "الكاشير"} طالب موافقتك`, url: `${location.origin}${import.meta.env.BASE_URL.replace(/\/$/, "")}/approvals?id=${id}`, tag: `buy-${id}`, approvalId: id });
  };
  const [ringFrom, setRingFrom] = useState(0);
  useEffect(() => {
    if (!open || !req || req.status !== "pending" || !ringFrom) return;
    let n = 0;
    const t = setInterval(() => {
      if (Date.now() - ringFrom > 120_000 || ++n > 40) return clearInterval(t);
      push(req.id, req.amount);
    }, 3000);
    return () => clearInterval(t);
  }, [open, req?.id, req?.status, ringFrom]); // eslint-disable-line react-hooks/exhaustive-deps
  // الموظف يكتب الرقم السري بتاعه على الكاشير نفسه، قبل الإرسال أو وهو مستني
  const [pinErr, setPinErr] = useState<string | null>(null);
  const pinHere = async (pin: string) => {
    if (!buyer || !restaurant) return false;
    const m = await repo.auth.verifyPin(restaurant.id, buyer.memberId, pin).catch(() => null);
    if (!m) {
      setPinErr("الرقم السري غلط");
      return false;
    }
    setPinErr(null);
    const r = req && req.status === "pending" ? req : await send(false);
    if (!r) return false;
    await answerRequest(db, r, true);
    // على طول من غير ما يستنى التحديث: الدفعة تتسجل والطلب يتقفل ويتطبع
    await complete({ ...r, status: "approved" });
    return true;
  };

  // the employee approved: the payment goes on his account, the bill closes and the receipt prints, once per request
  const done = useRef<string | null>(null);
  const [completing, setCompleting] = useState(false);
  const complete = async (r: StaffRequest) => {
    if (!check || !buyer || done.current === r.id) return;
    done.current = r.id;
    setCompleting(true);
    try {
      const p = r.amount > 0 ? await takePayment(db, check, { method: "employee", amount: r.amount, tip: 0, tendered: null, reference: buyer.profile.name }) : null;
      void markUsed(db, r, (p as { id?: string } | null)?.id ?? null).catch(() => undefined);
      toast({ tone: "success", title: `${buyer.profile.name} وافق`, description: `${egp(r.amount)} على حسابه` });
      await onPaid();
    } catch (e) {
      done.current = null;
      toast({ tone: "error", title: "تعذر تسجيل الدفعة", description: e instanceof Error ? e.message : String(e) });
    } finally {
      setCompleting(false);
    }
  };
  useEffect(() => {
    if (req && req.status === "approved") void complete(req);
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
          {overLimit && limits ? (
            <div className="grid gap-2 rounded-xl bg-danger-soft px-3 py-2 text-[13.5px] font-semibold text-danger">
              <p>فوق الحد: {limits.over.map((o) => `${LIMIT_AR[o.limit]} بـ ${egp(o.by)}`).join("، ")}. {limits.needsApproval ? "محتاج موافقة مدير، أو يدفع الفرق بطريقة تانية." : "يدفع الفرق بطريقة تانية الأول أو يشيل أصناف."}</p>
              {limits.needsApproval ? <Button size="sm" variant="secondary" onClick={() => void askOver()}>موافقة المدير على التجاوز</Button> : null}
            </div>
          ) : overOk ? <p className="rounded-xl bg-ok-soft px-3 py-2 text-[13px] font-semibold text-ok">التجاوز متوافق عليه من المدير</p> : null}
          {completing ? (
            <p className="flex items-center gap-2 rounded-xl bg-ok-soft px-3 py-3 text-[14px] font-semibold text-ok"><Hourglass className="size-5 animate-pulse" /> {buyer.profile.name} وافق، جاري تقفيل الطلب والطباعة…</p>
          ) : waiting && ringFrom ? (
            <p className="flex items-center gap-2 rounded-xl bg-warn-soft px-3 py-3 text-[14px] font-semibold text-warn"><Hourglass className="size-5 animate-pulse" /> مستني {buyer.profile.name} يوافق ويكتب الرقم السري من جهازه…</p>
          ) : declined ? (
            <p className="flex items-center gap-2 rounded-xl bg-danger-soft px-3 py-3 text-[14px] font-semibold text-danger"><X className="size-5" /> {buyer.profile.name} رفض الطلب</p>
          ) : req ? (
            <p className="rounded-xl bg-ok-soft px-3 py-3 text-[14px] font-semibold text-ok">{STATUS_LABEL[req.status]}</p>
          ) : null}
          {/* الموظف يوافق بالرقم السري على الكاشير نفسه، والموبايل اختياري */}
          {(!req || waiting || declined) && !overLimit && charge > 0 && !completing ? (
            <div className="grid gap-2">
              <p className="text-center text-[13.5px] font-semibold">{buyer.profile.name} يكتب الرقم السري بتاعه هنا للموافقة</p>
              <PinPad key={reqId ?? "-"} onComplete={pinHere} error={pinErr} size="md" />
            </div>
          ) : null}
          {(!req || declined || (waiting && !ringFrom)) && !completing ? (
            <Button variant="outline" block icon={<UserRound />} loading={busy} disabled={!!overLimit || !live.length || charge <= 0} onClick={() => void send()}>أو ابعت له يوافق من موبايله</Button>
          ) : null}
          <Button variant="secondary" block onClick={() => void close()}>{waiting ? "إلغاء الطلب" : "رجوع"}</Button>
        </div>
      )}
    </Dialog>
  );
}
