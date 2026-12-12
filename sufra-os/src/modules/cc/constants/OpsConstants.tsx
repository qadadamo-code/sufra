/**
 * التشغيل > اعدادات التشغيل:
 *   الكاشير       طابعات النظام (الاسم، الـ IP، الورق)، الجهاز ده متوصل بأنهي طابعة، طابعة فواتير الكاشير،
 *                 طابعات كل فئة في المنيو (أكتر من طابعة للفئة)، وشكل فاتورة الكاشير
 *   شاشة المطبخ  تفعيل طابعة المطبخ (أو الشغل على شاشة المطبخ الداخلية بس)، وشكل طلبية المطبخ
 */
import { lazy, Suspense, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowDown, ArrowUp, Bike, ChefHat, Factory, ClipboardCheck, Headset, MonitorSmartphone, Plus, Printer, Receipt, Trash2, Utensils } from "lucide-react";
import { hallOf } from "../hall/setup";
import { driverRulesOf } from "../dispatch/rules";
const HallSettings = lazy(() => import("../hall/HallSettings"));
const TasksSettings = lazy(() => import("../tasks/TasksSettings"));
const KioskSettings = lazy(() => import("../kiosk/KioskSettings"));
import { kioskOf } from "../kiosk/setup";
import { DeliverySection } from "../delivery/DeliveryPage";
import { useDb, useLive } from "@/data/hooks";
import { useDraftGuard } from "../Drafts";
import { Head, HelpLabel } from "../Help";
import { DeviceList } from "../devices/DeviceList";
import { PrinterList } from "../print/PrinterList";
import { CASHIER_KINDS, HALL_KINDS } from "../devices/model";
import type { DriverRules, KitchenTicketDesign, KitchenTime, MfgSettings, PrintSetup } from "@/data/types";
import { DEFAULT_REVIEW_MIN, kitchenTimeOf, orderMinutes } from "@/modules/kitchen/autoTime";
import { printNode } from "@/lib/receipt";
import { Button, Card, Dialog, IconButton, Input, Segmented, Select, Skeleton, Switch } from "@/ui";
import { listsOf } from "../lib";
import { Confirm } from "../finance/ui";
import { KitchenTicketView, SAMPLE_TICKET, TICKET_KEYS, ticketLayout } from "../print/KitchenTicket";
import { allPrinters, devicePrinter, savedPrintOf, setDevicePrinter, withPrintAll } from "../print/setup";
import { useSession } from "@/auth/session";
import { mainBranchOf, onMenuOf } from "../menu/menuBranch";
import { cn } from "@/lib/cn";

const InvoiceDesigner = lazy(() => import("@/modules/settings/invoice/InvoiceDesigner"));

type Part = "cashier" | "callcenter" | "kitchen" | "delivery" | "hall" | "tasks" | "kiosk" | "mfg";
const PARTS: Part[] = ["cashier", "callcenter", "kitchen", "hall", "delivery", "tasks", "kiosk", "mfg"];
type Sub = "devices" | "printers" | "settings";

/**
 * اعدادات التشغيل عامة لكل الفروع: الإعداد بيتحفظ لكل الفروع مرة واحدة، والأجهزة والطابعات كل واحد
 * فيهم مربوط بفرعه. كل خانة فيها قوائم فرعية: الأجهزة (والطابعات) والإعدادات.
 */
