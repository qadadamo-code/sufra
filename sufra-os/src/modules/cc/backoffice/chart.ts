/**
 * شجرة حسابات مطعم مصري — the Egyptian restaurant chart-of-accounts template.
 * Codes: 1 أصول · 2 خصوم · 3 حقوق ملكية · 4 إيرادات · 5 مصروفات. Headers (2 digits) sum their 4-digit postable children.
 * The posting rules (posting.ts) reference accounts by their code through ACC so a renamed account keeps working.
 */
import type { AccountClass, BoAccount } from "@/data/backOfficeTypes";

type Row = [code: string, ar: string, en: string, extra?: Partial<BoAccount>];

const H = (code: string, ar: string, en: string, cls: AccountClass, parent: string | null): BoAccount => ({ code, name: { ar, en }, cls, parent, postable: false });

function rows(cls: AccountClass, parent: string, list: Row[]): BoAccount[] {
  return list.map(([code, ar, en, extra]) => ({ code, name: { ar, en }, cls, parent, postable: true, ...extra }));
}

export const ACC = {
  cashDrawers: "1101", safe: "1102", petty: "1103", cashInTransit: "1104", fxCash: "1105", bank: "1110",
  cardClearing: "1120", walletClearing: "1121", aggregatorReceivable: "1122", houseReceivable: "1130",
  invFood: "1140", invBeverage: "1141", invPackaging: "1142", vatInput: "1150", staffAdvances: "1160", staffCustody: "1161", prepaid: "1170",
  equipment: "1210", furniture: "1220", leasehold: "1230", accumDep: "1290",
  ap: "2101", vatOutput: "2110", vatSettlement: "2111", tableTax: "2120", salariesPayable: "2130", insurancePayable: "2131", payrollTax: "2132",
  serviceStaff: "2140", deposits: "2150", accrued: "2160", interBranch: "2190",
  capital: "3101", drawings: "3102", retained: "3201", currentProfit: "3202",
  salesFood: "4101", salesBeverage: "4102", deliveryIncome: "4103", serviceIncome: "4104", discounts: "4110", otherIncome: "4201", cashOver: "4202", rounding: "4203",
  foodCost: "5101", beverageCost: "5102", packagingCost: "5103", waste: "5110", countVariance: "5111",
  salaries: "5201", employerInsurance: "5202", staffMeals: "5203", rent: "5301", utilities: "5302",
  marketing: "5401", aggregatorCommission: "5402", cardFees: "5403", admin: "5501", cashShort: "5502", cleaning: "5503", depreciation: "5601", bankCharges: "5701",
} as const;

