/** the tabs of الفروع وقواعدها this employee may see; the page and the phone menu both use them */
import { ArrowLeftRight, Building2, Scale, Settings2, Users } from "lucide-react";
import { useTabs } from "../useAccess";

export function useBranchTabs() {
  return useTabs([
    { to: "/branches", end: true, label: "الفروع والبراندات", icon: <Building2 />, area: "branches.org" },
    { to: "/branches/rules", label: "القواعد والشروط", icon: <Scale />, area: "branches.rules" },
    { to: "/branches/staff", label: "موظفين الفروع", icon: <Users />, area: "branches.staff" },
    { to: "/branches/sourcing", label: "التوريد والتحويلات", icon: <ArrowLeftRight />, area: "branches.sourcing" },
    { to: "/branches/settings", label: "الإعدادات", icon: <Settings2 />, area: "branches.rules" },
  ]);
}
