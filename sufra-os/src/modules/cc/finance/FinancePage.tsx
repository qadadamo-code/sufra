/** الحسابات: the chart of accounts and, around it, the journal, the reports and the settings. */
import { Link, Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { PageHeader } from "@/shell/PageHeader";
import { ViewBranchPicker } from "@/shell/ViewBranchPicker";
import { BranchFree } from "@/auth/viewBranch";
import { cn } from "@/lib/cn";
import Assets from "./Assets";
import Budget from "./Budget";
import Centres from "./Centres";
import Chart from "./Chart";
import Close from "./Close";
import Dashboard from "./Dashboard";
import Journal from "./Journal";
import Opening from "./Opening";
import Payroll from "./Payroll";
import Purchases from "./Purchases";
import { useFinPerms } from "./perms";
import { AreaGate } from "../useAccess";
import { setFinSimple, useFinSimple, useFinSections, type FinPage as Page, type FinSection as Group } from "./sections";
import DayClose from "./DayClose";
import DeliveryRecon from "./DeliveryRecon";
import DeliveryFees from "./DeliveryFees";
import MenuAnalysis from "./MenuAnalysis";
import SupplierPrices from "./SupplierPrices";
import { Segmented } from "@/ui";
import { useState } from "react";
import { BuyingSummary, GeneralSummary, SellingSummary, StaffSummary } from "./Summaries";
import Reports, { ReportRedirect } from "./Reports";
import Sales from "./Sales";
import { SalesChannels } from "./SalesChannels";
import { PayMethods } from "./PayMethods";
import SalesInvoice from "./SalesInvoice";
import Settings from "./Settings";
import Tax from "./Tax";
import Treasury from "./Treasury";
import Customers from "./Customers";
import PosAudit from "./PosAudit";
import SafeMoves from "./SafeMoves";
import StaffMoves from "./StaffMoves";
import { useAutoRates } from "./useRates";
import { useFinance } from "./useFinance";
import { useDb } from "@/data/hooks";

/**
 * التنقل داخل الحسابات: five sections that always fit on one row, and under them the pages of the open section.
 * Nothing scrolls sideways and nothing hides, on a phone or a wide screen.
 */
function FinNav({ groups, current }: { groups: Group[]; current: Group }) {
  return (
    <div className="grid gap-3">
      <nav aria-label="أقسام الحسابات" className="grid auto-cols-fr grid-flow-col gap-1 rounded-2xl border border-line bg-surface-2 p-1">
        {groups.map((g) => {
          const on = g.id === current.id;
          return (
            <Link key={g.id} to={g.pages.find((p) => !p.hidden)!.to} aria-current={on ? "true" : undefined}
              className={cn("flex min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-[12px] font-semibold transition-colors sm:flex-row sm:gap-2 sm:py-2.5 sm:text-[14.5px] [&_svg]:size-[18px] [&_svg]:shrink-0",
                on ? "bg-surface text-ink shadow-sf-sm ring-1 ring-line [&_svg]:text-brass-text" : "text-muted hover:text-ink")}>
              {g.icon}<span className={cn("max-w-full truncate", g.short && "max-sm:hidden")}>{g.label}</span>{g.short ? <span className="max-w-full truncate sm:hidden">{g.short}</span> : null}
            </Link>
          );
        })}
      </nav>
      {current.pages.filter((p) => !p.hidden).length > 1 ? (
        <nav aria-label={current.label} className="flex flex-wrap gap-2">
          {current.pages.filter((p) => !p.hidden).map((p) => (
            <NavLink key={p.to} to={p.to} end={p.end}
              className={({ isActive }) => cn("inline-flex h-9 items-center gap-2 rounded-full border px-3 text-[13px] font-semibold transition-colors max-sm:[&_svg]:hidden sm:h-10 sm:px-4 sm:text-[14px] [&_svg]:size-4",
                isActive ? "border-ink bg-ink text-surface" : "border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink")}>
              {p.icon}{p.label}
            </NavLink>
          ))}
        </nav>
      ) : null}
    </div>
  );
}

/** صفحات الحسابات العامة والمشتريات والمصاريف (حتى لو مش ظاهرة في الوضع المبسّط) */
const FREE_PATHS = ["/finance/general", "/finance/chart", "/finance/journal", "/finance/treasury", "/finance/vouchers", "/finance/centres", "/finance/opening", "/finance/assets", "/finance/reports", "/finance/tax", "/finance/budget", "/finance/close", "/finance/pay-methods", "/finance/settings", "/finance/buying", "/finance/purchases", "/finance/expenses", "/finance/prices"];

export default function FinancePage() {
  const perms = useFinPerms();
  const reports = perms.has("reports");
  const { pathname } = useLocation();
  const fin = useFinance();
  useAutoRates(useDb(), fin.settings, !fin.loading);
  // the pages this employee may see (المستخدمين ← الأدوار), and the sections left with a page
  const groups = useFinSections();
  const simple = useFinSimple();
  const first = groups[0]?.pages.find((p) => !p.hidden)?.to ?? null;
  const gate = (area: string, el: JSX.Element) => <AreaGate id={area} fallback={first}>{el}</AreaGate>;
  const at = (p: Page) => (p.end ? pathname.replace(/\/$/, "") === p.to : pathname === p.to || pathname.startsWith(`${p.to}/`));
  if (!groups.length) return <AreaGate id="finance.dashboard">{null}</AreaGate>;
  const current = groups.find((g) => g.pages.some(at)) ?? groups[0];
  const page = current.pages.find(at) ?? current.pages.find((p) => !p.hidden)!;
  // الحسابات العامة والمشتريات والمصاريف لكل الفروع؛ المبيعات والموظفين حسب الفرع (Saqr 2026-12-02)
  const free = current.id === "general" || current.id === "buying" || FREE_PATHS.some((x) => pathname === x || pathname.startsWith(`${x}/`));
  return (
    <BranchFree.Provider value={free}>
    <div className="grid gap-5">
      <PageHeader icon={page.label === "ملخص" ? current.icon : page.icon} kicker={current.id === "home" ? undefined : `الحسابات · ${current.label}`} title={current.id === "home" ? "الحسابات" : page.label === "ملخص" ? `ملخص ${current.label}` : page.label} actions={<div className="flex flex-wrap items-center gap-2"><Segmented size="sm" label="طريقة العرض" value={simple ? "simple" : "full"} onChange={(v) => setFinSimple(v === "simple")} options={[{ value: "simple", label: "مبسّط" }, { value: "full", label: "كامل للمحاسب" }]} /><ViewBranchPicker /></div>} />
      <FinNav groups={groups} current={current} />
      <Routes>
        <Route index element={gate("finance.dashboard", <Dashboard />)} />
        <Route path="chart" element={gate("finance.chart", <Chart />)} />
        <Route path="journal" element={gate("finance.journal", <Journal />)} />
        <Route path="general" element={gate("finance.chart", <GeneralSummary />)} />
        <Route path="buying" element={gate("finance.purchases", <BuyingSummary />)} />
        <Route path="selling" element={gate("finance.sales", <SellingSummary />)} />
        <Route path="staff" element={gate("finance.payroll", <StaffSummary />)} />
        <Route path="treasury" element={gate("finance.treasury", <Treasury key="t" />)} />
        <Route path="vouchers" element={gate("finance.treasury", <Treasury key="v" start="vouchers" />)} />
        <Route path="expenses" element={gate("finance.treasury", <Treasury key="e" start="vouchers" kind="expense" />)} />
        <Route path="sales" element={gate("finance.sales", <Sales />)} />
        <Route path="pay-methods" element={gate("finance.sales", <PayMethodsBoth can={perms.has("vouchers") || perms.has("settings")} />)} />
        <Route path="sales-pay" element={<Navigate to="/finance/pay-methods" replace />} />
        <Route path="buying-pay" element={<Navigate to="/finance/pay-methods?side=buying" replace />} />
        <Route path="day" element={gate("finance.sales", <DayClose />)} />
        <Route path="delivery-recon" element={gate("finance.sales", <DeliveryRecon />)} />
        <Route path="delivery-fees" element={gate("finance.sales", <DeliveryFees />)} />
        <Route path="menu-analysis" element={gate("finance.sales", <MenuAnalysis />)} />
        <Route path="prices" element={gate("finance.purchases", <SupplierPrices />)} />
        <Route path="sales-invoice" element={gate("finance.sales", <SalesInvoice />)} />
        <Route path="channels" element={gate("finance.sales", <SalesChannels can={perms.has("vouchers") || perms.has("settings")} />)} />
        <Route path="purchases" element={gate("finance.purchases", <Purchases />)} />
        <Route path="customers" element={gate("finance.sales", <Customers />)} />
        <Route path="pos-audit" element={gate("finance.sales", <PosAudit />)} />
        <Route path="safe-moves" element={gate("finance.sales", <SafeMoves />)} />
        <Route path="staff-moves" element={gate("finance.payroll", <StaffMoves />)} />
        <Route path="payroll" element={gate("finance.payroll", <Payroll />)} />
        {reports ? <Route path="tax" element={gate("finance.tax", <Tax />)} /> : null}
        <Route path="assets" element={gate("finance.assets", <Assets />)} />
        {reports ? <Route path="reports/*" element={gate("finance.reports", <Reports />)} /> : null}
        <Route path="centres" element={gate("finance.centres", <Centres />)} />
        {perms.has("budget") || perms.has("profit") ? <Route path="budget" element={gate("finance.budget", <Budget />)} /> : null}
        <Route path="close" element={gate("finance.close", <Close />)} />
        <Route path="opening" element={gate("finance.opening", <Opening />)} />
        <Route path="settings" element={gate("finance.settings", <Settings />)} />
        {["ledger", "trial", "stock"].map((r) => <Route key={r} path={r} element={<ReportRedirect to={r} />} />)}
        <Route path="*" element={<Navigate to="/finance" replace />} />
      </Routes>
    </div>
    </BranchFree.Provider>
  );
}

/** طرق الدفع بمكان واحد (Saqr 2026-11-25): البيع والشراء تبويبين بنفس الصفحة */
function PayMethodsBoth({ can }: { can: boolean }) {
  const { search } = useLocation();
  const [side, setSide] = useState<"sales" | "buying">(new URLSearchParams(search).get("side") === "buying" ? "buying" : "sales");
  return (
    <div className="grid gap-4">
      <Segmented label="طرق الدفع" value={side} onChange={(v) => setSide(v as typeof side)} options={[{ value: "sales", label: "طرق الدفع بالبيع" }, { value: "buying", label: "طرق الدفع بالشراء" }]} />
      <PayMethods key={side} side={side} can={can} />
    </div>
  );
}
