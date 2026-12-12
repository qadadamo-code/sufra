/** Edit one ticket line: qty, notes, seat, course, item discount, void (manager PIN once the kitchen has it). */
import { modText } from "@/lib/modCount";
import { useEffect, useState } from "react";
import { Ban, BadgePercent, SlidersHorizontal } from "lucide-react";
import type { Discount, OrderItem } from "@/data/types";
import { useT } from "@/i18n/i18n";
import { cn } from "@/lib/cn";
import { formatMoney, major } from "@/lib/money";
import { lineUnitPrice } from "@/data/pricing";
import { Badge, Button, Dialog, Segmented } from "@/ui";
import { Stepper } from "./bits";
import { lineDiscountUnits } from "../math";
import type { RestaurantProfile } from "@/data/posMenuTypes";
import { useProfile } from "@/modules/onboarding/useProfile";
import { reasonsOf, type ReasonKind } from "@/modules/onboarding/profile";
import { STATUS_LABEL } from "./TicketPanel";

export const VOID_REASONS = [
  { ar: "العميل غيّر رأيه", en: "Guest changed mind" },
  { ar: "غلط في الطلب", en: "Order mistake" },
  { ar: "الأكل اتأخر", en: "Took too long" },
  { ar: "مش مظبوط", en: "Quality issue" },
  { ar: "خلصان", en: "Out of stock" },
];
export const DISCOUNT_REASONS = [
  { ar: "عميل دائم", en: "Regular guest" },
  { ar: "تعويض", en: "Service recovery" },
  { ar: "موظف", en: "Staff meal" },
  { ar: "عرض", en: "Promotion" },
  { ar: "مدير", en: "Manager's call" },
];

/** the profile's reasons; the built-in English is kept for a reason the restaurant did not rename */
export function profileReasons(profile: RestaurantProfile, kind: ReasonKind, builtIn: { ar: string; en: string }[]) {
  const list = reasonsOf(profile, kind);
  return list.length ? list.map((r) => builtIn.find((b) => b.ar === r.ar) ?? r) : builtIn;
}

