import "./partnersBridge"; // Partners: standing, tiers, penalty ledger, escrow release
import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { BadgeCheck, Boxes, FileSignature, LayoutDashboard, Route as RouteIcon, Settings2, Truck, Wallet, PackagePlus } from "lucide-react";
import { useSession } from "@/auth/session";
import { useT } from "@/i18n/i18n";
import { PageFallback } from "@/shell/AppShell";
import { PageHeader } from "@/shell/PageHeader";
import { LgxTabs, ViewAs } from "./ui";
import { useLgx } from "./useLgx";
import { ACTIVE } from "./lib/lifecycle";

const OverviewPage = lazy(() => import("./pages/OverviewPage"));
const ShipmentsPage = lazy(() => import("./pages/ShipmentsPage"));
const BookPage = lazy(() => import("./pages/BookPage"));
const DispatchPlanPage = lazy(() => import("./pages/DispatchPlanPage"));
const CarriersPage = lazy(() => import("./pages/CarriersPage"));
const TermsPage = lazy(() => import("./pages/TermsPage"));
const MoneyPage = lazy(() => import("./pages/MoneyPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const DriverApp = lazy(() => import("./pages/DriverApp"));
const TrackPage = lazy(() => import("./pages/TrackPage"));

export default function LogisticsPage() {
  const { L } = useT();
  const { role } = useSession();
  const v = useLgx();
  const loc = useLocation();
  const bare = /\/logistics\/(driver|track)/.test(loc.pathname);
  const isCarrier = role === "carrier";
  const isPlatform = v.perspective === "platform";
  const active = v.shipments.filter((s) => ACTIVE.includes(s.status as never)).length;
  const openDisputes = v.disputes.filter((d) => !["settled", "rejected", "closed"].includes(d.status)).length;

  const tabs = [
    { to: "/logistics", end: true, label: L("نظرة عامة", "Overview"), icon: <LayoutDashboard /> },
    { to: "/logistics/shipments", label: L("الشحنات", "Shipments"), icon: <Boxes />, count: active || null },
    ...(v.perspective === "supplier" || isPlatform ? [{ to: "/logistics/book", label: L("احجز توصيل", "Book delivery"), icon: <PackagePlus /> }] : []),
    ...(v.perspective !== "restaurant" ? [{ to: "/logistics/dispatch", label: L("التوزيع والمسارات", "Dispatch & routes"), icon: <RouteIcon /> }] : []),
    { to: "/logistics/carriers", label: isCarrier ? L("شركتي", "My company") : L("شركات الشحن", "Carriers"), icon: <Truck /> },
    { to: "/logistics/terms", label: L("الشروط والغرامات", "Terms & penalties"), icon: <FileSignature />, count: openDisputes || null },
    { to: "/logistics/money", label: L("المحافظ والتسويات", "Wallets & settlements"), icon: <Wallet /> },
    ...(isPlatform ? [{ to: "/logistics/settings", label: L("الإعدادات", "Settings"), icon: <Settings2 /> }] : []),
  ];

  if (bare)
    return (
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="driver" element={<DriverApp v={v} />} />
          <Route path="track/:id" element={<TrackPage v={v} />} />
        </Routes>
      </Suspense>
    );

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-4 p-4 md:p-6">
      <PageHeader
        icon={<Truck />}
        title={L("الشحن والتوصيل", "Logistics")}
        subtitle={
          isCarrier
            ? L("شحناتك وسواقينك وفلوسك مع سُفرة", "Your shipments, drivers and money with Sufra")
            : v.perspective === "supplier"
              ? L("وصّل طلبات المطاعم بنفسك أو بشركة شحن من شركاء سُفرة", "Deliver restaurant orders yourself or with a Sufra partner carrier")
              : isPlatform
                ? L("كل الشحنات وشركات الشحن والطيارين على المنصة", "Every shipment, carrier and rider on the platform")
                : L("البضاعة الجاية لفروعك من الموردين", "Goods coming to your branches from suppliers")
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ViewAs v={v} />
            {isCarrier ? <a href="/logistics/driver" className="inline-flex h-9 items-center gap-2 rounded-lg border border-line px-3 text-[13.5px] font-semibold text-ink hover:bg-surface-2"><BadgeCheck className="size-4" />{L("تطبيق السواق", "Driver app")}</a> : null}
          </div>
        }
      />
      <LgxTabs items={tabs} />
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route index element={<OverviewPage v={v} />} />
          <Route path="shipments" element={<ShipmentsPage v={v} />} />
          <Route path="shipments/:id" element={<ShipmentsPage v={v} />} />
          <Route path="book" element={<BookPage v={v} />} />
          <Route path="book/:id" element={<BookPage v={v} />} />
          <Route path="dispatch" element={<DispatchPlanPage v={v} />} />
          <Route path="carriers" element={<CarriersPage v={v} />} />
          <Route path="terms" element={<TermsPage v={v} />} />
          <Route path="money" element={<MoneyPage v={v} />} />
          <Route path="settings" element={isPlatform ? <SettingsPage v={v} /> : <Navigate to="/logistics" replace />} />
          <Route path="*" element={<Navigate to="/logistics" replace />} />
        </Routes>
      </Suspense>
    </div>
  );
}
