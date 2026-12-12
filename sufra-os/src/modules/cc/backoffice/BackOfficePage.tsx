/** المكتب الخلفي: one screen, a tab per headline, each tab gated by its area (roles) and its permission (session). */
import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { Banknote, Building2, ChefHat, HandCoins, Landmark, LayoutDashboard, Printer, SlidersHorizontal, Warehouse } from "lucide-react";
import { useSession } from "@/auth/session";
import type { Permission } from "@/auth/permissions";
import { PageHeader } from "@/shell/PageHeader";
import { RouteTabs } from "@/modules/marketing/ui";
import { Card, Spinner } from "@/ui";
import { AreaGate, useTabs } from "../useAccess";
import { BoProvider, useBo } from "./live";

const Overview = lazy(() => import("./tabs/OverviewTab"));
const Finance = lazy(() => import("./tabs/FinanceTab"));
const Cash = lazy(() => import("./tabs/CashTab"));
const Custody = lazy(() => import("./tabs/CustodyTab"));
const Stores = lazy(() => import("./tabs/StoresTab"));
const Recipes = lazy(() => import("./tabs/RecipesTab"));
const Printing = lazy(() => import("./tabs/PrintingTab"));
const Control = lazy(() => import("./tabs/ControlTab"));

const TABS: { to: string; path: string; label: string; icon: ReactNode; area: string; perm: Permission; el: ReactNode; end?: boolean }[] = [
  { to: "/backoffice", path: "", end: true, label: "اللوحة", icon: <LayoutDashboard />, area: "bo.overview", perm: "accounting.view", el: <Overview /> },
  { to: "/backoffice/finance", path: "finance", label: "المالية", icon: <Landmark />, area: "bo.finance", perm: "reports.financial", el: <Finance /> },
  { to: "/backoffice/cash", path: "cash", label: "الصندوق والنقدية", icon: <Banknote />, area: "bo.cash", perm: "accounting.view", el: <Cash /> },
  { to: "/backoffice/custody", path: "custody", label: "العهدة", icon: <HandCoins />, area: "bo.custody", perm: "accounting.view", el: <Custody /> },
  { to: "/backoffice/stores", path: "stores", label: "المخازن", icon: <Warehouse />, area: "bo.stores", perm: "inventory.view", el: <Stores /> },
  { to: "/backoffice/recipes", path: "recipes", label: "معادلات التكلفة", icon: <ChefHat />, area: "bo.recipes", perm: "reports.financial", el: <Recipes /> },
  { to: "/backoffice/printing", path: "printing", label: "الطباعة", icon: <Printer />, area: "bo.printing", perm: "settings.view", el: <Printing /> },
  { to: "/backoffice/control", path: "control", label: "لوحة التحكم", icon: <SlidersHorizontal />, area: "bo.control", perm: "settings.view", el: <Control /> },
];

export default function BackOfficePage() {
  return (
    <div className="grid gap-5">
      <PageHeader icon={<Building2 />} title="المكتب الخلفي" subtitle="كل اللي ورا الكاونتر: المالية، الصندوق، العهدة، المخازن، معادلات التكلفة، الطباعة ولوحة التحكم" />
      <BoProvider>
        <Screens />
      </BoProvider>
    </div>
  );
}

function Screens() {
  const { can } = useSession();
  const { tabs, first } = useTabs(TABS.filter((t) => can(t.perm)));
  const crit = useBo().d.alerts.filter((a) => a.severity === "critical").length;
  return (
    <>
      <RouteTabs label="المكتب الخلفي" items={tabs.map((t) => ({ to: t.to, label: t.label, icon: t.icon, end: t.end, count: t.area === "bo.overview" ? crit || null : null }))} />
      <Suspense fallback={<Card className="grid place-items-center p-10"><Spinner /></Card>}>
        <Routes>
          {tabs.map((t) => (
            <Route key={t.to} {...(t.path ? { path: t.path } : { index: true })} element={<AreaGate id={t.area} fallback={first !== t.to ? first : null}>{t.el}</AreaGate>} />
          ))}
          <Route path="*" element={<Navigate to={first ?? "/backoffice"} replace />} />
        </Routes>
      </Suspense>
    </>
  );
}
