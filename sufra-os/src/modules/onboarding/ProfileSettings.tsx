/**
 * إعدادات التشغيل: كل اللي القالب حطّه يتعدل هنا (الكاشير، المنيو، الملاحظات، المطبخ).
 * القيم بتتحفظ في settings.profile وبعض الحقول القديمة بتتنسخ (البقشيش، حد الخصم، ألوان المطبخ) عشان الشاشات القديمة تفضل شغالة.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Plus, RotateCcw, Save, Settings2, X } from "lucide-react";
import { useSession } from "@/auth/session";
import { ROLE_LABEL } from "@/auth/roles";
import { useDb, useLive } from "@/data/hooks";
import type { ApprovalWho, RestaurantProfile } from "@/data/posMenuTypes";
import { useT } from "@/i18n/i18n";
import { PageHeader } from "@/shell/PageHeader";
import { Button, Card, CardHeader, Input, Segmented, Switch, Tabs, useToast } from "@/ui";
import { buildPreset } from "./presets";
import { profileOf } from "./profile";

type Tab = "pos" | "menu" | "notes" | "kitchen";

/** applies a deep patch at a path like "pos.tips.on" (pure, returns a new profile) */
export function setPath<T extends object>(obj: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split(".");
  const cur = (obj as Record<string, unknown>)[head];
  return { ...obj, [head]: rest.length ? setPath((cur ?? {}) as object, rest.join("."), value) : value } as T;
}

/** "10, 15 ,x, 20" → [10, 15, 20] */
export const parseNums = (s: string) => s.split(/[,،\s]+/).map(Number).filter((n) => Number.isFinite(n) && s.trim() !== "");