export function LineSheet({ item, guests, startTab = "edit", last = false, onOptions, onClose, onSave, onVoid, onDiscount }: {
  item: OrderItem | null;
  startTab?: "edit" | "discount" | "void";
  /** the check's only line: voiding it cancels the whole check */
  last?: boolean;
  /** reopen the item's options (size, combo, extras, notes) to change them; only before the kitchen has the line */
  onOptions?: (it: OrderItem) => void;
  guests: number;
  onClose: () => void;
  onSave: (it: OrderItem, patch: { qty?: number; notes?: string; seat?: number | null; course?: number }) => void;
  onVoid: (it: OrderItem, reason: string, waste: boolean) => void;
  onDiscount: (it: OrderItem, d: Discount | null, reason: string) => void;
}) {
  const { L, loc, lang } = useT();
  // أسباب الإلغاء والخصم من ملف المطعم (الإعدادات > ملف المطعم)
  const profile = useProfile();
  const voidReasons = profileReasons(profile, "void", VOID_REASONS);
  const discountReasons = profileReasons(profile, "discount", DISCOUNT_REASONS);
  const [qty, setQty] = useState(1);
  const [notes, setNotes] = useState("");
  const [seat, setSeat] = useState<number | null>(null);
  const [course, setCourse] = useState(1);
  const [tab, setTab] = useState<"edit" | "discount" | "void">("edit");
  const [reason, setReason] = useState("");
  const [waste, setWaste] = useState<boolean | null>(null);
  const [dKind, setDKind] = useState<"percent" | "amount">("percent");
  const [dVal, setDVal] = useState("10");
  useEffect(() => {
    if (!item) return;
    setWaste(null);
    setQty(item.qty);
    setNotes(item.notes);
    setSeat(item.seat);
    setCourse(item.course);
    setTab(startTab);
    setReason("");
  }, [item?.id, startTab]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!item) return <Dialog open={false} onClose={onClose} />;
  const isNew = item.status === "new";
  const gross = lineUnitPrice(item) * item.qty;
  const disc: Discount = dKind === "percent" ? { kind: "percent", rate: Math.round(Number(dVal || 0) * 100) } : { kind: "amount", value: major(Number(dVal || 0)) };
  const dUnits = lineDiscountUnits(item, disc);

  return (
    <Dialog
      open={!!item}
      onClose={onClose}
      size="md"
      title={
        <span className="flex items-center gap-2">
          {loc(item.name)}
          {!isNew ? <Badge tone="info" size="sm">{STATUS_LABEL[item.status][lang]}</Badge> : null}
        </span>
      }
      description={modText(item.modifiers, item.qty, (m) => loc(m.name)).join(" · ") || undefined}
      footer={
        tab === "edit" ? (
          <Button size="lg" onClick={() => onSave(item, isNew ? { qty, notes, seat, course } : { notes, seat })} data-autofocus>
            {L("حفظ", "Save")}
          </Button>
        ) : tab === "discount" ? (
          <>
            {item.discount ? (
              <Button variant="ghost" onClick={() => onDiscount(item, null, "")}>
                {L("شيل الخصم", "Remove discount")}
              </Button>
            ) : null}
            <Button size="lg" variant="brass" disabled={!dUnits || !reason} onClick={() => onDiscount(item, disc, reason)}>
              {L("طبّق خصم", "Apply")} −{formatMoney(dUnits, { lang })}
            </Button>
          </>
        ) : (
          <Button size="lg" variant="danger" disabled={!reason || (!isNew && waste === null)} onClick={() => onVoid(item, reason, !!waste)} icon={<Ban className="size-5" />}>
            {isNew ? L("شيل الصنف", "Remove item") : L("إلغاء (PIN مدير)", "Void (manager PIN)")}
          </Button>
        )
      }
    >
      <Segmented
        block
        label={L("نوع التعديل", "Edit")}
        value={tab}
        onChange={setTab}
        options={[
          { value: "edit", label: L("تعديل", "Edit") },
          { value: "discount", label: L("خصم", "Discount"), icon: <BadgePercent /> },
          { value: "void", label: L("إلغاء", "Void"), icon: <Ban /> },
        ]}
      />
      <div className="mt-4 grid gap-4">
        {tab === "edit" ? (
          <>
            {onOptions && (isNew || item.status !== "void") ? (
              <Button variant="soft" icon={<SlidersHorizontal />} onClick={() => onOptions(item)}>
                {isNew ? L("تعديل الاختيارات (الحجم، الإضافات، الملاحظات)", "Change options") : L("تعديل الصنف (بيتطبع تعديل في المطبخ)", "Edit the item (prints an edit in the kitchen)")}
              </Button>
            ) : null}
            {isNew ? (
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold">{L("الكمية", "Quantity")}</span>
                <Stepper value={qty} onChange={setQty} min={1} label={L("الكمية", "Quantity")} />
              </div>
            ) : (
              <p className="rounded-xl bg-info-soft px-3 py-2 text-[13.5px] text-info">{L("الصنف ده في المطبخ: الكمية اتقفلت. للإلغاء استخدم «إلغاء».", "This line is in the kitchen: qty is locked. Use Void to cancel it.")}</p>
            )}
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={140} aria-label={L("ملاحظات", "Notes")} placeholder={L("ملاحظات للمطبخ", "Kitchen notes")} className="w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-[15px] outline-none focus:border-primary focus:shadow-[var(--sf-glow)]" />
          </>
        ) : tab === "discount" ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Segmented size="sm" label={L("نوع الخصم", "Discount type")} value={dKind} onChange={setDKind} options={[{ value: "percent", label: "%" }, { value: "amount", label: L("مبلغ", "Amount") }]} />
              {(dKind === "percent" ? ["10", "15", "25", "50", "100"] : ["10", "20", "50"]).map((v) => (
                <button key={v} type="button" onClick={() => setDVal(v)} className={cn("num h-9 rounded-full border px-3 text-[13.5px] font-semibold", dVal === v ? "border-brass bg-brass-soft text-brass-text" : "border-line hover:bg-surface-2")}>
                  {v}
                  {dKind === "percent" ? "%" : ""}
                </button>
              ))}
              <input value={dVal} onChange={(e) => setDVal(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" aria-label={L("القيمة", "Value")} className="num h-10 w-24 rounded-xl border border-line bg-surface px-3 text-center outline-none focus:border-primary" />
            </div>
            <ReasonPicker reasons={discountReasons} value={reason} onChange={setReason} />
            <p className="text-[13px] text-muted">
              {L("قيمة الصنف", "Line value")}: <span className="num">{formatMoney(gross, { lang })}</span>
            </p>
          </>
        ) : (
          <>
            <ReasonPicker reasons={voidReasons} value={reason} onChange={setReason} />
            {!isNew ? <WasteChoice value={waste} onChange={setWaste} /> : null}
            {last ? <p className="rounded-xl bg-warn-soft px-3 py-2 text-[13.5px] font-semibold text-warn">{L("ده آخر صنف في الفاتورة: إلغاؤه هيلغي الفاتورة كلها.", "This is the check's last line: voiding it cancels the whole check.")}</p> : null}
            {!isNew ? <p className="text-[13px] text-muted">{L("هيتطبع تيكت إلغاء للمطبخ وهيتسجل في السجل.", "A void ticket goes to the kitchen and the audit log.")}</p> : null}
          </>
        )}
      </div>
    </Dialog>
  );
}

/** الصنف دخل المطبخ: the cashier must say whether food was wasted. Yes = its cost goes to waste; no = the stock comes back. */
export function WasteChoice({ value, onChange }: { value: boolean | null; onChange: (v: boolean) => void }) {
  const { L } = useT();
  return (
    <div className="grid gap-1.5">
      <p className="text-[13.5px] font-semibold">{L("فيه هدر؟", "Was food wasted?")}</p>
      <div className="grid grid-cols-2 gap-2">
        {([[true, L("أيوه، اتعمل واتهدر", "Yes, made and wasted")], [false, L("لأ، المكونات ترجع المخزن", "No, stock goes back")]] as const).map(([v, label]) => (
          <button key={String(v)} type="button" onClick={() => onChange(v)} className={cn("min-h-11 rounded-xl border px-3 text-[13.5px] font-semibold", value === v ? (v ? "border-danger bg-danger-soft text-danger" : "border-ok bg-ok/10 text-ok") : "border-line")}>{label}</button>
        ))}
      </div>
    </div>
  );
}

export function ReasonPicker({ reasons, value, onChange, free = true }: { reasons: { ar: string; en: string }[]; value: string; onChange: (v: string) => void; /** typing a reason (false: only the listed reasons) */ free?: boolean }) {
  const { L, lang } = useT();
  return (
    <div>
      <p className="mb-2 text-[13px] font-semibold text-ink-2">{L("السبب", "Reason")}</p>
      <div className="flex flex-wrap gap-1.5">
        {reasons.map((r) => (
          <button key={r.en} type="button" onClick={() => onChange(r[lang])} aria-pressed={value === r[lang]} className={cn("h-10 rounded-full border px-3.5 text-[14px] font-medium", value === r[lang] ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface hover:bg-surface-2")}>
            {r[lang]}
          </button>
        ))}
      </div>
      {free ? <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={L("أو اكتب السبب…", "Or type a reason…")} aria-label={L("السبب", "Reason")} className="mt-2 h-11 w-full rounded-xl border border-line bg-surface px-3.5 outline-none focus:border-primary focus:shadow-[var(--sf-glow)]" /> : null}
    </div>
  );
}
