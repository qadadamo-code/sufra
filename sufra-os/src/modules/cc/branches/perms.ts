/**
 * صلاحيات الفروع والصالة: the permissions a role can tick in المستخدمين > الأدوار under "الفروع والصالة"
 * (registered in ../perms.ts). The owner always has all of them.
 */
export const BRANCH_PERMS = [
  { id: "branches.profile", label: "تعديل بيانات الفروع والبراندات", help: "يضيف فرع أو براند ويعدل العنوان والموقع والمواعيد (والإجازات ورمضان) والضرايب ورأس وذيل الفاتورة. فتح وقفل الفرع نهائياً للإدارة بس." },
  { id: "branches.rules", label: "تعديل قواعد الفرع", help: "يغير قواعد فرعه (الأسعار، الخصم، الإلغاء، النقدية، التوصيل، الحجوزات، البقشيش) في حدود اللي الإدارة سايباه مفتوح." },
  { id: "branches.lock", label: "قفل القواعد ونشر السياسات", help: "للإدارة: يحدد قواعد المؤسسة ويقفلها على كل الفروع وينشر سياسة لكل الفروع ويتابع مين أكد استلامها." },
  { id: "branches.staff", label: "توزيع الموظفين على الفروع", help: "يعين الموظف في فرع أو أكتر بدور مختلف في كل فرع، ويعدل جدول الورديات وأعداد الموظفين المستهدفة." },
  { id: "branches.loan", label: "موافقة الإعارة والنقل", help: "يوافق أو يرفض إعارة موظف أو نقله من فرعه أو لفرعه. الموافقة بتتسجل باسمه." },
  { id: "branches.sourcing", label: "قواعد التوريد", help: "يحدد المخزن أو المطبخ المركزي أو المورد اللي بيورد لكل فرع، ويعمل طلبات تحويل بين الفروع." },
  { id: "branches.transfer", label: "اعتماد وتنفيذ التحويلات بين الفروع", help: "يوافق على تحويل خارج من فرعه، يسجل المبعوت والمستلم. التحويل فوق حد الموافقة محتاج الإدارة." },
  { id: "branches.budget", label: "ميزانيات الفروع وسلاسل الموافقة", help: "يحدد ميزانية الشراء الشهرية لكل فرع ومين يوافق على كل مبلغ." },
  { id: "hq.view", label: "برج المراقبة (كل الفروع)", help: "يشوف لوحة كل الفروع على الهوا: المبيعات، الضيوف، الترابيزات، تأخير المطبخ، الموظفين، النقدية، والتنبيهات والترتيب وصحة الفرع." },
  { id: "hall.manage", label: "إدارة الصالة", help: "يغير حالة الترابيزات، يدمج ويفصل وينقل، يدير قائمة الانتظار، ويوزع الأقسام على الويترز." },
  { id: "hall.layout", label: "تعديل رسمة الصالة", help: "يرتب ويحاذي ويرقم الترابيزات من أدوات الرسمة." },
] as const;
export type BranchPerm = (typeof BRANCH_PERMS)[number]["id"];

/** what each management level gets before the role is ticked by hand */
export const BRANCH_LEVEL_PERMS: Record<"admin" | "manager" | "chef" | "kitchen" | "cashier", BranchPerm[]> = {
  admin: BRANCH_PERMS.map((p) => p.id),
  manager: ["branches.rules", "branches.staff", "branches.loan", "branches.sourcing", "branches.transfer", "hall.manage", "hall.layout"],
  chef: ["branches.sourcing"],
  kitchen: [],
  cashier: ["hall.manage"],
};
