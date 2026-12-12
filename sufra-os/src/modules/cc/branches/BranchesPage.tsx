/** الفروع وقواعدها: the organisation, each branch's rules, its staff and where it gets its goods (spec: docs/spec/branches-hall.md). */
import { Navigate, Route, Routes } from "react-router-dom";
import { Building2 } from "lucide-react";
import { PageHeader } from "@/shell/PageHeader";
import { RouteTabs } from "@/modules/marketing/ui";
import { AreaGate } from "../useAccess";
import { useBranchTabs } from "./tabs";
import OrgTab from "./OrgTab";
import RulesTab from "./RulesTab";
import StaffTab from "./StaffTab";
import SourcingTab from "./SourcingTab";
import SettingsTab from "./SettingsTab";

export default function BranchesPage() {
  const { tabs, first } = useBranchTabs();
  return (
    <div className="grid gap-5">
      <PageHeader icon={<Building2 />} title="الفروع وقواعدها" />
      <RouteTabs label="الفروع وقواعدها" items={tabs} />
      <Routes>
        <Route index element={<AreaGate id="branches.org" fallback={first}><OrgTab /></AreaGate>} />
        <Route path="rules" element={<AreaGate id="branches.rules" fallback={first}><RulesTab /></AreaGate>} />
        <Route path="staff" element={<AreaGate id="branches.staff" fallback={first}><StaffTab /></AreaGate>} />
        <Route path="sourcing" element={<AreaGate id="branches.sourcing" fallback={first}><SourcingTab /></AreaGate>} />
        <Route path="settings" element={<AreaGate id="branches.rules" fallback={first}><SettingsTab /></AreaGate>} />
        <Route path="*" element={<Navigate to="/branches" replace />} />
      </Routes>
    </div>
  );
}
