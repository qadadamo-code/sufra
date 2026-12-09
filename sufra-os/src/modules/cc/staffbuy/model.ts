/**
 * مبيعات الموظفين على حسابهم (Saqr 2026-12-04). Pure rules (tested in model.test.ts).
 *  - ملف الموظف: يقدر يشتري ولا لأ، نسبة خصم على كل الفئات أو فئات مختارة، حد شهري اختياري، ووجبة الوردية لحد قيمة.
 *  - وجبة الوردية مجانية لحد قيمتها في اليوم ومش عليها خصم الموظف؛ بتغطي الأول الأصناف اللي مالهاش خصم، والباقي بالخصم.
 *  - الكاشير بيختار الموظف زي الزبون (موبايله، أو «موظف» واسمه)، والموظف بيوافق بالرقم السري من جهازه.
 */
import type { StaffRequest } from "@/data/types";
import type { Units } from "@/lib/money";
import { latinDigits } from "@/lib/arabic";

export interface BuyRules {
  on: boolean;
  /** خصم الموظف % */
  pct: number;
  /** true: الخصم على كل الفئات؛ false: على catIds بس */
  allCats: boolean;
  catIds: string[];
  /** أقصى مشتريات على حسابه في الشهر (0 = من غير حد) */
  limit: Units;
  /** وجبة الوردية لحد القيمة دي في اليوم (0 = مفيش) */
  meal: Units;
}
export const NO_BUY: BuyRules = { on: false, pct: 0, allCats: true, catIds: [], limit: 0, meal: 0 };
export const rulesOf = (x: Partial<BuyRules> | null | undefined): BuyRules => ({ ...NO_BUY, ...(x ?? {}), catIds: x?.catIds ?? [] });

/** what the cashier reads (staff_requests kind profile): the rules plus who he is */
export interface BuyProfile extends BuyRules { name: string; /** موبايل المستخدم وتليفون الملف */ phones: string[]; finEmployeeId: string | null }
export const profileOf = (r: Pick<StaffRequest, "data">): BuyProfile => ({ ...rulesOf(r.data as Partial<BuyRules>), name: String(r.data.name ?? ""), phones: ((r.data.phones as string[] | undefined) ?? []).filter(Boolean), finEmployeeId: (r.data.finEmployeeId as string | null) ?? null });
export const hasPhone = (p: Pick<BuyProfile, "phones">, phone: string) => p.phones.some((x) => samePhone(x, phone));

/** what a pending or used request carries */
export interface BuyRequestData { name: string; cashier: string; cashierId: string | null; gross: Units; meal: Units; discount: Units; pct: number; lines: { qty: number; name: string }[]; receiptRef?: string | null; paymentId?: string | null; approvedAt?: string | null; decidedAt?: string | null; finEmployeeId?: string | null }
export const requestOf = (r: Pick<StaffRequest, "data">) => r.data as unknown as BuyRequestData;

/** the last 10 digits, Latin: 01012345678, +20 1012345678 and ٠١٠١٢٣٤٥٦٧٨ are the same phone */
export const phoneKey = (p: string) => latinDigits(p ?? "").replace(/\D/g, "").slice(-10);
export const samePhone = (a: string, b: string) => phoneKey(a).length >= 10 && phoneKey(a) === phoneKey(b);

/** «موظف أحمد» / «موظف» in the name box: the name to look for among employees, else null */
export function staffQuery(text: string): string | null {
  const t = text.trim();
  const m = /^موظف(?:ين)?(?:\s+(.*))?$/.exec(t);
  return m ? (m[1] ?? "").trim() : null;
}

export interface PricedLine { catId: string | null; gross: Units }
export interface StaffPrice { gross: Units; meal: Units; discount: Units; total: Units }

/** the employee's price: the meal (up to what is left of it today) at full price first on lines with no discount, then the discount on the rest of the discounted lines */
export function staffPrice(lines: PricedLine[], r: BuyRules, mealLeft: Units): StaffPrice {
  const gross = lines.reduce((s, l) => s + l.gross, 0);
  const eligible = lines.filter((l) => r.allCats || (l.catId != null && r.catIds.includes(l.catId))).reduce((s, l) => s + l.gross, 0);
  const other = gross - eligible;
  const meal = Math.max(0, Math.min(mealLeft, gross));
  const eligibleLeft = Math.max(0, eligible - Math.max(0, meal - other));
  const pct = Math.max(0, Math.min(100, r.pct || 0));
  const discount = Math.round((eligibleLeft * pct) / 100 / 1000) * 1000;
  return { gross, meal, discount, total: Math.max(0, gross - meal - discount) };
}

/** the meal left today: the day's allowance less what used requests of the day took */
export function mealLeft(r: BuyRules, used: Pick<StaffRequest, "data">[]): Units {
  if (!r.meal) return 0;
  return Math.max(0, r.meal - used.reduce((s, u) => s + (Number(requestOf(u).meal) || 0), 0));
}

/** what is left of the month's limit (null = no limit) */
export function limitLeft(r: BuyRules, monthUsed: Pick<StaffRequest, "amount">[]): Units | null {
  if (!r.limit) return null;
  return Math.max(0, r.limit - monthUsed.reduce((s, u) => s + u.amount, 0));
}

/** the Cairo month of an ISO moment, "2026-12" */
export const monthOf = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit" }).format(new Date(iso));

export const STATUS_LABEL: Record<StaffRequest["status"], string> = { active: "شغال", off: "موقوف", pending: "مستني موافقة الموظف", approved: "الموظف وافق", declined: "الموظف رفض", cancelled: "اتلغى", used: "اتسجل على حسابه" };
