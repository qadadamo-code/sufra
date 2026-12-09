/** اعدادات التشغيل > الكشك (Saqr 2026-12-03): the customer self-order screen of this branch. */
import { Head, HelpLabel } from "../Help";
import { useNavigate } from "react-router-dom";
import { Check, MonitorSmartphone } from "lucide-react";
import { useLive } from "@/data/hooks";
import { channelsOf } from "@/data/channels";
import type { KioskSetup, PrintSetup } from "@/data/types";
import { cn } from "@/lib/cn";
import { Button, Card, Input, Segmented, Select, Switch, useToast } from "@/ui";
import { useMenu } from "@/modules/pos/usePos";
import { CARD_READY, setKioskMode } from "./setup";

export default function KioskSettings({ kiosk: k, save, readOnly }: { kiosk: KioskSetup; save: (p: Partial<PrintSetup>) => Promise<unknown>; readOnly: boolean }) {
  const put = (p: Partial<KioskSetup>) => !readOnly && void save({ kiosk: { ...k, ...p } });
  const settings = useLive("settings").data[0];
  const channels = channelsOf(settings);
  const menu = useMenu();
  const nav = useNavigate();
  const { toast } = useToast();
  const chOpts = [{ value: "", label: "حسب نوع الطلب" }, ...channels.map((c) => ({ value: c.id, label: c.name }))];
  const start = () => {
    if (!/^\d{4,6}$/.test(k.exitPin)) return toast({ title: "حط رقم سري للخروج من الكشك (4 لـ 6 أرقام) الأول", tone: "warn" });
    setKioskMode(true);
    nav("/kiosk");
  };
  return (
    <div className="grid gap-4">
      <Card className="grid gap-3 p-4">
        <Head icon={<MonitorSmartphone />} title="الكشك" help="شاشة تاتش في المطعم الزبون بيطلب منها بنفسه. قناة بيع زيادة مربوطة بالكاشير، مش بديل ليه." />
        <Switch label="الكشك شغال في الفرع ده" checked={k.on} disabled={readOnly} onChange={(on) => put({ on })} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Switch label="صالة" checked={k.dineIn} disabled={readOnly || (k.dineIn && !k.takeaway)} onChange={(dineIn) => put({ dineIn })} />
          <Switch label="تيك أواي" checked={k.takeaway} disabled={readOnly || (k.takeaway && !k.dineIn)} onChange={(takeaway) => put({ takeaway })} />
          {k.dineIn ? <Select label="قناة البيع لطلبات الصالة" value={k.dineChannelId ?? ""} options={chOpts} disabled={readOnly} onChange={(e) => put({ dineChannelId: e.target.value || null })} /> : null}
          {k.takeaway ? <Select label="قناة البيع لطلبات التيك أواي" value={k.takeawayChannelId ?? ""} options={chOpts} disabled={readOnly} onChange={(e) => put({ takeawayChannelId: e.target.value || null })} /> : null}
        </div>
        <p className="text-[12.5px] text-muted">علشان الكشك يظهر لوحده في التقارير، اعمل قناة بيع اسمها «كشك» من قنوات البيع واختارها هنا.</p>
      </Card>

      <Card className="grid gap-3 p-4">
        <Head title="الدفع ودخول المطبخ" />
        <Segmented label="الدفع" value={k.pay} onChange={(pay) => put({ pay })} options={[{ value: "cashier", label: "عند الكاشير" }, { value: "card", label: "بالكارت على الكشك" }, { value: "both", label: "الاتنين والزبون يختار" }]} />
        {k.pay !== "cashier" && !CARD_READY ? <p className="rounded-xl bg-warn-soft px-3 py-2 text-[12.5px] font-semibold text-warn">الدفع بالكارت محتاج ربط بماكينة البنك أو شركة دفع. لحد ما يتربط، الزبون بيدفع عند الكاشير.</p> : null}
        <Segmented label="دخول المطبخ" value={k.kitchen} onChange={(kitchen) => put({ kitchen })} options={[{ value: "after_pay", label: "بعد الدفع" }, { value: "now", label: "على طول" }]} />
        <p className="text-[12.5px] text-muted">{k.kitchen === "after_pay" ? "الطلب بيظهر عند الكاشير مفتوح برقمه، وأول ما الكاشير يحصّل بيدخل المطبخ لوحده." : "الطلب بيدخل المطبخ أول ما الزبون يأكد، والكاشير يحصّل بعدين."}</p>
      </Card>

      <Card className="grid gap-3 p-4">
        <Head title="المنيو على الكشك" help="اختار الفئات اللي تظهر. لو مفيش ولا فئة متعلّمة، كل فئات الكاشير بتظهر." />
        <div className="flex flex-wrap gap-2">
          {menu.cats.map((c) => {
            const on = k.catIds.includes(c.id);
            return (
              <button key={c.id} type="button" disabled={readOnly} onClick={() => put({ catIds: on ? k.catIds.filter((x) => x !== c.id) : [...k.catIds, c.id] })}
                className={cn("inline-flex h-10 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-semibold", on ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface")}>
                {on ? <Check className="size-4" /> : null}
                {c.name.ar || c.name.en}
              </button>
            );
          })}
        </div>
      </Card>

      <Card className="grid gap-3 p-4">
        <Head title="الشاشة" />
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="جملة الترحيب" defaultValue={k.welcome} disabled={readOnly} onBlur={(e) => e.target.value.trim() !== k.welcome && put({ welcome: e.target.value.trim() })} />
          <Input label="ترجع لشاشة البداية بعد (ثانية من غير لمس)" inputMode="numeric" dir="ltr" defaultValue={String(k.idleSec)} disabled={readOnly} onBlur={(e) => put({ idleSec: Math.max(30, Math.round(Number(e.target.value) || 90)) })} />
          <Segmented label="رقم موبايل الزبون" value={k.phone} onChange={(phone) => put({ phone })} options={[{ value: "optional", label: "اختياري" }, { value: "off", label: "ما يتطلبش" }]} />
          <Switch label={<HelpLabel label="اطبع للزبون ورقة برقم الطلب" help="على طابعة فواتير الكاشير (محطة الطباعة)" />} checked={k.printSlip} disabled={readOnly} onChange={(printSlip) => put({ printSlip })} />
          <Input label="رقم سري للخروج من الكشك" inputMode="numeric" dir="ltr" maxLength={6} defaultValue={k.exitPin} disabled={readOnly} hint="4 لـ 6 أرقام. بيتطلب لما حد يقفل وضع الكشك على الجهاز." onBlur={(e) => put({ exitPin: e.target.value.replace(/\D/g, "").slice(0, 6) })} />
        </div>
      </Card>

      <Card className="grid gap-2 p-4">
        <Head title="تشغيل الكشك على الجهاز ده" help="افتح الصفحة دي من جهاز الكشك نفسه (متسجل دخول بمستخدم ليه صلاحية الكاشير) ودوس الزرار. الجهاز يفضل على شاشة الكشك لحد ما حد يكتب الرقم السري للخروج (اضغط مطولاً على اللوجو فوق)." />
        <div><Button icon={<MonitorSmartphone />} disabled={!k.on} onClick={start}>شغّل الكشك على الجهاز ده</Button></div>
        {!k.on ? <p className="text-[12.5px] text-muted">فعّل الكشك فوق الأول.</p> : null}
      </Card>
    </div>
  );
}
