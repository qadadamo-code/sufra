/** the tabs of العهد this employee may see; the page and the phone menu both use them */
import { HandCoins, LayoutDashboard, Settings2, Shirt, UserRound, Wallet } from "lucide-react";
import { useSession } from "@/auth/session";
import { useLive } from "@/data/hooks";
import { listsOf } from "../lib";
import { memberCan } from "../perms";
import { useTabs } from "../useAccess";

/** العهد في القائمة: what waits for approval, for the ones who approve it */
export function useCustodyBadge() {
  const { staff } = useSession();
  const settings = useLive("mfgSettings").data[0];
  const docs = useLive("ccDocs", { where: { status: ["pending", "requested"] } }).data;
  const approves = memberCan(staff, settings ? listsOf(settings) : null, "custody.approve") || staff?.role === "accountant";
  return approves ? docs.filter((d) => d.kind === "custody" || d.kind === "custody-claim" || d.kind === "petty-voucher").length || null : null;
}

export function useCustodyTabs() {
  const pending = useCustodyBadge();
  return useTabs([
    { to: "/custody", end: true, label: "الملخص والتنبيهات", icon: <LayoutDashboard />, area: "custody.summary", count: pending },
    // «عهدتي» has no entry in the permissions list: every employee sees their own custody
    { to: "/custody/mine", label: "عهدتي", icon: <UserRound />, area: "custody.mine" },
    { to: "/custody/cash", label: "العهد النقدية", icon: <HandCoins />, area: "custody.cash" },
    { to: "/custody/petty", label: "صندوق النثرية", icon: <Wallet />, area: "custody.petty" },
    { to: "/custody/assets", label: "عهد الأصول والمعدات", icon: <Shirt />, area: "custody.assets" },
    { to: "/custody/rules", label: "القواعد", icon: <Settings2 />, area: "custody.rules" },
  ]);
}
