import { lazy } from "react";
import { Radar } from "lucide-react";
import { defineModule } from "../../types";

/** شاشة مشرف المندوبين (Saqr 2026-12-02): الخريطة والطلبات والتعيين والتأخير والتقرير. بتظهر حسب الشاشات المعلّمة على الدور. */
export default defineModule({
  id: "cc-dispatch",
  status: "ready",
  icon: Radar,
  title: { ar: "مشرف المندوبين", en: "Drivers supervisor" },
  description: { ar: "خريطة المندوبين والطلبات، التعيين والتأخير والتقرير", en: "Drivers map, orders, assigning, late orders and report" },
  nav: { path: "/drivers", group: "service", order: 13, mobile: true },
  routes: [{ path: "/drivers", element: lazy(() => import("./SupervisorPage")) }],
  keywords: ["مندوب", "طيار", "مشرف", "توصيل", "خريطة", "drivers", "dispatch"],
});