export default function OpsConstants({ settings, readOnly }: { settings: MfgSettings; readOnly: boolean }) {
  const [params] = useSearchParams();
  const p0 = params.get("part") as Part | null;
  const guard = useDraftGuard();
  const [part, setPart] = useState<Part>(p0 && PARTS.includes(p0) ? p0 : "cashier");
  const [sub, setSub] = useState<Sub>("devices");
  const db = useDb();
  const { branches, branchId } = useSession();
  const lists = listsOf(settings);
  const ids = branches.map((b) => b.id);
  // the general settings are shown from the working branch (they are the same in every branch once saved)
  const ref = branchId && ids.includes(branchId) ? branchId : ids[0] ?? "";
  const setup = savedPrintOf(lists, ref);
  const save = (p: Partial<PrintSetup>) => db.update("mfgSettings", settings.id, { lists: withPrintAll(lists, ids.length ? ids : [ref], p) });
  const go = (p: Part) => guard(() => { setPart(p); setSub(p === "mfg" ? "printers" : "devices"); });
  const subs: { value: Sub; label: string }[] =
    part === "kitchen" ? [{ value: "devices", label: "الأجهزة" }, { value: "printers", label: "الطابعات" }, { value: "settings", label: "الإعدادات" }]
    : part === "mfg" ? [{ value: "printers", label: "طابعات الستيكرات" }]
    : part === "delivery" || part === "tasks" ? [{ value: "settings", label: "الإعدادات" }]
    : [{ value: "devices", label: "الأجهزة" }, { value: "settings", label: "الإعدادات" }];
  const s = subs.some((x) => x.value === sub) ? sub : subs[0].value;
  const P = { setup, save, readOnly };
  return (
    <div className="grid gap-5">
      <Segmented label="التشغيل" value={part} onChange={go} options={[{ value: "cashier", label: "الكاشير", icon: <Receipt /> }, { value: "callcenter", label: "الكول سنتر", icon: <Headset /> }, { value: "kitchen", label: "المطبخ", icon: <ChefHat /> }, { value: "hall", label: "الصالة", icon: <Utensils /> }, { value: "delivery", label: "التوصيل", icon: <Bike /> }, { value: "tasks", label: "مهام الموظفين", icon: <ClipboardCheck /> }, { value: "kiosk", label: "الكشك", icon: <MonitorSmartphone /> }, { value: "mfg", label: "الستيكرات", icon: <Factory /> }]} />
      {subs.length > 1 ? <div><Segmented size="sm" label="القائمة" value={s} onChange={(v) => guard(() => setSub(v))} options={subs} /></div> : null}
      {part === "cashier" ? (s === "devices"
        ? <DeviceList settings={settings} readOnly={readOnly} kinds={CASHIER_KINDS} report title="أجهزة الكاشير" help="كل جهاز ليه اسم وفرع ونوع (كاشير رئيسي أو مساعد إدخال طلبات) وطابعة فواتير بتاعته. اسم الجهاز بيتسجل على كل طلب. تسجيل جهاز الكاشير إجباري: الجهاز الجديد بيختار نفسه من القائمة أو بيطلب التسجيل ويستنى موافقة الإدارة." />
        : <Cashier {...P} branchId={ref} />)
        : part === "callcenter" ? (s === "devices"
        ? <DeviceList settings={settings} readOnly={readOnly} kinds={["callcenter"]} title="أجهزة الكول سنتر" help="الجهاز بيفتح شاشة الكول سنتر بس، والطلب بيروح لكاشير ومطبخ فرع العميل. اسم الجهاز بيتسجل على كل طلب." />
        : <CallCenterSettings settings={settings} readOnly={readOnly} />)
        : part === "kitchen" ? (s === "devices"
        ? <DeviceList settings={settings} readOnly={readOnly} kinds={["kitchen"]} title="أجهزة شاشة المطبخ" help={`${setup.kitchenPrint ? "المطبخ شغال بنظام الطابعات: شاشة المطبخ للعرض بس وبتفتح على أي جهاز. " : ""}في نظام شاشة KDS تسجيل أجهزة شاشة المطبخ إجباري. الجهاز «التفاعلي» بس الشيف يتعامل منه (بيتعمل، جاهز، خلصان) بصلاحية «التعامل مع شاشة المطبخ»، وباقي الأجهزة للعرض.`} />
        : s === "printers" ? <KitchenPrinters settings={settings} readOnly={readOnly} setup={setup} />
        : <Kitchen {...P} branchId={ref} />)
        : part === "kiosk" ? (s === "devices"
        ? <DeviceList settings={settings} readOnly={readOnly} kinds={["kiosk"]} title="أجهزة الكشك" help="الشاشة اللي الزبون بيطلب منها بنفسه. تسجيلها إجباري زي الكاشير، وكل جهاز ممكن يكون ليه طابعة إيصالات بتاعته. اسم الجهاز بيتسجل على كل طلب." />
        : <Suspense fallback={<Skeleton className="h-40" />}><KioskSettings kiosk={kioskOf(lists, ref)} save={save} readOnly={readOnly} /></Suspense>)
        : part === "hall" ? (s === "devices"
        ? <DeviceList settings={settings} readOnly={readOnly} kinds={HALL_KINDS} title="أجهزة الصالة" help="أجهزة كابتن الأوردر (بيدخل طلبات الصالة ويبعتها للمطبخ وتتسجل عند الكاشير، من غير دفع ولا فواتير مغلقة) وشاشات الهوست والخدمات. القائمة ظاهرة في كل أنظمة الصالة." />
        : <Suspense fallback={<Skeleton className="h-40" />}><HallSettings hall={hallOf(lists, ref)} save={save} readOnly={readOnly} /></Suspense>)
        : part === "tasks" ? <Suspense fallback={<Skeleton className="h-40" />}><TasksSettings hall={hallOf(lists, ref)} save={save} readOnly={readOnly} branchId={ref} /></Suspense>
        : part === "mfg" ? <PrinterList settings={settings} readOnly={readOnly} kind="label" title="طابعات الستيكرات" help="ستيكرات طلبات التوريد والصلاحية بتطلع على الطابعة الأساسية في الفرع. عرّف كل طابعة بفرعها." />
        : <Delivery {...P} />}
    </div>
  );
}

