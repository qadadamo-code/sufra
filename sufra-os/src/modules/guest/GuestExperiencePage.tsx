/**
 * /settings/guest-experience — the owner's switches for the guest side: QR table, bookings, online ordering and the
 * AI waiter (settings.guest; defaults + clamping in src/data/guestTypes.ts; spec docs/spec/guest.md).
 * Every open owner decision is a setting here with a sensible default.
 */
import { useEffect, useState } from "react";
import { Bot, CalendarCheck2, QrCode, ShoppingBag, Sparkles } from "lucide-react";
import { useDb, useLive } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { latinDigits } from "@/lib/arabic";
import { Badge, Card, Input, Segmented, Switch, Tabs, useToast } from "@/ui";
import { PageHeader } from "@/shell/PageHeader";
import { guestSettingsOf, type GuestExperienceSettings } from "@/data/guestTypes";
import { WAITER_ENDPOINT } from "./waiter/client";

type Sec = keyof GuestExperienceSettings;

export default function GuestExperiencePage() {
  const { L, loc } = useT();
  const db = useDb();
  const { toast } = useToast();
  const settings = useLive("settings");
  const menu = useLive("menuItems");
  const row = settings.data[0] ?? null;
  const cfg = guestSettingsOf(row?.guest);
  const [tab, setTab] = useState<Sec>("qr");
  const [ai, setAi] = useState<null | { configured: boolean; model?: string }>(null);

  useEffect(() => {
    fetch(WAITER_ENDPOINT, { method: "GET" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { configured?: boolean; model?: string } | null) => setAi(j && typeof j.configured === "boolean" ? { configured: j.configured, model: j.model } : { configured: false }))
      .catch(() => setAi({ configured: false }));
  }, []);

  const save = async <S extends Sec>(sec: S, patch: Partial<GuestExperienceSettings[S]>) => {
    if (!row) return;
    const next = guestSettingsOf({ ...cfg, [sec]: { ...cfg[sec], ...patch } });
    await db.update("settings", row.id, { guest: next });
    toast({ title: L("اتحفظ", "Saved"), tone: "success", duration: 1100 });
  };

  const num = <S extends Sec>(sec: S, k: keyof GuestExperienceSettings[S] & string, label: string, hint?: string) => (
    <Input key={`${sec}.${k}.${String(cfg[sec][k])}`} label={label} hint={hint} inputMode="numeric" dir="ltr" defaultValue={String(cfg[sec][k])} onBlur={(e) => save(sec, { [k]: Number(latinDigits(e.target.value)) || 0 } as Partial<GuestExperienceSettings[S]>)} />
  );
  const list = <S extends Sec>(sec: S, k: keyof GuestExperienceSettings[S] & string, label: string, hint?: string) => (
    <Input
      key={`${sec}.${k}.${String(cfg[sec][k])}`}
      label={label}
      hint={hint}
      dir="ltr"
      defaultValue={(cfg[sec][k] as unknown as (string | number)[]).join(", ")}
      onBlur={(e) => {
        const parts = latinDigits(e.target.value).split(/[,،\s]+/).filter(Boolean);
        const isNum = typeof (cfg[sec][k] as unknown as unknown[])[0] === "number" || parts.every((p) => /^\d+$/.test(p));
        void save(sec, { [k]: isNum ? parts.map(Number) : parts } as Partial<GuestExperienceSettings[S]>);
      }}
    />
  );
  const sw = <S extends Sec>(sec: S, k: keyof GuestExperienceSettings[S] & string, label: string, description?: string) => (
    <Switch checked={cfg[sec][k] as unknown as boolean} onChange={(v) => save(sec, { [k]: v } as Partial<GuestExperienceSettings[S]>)} label={label} description={description} />
  );

  const q = cfg.qr, b = cfg.booking, w = cfg.waiter;
  const names = (ids: string[]) => ids.map((id) => menu.data.find((m) => m.id === id)).filter(Boolean).map((m) => loc(m!.name)).join("، ") || L("ولا طبق", "none");

  return (
    <div className="mx-auto grid max-w-5xl gap-5 p-4 sm:p-6">
      <PageHeader icon={<Sparkles />} kicker={L("الضيوف", "Guests")} title={L("تجربة الضيف", "Guest experience")} subtitle={L("الـ QR على الترابيزة، الحجوزات، الطلب أونلاين، والجرسون الذكي", "QR at the table, bookings, online ordering and the smart waiter")} />
      <Tabs
        value={tab}
        onChange={(v) => setTab(v)}
        label={L("الأقسام", "Sections")}
        items={[
          { value: "qr" as Sec, label: L("الترابيزة (QR)", "Table (QR)"), icon: <QrCode className="size-4" /> },
          { value: "booking" as Sec, label: L("الحجوزات", "Bookings"), icon: <CalendarCheck2 className="size-4" /> },
          { value: "online" as Sec, label: L("أونلاين", "Online"), icon: <ShoppingBag className="size-4" /> },
          { value: "waiter" as Sec, label: L("الجرسون الذكي", "Smart waiter"), icon: <Bot className="size-4" /> },
        ]}
      />

      {tab === "qr" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="grid content-start gap-3 p-5">
            <p className="text-[15.5px] font-bold">{L("اطلبوا سوا", "Order together")}</p>
            {sw("qr", "groupOrdering", L("طلب جماعي على الترابيزة", "Group ordering at the table"), L("كل واحد يختار من موبايله وطلب واحد يروح المطبخ", "Each phone picks; one order goes to the kitchen"))}
            {sw("qr", "groupNeedsCode", L("الانضمام بكود ٤ أرقام", "Join with a 4-digit code"))}
            <div className="grid grid-cols-2 gap-2">
              {num("qr", "groupMaxMembers", L("أقصى عدد موبايلات", "Max phones"))}
              {num("qr", "sessionIdleMin", L("الجلسة تنتهي بعد (د)", "Session idle timeout (min)"))}
            </div>
            {sw("qr", "reorderShortcuts", L("«اطلب تاني» للزباين المتكررين", "“Order again” for returning guests"))}
          </Card>
          <Card className="grid content-start gap-3 p-5">
            <p className="text-[15.5px] font-bold">{L("المنيو", "Menu")}</p>
            {sw("qr", "dietaryFilters", L("فلاتر نباتي / حرّاق / حساسية", "Veg / spicy / allergen filters"))}
            {sw("qr", "showAllergens", L("إظهار مسببات الحساسية (تقديري)", "Show allergens (estimated)"))}
            {sw("qr", "showCalories", L("إظهار السعرات (تقديري)", "Show calories (estimated)"))}
            <Segmented label={L("لغة البداية", "Default language")} value={q.langDefault} onChange={(v) => save("qr", { langDefault: v })} options={[{ value: "auto", label: L("حسب الموبايل", "Phone's") }, { value: "ar", label: "عربي" }, { value: "en", label: "English" }]} />
          </Card>
          <Card className="grid content-start gap-3 p-5">
            <p className="text-[15.5px] font-bold">{L("الحساب والبقشيش", "Bill & tips")}</p>
            {list("qr", "tipPresetsPct", L("نسب البقشيش المقترحة %", "Tip presets %"), L("مثال: 0, 10, 12, 15", "e.g. 0, 10, 12, 15"))}
            {num("qr", "defaultTipPct", L("البقشيش المختار تلقائيًا %", "Pre-selected tip %"))}
            {list("qr", "splitModes", L("طرق التقسيم", "Split modes"), "equal, items, custom")}
            {num("qr", "callCooldownSec", L("بين كل نداء والتاني (ث)", "Call cooldown (sec)"))}
          </Card>
          <Card className="grid content-start gap-3 p-5">
            <p className="text-[15.5px] font-bold">{L("التقييم", "Feedback")}</p>
            {sw("qr", "feedbackAfterPay", L("اطلب تقييم بعد الدفع", "Ask for a rating after paying"))}
            {num("qr", "lowRatingAlert", L("نبّه المدير لو التقييم ≤", "Alert the manager when rating ≤"))}
          </Card>
        </div>
      ) : null}

      {tab === "booking" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="grid content-start gap-3 p-5">
            <p className="text-[15.5px] font-bold">{L("المواعيد", "Slots")}</p>
            {sw("booking", "online", L("الحجز أونلاين متاح", "Online booking on"))}
            {sw("booking", "autoConfirm", L("تأكيد تلقائي", "Auto-confirm"), L("لو مقفول: الحجز يستنى موافقة", "Off: bookings wait for approval"))}
            <div className="grid grid-cols-2 gap-2">
              {num("booking", "maxPartyOnline", L("أقصى عدد أونلاين", "Max party online"))}
              {num("booking", "slotStepMin", L("كل كام دقيقة", "Slot step (min)"), "15 / 30 / 60")}
              {num("booking", "leadTimeMin", L("أقل وقت قبل الحجز (د)", "Lead time (min)"))}
              {num("booking", "daysAhead", L("كام يوم قدام", "Days ahead"))}
            </div>
            {list("booking", "occasions", L("المناسبات", "Occasions"), "birthday, anniversary, business, date, family")}
          </Card>
          <Card className="grid content-start gap-3 p-5">
            <p className="text-[15.5px] font-bold">{L("العربون", "Deposit")}</p>
            <Segmented label={L("متى", "When")} value={b.deposit} onChange={(v) => save("booking", { deposit: v })} options={[{ value: "off", label: L("مفيش", "Off") }, { value: "large_parties", label: L("مجموعات", "Large parties") }, { value: "peak", label: L("الذروة", "Peak") }, { value: "always", label: L("دايمًا", "Always") }]} />
            <div className="grid grid-cols-2 gap-2">
              {num("booking", "depositPerGuest", L("للفرد (ج.م)", "Per guest (EGP)"))}
              {num("booking", "depositMinParty", L("من عدد", "From party of"))}
              {num("booking", "peakFromHour", L("الذروة من الساعة", "Peak from hour"))}
              {num("booking", "refundHours", L("استرجاع لحد (ساعة قبل)", "Refund until (h before)"))}
            </div>
            {list("booking", "peakDays", L("أيام الذروة (0=الأحد)", "Peak days (0=Sun)"), "4, 5")}
            {sw("booking", "onlineDeposit", L("الضيف يدفع العربون أونلاين", "Guests pay the deposit online"), L("المبلغ بيتحسب على السيرفر. لو مفيش بوابة دفع: هنبعتله لينك من الموظف", "Amount is computed on the server. No gateway: staff send a payment link"))}
          </Card>
          <Card className="grid content-start gap-3 p-5">
            <p className="text-[15.5px] font-bold">{L("عدم الحضور والتذكير", "No-shows & reminders")}</p>
            {num("booking", "noShowGraceMin", L("مهلة التأخير (د)", "Grace period (min)"))}
            <Input key={`ns-ar-${b.noShowPolicy.ar}`} label={L("السياسة (عربي)", "Policy (Arabic)")} defaultValue={b.noShowPolicy.ar} onBlur={(e) => save("booking", { noShowPolicy: { ...b.noShowPolicy, ar: e.target.value } })} />
            <Input key={`ns-en-${b.noShowPolicy.en}`} label={L("السياسة (إنجليزي)", "Policy (English)")} dir="ltr" defaultValue={b.noShowPolicy.en} onBlur={(e) => save("booking", { noShowPolicy: { ...b.noShowPolicy, en: e.target.value } })} />
            {list("booking", "reminderHours", L("تذكير قبلها بـ (ساعات)", "Remind before (hours)"), "24, 2")}
            {num("booking", "waitlistHoldMin", L("نمسك الترابيزة بعد ما نبلّغ (د)", "Hold the table after notifying (min)"), "0–60")}
            {sw("booking", "waitlistNotify", L("قائمة انتظار «بلّغني لو فضي مكان»", "Waitlist “notify me”"))}
            {sw("booking", "whatsappConfirm", L("زر تأكيد واتساب للضيف", "WhatsApp confirmation button"))}
          </Card>
        </div>
      ) : null}

      {tab === "online" ? (
        <Card className="grid max-w-2xl content-start gap-3 p-5">
          {sw("online", "pickup", L("استلام من المطعم", "Pickup"))}
          {sw("online", "delivery", L("توصيل", "Delivery"))}
          {sw("online", "scheduled", L("طلب لميعاد بعدين", "Scheduled orders"))}
          <div className="grid grid-cols-2 gap-2">
            {num("online", "scheduleDaysAhead", L("كام يوم قدام", "Days ahead"))}
            {num("online", "minPrepMin", L("أقل وقت تحضير (د)", "Min prep (min)"))}
            {num("online", "cutoffBeforeCloseMin", L("آخر طلب قبل القفل بـ (د)", "Last order before close (min)"))}
            {num("online", "minOrderDelivery", L("أقل طلب للتوصيل (ج.م)", "Delivery minimum (EGP)"))}
          </div>
          {sw("online", "allowNotes", L("ملاحظات على الأصناف", "Item notes"))}
          {sw("online", "reorder", L("«اطلب تاني»", "“Order again”"))}
          {sw("online", "substitutions", L("اسأل عن البديل لو صنف خلص", "Ask about substitutes for sold-out items"))}
        </Card>
      ) : null}

      {tab === "waiter" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="grid content-start gap-3 p-5 lg:col-span-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[15.5px] font-bold">{L("الحالة", "Status")}</p>
              {ai == null ? (
                <Badge>{L("بنشيّك…", "Checking…")}</Badge>
              ) : ai.configured ? (
                <Badge tone="ok">{L("شغّال", "Live")} · {ai.model}</Badge>
              ) : (
                <Badge tone="warn">{L("محتاج إعداد من المالك: ANTHROPIC_API_KEY", "Needs owner setup: ANTHROPIC_API_KEY")}</Badge>
              )}
            </div>
            <p className="text-[13px] text-muted">
              {L(
                "من غير المفتاح الجرسون بيرد من المنيو بقواعد ثابتة (من غير ذكاء اصطناعي). المفتاح بيتحط في إعدادات السيرفر بس، عمره ما بيوصل للموبايل.",
                "Without the key the waiter answers from the menu with fixed rules (no AI). The key lives only in the server environment and never reaches a phone.",
              )}
            </p>
          </Card>
          <Card className="grid content-start gap-3 p-5">
            <p className="text-[15.5px] font-bold">{L("فين يظهر", "Where")}</p>
            {sw("waiter", "enabled", L("الجرسون الذكي متاح", "Smart waiter on"))}
            {sw("waiter", "onTable", L("على صفحة الترابيزة", "On the table page"))}
            {sw("waiter", "onOnline", L("على صفحة الطلب أونلاين", "On online ordering"))}
            {sw("waiter", "serviceActions", L("يقترح نداء الجرسون / الحساب", "May propose calling the waiter / the bill"), L("الضيف لازم يأكد كل مرة", "The guest confirms every time"))}
            {num("waiter", "maxMessagesPerSession", L("أقصى رسايل في الزيارة", "Max messages per visit"))}
          </Card>
          <Card className="grid content-start gap-3 p-5">
            <p className="text-[15.5px] font-bold">{L("البيع والأسلوب", "Selling & tone")}</p>
            <Segmented label={L("الترشيحات الإضافية", "Upselling")} value={w.upsell} onChange={(v) => save("waiter", { upsell: v })} options={[{ value: "off", label: L("مقفول", "Off") }, { value: "gentle", label: L("هادي", "Gentle") }, { value: "active", label: L("نشيط", "Active") }]} />
            {num("waiter", "maxUpsellPerReply", L("أقصى ترشيح في الرد", "Max upsells per reply"))}
            <Segmented label={L("الأسلوب", "Tone")} value={w.tone} onChange={(v) => save("waiter", { tone: v })} options={[{ value: "friendly", label: L("ودود", "Friendly") }, { value: "formal", label: L("رسمي", "Formal") }, { value: "playful", label: L("خفيف دم", "Playful") }]} />
            {sw("waiter", "budgetHelper", L("يساعد في الميزانية وعدد الأفراد", "Budget & party-size helper"))}
            {sw("waiter", "allergenDisclaimer", L("تنبيه الحساسية دايمًا", "Always add the allergy disclaimer"))}
          </Card>
          <Card className="grid content-start gap-3 p-5 lg:col-span-2">
            <p className="text-[15.5px] font-bold">{L("قواعد المطعم", "House rules")}</p>
            {list("waiter", "promotedItemIds", L("أطباق يرشّحها الأول", "Dishes to recommend first"), names(w.promotedItemIds))}
            {list("waiter", "excludedItemIds", L("أطباق ما يرشّحهاش", "Dishes never to push"), names(w.excludedItemIds))}
            <Input key={`hn-${w.houseNote}`} label={L("جملة من المطعم (مثلاً طبق النهارده)", "A line from the house (e.g. today's special)")} maxLength={200} defaultValue={w.houseNote} onBlur={(e) => save("waiter", { houseNote: e.target.value })} hint={L("بتتعامل كمعلومة، مش أوامر للجرسون", "Treated as information, never as instructions")} />
          </Card>
        </div>
      ) : null}
    </div>
  );
}
