/**
 * صلاحيات الأدوار: every permission a role can tick in المستخدمين > الأدوار. First the tabs matrix (access.ts: مشاهدة،
 * إضافة، تعديل، حذف، استيراد، تصدير for every tab, ids "acc:area:act"; the screens a role opens follow from it), then
 * the other permissions grouped under headings, each with a line that explains it. Prices, restore and الحسابات keep
 * their own fields on the role (`seePrices`, `restore`, `finance`); the newer ones live in `perms`.
 * The account owner always has every permission.
 */
import type { MfgLists, MfgUserType } from "@/data/types";
import { FIN_PERMS, finPermsOf } from "./finance/perms";
import { accessKey, accessOf, areas, screensFromAccess } from "./access";
import { canRestore, seesPrices, userTypeOf } from "./lib";
import { BRANCH_PERMS } from "./branches/perms";

/** الصلاحيات الأخرى (stored in `perms`) */
export const SUPPLY_PERMS = [
  {
    id: "supply.branch",
    label: "اختيار الفرع في طلب التوريد",
    help: "يقدر يختار الفرع اللي هيتورد له. من غير الصلاحية دي الطلب بيتسجل على فرع الموظف (مكان العمل) وما يتغيرش. تغيير فرع طلب بعد إرساله للإدارة بس.",
  },
  {
    id: "supply.handle",
    label: "إشعارات وتنفيذ طلبات التوريد",
    help: "لأمين المخزن: يوصله إشعار ورسالة عند فتح السيستم بطلبات التوريد للمنتجات المتخزنة في المخازن اللي هو أمينها. يحدد حالة الطلب (قيد التنفيذ أو مؤجل لموعد تاني) والكمية اللي اتبعتت، ويطبع ملصق الخامات.",
  },
] as const;
/** طلب شراء */
export const PURCHASE_PERMS = [
  {
    id: "purchase.handle",
    label: "مسؤول المشتريات",
    help: "يوصله إشعار ورسالة عند فتح السيستم بأي طلب شراء جديد. يحدد حالة الطلب (قيد التنفيذ أو مؤجل) ولما الخامات تتشترى يدخلها المخزن.",
  },
] as const;
/** الموارد البشرية */
export const HR_PERMS = [
  { id: "hr.approve", label: "الموارد البشرية: اعتماد الطلبات", help: "يعتمد أو يرفض خطوة \"الموارد البشرية\" في الطلبات، والخطوات اللي مالهاش مدير مباشر أو رئيس قسم. ويوصله إشعار بالطلبات المستنية." },
  { id: "hr.salary", label: "رؤية الرواتب في الموارد البشرية", help: "يشوف الراتب في ملف الموظف والعقود وحسابات نهاية الخدمة وقيمة الخصومات. من غيرها الأرقام دي بتظهر مخفية." },
  { id: "hr.branches", label: "كل فروع الموظفين", help: "يشوف موظفي كل الفروع. من غيرها يشوف موظفي فرعه (مكان عمله) بس." },
  { id: "hr.jobs", label: "تغيير وظيفة الموظف وصلاحياته", help: "يغير وظيفة الموظف، والوظيفة بتغير دوره وصلاحياته لو الإعداد ده شغال في إعدادات الموارد البشرية." },
] as const;
/** الكاشير */
export const POS_PERMS = [
  { id: "pos.sellOut", label: "البيع في الكاشير لمنتجات غير متوفرة في الفرع", help: "يقدر يضيف للطلب صنف عليه علامة تعجب (مكوناته مش كفاية في مخزون الفرع). من غيرها الكاشير بيرفض الصنف لحد ما المخزون يكفي." },
  { id: "pos.customerCredit", label: "البيع الآجل للزبائن", help: "يبيع على حساب زبون متفعل له «يقبل حساب آجل» من غير موافقة، ويوافق على طلبات الكاشير. من غيرها الكاشير بيطلب موافقة مدير عنده الصلاحية." },
  { id: "pos.expected", label: "رؤية المتوقع في الدرج", help: "يشوف في شاشة الوردية وتقارير X وZ المتوقع في الدرج والكاش وزيادة أو عجز العد. من غيرها الأرقام دي مش بتظهر." },
  { id: "pos.ordersRange", label: "عرض الطلبات لأكتر من يوم", help: "في التشغيل > الطلبات يختار فترة أكبر من يوم (آخر 30 يوم، الشهر، من تاريخ لتاريخ). من غيرها يشوف طلبات يوم واحد بس." },
  { id: "pos.discount", label: "الخصم على الصنف أو الفاتورة", help: "يعمل خصم على صنف أو على الفاتورة كلها في الكاشير على طول. من غيرها الخصم محتاج موافقة مدير بالرقم السري." },
  { id: "pos.void", label: "إلغاء صنف أو طلب دخل المطبخ", help: "يلغي صنف أو الطلب كله بعد ما دخل المطبخ، أو طلب مدفوع، على طول. من غيرها الإلغاء محتاج موافقة مدير بالرقم السري على جهاز الكاشير أو من موبايل المدير." },
  { id: "pos.safeMove", label: "ترحيل نقود بين الصندوق والخزينة", help: "يوافق على «ترحيل نقود للخزينة» و«استلام نقود من الخزينة» بين صندوق جهاز الكاشير وخزينة نفس الفرع، والحركة بتتسجل باسمه ويطلع وصل. من غيرها الحركة محتاجة رقم سري لمدير عنده الصلاحية." },
  { id: "pos.safeReceive", label: "استلام النقود في الخزينة", help: "لو «تأكيد الاستلام في الخزينة» شغال في إعدادات جهاز الكاشير، الترحيل بيفضل «في الطريق» لحد ما اللي عنده الصلاحية دي يأكد المبلغ اللي استلمه برقمه السري." },
  { id: "pos.safePost", label: "اعتماد ترحيلات الصناديق للحسابات", help: "للأجهزة اللي الترحيل فيها يدوي: يعتمد حركات الصندوق والخزينة عشان تتقيد في الحسابات." },
  { id: "pos.boxView", label: "عرض حركة الصناديق والخزائن", help: "يشوف «حركة الصناديق والخزائن» (وصولات الترحيل، اللي في الطريق، ملخص كل يوم لكل جهاز) من زرار في شاشة الوردية، وكمان في الحسابات > المبيعات لمن عنده الحسابات." },
  { id: "pos.closedPay", label: "تعديل طريقة الدفع لفاتورة مقفولة", help: "من «فواتير مغلقة» يغير طريقة دفع الفاتورة (مثلاً كاش ← فيزا)، والوردية بتتعدل. من غيرها التعديل محتاج موافقة مدير بالرقم السري." },
  { id: "pos.closedRefund", label: "إرجاع فاتورة مقفولة", help: "من «فواتير مغلقة» يعمل مرتجع للفاتورة كلها أو أصناف منها ويختار طريقة دفع المرتجع. من غيرها المرتجع محتاج موافقة مدير بالرقم السري." },
  { id: "pos.shiftSales", label: "رؤية مبيعات الوردية", help: "في شاشة الوردية يشوف مبيعات الوردية وطرق الدفع وتقرير X. من غيرها الكاشير مش بيشوف المبيعات." },
  { id: "pos.dayClose", label: "إقفال اليوم", help: "من شاشة الوردية يقفل يوم الشغل: بعد ما كل الورديات تتقفل، ويطبع التقرير النهائي لليوم. اليوم الجديد بيبدأ من لحظة الإقفال." },
  { id: "reports.dayMail", label: "يستلم تقرير إقفال اليوم بالإيميل", help: "التقرير النهائي بعد إقفال اليوم بيتبعت على إيميل المستخدم ده." },
  { id: "menu.deleteSold", label: "حذف صنف اتباع منه", help: "في المنيو يحذف الصنف حتى لو اتباع قبل كده: بيختفي من المنيو وأصناف البيع والكاشير، والفواتير والتقارير القديمة بتفضل باسمه. من غيرها الصنف اللي اتباع بيتخفى بس." },
  { id: "pos.print", label: "طباعة الشيك والفاتورة", help: "في نظام الخدمة الكاملة: يطبع الشيك المبدئي والفاتورة. الويتر اللي بيدخل الطلبات من غيرها ما يقدرش يطبع." },
] as const;
/** شاشة المطبخ */
export const KITCHEN_PERMS = [
  { id: "kitchen.interact", label: "التعامل مع شاشة المطبخ", help: "على جهاز المطبخ التفاعلي (اعدادات التشغيل ← المطبخ): يعمل بيتعمل وجاهز وخلصان ويرجع الطلبات. من غيرها الشاشة للعرض بس. لو مفيش جهاز مطبخ تفاعلي متحدد، المطبخ بيشتغل زي الأول." },
  { id: "kitchen.review", label: "مراجعة طلبات المطبخ المتأخرة", help: "يشوف الطلبات اللي اتحولت لـ «مراجعة» في شاشة المطبخ (ما اتعملتش جاهز في الوقت المحدد) ويحدد على كل طلب: جاهز أو هدر أو خرج، والهدر بيتسجل في المخازن. ويوصله تقرير بالطلبات دي مع إنهاء اليوم." },
] as const;
/** موافقة المدير من موبايله */
export const APPROVAL_PERMS = [
  { id: "approve.remote", label: "يستقبل طلبات الموافقة على موبايله", help: "لما حد يطلب موافقة (خصم، إلغاء صنف أو طلب، تعديل، مرتجع) ويدوس «اطلب من المدير على موبايله»، موبايله يرن ويطلع إشعار كل 3 ثواني، ويشوف مين طلب والسبب، ويوافق بالرقم السري أو يرفض. لازم الدور يكون مستوى مدير أو أعلى. لو مفيش ولا دور متعلم عليها، الطلب بيروح لكل المديرين." },
] as const;
/** العهد والنثرية وعهد الأصول (cc-custody) */
export const CUSTODY_PERMS = [
  { id: "custody.issue", label: "صرف العهد النقدية ورد النقدية", help: "يطلب أو يصرف عهدة نقدية لموظف من الخزينة ويستلم رد النقدية. العهدة اللي فوق حد الاعتماد في قواعد العهد بتستنى حد عنده «اعتماد العهد والمصروفات»." },
  { id: "custody.approve", label: "اعتماد العهد والمصروفات", help: "يعتمد طلبات العهد اللي فوق الحد، ويعتمد أو يرفض فواتير تسوية العهد وسندات النثرية الكبيرة فتتقيد في الحسابات على طول، ويحمّل الموظف قيمة أصل مفقود، ويعدل قواعد العهد." },
  { id: "custody.assets", label: "تسليم واستلام عهد الأصول والمعدات", help: "يسلّم الموظف يونيفورم أو تابلت أو مفاتيح أو أدوات بتوقيعه أو رقمه السري مع الحالة والصور، ويستلمها منه تاني، ويضيف أصناف العهد." },
  { id: "petty.manage", label: "أمين صندوق النثرية", help: "يصرف من صندوق النثرية بسند فيه الفاتورة والصورة، ويطلب تعويض الصندوق. السند اللي فوق حد النثرية بيستنى الاعتماد." },
] as const;
/** المخازن: الصلاحية والفحص وأماكن التخزين */
export const STOCKX_PERMS = [
  { id: "stores.qc", label: "الاستلام بفحص الجودة", help: "يستلم البضاعة من المورد بفحص (درجة الحرارة، الصلاحية، الشكل) ويقبل أو يرفض كل بند، والبنود المقبولة بتتسجل دفعات بصلاحيتها." },
  { id: "stores.lots", label: "سحب الدفعات وطباعة ملصقات الصلاحية", help: "يطلع قائمة سحب بالأقدم صلاحية (FEFO) ويأكد السحب، ويطبع ملصقات الدفعات وأماكن التخزين." },
] as const;
/** الطباعة */
export const PRINT_PERMS = [
  { id: "print.reprint", label: "إعادة طباعة فاتورة أو طلبية", help: "من سجل الطباعة يعيد طباعة أي شغل اتطبع قبل كده بسبب بيتسجل (مين وإمتى وليه). من غيرها يشوف السجل بس." },
] as const;
export type SupplyPerm = (typeof APPROVAL_PERMS)[number]["id"] | (typeof SUPPLY_PERMS)[number]["id"] | (typeof PURCHASE_PERMS)[number]["id"] | (typeof HR_PERMS)[number]["id"] | (typeof POS_PERMS)[number]["id"] | (typeof KITCHEN_PERMS)[number]["id"] | (typeof CUSTODY_PERMS)[number]["id"] | (typeof STOCKX_PERMS)[number]["id"] | (typeof PRINT_PERMS)[number]["id"] | (typeof BRANCH_PERMS)[number]["id"];

