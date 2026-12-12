/** الإعدادات: every owner decision of branches & hall, with the defaults from the spec (docs/spec/branches-hall.md). */
import { useState } from "react";
import { Settings2 } from "lucide-react";
import { Button, Input, Select, Switch, useToast } from "@/ui";
import type { BranchesSettings } from "@/data/branchTypes";
import { UNITS_PER_MAJOR, major } from "@/lib/money";
import { Panel, NumField } from "./bits";
import { putDoc } from "./docs";
import { DEFAULT_SETTINGS } from "./settings";
import { useBranches } from "./useBranches";

type Section = keyof BranchesSettings;
const SECTIONS: { id: Section; title: string }[] = [
  { id: "org", title: "تنظيم الفروع" },
  { id: "rules", title: "القواعد والقفل" },
  { id: "staff", title: "موظفين الفروع" },
  { id: "sourcing", title: "التوريد والتحويلات" },
  { id: "hq", title: "برج المراقبة" },
  { id: "hall", title: "الصالة" },
];
/** label, and how the number is typed: bp = percent, money = pounds */
const L: Record<string, [string, ("bp" | "money" | "num")?]> = {
  multiBrand: ["أكتر من براند"], defaultCurrency: ["العملة الافتراضية"], defaultVatMode: ["الأسعار شاملة الضريبة؟"], defaultVatBp: ["الضريبة الافتراضية", "bp"], defaultServiceBp: ["خدمة الصالة الافتراضية", "bp"],
  branchCodePrefix: ["بادئة كود الفرع"], requireGeo: ["الموقع إجباري قبل التشغيل"], requireTaxIds: ["الأرقام الضريبية إجبارية"], ramadanAuto: ["مواعيد رمضان تلقائي"], timezone: ["المنطقة الزمنية"], receiptFooterInherit: ["آخر الإيصال يورث سطور الشركة"],
  allowBranchOverrides: ["الفروع تقدر تعدل القواعد المفتوحة"], overrideNeedsApproval: ["تعديل الفرع محتاج موافقة"], showLockedToBranch: ["الفرع يشوف القواعد المقفولة"], effectiveDating: ["قواعد بتاريخ بداية"], keepHistoryDays: ["الاحتفاظ بالسجل (يوم)"],
  priceAdjustMaxBp: ["أقصى تعديل أسعار للفرع", "bp"], notifyOnOverride: ["تنبيه الإدارة لما فرع يعدل"], complianceAlerts: ["تنبيهات الالتزام"], pushRequiresAck: ["السياسات محتاجة تأكيد استلام"], ackDeadlineHours: ["مهلة التأكيد (ساعة)"],
  multiBranch: ["الموظف في أكتر من فرع"], loanNeedsBothManagers: ["الإعارة بموافقة المديرين الاتنين"], loanNeedsHq: ["الإعارة بموافقة الإدارة"], maxLoanDays: ["أقصى مدة إعارة (يوم)"], minRestHours: ["أقل راحة بين ورديتين (ساعة)"],
  maxWeeklyHours: ["أقصى ساعات في الأسبوع"], crossBranchOverlapBlock: ["منع ورديتين متداخلتين في فرعين"], headcountAlerts: ["تنبيه نقص العدد"], labourTargetBp: ["نسبة العمالة المستهدفة", "bp"], transferNoticeDays: ["إخطار النقل (يوم)"],
  routing: ["طريقة اختيار المصدر"], roadFactor: ["معامل الطريق (المسافة الفعلية ÷ المستقيمة)"], preferInternal: ["المصادر الداخلية الأول"], transferApprovalAbove: ["التحويل يحتاج موافقة الإدارة فوق", "money"], transferPricing: ["تسعير التحويل"],
  transferMarkupBp: ["هامش التحويل", "bp"], partialReceiveAllowed: ["مسموح استلام ناقص"], varianceAlertBp: ["تنبيه فرق الاستلام فوق", "bp"], budgetHardStop: ["تخطي الميزانية يوقف الطلب"], budgetWarnBp: ["تحذير الميزانية عند", "bp"], overstockDays: ["زيادة المخزون فوق (يوم)"], shortDays: ["نقص المخزون تحت (يوم)"],
  refreshSec: ["تحديث البرج كل (ثانية)"], kitchenLateMin: ["المطبخ متأخر بعد (دقيقة)"], cashAlertBp: ["تنبيه النقدية عند", "bp"], staffGapAlert: ["تنبيه نقص الموظفين من"], voidAlertBp: ["تنبيه الإلغاءات فوق", "bp"], discountAlertBp: ["تنبيه الخصومات فوق", "bp"],
  waitingAlert: ["تنبيه قائمة الانتظار من"], anomalyZ: ["حساسية كشف الغريب (z)"], healthWeights: ["أوزان صحة الفرع"], leagueMetric: ["ترتيب الفروع حسب"], compareDays: ["فترة المقارنة (يوم)"],
  turnTargetMin: ["مدة القعدة المستهدفة (دقيقة)"], stateAlertMin: ["تنبيه لو الترابيزة فضلت في الحالة (دقيقة)"], autoDirtyOnPaid: ["بعد الدفع تبقى محتاجة تنضيف"], waitlistNotify: ["إبلاغ قائمة الانتظار"], waitlistHoldMin: ["مهلة الضيف بعد الإبلاغ (دقيقة)"],
  quoteBufferMin: ["هامش وقت الانتظار (دقيقة)"], maxCoversPerWaiter: ["أقصى ضيوف للويتر"], seatPreferSection: ["القعاد في قسم نفس الويتر"], allowMergeAcrossZones: ["دمج ترابيزات من صالتين"], autoSeat: ["اقتراح الترابيزة تلقائي"], gridCm: ["شبكة التصميم (سم)"],
  sales: ["المبيعات"], service: ["الخدمة"], cost: ["التكلفة"], quality: ["الجودة"], compliance: ["الالتزام"],
  free: ["فاضية"], seated: ["قعدوا"], ordered: ["طلبوا"], eating: ["بياكلوا"], bill: ["طلبوا الحساب"], paid: ["دفعوا"], dirty: ["محتاجة تنضيف"], reserved: ["محجوزة"], blocked: ["مقفولة"],
};
const ENUMS: Record<string, { value: string; label: string }[]> = {
  defaultCurrency: [{ value: "EGP", label: "جنيه" }, { value: "SAR", label: "ريال" }],
  defaultVatMode: [{ value: "inclusive", label: "شاملة" }, { value: "exclusive", label: "بتتضاف" }],
  routing: [{ value: "nearest", label: "الأقرب" }, { value: "fixed", label: "ثابت" }, { value: "cheapest", label: "الأرخص" }],
  transferPricing: [{ value: "cost", label: "بالتكلفة" }, { value: "cost_plus", label: "تكلفة + هامش" }],
  leagueMetric: [{ value: "sales", label: "المبيعات" }, { value: "covers", label: "الضيوف" }, { value: "avgCheck", label: "متوسط الفاتورة" }, { value: "health", label: "الصحة" }, { value: "labourBp", label: "العمالة ٪" }],
  waitlistNotify: [{ value: "whatsapp", label: "واتساب" }, { value: "sms", label: "رسالة SMS" }, { value: "none", label: "من غير" }],
};

