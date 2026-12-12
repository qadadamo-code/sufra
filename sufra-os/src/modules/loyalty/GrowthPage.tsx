import { lazy, Suspense } from "react";
import { Route, Routes } from "react-router-dom";
import { Brain, Coins, Crown, Gift, HeartHandshake, LayoutDashboard, Megaphone, Network, Rocket, Wallet } from "lucide-react";
import { useT } from "@/i18n/i18n";
import { Skeleton } from "@/ui";
import { PageHeader } from "@/shell/PageHeader";
import { RouteTabs } from "@/modules/marketing/ui";
import { useGrowth, useGrowthReady } from "./store";
import { useGrowthSync } from "./sync";

const Overview = lazy(() => import("./pages/Overview"));
const PointsPage = lazy(() => import("./pages/PointsPage"));
const TiersPage = lazy(() => import("./pages/TiersPage"));
const CardsPage = lazy(() => import("./pages/CardsPage"));
const GiftsPage = lazy(() => import("./pages/GiftsPage"));
const CampaignsPage = lazy(() => import("./pages/CampaignsPage"));
const AdsPage = lazy(() => import("./pages/AdsPage"));
const SmartPage = lazy(() => import("./pages/SmartPage"));
const NetworkPage = lazy(() => import("./pages/NetworkPage"));

export default function GrowthPage() {
  const { L } = useT();
  useGrowthSync();
  const ready = useGrowthReady();
  const s = useGrowth();
  const pendingAds = s.ads.filter((a) => a.restaurantId === s.restaurantId && a.status === "pending_review").length;
  return (
    <div className="grid gap-5">
      <PageHeader icon={<HeartHandshake />} kicker={L("الولاء والنمو", "Loyalty & growth")} title={L("خلّي الزبون من أهل البيت", "Make every guest a regular")} subtitle={L("نقاط في مطعمك وفي شبكة سُفرة، مستويات، كروت، هدايا، رسايل في وقتها، وإعلانات مُموَّلة", "Points here and across the Sufra network, tiers, cards, gifts, timely messages and sponsored ads")} />
      <RouteTabs
        label={L("أقسام الولاء والنمو", "Loyalty & growth sections")}
        items={[
          { to: "/growth", end: true, label: L("نظرة عامة", "Overview"), icon: <LayoutDashboard /> },
          { to: "/growth/points", label: L("النقاط", "Points"), icon: <Coins /> },
          { to: "/growth/tiers", label: L("المستويات", "Tiers"), icon: <Crown /> },
          { to: "/growth/cards", label: L("الكروت", "Cards"), icon: <Wallet /> },
          { to: "/growth/gifts", label: L("الهدايا", "Gifts"), icon: <Gift /> },
          { to: "/growth/campaigns", label: L("الحملات", "Campaigns"), icon: <Megaphone /> },
          { to: "/growth/ads", label: L("إعلانات سُفرة", "Sufra ads"), icon: <Rocket />, count: pendingAds || null },
          { to: "/growth/network", label: L("شبكة سُفرة", "Sufra network"), icon: <Network /> },
          { to: "/growth/smart", label: L("الذكاء", "Smart"), icon: <Brain /> },
        ]}
      />
      {!ready ? <Skeleton className="h-96" rounded="rounded-[20px]" /> : (
      <Suspense fallback={<Skeleton className="h-96" rounded="rounded-[20px]" />}>
        <Routes>
          <Route index element={<Overview />} />
          <Route path="points" element={<PointsPage />} />
          <Route path="tiers" element={<TiersPage />} />
          <Route path="cards" element={<CardsPage />} />
          <Route path="gifts" element={<GiftsPage />} />
          <Route path="campaigns" element={<CampaignsPage />} />
          <Route path="ads" element={<AdsPage />} />
          <Route path="network" element={<NetworkPage />} />
          <Route path="smart" element={<SmartPage />} />
        </Routes>
      </Suspense>
      )}
    </div>
  );
}