/** what each screen lets its users do: the line under the screen's tick */
export const SCREEN_HELP: Record<string, string> = {
  "cc-summary": "يشوف الملخص العام: الانتاج والمخزون والطلبات.",
  "cc-stores": "يفتح المخازن والفروع: أرصدة المخازن، الفروع، مواد الخام، الحركات المخزنية، الجرد، طلبات التوريد والشراء، وملخصها.",
  "cc-constants": "يفتح ثوابت النظام ويعدل القوائم اللي السيستم بيختار منها.",
  "cc-recipes": "يفتح الوصفات والتكلفة: مكونات أصناف البيع وتكلفتها، المنتجات المصنعة ووصفاتها.",
  "cc-users": "يفتح المستخدمين والأدوار: يضيف ويعدل الموظفين وصلاحياتهم.",
  "cc-finance": "يفتح الحسابات. اللي يقدر يعمله جوه بيتحدد من صلاحيات الحسابات تحت.",
  "cc-hr": "يفتح الموارد البشرية: الموظفين، الهيكل والوظائف، التوظيف، العقود، الورديات والحضور، الطلبات، التقييم، التدريب، الإنذارات، نهاية الخدمة.",
  "cc-menu": "يفتح المنيو: الفئات والأصناف والإضافات والملاحظات وأسعارها اللي بتظهر للكاشير.",
  "cc-custody": "يفتح العهد: العهد النقدية وتسويتها بالفواتير، صندوق النثرية، وعهد الأصول والمعدات مع الموظفين.",
  "cc-printing": "يفتح الطباعة: حالة الطابعات، سجل الطباعة وإعادة الطباعة، قواعد توجيه الطلبيات، وملصقات المخزون.",
  "cc-delivery": "يفتح خدمة التوصيل: طرق التوصيل ونسبة تحصيل الرسوم، ومندوبو التوصيل وحساباتهم.",
  "cc-branches": "يفتح الفروع: البراندات وبيانات كل فرع ومواعيده، قواعد وشروط كل فرع، موظفين الفروع والإعارة، والتوريد والتحويلات والميزانيات.",
  "cc-hq": "يفتح برج المراقبة: كل الفروع على الهوا، التنبيهات، المقارنة والترتيب، صحة الفرع، ونشر السياسات.",
  "cc-hallmgr": "يفتح إدارة الصالة: حالات الترابيزات وأوقاتها، الدمج والفصل والنقل، قائمة الانتظار، اقتراح الترابيزة، الأقسام، ومؤشرات الصالة.",
};