/** اعدادات الكول سنتر: تفعيله */
function CallCenterSettings({ settings, readOnly }: { settings: MfgSettings; readOnly: boolean }) {
  const db = useDb();
  const lists = listsOf(settings);
  return (
    <Card className="grid gap-3 p-4">
      <Head title="الكول سنتر" help="شاشة بياخد منها موظف الكول سنتر طلبات التليفون ويبعتها لكاشير ومطبخ فرع العميل." />
      <Switch checked={lists.callCenterOn !== false} disabled={readOnly} onChange={(v) => void db.update("mfgSettings", settings.id, { lists: { ...lists, callCenterOn: v } })} label={<HelpLabel label="تفعيل الكول سنتر" help="لما يتقفل، شاشة الكول سنتر بتختفي من القائمة." />} />
    </Card>
  );
}

/** المطبخ ← الطابعات: طابعات المطبخ بفروعها وفئاتها، والجهاز ده متوصل بأنهي طابعة */
function KitchenPrinters({ settings, readOnly, setup }: { settings: MfgSettings; readOnly: boolean; setup: PrintSetup }) {
  const [mine, setMine] = useState(devicePrinter());
  const { branches } = useSession();
  const printers = allPrinters(listsOf(settings), branches.map((b) => b.id)).filter((p) => p.kind !== "label");
  return (
    <div className="grid gap-5">
      {!setup.kitchenPrint ? <p className="rounded-xl border border-line px-3 py-2 text-[13.5px] text-muted">المطبخ شغال بنظام شاشة KDS دلوقتي: طابعات المطبخ مش هتطبع غير لما تغير نظام العمل لـ «طابعات» من الإعدادات.</p> : null}
      <PrinterList settings={settings} readOnly={readOnly} kind="kitchen" title="طابعات المطبخ" help="طلبيات المطبخ بتتطبع حسب فئة الصنف على طابعات فرعها. كل طابعة بفرعها والفئات اللي بتطبعها، والفئة اللي من غير طابعة بتطبع على الطابعة الافتراضية للفرع." />
      {printers.length && !setup.stationOn ? (
        <Card className="grid gap-3 p-4">
          <Head title="الجهاز ده" help="لما محطة الطباعة مقفولة، المتصفح بيطبع على الطابعة المتعرفة على الجهاز (ويندوز). اختار الطابعة اللي الجهاز ده بيطبع عليها، وهو هيطبع لوحده طلبيات المطبخ بتاعتها. علشان يطبع من غير ما يسأل كل مرة: شغّل كروم بخيار الطباعة الصامتة (--kiosk-printing) وخلي الطابعة دي هي الافتراضية في ويندوز." />
          <Select aria-label="الجهاز ده متوصل بـ" value={mine ?? ""} onChange={(e) => { const v = e.target.value || null; setDevicePrinter(v); setMine(v); window.dispatchEvent(new Event("sufra-printer")); }}
            options={[{ value: "", label: "الجهاز ده مش متوصل بطابعة" }, ...printers.map((p) => ({ value: p.id, label: `${p.name}${p.ip ? ` (${p.ip})` : ""}` }))]} />
        </Card>
      ) : null}
    </div>
  );
}

type Props = { setup: PrintSetup; save: (p: Partial<PrintSetup>) => Promise<unknown>; readOnly: boolean };

/** التوصيل: طريقة قفل عهدة المندوبين مع تسليم الوردية، ومقدم خدمة التوصيل والمندوبين */
function Delivery(p: Props) {
  return <div className="grid gap-4"><DriverRulesCard {...p} /><DeliverySection /></div>;
}

/** شاشة المندوب والمشرف: المسافة المسموحة للاستلام والتسليم، وأوقات التأخير */
function DriverRulesCard({ setup, save, readOnly }: Props) {
  const r = driverRulesOf(setup.driverRules);
  const set = (k: keyof DriverRules, v: string) => {
    const n = Math.max(0, Math.round(Number(v) || 0));
    if (n !== r[k]) void save({ driverRules: { ...r, [k]: n } });
  };
  const field = (k: keyof DriverRules, label: string, unit: string, hint?: string) => (
    // الوحدة في اسم الخانة مش جوه الإدخال
    <Input key={k} label={`${label} (${unit})`} inputMode="numeric" dir="ltr" defaultValue={String(r[k])} disabled={readOnly} hint={hint} onBlur={(e) => set(k, e.target.value)} />
  );
  return (
    <Card className="grid gap-3 p-4">
      <Head icon={<Bike />} title="شاشة المندوب ومشرف المندوبين" help="المسافات بالمتر من لوكيشن الفرع ولوكيشن الزبون (0 = من غير شرط). الأوقات بالدقيقة وبيتلون بيها المتأخر في شاشة المشرف." />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {field("pickupM", "الاستلام مسموح في حدود", "متر", "من لوكيشن الفرع (لينك موقع الفرع في المخازن والفروع)")}
        {field("dropM", "التسليم مسموح في حدود", "متر", "من لوكيشن الزبون اللي اتسجل في الطلب")}
        {field("unassignedMin", "طلب من غير مندوب بعد", "دقيقة", "من وقت فتح الطلب")}
        {field("latePickupMin", "تأخير المندوب في الاستلام بعد", "دقيقة", "من وقت ما الطلب يجهز")}
        {field("lateRoadMin", "تأخير في التسليم بعد", "دقيقة", "من وقت الاستلام")}
        {field("staleGpsMin", "الموقع مقطوع لو أقدم من", "دقيقة")}
      </div>
    </Card>
  );
}

