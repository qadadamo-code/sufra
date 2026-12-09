/**
 * العهدة لصاحبها (Saqr 2026-12-03): الدفع وحركات الدرج (إيداع، صرف، فتح الصندوق) وقفل العهدة لصاحب العهدة المفتوحة بس.
 * أي مستخدم تاني على نفس الشاشة يضيف ويعدل طلبات، ولو صاحب العهدة مش موجود مدير يوافق بالـPIN على المرة دي.
 */
import { useApproval } from "@/auth/approval";
import { useSession } from "@/auth/session";
import type { Membership, Shift } from "@/data/types";
import { useStaffNames } from "./usePos";

export function useShiftOwner(shift: Shift | null) {
  const { staff } = useSession();
  const approve = useApproval();
  const names = useStaffNames();
  const mine = !shift || !shift.openedBy || shift.openedBy === staff?.id;
  const ownerName = shift?.openedBy ? (names.get(shift.openedBy)?.name ?? "") : "";
  /** null = not allowed (cancelled); the approver (or you) otherwise */
  const guard = async (label: string): Promise<Membership | null> => {
    if (mine) return staff ?? null;
    return approve({ kind: "shift.other" }, `${label} في عهدة ${ownerName || "كاشير تاني"}`);
  };
  return { mine, ownerName, guard };
}