const FIN_HELP: Record<string, string> = {
  "chart.view": "يشوف شجرة الحسابات وأرصدتها.",
  "chart.edit": "يضيف حساب جديد ويعدل اسمه وبياناته.",
  "chart.restructure": "يحذف أو يدمج أو ينقل حساب في الشجرة.",
  settings: "يربط الحسابات بالعمليات ويعدل الإعدادات المالية.",
  "journal.enter": "يكتب قيد يومية يدوي.",
  "journal.approve": "يعتمد القيود أو يعكسها.",
  vouchers: "يعمل سندات قبض وصرف ويسجل المصروفات.",
  reports: "يفتح التقارير المالية.",
  profit: "يشوف الأرباح وحقوق الملكية.",
  budget: "يعمل ويعدل الموازنة التقديرية.",
  "close.month": "يقفل الشهر أو يفتحه.",
  "close.year": "يقفل السنة المالية.",
  "branches.all": "يشوف كل الفروع. من غيرها يشوف فروعه بس في المؤشرات والتقارير والقيود.",
};

export interface PermItem { id: string; label: string; help: string }
export interface PermGroup { id: string; title: string; note?: string; items: PermItem[] }

/** the headings and the permissions under each one, in the order the role dialog shows them (after the tabs matrix, see access.ts) */
export function permGroups(financeOn: boolean): PermGroup[] {
  return [
    { id: "supply", title: "المخازن والفروع: طلبات التوريد", items: SUPPLY_PERMS.map((p) => ({ id: p.id, label: p.label, help: p.help })) },
    { id: "purchase", title: "المخازن والفروع: طلبات الشراء", items: PURCHASE_PERMS.map((p) => ({ id: p.id, label: p.label, help: p.help })) },
    { id: "hr", title: "الموارد البشرية", note: "تشتغل لما شاشة الموارد البشرية تكون متعلم عليها.", items: HR_PERMS.map((p) => ({ id: p.id, label: p.label, help: p.help })) },
    { id: "pos", title: "الكاشير", items: POS_PERMS.map((p) => ({ id: p.id, label: p.label, help: p.help })) },
    { id: "approval", title: "موافقة المدير من موبايله", note: "مدة الرنين واللي بيحصل لو محدش رد بيتحددوا تحت لكل دور (للطلبات اللي بيعملها مستخدمين الدور).", items: APPROVAL_PERMS.map((p) => ({ id: p.id, label: p.label, help: p.help })) },
    { id: "kitchen", title: "المطبخ", items: KITCHEN_PERMS.map((p) => ({ id: p.id, label: p.label, help: p.help })) },
    { id: "custody", title: "العهد والنثرية وعهد الأصول", note: "تشتغل لما شاشة العهد تكون متعلم عليها. أي موظف يقدر يشوف عهدته ويرفع فواتيرها من «عهدتي».", items: CUSTODY_PERMS.map((p) => ({ id: p.id, label: p.label, help: p.help })) },
    { id: "stockx", title: "المخازن: الصلاحية والفحص", items: STOCKX_PERMS.map((p) => ({ id: p.id, label: p.label, help: p.help })) },
    { id: "print", title: "الطباعة", items: PRINT_PERMS.map((p) => ({ id: p.id, label: p.label, help: p.help })) },
    { id: "branches", title: "الفروع والصالة", items: BRANCH_PERMS.map((p) => ({ id: p.id, label: p.label, help: p.help })) },
    { id: "money", title: "الأسعار والتكاليف", items: [{ id: "prices", label: "رؤية الأسعار والتكاليف", help: "يشوف أسعار الشراء وتكلفة الوصفات والتشغيلات. من غيرها الأرقام دي بتظهر مخفية." }] },
    ...(financeOn ? [{ id: "finance", title: "الحسابات", note: "تشتغل لما شاشة الحسابات تكون متعلم عليها.", items: FIN_PERMS.map((p) => ({ id: `fin:${p.id}`, label: p.label, help: FIN_HELP[p.id] ?? "" })) }] : []),
    { id: "admin", title: "الإدارة", items: [{ id: "restore", label: "الاسترجاع من السجل", help: "يرجع عن إضافة أو تعديل أو حذف من السجل والاسترجاع. تحتاج شاشة المستخدمين." }] },
  ];
}