/** قفل العهدة مع تسليم الوردية */
function ShiftCloseCard({ setup, save, readOnly }: Props) {
  const mode = setup.deliveryClose ?? "carry";
  return (
    <Card className="grid gap-3 p-4">
      <Head title="قفل العهدة مع تسليم الوردية" help="المندوب بياخد الطلب من غير ما يحاسب، وبيحاسب قبل إقفال اليوم. اختار إزاي الفواتير المفتوحة تتعامل وقت تسليم الوردية." />
      <Segmented label="قفل العهدة" value={mode} onChange={(v) => !readOnly && void save({ deliveryClose: v })}
        options={[{ value: "close_all", label: "قفل كل الفواتير المفتوحة الأول" }, { value: "carry", label: "ترحيل الفواتير المفتوحة" }]} />
      <p className="text-[12.5px] text-muted">{mode === "close_all" ? "الوردية مش هتتقفل إلا لما كل الفواتير المفتوحة في الفرع تتقفل." : "الوردية تتقفل والفواتير المفتوحة تترحل للوردية اللي بعدها، وإجماليها بيظهر في تقرير Z."}</p>
    </Card>
  );
}

/** أسباب حركات الدرج: الكاشير بيختار السبب من القايمة دي في الإيداع والصرف وفتح الصندوق */
export const DEFAULT_DRAWER_REASONS = { in: ["فكة زيادة", "من المالك"], out: ["تلج", "مواصلات", "خضار ناقص", "إيداع بنك"], no_sale: ["فكة لعميل", "تصحيح", "مراجعة"] };
function DrawerReasonsCard({ setup, save, readOnly }: Props) {
  const r = setup.drawerReasons ?? DEFAULT_DRAWER_REASONS;
  const KINDS = [["in", "الإيداع"], ["out", "الصرف"], ["no_sale", "فتح الصندوق بدون بيع"]] as const;
  const [draft, setDraft] = useState<Record<string, string>>({});
  const put = (k: (typeof KINDS)[number][0], list: string[]) => void save({ drawerReasons: { ...r, [k]: list } });
  return (
    <Card className="grid gap-3 p-4">
      <Head title="أسباب حركات الدرج" help="الكاشير بيختار السبب من القايمة دي لما يعمل إيداع أو صرف أو يفتح الصندوق من غير بيع" />
      {KINDS.map(([k, label]) => (
        <div key={k} className="grid gap-2">
          <p className="text-[13.5px] font-semibold">{label}</p>
          <div className="flex flex-wrap gap-2">
            {r[k].map((x) => (
              <span key={x} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-[13.5px]">
                {x}
                {!readOnly ? <button type="button" aria-label={`شيل ${x}`} className="text-muted hover:text-danger" onClick={() => put(k, r[k].filter((y) => y !== x))}><Trash2 className="size-3.5" /></button> : null}
              </span>
            ))}
            {!r[k].length ? <span className="text-[12.5px] text-muted">مفيش أسباب، الكاشير هيكتب السبب بنفسه</span> : null}
          </div>
          {!readOnly ? (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const v = (draft[k] ?? "").trim(); if (v && !r[k].includes(v)) put(k, [...r[k], v]); setDraft({ ...draft, [k]: "" }); }}>
              <Input aria-label={`سبب ${label} جديد`} placeholder="سبب جديد" value={draft[k] ?? ""} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} wrapClassName="flex-1" />
              <Button type="submit" variant="outline" icon={<Plus />} disabled={!(draft[k] ?? "").trim()}>ضيف</Button>
            </form>
          ) : null}
        </div>
      ))}
    </Card>
  );
}

