import { useSession } from "@/auth/session";
import { useLive } from "@/data/hooks";
import { listsOf } from "@/modules/cc/lib";
import { memberCan } from "@/modules/cc/perms";
import { hallOf, printAllowed } from "./setup";

/** طباعة الشيك والفاتورة: may the signed-in member print on this branch */
export function useCanPrint(): boolean {
  const { staff, branchId } = useSession();
  const lists = listsOf(useLive("mfgSettings").data[0]);
  return printAllowed(staff, lists, hallOf(lists, branchId), (p) => memberCan(staff, lists, p));
}
