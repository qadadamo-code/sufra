import { lazy } from "react";
import { Bike } from "lucide-react";
import { defineModule } from "../../types";

/** شاشة المندوب (Saqr 2026-12-02): طلباته، الموقع، «استلمت» و«سلمت» بالمسافة. بتظهر حسب الشاشات المعلّمة على الدور. */
export default defineModule({
  id: "cc-driver",
  status: "ready",
  icon: Bike,
  title: { ar: "شاشة المندوب", en: "Driver screen" },
  description: { ar: "طلبات المندوب، الاستلام والتسليم والموقع", en: "The driver's orders, pickup, drop and location" },
  nav: { path: "/driver", group: "service", order: 14, mobile: true },
  routes: [{ path: "/driver", element: lazy(() => import("../dispatch/DriverScreen")) }],
  keywords: ["مندوب", "طيار", "استلام", "تسليم", "driver"],
});