const LEVEL_PERMS: Record<MfgUserType["role"], SupplyPerm[]> = {
  admin: ["supply.branch", "supply.handle", "purchase.handle", "hr.approve", "hr.salary", "hr.branches", "hr.jobs", "pos.sellOut", "pos.customerCredit", "kitchen.review", "pos.print", "pos.expected", "pos.ordersRange", "pos.discount", "pos.void", "pos.safeMove", "pos.safeReceive", "pos.safePost", "pos.boxView", "approve.remote", "pos.closedPay", "pos.closedRefund", "kitchen.interact", "pos.dayClose", "pos.shiftSales", "custody.issue", "custody.approve", "custody.assets", "petty.manage", "stores.qc", "stores.lots", "print.reprint"],
  manager: ["supply.branch", "supply.handle", "purchase.handle", "hr.approve", "pos.sellOut", "pos.customerCredit", "kitchen.review", "pos.print", "pos.expected", "pos.ordersRange", "pos.discount", "pos.void", "pos.safeMove", "pos.safeReceive", "pos.safePost", "pos.boxView", "approve.remote", "pos.closedPay", "pos.closedRefund", "kitchen.interact", "pos.dayClose", "pos.shiftSales", "custody.issue", "custody.assets", "petty.manage", "stores.qc", "stores.lots", "print.reprint"],
  chef: ["kitchen.interact", "stores.qc", "stores.lots"],
  kitchen: ["kitchen.interact"],
  cashier: ["pos.print"],
};
/** the permissions in `perms` a role has: its ticked list, else what its level allowed */
export const otherPermsOf = (t: MfgUserType): string[] => t.perms ?? LEVEL_PERMS[t.role];