export default function ProfileSettings() {
  const { L, loc } = useT();
  const db = useDb();
  const { toast } = useToast();
  const { can } = useSession();
  const settings = useLive("settings").data[0] ?? null;
  const [p, setP] = useState<RestaurantProfile | null>(null);
  const [tab, setTab] = useState<Tab>("pos");
  const editable = can("settings.edit");
  useEffect(() => { if (settings && !p) setP(profileOf(settings)); }, [settings, p]);
  if (!p) return null;
  const dirty = JSON.stringify(profileOf(settings)) !== JSON.stringify(p);
  const set = (path: string, v: unknown) => setP((x) => (x ? setPath(x, path, v) : x));
  const save = async () => {
    if (!settings) return;
    await db.update("settings", settings.id, { profile: p, tipsEnabled: p.pos.tips.on, discountApprovalPct: p.pos.approvals.maxDiscountPct, kitchen: { ...settings.kitchen, amberMin: p.kitchen.amberMin, redMin: p.kitchen.redMin, sound: p.kitchen.sound } });
    await db.audit("profile.update", "settings", settings.id);
    toast({ tone: "success", title: L("اتحفظ", "Saved") });
  };
  const who = (path: string, v: ApprovalWho, label: string) => (
    <Segmented size="sm" label={label} value={v} onChange={(x) => set(path, x)} options={[{ value: "none", label: L("من غير", "None") }, { value: "reason", label: L("سبب", "Reason") }, { value: "manager", label: L("مدير", "Manager") }]} />
  );
  const ot = p.pos.orderTypes;

  return (
    <div className="mx-auto grid max-w-5xl gap-4 p-4 sm:p-6">
      <PageHeader icon={<Settings2 />} title={L("إعدادات التشغيل", "Operating settings")} subtitle={L("الكاشير والمنيو والملاحظات والمطبخ — كل قيمة لها افتراضي مصري.", "POS, menu, notes and kitchen — every value has an Egyptian default.")}
        actions={<>
          <Button variant="ghost" disabled={!editable} onClick={() => setP(buildPreset(p.businessType, p.size))}><RotateCcw className="size-4" />{L("رجّع افتراضي القالب", "Reset to template")}</Button>
          <Button variant="brass" disabled={!editable || !dirty} onClick={() => void save()}><Save className="size-4" />{L("حفظ", "Save")}</Button>
        </>} />
      <Tabs label={L("الأقسام", "Sections")} value={tab} onChange={setTab} items={[
        { value: "pos", label: L("الكاشير", "POS") }, { value: "menu", label: L("المنيو", "Menu") },
        { value: "notes", label: L("الملاحظات", "Notes") }, { value: "kitchen", label: L("المطبخ", "Kitchen") },
      ]} />
      <fieldset disabled={!editable} className="grid gap-4">
        {tab === "pos" ? (<>
          <Card><CardHeader title={L("أنواع الطلبات والصالة", "Order types & floor")} />
            <Grid>
              <Switch label={L("صالة", "Dine-in")} checked={ot.dineIn} onChange={(v) => set("pos.orderTypes.dineIn", v)} />
              <Switch label={L("تيك أواي", "Takeaway")} checked={ot.takeaway} onChange={(v) => set("pos.orderTypes.takeaway", v)} />
              <Switch label={L("توصيل", "Delivery")} checked={ot.delivery} onChange={(v) => set("pos.orderTypes.delivery", v)} />
              <Switch label={L("تطبيقات التوصيل", "Delivery apps")} checked={ot.aggregator} onChange={(v) => set("pos.orderTypes.aggregator", v)} />
              <Switch label={L("استلام لاحقاً", "Pickup later")} checked={ot.pickupLater} onChange={(v) => set("pos.orderTypes.pickupLater", v)} />
              <Switch label={L("درايف ثرو", "Drive-thru")} checked={ot.driveThru} onChange={(v) => set("pos.orderTypes.driveThru", v)} />
              <Switch label={L("اسأل عن عدد الأفراد", "Ask guest count")} checked={p.pos.askGuests} onChange={(v) => set("pos.askGuests", v)} />
              <Switch label={L("رقم الكرسي على الصنف", "Seat numbers")} checked={p.pos.seats} onChange={(v) => set("pos.seats", v)} />
              <Switch label={L("الكورسات", "Courses")} checked={p.pos.courses} onChange={(v) => set("pos.courses", v)} />
              <Switch label={L("إمسك ورجّع الطلب", "Hold & recall")} checked={p.pos.holdRecall} onChange={(v) => set("pos.holdRecall", v)} />
              <Switch label={L("يشتغل من غير نت", "Offline queue")} checked={p.pos.offlineQueue} onChange={(v) => set("pos.offlineQueue", v)} />
              <Switch label={L("طباعة الفاتورة بعد الدفع", "Auto-print receipt")} checked={p.pos.autoPrintReceipt} onChange={(v) => set("pos.autoPrintReceipt", v)} />
              <Switch label={L("صنف بسعر مفتوح", "Open-price items")} checked={p.pos.openPriceItems} onChange={(v) => set("pos.openPriceItems", v)} />
              <Switch label={L("قارئ باركود", "Barcode scanner")} checked={p.pos.barcode} onChange={(v) => set("pos.barcode", v)} />
              <Switch label={L("الولاء والنقاط على الكاشير", "Loyalty at POS")} checked={p.pos.loyaltyAtPos} onChange={(v) => set("pos.loyaltyAtPos", v)} />
            </Grid>
            <div className="grid gap-3 px-5 pb-4">
              <Segmented label={L("خدمة الصالة", "Table service")} value={p.pos.tableService} onChange={(v) => set("pos.tableService", v)} options={[{ value: "full", label: L("كاملة", "Full") }, { value: "counter", label: L("كاونتر", "Counter") }, { value: "none", label: L("من غير صالة", "None") }]} />
              <Segmented label={L("أول شاشة", "Start screen")} value={p.pos.startScreen} onChange={(v) => set("pos.startScreen", v)} options={[{ value: "menu", label: L("المنيو", "Menu") }, { value: "tables", label: L("الترابيزات", "Tables") }, { value: "channels", label: L("القنوات", "Channels") }]} />
              {p.pos.courses ? <ListEdit label={L("أسماء الكورسات", "Course names")} value={p.pos.courseNames} onChange={(v) => set("pos.courseNames", v)} /> : null}
            </div>
          </Card>
          <Card><CardHeader title={L("الخدمة والبقشيش والتقريب", "Service, tips & rounding")} />
            <Grid>
              <Input type="number" min={0} max={30} label={L("نسبة الخدمة ٪", "Service %")} value={p.pos.serviceCharge.rate} onChange={(e) => set("pos.serviceCharge.rate", Number(e.target.value))} />
              <Input type="number" min={0} label={L("الخدمة من عدد أفراد", "Service from guests")} value={p.pos.serviceCharge.minGuests} onChange={(e) => set("pos.serviceCharge.minGuests", Number(e.target.value))} />
              <Switch label={L("الكاشير يقدر يشيل الخدمة", "Cashier can remove service")} checked={p.pos.serviceCharge.removable} onChange={(v) => set("pos.serviceCharge.removable", v)} />
              <Switch label={L("البقشيش", "Tips")} checked={p.pos.tips.on} onChange={(v) => set("pos.tips.on", v)} />
              <NumsEdit label={L("أزرار البقشيش ٪", "Tip presets %")} value={p.pos.tips.presetsPct} onChange={(v) => set("pos.tips.presetsPct", v)} />
              <NumsEdit label={L("أزرار الخصم ٪", "Discount presets %")} value={p.pos.discountPresetsPct} onChange={(v) => set("pos.discountPresetsPct", v)} />
              <NumsEdit label={L("أزرار الكاش (جنيه)", "Quick cash (EGP)")} value={p.pos.quickCash} onChange={(v) => set("pos.quickCash", v)} />
            </Grid>
            <div className="grid gap-3 px-5 pb-4">
              <Segmented label={L("توزيع البقشيش", "Tip pooling")} value={p.pos.tips.pooling} onChange={(v) => set("pos.tips.pooling", v)} options={[{ value: "none", label: L("لصاحبه", "Own") }, { value: "equal", label: L("بالتساوي", "Equal") }, { value: "hours", label: L("بالساعات", "Hours") }, { value: "points", label: L("بالنقط", "Points") }]} />
              <Segmented label={L("تقريب الإجمالي", "Rounding")} value={String(p.pos.rounding) as "0" | "0.5" | "1" | "5"} onChange={(v) => set("pos.rounding", Number(v))} options={[{ value: "0", label: L("من غير", "None") }, { value: "0.5", label: "0.5" }, { value: "1", label: "1" }, { value: "5", label: "5" }]} />
              <Segmented label={L("تقريب الكاش في الدرج (جنيه)", "Cash rounding at the till (EGP)")} value={String(p.pos.roundingByMethod.cash ?? p.pos.rounding) as "0" | "0.5" | "1" | "5"} onChange={(v) => set("pos.roundingByMethod.cash", Number(v))} options={[{ value: "0", label: L("من غير", "None") }, { value: "0.5", label: "0.5" }, { value: "1", label: "1" }, { value: "5", label: "5" }]} />
              <Segmented label={L("اتجاه التقريب", "Rounding direction")} value={p.pos.roundingMode} onChange={(v) => set("pos.roundingMode", v)} options={[{ value: "nearest", label: L("الأقرب", "Nearest") }, { value: "down", label: L("لتحت", "Down") }, { value: "up", label: L("لفوق", "Up") }]} />
              {p.pos.tips.pooling !== "none" ? (
                <div className="grid gap-3 sm:grid-cols-3">
                  <Input type="number" min={0} max={100} label={L("نصيب المحل من البقشيش ٪", "House cut %")} value={p.pos.tips.houseCutPct} onChange={(e) => set("pos.tips.houseCutPct", Number(e.target.value))} />
                  {(["manager", "waiter", "cashier", "chef", "kitchen"] as const).map((r) => (
                    <Input key={r} type="number" min={0} step="0.5" label={L(`نقاط ${loc(ROLE_LABEL[r])}`, `${loc(ROLE_LABEL[r])} points`)} value={p.pos.tips.roleShares[r] ?? 1} onChange={(e) => set(`pos.tips.roleShares.${r}`, Number(e.target.value))} />
                  ))}
                  <ListEdit label={L("الأدوار اللي ليها نصيب (فاضي = الكل)", "Roles in the pool (empty = all)")} value={p.pos.tips.roles} onChange={(v) => set("pos.tips.roles", v)} />
                </div>
              ) : null}
            </div>
          </Card>
          <Card><CardHeader title={L("الأسباب", "Reasons")} />
            <div className="grid gap-3 px-5 pb-4 sm:grid-cols-2">
              <ListEdit label={L("أسباب الخصم", "Discount reasons")} value={p.pos.discountReasons} onChange={(v) => set("pos.discountReasons", v)} />
              <ListEdit label={L("أسباب الإلغاء", "Void reasons")} value={p.pos.voidReasons} onChange={(v) => set("pos.voidReasons", v)} />
              <ListEdit label={L("أسباب المرتجع", "Refund reasons")} value={p.pos.refundReasons} onChange={(v) => set("pos.refundReasons", v)} />
              <ListEdit label={L("أسباب الضيافة", "Comp reasons")} value={p.pos.compReasons} onChange={(v) => set("pos.compReasons", v)} />
            </div>
          </Card>
          <Card><CardHeader title={L("الموافقات", "Approvals")} />
            <div className="grid gap-3 px-5 pb-4">
              <Input type="number" min={0} max={100} label={L("خصم من غير مدير لحد ٪", "Discount without manager up to %")} value={p.pos.approvals.maxDiscountPct} onChange={(e) => set("pos.approvals.maxDiscountPct", Number(e.target.value))} />
              <Labeled label={L("إلغاء صنف بعد المطبخ", "Void after send")}>{who("pos.approvals.voidAfterSend", p.pos.approvals.voidAfterSend, L("إلغاء صنف بعد المطبخ", "Void after send"))}</Labeled>
              <Labeled label={L("المرتجع", "Refund")}>{who("pos.approvals.refund", p.pos.approvals.refund, L("المرتجع", "Refund"))}</Labeled>
              <Labeled label={L("إعادة طباعة الفاتورة", "Reprint")}>{who("pos.approvals.reprint", p.pos.approvals.reprint, L("إعادة الطباعة", "Reprint"))}</Labeled>
              <Labeled label={L("فتح الدرج من غير بيع", "No-sale drawer")}>{who("pos.approvals.noSale", p.pos.approvals.noSale, L("فتح الدرج", "No sale"))}</Labeled>
              <Labeled label={L("تغيير السعر", "Price override")}>{who("pos.approvals.priceOverride", p.pos.approvals.priceOverride, L("تغيير السعر", "Price override"))}</Labeled>
              <Input type="number" min={10} max={300} label={L("مهلة رد المدير (ثانية)", "Manager answer timeout (s)")} value={p.pos.approvals.ringSec} onChange={(e) => set("pos.approvals.ringSec", Number(e.target.value))} />
            </div>
          </Card>
          <Card><CardHeader title={L("الآجل ووجبات الموظفين والعملات", "Credit, staff meals & currencies")} />
            <Grid>
              <Switch label={L("الآجل للزبائن", "Customer credit")} checked={p.pos.customerCredit.on} onChange={(v) => set("pos.customerCredit.on", v)} />
              <Input type="number" min={0} label={L("حد الآجل الافتراضي (جنيه)", "Default credit limit (EGP)")} value={p.pos.customerCredit.defaultLimit} onChange={(e) => set("pos.customerCredit.defaultLimit", Number(e.target.value))} />
              <Switch label={L("وجبة الموظف", "Staff meals")} checked={p.pos.staffMeals.on} onChange={(v) => set("pos.staffMeals.on", v)} />
              <Input type="number" min={0} max={100} label={L("خصم الموظف ٪", "Staff discount %")} value={p.pos.staffMeals.discountPct} onChange={(e) => set("pos.staffMeals.discountPct", Number(e.target.value))} />
              <Input type="number" min={0} label={L("حد شهري للموظف (جنيه)", "Monthly staff limit (EGP)")} value={p.pos.staffMeals.monthlyLimit} onChange={(e) => set("pos.staffMeals.monthlyLimit", Number(e.target.value))} />
              <Input type="number" min={0} label={L("قيمة الوجبة المجانية (جنيه)", "Free meal value (EGP)")} value={p.pos.staffMeals.freeMealValue} onChange={(e) => set("pos.staffMeals.freeMealValue", Number(e.target.value))} />
              <Input type="number" min={0} label={L("حد الوردية لمشتريات الموظف (جنيه، 0 = من غير)", "Per-shift staff limit (EGP, 0 = none)")} value={p.pos.staffMeals.perShiftLimit} onChange={(e) => set("pos.staffMeals.perShiftLimit", Number(e.target.value))} />
              <Input type="number" min={0} label={L("الحد اليومي لمشتريات الموظف (جنيه)", "Per-day staff limit (EGP)")} value={p.pos.staffMeals.perDayLimit} onChange={(e) => set("pos.staffMeals.perDayLimit", Number(e.target.value))} />
              <Segmented label={L("فوق الحد", "Over the limit")} value={p.pos.staffMeals.overLimit} onChange={(v) => set("pos.staffMeals.overLimit", v)} options={[{ value: "block", label: L("ممنوع", "Block") }, { value: "manager", label: L("بموافقة مدير", "Manager approves") }]} />
              <Switch label={L("الدفع بعملة تانية", "Foreign currency")} checked={p.pos.multiCurrency.on} onChange={(v) => set("pos.multiCurrency.on", v)} />
            </Grid>
            {p.pos.multiCurrency.on ? (
              <div className="grid gap-2 px-5 pb-4">
                {p.pos.multiCurrency.currencies.map((c, i) => (
                  <Input key={c.code} type="number" min={0} step="0.01" label={L(`${c.name}: كام جنيه للوحدة`, `${c.code}: EGP per unit`)} value={c.rate} onChange={(e) => set("pos.multiCurrency.currencies", p.pos.multiCurrency.currencies.map((x, j) => (j === i ? { ...x, rate: Number(e.target.value) } : x)))} />
                ))}
              </div>
            ) : null}
          </Card>
          <Card><CardHeader title={L("طرق الدفع", "Payment methods")} />
            <Grid>{p.pos.paymentMethods.map((m, i) => <Switch key={m.id} label={m.name} checked={m.on} onChange={(v) => set("pos.paymentMethods", p.pos.paymentMethods.map((x, j) => (j === i ? { ...x, on: v } : x)))} />)}</Grid>
          </Card>
          <Card><CardHeader title={L("إقفال اليوم", "Day close")} />
            <Grid>
              <Switch label={L("إقفال لكل جهاز", "Close per device")} checked={p.pos.dayClose.perDevice} onChange={(v) => set("pos.dayClose.perDevice", v)} />
              <Switch label={L("ممنوع يوم جديد قبل قفل القديم", "Block new day until closed")} checked={p.pos.dayClose.blockOpen} onChange={(v) => set("pos.dayClose.blockOpen", v)} />
              <Input type="number" min={0} max={23} label={L("إقفال تلقائي الساعة (فاضي = لأ)", "Auto-close hour (empty = off)")} value={p.pos.dayClose.autoHour ?? ""} onChange={(e) => set("pos.dayClose.autoHour", e.target.value === "" ? null : Number(e.target.value))} />
            </Grid>
            <div className="grid gap-1 px-5 pb-4">
              {p.pos.dayClose.steps.map((s, i) => <Switch key={s.id} label={s.label} description={L("خطوة إجبارية", "Required step")} checked={s.required} onChange={(v) => set("pos.dayClose.steps", p.pos.dayClose.steps.map((x, j) => (j === i ? { ...x, required: v } : x)))} />)}
            </div>
          </Card>
        </>) : null}

        {tab === "menu" ? (<>
          <Card><CardHeader title={L("عرض المنيو", "Menu display")} />
            <Grid>
              <Switch label={L("صور الأصناف على الكاشير", "Photos on POS")} checked={p.menu.photosOnPos} onChange={(v) => set("menu.photosOnPos", v)} />
              <Switch label={L("السعرات", "Calories")} checked={p.menu.showCalories} onChange={(v) => set("menu.showCalories", v)} />
              <Switch label={L("مسببات الحساسية", "Allergens")} checked={p.menu.showAllergens} onChange={(v) => set("menu.showAllergens", v)} />
              <Switch label={L("الكومبو", "Combos")} checked={p.menu.combos} onChange={(v) => set("menu.combos", v)} />
              <Switch label={L("كود SKU تلقائي", "Auto SKU")} checked={p.menu.autoSku} onChange={(v) => set("menu.autoSku", v)} />
              <Input label={L("بادئة الكود", "SKU prefix")} value={p.menu.skuPrefix} onChange={(e) => set("menu.skuPrefix", e.target.value)} />
              <Input type="number" min={0} max={60} label={L("زيادة سعر التطبيقات ٪", "Delivery-app markup %")} value={p.menu.aggregatorMarkupPct} onChange={(e) => set("menu.aggregatorMarkupPct", Number(e.target.value))} />
              <Input type="number" min={0} max={100} label={L("تحذير نسبة التكلفة فوق ٪", "Warn food cost above %")} value={p.menu.costWarnPct} onChange={(e) => set("menu.costWarnPct", Number(e.target.value))} />
            </Grid>
            <div className="grid gap-3 px-5 pb-4">
              <Segmented label={L("الصنف الخلصان", "Out of stock")} value={p.menu.outOfStock} onChange={(v) => set("menu.outOfStock", v)} options={[{ value: "grey", label: L("يفضل باهت", "Greyed") }, { value: "hide", label: L("يتخفي", "Hidden") }]} />
              <ListEdit label={L("المقاسات", "Sizes")} value={p.menu.sizes} onChange={(v) => set("menu.sizes", v)} />
              <ListEdit label={L("مسببات الحساسية", "Allergen list")} value={p.menu.allergens} onChange={(v) => set("menu.allergens", v)} />
              <div className="grid gap-2 sm:grid-cols-3">
                {p.menu.priceLevels.map((n, i) => <Input key={i} label={L(`اسم مستوى السعر ${i + 1}`, `Price level ${i + 1}`)} value={n} onChange={(e) => set("menu.priceLevels", p.menu.priceLevels.map((x, j) => (j === i ? e.target.value : x)))} />)}
              </div>
            </div>
          </Card>
          <Card><CardHeader title={L("فترات اليوم", "Day parts")} />
            <div className="grid gap-2 px-5 pb-4">
              {p.menu.dayParts.map((d, i) => (
                <div key={d.id} className="grid grid-cols-3 gap-2">
                  <Input label={L("الاسم", "Name")} value={d.name} onChange={(e) => set("menu.dayParts", p.menu.dayParts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                  <Input type="time" label={L("من", "From")} value={d.from} onChange={(e) => set("menu.dayParts", p.menu.dayParts.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} />
                  <Input type="time" label={L("لحد", "To")} value={d.to} onChange={(e) => set("menu.dayParts", p.menu.dayParts.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} />
                </div>
              ))}
            </div>
          </Card>
        </>) : null}

        {tab === "notes" ? (<>
          <Card><CardHeader title={L("الملاحظات السريعة", "Quick notes")} />
            <div className="grid gap-3 px-5 pb-4">
              <ListEdit label={L("ملاحظات لكل الأصناف", "Notes for every item")} value={p.notes.general} onChange={(v) => set("notes.general", v)} />
              <ListEdit label={L("ملاحظات الطلب كله", "Whole-order notes")} value={p.notes.orderNotes} onChange={(v) => set("notes.orderNotes", v)} />
              <ListEdit label={L("كلمات الحساسية (تطلع بالأحمر)", "Allergy keywords (shown red)")} value={p.notes.allergyKeywords} onChange={(v) => set("notes.allergyKeywords", v)} />
              {p.menu.categories.map((c, i) => (
                <ListEdit key={c.key} label={L(`ملاحظات ${c.name}`, `${c.nameEn} notes`)} value={c.notes} onChange={(v) => set("menu.categories", p.menu.categories.map((x, j) => (j === i ? { ...x, notes: v } : x)))} />
              ))}
            </div>
          </Card>
          <Card><CardHeader title={L("الطباعة والتعلّم", "Printing & learning")} />
            <Grid>
              <Switch label={L("يتعلم من الملاحظات المتكررة", "Learn from frequent notes")} checked={p.notes.learnFromHistory} onChange={(v) => set("notes.learnFromHistory", v)} />
              <Input type="number" min={3} max={24} label={L("أقصى عدد أزرار", "Max chips")} value={p.notes.maxChips} onChange={(e) => set("notes.maxChips", Number(e.target.value))} />
              <Switch label={L("ملاحظة الصنف على طلبية المطبخ", "Item notes on kitchen ticket")} checked={p.notes.printItemNotes} onChange={(v) => set("notes.printItemNotes", v)} />
              <Switch label={L("ملاحظة الطلب على طلبية المطبخ", "Order note on kitchen ticket")} checked={p.notes.printOrderNotes} onChange={(v) => set("notes.printOrderNotes", v)} />
              <Switch label={L("الملاحظات على فاتورة الزبون", "Notes on guest receipt")} checked={p.notes.notesOnReceipt} onChange={(v) => set("notes.notesOnReceipt", v)} />
              <Input label={L("علامة ملاحظة للمطبخ بس", "Kitchen-only prefix")} value={p.notes.kitchenOnlyPrefix} onChange={(e) => set("notes.kitchenOnlyPrefix", e.target.value)} />
              <Switch label={L("الصنف المفتوح لازم له ملاحظة", "Open item needs a note")} checked={p.notes.requireNoteForOpenItem} onChange={(v) => set("notes.requireNoteForOpenItem", v)} />
            </Grid>
          </Card>
        </>) : null}

        {tab === "kitchen" ? (
          <Card><CardHeader title={L("المطبخ", "Kitchen")} />
            <Grid>
              <Input type="number" min={1} label={L("أصفر بعد (دقيقة)", "Amber after (min)")} value={p.kitchen.amberMin} onChange={(e) => set("kitchen.amberMin", Number(e.target.value))} />
              <Input type="number" min={1} label={L("أحمر بعد (دقيقة)", "Red after (min)")} value={p.kitchen.redMin} onChange={(e) => set("kitchen.redMin", Number(e.target.value))} />
              <Input type="number" min={0} label={L("استرجاع طلب خلص لحد (دقيقة)", "Recall window (min)")} value={p.kitchen.recallMin} onChange={(e) => set("kitchen.recallMin", Number(e.target.value))} />
              <Input type="number" min={0} label={L("مراجعة الطلب المتأخر بعد (دقيقة)", "Late review after (min)")} value={p.kitchen.reviewMin} onChange={(e) => set("kitchen.reviewMin", Number(e.target.value))} />
              <Switch label={L("صوت للطلب الجديد", "New-order sound")} checked={p.kitchen.sound} onChange={(v) => set("kitchen.sound", v)} />
              <Switch label={L("شاشة التجميع (إكسبو)", "Expo screen")} checked={p.kitchen.expo} onChange={(v) => set("kitchen.expo", v)} />
              <Switch label={L("جاهز تلقائي لما كل المحطات تخلص", "Auto-ready when all stations done")} checked={p.kitchen.autoReady} onChange={(v) => set("kitchen.autoReady", v)} />
              <Switch label={L("شاشة الاستلام للزبائن", "Customer pickup board")} checked={p.kitchen.pickupBoard} onChange={(v) => set("kitchen.pickupBoard", v)} />
            </Grid>
            <div className="grid gap-3 px-5 pb-4">
              <Segmented label={L("العرض", "Display")} value={p.kitchen.mode} onChange={(v) => set("kitchen.mode", v)} options={[{ value: "kds", label: L("شاشة", "KDS") }, { value: "printers", label: L("طابعات", "Printers") }, { value: "both", label: L("الاتنين", "Both") }]} />
              <Segmented label={L("التخليص", "Bump")} value={p.kitchen.bump} onChange={(v) => set("kitchen.bump", v)} options={[{ value: "ticket", label: L("الطلب كله", "Whole ticket") }, { value: "item", label: L("صنف صنف", "Per item") }]} />
              <Segmented label={L("الكورسات", "Fire courses")} value={p.kitchen.fireCourses} onChange={(v) => set("kitchen.fireCourses", v)} options={[{ value: "auto", label: L("تلقائي", "Auto") }, { value: "manual", label: L("الجرسون يبعت", "Waiter fires") }]} />
              <Segmented label={L("الترتيب", "Sort")} value={p.kitchen.sort} onChange={(v) => set("kitchen.sort", v)} options={[{ value: "entry", label: L("بالدخول", "By entry") }, { value: "category", label: L("بالفئة", "By category") }]} />
            </div>
          </Card>
        ) : null}
      </fieldset>
    </div>
  );
}

function Grid({ children }: { children: ReactNode }) {
  return <div className="grid gap-3 px-5 pb-4 sm:grid-cols-2">{children}</div>;
}
function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return <div className="grid gap-1.5"><span className="text-[13px] font-medium text-ink-2">{label}</span>{children}</div>;
}

/** add/remove string chips */
function ListEdit({ label, value, onChange }: { label: string; value: string[]; onChange: (v: string[]) => void }) {
  const { L } = useT();
  const [draft, setDraft] = useState("");
  const add = () => { const v = draft.trim(); if (v && !value.includes(v)) onChange([...value, v]); setDraft(""); };
  return (
    <div className="grid gap-1.5">
      <span className="text-[13px] font-medium text-ink-2">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {value.map((v) => (
          <span key={v} className="inline-flex min-h-9 items-center gap-1 rounded-full border border-line bg-surface-2 ps-3 pe-1 text-[13px]">
            {v}
            <button type="button" aria-label={L(`شيل ${v}`, `Remove ${v}`)} onClick={() => onChange(value.filter((x) => x !== v))} className="grid size-7 place-items-center rounded-full text-muted hover:bg-surface-3"><X className="size-3.5" /></button>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <Input aria-label={L(`إضافة لـ ${label}`, `Add to ${label}`)} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} placeholder={L("اكتب واضغط Enter", "Type and press Enter")} wrapClassName="flex-1" />
        <Button variant="ghost" onClick={add} aria-label={L("إضافة", "Add")}><Plus className="size-4" /></Button>
      </div>
    </div>
  );
}

function NumsEdit({ label, value, onChange }: { label: string; value: number[]; onChange: (v: number[]) => void }) {
  const [text, setText] = useState(value.join(", "));
  return <Input label={label} value={text} inputMode="decimal" onChange={(e) => setText(e.target.value)} onBlur={() => onChange(parseNums(text))} />;
}
