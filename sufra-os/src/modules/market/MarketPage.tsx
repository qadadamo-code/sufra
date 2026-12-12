/** السوق — the restaurant side of the Sufra B2B supplier marketplace (docs/spec/market.md). */
import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import { Building2, FileQuestion, Landmark, Settings2, ShoppingBasket, Sparkles, Truck } from "lucide-react";
import { useSession } from "@/auth/session";
import { useLive } from "@/data/hooks";
import { useT } from "@/i18n/i18n";
import { Spinner } from "@/ui";
import { PageHeader } from "@/shell/PageHeader";
import { RouteTabs } from "@/modules/marketing/ui";
import { awaitingApproval } from "./ops";
import { useMarket } from "./ui/shared";

const Shop = lazy(() => import("./pages/Shop"));
const Smart = lazy(() => import("./pages/Smart"));
const Rfqs = lazy(() => import("./pages/Rfqs"));
const Orders = lazy(() => import("./pages/Orders"));
const Branches = lazy(() => import("./pages/Branches"));
const Settings = lazy(() => import("./pages/Settings"));
const PlatformDesk = lazy(() => import("./pages/PlatformDesk"));

export default function MarketPage() {
  const { L, loc } = useT();
  const { can } = useSession();
  const m = useMarket();
  const orders = useLive("marketOrders").data;
  const open = orders.filter((o) => ["placed", "confirmed", "partially_confirmed", "preparing", "dispatched", "delivered"].includes(o.status)).length;
  const approvals = orders.filter(awaitingApproval).length;
  const rfqs = useLive("marketRfqs", { where: { status: "open" } }).data.length;
  return (
    <div className="grid gap-5">
      <PageHeader icon={<ShoppingBasket />} kicker={L("المخازن", "Stores")} title={L("السوق", "Market")} subtitle={L(`كل موردين الجملة اللي بيوصلوا لـ ${m.branch ? loc(m.branch.name) : "فرعك"} — قارن، اطلب، استلم، وادفع`, `Every wholesale supplier that delivers to ${m.branch ? loc(m.branch.name) : "your branch"} — compare, order, receive and pay`)} />
      <RouteTabs label={L("أقسام السوق", "Market sections")} items={[
        { to: "/market", end: true, label: L("تسوّق", "Shop"), icon: <ShoppingBasket /> },
        { to: "/market/reorder", label: L("اقتراحات الطلب", "Reorder"), icon: <Sparkles /> },
        { to: "/market/rfq", label: L("عروض الأسعار", "RFQs"), icon: <FileQuestion />, count: rfqs || null },
        { to: "/market/orders", label: L("الطلبات", "Orders"), icon: <Truck />, count: approvals + open || null },
        { to: "/market/branches", label: L("الفروع", "Branches"), icon: <Building2 /> },
        { to: "/market/settings", label: L("الإعدادات", "Settings"), icon: <Settings2 /> },
        ...(can("platform.admin") ? [{ to: "/market/platform", label: L("مكتب السوق", "Market desk"), icon: <Landmark /> }] : []),
      ]} />
      <Suspense fallback={<div className="grid place-items-center py-16"><Spinner /></div>}>
        <Routes>
          <Route index element={<Shop />} />
          <Route path="reorder" element={<Smart />} />
          <Route path="rfq" element={<Rfqs />} />
          <Route path="orders" element={<Orders />} />
          <Route path="branches" element={<Branches />} />
          <Route path="settings" element={<Settings />} />
          {can("platform.admin") ? <Route path="platform" element={<PlatformDesk />} /> : null}
        </Routes>
      </Suspense>
    </div>
  );
}
