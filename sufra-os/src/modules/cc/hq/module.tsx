import { lazy } from "react";
import { Radar } from "lucide-react";
import { defineModule } from "../../types";

/** برج المراقبة: every branch live, alerts and anomalies, comparison and league, health score, policy push, staffing. */
export default defineModule({
  id: "cc-hq",
  status: "ready",
  icon: Radar,
  title: { ar: "برج المراقبة", en: "HQ control tower" },
  description: { ar: "كل الفروع على شاشة واحدة: المبيعات والتنبيهات والترتيب وصحة كل فرع ونشر السياسات", en: "All branches live: sales, alerts, league, branch health and policy push" },
  permission: "dashboard.view",
  nav: { path: "/hq", group: "manage", order: 1 },
  routes: [{ path: "/hq", element: lazy(() => import("./HqPage")) }],
  keywords: ["برج", "مراقبة", "فروع", "تنبيهات", "ترتيب", "hq", "tower", "league"],
});