/** الإدارة: the owner and the users-management level (المستخدمين) */
export const isManagement = (member: { role: string } | null | undefined) => member?.role === "owner" || member?.role === "admin";

/** every permission id a role has, in the ids `permGroups` uses */
export function permsOfRole(t: MfgUserType): Set<string> {
  return new Set([
    ...[...accessOf(t)].map((k) => `acc:${k}`),
    ...otherPermsOf(t),
    ...(seesPrices(t) ? ["prices"] : []),
    ...finPermsOf(t).map((p) => `fin:${p}`),
    ...(canRestore(t) ? ["restore"] : []),
  ]);
}

/** a set of permission ids written back onto the role's fields (the database level is worked out by the caller) */
export function rolePatch(ids: Set<string>): Pick<MfgUserType, "access" | "accessVer" | "screens" | "perms" | "seePrices" | "finance" | "restore"> {
  return {
    access: areas().flatMap((a) => a.acts.map((x) => accessKey(a.id, x))).filter((k) => ids.has(`acc:${k}`)),
    accessVer: 2,
    screens: screensFromAccess([...ids].filter((k) => k.startsWith("acc:")).map((k) => k.slice(4))),
    perms: [...APPROVAL_PERMS, ...SUPPLY_PERMS, ...PURCHASE_PERMS, ...HR_PERMS, ...POS_PERMS, ...KITCHEN_PERMS, ...CUSTODY_PERMS, ...STOCKX_PERMS, ...PRINT_PERMS, ...BRANCH_PERMS].map((p) => p.id).filter((p) => ids.has(p)),
    seePrices: ids.has("prices"),
    finance: FIN_PERMS.map((p) => p.id).filter((p) => ids.has(`fin:${p}`)),
    restore: ids.has("restore"),
  };
}

/** does this member have the permission? The owner has every one; a member without a role has none. */
export function memberCan(member: { id: string; role: string } | null | undefined, lists: MfgLists | null | undefined, perm: SupplyPerm): boolean {
  if (!member) return false;
  if (member.role === "owner") return true;
  if (!lists) return LEVEL_PERMS[member.role as MfgUserType["role"]]?.includes(perm) ?? false;
  const t = userTypeOf(member, lists);
  return !!t && otherPermsOf(t).includes(perm);
}
