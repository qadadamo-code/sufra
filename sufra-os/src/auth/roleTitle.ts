import { useLive } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { listsOf, userTypeOf } from "@/modules/cc/lib";
import { ROLE_LABEL } from "./roles";

/** the name management gave the user («طبيعة المستخدم» in the users list), not the built-in role label (Saqr 2026-12-08: a cashier showed «مدير الصالة») */
export function useRoleTitle() {
  const { loc } = useT();
  const lists = listsOf(useLive("mfgSettings").data[0]);
  return (m: { id: string; role: string } | null | undefined) => {
    if (!m) return "";
    if (m.role === "owner") return "صاحب الحساب";
    return userTypeOf(m, lists)?.name || loc(ROLE_LABEL[m.role as keyof typeof ROLE_LABEL] ?? { ar: m.role, en: m.role });
  };
}
