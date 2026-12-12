import { lazy } from "react";
import { Truck } from "lucide-react";
import { defineModule } from "../types";

/**
 * Logistics: supplier → restaurant deliveries, partner carriers and riders, and Sufra's partner fleet for customer orders.
 * Spec: /docs/spec/logistics.md (10 headlines). Rules: ./lib (pure, tested). DB: lgx_docs (supabase/migrations/0118_logistics.sql).
 *
 *   /logistics               overview: live map, KPIs, alerts (late, warm, COD overdue, disputes due)
 *   /logistics/shipments     every shipment, filters, detail (timeline, map, POD, temperature, charges, waivers, dispute)
 *   /logistics/book          the supplier picks the mode per order: self delivery, a partner carrier (quotes), restaurant pickup
 *   /logistics/dispatch      plan a day: route order with time windows, consolidation, backhaul offers
 *   /logistics/carriers      carriers & riders: coverage matrix, vehicles, price card, scorecard, suspend / reinstate
 *   /logistics/terms         versioned T&C, SLA tiers, penalty ladders with caps, e-acceptance
 *   /logistics/money         wallets, statements, payouts, COD reconciliation
 *   /logistics/settings      the settings of all 10 headlines
 *   /logistics/driver        the driver app (phone): jobs, navigation, items, temperature, proof of delivery, issues
 *   /logistics/track/:id     tracking for the restaurant and the supplier
 */
export default defineModule({
  id: "logistics",
  status: "ready",
  icon: Truck,
  title: { ar: "الشحن والتوصيل", en: "Logistics" },
  description: { ar: "شركات الشحن والطيارين وتوصيل الموردين للمطاعم والتتبع والشروط والمحافظ", en: "Carriers, riders, supplier deliveries, tracking, terms and wallets" },
  permission: "logistics.view",
  homeFor: ["carrier"],
  nav: { path: "/logistics", group: "manage", order: 72, mobile: false },
  keywords: ["logistics", "shipping", "carrier", "truck", "freight", "شحن", "توصيل", "عربية", "مورد", "شركة شحن", "تبريد"],
  routes: [{ path: "/logistics/*", element: lazy(() => import("./LogisticsPage")) }],
  data: ["lgxDocs"],
});
