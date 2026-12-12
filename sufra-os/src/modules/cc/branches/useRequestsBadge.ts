import { useLive } from "@/data/hooks";
import { useBranchPerm } from "./useBranches";

/** nav badge: branch rule changes waiting for HQ («تعديل الفرع محتاج موافقة»), for those who approve them */
export function useRequestsBadge(): number | null {
  const perm = useBranchPerm();
  const hq = perm("branches.lock");
  const n = useLive("branchDocs", { where: { kind: "rules", status: "pending" } }, { enabled: hq }).data.length;
  return hq && n ? n : null;
}
