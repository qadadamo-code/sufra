/** طرق الدفع (Mohammed 2026-11-24): in sales (the till) and in purchases and expenses, each tied to a till, safe or bank account. Pure. */
import type { FinSettingsData, PayMethodDef } from "@/data/financeTypes";
import type { PaymentMethod } from "@/data/types";

export type PaySide = "sales" | "buying";
export const BASE_LABEL: Record<NonNullable<PayMethodDef["base"]>, string> = { cash: "كاش (بيحسب الباقي)", card: "فيزا / كارت", wallet: "محفظة إلكترونية", instapay: "انستاباي" };

export const payMethodsOf = (s: Partial<FinSettingsData> | null | undefined, side: PaySide): PayMethodDef[] => s?.payMethods?.[side] ?? [];
export const activePayMethods = (s: Partial<FinSettingsData> | null | undefined, side: PaySide): PayMethodDef[] => payMethodsOf(s, side).filter((m) => m.active);

/** the till's tender for a sales method */
export const tenderOf = (m: Pick<PayMethodDef, "base">): PaymentMethod => m.base ?? "card";

/** does paying with this sales method open the cash drawer? (Saqr 2026-12-04) unset = cash only */
export const opensDrawer = (m: Pick<PayMethodDef, "base" | "openDrawer"> | null | undefined, tender: PaymentMethod): boolean =>
  m ? m.openDrawer ?? (m.base ?? "card") === "cash" : tender === "cash";

/** is the sales method shown on this channel at the till? (Saqr 2026-12-04) */
export const onChannel = (m: Pick<PayMethodDef, "channelIds">, channelId: string | null | undefined): boolean => !m.channelIds?.length || (!!channelId && m.channelIds.includes(channelId));

/** what is wrong with a method before it is saved, or "" */
export function payMethodProblem(m: Pick<PayMethodDef, "name" | "accountId">, list: PayMethodDef[], id?: string): string {
  const n = m.name.trim();
  if (!n) return "اكتب اسم طريقة الدفع";
  if (list.some((x) => x.id !== id && x.name.trim() === n)) return "الاسم موجود";
  if (!m.accountId) return "اختر الخزينة أو البنك";
  return "";
}

/** طرق الدفع اللي بتظهر في تقرير X/Z حتى لو قيمتها 0 (Saqr 2026-12-07) */
export const zMethodNames = (s: Partial<FinSettingsData> | null | undefined, branchId: string | null | undefined): { name: string; cash: boolean }[] =>
  activePayMethods(s, "sales")
    .filter((m) => !branchId || !m.offBranches?.includes(branchId))
    .map((m) => ({ name: m.name, cash: (m.base ?? "card") === "cash" }));
