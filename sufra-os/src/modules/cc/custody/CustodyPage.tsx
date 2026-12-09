/** العهد: cash custody and its settlement, the petty-cash boxes, asset custody, and the rules. */
import { Navigate, Route, Routes } from "react-router-dom";
import { HandCoins } from "lucide-react";
import { PageHeader } from "@/shell/PageHeader";
import { RouteTabs } from "@/modules/marketing/ui";
import { AreaGate } from "../useAccess";
import { useCustodyTabs } from "./tabs";
import { CashCustody, CustodySummary, MyCustody } from "./CashPages";
import { AssetCustody, CustodyRulesPage, PettyCash } from "./OtherPages";

export default function CustodyPage() {
  const { tabs, first } = useCustodyTabs();
  return (
    <div className="grid gap-5">
      <PageHeader icon={<HandCoins />} title="العهد والنثرية" subtitle="العهد النقدية وتسويتها بالفواتير، صندوق النثرية، وعهد الأصول مع الموظفين" />
      <RouteTabs label="العهد" items={tabs} />
      <Routes>
        <Route index element={<AreaGate id="custody.summary" fallback={first === "/custody" ? "/custody/mine" : first}><CustodySummary /></AreaGate>} />
        <Route path="mine" element={<MyCustody />} />
        <Route path="cash" element={<AreaGate id="custody.cash" fallback={first}><CashCustody /></AreaGate>} />
        <Route path="petty" element={<AreaGate id="custody.petty" fallback={first}><PettyCash /></AreaGate>} />
        <Route path="assets" element={<AreaGate id="custody.assets" fallback={first}><AssetCustody /></AreaGate>} />
        <Route path="rules" element={<AreaGate id="custody.rules" fallback={first}><CustodyRulesPage /></AreaGate>} />
        <Route path="*" element={<Navigate to="/custody" replace />} />
      </Routes>
    </div>
  );
}