function Cashier({ setup, save, readOnly, branchId }: Props & { branchId: string }) {
  const { branches } = useSession();
  const posCats = useLive("menuCategories", { orderBy: [{ field: "sort" }] }).data.filter(onMenuOf(branchId, mainBranchOf(branches)));
  const [posOpen, setPosOpen] = useState(false);
  return (
    <div className="grid gap-5">
      <ShiftCloseCard setup={setup} save={save} readOnly={readOnly} />
      <DrawerReasonsCard setup={setup} save={save} readOnly={readOnly} />
      <Card className="grid gap-3 p-4">
        <Head title="ترتيب فئات الكاشير" help="ترتيب ظهور فئات الأصناف في شاشة الكاشير" />
        <Segmented label="ترتيب فئات الكاشير" value={setup.posCatOrder?.length ? "custom" : "menu"} onChange={(v) => !readOnly && (void save({ posCatOrder: v === "custom" ? posCats.map((c) => c.id) : [] }), setPosOpen(v === "custom"))}
          options={[{ value: "menu", label: "زي ترتيب المنيو" }, { value: "custom", label: "ترتيب خاص" }]} />
        {setup.posCatOrder?.length ? <CustomCatOrder cats={posCats} order={setup.posCatOrder} readOnly={readOnly} where="شاشة الكاشير" open={posOpen} setOpen={setPosOpen} onSave={(posCatOrder) => void save({ posCatOrder })} /> : null}
      </Card>
      <CatColorsEdit setup={setup} save={save} readOnly={readOnly} cats={posCats} />
      <Suspense fallback={<Skeleton className="h-64" />}><InvoiceDesigner embedded /></Suspense>
    </div>
  );
}

const FIELDS: [keyof KitchenTicketDesign, string][] = [
  ["appCode", "كود الطلب (تطبيق توصيل)"], ["channel", "قناة البيع"], ["table", "رقم الترابيزة"], ["customer", "اسم العميل"], ["modifiers", "الإضافات"], ["notes", "الملاحظات"], ["time", "الوقت"], ["cashier", "الموظف"],
];

function Kitchen({ setup, save, readOnly, branchId }: Props & { branchId: string }) {
  const k = setup.kitchen;
  const [catOpen, setCatOpen] = useState(false);
  const [switchTo, setSwitchTo] = useState<"kds" | "print" | null>(null);
  // the branch's own menu categories (منيو منفصل لكل فرع)
  const { branches } = useSession();
  const main = mainBranchOf(branches);
  const cats = useLive("menuCategories", { orderBy: [{ field: "sort" }] }).data.filter(onMenuOf(branchId, main));
  const setK = (p: Partial<KitchenTicketDesign>) => void save({ kitchen: { ...k, ...p } });
  const paper = setup.printers.find((p) => p.id === setup.kitchenDefaultPrinterId)?.paper ?? "80";
  return (
    <div className="grid gap-5">
      {/* نظام العمل في المطبخ أولاً، والإعدادات تحته حسبه */}
      <Card className="grid gap-3 p-4">
        <Head title="نظام العمل في المطبخ" help={setup.kitchenPrint ? "نظام الطابعات: الطلبيات بتتطبع على طابعات الفئات، وشاشة المطبخ للعرض بس، وكل أوردر بيبقى جاهز لوحده لما وقته يخلص." : "شاشة KDS: الشيفات بيضغطوا «بدأ» و«جاهز» على شاشة المطبخ التفاعلية."} />
        <Segmented label="نظام العمل في المطبخ" value={setup.kitchenPrint ? "print" : "kds"} onChange={(v) => !readOnly && (v === "print") !== setup.kitchenPrint && setSwitchTo(v)} options={[{ value: "kds", label: "شاشة KDS", icon: <MonitorSmartphone /> }, { value: "print", label: "طابعات", icon: <Printer /> }]} />
      </Card>
      <Confirm open={!!switchTo} onClose={() => setSwitchTo(null)} confirmLabel="غيّر النظام" title={`تغيير نظام العمل في المطبخ لـ «${switchTo === "print" ? "طابعات" : "شاشة KDS"}»؟`}
        description={switchTo === "print" ? "الطلبيات هتتطبع على طابعات الفئات، وشاشة المطبخ هتبقى للعرض بس، وكل أوردر هيبقى جاهز لوحده لما وقته يخلص." : "الشيفات هيضغطوا «بدأ» و«جاهز» على شاشة المطبخ، وأجهزة شاشة المطبخ لازم تتسجل وتتوافق عليها، وطابعات المطبخ هتقف."}
        onConfirm={() => { if (switchTo) void save({ kitchenPrint: switchTo === "print" }); setSwitchTo(null); }} />
      <Card className="grid gap-3 p-4">
        <Head title="ترتيب الأصناف" help="ترتيب الأصناف في طلبية المطبخ المطبوعة وفي شاشة المطبخ" />
        <Segmented label="ترتيب الأصناف" value={setup.kitchenSort ?? "entry"} onChange={(v) => !readOnly && (void save({ kitchenSort: v }), setCatOpen(v === "custom"))}
          options={[{ value: "entry", label: "زي ما الكاشير دخلها" }, { value: "category", label: "حسب فئة الصنف" }, { value: "custom", label: "ترتيب خاص" }]} />
        {setup.kitchenSort === "category" ? <p className="text-[13px] text-muted">الأصناف بتترتب بترتيب الفئات في المنيو (أول فئة فوق).</p> : null}
        {setup.kitchenSort === "custom" ? <CustomCatOrder cats={cats} order={setup.kitchenCatOrder ?? []} readOnly={readOnly} open={catOpen} setOpen={setCatOpen} onSave={(kitchenCatOrder) => void save({ kitchenCatOrder })} /> : null}
      </Card>
      <KitchenTimeEdit setup={setup} save={save} readOnly={readOnly} />
      {setup.kitchenPrint ? <CatPrepEdit setup={setup} save={save} readOnly={readOnly} cats={cats} /> : null}
      {!setup.kitchenPrint ? <ReviewEdit setup={setup} save={save} readOnly={readOnly} /> : null}
      {setup.kitchenPrint ? <>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card className="grid gap-3 p-4">
          <Head title="شكل طلبية المطبخ" />
          <Input label="العنوان فوق الطلبية" defaultValue={k.header} disabled={readOnly} onBlur={(e) => e.target.value !== k.header && setK({ header: e.target.value })} />
          <Select label="حجم الخط" value={String(k.fontSize)} disabled={readOnly} onChange={(e) => setK({ fontSize: Number(e.target.value) })} options={[12, 13, 14, 15, 16, 18, 20, 22].map((n) => ({ value: String(n), label: `${n}` }))} />
          <Select label="المسافة الفاضية فوق الطلبية" value={String(k.topMarginMm ?? 0)} disabled={readOnly} onChange={(e) => setK({ topMarginMm: Number(e.target.value) })} options={[0, 5, 10, 15, 20, 25, 30, 40, 50].map((n) => ({ value: String(n), label: n ? `${n} مم` : "بدون" }))} />
          <div className="grid gap-2 sm:grid-cols-2">
            {FIELDS.map(([key, label]) => <Switch key={key} checked={key === "appCode" ? k.appCode !== false : !!k[key]} disabled={readOnly} onChange={(v) => setK({ [key]: v })} label={label} />)}
          </div>
          <Button variant="outline" icon={<Printer />} onClick={() => void printNode(<KitchenTicketView data={SAMPLE_TICKET} design={k} paper={paper} />, paper)}>اطبع طلبية تجربة</Button>
          <TicketOrder design={k} set={setK} readOnly={readOnly} />
        </Card>
        <div className="grid place-items-center rounded-2xl bg-surface-3 p-4">
          <div className="shadow-sf-lg"><KitchenTicketView data={SAMPLE_TICKET} design={k} paper={paper} /></div>
        </div>
      </div>
      </> : null}
    </div>
  );
}