export const EGYPT_RESTAURANT_COA: BoAccount[] = [
  H("1", "الأصول", "Assets", "asset", null),
  H("11", "الأصول المتداولة", "Current assets", "asset", "1"),
  ...rows("asset", "11", [
    ["1101", "نقدية الأدراج (الكاشير)", "Cash in drawers", { cf: "cash" }],
    ["1102", "الخزينة الرئيسية", "Main safe", { cf: "cash" }],
    ["1103", "صندوق النثرية", "Petty cash", { cf: "cash" }],
    ["1104", "نقدية في الطريق للبنك", "Cash in transit", { cf: "cash" }],
    ["1105", "خزينة العملات الأجنبية", "Foreign-currency safe", { cf: "cash" }],
    ["1110", "البنوك", "Banks", { cf: "cash" }],
    ["1120", "تسويات الفيزا", "Card clearing", { cf: "operating" }],
    ["1121", "تسويات المحافظ وإنستاباي", "Wallet / InstaPay clearing", { cf: "operating" }],
    ["1122", "مستحقات تطبيقات التوصيل", "Aggregator receivable", { cf: "operating" }],
    ["1130", "عملاء آجل", "House accounts receivable", { cf: "operating" }],
    ["1140", "مخزون أغذية", "Food inventory", { cf: "operating" }],
    ["1141", "مخزون مشروبات", "Beverage inventory", { cf: "operating" }],
    ["1142", "مخزون تغليف", "Packaging inventory", { cf: "operating" }],
    ["1150", "ضريبة القيمة المضافة - مدخلات", "VAT input", { cf: "operating" }],
    ["1160", "سلف الموظفين", "Staff advances", { cf: "operating" }],
    ["1161", "عهد الموظفين", "Staff custody", { cf: "operating" }],
    ["1170", "مصروفات مقدمة (إيجار)", "Prepaid expenses", { cf: "operating" }],
  ]),
  H("12", "الأصول الثابتة", "Fixed assets", "asset", "1"),
  ...rows("asset", "12", [
    ["1210", "معدات المطبخ", "Kitchen equipment", { cf: "investing" }],
    ["1220", "الأثاث والديكور", "Furniture & fit-out", { cf: "investing" }],
    ["1230", "تحسينات المباني المؤجرة", "Leasehold improvements", { cf: "investing" }],
    ["1290", "مجمع الإهلاك", "Accumulated depreciation", { cf: "noncash" }],
  ]),
  H("2", "الخصوم", "Liabilities", "liability", null),
  H("21", "الخصوم المتداولة", "Current liabilities", "liability", "2"),
  ...rows("liability", "21", [
    ["2101", "الموردون", "Suppliers (AP)", { cf: "operating" }],
    ["2110", "ضريبة القيمة المضافة - مخرجات", "VAT output", { cf: "operating" }],
    ["2111", "تسوية ضريبة القيمة المضافة", "VAT settlement", { cf: "operating" }],
    ["2120", "ضريبة الجدول", "Table tax payable", { cf: "operating" }],
    ["2130", "رواتب مستحقة", "Salaries payable", { cf: "operating" }],
    ["2131", "التأمينات الاجتماعية المستحقة", "Social insurance payable", { cf: "operating" }],
    ["2132", "ضريبة كسب العمل المستحقة", "Payroll income tax payable", { cf: "operating" }],
    ["2140", "خدمة مستحقة للعاملين", "Service charge due to staff", { cf: "operating" }],
    ["2150", "عربون وكروت هدايا", "Customer deposits & gift cards", { cf: "operating" }],
    ["2160", "مصروفات مستحقة", "Accrued expenses", { cf: "operating" }],
    ["2190", "جاري الفروع", "Inter-branch current account", { cf: "financing" }],
  ]),
  H("3", "حقوق الملكية", "Equity", "equity", null),
  ...rows("equity", "3", [
    ["3101", "رأس المال", "Capital", { cf: "financing" }],
    ["3102", "مسحوبات المالك", "Owner drawings", { cf: "financing" }],
    ["3201", "الأرباح المحتجزة", "Retained earnings", { cf: "noncash" }],
    ["3202", "أرباح العام الجاري", "Current-year profit", { cf: "noncash" }],
  ]),
  H("4", "الإيرادات", "Revenue", "revenue", null),
  ...rows("revenue", "4", [
    ["4101", "مبيعات الأكل", "Food sales", { group: "sales" }],
    ["4102", "مبيعات المشروبات", "Beverage sales", { group: "sales" }],
    ["4103", "إيراد التوصيل", "Delivery fees", { group: "sales" }],
    ["4104", "إيراد الخدمة", "Service charge income", { group: "sales" }],
    ["4110", "خصومات المبيعات", "Sales discounts", { group: "sales" }],
    ["4201", "إيرادات أخرى", "Other income", { group: "other_income" }],
    ["4202", "زيادة نقدية (فروق الكاشير)", "Cash over", { group: "other_income" }],
    ["4203", "فروق التقريب", "Rounding", { group: "other_income" }],
  ]),
  H("5", "المصروفات", "Expenses", "expense", null),
  ...rows("expense", "5", [
    ["5101", "تكلفة الأكل", "Food cost", { group: "food_cost" }],
    ["5102", "تكلفة المشروبات", "Beverage cost", { group: "beverage_cost" }],
    ["5103", "تكلفة التغليف", "Packaging cost", { group: "packaging" }],
    ["5110", "الهالك والتالف", "Waste & spoilage", { group: "waste" }],
    ["5111", "فروق الجرد", "Stock-count variance", { group: "waste" }],
    ["5201", "الرواتب والأجور", "Salaries & wages", { group: "labour" }],
    ["5202", "حصة المنشأة في التأمينات", "Employer social insurance", { group: "labour" }],
    ["5203", "وجبات العاملين", "Staff meals", { group: "labour" }],
    ["5301", "الإيجار", "Rent", { group: "occupancy" }],
    ["5302", "كهرباء ومياه وغاز", "Utilities", { group: "occupancy" }],
    ["5401", "التسويق", "Marketing", { group: "marketing" }],
    ["5402", "عمولات تطبيقات التوصيل", "Aggregator commissions", { group: "marketing" }],
    ["5403", "عمولات الفيزا", "Card fees", { group: "finance" }],
    ["5501", "مصروفات إدارية وعمومية", "General & admin", { group: "admin" }],
    ["5502", "عجز نقدية (فروق الكاشير)", "Cash short", { group: "admin" }],
    ["5503", "منظفات ومستلزمات", "Cleaning & supplies", { group: "admin" }],
    ["5601", "الإهلاك", "Depreciation", { group: "depreciation" }],
    ["5701", "مصروفات بنكية", "Bank charges", { group: "finance" }],
  ]),
];

export const accountByCode = (code: string, chart: readonly BoAccount[] = EGYPT_RESTAURANT_COA) => chart.find((a) => a.code === code) ?? null;

/** the normal side of an account class: assets & expenses grow on the debit side */
export const debitNormal = (cls: AccountClass) => cls === "asset" || cls === "expense";

/** Problems in a chart: duplicate codes, orphans, postable headers with children, child codes not under the parent's prefix. */
export function validateChart(chart: readonly BoAccount[]): string[] {
  const errs: string[] = [];
  const seen = new Set<string>();
  for (const a of chart) {
    if (seen.has(a.code)) errs.push(`duplicate:${a.code}`);
    seen.add(a.code);
  }
  for (const a of chart) {
    if (a.parent && !seen.has(a.parent)) errs.push(`orphan:${a.code}`);
    if (a.parent && !a.code.startsWith(a.parent)) errs.push(`prefix:${a.code}`);
    if (a.postable && chart.some((c) => c.parent === a.code)) errs.push(`postable-parent:${a.code}`);
    const p = a.parent ? chart.find((c) => c.code === a.parent) : null;
    if (p && p.cls !== a.cls) errs.push(`class:${a.code}`);
  }
  return errs;
}
