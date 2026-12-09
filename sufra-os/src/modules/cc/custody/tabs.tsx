/** the tabs of العهد this employee may see; the page and the phone menu both use them */
import { HandCoins, LayoutDashboard, Settings2, Shirt, UserRound, Wallet } from "lucide-react";
import { useLive } from "@/data/hooks";
import { useTabs } from "../useAccess";

/** العهد في القائمة: what waits for approval */
export function useCustodyBadge() {
  const docs = useLive("ccDocs", { where: { status: ["pending", "requested"] } }).data;
  return docs.filter((d) => d.kind === "custody" || d.kind === "custody-claim" || d.kind === "petty-voucher").length || null;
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