/** محطة الطباعة: the switch, the program download (permission "محطة الطباعة") and the station screen */
/** وقت الأوردر في نظام الطابعات */
function KitchenTimeEdit({ setup, save, readOnly }: Props) {
  const t = kitchenTimeOf(setup.kitchenTime);
  const set = (p: Partial<KitchenTime>) => void save({ kitchenTime: { ...t, ...p } });
  const num = (label: string, key: keyof KitchenTime, unit: string) => (
    <Input key={key} label={`${label} (${unit})`} type="number" inputMode="numeric" min={0} dir="ltr" className="num" defaultValue={String(t[key])} disabled={readOnly}
      onBlur={(e) => { const v = Math.max(0, Math.round(Number(e.target.value) || 0)); if (v !== t[key]) set({ [key]: v }); }} />
  );
  const ex = [1, 2, 3, 4, 5, 6].map((n) => `الأوردر ${n} = ${orderMinutes(n, 0, t)} د`).join("، ");
  return (
    <Card className="grid gap-3 p-4">
      <Head title="حساب الوقت المتوقع للتجهيز" help="الوقت بيظهر للكاشير فوق زر الإرسال، وفي نظام الطابعات الأوردر بيبقى جاهز لوحده لما وقته يخلص" />
      <div className="grid gap-3 sm:grid-cols-2">
        {num("وقت الأوردر العادي", "baseMin", "دقيقة")}
        {num("لحد كام أوردر في المطبخ", "baseOrders", "أوردر")}
        {num("زيادة لكل أوردر بعدهم", "perOrder", "دقيقة")}
        {num("زيادة لكل فئة مختلفة في الأوردر", "perCategory", "دقيقة")}
      </div>
      <p className="text-[13px] text-muted">مثال من غير زيادة الفئات: {ex}</p>
    </Card>
  );
}

type CatRow = { id: string; name: { ar: string; en: string }; color?: string | null };

