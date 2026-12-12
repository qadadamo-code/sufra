import { lazy } from "react";
import { ShieldCheck } from "lucide-react";
import { defineModule } from "../types";

/**
 * Restaurant trust & credit (الثقة والائتمان): the restaurant's own level (تجريبي/موثّق/شريك/سلسلة), automatic credit
 * limit, proof of receipt for supplier orders, disputes and ratings. Code lives in ../partners (spec:
 * docs/spec/partners-trust.md); this module only registers the restaurant-side page.
 */
export default defineModule({
  id: "trust",
  status: "ready",
  icon: ShieldCheck,
  title: { ar: "الثقة والائتمان", en: "Trust & credit" },
  description: { ar: "مستوى المطعم وحد الشراء الآجل والاستلام والنزاعات", en: "Restaurant level, credit limit, receipts and disputes" },
  permission: "settings.view",
  nav: { path: "/trust", group: "manage", order: 60, mobile: false },
  keywords: ["trust", "credit", "escrow", "dispute", "ثقة", "ائتمان", "آجل", "نزاع"],
  routes: [{ path: "/trust", element: lazy(() => import("../partners/TrustPage")) }],
});