export default function SettingsTab() {
  const { state, db, perm } = useBranches();
  const { toast } = useToast();
  const [s, setS] = useState<BranchesSettings>(state.settings);
  const may = perm("branches.lock");
  const set = (sec: Section, key: string, v: unknown) => setS({ ...s, [sec]: { ...s[sec], [key]: v } });
  const save = async () => {
    await putDoc(db, { kind: "settings", code: "settings", name: "إعدادات الفروع والصالة", branchId: null, data: s }, state.settingsId, "branches.settings.save");
    toast({ title: "اتحفظت الإعدادات", tone: "success" });
  };
  const field = (sec: Section, key: string, v: unknown, onChange: (x: unknown) => void) => {
    const [label, kind] = L[key] ?? [key];
    if (typeof v === "boolean") return <Switch key={key} label={label} checked={v} disabled={!may} onChange={onChange} />;
    if (typeof v === "string" && ENUMS[key]) return <Select key={key} label={label} value={v} disabled={!may} onChange={(e) => onChange(e.target.value)} options={ENUMS[key]} />;
    if (typeof v === "string") return <Input key={key} label={label} value={v} disabled={!may} dir="ltr" onChange={(e) => onChange(e.target.value)} />;
    if (typeof v === "number" && kind === "bp") return <Input key={key} label={label} type="number" step="0.5" className="num" value={String(v / 100)} disabled={!may} end={<span className="px-2 text-muted">%</span>} onChange={(e) => onChange(Math.round(Number(e.target.value || 0) * 100))} />;
    if (typeof v === "number" && kind === "money") return <Input key={key} label={label} type="number" className="num" value={String(v / UNITS_PER_MAJOR)} disabled={!may} end={<span className="px-2 text-muted">ج</span>} onChange={(e) => onChange(major(e.target.value || "0"))} />;
    if (typeof v === "number") return <NumField key={key} label={label} value={v} step={key === "roadFactor" || key === "anomalyZ" ? 0.1 : 1} disabled={!may} onChange={onChange} />;
    if (v && typeof v === "object")
      return (
        <fieldset key={key} className="grid gap-2 rounded-xl border border-line p-3 sm:col-span-2">
          <legend className="px-1 text-[13px] font-semibold">{label}</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">{Object.entries(v as Record<string, number>).map(([k, n]) => <NumField key={k} label={L[k]?.[0] ?? k} value={n} disabled={!may} onChange={(x) => onChange({ ...(v as object), [k]: x })} />)}</div>
        </fieldset>
      );
    return null;
  };
  return (
    <div className="grid gap-5">
      {!may ? <p className="rounded-xl bg-warn-soft p-3 text-[13px]">الإعدادات دي للإدارة (صلاحية «قفل القواعد ونشر السياسات»). إنت بتشوفها بس.</p> : null}
      {SECTIONS.map((sec) => (
        <Panel key={sec.id} title={sec.title} subtitle={`${Object.keys(s[sec.id]).length} إعداد`} icon={<Settings2 />}>
          <div className="grid gap-3 sm:grid-cols-2">{Object.entries(s[sec.id]).map(([k, v]) => field(sec.id, k, v, (x) => set(sec.id, k, x)))}</div>
        </Panel>
      ))}
      {may ? (
        <div className="flex gap-2">
          <Button onClick={save}>حفظ الإعدادات</Button>
          <Button variant="ghost" onClick={() => setS(DEFAULT_SETTINGS)}>رجّع الافتراضي</Button>
        </div>
      ) : null}
    </div>
  );
}