/** وقت التجهيز لكل فئة: نظام الطابعات بس؛ الأوردر بياخد أطول وقت بين فئاته */
function CatPrepEdit({ setup, save, readOnly, cats }: Props & { cats: CatRow[] }) {
  const t = kitchenTimeOf(setup.kitchenTime);
  const m = setup.catPrepMin ?? {};
  const put = (id: string, v: number) => {
    const next = { ...m };
    if (v > 0) next[id] = v;
    else delete next[id];
    void save({ catPrepMin: next });
  };
  return (
    <Card className="grid gap-3 p-4" data-cat-prep>
      <Head title="وقت التجهيز لكل فئة" help={`الأوردر بياخد أطول وقت بين فئاته، وبعدها زيادة الأوردرات والفئات زي ما هي. الفئة الفاضية بتاخد وقت الأوردر العادي (${t.baseMin} د).`} />
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {cats.map((c) => (
          <label key={c.id} className="flex items-center gap-2 rounded-xl border border-line px-3 py-1.5">
            <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{c.name.ar || c.name.en}</span>
            <input type="number" inputMode="numeric" min={0} dir="ltr" disabled={readOnly} aria-label={`وقت تجهيز ${c.name.ar || c.name.en}`} placeholder={String(t.baseMin)} defaultValue={m[c.id] ? String(m[c.id]) : ""}
              className="num h-9 w-16 rounded-lg border border-line bg-surface px-2 text-center text-[15px] outline-none focus:border-primary"
              onBlur={(e) => { const v = Math.max(0, Math.round(Number(e.target.value) || 0)); if (v !== (m[c.id] ?? 0)) put(c.id, v); }} />
            <span className="text-[12.5px] text-muted">د</span>
          </label>
        ))}
      </div>
      {!cats.length ? <p className="text-[13px] text-muted">مفيش فئات في منيو الفرع.</p> : null}
    </Card>
  );
}

