/**
 * تجهيز المطعم: اختار النوع والحجم ← شوف اللي هيتعمل ← طبّق.
 * التطبيق بيضيف بس: فئات ومحطات وإضافات ناقصة (بالاسم)، ويكتب ملف التشغيل في الإعدادات. عمره ما بيمسح.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, ChefHat, Layers, ListChecks, Settings2, Sparkles, Store } from "lucide-react";
import { useSession } from "@/auth/session";
import { useDb, useLive } from "@/data/hooks";
import type { BusinessType, SizeTier } from "@/data/posMenuTypes";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, Card, CardHeader, HoldToConfirm, KpiStrip, Segmented, useToast } from "@/ui";
import { applyPlan, planApply } from "./apply";
import { applyChartTemplate } from "./chartTemplate";
import { BUSINESS_TYPES, SIZE_TIERS, buildPreset } from "./presets";
import { profileOf } from "./profile";

export default function OnboardingPage() {
  const { L, lang } = useT();
  const db = useDb();
  const { toast } = useToast();
  const { branchId, can } = useSession();
  const settings = useLive("settings").data[0] ?? null;
  const cats = useLive("menuCategories").data;
  const stations = useLive("kitchenStations").data;
  const groups = useLive("modifierGroups").data;
  const current = profileOf(settings);
  const [type, setType] = useState<BusinessType>(current.businessType);
  const [size, setSize] = useState<SizeTier>(current.size);
  const [busy, setBusy] = useState(false);
  const preset = useMemo(() => buildPreset(type, size), [type, size]);
  const plan = useMemo(() => planApply(preset, { settings, categories: cats, stations, groups, now: new Date().toISOString() }), [preset, settings, cats, stations, groups]);
  const editable = can("settings.edit");
  const p = preset.pos;
  const on = (b: boolean) => (b ? L("مفعّل", "On") : L("مقفول", "Off"));
  const orderTypes = [
    p.orderTypes.dineIn && L("صالة", "Dine-in"), p.orderTypes.takeaway && L("تيك أواي", "Takeaway"), p.orderTypes.delivery && L("توصيل", "Delivery"),
    p.orderTypes.aggregator && L("تطبيقات", "Apps"), p.orderTypes.pickupLater && L("استلام لاحقاً", "Pickup later"), p.orderTypes.driveThru && L("درايف ثرو", "Drive-thru"),
  ].filter(Boolean).join(" · ");

  const apply = async () => {
    setBusy(true);
    try {
      await applyPlan(db, plan, { settingsId: settings?.id ?? null, branchId, existingStations: stations });
      // شجرة الحسابات حسب النوع: حسابات إضافية فوق قالب الحسابات (من غير ما نغيّر حاجة فيه)
      const accounts = await applyChartTemplate(db, preset.chartTemplate, { multiCurrency: preset.pos.multiCurrency.on }).catch(() => [] as string[]);
      toast({ tone: "success", title: L("المطعم اتجهز", "Setup applied"), description: L(`${plan.summary.categories} فئة، ${plan.summary.stations} محطة، ${plan.summary.groups} مجموعة إضافات${accounts.length ? `، ${accounts.length} حساب` : ""}`, `${plan.summary.categories} categories, ${plan.summary.stations} stations, ${plan.summary.groups} option groups${accounts.length ? `, ${accounts.length} accounts` : ""}`) });
    } catch (e) {
      toast({ tone: "error", title: L("حصلت مشكلة", "Something went wrong"), description: String((e as Error)?.message ?? e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto grid max-w-6xl gap-5 p-4 sm:p-6">
      <PageHeader icon={<Sparkles />} title={L("تجهيز المطعم", "Restaurant setup")}
        subtitle={L("اختار نوع مطعمك وحجمه. سفرة بتجهز الكاشير والمنيو والملاحظات والمطبخ والموافقات بقيم مصرية جاهزة، وتقدر تغيّر أي حاجة بعدين.", "Pick your type and size; Sufra fills the POS, menu, notes, kitchen and approvals with Egyptian defaults you can change later.")}
        actions={<Link to="/setup/profile" className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-line px-3 text-[14px] hover:bg-surface-2"><Settings2 className="size-4" />{L("إعدادات التشغيل", "Operating settings")}</Link>}
        kicker={current.appliedAt ? L(`القالب الحالي: ${BUSINESS_TYPES.find((b) => b.id === current.businessType)?.name}`, `Current: ${BUSINESS_TYPES.find((b) => b.id === current.businessType)?.nameEn}`) : undefined} />

      <section aria-labelledby="ob-type" className="grid gap-3">
        <h2 id="ob-type" className="text-[17px] font-bold">{L("١. نوع المطعم", "1. Business type")}</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {BUSINESS_TYPES.map((b) => (
            <button key={b.id} type="button" aria-pressed={type === b.id} onClick={() => setType(b.id)}
              className={cn("grid gap-1 rounded-2xl border p-4 text-start transition-colors", type === b.id ? "border-brass bg-brass-soft" : "border-line bg-surface hover:bg-surface-2")}>
              <span className="flex items-center gap-2 text-[15px] font-bold">{type === b.id ? <CheckCircle2 className="size-5 text-brass-text" /> : <Store className="size-5 text-muted" />}{lang === "en" ? b.nameEn : b.name}</span>
              <span className="text-[13px] text-muted">{b.hint}</span>
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="ob-size" className="grid gap-3">
        <h2 id="ob-size" className="text-[17px] font-bold">{L("٢. الحجم", "2. Size")}</h2>
        <Segmented label={L("الحجم", "Size")} value={size} onChange={setSize} block options={SIZE_TIERS.map((s) => ({ value: s.id, label: s.name }))} />
        <p className="text-[13px] text-muted">{SIZE_TIERS.find((s) => s.id === size)?.hint}</p>
      </section>

      <section aria-labelledby="ob-plan" className="grid gap-3">
        <h2 id="ob-plan" className="text-[17px] font-bold">{L("٣. اللي هيتعمل", "3. What will be set up")}</h2>
        <KpiStrip cols={4} items={[
          { key: "cats", label: L("فئات جديدة", "New categories"), value: plan.summary.categories },
          { key: "st", label: L("محطات مطبخ جديدة", "New stations"), value: plan.summary.stations },
          { key: "grp", label: L("مجموعات إضافات", "Option groups"), value: plan.summary.groups },
          { key: "ch", label: L("قنوات بيع ظاهرة", "Visible channels"), value: plan.summary.channels },
        ]} />
        <div className="grid gap-3 lg:grid-cols-3">
          <Card>
            <CardHeader icon={<ListChecks />} title={L("الكاشير", "POS")} />
            <dl className="grid gap-1.5 px-5 pb-4 text-[13.5px]">
              <Row k={L("أنواع الطلبات", "Order types")} v={orderTypes} />
              <Row k={L("خدمة الصالة", "Table service")} v={{ full: L("كاملة", "Full"), counter: L("كاونتر", "Counter"), none: L("من غير صالة", "None") }[p.tableService]} />
              <Row k={L("الخدمة", "Service charge")} v={p.serviceCharge.rate ? `${p.serviceCharge.rate}%` : L("من غير", "None")} />
              <Row k={L("البقشيش", "Tips")} v={on(p.tips.on)} />
              <Row k={L("الكراسي / الكورسات", "Seats / courses")} v={`${on(p.seats)} / ${on(p.courses)}`} />
              <Row k={L("خصم من غير مدير لحد", "Discount without manager up to")} v={`${p.approvals.maxDiscountPct}%`} />
              <Row k={L("إقفال اليوم", "Day close")} v={p.dayClose.perDevice ? L("لكل جهاز", "Per device") : L("للفرع", "Per branch")} />
            </dl>
          </Card>
          <Card>
            <CardHeader icon={<Layers />} title={L("المنيو والإضافات", "Menu & options")} />
            <div className="grid gap-2 px-5 pb-4">
              <div className="flex flex-wrap gap-1.5">{preset.menu.categories.map((c) => <Badge key={c.key} size="sm" tone={plan.categories.some((x) => x.key === c.key) ? "brass" : "neutral"}>{lang === "en" ? c.nameEn : c.name}</Badge>)}</div>
              <div className="flex flex-wrap gap-1.5">{preset.notes.modifierTemplates.map((g) => <Badge key={g.key} size="sm" tone={plan.groups.some((x) => x.key === g.key) ? "info" : "neutral"}>{g.name}</Badge>)}</div>
              <p className="text-[12.5px] text-muted">{L("الملوّن جديد. الرمادي موجود عندك بنفس الاسم ومش هيتكرر.", "Coloured = new. Grey already exists by name and won't be duplicated.")}</p>
            </div>
          </Card>
          <Card>
            <CardHeader icon={<ChefHat />} title={L("المطبخ والملاحظات", "Kitchen & notes")} />
            <dl className="grid gap-1.5 px-5 pb-4 text-[13.5px]">
              <Row k={L("المحطات", "Stations")} v={preset.kitchen.stations.map((s) => s.name).join(" · ")} />
              <Row k={L("الشاشة", "Display")} v={{ kds: L("شاشة مطبخ", "KDS"), printers: L("طابعات", "Printers"), both: L("شاشة وطابعات", "KDS + printers") }[preset.kitchen.mode]} />
              <Row k={L("أصفر / أحمر بعد", "Amber / red after")} v={L(`${preset.kitchen.amberMin} / ${preset.kitchen.redMin} دقيقة`, `${preset.kitchen.amberMin} / ${preset.kitchen.redMin} min`)} />
              <Row k={L("ملاحظات عامة", "General notes")} v={preset.notes.general.slice(0, 5).join(" · ")} />
              <Row k={L("ملاحظات الطلب", "Order notes")} v={preset.notes.orderNotes.slice(0, 4).join(" · ")} />
            </dl>
          </Card>
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <HoldToConfirm tone="brass" duration={1100} disabled={!editable || busy || !settings} onConfirm={apply} hint={L("اضغط مطوّل للتطبيق", "Hold to apply")}>
          {L("طبّق القالب", "Apply template")}
        </HoldToConfirm>
        <p className="text-[13px] text-muted">{editable ? L("مش هيمسح أي صنف أو فئة أو إعداد موجود — بيضيف الناقص بس.", "Never deletes anything — only adds what's missing.") : L("محتاج صلاحية تعديل الإعدادات.", "Needs the settings.edit permission.")}</p>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-muted">{k}</dt>
      <dd className="text-end font-medium">{v || "—"}</dd>
    </div>
  );
}