/** لون الفئة في شاشة الكاشير: للتمييز بين الفئات وكروت أصنافها */
export const CAT_SWATCHES = ["#E53935", "#F4511E", "#F8BB18", "#7CB342", "#2E9E5B", "#00897B", "#039BE5", "#3949AB", "#8E24AA", "#D81B60", "#6D4C41", "#546E7A"];
function CatColorsEdit({ setup, save, readOnly, cats }: Props & { cats: CatRow[] }) {
  const m = setup.posCatColors ?? {};
  const [open, setOpen] = useState<string | null>(null);
  const put = (id: string, v: string | null) => {
    const next = { ...m };
    if (v) next[id] = v;
    else delete next[id];
    void save({ posCatColors: next });
  };
  return (
    <Card className="grid gap-3 p-4" data-cat-colors>
      <Head title="ألوان الفئات" help="لون كل فئة في شاشة الكاشير: زر الفئة وكروت أصنافها بتاخد اللون ده عشان تتميز" />
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {cats.map((c) => {
          const col = m[c.id] ?? c.color ?? "#F8BB18";
          return (
            <div key={c.id} className="grid gap-2 rounded-xl border border-line px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="size-6 shrink-0 rounded-full border border-line" style={{ background: col }} aria-hidden />
                <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{c.name.ar || c.name.en}</span>
                {!readOnly ? <Button size="sm" variant="outline" onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? "تمام" : "غيّر اللون"}</Button> : null}
              </div>
              {open === c.id ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {CAT_SWATCHES.map((x) => (
                    <button key={x} type="button" aria-label={`لون ${x}`} onClick={() => put(c.id, x)} className={cn("size-8 rounded-full border-2", col.toLowerCase() === x.toLowerCase() ? "border-ink" : "border-transparent")} style={{ background: x }} />
                  ))}
                  <label className="relative grid size-8 cursor-pointer place-items-center overflow-hidden rounded-full border border-line text-[11px] font-bold text-muted" title="لون تاني">
                    +
                    <input type="color" value={col} onChange={(e) => put(c.id, e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="لون تاني" />
                  </label>
                  {m[c.id] ? <Button size="sm" variant="ghost" onClick={() => put(c.id, null)}>الأصلي</Button> : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/** مراجعة الطلبات المتأخرة: شاشة المطبخ التفاعلية بس */
function ReviewEdit({ setup, save, readOnly }: Props) {
  const v = setup.kitchenReviewMin ?? DEFAULT_REVIEW_MIN;
  return (
    <Card className="grid gap-3 p-4" data-review-card>
      <Head title="مراجعة الطلبات المتأخرة" help="الطلب اللي ما يتعملش جاهز بعد المدة دي من إرساله للمطبخ بيتحول لخانة «مراجعة» بعد «الباس»، وصاحب الصلاحية بيحدد عليه جاهز أو هدر أو خرج" />
      <Input label="الطلب يتحول للمراجعة بعد (دقيقة من الإرسال للمطبخ)" type="number" inputMode="numeric" min={0} dir="ltr" className="num" defaultValue={String(v)} disabled={readOnly}
        onBlur={(e) => { const n = Math.max(0, Math.round(Number(e.target.value) || 0)); if (n !== v) void save({ kitchenReviewMin: n }); }} />
      <p className="text-[13px] text-muted">{v ? `دلوقتي: بعد ${v} دقيقة. ` : "المراجعة مقفولة. "}اكتب 0 عشان تقفل المراجعة. التقرير بيوصل لأصحاب صلاحية «مراجعة طلبات المطبخ المتأخرة» مع إنهاء اليوم.</p>
    </Card>
  );
}

/** ترتيب بيانات طلبية المطبخ ومكانها */
function TicketOrder({ design, set, readOnly }: { design: KitchenTicketDesign; set: (p: Partial<KitchenTicketDesign>) => void; readOnly: boolean }) {
  const { order, bottom } = ticketLayout(design);
  const label = (k: string) => TICKET_KEYS.find((m) => m.key === k)?.label ?? k;
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j], next[i]];
    set({ layout: { order: next, bottom } });
  };
  const place = (k: string, under: boolean) => set({ layout: { order, bottom: under ? [...bottom.filter((x) => x !== k), k] : bottom.filter((x) => x !== k) } });
  return (
    <div className="grid gap-1 border-t border-line pt-3">
      <p className="text-[13.5px] font-semibold">ترتيب البيانات ومكانها في الطلبية</p>
      <p className="text-[12.5px] text-muted">رتّب بالأسهم، واختار كل سطر يظهر فوق الأصناف ولا تحتها.</p>
      <div className="divide-y divide-line">
        {order.map((k, i) => (
          <div key={k} className="flex items-center gap-2 py-1.5" data-ticket-order={k}>
            <span className="num w-5 text-[12.5px] text-muted">{i + 1}</span>
            <span className="flex-1 text-[14px] font-medium">{label(k)}</span>
            <Segmented size="sm" label={label(k)} value={bottom.includes(k) ? "bottom" : "top"} onChange={(v) => !readOnly && place(k, v === "bottom")} options={[{ value: "top", label: "فوق" }, { value: "bottom", label: "تحت" }]} />
            <Button size="sm" variant="ghost" aria-label="لفوق" disabled={readOnly || i === 0} onClick={() => move(i, -1)} icon={<ArrowUp className="size-4" />} />
            <Button size="sm" variant="ghost" aria-label="لتحت" disabled={readOnly || i === order.length - 1} onClick={() => move(i, 1)} icon={<ArrowDown className="size-4" />} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** ترتيب خاص للفئات: the kitchen shows the lines in the order the categories are put here */
/** الترتيب الخاص: الفئات في قائمة لوحدها، بتفتح لما تدوس «ترتيب خاص» أو «رتّب الفئات» */
function CustomCatOrder({ cats, order, readOnly, onSave, open, setOpen, where = "طلبية وشاشة المطبخ" }: { cats: { id: string; name: { ar: string; en: string }; sort: number }[]; order: string[]; readOnly: boolean; onSave: (o: string[]) => void; open: boolean; setOpen: (v: boolean) => void; where?: string }) {
  const at = new Map(order.map((id, i) => [id, i]));
  const list = [...cats].sort((a, b) => (at.get(a.id) ?? order.length + a.sort) - (at.get(b.id) ?? order.length + b.sort));
  const move = (i: number, d: -1 | 1) => {
    const ids = list.map((c) => c.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    onSave(ids);
  };
  const names = list.map((c) => c.name.ar || c.name.en);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2" data-cat-order>
        <p className="min-w-0 flex-1 truncate text-[13px] text-muted">{names.slice(0, 5).join(" ← ")}{names.length > 5 ? " …" : ""}</p>
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>رتّب الفئات ({list.length})</Button>
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title="ترتيب الفئات" footer={<Button onClick={() => setOpen(false)}>تمام</Button>}>
        <p className="mb-2 text-[13px] text-muted">رتّب بالأسهم: الفئة اللي فوق أصنافها بتظهر الأول في {where}.</p>
        <ol className="grid max-h-[60dvh] gap-1 overflow-y-auto">
          {list.map((c, i) => (
            <li key={c.id} className="flex items-center gap-2 rounded-xl border border-line px-3 py-1.5">
              <span className="num w-6 text-[13px] text-muted">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{c.name.ar || c.name.en}</span>
              <IconButton size="sm" label="لفوق" disabled={readOnly || i === 0} onClick={() => move(i, -1)}>↑</IconButton>
              <IconButton size="sm" label="لتحت" disabled={readOnly || i === list.length - 1} onClick={() => move(i, 1)}>↓</IconButton>
            </li>
          ))}
        </ol>
      </Dialog>
    </>
  );
}
